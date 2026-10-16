# Desktop: update checker + banner, transfers pill + sheet, lyrics sync tools, Home shelves

Close the remaining iOS → desktop gaps listed in `notes/port-misc.md` (read it). Swift spec files to read:
`KnightMusic/Core/Support/UpdateChecker.swift`, `KnightMusic/UI/Shell/UpdateBanner.swift`, `KnightMusic/UI/Settings/UpdatesSection.swift`,
`KnightMusic/UI/Shell/TransfersIndicator.swift`, `KnightMusic/UI/Player/LyricsView.swift`, `LyricsTimeline.swift`,
`LyricsOffsetStore.swift`, `KnightMusic/UI/Home/HomeView.swift`.

## Files you own
- Stubs to replace (keep export names): `desktop/src/renderer/src/ui/shell/UpdateBanner.tsx`,
  `desktop/src/renderer/src/ui/shell/TransfersPill.tsx` (both already mounted by `Shell.tsx` while the full player is closed).
- New: `desktop/src/renderer/src/ui/shell/TransfersSheet.tsx`, `desktop/src/renderer/src/ui/shell/shellExtras.css`,
  `desktop/src/renderer/src/core/support/updateChecker.ts`.
- `desktop/src/renderer/src/ui/screens/settings/AboutPage.tsx`
- `desktop/src/renderer/src/ui/player/LyricsPanel.tsx` (+ new `ui/player/lyrics.css` if you want; do not edit `player.css`)
- `desktop/src/renderer/src/core/lyrics/**`
- `desktop/src/renderer/src/ui/screens/Home.tsx` (+ new `ui/screens/Home.css` / small new components under `ui/screens/home/`)
Nothing else. Read `ui/shell/MiniPlayer.tsx` and its CSS (in `styles/app.css`) to position your floating UI relative to the mini
player; do not edit them.

## Items
1. **Update checker** (`core/support/updateChecker.ts`, port UpdateChecker.swift, adapted to desktop): the repo
   `KNIGHTABDO/knight-music` publishes iOS releases (`v0.5.5`, assets `KnightMusic.ipa`, `apps.json`) — `releases/latest` is the
   iOS one, so do NOT use it. Use `GET https://api.github.com/repos/KNIGHTABDO/knight-music/releases?per_page=30` and pick the
   newest non-draft release whose `tag_name` starts with `desktop-v` (e.g. `desktop-v0.2.0`) and has an `.AppImage` or `.deb`
   asset. Compare its semver with `await km.appVersion()` (numeric x.y.z compare). Throttle automatic checks to every 6 h
   (timestamp in localStorage), check once ~10 s after startup; manual check ignores the throttle. zustand store:
   `{ status: 'idle'|'checking'|'upToDate'|'available'|'error', release?: { version, notes, pageURL, assetURL, assetName },
   error?, lastChecked? }`. When no desktop release exists at all, that is `upToDate` (not an error). Network errors → `error`
   + `log.error`, no toast for automatic checks.
2. **UpdateBanner**: when `available` and `release.version !== localStorage.dismissedUpdateVersion`: a floating glass capsule
   (`.glass capsule`) centered above the mini player: arrow-down-circle icon, "Knight Music <version> available", "Update"
   (`.glass-button small prominent`, opens `release.pageURL` with `window.open`) and an `X` dismiss button (stores the version).
   Spring in/out animation. Hidden otherwise.
3. **About page — Updates section** (port UpdatesSection.swift): current version (from `km.appVersion()`), status line
   ("Checking…" with spinner, "You're up to date", "Version X available", or the error), release notes snippet (first ~300 chars,
   plain text), "Download <assetName>" action row (opens assetURL) when available, "Check for Updates" action row. Keep the
   existing content of AboutPage.
4. **TransfersPill** (port TransfersIndicator.swift): visible whenever user downloads are active (`useDownloadStore` in
   `core/downloads/downloads.ts` — read it: states queued/downloading) or playback transfers exist
   (`usePlaybackTransfers` in `core/playback/transfers.ts`). Floating glass capsule above the mini player (stack ABOVE the
   update banner if both show): circular progress ring (SVG, accent stroke), download arrow, title `Downloading "<title>"` for one
   item or `Downloading N songs`, percentage. Click → TransfersSheet.
5. **TransfersSheet**: centered glass modal (`.glass strong`, Esc/backdrop closes, spring in): section "Downloads" (each row:
   title, artist, progress bar, received/total MB, cancel button `X` → `downloads.remove([songId])` from downloads.ts, which cancels
   the active job), section "Saving for Playback" from `usePlaybackTransfers` (red "AutoMix" badge when `urgent`).
   Auto-close when everything finishes. Empty sections hidden.
6. **Lyrics** (port LyricsView.swift + LyricsTimeline.swift + LyricsOffsetStore.swift; current desktop code in
   `ui/player/LyricsPanel.tsx`, `core/lyrics/*`):
   - Anchor the active line at 1/3 of the panel height (not center): compute the target scrollTop yourself and animate with
     `scrollTo({ top, behavior: 'smooth' })`; user scroll (wheel/drag) pauses auto-follow for 3 s (keep).
   - Inactive lines 45 % white, active 100 %, distance-based blur exactly like Swift: `distance > 2 ? min(distance - 2, 2) : 0`
     px (CSS `filter: blur()` only on lines within ±8 of the active line to keep it cheap; others just dimmed).
   - Sync adjuster: a glass capsule button at the top showing the offset badge (`+1.2s`, `−0.5s`, or "Sync"); clicking it toggles
     a floating glass panel at the bottom with hint "Lyrics early? tap + • Tap line to sync" and buttons `−0.5s`, `−0.1s`,
     `+0.1s`, `+0.5s`, Reset (replace the current ±0.5 toolbar).
   - Tap-to-sync: while the sync panel is open, clicking a line sets `offset = line.start - currentPlaybackMs - serverOffset`
     (match the Swift sign conventions and the existing `lyricsOffsetStore` units exactly — read both), that line becomes active
     immediately, an inline "Synced" badge shows on it for ~1.5 s, toast "Lyrics synced", panel closes. Outside sync mode a click
     seeks (keep existing behavior).
   - Plain (unsynced) lyrics: no adjuster, no blur, normal scrolling.
7. **Home** (port HomeView.swift): add an "Up Next" shelf at the top (upcoming queue songs after the current one from
   `usePlayer`, max 20, horizontal cards with artwork/title/artist; click → `player.jump(index)`; header click →
   `ui.openPlayer()` + `ui.setPlayerPanel('queue')`; hidden when nothing is queued), keep the 5 album shelves, add a "Playlists"
   shelf (`PlaylistTile` + `Carousel`, from the local DB via `useLiveQuery(() => collectionQueries.playlists(), ['playlist'])` like
   `ui/screens/Playlists.tsx`; click → playlist route). Toolbar (the `<Page toolbar>` slot): "Shuffle All"
   (Shuffle icon: all songs from DB, `player.play(songs, 0, true)`), "Play Random Songs" (Dices: `client.getRandomSongs(50)`; fall back to a random DB sample when offline), and "Ask Knight" (Sparkles → `ui.askKnight('')`).
   Use `.glass-button icon` buttons with `title` tooltips.


## Shared rules for desktop wave 3 (mandatory — read carefully)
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
  - `src/main/*` Electron main and `src/preload/index.ts`: NOBODY edits them this wave. Renderer talks to main via
    `window.km` (`src/preload/index.ts`, read it): `km.db.{all,get,write,upsert,onChanged}`,
    `km.files.{download,cancel,exists,list,remove,onProgress,readText,writeText}` (readText → `string | undefined`; writeText is
    atomic), `km.secrets.{get,set}` (safeStorage-encrypted; `set(key)` without value deletes), `km.appVersion()`, `km.accounts.*`,
    `km.log`. Links with `target="_blank"` (or `window.open(url)`) open in the system browser. Stored files are played/displayed via URL `km-file://<relative path>` (e.g. `km-file://downloads/ab12.mp3`;
    the first path segment becomes the URL host — that is fine, the protocol joins host+path).
  - `src/main/schema.sql` = the SQLite schema (same as iOS, incl. FTS5 `songFts/albumFts/artistFts`). Read it.
  - Renderer `src/renderer/src/`: `app/appModel.ts` (zustand `useApp`: `client: SubsonicClient | undefined`, `account`, `offline`),
    `app/router.ts` (`router.push/pop/select/open`, `Route` union), `app/uiState.ts` (`useUI`, `ui.openPlayer/closePlayer/setPlayerPanel/askKnight(draft)`, `knightDraft`),
    `core/api/subsonic.ts` (SubsonicClient: every endpoint + `streamURL/downloadURL/coverArtURL`; methods throw `SubsonicError`),
    `core/api/models.ts`, `core/library/db.ts` (`db.all/get/write(statements, tables)/upsert`, `useLiveQuery(fetch, tables, deps)` —
    re-runs when any listed table changes; `db.write` must list every table it changes so live queries refresh),
    `core/library/repository.ts` (read queries; do NOT edit — put new queries in your own module file),
    `core/playback/playerEngine.ts` (`player.*`, `usePlayer`, `useCurrentSong`; dual-deck gapless engine, `getDecks()`), `core/support/settings.ts` (`useSettings`,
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
    `Carousel`, `SectionHeader`, `SongRow`, `PlaylistTile`, `SongMenu` (context menu host), `format.ts` (`formatTime`), `AlbumGrid` (`ui/screens/AlbumGrid.tsx`). Look at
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
