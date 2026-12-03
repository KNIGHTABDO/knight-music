#!/usr/bin/env bash
# Points the app's public Knight address (Funnel :8443) at the new brain or back at Hermes.
#   switch.sh brain    -> 127.0.0.1:8650 (orfeo-brain)
#   switch.sh hermes   -> 127.0.0.1:8642 (Hermes, the old brain; it keeps running, so going back is instant)
#   switch.sh status
set -euo pipefail
case "${1:-status}" in
  brain)
    curl -sf http://127.0.0.1:8650/health >/dev/null || { echo "orfeo-brain is not answering on 8650"; exit 1; }
    tailscale funnel --bg --https=8443 http://127.0.0.1:8650 >/dev/null ;;
  hermes)
    tailscale funnel --bg --https=8443 http://127.0.0.1:8642 >/dev/null ;;
  status) ;;
  *) echo "usage: $0 brain|hermes|status"; exit 2 ;;
esac
tailscale funnel status 2>/dev/null | grep -A1 ':8443 (Funnel' || true
