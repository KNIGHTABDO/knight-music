# Desktop: playlists, genres, radio, albums toolbar

Port `KnightMusic/UI/Library/PlaylistsView.swift`, `UI/Detail/PlaylistDetailView.swift`, `UI/Library/GenresView.swift`,
`UI/Detail/GenreDetailView.swift`, `UI/Library/RadioStationsView.swift`, `UI/Library/AlbumsView.swift` (sort/filter),
`UI/Home/PlaylistTile.swift`.

## Files you own
`ui/screens/Playlists.tsx`, `PlaylistDetail.tsx`, `Genres.tsx`, `GenreDetail.tsx`, `Radio.tsx` (all stubs), `ui/screens/Albums.tsx`,
new `core/library/collectionQueries.ts`, new `core/library/playlistActions.ts`, new `ui/design/PlaylistTile.tsx`, your own CSS files
(paths under `desktop/src/renderer/src/`). Nothing else. The song context menu is another agent's: call
`openSongMenu(e, song, {playlistId})` from `ui/design/SongMenu.tsx` on row right-click / ••• (it exists as a stub with that signature).

## Items
1. **Playlists**: grid of `PlaylistTile` (cover via `Artwork` with playlist coverArt, name, "N songs"), sorted by name; toolbar glass
   capsule with "New Playlist" (+) → inline glass dialog (name field) → `client.createPlaylist` then `storePlaylist` from
   `core/library/syncEngine.ts` (exported) so the DB updates. Right-click a tile: Play, Shuffle, Rename, Delete (confirm dialog in-app).
2. **PlaylistDetail({id})**: header (artwork 240px, name, owner, "N songs, H hr M min", comment), Play/Shuffle glass buttons, ••• menu
   (Rename, Edit description, Delete, Download all → `downloads.download(songs)` from `core/downloads/downloads.ts`), song rows from
   `playlistEntry` join `song` ordered by position. Refresh from server on open (`getSyncEngine()?.refreshPlaylist(id)` from appModel —
   read it) without blocking. Drag-reorder rows (pointer events, no deps) → `client.updatePlaylist` (Subsonic has no move: remove all
   indexes + re-add in new order, or use `createPlaylist(playlistId, songIds)` overwrite — read subsonic.ts and pick the correct
   documented call) then rewrite `playlistEntry`. Remove row → `songIndexToRemove`. All in `playlistActions.ts`, optimistic + revert on error.
3. **Genres**: list of genres from `genre` table (name, "N albums · M songs"), sorted by name, colored square tiles (deterministic hue
   from name, no images needed — Apple style). Click → `router.push({kind:'genre', name})`.
4. **GenreDetail({name})**: Albums grid (DB albums with that genre) + Songs section (first 50, "See all" expands, virtualized),
   Play/Shuffle all songs of the genre.
5. **Radio** (`RadioStations`): rows from `radioStation` table (name, home page), click → `player.playRadio(station)` (read the signature
   in playerEngine.ts), add/edit/delete via `client.createInternetRadioStation/update/delete` (check names) then refresh table.
   Fetch `getInternetRadioStations` on open and upsert.
6. **Albums toolbar**: in `Albums.tsx` put a top-right glass capsule toolbar (`<Page toolbar>` prop — read Page.tsx) with Sort menu
   (Title, Artist, Year, Recently Added, Most Played; persisted in localStorage) and filter toggle "Favorites" / "Downloaded".
   Keep using `AlbumGrid`; put the queries in `collectionQueries.ts`.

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
