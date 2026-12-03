# Widgets, recognition Live Activity, and CarPlay: final source audit

Read-only source review of the Knight Music checkout. The report records source behavior, not a run on an iPhone, a CarPlay head unit, or a signed build. Paths and line numbers refer to this checkout at review time.

## Scope and interpretation

The review covered `KnightMusicWidgets/{NowPlayingWidget,FavoritesWidget,RecentlyPlayedWidget,ControlCenterWidgets,LockScreenWidgets,WidgetViews,MusicRecognitionLiveActivity}.swift`, `KnightMusicWidgets/Shared/{WidgetSnapshot,PlaybackIntents,QuickActionIntents,MusicRecognitionAttributes,RecognitionActivityManager,RecognitionClient}.swift`, app-side widget and recognition bridges, and CarPlay coordinator, tabs, factory, artwork, and detail templates. Relevant session, library, and app lifecycle sources were followed where needed.

`CLAUDE.md:15-16` says the product is distributed through SideStore with a free Apple ID and forbids paid-account entitlements, including App Groups. In contrast, the app entitlement file (`KnightMusic/Resources/KnightMusic.entitlements:5-9`) and widget entitlement (`KnightMusicWidgets/KnightMusicWidgets.entitlements:5-9`) both declare `group.com.knightabdo.knightmusic`; the simulator-specific CarPlay entitlement file declares the CarPlay audio key (`KnightMusic/Resources/KnightMusic-CarPlay.entitlements:5-11`). `project.yml:74-75` itself says CarPlay requires Apple's managed entitlement and limits it to a simulator or approved paid account. These are source/configuration facts and a repository policy contradiction. They do not establish what a particular signed IPA contains or which features work on a user's device. The code often degrades when an app-group container is unavailable, but that fallback is not a substitute for the shared storage widgets and recognition require.

## Scenario coverage

| Scenario | Source outcome | Assessment |
|---|---|---|
| Widget extension cold start | Provider reads the shared JSON; missing, unreadable, or invalid file yields `.empty` (`WidgetSnapshot.swift:75-98`). | Handled as an empty render, with no freshness check. |
| Widget refresh after app playback/library change | App observes player/library changes, debounces for one second, writes JSON and requests all timeline reloads (`WidgetBridge.swift:41-53,74-97,239-270`). | Normal path is implemented; widget timelines are `.never`, so they depend on explicit reloads. |
| App exits or is terminated while playing | Widget's `.never` timeline uses last snapshot; elapsed display extrapolates from snapshot timestamp. | Stale status/progress can persist; there is no expiration boundary. |
| Account switch during widget artwork fetch | Cancelled debounce task does not cancel work once `performUpdate` has begun; update has no session revision checks around its awaits. | Old-account snapshot/artwork can win a race and overwrite the new account's data. |
| App group unavailable | Widget read returns empty; app bridge logs and skips updates. | Graceful empty/fallback path exists, but user-visible features disappear. Entitlement viability is unresolved from source alone. |
| Widget control from cold app state | App intents call an optional static `AppPlaybackHandler`; app wiring is installed on AppModel startup, and handler waits at most five seconds for readiness. | Best-effort cold-start path exists; missing handler returns success without action. Runtime process/isolation behavior is platform-dependent. |
| Favorites intent with stale song ID | Handler queries current favorite songs; if a specific requested ID is absent it selects index zero (`KnightMusic/Intents/AppPlaybackHandler.swift:79-102`). | It avoids a crash but can play an unintended favorite after stale snapshot/account change. |
| Lock Screen Now Playing affordance | Accessory widget renders a gauge/icon from snapshot and has no AppIntent button (`LockScreenWidgets.swift:43-80`). | Display-only; it should not be mistaken for a working transport control. |
| Control Center transport | Buttons invoke `PlayPauseIntent`, `NextTrackIntent`, `PreviousTrackIntent` (`ControlCenterWidgets.swift:5-60`). | Calls are wired; handler availability and cold-start timing remain best-effort. |
| Recognition activity startup/failure | Existing activity is reused; request denied/failure returns false; intent falls back to foreground continuation (`RecognitionActivityManager.swift:18-67`, `PlaybackIntents.swift:110-135`). | Permission/creation failure has a fallback. |
| Recognition result in background | Broadcast extension writes one ID to shared mailbox; app consumes it and reloads track store (`RecognitionClient.swift:253-265`, `ShazamService.swift:66-76`). | Single-slot mailbox can overwrite or consume a result before the matching track is visible. |
| CarPlay cold start without account | Coordinator displays sign-in prompt and stops tab queries (`CarPlayCoordinator.swift:93-113`). | Handled. |
| CarPlay while an account is connecting | Root shows sign-in only when session is not ready *and* there is no active account (`CarPlayCoordinator.swift:93-99`). | Existing-account loading state can expose tab content while the session is not ready; inspect actual desired UX. |
| CarPlay offline playback | Factory/filter checks completed downloads or stream cache and coordinator refuses an empty playable list (`CarPlayItemFactory.swift:12-97`, `CarPlayCoordinator.swift:191-200`). | Explicit no-playable guard exists. Stale async filtering during mode/account changes remains possible. |
| CarPlay account switch while reads are suspended | Session revision builds new tabs, but old tab stop is not called on the tab-bar replacement path; action tasks do not revalidate revision after awaits. | Old query lifetimes and old-account playback/navigation can race into the new session. |
| CarPlay artwork on navigation-away | Coordinator cancels loads when a template disappears; each task checks cancellation after image load (`CarPlayCoordinator.swift:316-323`, `CarPlayArtwork.swift:91-119`). | Pending navigation work is guarded. Completed task handles remain in the per-template array until cancellation. |
| CarPlay long lists / navigation depth | Item factory clamps list sections/items; coordinator refuses pushes past depth four (`CarPlayItemFactory.swift:99-155`, `CarPlayCoordinator.swift:37-40,142-148`). | Bounds are handled. |

## Findings

### 1. Widget snapshot has no account identity, freshness limit, or stale-update fence

**Trace.** WidgetKit providers in `KnightMusicWidgets/NowPlayingWidget.swift:10-39`, `FavoritesWidget.swift:10-22`, `RecentlyPlayedWidget.swift:9-37`, and `LockScreenWidgets.swift:9-39` return a single `.never` timeline entry. `WidgetSnapshot` stores the current playback, albums, and favorites plus `updatedAt`, but contains no account or session revision (`KnightMusicWidgets/Shared/WidgetSnapshot.swift:10-16,33-35,101-169`). The bridge reacts to player changes and debounces updates (`KnightMusic/Core/Support/WidgetBridge.swift:41-53,74-97`). `performUpdate` awaits artwork/network work, builds a snapshot, removes files not referenced by that build, and then atomically writes the JSON (`WidgetBridge.swift:100-107,109-247,253-270`). Cancellation is checked only before entering `performUpdate` (`:91-97`); later awaited artwork fetches do not check cancellation or account revision. An account switch can therefore start a newer update while the old update is still fetching; if the old call completes later it can overwrite the new snapshot and remove its art. Because provider timelines never refresh independently, the stale result can remain displayed until a later successful app update.

**Existing protection.** Debouncing, atomic JSON replacement, and WidgetKit reload requests are present. Missing app-group storage returns empty for the extension and logs/skips in the app (`WidgetSnapshot.swift:91-98`, `WidgetBridge.swift:100-107`). These do not establish freshness or prevent cross-account write ordering.

**Fix design.** Add an account/session generation to the bridge and snapshot; increment it on every account transition, cancel both the debounce and active update, and check generation after every suspension and immediately before cleanup/write. Serialize writes behind one actor or equivalent so older work cannot commit after newer work. Store artwork under a generation/account-scoped directory and perform cleanup only for that generation. Have provider reject snapshots older than a conservative TTL (render empty/stopped state) rather than extrapolating indefinitely. Preserve atomic replacement.

**Regression injection.** Stub artwork fetch with a controllable continuation: begin account A update, switch to B, let B finish and commit, then release A. Assert snapshot and artwork files remain B-only and A cannot trigger a subsequent cleanup/write. Separately advance the clock beyond TTL and assert provider stops showing stale `isPlaying` and progress.

**Confidence:** High for missing identity/checks and update ordering; actual frequency depends on account switching during awaited artwork work.

### 2. Widget artwork filename namespace can reuse another account's file

**Trace.** The bridge derives safe filenames from item IDs (`WidgetBridge.swift:306-309`) and writes to one shared artwork directory before embedding the filename in the snapshot (`:230-247`). The shared snapshot has no account ID (`WidgetSnapshot.swift:10-16`); `WidgetViews` loads artwork directly by filename (`KnightMusicWidgets/WidgetViews.swift:42-64`). This means an ID reused by another server/account maps to the same path. Depending on update overlap, snapshot and image can refer to different account content; even without overlap, same ID can reuse stale local bytes if the fetch/write path treats an existing file as usable.

**Existing protection.** Snapshot JSON is atomically replaced and cleanup tracks referenced filenames. That does not make the pair of JSON and image files an atomic generation, nor distinguish equal IDs from different servers.

**Fix design.** Derive storage keys from a stable account namespace plus remote ID (hashed if desired), and commit assets into a generation directory before publishing the snapshot that references them. Never use a remote ID alone as an app-group filename key.

**Regression injection.** Two fake accounts return different artwork bytes for the same remote ID. Complete both updates in reversed order and verify each published snapshot resolves to only its own artwork.

**Confidence:** Medium-high; collision is a valid namespace case, actual server ID uniqueness is not guaranteed by this client contract.

### 3. Stale Favorites action silently falls through to another song

**Trace.** Favorites widget action carries a song ID from the last snapshot (`KnightMusicWidgets/FavoritesWidget.swift:156-180`). `PlayFavoriteSongIntent` forwards the ID to the optional static handler (`KnightMusicWidgets/Shared/PlaybackIntents.swift:18-108`). `AppPlaybackHandler.playFavorites(startingAt:)` waits for readiness, queries the current account's favorite list, and if the ID is absent chooses index zero (`KnightMusic/Intents/AppPlaybackHandler.swift:79-102`). Since snapshot has no account identity and can be old (`WidgetSnapshot.swift:10-16`), clicking after account switch can unexpectedly play the first favorite of the newly active account. A missing handler itself is treated as success by the intent bridge (`PlaybackIntents.swift:4-16`).

**Existing protection.** The handler bounds its readiness wait, catches/logs errors, and guards an empty favorite result. It does not distinguish stale ID from a valid index fallback.

**Fix design.** For a specific-song intent, require the requested ID to exist in the current favorite list; otherwise return a user-visible stale-item failure or refresh/reload the widget. Add account/generation to snapshot and intent payload if supported, and reject an account mismatch. Keep index fallback only for an explicitly index-based action. Surface handler-unavailable as a failure rather than silent success where AppIntents permits.

**Regression injection.** Snapshot account A favorite ID; switch to B with at least one favorite; invoke A's intent. Assert B's first song is not played and intent reports stale state. Invoke with a valid current ID and assert exact selection.

**Confidence:** High; fallback branch is explicit source behavior.

### 4. Lock Screen circular playback icon is not a control

`LockScreenWidgets.swift:43-80` renders a `Gauge` that chooses play/pause artwork from snapshot state. It does not attach a `Button(intent:)` or other action. In contrast, `ControlCenterWidgets.swift:5-60` uses buttons with AppIntents. The lock-screen visual can be interpreted as a transport control, but tapping it has no source-defined action.

**Existing guard:** The lock-screen widget is honestly read-only in source; this is not a broken intent dispatch.

**Fix design:** If interactive lock-screen transport is intended, replace the visual gauge with an AppIntent-supported button for supported widget families and retain a noninteractive rendering where the API disallows controls. Otherwise use a neutral playback-state glyph and avoid play/pause-button visual affordance.

**Regression injection:** Snapshot test for the accessory family plus an AppIntent invocation test on a supported iOS runtime; confirm the displayed control can be activated and invokes the bridge, or confirm it is explicitly display-only. No such device/runtime test was run here.

**Confidence:** High.

### 5. Recognition activity artwork and dismissal tasks are not scoped to a recognition run

**Trace.** `RecognitionActivityManager.startListening` reuses an existing activity; matched state asynchronously fetches art before updating the activity (`KnightMusicWidgets/Shared/RecognitionActivityManager.swift:18-67,69-109`). The artwork task has no recognition-generation or activity-identity check after its await. Dismissal uses a shared task and later ends activities (`:111-181`). If match A's artwork is delayed while a newer recognition starts or reports no-match, A can update an old/current activity after the newer state. A prior dismissal task can also overlap a newly started activity unless cancellation and task ownership are aligned. The Live Activity renders matched artwork from the shared group filename and deep-links to `knightmusic://recognize` (`KnightMusicWidgets/MusicRecognitionLiveActivity.swift:17-35,199-215,229-232`); the URL deliberately opens recognition UI rather than using `songId` to route directly to a song.

**Existing protection.** Manager reuses active activities and cancels/replaces a shared dismissal task in some update paths; art falls back to a symbol if the shared file is unavailable (`MusicRecognitionLiveActivity.swift:203-227`). ActivityKit permission/creation failure falls back to foreground continuation in the intent (`PlaybackIntents.swift:110-135`).

**Fix design.** Assign a monotonically increasing recognition operation ID and activity ID. Carry it through art fetch, update, delayed dismissal, and file write; after every await, verify it is still the active operation and target activity. Make dismissal task activity-specific and cancel it when a new run starts. Consider routing matched local song ID explicitly if product intent is to open the match.

**Regression injection.** Hold match A's artwork continuation, start run B and publish `notFound`; release A and assert activity remains B's state and B's files remain intact. Hold A's dismissal, start B, advance clock, assert B is not ended.

**Confidence:** High for absent operation scoping; exact ActivityKit update ordering is runtime behavior.

### 6. Background recognition mailbox is a single destructive slot

**Trace.** Broadcast sample handler posts a result ID (`KnightMusicBroadcast/SampleHandler.swift:34`). The mailbox stores one value; `take` reads and removes it (`KnightMusicWidgets/Shared/RecognitionClient.swift:253-265`). App-side foreground consumption takes the ID before asking the current library to load it (`KnightMusic/Core/Recognition/ShazamService.swift:66-76`; called from app lifecycle at `KnightMusic/App/KnightMusicApp.swift:130`). If another result posts before consumption, the slot is overwritten. If the ID is consumed before its track is visible in the app-side store, the consumer returns false after the mailbox has already discarded the value. Locked/background timing can increase this interval; actual extension scheduling is OS-controlled.

**Existing protection.** Shared storage provides delivery across processes, and app foreground activation attempts consumption. There is no queue, acknowledgment, retry, or atomic compare-and-clear per event.

**Fix design.** Store a small bounded queue of uniquely identified results or use an append-only mailbox file; consume only after track lookup succeeds, then acknowledge the exact event ID. Make duplicate delivery idempotent and prune acknowledged/expired entries. Preserve extension-safe shared storage and avoid credentials in report/logs.

**Regression injection.** Post two IDs before app activation and assert both are eventually handled in order. Post an ID while the app-side track store returns not-found, then make it available and retry; assert it is delivered once and not lost.

**Confidence:** High for one-slot overwrite/destructive take; delivery timing is OS-dependent.

### 7. CarPlay tab rebuild on account revision leaves prior query tasks running

**Trace.** Coordinator observes both session and `sessionRevision` (`KnightMusic/CarPlay/CarPlayCoordinator.swift:347-369`). When a ready revision changes, `showTabBar()` replaces four tab objects and starts four new ones (`:115-137`) but does not call `stop()` on the old tabs. The sign-in branch does stop the current tabs (`:101-108`), and disconnect also stops them (`:66-85`); the ready-to-ready account replacement path does not. Each tab owns live-query task handles and has a `stop()` that cancels them (for example `CarPlayLibraryTab.swift:35-39`, `CarPlayPlaylistsTab.swift:35-39`, `CarPlayDownloadsTab.swift:37-41`). Losing the old tab property is not equivalent to cancelling its stored tasks; `LiveQuery.run` remains active until task cancellation or underlying query completion.

**Existing protection.** Explicit disconnect and sign-in paths call tab stop; query/task types support cancellation. New tab construction is done on the main actor.

**Fix design.** Add one `stopTabs()` called before every root/tab replacement, not just sign-in/disconnect. Clear tab references and any per-template registries before starting replacements. Add a session generation to tab query callbacks so a completion from an old account cannot apply to a new template even if the underlying observation ends late.

**Regression injection.** Start all tab queries against a controllable fake database; switch ready account A→B without disconnect. Assert A observations are cancelled before B starts, old callbacks do not mutate B templates, and repeated switches do not increase live observation count.

**Confidence:** High for missing stop call in ready revision path; database/query retention consequences depend on cancellation internals.

### 8. CarPlay async playback actions do not revalidate account or mode after awaits

**Trace.** `playAlbum`, `playArtist`, and `playPlaylist` create unstructured main-actor tasks, await repository reads, filter, then call `player.play` and push now playing with no captured account/session revision check (`KnightMusic/CarPlay/CarPlayCoordinator.swift:202-239`). `shuffleLibrary` similarly awaits database/query, then checks current offline state and acts (`:241-258`). Favorites and downloaded-song actions await and play without a revision check (`:261-282`). The general synchronous `playSongs` applies offline filtering and rejects an empty list (`:191-200`), but it cannot cancel an already-running stale async action. Switching account or connectivity while an async fetch is suspended can play old-account items or show a now-playing template for the wrong session.

**Existing protection.** Offline filtering and empty-list alerts exist; `playSongs` clamps start index. These are data/playability guards, not session-generation guards.

**Fix design.** At action entry capture `sessionRevision`, account ID, and relevant offline/network generation. After each `await`, validate all still match before filtering, playing, alerting, or pushing templates. Make task handles cancellable on session change. Ensure repository read is tied to the captured database/session rather than a mutable current repository when possible.

**Regression injection.** Suspend album/playlist/favorites query for account A, switch to B (and separately switch online→offline), then release the query. Assert no A IDs reach `PlayerEngine.play`, no stale UI navigation is pushed, and current offline rules are applied.

**Confidence:** High for missing checks on the listed source paths; whether a repository transparently changes database under the suspended query is implementation/runtime-specific.

### 9. CarPlay offline-filter rebuilds can publish results from obsolete state

**Trace.** Tabs observe offline/repository changes, then launch asynchronous playable-ID queries and later apply sections. For example Listen Now captures `isOffline`, fetches playable IDs, and applies results without a generation check (`KnightMusic/CarPlay/CarPlayListenNowTab.swift:54-77`); playlists does analogous filtering (`CarPlayPlaylistsTab.swift:41-57`). Library list builders also await offline filtering before presenting lists (`CarPlayLibraryTab.swift:100-115,190-205,279-378`). A second state change can start a newer rebuild while the older one is suspended; whichever completion applies last can present stale online/offline sections. `CarPlayCoordinator.playSongs` still guards actual playback, so this is primarily a stale-list/presentation issue and not an unconditional offline stream bypass.

**Existing protection.** Play action performs a final offline filter and empty check (`CarPlayCoordinator.swift:191-200`); source-level list bounds are enforced by the factory (`CarPlayItemFactory.swift:99-155`).

**Fix design.** Give each rebuild a generation token (plus session revision and offline state). Cancel superseded tasks and check token immediately before mutating CP sections/templates. Keep the final playability check as defense in depth.

**Regression injection.** Use deferred playable-ID queries: begin online rebuild, change to offline and finish offline rebuild, then release online query. Assert visible sections remain offline-safe; then invert the completion order and repeat across account change.

**Confidence:** High for unguarded async apply ordering; exact visible timing is runtime-dependent.

### 10. CarPlay artwork cache key omits account namespace; task registry retains completed handles

**Trace.** Singleton cache is capped at 300 images (`KnightMusic/CarPlay/CarPlayArtwork.swift:7-15`). Cache key is only `coverArt` plus requested size/scale (`:81-85`). If two accounts reuse a cover-art ID and provider changes, the second can receive the first account's cached image. Pending image load tasks are appended by template identity (`:90-109`); cancellation removes a template's list, but successful/completed tasks are not removed on completion (`:112-129`). Persistent root templates that repeatedly rebuild artwork can therefore accumulate completed task objects until that template disappears or coordinator calls `cancelAll`. The count limit bounds image cache, not task-handle arrays.

**Existing protection.** Image dimensions/scale are part of the key; NSCache is bounded; template disappearance and disconnect cancel/remove task lists.

**Fix design.** Include account/provider identity and artwork revision in cache key. Remove each task from its registry on completion using a stable task token, or use a per-template task group/registry that prunes completed work. Ensure completion closure cannot update a template after its session generation becomes stale.

**Regression injection.** Two fake providers return different images for same `coverArt`; assert second account gets its own bytes. Rebuild one template thousands of times with immediate image completions and assert task registry stays bounded; navigate away during a delayed load and verify callback is suppressed.

**Confidence:** High for key composition and registry insertion/removal behavior; practical memory growth is workload-dependent.

### 11. CarPlay playing-indicator registry accumulates stale weak entries

`registerSongItem` appends weak item boxes by song ID (`KnightMusic/CarPlay/CarPlayCoordinator.swift:287-305`). The coordinator clears the map on disconnect (`:76-85`), but `showTabBar` on account revision does not clear it (`:115-137`). Indicator updates traverse those arrays (`:287-305` and observer `:371-383`). Dead weak references are harmless to correctness but remain in arrays until disconnect, so repeated account/session-root rebuilds with repeated IDs can grow retained bookkeeping and increase update work.

**Fix design.** Prune nil weak references during every update/register, and clear registry before replacing tab roots. Bound per-ID arrays to currently visible/template-owned items.

**Regression injection.** Register/deallocate many items with the same ID across repeated session revisions; trigger indicator updates and assert weak-entry count is bounded and only live items change.

**Confidence:** High for absence of pruning on the inspected paths; growth depends on repeated CarPlay navigation/session rebuilds.

## Checked and cleared cases

- **Offline refusal is present.** `CarPlayCoordinator.playSongs` filters offline songs and presents an alert when none are available (`CarPlayCoordinator.swift:191-200`). `CarPlayPlayableFilter` distinguishes online and offline candidates, including completed downloads/cache (`CarPlayItemFactory.swift:12-97`). This is a meaningful guard; the async stale-state findings above concern later completions and stale lists.
- **CarPlay list and navigation bounds are present.** Factory clamps large lists/sections and coordinator limits navigation depth to four (`CarPlayItemFactory.swift:99-155`, `CarPlayCoordinator.swift:37-40,142-148`). No unbounded template push/list claim is supported by these paths.
- **Disconnect tears down current CarPlay resources.** It stops current tabs, cancels artwork work, removes observers/delegates, and clears controller references (`CarPlayCoordinator.swift:66-89`). Gap is ready-to-ready replacement, not disconnect.
- **CarPlay radio mode disables unsupported custom actions.** `CarPlayNowPlaying.swift:26-61` checks radio mode before exposing custom controls/up-next/album-artist actions; favorite is tied to a current song. This is an intentional capability guard.
- **Navigation-away cancels in-flight art work.** Coordinator template disappearance routes to `cancelLoads(for:)` (`CarPlayCoordinator.swift:316-323`); task checks cancellation after loader await (`CarPlayArtwork.swift:91-100`). This limits late callback risk for a template that has disappeared.
- **Missing app-group container does not crash widget snapshot decode.** Shared reader returns `.empty`; bridge logs and skips (`WidgetSnapshot.swift:91-98`, `WidgetBridge.swift:100-107`). It cannot make an unentitled widget useful.
- **Recognition cannot always start in background.** Intent explicitly falls back to foreground continuation when background microphone/activity startup is unavailable (`KnightMusicWidgets/Shared/PlaybackIntents.swift:110-135`). This is a declared fallback, not evidence of guaranteed background capture.
- **No claim is made about signed entitlement contents, actual CarPlay launch, WidgetKit scheduling latency, AppIntent process placement, ActivityKit background execution, or on-device audio behavior.** Those require a signed build/device environment and were not tested.

## Suggested order

1. Fence and serialize widget snapshot/artwork commits by account generation; add stale snapshot expiry.
2. Stop old CarPlay tabs on every session revision and guard awaited actions/rebuilds with session generations.
3. Make background recognition delivery acknowledged and multi-result safe; scope activity artwork/dismissal to a run.
4. Fix stale favorite intent fallback and namespace widget/CarPlay artwork by account.
5. Prune CarPlay artwork task and weak-item registries; clarify the Lock Screen glyph's display-only behavior.
6. Resolve the documented App Group/CarPlay entitlement policy mismatch against the intended distribution/signing setup before promising those features.
