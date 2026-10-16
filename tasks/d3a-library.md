# Desktop: song menu, search, artist detail + top songs, album detail actions

Port `KnightMusic/UI/Detail/SongActionsMenu.swift`, `UI/Search/SearchView.swift`, `UI/Detail/ArtistDetailView.swift`,
`UI/Detail/ArtistTopSongsView.swift`, `UI/Detail/AlbumDetailView.swift` (actions part) to the desktop.

## Files you own
`ui/design/SongMenu.tsx` (stub), `ui/screens/Search.tsx` (stub), `ui/screens/ArtistTopSongs.tsx` (stub),
`ui/screens/ArtistDetail.tsx`, `ui/screens/AlbumDetail.tsx`, new `core/library/libraryActions.ts`,
new `core/library/searchQueries.ts`, new `core/library/artistQueries.ts`, your own new CSS files (all paths under
`desktop/src/renderer/src/`). Nothing else. Other agents own playlists/genres/radio/downloads/settings/player.

## Items
1. **libraryActions.ts**: `setStarred(kind:'song'|'album'|'artist', id, starred)`, `setRating(songId, rating 0-5)`,
   `addToPlaylist(playlistId, songIds)`, `createPlaylistWith(name, songIds)` — call the server (read subsonic.ts for exact names:
   star/unstar/setRating/updatePlaylist/createPlaylist), then update DB rows (`song`/`album`/`artist`.starred, `playlist`/`playlistEntry`
   — read schema.sql) via `db.write(..., [tables])`, toasts on success ("Added to <playlist>") and on error. Other agents may import it.
2. **SongMenu** (`openSongMenu(event, song, {queueIndex?, playlistId?})` + `<SongMenuHost/>` mounted once by Shell): a glass context
   menu (`.glass.strong`, radius 14, positioned at the pointer and clamped to the window, closes on outside click/Esc/scroll, keyboard
   navigable). Items with lucide icons: Play Next (`player.enqueue([song], true)`), Add to Queue, Download / Remove Download
   (`downloads.download(songs)/downloads.remove(ids)` from `core/downloads/downloads.ts` — read the stub's signature, show state via
   `localFileURL`), Love/Unlove, Rating submenu (stars, when `showRatings`), Add to Playlist submenu (list playlists from DB + "New
   Playlist…" with a small inline name prompt — no `window.prompt`), Go to Album, Go to Artist (`router.open('albums'|'artists', route)`
   + `ui.closePlayer()`), Remove from Queue (if queueIndex), Remove from Playlist (if playlistId: `updatePlaylist` songIndexToRemove,
   then DB). Also export `openAlbumMenu(event, album)` (Play, Shuffle, Play Next, Add to Queue, Download album, Love, Go to Artist) and
   attach it to right-click on album tiles inside your screens (do not edit AlbumTile.tsx; wrap with onContextMenu in your screens).
   `SongRow` already opens `openSongMenu(e, song, menu)` on right-click (optional `menu` prop) — just implement the menu.
3. **Search** (SearchView.swift): large title "Search", glass capsule search field at top (autofocus, Ctrl+F focuses it, clear button).
   Local FTS first (instant, offline): `songFts/albumFts/artistFts` MATCH with prefix query (`"term"*` per token, escape quotes), joined
   back to content tables, ranked; then merge `client.search3` results when online (debounced 300 ms, ignore stale responses) — store
   returned songs/albums/artists into the DB? No: just show them merged and de-duplicated by id. Sections: Top Result (big card),
   Artists (circles row), Albums (carousel `AlbumTile`), Songs (`SongRow`, click plays the song list from that row).
   Empty query: show "Recent searches" (localStorage, max 10, removable) and genre chips from the `genre` table
   (click → `router.push({kind:'genre', name})`).
4. **ArtistDetail** (ArtistDetailView.swift): hero header with large circular image (artist image; FALLBACK to the cover of the artist's
   most recent album from DB when `artist.coverArt` is missing — also export `useArtistImage(artistId)` from artistQueries.ts),
   name 34pt bold, Play (glass prominent) / Shuffle buttons (all artist songs from DB, ordered by album year then track), Love button,
   Top Songs section (top 5 from `topSong` table, or fetch `client.getTopSongs(artistName)` and store per schema; "See All" →
   `router.push({kind:'artistTopSongs', id})`), Albums grid (by year desc), Appears On (albums where songs have this artistId but
   album artist differs) if any, About (bio from `getArtistInfo2`, cached in `artistInfo` table, HTML stripped, collapsible "More"),
   Similar Artists row (only those present in the local DB, clickable). Read the current ArtistDetail.tsx first and keep what works.
5. **ArtistTopSongs**: Page with all top songs (numbered `SongRow`s), Play/Shuffle.
6. **AlbumDetail**: keep the existing layout; add Love button and ••• (openAlbumMenu) next to Play/Shuffle, show "More by <artist>"
   carousel at the bottom, genre · year · song count · total duration footer (Apple style), disc headers for multi-disc albums,
   right-click rows → openSongMenu.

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
