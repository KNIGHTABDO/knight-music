#!/usr/bin/env bash
# Installs/updates orfeo-brain on the Navidrome host. Safe: it listens on 127.0.0.1:8650 and does NOT touch
# Hermes or the public Funnel. Run deploy/switch.sh after the chat tests pass to move the app over.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$HOME/orfeo-brain"
mkdir -p "$ROOT/app" "$ROOT/bin" "$ROOT/data"
rsync -a --delete --exclude __pycache__ --exclude tests --exclude deploy "$HERE/" "$ROOT/app/"
# Same key as Hermes, so the app's saved key keeps working. Copied, never committed.
if [ ! -s "$ROOT/.env" ]; then
  grep '^API_SERVER_KEY=' "$HOME/.hermes/.env" > "$ROOT/.env"
  chmod 600 "$ROOT/.env"
fi
cat > "$ROOT/bin/orfeo-tool" <<TOOL
#!/bin/sh
exec /usr/bin/python3 "$ROOT/app/tools/orfeo_tool.py" "\$@"
TOOL
chmod +x "$ROOT/bin/orfeo-tool"
sudo install -m 644 "$HERE/deploy/orfeo-brain.service" /etc/systemd/system/orfeo-brain.service
# The artwork stub is opt-in (ORFEO_INSTALL_STUB=1) so it never blocks the real Phase 3 factory on port 4535.
if [ "${ORFEO_INSTALL_STUB:-0}" = 1 ] && ! systemctl is-active -q orfeo-artwork.service 2>/dev/null && ! ss -ltn | grep -q ':4535 '; then
  sudo install -m 644 "$HERE/deploy/orfeo-artwork-stub.service" /etc/systemd/system/orfeo-artwork-stub.service
  STUB=1
fi
sudo systemctl daemon-reload
sudo systemctl enable --now orfeo-brain.service
sudo systemctl restart orfeo-brain.service
if [ "${STUB:-0}" = 1 ]; then sudo systemctl enable --now orfeo-artwork-stub.service; fi
sleep 1
curl -s http://127.0.0.1:8650/health; echo
echo "Next: python3 $HERE/tests/chat_test.py --base http://127.0.0.1:8650, then deploy/switch.sh brain"
