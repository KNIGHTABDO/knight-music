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
