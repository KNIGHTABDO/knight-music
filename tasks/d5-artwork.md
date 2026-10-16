# Desktop: animated artwork (m8tec + animated WebP) and artwork palette

Port `KnightMusic/Core/Artwork/AnimatedArtworkService.swift` (+ any helpers it uses) and `ArtworkPalette.swift`. Read CLAUDE.md
"Animated artwork" section — it is the spec.

## Files you own
`core/artwork/animatedArtwork.ts` (stub), `core/artwork/palette.ts` (stub), `ui/design/AnimatedArtwork.tsx` (stub), new files under
`core/artwork/`, your own CSS (paths under `desktop/src/renderer/src/`). Nothing else. Keep the stub exports/signatures exactly.

## Items
1. **Lookup**: `GET https://artwork.m8tec.top/api/v1/artwork/search?artist=<first artist>&album=<cleaned album>` → JSON
   `{ url: <square master .m3u8>, url_tall: <3:4 master .m3u8>, ... }`; 404/empty = none. Clean album name like the Swift code
   (strip "(Deluxe…)", "[…]", " - Single", " - EP"). Cache the lookup result INCLUDING "none" per albumId (read schema.sql: there is an
   animated-artwork cache table on iOS — if `schema.sql` has one use it, else use localStorage key `animArt:<albumId>` with a 30-day
   TTL for "none"). Only when `useSettings().animatedArtworkEnabled` and online. Note the main-process CSP/CORS: renderer `fetch` to
   artwork.m8tec.top — check `index.html` CSP `connect-src`; if blocked, report it to the integrator (do not edit index.html).
2. **Variant pick**: parse the master playlist (`#EXT-X-STREAM-INF` with CODECS/RESOLUTION), choose H.264 (`avc1`) ≈1080px (largest
   ≤ 1080 if available, else smallest avc1); fetch the variant playlist; it references ONE fragmented MP4 via `#EXT-X-MAP:URI=…` /
   segment URIs with `#EXT-X-BYTERANGE` — resolve the single file URL relative to the playlist URL. Download the WHOLE mp4 with
   `km.files.download(url, 'artwork/<albumId>-square.mp4' | '-tall.mp4', jobId)` (dedupe concurrent requests per album), and return
   `km-file://artwork/<albumId>-square.mp4`. Already-downloaded files: check `km.files.exists` first.
   Verify with real data: `curl -s "https://artwork.m8tec.top/api/v1/artwork/search?artist=Taylor%20Swift&album=Midnights"` and curl
   the master/variant playlists to see the real format before coding the parser.
3. **WebP/GIF fallback**: if no m8tec result, fetch `client.coverArtURL(album coverArt, 600)` bytes; detect animated WebP (RIFF/WEBP with
   `ANIM` chunk) or GIF with >1 frame. Chromium plays animated WebP/GIF natively in <img>, so for the desktop just return the cover URL as
   `square` with a `kind: 'image'` flag (extend the `AnimatedArtwork` interface with an optional `kind?: 'video'|'image'`) — no conversion.
4. **useAnimatedArtwork(song)**: async-resolves per album (memoized in-memory map + promise dedupe), returns `{square?, tall?, kind}` or
   undefined; re-renders when ready.
5. **AnimatedArtworkView({src, className})**: `<video muted loop playsInline autoPlay>` (or `<img>` for kind image; detect by
   extension/flag) with fade-in on `canplay`, object-fit cover; pauses when the document is hidden (`visibilitychange`) to save CPU.
   Must never route through the player's AudioContext.
6. **usePalette(coverArt)**: load the cover (`client.coverArtURL(coverArt, 64)`, crossOrigin anonymous — check the img loads with CORS;
   if canvas is tainted, fall back by fetching the bytes and `createImageBitmap(blob)`), downsample to 24×24 on an OffscreenCanvas, extract
   4 dominant colors (port ArtworkPalette.swift quantization; ensure enough darkness for white text), memoize per coverArt (LRU 200).
   Return the `Palette` shape from the stub (read it; you may add fields).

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
