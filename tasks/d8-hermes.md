# Desktop: Knight tab (Hermes AI assistant that adds music to the library)

Port the iOS "Knight" assistant. Spec = `notes/port-hermes.md` (endpoints, SSE events, parser, matcher, schema, all UI text) plus
the Swift code — read ALL of: `KnightMusic/Core/Hermes/*.swift` (HermesClient, HermesService, HermesSettings, KnightAddedParser,
ArrivalWatcher, KnightConversationStore, ToolStepLabel) and `KnightMusic/UI/Knight/*.swift` (KnightView, KnightChatView,
HermesSettingsView). Where the notes and Swift disagree, the Swift wins.

The server is live: `GET https://desktop-1rsqaqq.tail7d75d9.ts.net:8643/health` →
`{"status": "ok", "platform": "hermes-agent", "version": "0.21.3"}` (no auth). Everything else needs `Authorization: Bearer
<apiKey>`. CORS is handled by the app (Electron adds the header), so plain renderer `fetch` works, including streaming bodies.

Already wired for you (do not change these files): the sidebar has a "Knight" item → section `'knight'` → `Shell` renders
`<KnightView />`; Settings has a "Knight AI" row → `<KnightSettingsPage />`; `ui.askKnight(draft)` in `app/uiState.ts` sets
`useUI.knightDraft` and selects the Knight section — your view must consume it (open a NEW chat with the composer prefilled, then
clear `knightDraft`).

## Files you own
- `desktop/src/renderer/src/ui/knight/**` — replace the stubs `KnightView.tsx` and `KnightSettingsPage.tsx` (keep those export
  names) and add any files you need (KnightChat.tsx, MessageRow.tsx, ToolStepPill.tsx, AddedTracksShelf.tsx, Composer.tsx,
  ConversationList.tsx, knight.css …).
- New: `desktop/src/renderer/src/core/hermes/**` (settings, client, SSE parser, service/store, parser, arrival watcher, labels).
Nothing else.

## Items
1. **Settings** (`core/hermes/hermesSettings.ts`, port HermesSettings.swift): base URL in localStorage `hermes_base_url`
   (default `https://desktop-1rsqaqq.tail7d75d9.ts.net:8643`), API key via `km.secrets.get/set('hermes_api_key')` (never
   localStorage). zustand store with `baseURL`, `hasKey`, `isConfigured`, `load()`, `save(url, key)`, `resetURL()`.
   **KnightSettingsPage** (port HermesSettingsView, look like the other pages in `ui/screens/settings/` — reuse their
   `settings-*` classes from `settings.css`): title "Knight AI"; Connection section: "Server URL" input, "API Key" password
   input (placeholder "Bearer token"), "Reset to Default URL" red action row, footer "For security, Hermes agent should run on
   your private Tailscale network. Your API key is stored encrypted on this computer."; Diagnostics: "Test Connection" (spinner;
   `/health` then `/v1/models` with the key; 401/403 → "Invalid API key") → "Connected · hermes-agent <version>" in green or the
   error in red.
2. **Client** (`core/hermes/hermesClient.ts`, port HermesClient.swift): `startRun(input, sessionId)` → `POST /v1/runs` body
   `{model:'hermes-knight', input, session_id}` (prefix input with `"[Knight Music] "` unless already present) → `run_id`;
   `streamEvents(runId, signal)` → async generator over `GET /v1/runs/<id>/events` (`Accept: text/event-stream`) using
   `response.body.getReader()` + TextDecoder; split on newlines, handle `data:` lines individually (an event's JSON is on one
   `data:` line; `data: [DONE]` ends; ignore `event:`/`id:`/comment lines and blank lines; buffer partial lines across chunks);
   `runStatus(runId)` → `GET /v1/runs/<id>`; `stopRun(runId)` → `POST /v1/runs/<id>/stop`. Map events exactly like the Swift
   (`message.delta` → text (`delta` ?? `text`); tool started/finished detection rules; `run.completed` → final `output`;
   `run.failed`/`error` → message). Errors throw a typed `HermesError` with a readable message.
3. **Labels** (`toolStepLabel.ts`): the table in notes §4 with lucide icons Download, Tag, Image, Quote, Folder, BookOpen,
   Globe, and Loader2/Settings fallback.
4. **Parser** (`knightAddedParser.ts`): exactly notes §5 (LAST ```knight-added block, array or single object, strip block from
   displayed text, id = `artist:title:album`). Write it as a pure function.
5. **Store** (`conversationStore.ts`, port KnightConversationStore.swift): one JSON file per conversation via
   `km.files.writeText('knight/<id>.json', JSON.stringify(c, null, 2))`; `loadAll()` via `km.files.list('knight')` +
   `readText`; schema = notes §7.1; ops loadAll/save/rename/delete/deleteMany/deleteAll/deleteMessage; list sorted by
   `updatedAt` desc; zustand store for the UI. Conversation id `km-<crypto.randomUUID()>` (also the Hermes `session_id`), title =
   first 40 chars of the first prompt.
6. **Service** (`hermesService.ts`, port HermesService.swift): `send(conversationId, text)` appends the user message + an
   assistant message (status 'running', runId), streams deltas/tool steps into it (throttle store writes to ≤ 10/s, save the file
   on each tool step and at the end), on completion sets the final text from `output` (if present) parsed through the parser →
   `addedTracks`, status 'completed', and starts the ArrivalWatcher if tracks were added. `stop()` → abort the stream,
   `stopRun`, append `*(Stopped)*`, status 'stopped'. On failure: status 'failed', the error text shown in the bubble, toast.
   **Recovery**: on app start / opening a conversation, any assistant message still 'running' with a runId → `runStatus`; if
   completed, apply its output; if still running, re-attach to `streamEvents`. One active run per conversation.
7. **ArrivalWatcher** (`arrivalWatcher.ts`): port ArrivalWatcher.swift exactly (notes §6: persisted pending watches in
   localStorage `knight_pending_arrival_watches`, resume < 180 s on startup/focus, `client.startScan(false)`, poll
   `getScanStatus` every 2 s up to 120 s, then retry every 5 s up to 180 s: `getSyncEngine()?.sync(true)` (from
   `app/appModel.ts`), match against the local DB with the normalize/artist-token rules (pure, unit-sized functions), fallback
   `client.search3(...)` → sync again; on each match push the song id to `matchedSongIds`, toast "Added <title> to your library",
   save; finish → status cleared, or timeout → "Not found yet"). Put your DB queries in your own file (e.g.
   `core/hermes/songLookup.ts` with `db.all` + `parseSong` — read `core/library/repository.ts` to see how rows are parsed; do
   NOT edit repository.ts).
8. **Knight view** (`KnightView.tsx` + parts), port KnightView/KnightChatView with the desktop layout: inside `<Page>`, a
   two-column layout — left column (300 px) conversation list (new-chat button `SquarePen`, rows: title bold one line, relative
   time e.g. "2 hours ago"/"Yesterday", 2-line snippet; right-click context menu "Rename…" / "Delete"; multi-select edit mode
   with "Delete (N)"; "Clear All Chats" with an in-app confirm dialog using the text in notes §9.1 — no `window.confirm`), right
   column the chat. Narrow windows (< 900 px): list OR chat with a back button. States: unconfigured → centered Sparkles,
   "Ask Knight", description, "Connect Hermes" (`.glass-button prominent`) → `router.push({kind:'settingsPage', page:'knight'})`;
   empty → big Sparkles + the 4 suggestion chips from notes §9.1 (click = new chat with that draft in the composer).
9. **Chat** (port KnightChatView): user bubbles right, accent background, white text, max-width 70 %; assistant messages left,
   rendered Markdown (inline bold/italic/code/links + paragraphs + lists — write a small safe renderer that builds React
   elements, never `dangerouslySetInnerHTML`); context menus (Copy / Edit & Resend / Delete Message; assistant: Copy / Delete
   Message); tool step pills (spinner `Loader2` animate-spin while running, green check when done, icon + label); 3-dot typing
   indicator before the first token; added-tracks shelf: header "Importing to library…" (spinner) / "Still scanning…" (Clock),
   horizontal cards (64 px artwork via `Artwork`, title, artist, Play and "Play Next" buttons for matched songs; placeholder card
   before match), "Not found yet" + "Check again" (RotateCw) restarts the watcher. Auto-scroll to bottom while streaming unless
   the user scrolled up. Composer: floating glass capsule at the bottom (`.glass capsule`), auto-growing textarea 1–5 lines,
   placeholder "Ask Knight…", Enter sends / Shift+Enter newline, send button `ArrowUp` in an accent circle (disabled when
   empty) that becomes a Stop button (`Square`) while streaming. Chat header menu: "Rename Chat…", "New Chat", "Delete Chat"
   (in-app rename dialog, no `window.prompt`). No dictation/mic button: Electron has no speech recognition service.
10. Errors: network/auth failures show inline in the chat and as a toast; nothing is silently swallowed; everything logs under
   category `'hermes'`.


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
