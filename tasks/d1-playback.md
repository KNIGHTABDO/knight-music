# Desktop: playback engine (sources, gapless, ReplayGain, scrobbling, queue persistence, sleep timer)

Port `KnightMusic/Core/Playback/*` (PlayerEngine*.swift, PlayQueueStore, Scrobbler, SleepTimer, StreamCache, PlaybackSupport) into
`desktop/src/renderer/src/core/playback/`. The current `playerEngine.ts` is a working basic engine (one <audio> element →
MediaElementSource → GainNode → destination, MediaSession for MPRIS). Keep every exported name and signature in it
(`usePlayer`, `currentSong`, `useCurrentSong`, `player.play/togglePlayPause/next/previous/jump/seek/enqueue/removeFromQueue/
moveInQueue/clearUpNext/playRadio/setOutputDevice/setVolume/setRepeatMode/cycleRepeat/toggleShuffle/element`, state fields).
Other agents' UI depends on them. You may add fields/methods. Split into several files (e.g. `audioGraph.ts`, `sources.ts`,
`scrobbler.ts`, `queueStore.ts`, `streamCache.ts`, `sleepTimer.ts`) with `playerEngine.ts` as the facade.

## Files you own
`desktop/src/renderer/src/core/playback/**` (incl. the stub `sleepTimer.ts`). Nothing else. (`core/downloads/downloads.ts` is
another agent's: just call its exported `localFileURL(songId)`, which returns a km-file URL or undefined.)

## Items
1. **Source selection** (PlayerEngine+Playback.swift): for each song use, in order: `localFileURL(song.id)` → `'downloaded'`;
   a stream-cache file → `'cached'`; else `client.streamURL(song.id, maxBitRate, format)` from `settings()` (0/'' = original) →
   `'streaming'`. Set `usePlayer.source` accordingly (used for the "Streaming • MP3 • 249 kbps" label).
2. **Stream cache** (StreamCache.swift): after a streamed song has played ≥ 30 s (or fully buffered), fetch it into the file store
   with `km.files.download(url, 'cache/<songId>.<suffix>', jobId)` in the background (no UI blocking; at most 1 concurrent), record
   in table `cachedSong` (songId, relativePath, bytes, lastAccess, quality), update lastAccess on play, and evict least-recently-used
   files (`km.files.remove`) when total exceeds `settings().streamCacheLimitMB`. Export `streamCache.clear(): Promise<void>` and
   `streamCache.sizeBytes(): Promise<number>` for Settings.
3. **Gapless** (`settings().gaplessEnabled`): keep TWO <audio> elements (decks A/B), each with its own MediaElementSource → own
   GainNode → shared master gain (volume) → destination. ~15 s before the end, preload the next song (respect repeat/shuffle) on the
   idle deck; at `ended` (or slightly before using `currentTime`), start the idle deck immediately and swap roles, so there is no
   gap. `player.element` returns the active deck. Expose `getDecks(): { active, idle, context, masterGain, deckGain(el) }` for the
   upcoming AutoMix module (crossfades between decks).
4. **ReplayGain** (`settings().replayGainMode` 'off'|'track'|'album'): per-deck gain = 10^(gainDb/20), clamp so peak*gain ≤ 1,
   using `song.replayGain` (fields trackGain/albumGain/trackPeak/albumPeak).
5. **Scrobbler** (Scrobbler.swift): when a song starts → `client.scrobble(id, submission=false)` (now playing); after ≥ 50% or
   ≥ 4 min played (real listening time, not seeks) → submission=true once. If offline/failing, insert into `pendingScrobble` and flush
   oldest-first when back online (window `online` event and after each successful request). Honors `settings().scrobblingEnabled`.
   Read `subsonic.ts` for the exact scrobble method signature.
6. **Queue persistence** (PlayQueueStore.swift): save queue (song objects), index, position, shuffle/repeat to localStorage key
   `playQueue:<accountId>` (throttled ≤ 1/5 s and on pause/`beforeunload`); restore on startup paused at the saved position.
   Expose `restoreQueue(): Promise<void>` and call it yourself when `useApp` reaches phase 'ready' (subscribe to the store).
   If `settings().syncPlayQueueWithServer`, also `client.savePlayQueue` (throttled) — check subsonic.ts for the method.
7. **Sleep timer** (SleepTimer.swift): replace the stub. Minutes → fade volume out over the last 10 s then pause; 'endOfSong' →
   pause when the current song ends instead of advancing. `useSleepTimer` exposes `mode` and `endsAt`.
8. **Robustness**: on a media error for a streamed song, retry once (same position); if it fails again, toast + skip to next.
   Skip to next on 404. Keep MediaSession metadata/position updated for both decks. Radio (`player.playRadio`) keeps working.
9. Stream info: add `streamInfo` to state: e.g. `'Streaming • MP3 • 249 kbps'`, `'Downloaded • FLAC • 1411 kbps'`,
   `'Cached • …'` (format/bitrate = transcoded target when maxBitRate/format set, else song.suffix/bitRate). Port the label logic
   from the Swift player scrubber / PlaybackSupport if present.

## Shared rules for the desktop wave (mandatory — read carefully)
- Project: **Knight Music Desktop** in `desktop/` — an Electron 44 + React 19 + TypeScript (strict) Linux port of the native
  iOS app in `KnightMusic/` (SwiftUI). The Swift code is the SPEC: open and read the Swift files named in your brief and port
  their behavior faithfully. Also read `CLAUDE.md` (product rules: no mockups, no fake data, no placeholders, everything works
  end to end against the real Navidrome server) and the desktop code you call into. NEVER invent an API: open the file and use
  the exact exported names.
- Several agents edit this repo AT THE SAME TIME, each in different files. Only edit/create the files listed under
  "Files you own". Files marked `// STUB — owned by <you>` are yours: replace them entirely but keep the exported
  names/signatures written in the stub. If another file must change, do NOT edit it; mention it in your final response.
- Setup + verification (do this): `ln -sfn /home/knight/Desktop/projects/knight-music/desktop/node_modules desktop/node_modules`
  then `cd desktop && npm run typecheck` must print no errors before you finish. Do NOT run `npm install`, do not add
  dependencies, do not launch Electron (`npm run dev`) — the integrator runs the app. Do not commit node_modules.
- Architecture (read these files):
  - `src/main/*` Electron main (only `d-settings` may touch main/preload, see its brief). Renderer talks to main via
    `window.km` (`src/preload/index.ts`): `km.db.{all,get,write,upsert,onChanged}`, `km.files.{download,cancel,exists,list,remove,onProgress}`,
    `km.accounts.*`, `km.log`. Stored files are played/displayed via URL `km-file://<relative path>` (e.g. `km-file://downloads/ab12.mp3`;
    the first path segment becomes the URL host — that is fine, the protocol joins host+path).
  - `src/main/schema.sql` = the SQLite schema (same as iOS, incl. FTS5 `songFts/albumFts/artistFts`). Read it.
  - Renderer `src/renderer/src/`: `app/appModel.ts` (zustand `useApp`: `client: SubsonicClient | undefined`, `account`, `offline`),
    `app/router.ts` (`router.push/pop/select/open`, `Route` union), `app/uiState.ts` (`useUI`, `ui.openPlayer/closePlayer/setPlayerPanel`),
    `core/api/subsonic.ts` (SubsonicClient: every endpoint + `streamURL/downloadURL/coverArtURL`; methods throw `SubsonicError`),
    `core/api/models.ts`, `core/library/db.ts` (`db.all/get/write(statements, tables)/upsert`, `useLiveQuery(fetch, tables, deps)` —
    re-runs when any listed table changes; `db.write` must list every table it changes so live queries refresh),
    `core/library/repository.ts` (read queries; do NOT edit — put new queries in your own module file),
    `core/playback/playerEngine.ts` (`player.*`, `usePlayer`, `useCurrentSong`), `core/support/settings.ts` (`useSettings`,
    `settings()`, `updateSettings`), `core/support/toasts.ts` (`toast(msg, 'error'|'info')`, `errorMessage(e)`),
    `core/support/log.ts` (`log.info/error(message, category)`).
  - Offline-first: screens read the local DB mirror via `useLiveQuery`; the network only feeds the DB or performs actions
    (star, rate, playlist edits → call server, then write the DB so live queries update). Never block UI on the network for data
    already in the DB.
- Design (match Apple Music / Arpeggi on iPad, dark, accent red via CSS var `--accent` / `rgb(var(--accent-rgb))`):
  - Tokens in `styles/tokens.css` (spacing `--s-*`, `--margin`, radii `--r-*`, font sizes `--f-*`, `--label/-2/-3`, `--separator`,
    easings `--spring/--snappy`). Glass classes in `styles/glass.css`: `.glass` (+ `.strong`, `.capsule`, `.circle`, `.interactive`
    with `onPointerMove={trackGlassPointer}` from `ui/design/GlassFilters`), `.glass-button` (+ `.icon`, `.small`, `.prominent`, `.tinted`).
    Glass ONLY on controls/navigation layer (buttons, toolbars, floating panels, menus), never on content rows/tiles/artwork.
  - Reuse components: `ui/design/Page.tsx` (`<Page title toolbar>`; `usePageScroll()` for virtualizers), `Artwork`, `AlbumTile`,
    `Carousel`, `SectionHeader`, `SongRow`, `format.ts` (`formatTime`), `AlbumGrid` (`ui/screens/AlbumGrid.tsx`). Look at
    `ui/screens/Artists.tsx` / `Songs.tsx` for the virtualized-list pattern (@tanstack/react-virtual) — use it for any list that can
    exceed ~200 rows. Icons: `lucide-react` only.
  - Put your CSS in your own new file(s) (e.g. `styles/<module>.css` or `ui/<area>/<Name>.css`) imported from your component.
    Do NOT edit `styles/app.css`, `tokens.css`, `glass.css`, `base.css`.
  - Large title 34pt bold (`.large-title`), section header 22pt bold + chevron, rows 17/15pt, inset hairline separators.
    Motion: spring transitions, no jank; every loading/empty/error state handled (empty text in `.secondary`).
- Code style: small focused files, one main component per file, names over comments (comment only non-obvious "why"), async/await,
  no `any` unless unavoidable, no non-null assertions on network data. Errors: `log.error` + `toast(...,'error')` when user-facing;
  never swallow (`catch {}` only with a stated reason). No placeholder/sample data, no TODOs, no "coming soon".
- Final response: max 15 lines — what you did per numbered item, anything not done and why, files outside your list that need a change.
