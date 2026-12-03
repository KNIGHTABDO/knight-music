# Handoff (2026-12-03): Orfeo rename + living background + artwork factory + Knight AI 2

## Read first
- **The plan:** `docs/PLAN-ORFEO-ALIVE-ARTWORK-KNIGHT-AI.md`. It is the single source of truth.
- Status: **APPROVED 2026-12-03.** agy is signed in (model `gemini-4-hydrogen-medium`), and abdo.knight7 is signed in to Gemini in Brave.
- Use all available accounts. No daily credit cap. The first day = the full backlog run.
- One phase per fresh session (token rule).

## The user asked for (2026-12-03)
1. **Rename everything to Orfeo:** app name, project folder, GitHub repo, all of it. Orfeo replaces Duet and Knight Music.
2. **The living background** that was approved earlier. The recipe is in `art/orfeo-concepts/breathe/index.html`.
3. **Animated artwork generated automatically:**
   - in the background, with no browser window on screen; it closes by itself
   - starts right away on every album missing animated art
   - a queue that doesn't overload the PC (3–4 tabs max)
   - Gemini video first (account abdo.knight7@gmail.com, plus more accounts), then Flow, plus ChatGPT
   - very hard to break
4. **Knight AI moves from Meta "muse-spark" to Gemini via agy:**
   - model "gemini 4 hydrogen (medium thinking)", running in the background
   - becomes the creative director of every artwork: his own idea per cover, not a fixed prompt
   - can code layers, make images and stack them, and add lighting
   - works around face and policy blocks
   - much more alive than our Billie Jean test (the user: "still looks static"), and zero AI slop

## Facts found this session
- Hermes brain is in `~/.hermes/config.yaml`: `muse-spark-1.3-contributor`, provider `meta-ai`. Service `hermes-gateway`.
- agy is signed in. Model id `gemini-4-hydrogen-medium` (confirmed). The spike only needs to test streaming and resume.
- kapi has `gemini-4-hydrogen` (AI Studio), Flow models, `--account`, and per-account Flow credits. Its Brave window is visible today; the plan moves it to Xvfb.
- Systemd units don't reference the repo folder, so the folder move is safe.
- Remote: `KNIGHTABDO/knight-music`. Bundle id `com.knightabdo.knightmusic`. The plan **keeps** it so users keep their data.
- abdo.knight7 has about 2 Flow credits left. Another account has many more; check them all with `kapi flow credits`.
- Artwork tests and the exact format are in memory `animated-cover-gen.md` and in `art/animated-covers/flow/app/`.

## Spike results (2026-12-03, done)
1. **agy: PASS.**
   - `gemini-4-hydrogen-medium` works.
   - `--output-format stream-json` gives real text deltas; the first reply takes ~8.6 s.
   - `--conversation <id>` resume remembers context.
   - agy has a built-in `generate_image` tool.
   - Decision: **Route A**, an `orfeo-brain` service wrapping agy headless.
2. **Gemini app video (abdo.knight7, /u/3/): PASS.**
   - Takes ~60 s per video. Output is 1280x720, 24 fps, 10 s, and very faithful to the cover.
   - The sample is `art/animated-covers/gemini/netbloc-gemini.mp4`.
   - Scripts in the same folder:
     - `gemvid.mjs`: the "Upload and tools" → "Create video" flow; image pasted as a ClipboardEvent File; prompt via insertText; then Send.
     - `dl.mjs`: in-tab fetch → base64, because the download needs cookies.
   - Still unknown: the daily quota, and whether the "Landscape" format chip offers square or portrait.
3. **Brave hidden: PASS.**
   - kapi's Brave already runs on Xvfb :93 (`KAPI_BRAVE_VISIBLE=1` shows it).
   - 4 Google accounts are signed in there. Flow and Gemini show no bot checks.
   - Flow credits: knight007youtu = 2. **abdo.knight7 = 1050** (resets 21 Dec).
   - kapi fix in `crates/kapi/src/pages/flow.rs` `ready()`: it opens the newest project when the home page has no "Account details" button.
   - Flow welcome screens are now cleared for laboiteabac and abdessamadgpt1 (marketing boxes left unchecked).
   - They have 50 credits each. abdessamadgpt1 got an empty "Try it now" project.
   - **ChatGPT:** the primary account is abdessamadgpt1 (plan "go"), signed in to kapi's Brave. The user says to use other ChatGPT accounts too if they are available; none are signed in yet.
4. **Renderer: PASS.**
   - Files: `art/orfeo-concepts/renderer-spike/`.
   - It needs its **own** headless Brave (`--headless=new --use-angle=swiftshader --enable-unsafe-swiftshader`, separate profile/port). kapi's Brave has no WebGL.
   - It serves the scene over local HTTP, not file://.
   - Speed: 10 s at 1080², 30 fps renders in 49 s wall, ~26 s CPU, load ~3.9. Run one at a time, niced.
5. **Showcase (Billie Jean, netBloc, Brad Sucks):** not done yet. Do it with agy as director once Phase 3 exists.

## Next session
1. Phase 0 (rename to Orfeo) from the plan. The folder move and the memory-folder copy are the last step of that session.

## Older notes
- Earlier handoffs: `notes/HANDOFF-bughunt-2026-11-18.md`, `notes/HANDOFF-desktop-2026-10-16.md`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Talk simply, short lines.
