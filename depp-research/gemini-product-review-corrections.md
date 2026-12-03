# Lead corrections to Gemini product/library report

Full report read 2026-11-17. Priorities/confidence below override raw report labels. No app edits, iOS builds, device tests or performance benchmarks ran. One isolated Linux Foundation behavior probe was executed and saved; this is not an iOS app test.

| Finding | Disposition | Correction / acceptance constraint |
|---|---|---|
| P0-LIB-01 | Accept confirmed query mismatch; P1 | DownloadState completed vs LibraryQueries done verified. Contract test actual downloaded query through repository/intent/CarPlay. No P0 catastrophe claim. |
| P0-LIB-02 | Reject confirmed-defect claim | Isolated Swift6.4 Linux Foundation probe returned /api/playlist and /auth/login with slashes intact, exit0; see runs/foundation-url-probe.md. Official docs do not assert the claimed slash encoding. Verify Darwin URL in CI if needed; do not claim all smart playlist calls fail. |
| P0-LIB-03 | Accept one-shot query misuse; P1 | Fresh unobserved LiveQuery value is empty, but cached previously observed query can be populated. Action is unreliable, not guaranteed always no-op. Use load plus account/revision validation and meaningful empty/error outcome. |
| P1-LIB-04 | Narrow to inline recovery enhancement; P2 | LibraryRepository.createSmartPlaylist:663 calls report; RootView:116 observes lastError for toast. Failure is not globally silent. Sheet isSaving resets; not frozen. Offer persistent inline error and retry with duplicate-safe server-created/local-refresh distinction. |
| P1-LIB-05 | Accept large-library cost risk; P2 unmeasured | Swift arrays use copy-on-write; previousSongs does not necessarily duplicate 50k structs. List lazy rendering != eager view creation. No250MB/crash evidence. Preserve full-library Play/Shuffle semantics using lazy queue context or IDs; bounded slice would remove behavior. |
| P1-LIB-06 | Accept search work/result-completeness risk; P2 | Leading-wildcard fallback and pre-dedup LIMIT need query-plan and fixture tests. Trigram FTS is optional with tokenizer/version/storage/migration costs; do not add blindly. Reject unmeasured20ms claim. |
| P1-LIB-07 | Accept stale active-account update path; P1 | AddressesView updates AccountStore while AppModel resolves its copied activeAccount. Add atomic account-update API plus resolver cache invalidation and async generation guard. |
| P2-LIB-08 | Accept missing last-address guard; P2; reject unrecoverable claim | Plus/Add Address remains available even when list empty. Account model/store should enforce nonempty usable addresses with recoverable validation. Consider relation to stale address issue. |
| P2-LIB-09 | Accept narrow query/preparation enhancement; P2 | Observe only similar IDs or cache prepared lookup; verify real body invalidation before performance claims. |
| P2-LIB-10 | Accept normalization cost risk; P2 | No200MB/95% measurement. SQL LOWER(title),LOWER(artist) grouping changes accent/punctuation/feat normalization and misses intended duplicate groups. Materialize equivalent normalized keys off actor, preserve duration/version semantics, cancellation. |
| P2-LIB-11 | Accept session ownership risk; P1; suggested APIs unverified | Consolidate LD-01/02. Music across account switch may be policy; logout must invalidate account ownership. Do not paste player.stop/clearQueue/downloads.cancelAll without verifying actual APIs. Cancel or retain isolated per-account contexts explicitly. |
| P2-LIB-12 | Accept accessibility audit tasks; P2; correct HIG claim | Current official HIG (2026-11-17) iOS default44x44, minimum28x28. Frame != actual hit region; verify padding/contentShape and VoiceOver. Preserve separate menu action when grouping row; do not blindly combine interactive children. |
| P2-LIB-13 | Accept fixed font scaling barrier; P2 | Use semantic fonts/scaled metrics and adaptive multiline layouts; verify all custom/player/row states at largest sizes rather than only changing token definitions. |
| P2-LIB-14 | Accept destructive mirror sweep risk; P1 hypothesis | Empty successful artist response can be legitimate deletion or partial upstream result. Avoid permanent retention of legitimate removals with simplistic90% guard. Staging/validation and explicit reconciliation/full-refresh policy; preserve last good mirror on partial failure. |
| P3-LIB-15 | Accept apparently redundant observations; P3; trace shared uses | Queries may feed nested SongActionsMenu via shared cached LiveQuery. Removing parent observing without replacement can leave nested menus stale because the menu may not run observation. Trace full dependency graph first. |
| P3-LIB-16 | Accept selected-letter announcement enhancement; P2 | No evidence of exact percentage spoken. Device VoiceOver value/actions test required. |
| P3-LIB-17 | Accept concurrent observation ownership risk; P1/P2 | run has shared pending/coalescer state across callers. Repository cache clear helps recreate queries but closures are ObservationIgnored: trace view invalidation. Dynamic provider alone can cross-account stale values; use explicit account generation and reference-counted observation or per-subscriber state. |
| P3-LIB-18 | Accept menu scalability hypothesis; P2 | SwiftUI menu construction may be deferred and queries cached; no eager every-song40-buttons allocation proof. Profile real menu open/scroll and share account-aware playlist picker if warranted. |

## Source checks and external verification

Spot-checked LibraryQueries downloaded query, DownloadState, PlaylistsView context actions, LiveQuery load/run, AccountStore and AddressesView writes, AppModel account/teardown, LibraryRepository error reporting and smart playlist creation, RootView lastError observer, SongsView and detail parent observations. Desktop source absence confirmed from filesystem.

[Official Foundation URL method](https://developer.apple.com/documentation/foundation/url/appendingpathcomponent(_:).md) was fetched 2026-11-17 and does not state the claimed slash percent-encoding rule. Probe output in runs/foundation-url-probe.md directly contradicts unconditional failure claim.

[Official accessibility HIG](https://developer.apple.com/design/human-interface-guidelines/accessibility.md), fetched 2026-11-17, gives iOS/iPadOS default44x44pt and minimum28x28pt. Our usability target can remain44pt+ for primary controls; do not call every32pt control a formal mandatory-minimum violation. Check actual hit areas, spacing, labels and device assistive behavior.

## Architecture, state and benchmark sections

Retain offline-first mirror, local instant reads, explicit loading/empty/error distinctions, scalable typography and efficient query/observation lifecycle. A nil detail object can represent not-yet-loaded, failure or absent content: ensure distinct UI states without discarding useful cached results. Preserve complete catalog/search/queue semantics while optimizing.

All proposed swift test commands name tests/harnesses that do not currently exist in a Package.swift or test target; they are implementation requirements, not runnable validation already performed. Add the correct test target/project integration first. Timing/memory numbers in the raw report are proposed budgets or guesses, not measured results. Numeric budgets need oldest-device baseline; no claimed95% memory savings or guaranteed200MB spikes.

## Existing storage refresh correction

StorageView.swift:136–138 initializes manager and calls refreshAll on task entry. LD-09 must narrow to live updates while page remains visible/external file changes, not a claim that opening Storage never refreshes. Keep reconciliation/observed counts testable.
