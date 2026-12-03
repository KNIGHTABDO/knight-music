# Handoff — 2026-10-16
## Goal
Port the Knight Music iOS app to a Linux desktop app (Electron + React + TS in `desktop/`, branch `desktop/foundation`)
with full feature parity, smooth and polished (Arpeggi/Liquid-Glass look). No mockups/fake data.

## Done
- Waves 1–2 merged (library, search, details, playlists, genres, radio, full player, synced lyrics, queue, sleep timer,
  downloads, settings/multi-server, animated artwork, scrobbling, MediaSession/MPRIS). Typecheck clean.
- 17bd40b: full player — wide layout keeps compact artwork+controls beside lyrics/queue, glass close chevron top-left,
  animated dismiss centralised in `app/uiState.ts` (`playerClosing`, `ui.closePlayer()`), Esc closes panel first then player.
- Gemini research done: `notes/port-automix.md`, `notes/port-hermes.md`, `notes/port-misc.md` (gap analysis).
- (Non-project) Brave HW decode: user launcher `~/.local/share/applications/brave-browser.desktop` with VA-API flags +
  `--render-node-override=/dev/dri/renderD128` (Intel; Brave was picking NVIDIA node). User still to confirm
  `VaapiVideoDecoder` in brave://media-internals.

## State
- Not pushed/merged to main (only on user request). Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- App running: prod build, `electron --remote-debugging-port=9444 .` from `desktop/`, signed in to user's server (account "Knight").
- KNOWN BUG to fix: full player's animated background keeps rendering when paused / window hidden → ~70% CPU+GPU.
  Pause the animation when not playing, when `document.hidden`, or when the player is closed.

## Next steps
1. Fix the paused/hidden full-player background CPU bug (PlayerBackground.tsx / player.css), verify CPU drops, commit.
2. Write agy briefs from the notes: `tasks/_desktop-common.md` + `tasks/d7-automix.md` (dual-deck Web Audio, /automix/v1
   plan API, LAN :4534 / tailnet /automix, queue cards, preview), `tasks/d8-hermes.md` (Knight tab, /v1/runs SSE,
   knight-added parser, ArrivalWatcher), `tasks/d9-misc.md` (update checker+banner, transfers pill/sheet, lyrics
   tap-to-sync/±0.1s/blur/1⁄3 anchor, MPRIS star/track no., Home Up Next + playlists shelf). Give each exact allowed files.
3. Run with `~/.claude/skills/gemini-subagents/scripts/gemini-task.sh write gem/<name> tasks/<name>.md desktop/foundation`,
   launches staggered `sleep 3`, in background; then review diffs, merge, typecheck, rebuild, test via CDP.
4. Later: packaging (AppImage/deb); re-measure smoothness on a quiet machine.

## Key files
- desktop/src/renderer/src/ui/player/{FullPlayer.tsx,player.css,PlayerBackground.tsx,LyricsPanel.tsx}
- desktop/src/renderer/src/app/uiState.ts, ui/shell/hotkeys.ts, core/playback/playerEngine.ts
- notes/port-*.md — gap analysis to brief agents from
- iOS refs: KnightMusic/Core/AutoMix, Core/Playback/PlayerEngine+AutoMix.swift, Core/Hermes, UI/Knight
- Scratchpad tools (`/tmp/claude-1000/-home-knight-Desktop-projects-knight-music/198ec5d8-49bb-4ea6-9167-37e2d4185587/scratchpad`):
  cdp.mjs (`eval`/`shot`, port 9444), cdpp.mjs (PORT env), gesture.mjs, perf.js

## Gotchas
- Typecheck: `npm --prefix desktop run typecheck; echo $?` (check exit code). Build: `cd desktop && npx electron-vite build`,
  then `node cdp.mjs eval "location.reload()"`.
- Agents commit the `desktop/node_modules` symlink → before merge `git rm --cached desktop/node_modules && git commit --amend`
  in the worktree; if broken: `rm desktop/node_modules && npm install && node node_modules/electron/install.js`.
- Kill app by PID (`ps -eo pid,args | grep "[d]ist/electron --remote"`), never `pkill -f`.
- Machine: 4 cores, 7.7 GB RAM, heavy swap; automix service (PID 1454, + niced ffmpeg) and Brave share CPU — don't kill them.
  Perf numbers are noisy.
- Server password: never write it into committed files or briefs (user `knight`).
- Untracked `tasks/o*.md` are from an old iOS session — leave them.
- Bluetooth headset: keep `a2dp-sink` (SBC), never SBC-XQ.
- 3 stale `claude -p` sessions (~500 MB) and pausing automix: awaiting user OK, don't touch.
