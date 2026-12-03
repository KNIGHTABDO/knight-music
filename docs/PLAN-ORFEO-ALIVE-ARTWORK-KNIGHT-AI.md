# Plan: Orfeo rename + living background + artwork factory + Knight AI 2 (2026-12-03)

Status: **APPROVED by the user on 2026-12-03.** Build it phase by phase.

## The user's answers (2026-12-03)
- Plan: OK, including the Phase 0 defaults (keep the bundle id, Orfeo replaces Duet and Knight Music, the AI stays "Knight").
- agy is signed in. The model id is **`gemini-4-hydrogen-medium`** (checked with `agy models`).
- abdo.knight7@gmail.com is signed in to Gemini in Brave.
- Accounts: use **all available** Google and ChatGPT accounts in the rotation. Find them in the kapi profile and the Flow credits list.
  - Another Google account has many more Flow credits than abdo.knight7.
- **No daily credit cap.** The first day is the big backlog run (every album without artwork). After that only a few new albums come in. Keep the per-job `max_credits` and never auto-retry blocks.
Each phase gets its own fresh session, because of the token rule.

## What exists today (checked 2026-12-03)
- **Repo:**
  - github.com/KNIGHTABDO/knight-music, local folder `~/Desktop/projects/knight-music`.
  - Main bundle id `com.knightabdo.knightmusic`. Display name "Duet". The widgets and broadcast extensions are called "Knight Music".
- **Knight AI:**
  - The app talks to a **Hermes agent** (Nous hermes-agent 0.21.3, systemd `hermes-gateway`) at `https://desktop-1rsqaqq.tail7d75d9.ts.net:8643`, model `hermes-knight`.
  - The brain is set in `~/.hermes/config.yaml`: `muse-spark-1.3-contributor`, provider `meta-ai`.
  - The app uses a run API: `startRun`, run status, events (SSE), `stopRun`, `health`, `/v1/models`. See `KnightMusic/Core/Hermes/HermesClient.swift` and `tasks/h1-hermes-chat.md`.
- **agy (Antigravity CLI):** installed, but **not signed in** right now. Running `agy models` says "Please sign in".
- **kapi:**
  - Model list includes `gemini-4-hydrogen`, `gemini-omni-1.2-flash`, `flow:omni-1.2-flash`, `flow:veo-3.1-*` and `codex:gpt-image`.
  - It has `--account`, per-account Flow credits and a SQLite job DB.
  - Its Brave uses its own profile (`--user-data-dir`, CDP port 9333), seeded from the user's cookies. That Brave opens a **visible window** today.
- **Server services:**
  - `knight-automix` (AutoMix, Funnel path `/automix`)
  - `knight-watchdog` (timer)
  - `hermes-gateway`
  - None of their units point at the repo folder, so moving the folder doesn't break them.
- **Animated artwork in the app:**
  - Sources: m8tec (Apple HLS), then the Navidrome animated `cover.webp`.
  - Cache: `Caches/AnimatedArtwork/<albumId>-square.mp4` (1080x1080) and `-tall.mp4` (1080x1440), 30 fps.
- **Artwork tests from this session** (in `art/animated-covers/flow/app/`):
  - netBloc and Brad Sucks: Flow Omni animating the cover. They look faithful but "just the image moving".
  - Billie Jean: a text-only neon layer screen-blended over the exact cover. It never gets blocked, but the user said it **still looks static**. That's the floor we have to beat by a lot.
- **Flow credits left:** about 2. Flow can only be a fallback.

---

## Phase 0: Rename everything to **Orfeo** (do this first)
Doing it first means every new service, folder and type gets the final name, so nothing is renamed twice.

**Decisions (my defaults, the user can change them):**
1. Orfeo replaces **both** "Duet" and "Knight Music". The user said "rename the whole project".
2. **Keep the bundle id** `com.knightabdo.knightmusic*`. The user never sees it.
   - If it changed, SideStore would see a new app, and the library DB, downloads, settings and Keychain keys would all be lost.
   - Keeping it means the update installs over the old app and everything stays.
3. The AI keeps the name **Knight** ("Knight, your music AI inside Orfeo").
4. `knight-api` / `kapi` is a separate tool, so its name stays.

**Steps:**
1. **Check the name.** Look for "Orfeo" on the App Store, GitHub and other music players. If there's a clash, stop and tell the user.
2. **Save current work.** There are many untracked files. Commit the useful ones (docs/, plans, art/ only if small) on a branch and push.
3. **In-repo rename (one branch, `rename/orfeo`):**
   - project.yml:
     - targets `KnightMusic*` become `Orfeo*`, folders `KnightMusic/` become `Orfeo/`, the scheme too
     - display names become "Orfeo" for the app, widgets and broadcast
     - Info.plist usage strings
   - Swift: app-level types with a `Knight` prefix that mean the app get renamed, e.g. `KnightDefaults` becomes `OrfeoDefaults` and `KnightMusicApp` becomes `OrfeoApp`.
     - The Knight AI types keep "Knight".
     - Keep the UserDefaults keys and Keychain service names unchanged, or migrate them, so no data is lost.
   - Visible strings: "Duet", "Knight Music", the About screen, onboarding and the backup file names.
     - Backup restore must still accept old backups.
   - CI: workflow names, artifact names, IPA name `Orfeo.ipa`, SideStore source JSON (name, icon, URLs).
   - README, CLAUDE.md, docs/CLAUDE-full-reference.md, the memory notes.
   - Icon: a new Orfeo icon. That's a separate small design task (ChatGPT web image, then the user picks).
   - Desktop Electron app (branch `desktop/foundation`): product name and window title.
4. **Server rename:**
   - `knight-automix` becomes `orfeo-automix`, and `knight-watchdog` becomes `orfeo-watchdog`.
   - Do it with systemd units plus install.sh.
   - Keep the Funnel paths working (an alias for the old `/automix`) until the new app is installed.
5. **GitHub repo:**
   - Run `gh repo rename orfeo`. GitHub redirects the old URLs, and then we update `git remote`.
   - Update the SideStore source URL in the docs.
   - Release tags and history stay.
6. **Local folder (last step of the session):**
   - Move `~/Desktop/projects/knight-music` to `~/Desktop/projects/orfeo`.
   - Copy the Claude memory folder `~/.claude/projects/-home-knight-Desktop-projects-knight-music/` to `-home-knight-Desktop-projects-orfeo/`.
   - Fix any scripts with hard-coded paths (grep `knight-music`).
   - The next session starts in the new folder.
7. CI must be green, plus shots of the home and player screens with the new name.

**Done when:** CI is green, the app shows "Orfeo", the update installs over the old app with the library intact, the repo is `orfeo`, and the folder is `orfeo`.

---

## Phase 1: Living background (app only)
The approved recipe is in `art/orfeo-concepts/breathe/index.html`: 5 cover colors with the darkest as the base, 4 drifting gaussian blobs, a breath about every 10 s, 0.80 dim, a vignette, grain, and a 1.6 s crossfade between songs.

- **`Core/Theme/CoverPalette.swift`:**
  - Extract the 5 colors from the cover, ported from `palette()`.
  - Cache them in GRDB by album id, so it's instant offline.
- **`UI/Background/LivingBackground.swift`:**
  - A `TimelineView(.animation)` with a `MeshGradient` (4x4 points, which drift and breathe).
  - On top: a grain overlay (a small noise image tiled once, not per frame) and a vignette.
  - Crossfade the palette when the song changes.
  - Frame rate cap: 30 fps normally. Freeze (one still frame) with Reduce Motion, Low Power Mode, or when the app is in the background.
- **`Core/Settings` plus a Settings section "Background":**
  - On/off.
  - Intensity (subtle / normal / vivid).
  - Speed (calm / normal / lively).
  - Which screens use it: Player, Queue, Album, Home, Search.
  - Follow the light appearance: lighter base, less dim.
- **Placement:** behind the content only. Glass stays real glass on top, and rows and cards stay plain.
- **Battery:** measure with Instruments-free logging, i.e. CPU % via `ProcessInfo` sampling in a debug build. The target is under 3 % CPU on the player.
- **CI:** `[shots:player,queue,album,home,search]`, compared with the approved previews.

---

## Phase 2: Knight AI 2, the brain moves to Gemini via agy
Goal: Knight runs in the background on **gemini 4 hydrogen (medium thinking)** through agy, and nothing changes in the app's chat contract.

**2a. Spike (small, first):**
1. The user signs in to agy once (see the user to-do list below).
2. Run `agy models` and find the exact id for "gemini 4 hydrogen, medium thinking". The gemini-subagents skill says the thinking level is part of the model id, e.g. `…-medium`. Write the id down.
3. Test headless `agy -p "<prompt>" --model <id> --output-format json --print-timeout 0`.
   - Does it stream events (text deltas, tool calls) or only return at the end?
   - Can a session be resumed by id, to keep conversation memory?

**2b. Pick the route based on the spike:**
- **Route A (preferred if agy can stream and resume):** a new service `orfeo-brain` (Python, like automix).
  - It speaks the **same run API the app uses today** (`/v1/runs`, events SSE, stop, `/health`, `/v1/models`), so the app needs no code change at first.
  - Each run calls agy headless with Knight's system brief and skills.
  - The Hermes skills Knight uses (download songs with yt-dlp, tag, covers, lyrics, playlists) are ported as plain skill/brief files plus the same scripts.
  - Hermes is switched off only after `orfeo-brain` passes the same chat tests.
- **Route B (if agy can't stream or resume):** keep Hermes as the agent shell and only swap its model.
  - Point `~/.hermes/config.yaml` at a tiny local OpenAI-compatible shim that forwards to Gemini (via agy, or kapi's AI Studio `gemini-4-hydrogen`).
  - Back up the config first. Hermes keeps the tools and memory.

**2c. Knight gets better (both routes):**
- New tools:
  - `artwork.plan(albumId)`
  - `artwork.queue(albumIds)`
  - `artwork.status`
  - `artwork.redo(albumId, note)`, e.g. "make Billie Jean's rainy"
  - `library.recent`
  - These talk to the artwork factory (Phase 3).
- It sees the library: album list, genres, recently added, and AutoMix BPM/energy.
- In the app chat: artwork job cards (generating → done, with a looping preview and Use / Redo buttons), all from real server data.
- Keep everything Knight does today: add songs or albums, playlists, the "what did I add" answers, dictation.

---

## Phase 3: The artwork factory (`orfeo-artwork` service, runs on the laptop)
Goal: every album without real animated art gets one **automatically, in the background, without any window on screen**. It must be very hard to break, and it must never overload the PC.

**3a. Invisible browser:**
- kapi's Brave runs on a **virtual screen** (Xvfb `:99`). It's a real, headed Brave, so Google/Flow don't flag it as a bot, but nothing ever shows on the user's screen.
  - `--headless=new` is the plan B if Xvfb gives trouble.
- It uses kapi's own profile, seeded from the user's Brave cookies (`kapi brave seed-cookies`). So it has the same accounts, but it never fights the user's open Brave for the profile lock.
- It closes by itself: Brave stops when the queue has been empty for 10 min, and starts again when a job arrives.

**3b. Queue (SQLite, survives reboots):**
- Job = album id + variant. States:
  - `new → concept → making layers → compositing → review → published`
  - or `retry_later`, `blocked`, `failed`
- Each job has a lease plus a heartbeat. A crashed job is picked up again from its last finished step, because every step writes its files to disk.
- Gentle limits:
  - At most **3 browser tabs** at a time (configurable 1–4).
  - **1 ffmpeg/render** at a time, run with `nice 19` and `ionice -c3`.
  - Pause when on battery, when CPU is above 80 % for 1 min, or at night if the user wants.
- **Start right away:**
  - First a scan: every Navidrome album where m8tec has no Apple motion art and there's no animated `cover.webp`.
  - Then watch for new albums every 5 min (Navidrome `getAlbumList2 type=newest`). Knight's ArrivalWatcher also queues them right after a download.
  - Order: albums the user plays most go first.

**3c. Provider ladder (per layer, not per album):**
1. **Gemini app video** (Veo inside gemini.google.com), account **abdo.knight7@gmail.com** first, then any other connected Google accounts in turn.
2. **Flow** (`flow:omni-1.2-flash` / `veo-3.1-lite`), using kapi's per-account credit check. `max_credits` is set per job.
3. **ChatGPT web** (images and sprite sheets for still layers, plates and stickers).
4. **AI Studio images** via kapi (`gemini-nano-banana-2.1` / `gemini-3.1-flash-image`) for plates and cut-outs.
5. **Code only (always works):** layers drawn by Knight's own WebGL/canvas code (light, particles, rain, film, lettering redraws, parallax). This means **no job can ever end with nothing.**

**3d. Hard to break:**
- Each account has a health record: last success, quota used today, cooldown-until, block count.
  - Quota hit: cool that account down and move to the next one.
  - Three UI errors in a row: mark the provider "down" for 1 h and continue down the ladder.
- Each failure is classified from the page text:
  - **policy / famous person / face:** never resend the same request. Knight rewrites the idea with no reference image and no names (an effect layer, or an abstract scene "from his mind").
  - **quota:** switch to another account.
  - **timeout:** retry once after a wait.
  - **page changed / selector missing:** mark the provider down, log it, and alert in `artwork.status`.
- Watchdog: a job stuck longer than its deadline (e.g. 6 min per layer) is killed and moved on. This follows the global rule to track every paid or GPU stage with a deadline.
- Credits: Flow is never used if the account has fewer credits than the job's `max_credits`. There's also a daily credit cap that the user sets.

**3e. Output and delivery:**
- Final files: `<albumId>-square.mp4` (1080x1080) and `<albumId>-tall.mp4` (1080x1440), H.264, 30 fps, 8–20 s, a **seamless loop**, no audio.
- Stored in `~/Music/.orfeo-artwork/<albumId>/` together with the source layers and the plan JSON, so a redo is cheap.
- A small HTTP endpoint behind the same Tailscale Funnel: `/artwork/<albumId>/square.mp4`, `/tall.mp4`, `/status`.
- **App:** `AnimatedArtworkStore` gets a 3rd source, "Orfeo server", after m8tec and before Navidrome `cover.webp`. Lock screen and player use it like the others. Settings gets an "Animated artwork" section: on/off for generated art, a "Redo this album" button, and a queue status line.

---

## Phase 4: Knight as the creative director (the heart of it)
The user wants every artwork to be **an idea, not the image moving**, much more alive than the Billie Jean test, and with zero AI slop.

**4a. Knight reads the album like an art director:**
- Inputs:
  - the cover image
  - artist, album and genre
  - track titles
  - AutoMix BPM and energy
  - the cover colors
  - a short Gemini video-understanding look at the real Apple motion art in the library (e.g. Thriller), used as a taste reference
- He writes a **scene plan** (JSON), different for every album:
  - **one big idea** in a sentence, e.g. "the city in the cover wakes up: windows light up one by one to the beat"
  - **layers**, each with: kind (exact cover plate / depth cut-out / generated video / generated still / code shader), provider, prompt, blend mode, mask, timing
  - **motion**: camera (slow push, parallax), and what reacts to the BPM
  - **loop strategy**
  - **what must stay exact**: text, faces, logo
- He picks his own prompts, but no static template. He gets a style guide (below), not a fixed prompt.

**4b. Ways he can build (he combines them freely):**
- **Depth parallax:** an AI cut-out of the subject plus a filled background plate, so the subject floats over a slowly moving world.
- **Generated video layers:** sky, smoke, rain, crowd lights or neon, made without the face and composited behind or around the subject.
- **Generated stills:** stickers, light leaks, new props, an "extended world" outside the frame for the tall version.
- **Code layers he writes himself:** WebGL/canvas (light sweeps that follow the lettering, particles that move with the BPM, film grain, flicker, glints on metal or glass, letters redrawing in light).
- **Grading:** a color pulse on the beat, a slow light change across the loop.

**4c. Renderer (new, `orfeo-artwork/render/`):**
- A small HTML/WebGL scene runner. Knight's plan becomes a scene file with layers as textures (image, video, shader).
- It renders **frame by frame on virtual time** in the invisible Brave (CDP), at exactly 30 fps, so no frames are dropped. Then ffmpeg encodes it.
- The same tech as the approved breathing background, which keeps it simple.
- The HyperFrames skill can be checked as a ready-made alternative in the spike.

**4d. Zero slop (the critic):**
- After the render, Knight watches his own result (Gemini video understanding) and scores it:
  - Is it alive the whole time, or does it go static?
  - Is the loop seamless?
  - Are faces, text and logo exactly like the cover (no melting, no warped letters)?
  - Is there one clear idea?
  - Does it look like Apple's motion art, or like a generic AI effect?
- If it fails, he makes up to 2 more tries with his own notes, then publishes the best one.
- **Banned:** morphing faces, a "particles everywhere" default, fake lens flares on everything, random zooms, warped text, an image that just wobbles.
- **Variants:** 2–3 concepts per album when there's quota. The best one is used, and the others can be picked in the app later.

**4e. Batching:** when many songs arrive, he plans them together (one Gemini call can plan several albums), so he doesn't spend one call each.

---

## Spikes to run before the big build (one short session)
1. agy sign-in, the exact hydrogen model id, streaming and resume (see 2a).
2. **Gemini app video** with abdo.knight7: does this account make videos? How many per day? Does it accept a cover image? How long is a clip? One test only.
3. Brave on Xvfb: Gemini, Flow and ChatGPT pages load and work without bot checks.
4. Renderer: a 10 s, 30 fps virtual-time render of one 3-layer scene, measuring time and CPU on this laptop.
5. **Showcase:** Knight makes 3 albums end to end (Billie Jean, netBloc, Brad Sucks). The user judges them before the factory runs on the whole library.

## Order
1. Spikes
2. Phase 0 (rename)
3. Phase 1 (background)
4. Phase 2 (brain)
5. Phases 3 + 4 together (factory + creative director)
6. Showcase: the user OKs it, then turn on the full library

Phase 1 doesn't depend on the others and can move earlier if the user wants to see it first.

## The user's to-do list
1. Say **OK** to this plan (or change the decisions in Phase 0).
2. Sign in to agy once: run `! agy` in the prompt and follow the sign-in.
3. Make sure **abdo.knight7@gmail.com** is signed in to Gemini in Brave. Then I run `kapi brave seed-cookies` so the hidden Brave gets it too.
4. Tell me which other Google and ChatGPT accounts may be used in rotation.
5. Optional: a daily limit for Flow credits.
