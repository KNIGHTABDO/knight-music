# Implementation sequence — lead draft awaiting Opus review

**Status:** Draft, not final. This sequence is based on reviewed evidence and must be challenged and revised through an Opus 5.5 medium consultation using all completed reports, lead corrections and executable evidence. No fixes have been implemented. Preserve all app features and full-library/offline semantics. Do not truncate queues, wipe libraries, or delete features to pass tests.

## Critical contracts for the intended app

- User Pause, Skip, Clear, and owner/account changes always take precedence over delayed network or player work.
- “Available Offline” means validated local media and metadata belong to the intended account and quality. Remote import completion is a separate state.
- An accepted batch remains bounded, durable, and discoverable across client suspension and server restart. Automatic native transfer continuation cannot be promised after a user force-quit.
- Music, movie, recognition, and system interruption policies coordinate one intended audio owner. World visibility and a paused owner’s remote controls are separate concerns.
- Range readers never deliver or persist bytes from the wrong interval or a different representation. Terminal success requires complete, valid content.
- Recoverable failures retain useful local data and partial progress and show an actionable next step. A stale error must not advance or stop a replacement queue item.

## Priority lanes and dependencies

Work-package numbers identify ownership domains; they are not an instruction to postpone all security or data-preservation fixes until WP-16. Split small fixes when their regression gate is independent.

| Lane | Work that belongs together | Exit gate |
|---|---|---|
| A: stop destructive or stale behavior | WP-01 test seams; WP-02 query/actions; WP-03 recovery intent; WP-04 range integrity; WP-06 transfer/account isolation; WP-11 numeric/session/close invariants; WP-16 Keychain preservation, backup owner/corruption safety and credential-bearing Discord artwork; WP-17 parser bounds; WP-21 Hermes terminal status | Reproductions become regression tests, migrations preserve prior offline data, and required macOS CI passes. Device-dependent claims remain gated. |
| B: dependable leave-and-return journeys | WP-05 provider recovery; WP-07 native background; WP-08 durable server batch → local offline pipeline; WP-10 audio ownership; WP-13 account/sync; WP-18 widget/recognition/CarPlay generations | Signed device matrix proves current intent, account ownership, supported system-termination recovery, and truthful partial/error states. |
| C: understandable daily use | WP-09 transfer center; WP-12 Duet navigation/progress; remaining WP-16 recovery UI; WP-17 metadata/cache recovery; WP-20 accessibility | Complete core user journeys with assistive controls, large text, offline/partial failure and explicit recovery. |
| D: measured scale and delivery | WP-14 query/rendering/queue work; WP-15 bounded server resources and restart recovery; WP-19 artifact/diagnostic integrity | Repeated same-device/server workload comparison, bounded resources, provenance and safe release retry. Server admission/bounds needed by Lane B ship with that dependency. |

App, associated frontend and service patches need separate reviewable changes with compatible protocol/storage transitions. Swift playback/transfer, SwiftUI/product, WebKit/frontend, Python service, and delivery/signing are owner roles; assigning named people is outside this research. The traceability ledger supplies finding-level work-package ownership and gates. Rejected findings receive no corrective code; hypotheses receive experiments before implementation.

## Suggested order and work packages

### WP-01 — Executable regression foundation and redacted operation events

**Scope:** `project.yml`, `.github/workflows/ios.yml`, and test-only fixtures/adapters around HTTP, clock, file store, playback recovery, and bridge decoding. Research experiments are seed reproductions, not final test integration.

**Build:** Add a real test target and pure Foundation/Linux seams only where platform-neutral. Port the wrong-range, short-200, old-retry resurrection, closed-web-player-open, and oversized-LRC parser probes into meaningful regression tests against source modules. Log operation/session/account hashes, generation, phase, timing, bytes, and categorized error; never log auth URLs, secrets, or raw private media metadata. Add an optional diagnostics export with bounded, redacted history.

**Acceptance:** Controls pass, and each known-defect fixture fails before its fix and passes afterward. Tests are actually invoked in CI. Preserve existing macOS build and screenshot gates. Assert behavior rather than implementation spelling. Establish trace hooks before concurrency tuning.

### WP-02 — Immediate user-visible library action fixes

**Scope:** `LibraryQueries.downloadedSongs`, PlaylistsView context actions, LiveQuery load/error surface, and intent/CarPlay consumers.

**Build:** Use persisted completed state consistently. One-shot playlist Play/Shuffle must load songs rather than sample an unobserved LiveQuery value. Validate account/revision after loading and before playback. Show real empty, no-offline, and error outcomes. Smart-playlist global errors already exist; add persistent inline recovery and distinguish server creation from local refresh failure to prevent duplicates.

**Acceptance:** Completed downloads appear through app, Siri, and CarPlay paths. A populated, never-observed playlist plays; previously observed cached queries still work; account changes during an action cannot play old content. Keep failed/queued rows out. Do not change the native smart-playlist URL solely on the rejected slash-encoding claim.

### WP-03 — Playback recovery identity and current intent

**Scope:** `PlayerEngine+Playback` retryCurrentStreamAfterHandoff, handleFailure/finishFailedItem, activate/clearPlayback/stopPlayer; PlayerEngine transport, source services, and async station/retempo/AutoMix paths.

**Build:** Capture account revision, queue-entry UUID, prepared-item identity, and recovery-generation token. Check after every `await` and again before mutation; invalidate on Skip, Clear, replacement, owner change, or account change. Pause updates desired intent independently; retries use the latest intention. Guard old terminal failure at the mutation point. Coalesce one recovery per current item and enforce bounded retry history.

**Acceptance:** Deterministic delayed-resolver tests prove old A cannot replace B or resume after Pause/Clear, including duplicate song IDs and distinct queue entries for the same song. A delayed old failure cannot stop B. Resume the same valid item at its captured time, without unexpected AutoMix state or duplicate scrobbling.

### WP-04 — Correct YouTube range/representation transport

**Scope:** `YouTubeResourceLoader` serve/probeLength, `YTStream`, `YouTubeAudioDownloader`, and source-specific error adapter.

**Build:** A bounded range reader validates 206 Content-Range start/end/total and actual body length; validates full 200 fallback rather than treating a sliced incomplete body as success; and checks positive length, EOF, offset/overflow, and 416. Preserve media type/client User-Agent and representation identity across URL refresh. If representation changes, rebuild the asset and seek by time, not the old byte offset. Reject text/error payloads before file commit. Stream bodies to bounded storage where necessary.

**Acceptance:** Cover correct 206/control, wrong start/total, truncated 200/206, ignored Range, encoded response, unknown length, corrupt probe, 416, very large offsets, and server error pages. Accept no corrupted bytes, report no false loading completion, and avoid repeated full-file downloads for small ranges.

### WP-05 — Source-specific YouTube resolution and recovery

**Scope:** `YouTubeMusic` stream/resolving/invalidate/resolveStream/pickStream; `YouTubeConfigStore.setServer`; PlayerEngine failure/reset/stall routes.

**Build:** Invalidate conditionally only for the failed stream generation. Define source-specific strategy for YouTube direct vs. authenticated service fallback vs. Navidrome LAN/WAN. Version fallback provider ownership; invalidate a `.distantFuture` cached fallback when endpoint/account changes. Remint on relevant URL expiry/revocation without storms; bound transient backoff and source fallback chain; preserve latest position and user/owner intent. Unknown provider schemas produce useful unavailable errors, not silently empty results.

**Acceptance:** Cover signed-link expiry midstream, delayed old 403 after fresh resolve, timeout/429/5xx, long pause, far seek, network change with no Navidrome base, direct source across account switch, and authenticated fallback across logout. Get one recovered current entry or one terminal report; no endless buffering/skip loop.

### WP-06 — Account-owned durable transfer registry and safe migration

**Scope:** `DownloadManager`/`DownloadSessionDelegate`, `StreamCache`, `LibraryDatabase` download/cache schema, `AppModel` teardown/activation, `ServiceWiring`, `StorageManager`, and safe file-key utilities.

**Build:** Use immutable transfer identity: accountID + mediaID + format/quality + attemptUUID. Keep a registry independent of the currently selected account, plus owner-scoped filesystem paths and task descriptions. Stage OS callback files synchronously under attempt ownership, then validate/promote/transactionally record them. Cancel/delete invalidates only the exact attempt. Reconcile orphan, staging, final, DB, and OS-task state at startup. Defer unknown-task cancellation when DB/protected data is unavailable. Detach closed writers; define a continue-across-switch policy without retargeting callbacks.

**Migration/rollback:** Preserve all existing offline copies. Infer ownership only from verified per-account rows; quarantine ambiguous same-ID collisions with recoverable UI rather than assigning them to the active account or deleting them. Version the schema/path manifest; retain the prior map until validated. Do not let an old app version overwrite new namespaces after rollback.

**Acceptance:** Cover A/B overlapping IDs and different bytes, switch during callbacks, cancel/requeue, low disk, process death at each file/DB phase, account removal, first unlock, and DB migration/read error. No cross-account hit/write/delete, and no valid OS task canceled solely because owner data is temporarily inaccessible.

### WP-07 — Reliable native downloads outside the app

**Depends:** WP-06.

**Scope:** `DownloadManager` queue/persistence/delegates, AppDelegate background-handler registry, `AutoDownloader`, background sync, and lifecycle wiring.

**Build:** Preserve the existing background URLSession. Register/reconnect early, reconcile before queue pumping, and call each UIKit completion exactly once after safe event processing. Measure bounded pre-submission against the current three-slot wake chain. Persist retry class/attempt/next date/resume metadata where useful. Keep Pause, Cancel, and Delete distinct; make cellular/expensive/low-data/power constraints explicit. Reserve free space and make disk errors recoverable. Snapshot a stable original/transcoded format per task.

**Acceptance:** Cover 20/500-track batches, immediate background/lock, system kill/relaunch, network loss, policy-blocked queue, user force-quit, and manual relaunch. Report OS wait separately from transfer progress. OS-supported background resumption is not a manual resume-data feature; no guarantee applies after explicit force-quit. Playback gets priority and remains unstalled under download/transcode load.

### WP-08 — Durable YouTube import batch and offline dependency pipeline

**Depends:** WP-05/06/07 plus server-admission work.

**Scope:** `NavidromeImportCenter`, `PendingImportsFile`, `YouTubeImporter`, `ImportedSongMatcher`/`ArrivalWatcher`, server `youtube.py`/`service.py`/storage, and collection download-intent model.

**Build:** The server persists admitted batch/items, authorization, and idempotency keys with a bounded queue/workers and restart recovery. Before confirming acceptance, the client persists IDs and the chosen Add to Library/Keep Offline intention. The server drives acquire/tag/index state independently of foreground polling. The client reconciles arrivals by stable identity/path, then admitted device-download intent targets confirmed library IDs through the OS session. Show partial outcomes and uncertain state; retry must not resubmit completed media. Aggregate import scans; avoid per-item forced full-sync polling.

**Product:** Current normal paths deliberately exclude direct YouTube offline caching; helper presence is not support. Prefer the existing import → library → durable device-download architecture. If direct saving is added later, expiring-URL/background-auth renewal and provider representation rules need a separately validated design.

**Acceptance:** Cover closing the app after the first of 20/500 items, server restart, duplicate batch submission, client relaunch on another account, partial failure, existing recording/version collision, long index delay, and disk full. Remote finished does not mean device offline available. The entire accepted server batch progresses without the native app awake.

### WP-09 — Downloads center and collection ownership UX

**Depends:** WP-06/07/08.

**Scope:** Downloads/Storage/Transfers UI, song/album/playlist/favorites actions, download-intention relations, accessibility, and localization.

**Build:** Durable collection intents reference shared validated local media; removing one intent must not delete a song saved through another. Show queued reason, server/device stage, bytes/indeterminate progress, throughput only when reliable, partial success, Pause/Resume/Cancel/Retry/Manage Quality, and storage estimate/reserve. Keep recent outcomes until dismissed/retention. Explain cache vs. explicitly offline without exposing implementation jargon in normal user flows. The empty-offline screen offers reachable recovery. Include offline metadata/static art/lyrics policy.

**Acceptance:** Cover the same track saved through two collections, playlist/favorites changes, active quality change, unknown length, server outage, and restart. Check VoiceOver, Dynamic Type, light/dark, one-handed action, and correct live totals while the screen remains open.

### WP-10 — One intended audio owner across music, movies, and recognition

**Scope:** `DuetMedia`, `AudioSessionController`, PlayerEngine interruption/reset/remotes, recognition capture/cleanup, `VlcEngine`/classic, and NowPlaying.

**Build:** The state machine separates desired playback, actual audibility, visible world, paused/resume owner, and system interruption. Owner leases govern AVAudioSession and idle timer; activation failures become recoverable UI state. Resume only the latest valid intent after call/route/reset/recognition; headphone removal preserves privacy. Remote commands/NowPlaying publish from the current owner using safe concurrency. Paused movie ownership is explicit; do not resume music merely because the user paused video.

**Acceptance:** Cover Music → Movie → Recognition → Call → Unplug → Resume permutations, user Pause during interruption, world switch during seek/recovery, movie ending with Intermission off, and classic/VLC/HTML modes. No duplicate audio, stolen external audio, stale lock screen, or unwanted resume.

### WP-11 — Duet native/web session protocol and safe lifecycle

**Depends:** WP-10; numeric validation can ship independently after the test foundation.

**Scope:** Knight `StreamoraBridge`/Script/Stage/VlcEngine/classic; associated Streamora `vlc.js`/`native.js`/`player.js`/plugin; versioned fixtures in both repos.

**Build:** Use a typed required/default option schema with finite bounds and media URL policy; exact trusted page origin/navigation; and per-page/open session IDs in commands/events. Check JS-closed/generation after every `await`. A stale close cannot close a new engine; stale events cannot alter the new player. Serialize classic dismiss/present and dismiss the modal owner even with a child track menu. Allow at most one active movie backend; preserve web → VLC recovery. Separate protocolVersion from app version so Duet remains the update owner. Temporary capability timeout can retry. Make close idempotent and replies exactly once. Trusted-page dialogs show sender origin, cap prompt length and respect the visible scene. Bound poster bodies, redirects and per-request buffering/work; keep legitimate long movies and external CDN/LAN HTTP providers playable rather than applying an arbitrary full-movie size cutoff. Retain legitimate external CDN/LAN sources under explicit policy; do not impose a frontend-host-only media restriction.

**Acceptance:** Cover disposal during each listener/open await; rapid file/episode replacement; child menu open at movie end; hidden-stage autoplay/dialog; source/mode overlap; invalid numeric `1e300`; spoofed origin/data/blob, oversized prompts/posters and redirect loops; obsolete page callbacks; and current/previous supported frontend builds. Record exact native/web deployment revision before release. Verify the actual server fallback route and deployed proxy preserve valid 206/416, Content-Range and byte identity; the server already implements this contract.

### WP-12 — Duet discoverability, focus accounting, and progress

**Scope:** `DuetCoordinator`/HUD/settings/gestures, HTML media watcher, mode-specific progress stores, native overlay/transparency/subtitles.

**Build:** Add a visible, accessible Music/Movies switch with current world and deterministic back navigation; retain configurable gestures and Reduce Motion. Track HTML media elements/mute/unmute/ended/removal; reconcile ownership on app-driven pause/world switch. Bind windows to the actual scene/role. Recover from bounded loading/offline/web-process failure; avoid unseen blocking dialogs. Persist final native position before close/background, with local fallback when JS cannot run. Preserve web/native subtitle/track/timebase contracts and adaptive compositing across orientation/safe area. Measure state-aware idle-timer/tick/preload policies rather than guessing.

**Acceptance:** Cover all three player modes, rapid world switches/background during animation, iPad multi-scene/CarPlay, muted → unmuted, overlapping videos, scene disconnect, orientation with subtitles, and progress after kill. No permanent HUD, ghost audio, black video, stale controls, or missed accessible route.

### WP-13 — Account/address/sync and mutation consistency

**Scope:** `AppModel`/`AccountStore`/`AddressResolver`/AddressesView, `SyncEngine`/`LibraryRepository`/LiveQuery, favorites/ratings/playlists/file edits, widgets/intent routing.

**Build:** Make account updates atomic across the active copy, resolver, and service generation; protect the final usable address and allow recovery. Cancel/invalidate old observations, shared coalescers, and async mutations. Stage partial sync with a safe deletion/full-reconciliation policy rather than blindly wiping artists or retaining them permanently. Distinguish network error from missing entity. Track revisions for optimistic mutations; roll back only their own attempt, and use an offline outbox where product semantics require it. Synced file edits report file changed vs. index confirmed and refresh consistently.

**Acceptance:** Cover address add/reorder/delete immediate effect, failed rebind, account change mid-action/query/sync, truncated successful artist response, legitimate mass deletion, server failure after partial write, concurrent edits, and offline reconnect. No false empty library or rollback over a newer change.

### WP-14 — Large library/search/queue performance without lost behavior

**Scope:** `LibraryQueries`, Songs/Artists/Details/DuplicateSongFinder/SongActionsMenu, entities/CarPlay/intent queries, queue persistence/undo/AutoMix preview.

**Build:** Measure query plans and main-actor work. Paginate/window UI while preserving full Play/Shuffle through lazy context/IDs. Prepare equivalent normalized duplicate keys off actor without narrowing match semantics. Fallback search filters before limit/dedup, correctly escapes LIKE, and preserves candidate completeness; add a trigram index only if benchmarks justify migration cost. Use one observation owner/shared subscription with explicit account generation. Build menu lists on demand where measurement supports it. For song-details similar-song IDs, measure and narrow the observed query/prepared lookup with account-aware invalidation; do not recompute a full mapping for unrelated song changes without evidence it is needed. Precompute AutoMix waveform/gain samples; make preview error/stale state explicit. Decide/document queue undo/order semantics; do not claim fresh UUID alone is a bug.

**Acceptance:** Cover 0/1k/10k/50k libraries, repeated search/sort/sync, matches beyond the first 200, titles with wildcards/Unicode, duplicates with feat/accent/version differences, full-catalog shuffle, and queue edit/undo duplicates. Set numeric latency/RSS budgets from the oldest-device baseline; no arbitrary song trimming or unsupported “95% gain” claim.

### WP-15 — Bounded server jobs, HTTP, and AutoMix analysis

**Scope:** `service.py`/`youtube.py`/`analyze.py`/`planner.py`/`showcase.py`/`playlists.py`/`songs.py`/`recognize.py` and systemd/watchdog deployment.

**Build:** Validate nonnegative body lengths and enforce hard actual-read limits/socket deadlines; bound global/per-user job admission, subprocesses, and disk; persist jobs and idempotency. Preserve existing admin/playlist-owner/path checks. Strictly validate finite/versioned analysis before storage. Batch/index-candidate query/planning with correct ranking; stale-while-revalidate showcase with bounded work. Chunk/cancel long-form analysis under resource budgets while preserving global time/loudness EBU R128 semantics; no arbitrary feature cuts or RMS substitution. Protect active cache leases/partial cleanup. Provide structured, redacted errors, relevant retry headers, and status. Use constant-time service-secret comparison as low-cost hardening without claiming a reproduced timing exploit. Preserve and test the existing yt.audio_path → _send_file 206/416 route through the actual configured proxy. Make auxiliary endpoint/routing configurable. Watchdog uses semantic component probes and cooldown and respects deployment topology; do not blindly restart networking.

**Acceptance:** Cover isolated slow/partial/negative/oversize HTTP, malformed batch analysis, concurrent imports, auth revocation, trim while active, long media and worker cancel, service restart, index change, endpoint LAN/custom proxy/subpath. Do not perform live attack tests or production mutation during research. Verify actual deployment host resources before setting concurrency defaults.

### WP-16 — Backup, credential writes, Discord, and updater recovery

**Scope:** `AccountBackupService`, `BackupSnapshot`/codec, `Keychain`, backup and Discord settings, `DiscordGatewayClient`/presence/art resolver, `UpdateChecker`, update UI.

**Build:** Check the account/session generation after each backup await and before local or remote side effects. Distinguish absent, corrupt, and future-format backups; stage and validate restores, retain the last usable version, and delete duplicates only after verified replacement. Define conflict history, field deletion/tombstones, size limits, chat-path validation, secret inclusion/encryption, and truthful UI copy. Preserve existing Keychain values if an update fails. Distinguish not-found from unavailable/error and validate the supported SideStore/file-protection fallback; a transient credential read cannot become a deletion in remote backup. Restore addresses only after exact scheme/normalization/trust validation and active-account generation checks; preserve legitimate LAN HTTP, and show changed endpoint destinations before sending authentication. Stage credential edits and test before reconnecting; terminal auth failure and all presence events must respect backoff. Never send credential-bearing Subsonic artwork URLs to Discord. Scope caches to account/provider/application identity, handle negative results, and reject stale socket callbacks. Detect missing heartbeat acknowledgements. Use bounded updater failure backoff and an explicit installed/release channel version policy. Define whether dismissed versions are device-local or account-owned and put only the accepted scope in backup. Verify the supported Discord authentication/integration policy and preserve the feature through a supported migration rather than assuming the current token method remains supported forever.

**Acceptance:** Delayed A backup across B activation, corrupt or future-format comments, failed replacement and Keychain writes, mixed-version settings, simultaneous devices, oversized decompression, unsafe conversation filenames, pseudo-HTTP address schemes, endpoint change preview/apply, Keychain unavailable versus not-found, fallback file protection, per-device versus account update dismissal, absent-vs-deleted secrets, stale socket errors, fatal auth close, token changes while connected, typing before Save, repeated artwork misses, offline update check followed by recovery. No old operation changes a new account, no usable backup disappears before replacement, and no third-party request contains a synthetic Subsonic credential query.

### WP-17 — Artwork, lyrics, and dynamic provider configuration

**Scope:** `Core/Artwork`, `YouTubeLyrics`, `YouTubeConfigStore`, player lyrics views/timeline/offset store, cache storage and offline metadata policy. Use the complete final-depth audit and final-depth-lead-review.md dispositions.

**Build:** Use bounded file-backed fetches, image downsampling, validated URL/redirect/provider policy, cancellation, and identity checks after awaits. Keep active playback/artwork leases safe from eviction and reconcile cache records with files. Treat missing, transient failure, and permanently unavailable artwork separately. Stop unnecessary rendering while hidden or paused. Preserve selected track identity and lyric time base through seek, offsets, source replacement, and account change. Namespace artwork, palettes and lyric offsets by account/provider, and use collision-resistant file identities. Add missing post-await generation checks to HeroArtworkView and LyricsView. Distinguish valid artwork/lyrics no-match from transient failure; retry within the same process. Validate sorted lyric timing while preserving line identity, and replace unchecked LRC Double-to-Int conversion with bounded parsing. Bound offset arithmetic/formatting too. Add palette eviction based on measured workload. Explain optional external artwork/lyrics metadata lookups and practical privacy controls in Settings/help, without a permission dialog for every lookup. Validate remote config schema/hosts/headers/size/version, reject delayed active-server tables after rebinding, retain last-known-good config, and make rollout/rollback explicit so provider recovery does not require freezing metadata forever.

**Acceptance:** Large or corrupt covers/animations, conversion cancellation, cache purge while an asset is in use, delayed old artwork/lyrics response after track replacement, same album IDs on different accounts, transient lookup failure, offset edits while seeking, lock-screen artwork, low memory, offline metadata, malformed config and rollback, oversized minute fields that currently trap, decreasing/duplicate timestamps, invalid seconds, and same-process recovery after lyric lookup failure. Device memory/energy and visual/lyric sync gates are separate from pure logic tests.

### WP-18 — Widgets, recognition, intents, and CarPlay

**Scope:** Shared snapshots/credentials/results/activity stores, widgets and controls, recognition app/broadcast handlers, App Intents, CarPlay scenes/tabs/artwork/item factories. Use the complete final-depth audit and final-depth-lead-review.md dispositions.

**Build:** Rebind or clear account-owned snapshots, credentials, and artwork on logout/switch. Use coordinated cross-process result delivery with safe group-unavailable behavior. Guard activity dismissal and artwork callbacks by owner/generation. Classify recognition endpoint errors for appropriate address fallback; bound poster work and preserve current audio-owner policy during capture. Route cold-start/locked/offline actions into the correct process with truthful outcomes. Stop old CarPlay tab observations before replacement/disconnect; late art/query results cannot mutate a replacement scene. Serialize snapshot/asset commits and cleanup with account generation and conservative freshness expiry. Reject a stale specific Favorites ID rather than choosing index zero. Make recognition result delivery an acknowledged, bounded, process-safe queue; lookup failure must not discard the event. Scope delayed ActivityKit artwork and dismissal to the exact recognition run. Re-evaluate current offline playability immediately before CarPlay playback, fence stale list rebuilds, namespace artwork, and prune completed task and dead weak-item registries. Clarify display-only Lock Screen glyphs or implement supported interactive controls. For broadcast recognition, provide truthful stop/status behavior using supported ending APIs and never leave capture running merely to avoid error wording. Bound poster bytes/dimensions/deadline and downsample; reap only after active activity consumers release them. Define user-initiated external/deep-link action policy in AppActionRouter while preserving legitimate authentication redirects. Document real signing and device entitlement support without deleting existing features to satisfy stale documentation.

**Acceptance:** App absent, locked device, first unlock, action-button/control/Siri entry, offline mixed queue, two processes delivering results, logout with widget visible, stale activity dismissal, recognition failure then alternate address success, account switch during CarPlay artwork load, repeated tab replacement, disconnected scene, and supported head-unit/simulator differences. Verify the signed installation's actual shared container and credentials path. Test user stop, extension failure, stalled/oversized poster, interrupted activity cleanup, foreign deep-link actions and allowed authentication return routes.

### WP-19 — Delivery integrity, privacy, and actionable diagnostics

**Scope:** CI workflow, XcodeGen/dependency resolution, asset fetch scripts, screenshot scripts, source/release manifest, generated entitlements, `Log`, Diagnostics UI and export.

**Build:** Separate read-only build from narrowly privileged publishing, record exact tested tool/dependency versions, validate fetched/cached artifact integrity and expected slices, and make release retries safe for the same commit. Check the official installer source schema before adding digest/entitlement fields or claiming verification. Fail required screenshots explicitly and verify the expected artifact set. Move confidential client-credential exchanges off device using a supported migration. Redact before both unified logs and in-memory/file export sinks; retain bounded protected diagnostic history and offer intentional on-demand export with appropriate clipboard/file controls. Avoid leaking signed URLs or credentials while retaining useful phase/error information. Preserve standard Subsonic query authentication compatibility; require appropriate TLS/trust policy and redaction, and evaluate a versioned optional header only for the app-owned service without breaking existing servers.

**Acceptance:** Branch token scope, tampered/partial cached assets, retry after a partially published release, incomplete screenshot set, installed metadata matching artifacts, synthetic credential-bearing error objects, encoded URL queries, log retention across relaunch, export redaction and byte bounds. Repository visibility is PRIVATE; do not claim an observed public credential leak from a URL's appearance.

### WP-20 — Usability and accessibility across the whole app

**Scope:** Theme and design-system tokens, onboarding/account setup, Home/Search/Library/Detail/Player/Settings, all recovery and batch-operation surfaces.

**Build:** Use scalable semantic typography and adaptive layouts. Make loading, empty, offline, partial success, blocked-by-policy, and terminal error states distinct while retaining useful cached content. Expose persistent recovery for important operations rather than relying only on transient toasts. Make primary actions reachable and descriptive through VoiceOver, Switch Control, large text, light/dark, contrast, and Reduce Motion. Preserve separate row and menu actions when grouping accessibility elements. Follow current control-size guidance and inspect real hit areas; frame size alone is not proof of an accessibility violation. Test selected-letter index announcement values/actions and discovery of optional metadata-service privacy controls. Explain product outcomes in plain language, with implementation diagnostics kept in Diagnostics.

**Acceptance:** Complete the core journeys from first server setup through search, play, queue edits, save offline, leave/reopen, recover a failure, switch worlds, and remove/switch accounts. Exercise largest text sizes and assistive controls on iPhone and iPad. A user should be able to tell what happened, what is available now, and what action will recover the operation without reading developer logs.

### WP-21 — Hermes terminal outcomes, durable run recovery and conversation UX

**Scope:** `HermesClient` streaming event parser/status requests, `HermesService` consume/handleRunCompleted/persistence, conversation run/message state and recovery UI; chat import history. External Hermes wire schemas and dictation integration remain explicit verification gaps.

**Build:** Model running, completed, failed, cancelled, and disconnected/uncertain outcomes separately. A run.failed event is terminal failure; plain transport EOF cannot synthesize confirmed completion. Preserve partial response text and error independently. Keep existing stream-generation checks and validate account/conversation/run identity after each await. Follow the accepted durable run by ID with bounded reconnect/status reconciliation and event deduplication; do not create another run to recover an existing one. Keep useful visible partial content while showing Retry/Continue/Check Status only when semantics are supported. Preserve account-owned operation history and avoid clearing actionable failures on a short timer. Validate actual external event shapes and `[DONE]` meaning before changing parser compatibility. Prefix normalization without an actual affected caller remains deferred (HERM-02).

**Acceptance:** Fixture delta → run.failed → EOF, empty error → EOF, delta → EOF while remote status remains running, confirmed completed, `[DONE]`, explicit cancellation, reconnect with repeated events, late old stream after replacement, account switch, and completed imports with partial media outcomes. Assert persisted text/error/status, one terminal transition, no duplicate remote side effect, and no false completed message. Check relaunch with an accepted run and unavailable server. Dictation permissions/interruption and external API compatibility require their own real integration checks before release; the research does not claim those were tested.

## Release strategy and evidence gates

Use small, reviewable patches by shared-ownership domain; do not have concurrent agents mutate the same foundation contracts. Critical fixes may ship before large UX changes once meaningful tests and required CI are green. Version storage/protocol migrations, back up on failure, and quarantine conservatively; use flags only where rollback can be safe. A rollback cannot restore incorrect global file paths or let an old client protocol close a new session; document compatibility boundaries explicitly.

Every accepted finding must map to a work package, priority, owner role, concrete file/function, and regression/device gate in the final traceability ledger. Map hypotheses first to experiments; rejected claims need a reason, not a fix. Device/CI gates remain required implementation work. This research does not claim that all bugs are fixed or performance targets achieved.
