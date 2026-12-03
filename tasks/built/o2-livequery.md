LiveQuery: skip duplicate results, coalesce bursts, smooth Songs/Albums search

Goal: library screens must not re-render when data did not change, must not stutter during a sync, and typing in the
Songs/Albums search fields must be smooth. Read first: KnightMusic/Core/Library/LiveQuery.swift,
LibraryRepository.swift (query cache ~line 20-70), LibraryQueries.swift, LibraryTypes.swift, LibraryDatabase.swift
(FTS5 tables songFts/albumFts/artistFts and their columns), UI/Library/SongsView.swift, AlbumsView.swift,
UI/Search/SearchView.swift (it already debounces — copy its pattern).

## Files you own
- KnightMusic/Core/Library/LiveQuery.swift
- KnightMusic/Core/Library/LibraryRepository.swift (query cache + the songs/albums factory functions only)
- KnightMusic/Core/Library/LibraryQueries.swift (songs/albums search clauses only)
- KnightMusic/Core/Library/LibraryTypes.swift — ONLY add `Equatable` conformance to SearchResults, AlbumContent,
  LibraryCounts (another agent edits the store* helpers in this file — do not touch those).
- KnightMusic/UI/Library/SongsView.swift, KnightMusic/UI/Library/AlbumsView.swift
- New file allowed: KnightMusic/Core/Library/DebouncedText.swift (or similar small helper)

## 1. Skip duplicate values
`LiveQuery.run()` assigns every value GRDB delivers, even identical ones. Make `LiveQuery` require `Value: Equatable`
(all current Values are arrays of Hashable models, optionals of them, or the 3 structs above — add Equatable where
missing; check EVERY `query(...)` call in LibraryRepository and every LiveQuery use in the app with grep so nothing
fails to compile) and use `ValueObservation.tracking(fetch).removeDuplicates()`. Also skip the assignment if
`newValue == value` (covers the first delivery equal to a cached value).

## 2. Coalesce bursts
During sync a table may change many times per second. After the first delivery, apply at most one assignment per
~300 ms: keep the latest value and assign it at the end of the window (trailing edge, so the final state always lands).
The first delivery (isLoaded false → true) must be immediate. Implement inside `run()` with structured concurrency only
(no Combine, no Timer). Cancellation of the view's task must stop everything cleanly.

## 3. Songs/Albums search
Problems today in SongsView/AlbumsView: each keystroke builds a brand-new LiveQuery keyed by the search text, it starts
with isLoaded=false so the skeleton flashes on every letter, results are a full-table LIKE scan, and every search string
stays in the 48-entry cache holding a whole array.
- Debounce the text used for the query by ~200 ms (pattern from SearchView); the `.searchable` field stays bound to the
  raw text.
- While a new query loads, keep displaying the previous results (no skeleton, no empty state flash). Skeleton only on
  the very first load of the screen.
- Do not keep search queries in the long-lived cache: either a separate tiny cache (max 2 entries) for search keys, or
  don't cache when search is non-empty — but the instance must stay stable across body re-evaluations for the same
  text (the view observes it with `.observing(query)`), e.g. hold it in @State keyed by debounced text.
- Use FTS5 for the songs and albums text search in LibraryQueries (match the FTS table/column names in
  LibraryDatabase.swift; join `song.rowid = songFts.rowid` or however the external-content tables are keyed — read the
  schema). Build a safe prefix query from user text (escape double quotes, each token as `"token"*`, AND them). Keep the
  existing sort order. If the trimmed text produces no tokens, fall back to no filter.

## Acceptance checklist
- [ ] Whole app compiles: every LiveQuery Value is Equatable (grep `LiveQuery<` and `query(` across KnightMusic/).
- [ ] Identical re-deliveries never assign `value`.
- [ ] Trailing-edge coalescing — the last value always arrives; first value immediate.
- [ ] Typing in Songs and Albums search: no skeleton flash, previous results stay until new ones arrive, 200 ms debounce.
- [ ] FTS query escapes quotes and handles punctuation-only input without SQL errors.
- [ ] Other screens using LiveQuery unchanged in behavior.

## Shared rules for this optimization wave (read carefully, they are mandatory)
- Project: Knight Music, a native SwiftUI iOS 26 Navidrome client. Read `CLAUDE.md` first. Swift 5 language mode,
  Xcode 26 SDK, GRDB 7, Nuke 12. There is NO Mac: you cannot compile. Write code that compiles first time: open and
  read every file you call into and use the exact existing names/signatures. NEVER invent an API.
- Four agents are editing this repo AT THE SAME TIME, each in different files. Only edit the files listed under
  "Files you own". If you believe another file must change, do the minimal change only if it is listed as allowed;
  otherwise mention it in your final response instead of editing it.
- Keep every public name/signature listed in CLAUDE.md "Cross-module contracts" unchanged. Keep existing behavior
  unless the brief explicitly changes it. Do not delete features, do not "simplify" unrelated code, no drive-by
  refactors or reformatting of lines you are not changing.
- No placeholder/sample data, no TODOs, no "coming soon". Errors go to `Log` (Core/Support/Log.swift) and, when
  user-facing, to the existing error/toast path used by nearby code. Do not add new `try?` that hides real failures.
- Swift concurrency: UI-facing classes are `@MainActor @Observable`. Pure helpers that run inside GRDB
  `pool.read/write` closures or background tasks must be `nonisolated` / free functions / static on a non-MainActor
  type, never `@MainActor`. Closures passed to GRDB must be `@Sendable`-safe (capture only Sendable values).
- GRDB 7 notes: `pool.write { db in ... }` / `pool.read` are async when awaited from async code. Records here are
  `Codable, Hashable, FetchableRecord, PersistableRecord` (Core/API/Models.swift). `Record.fetchAll(db, keys: ids)`
  fetches by primary key. `record.insert(db)`, `record.update(db)`, `record.upsert(db)` exist.
  SQLite stores dates with MILLISECOND precision, so a `Date` decoded from JSON and the same date read back from the
  DB are often NOT `==`. Any "did this row change?" comparison must compare dates with a tolerance (see
  `sameInstant` in SyncEngine.swift) — plain `==` on whole structs will report false changes.
- Style: match surrounding code (naming, comment density: only non-obvious "why" comments), small focused helpers,
  async/await, no Combine, no force unwraps on data.
- Commit your work locally when done (one commit, message = the first line of this brief). Do not push.
- Final response: max 15 lines — what you changed per numbered item, anything you could not do and why, and any
  file outside your list you think needs a change.
