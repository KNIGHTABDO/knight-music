# Handoff (2026-12-03): Phases 0-4 done, v2.1.0 released. Next: user judges the showcase

## Read first
- **The plan:** `docs/PLAN-ORFEO-ALIVE-ARTWORK-KNIGHT-AI.md`. It is the single source of truth. APPROVED 2026-12-03.
- **The user is away and wants everything built without them.** Do not stop, do not wait for answers.
  - Pick sensible defaults yourself and write them down here.
  - One phase per session. At the end of a phase (or near ~120k context):
    1. Update this file (what's done, what's next, any facts found).
    2. Commit + push.
    3. Run `~/.claude/scripts/orfeo-next-session.sh` to open a fresh session in a visible terminal. It carries the same goal.
    4. Then end your own session.
- Order: Phase 1 → Phase 2 (agy brain) → Phase 3+4 (artwork factory + creative director) → showcase.

## Phase 0 (rename to Orfeo): DONE 2026-12-03
- App, targets, folders, CI, IPA (`Orfeo.ipa`), docs: all "Orfeo". CI green (run 47170233535), release tag **v2.0.0**.
- Kept on purpose (data survives the update):
  - Bundle id `com.knightabdo.knightmusic*`, app group, URL scheme `knightmusic`, BGTask/NSUserActivity ids.
  - Backup HKDF salt `KnightMusic.backup.secrets.v1`; old "Knight Music Backup" playlists still restore.
  - Subsonic `clientName = "KnightMusic"` (Navidrome keys transcoding settings by it).
  - `OpenKnightMusicIntent` struct name (existing Shortcuts keep working).
  - Internal Duet feature types/folder (`Orfeo/Duet/DuetCoordinator` etc.); only visible strings changed.
- GitHub repo is now `KNIGHTABDO/orfeo` (old URLs redirect). Local folder `~/Desktop/projects/orfeo`.
- Server units: `orfeo-automix` (port 4534, Funnel `/automix`) and `orfeo-watchdog.timer`; old knight-* units removed.
- Desktop branch `desktop/foundation`: renamed to Orfeo (commit e186a8d); data folder stays `~/.config/Knight Music`.
- Not done: a new Orfeo app icon (small design task; needs the user to pick, so leave it for when they're back).
- Known: the `settings` shot in `scripts/screens.sh` shows the home screen (demo route doesn't open Settings). Harmless.

## Phase 1 (living background): DONE 2026-12-03
- Branch `phase1/living-background`, merged to main. CI green.
- Code: `Orfeo/UI/Background/` (LivingBackground, LivingField, GrainTexture, LowPowerMonitor, CPUSampler),
  `Orfeo/Core/Theme/CoverPalette.swift` (5 colors, cached in GRDB table `coverPalette`, migration v6),
  `Orfeo/Core/Customization/LivingBackgroundSettings.swift`, `Orfeo/UI/Settings/BackgroundSettingsView.swift`.
- Use it on a screen: `.livingBackground(.home)` or `.livingBackground(.album, source: .cover(albumId:coverArt:))`.
- Defaults I chose (the user can change them in Settings › Background):
  - On for all screens. Intensity Normal, Speed Normal.
  - Queue and lyrics share the player surface; the "Queue & Lyrics" toggle swaps the heavy blur veil for a light 30 % black veil.
  - Album pages use their own cover. Home and Search follow the playing song; plain background when nothing plays.
  - Content screens use a darker field (dim × 0.62) than the player, so red accent text stays readable.
  - Light mode: pale, airy colors. "Follow Light Appearance" off = plain background in light mode.
  - Freezes when paused, in Low Power Mode, with Reduce Motion, in the background, and behind the full player.
  - 5x5 MeshGradient grid (not 4x4): smoother blobs.
  - Animated artwork still wins on the player when an album has one.
- DEBUG builds log `CPU x%` every 10 s (category ui). Target < 3 % on the player. Not measured on a device yet.
- Not done: background keys are not in the backup snapshot (small, optional).

## Phases 2-4: DONE 2026-12-03 (released as v2.1.0)
- **Phase 2 (agy brain):** see `docs/handoff-phase2.md`. `orfeo-brain` on port 8650, Funnel :8443 points at it, Hermes still up on 8642, `deploy/switch.sh` rolls back.
- **Phase 3 (artwork factory):** see `docs/handoff-phase3.md`. `orfeo-artwork` (Node 22, port 4535, SQLite queue, provider ladder). App side: OrfeoArtworkSource + AnimatedArtworkSettingsView.
- **Phase 4 (Knight director + Colab renderer + showcase):** see `docs/handoff-phase4.md`.
  - Renders run on Colab T4 High-RAM, batched, driven ONLY by the `colab` CLI (never the website). Local render is opt-in.
  - Showcase videos are in `art/showcase/` (Billie Jean 8, Brad Sucks 8, netBloc 7).
- **App icon:** Orfeo Red is the main icon; the other concepts are in the icon gallery.

## Next (when the user is back)
- The user watches `art/showcase/` and judges it. Autoscan of the whole library stays OFF until they say yes.
- Then install the factory for good (`server/orfeo-artwork/deploy/install.sh --funnel`) and turn autoscan on.

## Facts from earlier sessions
- agy signed in, model `gemini-4-hydrogen-medium`; stream-json + `--conversation` resume work. Route A = `orfeo-brain` service.
- Gemini app video (abdo.knight7, /u/3/) works: ~60 s, 1280x720 10 s. Scripts `art/animated-covers/gemini/gemvid.mjs`, `dl.mjs`.
- kapi's Brave runs hidden on Xvfb :93; 4 Google accounts signed in. Flow credits: abdo.knight7 = 1050 (resets 21 Dec), laboiteabac 50, abdessamadgpt1 50, knight007youtu 2.
- ChatGPT: abdessamadgpt1 (plan "go") signed in to kapi's Brave.
- Renderer: own headless Brave with swiftshader; files `art/orfeo-concepts/renderer-spike/`. 10 s 1080² = 49 s wall. One at a time, niced.
- Hermes brain today: `~/.hermes/config.yaml` muse-spark via meta-ai, service `hermes-gateway`.

## Older notes
- Earlier handoffs: `notes/HANDOFF-bughunt-2026-11-18.md`, `notes/HANDOFF-desktop-2026-10-16.md`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Talk simply, short lines.
