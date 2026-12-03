Lyrics: stop re-rendering the whole lyrics view 4 times a second

Read first: KnightMusic/UI/Player/LyricsView.swift (all of it), KnightMusic/Core/Playback/PlayerEngine.swift
(`currentTime` is updated every 0.25 s by a periodic observer), and any lyrics offset store it uses.

## Files you own
- KnightMusic/UI/Player/LyricsView.swift
- New file allowed: KnightMusic/UI/Player/LyricsTimeline.swift (pure helper)

## Problem
`activeIndex` (≈line 39) reads `player.currentTime` and is used from `body`, so the entire lyrics view — including the
`ForEach` over every line (ids `\.offset`) — is re-evaluated on every 0.25 s tick, with a linear scan of all lines.
The other places that read `player.currentTime` in this file (≈line 201) need the same treatment.

## Do
1. Precompute, once per selected lyrics (+ offset), a sorted array of line start times (ms). Find the active line with a
   binary search (pure `nonisolated` function in LyricsTimeline.swift).
2. Store the active index in `@State` and update it only when it changes, from a small observation point that is the
   ONLY thing reading `player.currentTime` (e.g. `.onChange(of: player.currentTime)` on a tiny invisible child view, or
   a child view that computes the index and reports it up). The big lines list must not depend on `currentTime`.
3. Give lyric lines stable identities (index of the line within the immutable selected lyrics is fine once the array is
   captured — but do not rebuild `Array(enumerated())` in body every tick; precompute an identified array when lyrics
   load).
4. Keep every existing feature exactly as is: auto-scroll to the active line (with its current animation), tap a line to
   seek, offset adjustment, unsynced lyrics display, loading/empty/error states, iPad layout, the compact lyrics variant
   at ≈line 386.

## Acceptance checklist
- [ ] `body` of the main lyrics list does not read `player.currentTime`.
- [ ] Active line still highlights and auto-scrolls correctly, including after seeking backwards and after offset change.
- [ ] Binary search returns nil before the first timed line, last line after the end.
- [ ] No behavior removed.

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
