# Luna playback, AutoMix, queue, and audio UX research

Read-only inspection of the Swift playback engine, transition planner integration, queue UI, scrubber, transport, and audio-session wiring. Findings distinguish code-confirmed behavior from issues that need runtime verification.

## Findings

### P1 — Queue reorder is lost when shuffle is turned off

- **Status:** Confirmed by code path; user-visible result inferred from state transformations.
- **Location:** [PlayerEngine+Queue.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+Queue.swift:31), especially lines 35–37 and 96–103.
- **Trigger:** Enable shuffle, manually reorder upcoming entries in QueueView, then disable shuffle.
- **Impact:** `move(fromOffsets:toOffset:)` only changes `order`; it does not update `originalOrder`. Disabling shuffle rebuilds `order` from `originalOrder`, so the user's manual order is discarded and the pre-shuffle ordering returns. The UI explicitly allows reorder while shuffle is enabled.
- **Proposed fix:** Define the intended contract for reorder under shuffle. Either synchronize the moved entries into `originalOrder` in their intended linear positions, or disable/reject reorder while shuffle is on and make that state clear in the UI. Preserve current entry identity while rebuilding.
- **Validation:** Test reorder with shuffle off/on, toggle shuffle both ways, and assert queue entry IDs and displayed order. Also test delete/enqueue around the current item.

### P1 — “Undo” after queue removal restores songs as new queue entries

- **Status:** Confirmed by code; identity/state consequences inferred.
- **Location:** [QueueView.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/UI/Player/QueueView.swift:102), lines 105–116; [PlayerEngine.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine.swift:11), lines 11–18.
- **Trigger:** Remove one or more upcoming tracks and tap the toast's Undo action.
- **Impact:** Undo snapshots only `[Song]`, clears upcoming, and calls `enqueue(previous)`. `QueueEntry.init` creates fresh UUIDs. Repeated identical songs remain playable, but entry identity is lost; this can affect shuffle restoration and any UI or async preparation tied to queue-entry IDs. It also rebuilds the entire upcoming segment rather than reversing the original edit.
- **Proposed fix:** Capture queue entries and relevant order state (including `originalOrder` if shuffle is active), then restore the exact entries in one engine operation. Keep the existing stale-state guard or replace it with an explicit queue revision token.
- **Validation:** Remove a middle item and a multi-selection, undo, and assert exact ordered entry IDs. Repeat with shuffle on and with duplicate song IDs.

### P1 — Incoming AutoMix deck requires a full local copy, so transitions can repeatedly fall back to gapless

- **Status:** Confirmed policy in implementation; frequency/impact depends on device/network and needs runtime measurement.
- **Location:** [PlayerEngine+AutoMix.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift:214), lines 214–224; lines 677–688; [PlayerEngine.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine.swift:90), lines 90–92.
- **Trigger:** AutoMix is enabled and the next library song is not already downloaded or stream-cached by the time the planned prepare lead begins (16 seconds before A's start).
- **Impact:** The incoming deck is deliberately not allowed to start from a network stream because it is synchronized to host time and could emit silence. If it is still unavailable at `a.start - 3s`, the plan is canceled and the transition falls back to gapless. `ensureLocal` uses the normal stream cache path, so larger tracks or slow links can miss the deadline; this can make AutoMix appear unreliable and can consume cache bandwidth/storage for a feature that later does not mix.
- **Proposed fix:** Make the readiness policy observable and user-legible (e.g. preparing/downloading/transition unavailable reason), then tune prefetch lead based on known duration/bitrate/network and cache state. Consider partial-file readiness only if the decoder/timing guarantees are sound; do not relax the local-only scheduling guard without validating no-silence behavior.
- **Validation:** Measure transition success/fallback rates across short/long tracks, LAN/Tailscale/slow networks, cache limits, backgrounding, and offline state. Confirm cancellation removes or reprioritizes abandoned downloads.

### P2 — AutoMix preview button can report “Preparing…” indefinitely after a failed/stale plan

- **Status:** Confirmed possibility in UI state logic; exact user occurrence needs runtime validation.
- **Location:** [AutoMixPreviewSheet.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/UI/Player/AutoMixPreviewSheet.swift:382), lines 382–424; [PlayerEngine+AutoMix.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift:170), lines 170–190.
- **Trigger:** Sheet adopts a plan into local `shown`, then playback/queue changes or planning fails and `player.plannedMix` no longer equals `shown`.
- **Impact:** `previewState` falls through to `.unavailable`; the button title maps that to “Preparing…” while disabled. The UI has no failure/timeout branch for a shown plan that is no longer previewable, despite `autoMixNote` carrying some planning failures. The user can be left with a dead control and stale transition details.
- **Proposed fix:** Key the preview sheet to current queue-entry IDs and explicitly render stale, unavailable, and failed states using `autoMixNote`; offer a refresh/dismiss action. Add a timeout only if the planner API has no bounded failure state.
- **Validation:** Open preview, then skip tracks, clear or reorder queue, disconnect server, and force a planner failure. Confirm state updates and that actions remain available.

### P2 — Transition timeline does repeated linear scans at 20 frames/sec

- **Status:** Confirmed from drawing implementation; actual frame cost needs profiling.
- **Location:** [AutoMixPreviewSheet.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/UI/Player/AutoMixPreviewSheet.swift:253), lines 253–255; lines 500–510 and 535–552.
- **Trigger:** AutoMix preview is visible while playback is active.
- **Impact:** `TimelineView(.animation(minimumInterval: 1/20))` redraws a Canvas 20 times/sec. Each draw samples two decks at 141 points; every sample searches `summary.bars` with `last(where:)`, and every gain sample filters the entire frame array then walks adjacent frame pairs. Work scales with timeline frames × audio summary bars/automation points, on the UI rendering path, creating avoidable battery/scroll/render pressure on long or densely analyzed tracks.
- **Proposed fix:** Precompute normalized waveform/gain samples when summaries or plan change, binary-search sorted bars/frames, avoid allocating `filter` results per sample, and render the playhead separately at a lower/appropriate cadence. Consider static Canvas redraw plus a lightweight playhead overlay.
- **Validation:** Profile CPU/frame time and allocations for short and long tracks with large summaries on older supported iPhones/iPads; verify animation remains smooth while scrolling the sheet.

### P2 — Queue uses hardcoded white text despite supported light appearance

- **Status:** Confirmed styling mismatch against the repository visual contract; visual severity needs screenshot verification.
- **Location:** [QueueView.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/UI/Player/QueueView.swift:120), lines 120–127; also lines 229–233, 262–265, and 289–296.
- **Trigger:** User selects light appearance in Customize and opens the queue over the player background.
- **Impact:** Header and queue row titles use `.white`/white opacity while the app contract says to use semantic text colors for light appearance. Depending on the player backdrop, text can lose contrast and readability. Some other labels already use `Theme` semantic colors, making contrast inconsistent.
- **Proposed fix:** Use semantic theme label colors for all queue text and use a deliberate adaptive row background/tint. Keep accent for active/current state.
- **Validation:** Capture queue in light and dark appearance on iPhone and iPad, with high-contrast/light artwork and dark artwork behind it; inspect VoiceOver contrast where applicable.

### P2 — Audio-session activation failure is logged but playback continues as if successful

- **Status:** Confirmed behavior; playback impact depends on the OS/device state.
- **Location:** [AudioSessionController.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/AudioSessionController.swift:34), lines 34–41; callers include [PlayerEngine.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine.swift:277), lines 297–301 and 346–350.
- **Trigger:** `setCategory` or `setActive(true)` throws, then play/resume proceeds.
- **Impact:** The controller only logs the failure. The engine sets `userWantsPlaying`, loads/plays media, and can publish playing state even if iOS has not granted an active session. The user can see a playing UI while hearing silence, with no recovery affordance or explanatory error.
- **Proposed fix:** Return activation success/failure (or surface a callback) and make the engine preserve a recoverable desired-play state while publishing an actionable playback error. Retry activation on a meaningful route/interruption change rather than every timer tick.
- **Validation:** Exercise denied/failed activation and media-service reset scenarios on device; verify state, Now Playing metadata, and user-facing recovery after activation succeeds.

### P3 — Scrubber exposes only a generic adjustable control and its duration toggle is gesture-only on touch

- **Status:** Confirmed accessibility implementation; usability impact should be checked with VoiceOver/Switch Control.
- **Location:** [PlayerScrubberView.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/UI/Player/PlayerScrubberView.swift:80), lines 80–86 and 116–124.
- **Trigger:** VoiceOver user scrubs or a touch user attempts to switch elapsed/remaining time using accessibility tooling.
- **Impact:** The adjustable action moves in fixed 10-second steps and labels the element only “Track Position”; the value is elapsed time, while total/remaining time is a separate element. The duration toggle is a text view with `.onTapGesture` plus accessibility button traits/actions, rather than a real Button. This may be hard to discover and operate consistently with assistive technologies.
- **Proposed fix:** Use a real button for elapsed/remaining toggle; provide a clear action hint and meaningful adjustable increments based on duration (e.g. 5/10% or configurable intervals). Announce current and total duration in the position value where concise.
- **Validation:** Test VoiceOver rotor adjustment, Switch Control activation, Dynamic Type, and short/long tracks on device.

## Coverage and limitations

- **Inspected:** `CLAUDE.md`; playback engine core and queue/AutoMix extensions; audio-session notification wiring; QueueView, scrubber, transport, and AutoMix preview/timeline.
- **Not inspected in depth:** AVPlayer recovery/retry internals, stream cache/download manager implementation, CarPlay and remote-command behavior, Now Playing and lock-screen synchronization, lyrics UI, artwork rendering, server-side AutoMix planner correctness, or actual device accessibility/performance.
- **No app source was changed and no build, simulator, device, or test suite was run.** Findings about user-visible frequency, rendering cost, and accessibility behavior are hypotheses until exercised on supported iOS devices.
