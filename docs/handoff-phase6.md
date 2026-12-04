# Phase 6: vivid living background (branch `phase6/bg-vivid`)

Status: DONE, CI green (last run 47298127837). Not merged, not tagged.

## Why it looked grey (the user's light-mode Home)
- The palette DID reach Home (it follows the playing song). The bugs were in the look:
  - Light mode squeezed every color to lightness 0.80–0.96 and cut saturation x0.7 → near grey.
  - A white edge vignette (25 %) on top washed it out more.
  - The darkest color was mixed in everywhere at weight 0.35 → all blobs turned muddy and alike.
  - Blobs orbited in 70–140 s → no visible change in a few seconds.

## What changed
- `LivingField.swift`: 6x6 mesh; base weight 0.12 (blobs carry the color); bigger, sharper blobs;
  orbits ~15–25 s at Normal (you see a blob move within 2–3 s); stronger warp and breath.
- `adjust(...)`: saturation floor for real colors (black-and-white covers stay grey);
  lightness spread by rank so blobs differ.
  Light = bright pastels (lightness from `intensity.lightFloor` up +0.20, saturation >= 0.70).
  Dark = deep color (lightness 0.18–0.50).
- `LivingBackground.swift`: no white vignette in light; dark vignette 0.32; content screens dim x0.7
  (red accent text stays readable; checked in dark album shot).
- `LivingBackgroundSettings.swift`: all intensity levels stronger. Default stays "Normal" (now ≈ old "Vivid"+).
  "Vivid" already existed in Settings › Background and is stronger still. Low Power / Reduce Motion freeze unchanged.
- Demo/CI only: route `home-live` (Home with a song playing), launch args `-KMAppearance light|dark` and
  `-KMAnimateBackground YES` (only work with `-KMDemo YES`). `scripts/screens.sh` quick runs (`[shots:a,b]`)
  now shoot dark + light, each with a 2nd frame 2.5 s later (`*-b.png`).

## Screenshots
- Before: `notes/user-bg-complaint-2026-12-04.jpg` (user's iPhone, light, plain pale grey).
- After (2 frames 2.5 s apart, side by side):
  - `docs/phase6-shots/after-light-home-live-2frames.jpg` (peach → teal)
  - `docs/phase6-shots/after-home-live-2frames.jpg`
  - `docs/phase6-shots/after-light-album-2frames.jpg`
  - `docs/phase6-shots/after-album-2frames.jpg`
- Mean pixel change between the 2 frames: 9–14 (was ~0 visible before).

## Known / not done
- The `player` demo shot is all black: the demo album has an animated-artwork clip the CI simulator
  can't decode ("no video track"), and animated art wins over the living background. Artwork pipeline, not this phase.
- CPU not measured on a device (DEBUG logs `CPU x%` every 10 s). Per frame: 36 points x 4 blobs, cheap.
- Demo covers are muted (beige/olive); a strong blue cover like "So Good" will look much more colorful.
