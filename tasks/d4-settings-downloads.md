# Desktop: settings + downloads

Port `KnightMusic/UI/Settings/*` (SettingsView, ServersView, AddressesView, PlaybackSettingsView, StorageView, CustomizeView,
ServerStatusView/ServerInfoFetcher, AboutView, DiagnosticsView) and `KnightMusic/Core/Downloads/DownloadManager.swift`,
`StorageManager.swift`. Skip HermesSettingsView/Updates (iOS only).

## Files you own
`core/downloads/**` (stub `downloads.ts`), `ui/screens/Downloads.tsx` (stub), `ui/screens/settings/**` (stub `Settings.tsx`; add one
file per page), your own CSS files (paths under `desktop/src/renderer/src/`). Nothing else.

## Items
1. **downloads.ts** — keep exports `localFileURL(songId): string | undefined` (SYNCHRONOUS: keep an in-memory map songId→relativePath
   loaded from the `download` table on startup and kept updated; return `km-file://<relativePath>`), and `downloads.download(songs:
   Song[])` / `downloads.remove(songIds: string[])` (check the stub's exact signatures and keep them). Queue with 2 concurrent jobs using
   `km.files.download(client.downloadURL(id) or streamURL with settings().downloadMaxBitRate/downloadFormat, 'downloads/<id>.<ext>', jobId)`;
   progress via `km.files.onProgress` → `download` row (state 'queued'|'downloading'|'done'|'failed', progress, bytes, errorMessage);
   cancel; retry failed; resume queued on startup; `useDownloadState(songId)` hook; `downloads.removeAll()`, `downloads.totalBytes()`.
   Also make album/playlist download helpers: `downloads.downloadAlbum(albumId)` (songs from DB).
   "Manual offline mode" (`settings().manualOfflineEnabled`) is read by others; nothing to do here beyond Settings toggle.
2. **Downloads screen**: Page "Downloads": active jobs section (progress bars, cancel), then downloaded songs grouped by album (album
   artwork, title, size), right-click → remove; header shows total size + "Remove All" (in-app confirm). Empty state text.
3. **Settings** (`Settings()` root list + `SettingsPage({page})` pushed via `router.push({kind:'settingsPage', page})`): Apple-style inset
   grouped sections (rounded 12px rows on `#1c1c1e`, NOT glass — content), red action rows. Pages:
   - **Servers**: accounts list (from `useApp().accounts`, active checkmark), switch (`switchAccount`), add server (reuse the Login
     form component if exported — read `ui/screens/Login.tsx`; otherwise a form calling `signIn`), remove (`km.accounts.*` — read preload).
   - **Addresses** for the active account: ordered list of URLs with reachability badge (ping via `client`/fetch `rest/ping`), add,
     delete, reorder (up/down), save through the accounts API in preload; show which address is in use.
   - **Playback**: streaming quality (maxBitRate: Original/320/256/192/128), format (original/mp3/opus), download quality, gapless,
     AutoMix, ReplayGain mode, scrobbling, sync play queue with server, show ratings — all `updateSettings`.
   - **Storage**: downloads size + Remove All, stream cache size + limit selector (`streamCacheLimitMB`) + Clear (call
     `streamCache.clear/sizeBytes` from `core/playback/streamCache.ts` — being written by another agent; import it, the integrator wires it),
     artwork cache note.
   - **Customize**: accent color swatches (red #FA2D48 default, pink, orange, yellow, green, teal, blue, indigo, purple) → `accentColorHex`;
     "Reduce glass effects" → `glassLite`; animated artwork toggle.
   - **Library**: last sync time (account.lastSyncAt), "Sync Now" (`syncNow()`), "Force Full Sync" (`syncNow(true)`), "Force Quick Scan"
     (`client.startScan` — check name) with scan status polling; counts of songs/albums/artists from DB.
   - **Server Status** (ServerStatusView): server version, type, OpenSubsonic extensions, scan status, ping latency.
   - **About**: app version (`km` exposes it? read preload; else package version via import.meta.env if available), links, licenses line.
   - **Log Out** red row (in-app confirm) → `signOut()`.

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
