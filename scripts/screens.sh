#!/usr/bin/env bash
# Usage: screens.sh <path/to/Orfeo.app> <outdir>
# Boots one iPhone and one iPad simulator, launches the app in demo mode on each screen
# (launch args: -KMDemo YES -KMScreen <name>) and saves PNG screenshots.
# Add a screen: append its name to SCREENS and handle it in DebugLaunch.swift.
set -uo pipefail
APP="$1"; OUT="$2"; mkdir -p "$OUT"
BUNDLE=com.knightabdo.knightmusic
SCREENS=(home search discover artists albums songs playlists album artist player lyrics queue settings customize icons server downloads onboarding knight recognized recognize streamora duet-pill duet identified playlist-picker)
QUICK="${SHOT_SCREENS:-}"
[ -n "$QUICK" ] && IFS=, read -ra SCREENS <<< "$QUICK"
LANDSCAPE=(home albums artists album player)   # iPad only; Simulator.app rotates the device (apps can't on iPadOS 26)


pick() { xcrun simctl list devices available -j | python3 -c "
import json,sys,re
d=json.load(sys.stdin)['devices']
c=[x for k,v in d.items() if 'iOS' in k for x in v if re.search(sys.argv[1],x['name'])]
c.sort(key=lambda x:x['name']); print(c[-1]['udid'] if c else '')" "$1"; }

# simctl cannot rotate; Simulator.app's "Rotate Left" (⌘←) can. Best effort: needs GUI scripting on the runner.
rotate_left() {
  open -a Simulator --args -CurrentDeviceUDID "$1" || return 1
  sleep 12
  osascript -e 'tell application "Simulator" to activate' \
            -e 'delay 1' \
            -e 'tell application "System Events" to key code 123 using command down' || { echo "rotation unavailable"; return 1; }
  sleep 4
}

run_device() {
  local label="$1" udid="$2"
  [ -z "$udid" ] && { echo "no simulator for $label"; return; }
  xcrun simctl boot "$udid" 2>/dev/null; xcrun simctl bootstatus "$udid" -b >/dev/null
  xcrun simctl ui "$udid" appearance dark
  xcrun simctl status_bar "$udid" override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 2>/dev/null
  xcrun simctl install "$udid" "$APP"
  # first launch: let the demo login + library sync finish
  xcrun simctl launch "$udid" $BUNDLE -KMDemo YES -KMScreen home >/dev/null; sleep 40
  # Quick runs ([shots:a,b]) shoot dark AND light, plus a 2nd frame 2.5 s later to prove the background moves.
  local looks=(dark); [ -n "$QUICK" ] && looks=(dark light)
  for look in "${looks[@]}"; do
    xcrun simctl ui "$udid" appearance "$look"
    local tag=""; [ "$look" = light ] && tag="light-"
    for s in "${SCREENS[@]}"; do
      xcrun simctl terminate "$udid" $BUNDLE 2>/dev/null
      xcrun simctl launch "$udid" $BUNDLE -KMDemo YES -KMAnimateBackground YES -KMAppearance "$look" -KMScreen "$s" >/dev/null
      # Routing runs only after the demo sync finishes, and the demo server is sometimes slow.
      sleep "$([ -n "$QUICK" ] && echo 20 || echo 9)"
      xcrun simctl io "$udid" screenshot "$OUT/${label}-${tag}${s}.png" >/dev/null 2>&1 && echo "shot $label-$tag$s"
      if [ -n "$QUICK" ]; then
        sleep 2.5
        xcrun simctl io "$udid" screenshot "$OUT/${label}-${tag}${s}-b.png" >/dev/null 2>&1 && echo "shot $label-$tag$s-b"
      fi
    done
  done
  xcrun simctl ui "$udid" appearance dark
  if [ "$label" = ipad ] && rotate_left "$udid"; then
    for s in "${LANDSCAPE[@]}"; do
      xcrun simctl terminate "$udid" $BUNDLE 2>/dev/null
      xcrun simctl launch "$udid" $BUNDLE -KMDemo YES -KMScreen "$s" >/dev/null
      sleep 9
      xcrun simctl io "$udid" screenshot "$OUT/${label}-land-${s}.png" >/dev/null 2>&1 && echo "shot $label-land-$s"
    done
  fi
  xcrun simctl spawn "$udid" log show --last 6m --predicate 'subsystem == "com.knightabdo.knightmusic"' --style compact > "$OUT/${label}-log.txt" 2>/dev/null || true
  xcrun simctl shutdown "$udid"
}

run_device iphone "$(pick '^iPhone \d+ Pro$')"
[ -z "$QUICK" ] && run_device ipad "$(pick '^iPad Pro 13')"
ls "$OUT"
