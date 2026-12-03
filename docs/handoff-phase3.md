# Phase 3 handoff: the artwork factory (branch `phase3/artwork-factory`)

## What works
- **Service** `server/orfeo-artwork` (Node 22, no deps, port 4535). SQLite queue with the states
  new → concept → layers → compositing → review → published (plus retry_later 5/30/120 min, failed after 3, blocked).
  One job at a time; it pauses on battery, under heavy CPU, or (optionally) at night. ffmpeg runs under nice/ionice.
- **Provider ladder**: video gemini-app → aistudio-video → flow (max_credits always set, never auto-retried) → code;
  stills aistudio-image → chatgpt (off by default) → code. `code` never fails, so a job always ends with something.
  Errors are sorted into quota / ui_changed / blocked / transient; a provider that hits quota cools down.
- **Renderer skeleton (4c)**: `render/scene.html` + `src/render/*` composites the plan's layers into
  square 1080² and tall 1080×1440 MP4 loops plus a poster. Phase 4 plugs a smarter planner/critic in through
  `PUT /jobs/<id>/plan` and `POST /jobs/<id>/review` without shape changes.
- **API contract**: `docs/artwork-api.md` (Phase 2's shape kept; Phase 3 additions listed at the bottom).
- **Tested for real (2026-12-03)**: the knight plan wait then publish; a Gemini-app video (one spike, as asked) of the
  Roma cover rendered to square + tall + poster that look right; review → approve publishes v2; clean shutdown.
  `npm test` in `server/orfeo-artwork`: 15 tests pass (queue, plan, ladder, error classes).
- **App (3e)**, new files except one line each in three places:
  - `Core/API/SubsonicClient+Artwork.swift`: factory URLs (port 4535 on the LAN, `/artwork` Funnel path on HTTPS).
  - `Core/Artwork/OrfeoArtworkSource.swift`: third source after an m8tec miss; downloads `square.mp4`/`tall.mp4`
    into the store's cache, source `"orfeo"`. A miss is checked again after 6 h (instead of 7 days) while it is on.
  - `Core/Artwork/OrfeoArtworkAPI.swift`: status, album state, redo.
  - `UI/Settings/AnimatedArtworkSettingsView.swift`: "Generated Artwork" toggle (`generatedArtworkEnabled`, on),
    factory status, and for the playing album "Make New Art" (with an optional idea) and "Check for New Art".
  - One-line hooks: `AnimatedArtworkStore.fetch`, `ServiceWiring` (configure), `SettingsView` (NavigationLink),
    plus `AnimatedArtworkService.forget(albumId:)`.

## Defaults I picked (the user was away)
See the Defaults table in `server/orfeo-artwork/README.md`. Main ones: `autoscan` off (no quota spent on its own),
`autoPublish` on, `maxTabs` 3, `planWaitMinutes` 30 (knight jobs only), Flow ≤10 credits per layer, chatgpt off.

## What is left
- Install it on the laptop for good: `server/orfeo-artwork/deploy/install.sh` (systemd user unit), then
  `install.sh --funnel` so the phone can reach `/artwork` outside the LAN. Not done here, so nothing runs in the background.
- Turn `autoscan` on (`PUT /settings {"autoscan": true}`) once the showcase albums look good.
- Phase 4: a real planner (cutouts, per-album ideas) and a critic that uses the review hook.
- Phase 2's app chat cards (Use / Redo) can use `GET /albums/<id>` + `POST …/use` already.
- The app shows new art for an album only after "Check for New Art" or the 6 h re-check, because clips are cached.

## How to test
1. `cd server/orfeo-artwork && npm test` (light, no network).
2. `node bin/orfeo-artwork.mjs` then `curl localhost:4535/artwork/v1/health` and
   `curl -XPOST localhost:4535/artwork/v1/jobs -d '{"albumIds":["<id>"],"priority":"high"}'`;
   watch `GET /status` until `published`, then open `/artwork/<id>/square.mp4`.
3. App: Settings → Animated Artwork shows the factory status; play that album on Wi-Fi and its cover moves.
