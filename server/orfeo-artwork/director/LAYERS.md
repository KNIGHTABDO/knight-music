# Layers Knight can combine

The scene starts with the exact still cover. Layers stack on top, in order. Every layer may have:

- `blend`: normal | screen | multiply | overlay | lighter | soft-light (default normal; masked light effects default to screen)
- `opacity`: 0..1
- `mask`: limit the layer to a region. `{shape: "rect"|"ellipse"|"poly", x, y, w, h, feather, invert, rot, points}`.
  All numbers are fractions of the square cover: (0,0) top left, (1,1) bottom right. `feather` softens the edge
  (0.01 to 0.05). `poly` uses `points: [[x,y], ...]`. `invert: true` = everything except the shape.

Top level of the plan, `keep`: a list of masks (same shape format) that are redrawn pixel-exact from the still
cover on top of everything. Put every piece of text, every logo and every face in `keep`, unless the idea is
to move it on purpose (then it moves as a whole with `sway`, it never warps).

The output is square (1080x1080) and tall (1080x1440). The tall one is the square cover scaled up to fill the
height, so about 12% of each side is cropped. Keep the important motion inside x 0.13..0.87.

## kind "shader": a built-in effect

`{"id", "kind": "shader", "effect": "<name>", "params": {...}, "mask"?, "blend"?, "opacity"?}`

`cycles` (whole number, default 1) = how many times the motion repeats per loop. The loop is seamless by design.

| effect | what it does | params |
|---|---|---|
| coverParallax | the whole cover breathes in and drifts a little | amount (1) |
| sway | the masked region of the cover moves as one piece: bob, sway, breathe. Mask it to the subject. | px, py (pivot), dx, dy (move, fraction of cover, 0.005-0.03), rot (degrees), scale (0.01), lag, fill (colour painted behind it so the old spot does not show twice; use the colour around the subject, or omit on busy pictures and keep the move tiny) |
| ripple | water or heat shimmer: horizontal strips slide on a travelling wave | amp (0.002-0.01), wavelength (0.05-0.2), axis ("x" or "y") |
| caustics | dancing underwater light | color, strength (0.1-0.3), scale (0.5-2) |
| rays | god rays from a point that slowly turn and breathe | x, y (origin, may be outside 0..1), color, count, spread (radians), angle, strength |
| spotlight | a soft light travelling a small ellipse | x, y, rx, ry, size, color, strength |
| lightSweep | a band of light crossing the picture | color, strength |
| glow | bloom that breathes, or hits on the beat | strength, blur (0.01-0.04), brightness, bpm (optional) |
| flicker | neon / bulb flicker on a pattern | pattern ("1111011111": one char per step of the loop), strength, brightness, blur |
| breathe | the picture's light and colour breathe | brightness (0.03-0.08), saturation, hue (degrees) |
| particles | dust, embers (dir "up"), snow (dir "down"), bubbles (ring true) | count, color, size, speed, dir, ring, glow, alpha, seed |
| stars | twinkling points with a soft cross | count, color, size, area [x,y,w,h], seed |
| rain | falling streaks | count, angle, length, speed, color, width |
| fog | soft drifting haze | color, strength, count, y, height, dir |
| bokeh | big soft out-of-focus lights | colors [..], count, size, strength |
| grain | film grain | strength (0.04-0.1) |
| vignette | darker edges | strength |
| beatPulse | the whole picture kicks on the beat | bpm, strength (0.005-0.015). Only for clear dance/rock beats. |

## kind "code": Knight writes the effect

`{"id", "kind": "code", "code": "<JavaScript function body>", "params": {...}, "mask"?, "blend"?}`

The body runs every frame as `(ctx, t, W, H, loop, P, rng, h)`:
- `ctx`: a 2D canvas context, W x H pixels (1080x1080 or 1080x1440). Draw on it.
- `t`: seconds; the picture at `t` and `t + loop` must be the same (use `h.TAU * t / loop` for phases).
- `P`: this layer's params. `rng(seed)`: a seeded random function (call `const r = rng(1)` at the top, so
  every frame gets the same numbers).
- `h.at(x, y)`: cover fractions to `[px, py, coverSizePx]`. `h.rect()`: the cover's rect on the canvas.
- `h.cover(zoom, dx, dy)`: draws the still cover. `h.under()`: a canvas with everything drawn so far.
- `h.hexA('#rrggbb', alpha)`, `h.beat(bpm)`: 0..1 position inside the current beat, `h.TAU`.

Not allowed (the plan is refused): Math.random, Date, performance, timers, fetch, network, DOM access, loops
that could run forever. At most 6000 characters. Keep it cheap: under ~20 ms a frame.

## kind "video": a generated motion layer (slow, uses a daily quota)

`{"id", "kind": "video", "provider": "gemini-app", "prompt": "...", "mask"?}`

A video model animates the exact cover from the prompt. The renderer aligns the video to the cover. Video
models often redraw the picture (new style, moved text, changed faces), so: mask the video to the region that
should move (sky, water, hair, smoke...), keep text and faces in `keep`, and ask for small motion with the
camera locked. Use at most one video layer, and only when code layers can't make the motion (real water,
fire, hair, cloth, smoke on a photo).

## kinds "plate" and "still": a generated picture (rarely needed)

`{"id", "kind": "plate", "prompt": "..."}`: an image generated from the cover (for example a clean background
without the subject). Drifts very slightly. Only when a shader needs something the cover does not have.
