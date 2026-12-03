Playback: cheaper queue persistence + optional "save next songs ahead"

Read first: KnightMusic/Core/Playback/PlayerEngine.swift, PlayerEngine+Persistence.swift, PlayerEngine+Playback.swift
(`syncCache()` ≈line 293), PlaybackSupport.swift (PlaybackSettings struct), StreamCache.swift, the QueueStore type
(grep `QueueStore`), KnightMusic/Core/Support/AppSettings.swift, KnightMusic/App/ServiceWiring.swift (maps AppSettings →
PlaybackSettings ≈line 83), KnightMusic/UI/Player/PlaybackSettingsSheet.swift and UI/Settings/StorageView.swift.

## Files you own
- KnightMusic/Core/Playback/PlayerEngine+Persistence.swift
- KnightMusic/Core/Playback/PlayerEngine+Playback.swift — ONLY `syncCache()`
- KnightMusic/Core/Playback/PlayerEngine.swift — only to add stored properties you need
- KnightMusic/Core/Playback/PlaybackSupport.swift (PlaybackSettings + QueueStore if it lives there)
- The file containing QueueStore if different
- KnightMusic/Core/Support/AppSettings.swift, KnightMusic/App/ServiceWiring.swift (the settings mapping only)
- KnightMusic/UI/Settings/StorageView.swift or PlaybackSettingsSheet.swift — whichever already hosts the stream-cache
  setting (add the new picker next to it)

## 1. Queue persistence only when the queue changes
`saveQueueNow()` JSON-encodes every Song of the queue on every song change (activate/promoteNext → saveQueueSoon), on
the main actor. After "shuffle all" on a large library that is thousands of songs each track.
- Keep a cheap signature of what was last saved (e.g. count + hash of entry ids + originalOrder ids + repeat + shuffle).
  `saveQueueNow()` writes the queue file only when the signature changed; position is still saved every time (it is a
  separate small record — keep that).
- Do the JSON encoding + file write off the main actor (capture plain Sendable values first, then a detached/utility
  task; serialize writes so an older write can't land after a newer one). Make sure `clearPlayback()`'s save and the
  app-background save path still complete reliably (check where saveQueueNow is called on background/terminate and keep
  those synchronous if needed).
- Restore format and `restoreSavedQueue()` must stay compatible with files saved by the current version.

## 2. Optional "Save next songs ahead" when AutoMix is off
Commit 5e526c7 deliberately stopped pre-saving queue songs when AutoMix is off; keep that as the DEFAULT. Add a user
setting so streaming users on weak connections can opt in:
- `AppSettings.saveAheadMode`: enum `off` (default), `wifiOnly`, `always`, persisted like the other settings; mapped into
  PlaybackSettings in ServiceWiring.
- In `syncCache()`: when AutoMix is OFF, if saveAheadMode allows it for the current network (`services.network`) and the
  stream cache is enabled and not offline and not radio, pre-save the next 2 songs after the current one (not the
  current one if it is already streaming) using the same `streamCache.cache(...)` call and `retainOnly` bookkeeping as
  the AutoMix path. When it does not allow it, keep today's behavior exactly (retainOnly(keep)).
  The AutoMix-on path must not change.
- UI: a Picker "Save Next Songs Ahead" (Off / On Wi-Fi / Always) in the same section as the stream cache setting, with a
  one-line footer: "Downloads the next songs in the background so playback doesn't stall on a weak connection."
  Use the existing row/section styles of that screen.

## Acceptance checklist
- [ ] Skipping tracks in a large queue does not re-encode the queue; reordering/adding/removing/shuffle/repeat does.
- [ ] Queue files from the old version restore fine.
- [ ] Writes are ordered; the last state always wins.
- [ ] Default behavior with AutoMix off is unchanged (nothing saved ahead).
- [ ] AutoMix-on behavior unchanged.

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
