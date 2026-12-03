# Round 1: music never stops by itself (Phase A) + X-button search fix (Phase D S1, S3)

Implement from `docs/PLAN-PERF-STREAMING-SEARCH-RECOGNITION.md`:
- Phase A, all items A1–A12, plus N1, N2, N3 from section 0 and every row of the section 2 table.
  The rule: if `userWantsPlaying == true`, only the user, the sleep timer, end of queue, or the headphones-unplugged
  pause (Apple rule, unless the new setting is on) may make it false. Every automatic path retries or moves on.
- A9 decision (made by the owner): when a Streamora movie takes focus, keep pausing the music, but when the movie
  loses focus ALWAYS resume the music if it was playing before (regardless of the intermission setting), as long as the
  same song/queue is still loaded.
- A6: add the setting "Keep playing when headphones disconnect" (default off) in the existing playback settings screen,
  stored in the existing settings store.
- Phase D items S1 (X / Cancel keeps the last results, Clear chip, SearchSession store with LRU cache, scope only resets
  on source change, recents saved when results are viewed) and S3 (350 ms debounce, cancel previous search, keep old
  results visible dimmed while loading, no skeleton flash, clear stale errors on new query).

Key files: KnightMusic/Core/Playback/PlayerEngine*.swift, AudioSessionController.swift, Retempo.swift, AutoMix*.swift,
DuetMedia.swift, IntroFilmController.swift, KnightMusic/Core/Recognition/ShazamService.swift,
KnightMusic/UI/Search/SearchView.swift, YouTubeSearchResultsView.swift, the UIState type (find it), settings store + settings UI.
Find exact names with targeted `grep -n`, read the code before changing it.

Pay special attention:
- The watchdog must not fight AutoMix crossfades, retempo twin adoption, scrubbing/seeking, the user pausing,
  radio streams, or local files. Use a generation token so a stale retry never acts on a newer song.
- An AVPlayerItem can never be inserted into a second AVPlayer: always build a fresh item when re-inserting.
- `setRate(_:time:atHostTime:)` needs `automaticallyWaitsToMinimizeStalling == false`; restore `true` right after
  the synced start (N1) so streams buffer properly.
