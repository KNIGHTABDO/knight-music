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

The output is square (1080x1080) and tall (1080x1440). The tall one is a full composition: the factory adds a
`stage` plate (the cover's world extended up and down to 3:4), the cover sits full width in the middle and melts
into it, and every hero effect draws across the whole canvas, so a floor, sky, flock or laser show fills the
extra space. Fractions above 1 or below 0 in `y` reach into that extra space (about -0.17..1.17). If the stage
could not be made, the tall frame is the square scaled to fill the height (about 12% of each side cropped).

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

### Heroes: big additive motion (every plan needs one; a `code` layer counts too)

Heroes add new things to the picture and move across much of the frame, every second. Sizes are fractions of
the cover; colours default to neon. Use `blend: "screen"` for the light ones.

| effect | what it does | params |
|---|---|---|
| neonTrails | glowing ribbons orbiting a point (a dancer, a logo), sparkles shed from their heads | x, y, radius (0.42), colors [..], count (5), width (7), tail (radians, 2.2), sparkles, strength, cycles, seed |
| backlight | a big light behind the subject: pulse (on the beat with bpm), turning rays, shock rings racing out | x, y, color, size (0.7), strength (0.6), bpm, count (rays), spin, rays (false = off), rings (false = off), ringsPerLoop |
| flock | creatures crossing the whole frame with beating wings: bird, bat, butterfly, firefly, fish, note | shape, count (14), colors [..], size (0.035), y, height (band, 0.5), speed, dir ("left"/"right"), flaps, glow, seed |
| aurora | curtains of coloured light rippling across the sky | colors [..], y (0.1), height (0.45), bands (3), strength (0.5), seed |
| lasers | club beams sweeping from origins | origins [[x,y], ...] (default two at the bottom corners), colors [..], count (5 per origin), sweep (radians), width, bpm, strength |
| floorTiles | a light-up dance floor in perspective; tiles light in a travelling pattern (on the beat with bpm) | y (horizon, 0.72), cols, rows, colors [..], density (0.3), spread, vanish (x), bpm or steps, strength |
| vortex | a galaxy of glowing points turning around a centre | x, y, radius (0.9), colors [..], count (260), arms, twist, tilt, spin, dir ("ccw"), strength |
| warpStars | flying through space: stars stream out of a point at the viewer | x, y, colors [..], count (220), speed (2), streak, strength |
| petals | big pieces flutter down and turn: petal, leaf, feather, confetti, paper | shape, count (40), colors [..], size (0.03), speed, wind, dir ("up"), glow, alpha |
| typography | kinetic words: the title, a lyric line, a word from the cover's world | words [..] or text, style (rise, stamp, orbit, scroll, type), x, y, size, colors [..], weight, font, glow, alpha, radius (orbit), rows (scroll), seed |
| lightning | bolts strike at set moments of the loop, the sky flashes | strikes (3), x (where they land, or random), length, color, flash (sky flash strength), seed |
| smoke | big rolling smoke or cloud masses drifting across the whole frame | colors [..], count (18), size, y, height, speed, dir, density, seed |
| shatter | morphing: the picture breaks into tiles that fly apart and snap back together | tiles (8 per side), spread, hold (fraction of the loop it stays whole), gap (colour behind), seed |
| glitch | RGB split and torn slices that hit on the beat | bpm (120), every (beats between hits, 2), strength |
| dancers | characters: jointed silhouette figures walking, running or dancing | style (walk, dance), count (4), colors [..], y (feet line), height (figure size), speed, stride, bpm, glow, seed |
| waves | rolling ocean waves or sound waves sliding across the frame | colors [..], count (5), y, amp, waves (crests per width), width, gap, fill (true = solid sea), alpha |
| fireworks | bursts that bloom and fall in sparks, at set moments of the loop | count (5), colors [..], y, size, sparks (48), life, cycles, seed |
| ink | ink or paint blooms that spread, swirl and fade | colors [..], count (6), x, y, size, strength, seed |
| equalizer | spectrum bars or a circular visualiser bouncing on the tempo | style (bars, ring), bars (32), bpm (120), colors [..], x, y, height, radius, glow, alpha, seed |

Effects are tools, not looks. No effect is "the" effect for a genre. Two albums must never get the same hero with
the same look (the concept log refuses it), so combine families: one from light, one from matter (smoke, ink,
weather, waves, petals), one from life (flock, dancers, typography), one from the picture itself (shatter, glitch,
sway), or write your own `code` layer.

## kind "code": Knight writes the effect (the main creative tool)

The built-in effects cover common ideas. The idea that belongs to ONE album usually needs its own drawing:
a shape from the cover, a symbol from the lyrics, an object from the title. Prefer a `code` hero when the
concept names something no effect above draws.

`{"id", "kind": "code", "code": "<JavaScript function body>", "params": {...}, "mask"?, "blend"?}`

The body runs every frame as `(ctx, t, W, H, loop, P, rng, h)`:
- `ctx`: a 2D canvas context, W x H pixels (1080x1080 or 1080x1440). Draw on it.
- `t`: seconds; the picture at `t` and `t + loop` must be the same (use `h.TAU * t / loop` for phases).
- `P`: this layer's params. `rng(seed)`: a seeded random function (call `const r = rng(1)` at the top, so
  every frame gets the same numbers).
- `h.at(x, y)`: cover fractions to `[px, py, coverSizePx]`. `h.rect()`: the cover's rect on the canvas.
- `h.cover(zoom, dx, dy)`: draws the still cover. `h.under()`: a canvas with everything drawn so far.
- `h.hexA('#rrggbb', alpha)`, `h.beat(bpm)`: 0..1 position inside the current beat, `h.TAU`.

Draw boldly: alpha 0.6-1 at the peak, big shapes, real contrast against the cover under it. A faint code layer
is the most common reason a loop fails.

Not allowed (the plan is refused): Math.random, Date, performance, timers, fetch, network, DOM access, loops
that could run forever. At most 6000 characters. Keep it cheap: under ~20 ms a frame.

## kind "video": a generated motion hero (slow, uses a daily quota)

`{"id", "kind": "video", "provider": "gemini-app", "prompt": "...", "mask"?}`

A video model animates the exact cover from the prompt. The renderer aligns the video to the cover. Ask for BIG
new motion with the camera locked: lightning, a storm rolling in, fire, smoke pouring, a crowd, a creature
walking through, the subject dancing. Video models may redraw the picture, so keep text and faces in `keep`
(unless the subject moving is the idea). Use at most one video layer. It may be blocked (famous people, brands):
the plan must still have a code or hero-shader layer, so the loop is bold even without the video.

## kinds "plate" and "still": a generated picture (rarely needed; the tall `stage` plate is added for you)

`{"id", "kind": "plate", "prompt": "..."}`: an image generated from the cover (for example a clean background
without the subject). Drifts very slightly. Only when a shader needs something the cover does not have.
