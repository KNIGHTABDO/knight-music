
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
Errors: stop swallowing real failures (`try?` audit)

The codebase has ~175 `try?`. Many are correct (cancellable `Task.sleep`, optional decoding of a cache file that may not
exist, best-effort cleanup). Others silently hide real failures, so the user sees nothing and the log has nothing.
Project rule: "Errors surface to the user (banner/toast) and to `Log`; never silently swallowed."

## Existing error surfaces (use these, do not invent new ones)
- `Log` (KnightMusic/Core/Support/Log.swift): `Log.error("…", .database)`, `Log.warning(...)`, categories
  `app, api, sync, database, playback, downloads, artwork, network, ui`; also `Log.sync.error(...)` style instances.
- `LibraryRepository.report(_ error:_ prefix:)` → sets `lastError` (shown by the UI).
- `PlayerEngine.report(_ message:)` → sets `lastError` (shown in the player).
- `UIState.showToast(_:)` (KnightMusic/UI/Shell/UIState.swift) for user-initiated actions in views
  (views get it with `@Environment(UIState.self)` — grep how existing views access it and copy that).

## Do
Go through EVERY `try?` in KnightMusic/ (`grep -rn "try?" KnightMusic --include=*.swift`) and classify:
1. **Keep as is** — `try? await Task.sleep(...)`, deleting a temp/cache file that may not exist, `try? FileManager...
   createDirectory` immediately followed by code that would fail loudly anyway, decoding optional cached data where a
   miss is normal, `try? container.decode` for optional JSON fields, anything inside a debug-only path. Leave untouched.
2. **Log only** — background/best-effort work whose failure the user cannot act on but we must be able to diagnose:
   DB writes in caches (artwork lookup cache, stream cache bookkeeping), queue persistence, widget bridge, keychain reads,
   file moves in DownloadManager/StreamCache, AutoMix plan fetch. Replace with `do { try … } catch { Log.<level>("<what
   failed>: \(error)", .<category>) }` keeping the same control flow (same fallback value / early return as before).
3. **Surface to user** — failures of an action the user just triggered: star/unstar, rating, playlist create/edit/
   delete/reorder, add to playlist, download start, delete download, clear cache, log in/out, account save, keychain
   write of a password. Route to the nearest existing surface (`LibraryRepository.report`, `PlayerEngine.report`, or
   `showToast` in the view) AND log. Keep the optimistic UI behavior that exists today.

## Rules
- Behavior must not change except that failures are now logged/surfaced. Same return values, same fallbacks.
- Do not touch: `Core/Library/SyncEngine.swift`, `RowDiff.swift`, `LiveQuery.swift`, `UI/Player/LyricsView.swift`,
  `LyricsTimeline.swift` (just rewritten by other work).
- Do not add `@MainActor` to anything called from background closures; `Log` is safe from any thread.
- Messages for users are short and human ("Couldn't save the playlist."), technical detail goes to the Log line.
- No log spam in hot paths (per-frame, per-row loops, periodic time observers): if a `try?` is in such a loop, keep it
  or log once outside the loop.
- At the end, write `tasks/o5-errors-report.md`: counts per category (kept / log / surfaced) and one line per changed site
  (file:line → what now happens).

## Acceptance checklist
- [ ] Every remaining `try?` is in category 1.
- [ ] Every user-triggered network/DB action failure is visible to the user.
- [ ] No control-flow change; compiles in Swift 5 mode with strict concurrency as the project is configured.
