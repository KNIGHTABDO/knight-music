Sync: write only changed rows, incremental library pass, quieter foreground refresh

Goal: make library sync do the minimum database work, so screens stop re-rendering and the FTS search index is not
rebuilt on every sync. Read first: KnightMusic/Core/Library/SyncEngine.swift, LibraryDatabase.swift (schema, FTS
triggers at ~line 241-295), LibraryTypes.swift (storePlaylist/storeHomeList), Core/API/Models.swift,
Core/API/SubsonicClient.swift (getAlbum, getAlbumList2, search3), App/AppModel.swift (handleForeground/refresh).

## Files you own
- KnightMusic/Core/Library/SyncEngine.swift
- KnightMusic/Core/Library/LibraryTypes.swift (only the store* helpers used by sync)
- KnightMusic/Core/Library/LibraryDatabase.swift (only if you need a new SyncKey or a new migration; never edit existing migrations, add a new registered one)
- KnightMusic/App/AppModel.swift — ONLY the `handleForeground()` function (item 4). Nothing else in that file.
- New file allowed: KnightMusic/Core/Library/RowDiff.swift (change-detection helpers).

## 1. Write only rows that actually changed (most important)
Today every artist/album/song page is `upsert`ed. GRDB upsert sets every column even when equal, so the FTS
`AFTER UPDATE OF title, artist, album` triggers rebuild the index for every row, and every `ValueObservation`
(LiveQuery) on those tables fires once per 500-row page → visible UI jank during sync.
Implement a generic helper, e.g. `func writeChanged<R>(_ rows: [R], in db: Database, same: (R, R) -> Bool) throws -> Int`
for the Artist/Album/Song record types: fetch existing rows for the page's ids in the same write transaction
(`R.fetchAll(db, keys:)`), `insert` new rows, `update` only rows that differ, skip identical rows. Return how many were
written. Equality: field-by-field, with `Date?` fields compared via a ms-tolerant helper (move/reuse `sameInstant`),
`Double` fields inside ReplayGain with a small tolerance. Write the comparison functions explicitly per type
(`Artist`, `Album`, `Song`) in RowDiff.swift so no field is forgotten — check every stored property in Models.swift.
Use it in: artists pass, albums pages, songs pages, syncStarred upserts, storePlaylist's songs, storeHomeList's albums.
Important: when a sync writes nothing, NO table must be modified (so observers stay silent).

## 2. Fast sweeps
`sweep` and `clearStaleStars` run one DELETE/UPDATE per row. Replace with set-based SQL: put the kept ids in a TEMP
table (`CREATE TEMP TABLE IF NOT EXISTS keep_ids(id TEXT PRIMARY KEY)`, clear it, insert ids with a reused prepared
statement), then `DELETE FROM <table> WHERE id NOT IN (SELECT id FROM keep_ids)` / `UPDATE ... SET starred = NULL WHERE
starred IS NOT NULL AND id NOT IN (...)`, all inside one write transaction; return the changed row count
(`db.changesCount`). Keep the guardSweep safety checks exactly as they are.

## 3. Incremental library pass instead of re-downloading every song whenever `lastScan` changes
Navidrome bumps `lastScan` on every scan even when nothing changed, which currently triggers a full artists+albums+all
songs pass. New logic in `run`:
- Full pass (current `syncLibrary`, unchanged behavior incl. mark-and-sweep) when: `force`, initial sync, or the last
  FULL pass is older than 24h (store its time under a new `SyncKey`, e.g. `lastFullLibrarySync`).
- Otherwise, when the scan token changed: incremental pass = artists (as today, with sweep) + all album pages (as today,
  with sweep) but BEFORE writing each album page, compare with stored albums: an album is "content-changed" if it is
  new or its `songCount`, `duration`, `created`, `name`, `artist`, `coverArt`, or `year` differ (ignore `played`,
  `playCount`, `starred`, `userRating`). For content-changed albums fetch songs with `client.getAlbum(id:)` (max 4
  concurrent, like syncPlaylists' batching), write those songs with item 1's helper and delete songs of that album
  that are no longer returned. Songs of removed albums are cleaned by the album sweep's existing foreign keys / or
  explicitly delete `song WHERE albumId NOT IN (SELECT id FROM album)` — check the schema to see which is true.
- Keep progress reporting (`status.update`) sensible for both paths. Log counts like the existing logs do.
- Song search uses FTS triggers — rows written via insert/update keep them correct automatically; do not touch FTS.

## 4. Quieter foreground refresh
- `syncGenres` and `syncRadio` do `DELETE` everything + reinsert on every pass. Diff instead: delete rows no longer
  present, write only new/changed rows (genres: check the Genre model's primary key/fields; radio: same).
- `AppModel.handleForeground()`: skip `refresh()` when the last successful sync finished less than 3 minutes ago
  (read the time from wherever SyncStatus/`SyncKey.lastSyncAt` keeps it — read SyncStatus to find an in-memory value
  first; do not add a DB read on the main actor). Pull-to-refresh and launch must still always sync.

## 5. `countRows` bug
`countRows` returns 0 when the read fails, which makes `run` treat the sync as an INITIAL sync. Make the failure
explicit: log it and treat it as not-initial (or abort the sync with the error) — never as initial.

## Acceptance checklist (verify each before finishing)
- [ ] A sync where the server changed nothing performs zero INSERT/UPDATE/DELETE on artist/album/song/genre/radioStation/
      homeList/playlist tables (re-read your code paths for storeHomeList and playlists too).
- [ ] Date comparisons are ms-tolerant everywhere you compare.
- [ ] Every stored property of Artist, Album, Song is compared.
- [ ] Full pass still runs on force/initial/24h; incremental pass handles new album, deleted album, album with changed
      songCount, and an album renamed.
- [ ] guardSweep safety untouched; cancellation (`Task.checkCancellation`) still honored in loops.
- [ ] No new MainActor isolation on helpers used inside pool.write closures.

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
