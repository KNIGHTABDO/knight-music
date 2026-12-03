# Handoff (2026-12-03): Phase 0 done, next is Phase 1 (living background)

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

## Next: Phase 1, the living background
See the plan's "Phase 1" section. Recipe: `art/orfeo-concepts/breathe/index.html`.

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
