# Phase 2 handoff: Knight AI 2 (brain on Gemini via agy)

Branch `phase2/brain`. Not merged, not tagged (the master session does that).

## Choices made (user was away)
- **Route A**: a small Python service `server/orfeo-brain` that speaks Hermes's exact run API, so the app's
  `HermesClient.swift` works without changes. agy (`gemini-4-hydrogen-medium`) does the thinking, one process per turn,
  with `--conversation` for chat memory. Route B (teach Hermes to call agy) was dropped: Hermes is stuck on Meta
  billing (HTTP 402), which we may not fix.
- Port **8650**, bound to 127.0.0.1. Same API key as Hermes (`API_SERVER_KEY`, copied at install time into
  `~/orfeo-brain/.env`, chmod 600, never committed).
- Knight's brief lives in `server/orfeo-brain/workspace/AGENTS.md`. Library facts come from `orfeo-tool`
  (read-only Navidrome + AutoMix DBs).
- Artwork contract: `docs/artwork-api.md` (agreed with the Phase 3 worker).

## What works
- `orfeo-brain.service` (system unit) is installed and running.
- Chat tests: **9/9** on the brain (health, auth, chat, memory, library, top, duplicate, stop, replay).
  Hermes gets 3/9 today because of the 402.
- **Tailscale Funnel :8443 now points at the brain** (public `/health` says `orfeo-brain 2.0.0`; 3/3 public tests
  pass). Hermes is still running on 8642 and was not switched off, so a rollback is one command.
- Artwork tools: `artwork.status/plan/queue/redo`. Tested end to end against the stub factory: Knight queues a job
  and ends the reply with a `knight-artwork` block.
- App (iOS, small, new files mostly):
  - `KnightArtworkParser.swift`: reads ```` ```knight-artwork ```` blocks; `KnightMessage.artworkJobs` (optional,
    old chats still load).
  - `KnightArtworkCard.swift`: live card in chat: preview, status, progress, **Use** and **Redo** (with a note).
  - `ArtworkFactoryClient.swift` + `SubsonicClient.artworkURL(path:)` (`/artwork/...` on the same host behind the
    proxy, port 4535 on a LAN address, Subsonic u/t/s auth).
  - `ToolStepLabel`: friendly labels for `library.*` and `artwork.*` steps.
  - Streaming text hides the JSON block while it arrives.
- iOS CI: first push failed on one Swift error (a nested type in a generic function); fixed in ed027db, BUILD OK.

## What is left
- **The real factory** (Phase 3) must listen on 127.0.0.1:4535 with the paths in `docs/artwork-api.md`. Until then
  `artwork.*` says plainly "factory not reachable". Nothing is running on 4535 now.
- **Funnel path for the app**: Phase 3 (or the master) needs to publish `/artwork` on 443, e.g.
  `tailscale funnel --bg --https=443 --set-path /artwork http://127.0.0.1:4535/artwork`, and check u/t/s auth there.
- The stub factory is opt-in only: `ORFEO_INSTALL_STUB=1 deploy/install.sh`. It never installs if 4535 is busy or
  `orfeo-artwork.service` runs.
- Turn Hermes off for good once the user is happy (it's broken by the 402 anyway): stop its service.
  Not done on purpose.
- Adding a new song (yt-dlp path) was only tested as "duplicate found, nothing added"; a real add was not run so the
  library wasn't changed while the user was away.

## How to test
    cd server/orfeo-brain
    python3 tests/chat_test.py                                   # brain, 9 tests (~5 min)
    python3 tests/chat_test.py --base http://127.0.0.1:8642      # same tests on Hermes
    python3 tests/chat_test.py --base https://desktop-1rsqaqq.tail7d75d9.ts.net:8443 --only health,auth,chat
    deploy/switch.sh status | brain | hermes                     # which brain the Funnel uses / roll back
    journalctl -u orfeo-brain -f                                 # logs
In the app: ask Knight "animate my newest album" → a card appears under the reply.
