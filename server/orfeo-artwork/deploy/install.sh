#!/usr/bin/env bash
# Installs the artwork factory as a systemd user service and (with --funnel) exposes /artwork on Tailscale Funnel.
#   deploy/install.sh            install + start the service (port 4535)
#   deploy/install.sh --funnel   also publish https://<host>/artwork -> 127.0.0.1:4535/artwork
#   deploy/install.sh --remove   stop and remove the service (keeps the queue DB and the made videos)
set -euo pipefail
DIR="$(cd "$(dirname "$0")/.." && pwd)"
UNIT="$HOME/.config/systemd/user/orfeo-artwork.service"

if [[ "${1:-}" == "--remove" ]]; then
  systemctl --user disable --now orfeo-artwork.service || true
  rm -f "$UNIT"; systemctl --user daemon-reload
  echo "Removed. Data stays in ~/.local/share/orfeo-artwork and ~/Music/.orfeo-artwork"
  exit 0
fi

node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=13)?0:1)' \
  || { echo "Need Node 22.13 or newer (node:sqlite)"; exit 1; }
command -v ffmpeg >/dev/null || { echo "Need ffmpeg"; exit 1; }

mkdir -p "$(dirname "$UNIT")"
sed "s|@DIR@|$DIR|g" "$DIR/deploy/orfeo-artwork.service" > "$UNIT"
systemctl --user daemon-reload
systemctl --user enable orfeo-artwork.service
systemctl --user restart orfeo-artwork.service   # enable --now leaves an old running copy in place
sleep 2
curl -fsS http://127.0.0.1:4535/artwork/v1/health && echo

if [[ "${1:-}" == "--funnel" ]]; then
  # Same public host as Navidrome (443); only the /artwork path goes to the factory.
  tailscale funnel --bg --https=443 --set-path /artwork http://127.0.0.1:4535/artwork
  tailscale funnel status
fi
echo "Done. Status: node $DIR/bin/artworkctl.mjs status"
