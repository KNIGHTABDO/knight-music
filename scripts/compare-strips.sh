#!/usr/bin/env bash
# Side-by-side compare strips: new Orfeo tall render (left) vs the BAR tall (right), 540x720 each, 30 fps.
#   scripts/compare-strips.sh   -> art/showcase/compare/<name>-vs-bar.mp4
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BAR="${BAR:-$HOME/Desktop/projects/orfeo/art/animated-covers/flow/app}"
OUT="$ROOT/art/showcase/compare"; mkdir -p "$OUT"
for pair in billie-jean:billiejean brad-sucks:bradsucks netbloc:netbloc; do
  ours="$ROOT/art/showcase/${pair%%:*}-tall.mp4"; bar="$BAR/${pair##*:}-tall.mp4"
  [[ -f "$ours" && -f "$bar" ]] || { echo "skip ${pair%%:*}"; continue; }
  ffmpeg -loglevel error -y -stream_loop -1 -i "$ours" -stream_loop -1 -i "$bar" -t 8 -filter_complex \
    "[0:v]fps=30,scale=540:720:force_original_aspect_ratio=increase,crop=540:720,drawtext=text='Orfeo':x=16:y=16:fontsize=28:fontcolor=white:box=1:boxcolor=black@0.5[a];\
     [1:v]fps=30,scale=540:720:force_original_aspect_ratio=increase,crop=540:720,drawtext=text='BAR':x=16:y=16:fontsize=28:fontcolor=white:box=1:boxcolor=black@0.5[b];\
     [a][b]hstack" -an -c:v libx264 -pix_fmt yuv420p -crf 23 -movflags +faststart "$OUT/${pair%%:*}-vs-bar.mp4"
  echo "made $OUT/${pair%%:*}-vs-bar.mp4"
done
