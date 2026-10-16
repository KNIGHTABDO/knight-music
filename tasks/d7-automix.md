# Desktop: AutoMix (beat-matched DJ transitions), queue card, preview, showcase

Port AutoMix from the iOS app to the desktop player. The spec is the Swift code plus the server planner. Read ALL of these before
coding: `notes/port-automix.md` (summary of everything below, with formulas and UI text), `KnightMusic/Core/AutoMix/*.swift`
(AutoMixPlan, AutoMixClient, AutoMixSummary, MixTap), `KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift`,
`KnightMusic/UI/Player/AutoMixQueueCard.swift`, `KnightMusic/UI/Player/AutoMixPreviewSheet.swift`,
`KnightMusic/App/AutoMixShowcase.swift`, `server/automix/automix/planner.py` (only to understand the plan fields; do not edit).
Then read the current desktop engine: every file in `desktop/src/renderer/src/core/playback/` (dual-deck gapless engine:
`audioGraph.ts` decks A/B → per-deck GainNode → master gain; `playerEngine.ts` facade; `streamCache.ts`; `sources.ts`).
`settings().autoMixEnabled` already exists (core/support/settings.ts) and is toggled in PlaybackSettingsModal and PlaybackPage.

The server is live: `GET <autoMixURL('health')>` → `{"ok":true}`. Build every URL with the existing
`client.autoMixURL(path, params)` in `core/api/subsonic.ts` (it already adds Subsonic auth and picks port 4534 on LAN, or the
`/automix` path on 443). For POST use `fetch(client.autoMixURL('plans'), { method: 'POST', headers: {'Content-Type':
'application/json'}, body: JSON.stringify({ pairs }) })`.

## Files you own
- `desktop/src/renderer/src/core/playback/**` (all existing files; keep every exported name/signature in `playerEngine.ts`,
  you may add exports). `core/playback/transfers.ts` is a store the transfers pill (another agent) reads: keep its interface
  exactly and FEED it from the stream cache (every stream-cache download adds/updates/removes an entry; `urgent: true` when it
  is the incoming song of an upcoming AutoMix transition).
- New: `desktop/src/renderer/src/core/automix/**` (plan types, client + disk cache, prefetch, scheduler/session, showcase).
- New: `desktop/src/renderer/src/ui/automix/**` (AutoMixQueueCard.tsx, AutoMixPreview.tsx, AutoMixTimeline.tsx, automix.css).
- `desktop/src/renderer/src/ui/player/QueuePanel.tsx`: ONLY add `<AutoMixQueueCard />` at the top of the panel (above Up Next)
  when `autoMixEnabled` and there is a next song. Do not restyle the rest.
- `desktop/src/renderer/src/ui/screens/settings/PlaybackPage.tsx`: ONLY the AutoMix section — keep the toggle, add a row button
  "See How AutoMix Blends the Next Song" (opens the preview) and set the footer to exactly: "Songs blend into each other like a DJ
  set: beats are matched and tempos eased together, using an analysis of your library made by the AutoMix service on your
  server. Continuous albums stay gapless."

## Items
1. **Types** (`core/automix/plan.ts`): `AutoMixPlan`, `AutoMixDeckPlan`, `AutoMixTrackSummary` exactly as in the notes §3
   (PLAN version 3; keyframes are `[mediaTimeSeconds, value][]`). `isMix(plan)` exactly like AutoMixPlan.swift. Export
   `SUPPORTED_PLAN_VERSION = 3`; ignore plans of other versions.
2. **Client + cache** (`core/automix/autoMixClient.ts`, port AutoMixClient.swift): `plan(from, to)`, `plans(pairs)` (POST, ≤ 50
   pairs), `analysis(songId)`, `matches(from, limit=12)`, `showcase(limit=50)`, `status()`. Network first; on failure fall back to
   the disk cache. Disk cache = `km.files.writeText('automix/<safe(from)>__<safe(to)>.json', JSON)` / `readText`, with a 7-day
   TTL (store `{savedAt, plan}`); persist ONLY `final === true` plans of the supported version; keep an in-memory Map too.
   Read the Swift code for the response shapes of /matches and /showcase (song ids) and decode defensively (no `any` leaks).
3. **Prefetch**: whenever the queue/index changes and AutoMix is on, take the current song + up to 20 upcoming (respect
   repeat/shuffle order as the engine plays it), build consecutive pairs, dedupe by `"from>to"`, and POST them in one request
   (debounced ~1 s). Also make sure the NEXT song's audio is local before its transition: call the stream cache to fetch it
   (local download → nothing to do) as soon as the plan is known, and mark it urgent in the transfers store.
4. **Audio graph** (`audioGraph.ts`): per deck insert `BiquadFilterNode` highpass (Q 0.7071, 20 Hz = off) → lowpass (Q 0.7071,
   20000 Hz = off) before the existing per-deck GainNode. ReplayGain stays on the deck gain; put the AutoMix gain on a SEPARATE
   per-deck "mix gain" node so the two never overwrite each other (source → hpf → lpf → mixGain → deckGain(replayGain) → master).
   Set `el.preservesPitch = true` on both decks.
5. **Mix session** (`core/automix/mixSession.ts` + hooks in playerEngine; port PlayerEngine+AutoMix.swift's state machine
   `planned → preparing → ready → scheduled → mixing`, then handoff and tail):
   - Disabled (plain gapless instead) when AutoMix is off, repeat-one, sleep timer in end-of-song mode, radio, no plan, or
     `!isMix(plan)`. `mode === 'gapless'` plans → normal gapless path.
   - `planned`: attached to the current song; at `a.start - 16 s` → `preparing`: load the next song on the idle deck from its
     LOCAL url (download or cache file — must be local; if not local by `a.start - 1 s`, cancel the mix and fall back to gapless),
     set `currentTime = b.start`, mixGain 0, wait for `canplaythrough` → `ready`.
   - Deck A tempo: apply `a.rateRamp` keyframes (step function on media time) to `active.playbackRate` before `a.start`,
     then `a.rate` during the overlap.
   - Start of deck B (HTMLMediaElement cannot be started at an exact AudioContext time, so do it like this): poll with a
     high-resolution loop (`setInterval` 5 ms while within 500 ms of the start, else 100 ms) and call `idle.play()` when
     `active.currentTime >= a.start - outputLatencyCompensation` (use ~0.02 s). Set B's `playbackRate = b.rate ?? 1`.
     Then run a phase-lock loop every 50 ms during the overlap: expected B time
     `bExp = b.start + (A.currentTime - a.start) * (bRate / aRate)`; error = `B.currentTime - bExp`; if |error| > 0.12 s set
     `B.currentTime = bExp`; else nudge `B.playbackRate = bRate * (1 - clamp(error * 0.5, -0.01, 0.01))`. This keeps beats locked.
   - Gain/filter automation: keyframes are on each deck's OWN media timeline (A's `a.*`, B's `b.*`). Interpolate like MixTap
     (gain linear, cutoff log/octave interpolation `exp(ln f0 (1-u) + ln f1 u)`). Every 50 ms tick, compute the value at the
     deck's current media time AND at +100 ms, then `param.cancelScheduledValues(now); param.setValueAtTime(v0, now);
     param.linearRampToValueAtTime(v1, now + 0.1)` (use exponentialRamp for frequencies). This survives pauses/seeks and stays
     smooth even if a tick is late.
   - `mixing` → at `A.currentTime >= a.handoff`: hand off — B becomes the active deck/current song (index advances, UI,
     MediaSession, scrobbler and queue persistence flip to B exactly as a normal track change does, WITHOUT reloading B),
     A becomes the tail. Tail: keep automating A until `a.stop`, then pause/unload A and reset its filters/mixGain to neutral;
     apply `b.rateRamp` to B; when A is stopped and B's ramp is done → B rate 1, mixGain 1, filters off, session ends.
   - Interruptions (notes §6.5): seek during tail → settle (keep B alone, neutral); seek during an active session → cancel,
     restore A rate 1 and re-plan; `next()` mid-blend → settle keeping B; `next()` before mixing → cancel; `previous()` →
     cancel + settle; pause → pause both decks (if B was not started yet, revert to `ready`); resume → `play()` both decks
     together, then the phase-lock loop re-aligns B. Changing queue order / removing the next song → cancel and re-plan.
   - Expose in `usePlayer` state (add fields): `autoMix: { phase: 'idle'|'planned'|'preparing'|'ready'|'scheduled'|'mixing'|'tail',
     plan?: AutoMixPlan, nextSongId?: string, note?: string }` and `isAutoMixing` (true during mixing + tail).
   - `player.previewAutoMix()`: seek to `max(0, a.start - 12)` so the user hears the transition (port previewAutoMix).
   - Gapless must keep working exactly as now when AutoMix is off or not applicable.
6. **Queue card** (`ui/automix/AutoMixQueueCard.tsx`, port AutoMixQueueCard.swift): icon (lucide `AudioWaveform` for crossfade/
   gapless, `Metronome` for beatmatch), titles,
   subtitles and "Preview ›" button exactly as notes §7.1. Pulse the icon while `isAutoMixing`. Content row style (no glass on
   the card itself; the Preview button may be `.glass-button small`).
7. **Preview** (`ui/automix/AutoMixPreview.tsx`, port AutoMixPreviewSheet.swift): a centered glass modal (`.glass strong`, rounded
   `--r-xl`, max-width 640, scrollable, Esc/backdrop closes) with every section in notes §7.2: AutoMix toggle in the header,
   mode badge, NOW/NEXT artworks with BPM/Camelot chips (from `analysis()`), "The transition" timeline, 2×2 stats, "How it sounds",
   suggestions from `matches()` (rows; click → `player.enqueue([song], true)` + toast; resolve ids to songs from the local DB via
   a query in your own module), "Play the AutoMix Showcase" button + subtitle, bottom action bar states
   (Play Transition / Mixing… / Show Next Transition / Preparing…).
   Timeline (`AutoMixTimeline.tsx`): `<canvas>` 170 px high, devicePixelRatio-aware; draw the two loudness envelopes from the
   analysis `bars` (`db` relative to `refDb`) — outgoing in the accent color, incoming in white — aligned on a shared time axis
   around the overlap (B's timeline mapped onto A's via `a.start`/`b.start` and the rates), overlap shaded white 6 %, dashed
   markers "Next in" / "Bass swap" (beatmatch: at handoff) / "Now out" (at a.stop), legend, and a playhead driven by
   `requestAnimationFrame` ONLY while the modal is open and the document visible (cancel the rAF loop otherwise).
8. **Showcase** (`core/automix/showcase.ts`, port AutoMixShowcase.swift): when AutoMix is on, on startup (after `useApp` phase
   'ready') and every 300 s, fetch `showcase()` ids and create/update the server playlist "AutoMix Showcase" with exactly those
   songs in order (`client.createPlaylist(name, ids)` / `client.replacePlaylistSongs(id, ids)`), then store it in the local DB
   the same way `core/library/playlistActions.ts` does so it shows in Playlists immediately. Skip when the id list is unchanged.
   The preview's "Play the AutoMix Showcase" plays these songs (resolve from DB) with `player.play(songs, 0, false)`.
9. Logging: `log.info` each transition decision (mode, reason, cancel reasons) under category `'automix'`; errors that the user
   should know about → toast. A failing AutoMix service must never break normal playback (fall back to gapless silently except
   for one `log.error`).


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
