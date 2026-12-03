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
