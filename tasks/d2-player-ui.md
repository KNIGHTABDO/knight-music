# Desktop: full player, queue, lyrics, keyboard shortcuts

Port `KnightMusic/UI/Player/*` (FullPlayerView, PlayerBackgroundView, PlayerScrubberView, PlayerTransportBar, PlayerVolumeRow,
PlayerBottomBar, QueueView, LyricsView, LyricsTimeline, LyricsOffsetStore) to the desktop. Look at the target design image
`docs/screenshots/ipad-player.jpg` (open it) — match it: artwork large on the left with soft shadow; on the right title (20pt+
semibold), artist (accent/secondary, click → `router.open('artists', {kind:'artist', id})` + close player), heart (star/unstar),
5-star rating (when `useSettings().showRatings`), ••• button; scrubber with elapsed / center stream info / remaining; transport
(shuffle · previous · play/pause · next · repeat); volume row; bottom row of round glass buttons: output device · playback settings ·
dismiss chevron (closes) · lyrics · queue · sleep timer.

## Files you own
`desktop/src/renderer/src/ui/player/**` (stub `FullPlayer.tsx`), `desktop/src/renderer/src/core/lyrics/**`,
`desktop/src/renderer/src/ui/shell/hotkeys.ts` (stub). Nothing else.

## Items
1. **FullPlayer** (`export function FullPlayer()`, rendered by Shell while `useUI().playerOpen`): fixed full-window overlay
   (z-index above sidebar), opens with a smooth zoom/scale+fade spring animation and closes the same way (Esc / chevron / drag
   down). Responsive: side-by-side layout when wide (≥ 1000px), stacked when narrow. Draggable title-bar strip at top (`.drag`
   class, controls `.no-drag`); leave 150px at the top-right for the window controls.
2. **Background** (PlayerBackgroundView.swift): animated blurred gradient from `usePalette(song.coverArt)` (from
   `core/artwork/palette.ts`; may return undefined → fall back to a heavily blurred, darkened, scaled copy of the cover image).
   If `useAnimatedArtwork(song)` (from `core/artwork/animatedArtwork.ts`) returns `square`/`tall`, show the animated artwork with
   `<AnimatedArtworkView src=… />` (from `ui/design/AnimatedArtwork.tsx`) in place of the static artwork (crossfade). Do not edit those files.
3. **Heart + rating**: star/unstar via `client.star/unstar` and rating via `client.setRating` (check exact names in subsonic.ts),
   then update the `song` table row (`db.write([{sql:'UPDATE song SET starred=? WHERE id=?', params:[...]}], ['song'])`) and
   the in-memory queue song (`usePlayer.setState`). Optimistic, revert + toast on failure. ••• → `openSongMenu(e, song)` from
   `ui/design/SongMenu.tsx`.
4. **Scrubber**: custom slider (pointer drag with capture, hover-enlarges like Apple), seeks on release, shows elapsed/remaining
   with `formatTime`. Center label = `usePlayer().streamInfo` if that field exists, else build it from `source`, `song.suffix`,
   `song.bitRate` (e.g. "Streaming • MP3 • 249 kbps"). Volume row: speaker icons + slider bound to `player.setVolume`.
5. **Output device** button: popover listing `navigator.mediaDevices.enumerateDevices()` kind 'audiooutput' (labels), current
   = `usePlayer().outputDeviceId`, select → `player.setOutputDevice(deviceId)`. Refresh on `devicechange`.
6. **Playback settings** popover (PlaybackSettingsSheet.swift): toggles for gapless, AutoMix, ReplayGain mode, quality
   (`updateSettings`). **Sleep timer** popover: off / 5 / 15 / 30 / 45 / 60 min / end of song → `sleepTimer.set(...)` from
   `core/playback/sleepTimer.ts` (`useSleepTimer` for remaining time display).
7. **Queue panel** (QueueView.swift; `ui.setPlayerPanel('queue')`): right-hand glass panel inside the player: "Playing Next"
   list from `usePlayer().queue` after `index` (artwork, title, artist), click → `player.jump(i)`, drag handle to reorder
   (`player.moveInQueue(from,to)`, use native pointer events — no new deps), remove button (`player.removeFromQueue`),
   "Clear" (`player.clearUpNext`), shuffle/repeat toggles in the header, history (songs before index) collapsible. Virtualize if long.
8. **Lyrics panel** (LyricsView/LyricsTimeline/LyricsOffsetStore): `core/lyrics/lyrics.ts` fetches
   `getLyricsBySongId` (OpenSubsonic structured lyrics; read subsonic.ts) and falls back to `getLyrics(artist,title)`; cache JSON
   in table `lyrics(songId, json, fetchedAt)`; read cache first (offline). Synced lyrics: active line highlighted and auto-scrolled
   to center (smooth), past lines dimmed, click a line → `player.seek(line.start)`; per-song offset adjust (±0.5 s buttons, stored
   in localStorage). Unsynced: plain scrolling text. None: "No lyrics" message.
9. **Hotkeys** (`useGlobalHotkeys`, already mounted in Shell): Space play/pause (ignore when typing in input/textarea),
   ←/→ seek ∓5 s, Shift+←/→ previous/next, ↑/↓ volume, L lyrics, Q queue, Esc close player, Ctrl+F → `router.select('search')`.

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
