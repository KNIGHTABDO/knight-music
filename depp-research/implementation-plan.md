# Knight Music / Duet — engineering improvement plan

**Status: ready for your review; implementation has not started.** This is the final research and planning deliverable, revised by the lead using the user-authorized, one-time GPT-6 Astra high review in [astra-review.md](astra-review.md). It supersedes [the working draft](implementation-plan.draft.md). The unavailable Opus review was explicitly replaced by the user; it is no longer a completion dependency.

The objective is dependable playback, useful offline access after leaving the app, safe account switching, a coherent Music/Movies experience, and a responsive library. The plan preserves existing features and full-library semantics. It does not equate a build, a source inspection, or an isolated Linux probe with a working signed iOS release.

## Read this first

Start with Release 1's narrow fixes, then the account-owned transfer and audio/session foundations. Ship background and YouTube import improvements on those foundations. Improve everyday recovery and accessibility throughout; use profiling to choose the later performance changes. The 21 work packages are ownership domains, not 21 sequential rewrites.

The [traceability ledger](traceability-ledger.md) covers 245 namespaced review entries: bugs, duplicates, enhancements, product decisions, hypotheses, and rejected or cleared claims. It is not a count of 245 confirmed bugs. Each entry retains its evidence, disposition, priority, work-package mapping, owner role, and regression/decision gate. The original reports and authoritative lead corrections remain available through [the research index](README.md).

Five production-code probe families reproduced wrong YouTube range acceptance, false completion of a truncated response, stale playback recovery, a Duet open-after-close race, and oversized lyric timestamp traps. The downloader helper's failures are latent for ordinary YouTube offline flows, which currently exclude direct YouTube saves. These probes ran on Linux with explicit framework/service seams; device behavior remains an implementation gate. [Evidence and current-source hashes](runs/evidence-manifest.json) and [the deeper scenario analysis](deep-scenario-review.md) describe the limits.

## Product defaults proposed for your review

These are concrete starting decisions, not requests to approve every internal implementation detail. A developer may implement them after plan approval; changing one requires revisiting the linked tests and migration contract.

| Area | Proposed behavior | Compatibility constraint |
|---|---|---|
| Pause, Skip and Clear | Latest explicit user intent wins over every delayed resolver, recovery, queue preparation and engine callback. | Identify queue entries separately from song IDs; repeated songs remain distinct. |
| Account switch | Pause old-account foreground playback while preserving its owner-bound queue/position for deliberate return; already admitted native transfers may continue under their original account, credentials and attempt identity; they never retarget to the new active database. | If the owner context cannot be safely restored, keep work recoverably waiting rather than assigning it to the current account. |
| Logout / account removal | Stop that owner's new work, cancel or reconcile its live attempts, clear shared credentials/snapshots and reject late callbacks. Preserve verified local copies unless the user explicitly chooses to delete them. | Retained media remains owner-bound and unavailable to other accounts. Keep a recoverable owner manifest even if the visible account is removed. |
| Download vs. Keep updated offline | Ordinary Download captures the chosen item/collection snapshot. A separately labeled Keep updated offline option can follow collection changes after durable relationships exist. | Removing a collection or its intent does not silently delete previously retained media. Offer explicit storage cleanup; preserve files saved through other intentions. |
| Available Offline | Validated local audio plus sufficient account-owned identity/metadata is available for playback. Artwork and lyrics are useful best-effort assets with separate status. | Missing optional art/lyrics does not make valid audio falsely unavailable; cache is disposable, explicit offline media is retained. |
| YouTube saving | Use server import → library arrival → native offline transfer. Show those as separate stages. | Do not advertise the dormant direct-download helper as a supported offline feature. Direct YouTube saving would need its own expiring-auth/representation design. |
| Movie ownership / Intermission | Preserve Intermission: a movie that interrupted music can resume that same eligible music when the movie ends or the user returns to Music, when enabled and no newer intent supersedes it. With Intermission off, music stays paused until requested. | Pausing a visible movie can retain its remotes; switching worlds and explicit music playback have their existing intentional ownership effects. No unconditional audio activation or automatic movie resume on return. |
| Backup secrets | Offer a clearly described secret-exclusion default for new backups and an explicit supported recovery/encryption design for opt-in secret backup. | Do not erase or overwrite existing secret-containing backups during migration. Distinguish missing, unavailable and intentionally deleted secrets; compression is not encryption. |
| Locked-device actions | Preserve intentional playback controls. Specific stale-item actions report failure/refresh rather than playing an unrelated song. | Validate supported AppIntent process placement and signed entitlements; don't add authentication to every pause/play action indiscriminately. |
| Discord | Keep the feature through a supported integration. Never send authenticated Subsonic cover URLs to an external asset proxy; use an approved credential-free image or omit the image while retaining presence. | Confirm provider support before adopting an auth migration; no public credential breach has been established. |
| Server addresses | Exact supported schemes, explicit account/service endpoints, HTTPS remote defaults and an intentional LAN HTTP trust path. Preview restored destination changes before authentication is transmitted. | Preserve custom ports, subpaths and legitimate sibling proxy routes; do not blanket-rewrite AutoMix paths or block media CDNs/LAN hosts. |
| Updates / diagnostics | Version dismissal is device-local by default; release channel/build identity is explicit. Diagnostics are bounded, redacted before every sink and exported intentionally. | Preserve Subsonic protocol compatibility and verify installer schema before claiming digest or entitlement enforcement. |

## End-to-end contracts that drive the implementation

### A. Play, pause, seek, recover

Establish stable account identity, an activation epoch (A → B → A is a new activation), endpoint/config revision and operation-specific identity before their consumers. Do not use one global generation to invalidate unrelated valid work or revoke an independently owned transfer. Each async playback attempt captures the owner account epoch, queue-entry ID, prepared-item identity and recovery generation. After every suspension, and immediately before state changes, confirm the attempt is still current. Pause changes desired playback without allowing an old captured autoplay value to override it. Skip/Clear/account replacement invalidate the attempt. A stale terminal error cannot stop or advance its replacement.

For YouTube, resolution also carries provider/account generation and representation identity. Validate HTTP ranges before exposing bytes: requested start/end, returned Content-Range/total, actual length, meaningful media response, EOF and overflow. A renewed URL for the same representation may continue; a changed representation requires a new asset and time-based seek. Direct YouTube recovery does not depend on a Navidrome address. Bound retry/no-progress policy and show one actionable terminal outcome instead of endless buffering or silent skips.

### B. Download an album, leave, and return

Use two identities: a reusable asset key `(account, media, representation)` and a unique transfer-attempt UUID for OS task, staging and callback ownership. Persist the user's intention and both identities before creating a native task. Use the existing background URLSession. Reattach and reconcile OS tasks, durable ownership, staging files, final files and database rows before starting duplicates.

In a temporary-file callback, move to an attempt-owned staging location while the OS URL is valid. Record the receipt durably with the appropriate tested file-protection policy. UIKit background completion means the delivered events have been safely drained; it must not wait indefinitely for an unlocked/account database or full library scan. Validation and account-database commit may reconcile later. If staging is impossible, retain a truthful recoverable failure/retry state and never claim completion or overwrite an older valid copy. Do not weaken data protection merely to make a test pass.

Validate native downloads too: status and nonzero length alone do not establish playable media. Check response type, expected length where reliable, basic container/codec/playability using the supported platform APIs, and the captured quality identity. A legitimate unknown-length transcode remains allowed. A filesystem rename and SQLite commit are not one transaction. Journal promotion phases, retain the old playable generation, promote an immutable validated file, commit the durable asset reference, then retire the previous file only when no consumer leases it. Reconciliation repeats safely after each crash boundary. Account for the extra retained disk space. Commit only a validated file; publish completion afterward. Generic MIME alone is not grounds for rejection, and expensive full decoding does not run in the delegate callback. Cancel/requeue invalidates only its own attempt.

Use bounded OS task admission, not unbounded pre-submission or a purely foreground loop. Measure the existing three-slot wake chain against bounded pre-submission. Display Waiting for Wi-Fi/OS/storage separately from active transfer, and use indeterminate progress when length is unknown. System termination, locked protected data and user force-quit are different device tests. After explicit force-quit, do not promise automatic client transfer continuation before manual reopening.

### C. Save a YouTube batch without keeping the app open

Before the first HTTP send, journal the full requested batch, stable client batch/item IDs, idempotency keys and Add to Library/Keep Offline intention. The server atomically admits a bounded authorized job and commits its durable queue entry before returning acceptance. A timeout or lost response is uncertain, not proof the submission failed: query or retry using the same identity. The server stores an owner-scoped idempotency key and request digest; a reused key with different content fails explicitly. Bound admitted items and bytes as well as workers, fairly per owner. A 500-item submission is either explicitly accepted in full, explicitly partially accepted with a complete item disposition, or rejected; never silently truncate. A full queue returns a useful retryable response rather than an unbounded promise.

The server owns admitted acquire/tag/index work across client suspension and server restart. The client reconciles authoritative status and matches arrivals by stable identity, then creates owner-scoped device transfers. An accepted remote item is not yet available offline. Cancellation must reconcile an in-flight acceptance; a late response cannot resurrect a cancelled intention. Check owner authorization on status/cancel/retry and define credential-revocation behavior. On restart, reconcile acquired files/tagging/index side effects before rerunning them; idempotency keys alone do not prove exactly-once external effects. Separate remote failure, indexing delay, account-auth problem and device-storage failure, and retry only the failed stage. A new client facing an old server retains the existing serial path with truthful foreground/reopen requirements; capability negotiation never promises durable whole-batch acceptance where unsupported.

### D. Switch Music/Movies and replace a source safely

A small shared ownership policy coordinates desired playback, audibility, world visibility, current music/movie/recognition owner, interruption state and idle/remotes leases. Keep backend implementations distinct where their features differ. Every page and movie open has an identity; a late close/event must match its owner, and frontend disposal must check identity after every awaited listener/open step.

Numeric/origin hardening and the classic child-menu dismissal fix can ship before the complete ownership integration. Protocol evolution needs an explicit compatibility matrix: current/previous frontend with old/new native host, absent optional session fields, separate protocolVersion, and legacy close behavior. Pin or negotiate a compatible frontend during rollout; never map a missing legacy session ID to whatever is current. Use serialized legacy operation and explicitly documented limitations, or a controlled compatible deployment. Never let a legacy unscoped close close a new session. Preserve blank app-version update suppression, legitimate external providers and intentional idempotent no-player close. Provider permission does not authorize forwarding account credentials across redirects; scope authentication to its original endpoint and explicitly allowed redirect policy.

#### Native/frontend compatibility matrix

| Native host | Frontend | Required behavior before release |
|---|---|---|
| Legacy | Legacy | Preserve the known baseline contract; record its open/close limitations without claiming they are fixed. |
| Legacy | Updated | Frontend disposal/generation checks work locally; new fields/methods are capability-gated and legacy supported options/events remain valid. |
| Updated | Legacy | Numeric/origin safety still applies. Do not interpret a missing session ID as the current session. A per-document serialized legacy path must prove stale-close safety; if it cannot, select a verified compatible frontend before enabling session-aware replacement. Test a controlled compatible fallback/build rather than silently breaking Movies. |
| Updated | Updated | Negotiate protocol/features separately from app version; enforce exact page/open identities, terminal ordering and current/previous supported revisions. |

For every row test full reload, SPA/hash transition, auth return, capability timeout, disposal at each await, repeated source replacement and an old close/event released after replacement. Exact deployed build identifiers are release evidence, not an assumption from the adjacent checkout.

### E. Recover without losing data or lying about success

Capture an account-owned backup snapshot before suspension, including settings/download/chat inputs, then guard every later side effect. Backups distinguish absent, corrupt and future-format data, preserve previous usable versions and commit/verify replacement before cleanup. Without server compare-and-swap, retain immutable backup versions and reconcile conservatively; timestamps/readback cannot prevent concurrent overwrites. Restore defaults, files and Keychain through a recoverable staged journal with compensation, preserving recovery information even if rollback itself fails. Keychain writes preserve the prior item on failure. Hermes failed events remain failed; EOF without confirmed completion is disconnected/uncertain until durable status resolves it. Recognition uses event IDs and acknowledgment after successful lookup, so a single mailbox slot cannot lose results. Widgets and CarPlay reject old account updates before publication, playback or navigation.

## Release sequence and dependency cuts

A suffix identifies a slice of a work package, not a new feature or a requirement to finish the whole package first. Always include the common evidence/CI gate from WP-01. Signing checks in WP-18/19 are early feasibility gates for the extension features being changed.

| Cut | Included work and dependency | Exit evidence |
|---|---|---|
| R0 — reproducible foundation | WP-01 targeted test target/fixtures/redaction; WP-13a thin account epoch and atomic account update; baseline measurements; WP-18/19 signing/provenance feasibility. | Known-defect fixtures fail on baseline; existing control cases pass; required macOS build/test invocation exists. No product schema migration yet. |
| R1 — narrow correctness and preservation | WP-02 downloaded query/playlist load; WP-03 stale recovery after WP-13a; WP-04 range checks; WP-11a numeric/origin and classic close; WP-16a Keychain/backup preservation/Discord image boundary; WP-17a parser bounds; WP-21a truthful terminal outcomes; WP-15a bounded HTTP and analysis validation. | Each regression fails before and passes after its own patch. Preserve Intermission, existing defaults and APIs. Split patches by owner rather than waiting for all R1 work to merge together. |
| R2 — account-owned files and ownership | WP-06 transfer registry/migration/native validation; WP-10 audio/idle/remotes ownership; remaining WP-13 account/query lifecycle; WP-11b native/frontend session compatibility. | Two-account/fault-injection/device owner matrices, reversible migration rehearsal, current/previous frontend combinations; no destructive cleanup. |
| R3 — leave-and-return completion | WP-07 protected-data/background callback lifecycle after WP-06; WP-15b durable bounded job admission; WP-08 journaled batch contract and offline continuation; WP-18 stale widget/CarPlay/activity/result delivery. | 20/500-item batches across background/system termination/manual force-quit recovery; server restart/lost acceptance; account switch while work is suspended; signed extension routing. Remote batching can ship before the device-offline chaining slice. |
| R4 — understandable daily use | WP-09 downloads center/collection relationships; WP-12 visible world switch/final progress/recovery; WP-16 restore/connection/update UX; WP-17 caches/config/lyrics; WP-20 adaptive accessibility. | Core journeys with large text, assistive controls, offline/partial states and useful recovery. Accessibility and truthful outcomes are also acceptance gates for earlier cuts. |
| R5 — measured scale and delivery | WP-14 library/search/queue/AutoMix hotspots; remaining WP-15 analysis/planner/operations; WP-19 artifact/release hardening; remaining measured rendering/preload candidates. | Same-device/server before/after data, preserved search/shuffle/ranking/loudness semantics, bounded resources and verified release artifacts. Critical redaction/admission/integrity work is pulled earlier when its dependency needs it. |

Do not delay a one-line query fix for a new downloads-center UI, force all early account changes through a whole offline-outbox rewrite, or require every backend to share one large implementation. Dependencies are contract-specific. If an implementation spike disproves a hypothesis, record the result and remove that corrective task while retaining the regression guard.

## Work-package specifications

Each package below gives the exact scope, behavior and acceptance contract. The implementation slices and rollback notes make it possible to turn the plan into small reviewable PRs. Every finding is attached to these IDs in the ledger; evidence and source functions remain linked in the individual lead reviews.
### WP-01 — Executable regression foundation and redacted operation events

**Priority / owner:** P1 foundation. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** No prerequisite.

**Scope:** `project.yml`, `.github/workflows/ios.yml`, and test-only fixtures/adapters around HTTP, clock, file store, playback recovery, and bridge decoding. Research experiments are seed reproductions, not final test integration.

**Build:** Add a real test target and pure Foundation/Linux seams only where platform-neutral. Port the wrong-range, short-200, old-retry resurrection, closed-web-player-open, and oversized-LRC parser probes into meaningful regression tests against source modules. Log operation/session/account hashes, generation, phase, timing, bytes, and categorized error; never log auth URLs, secrets, or raw private media metadata. Add an optional diagnostics export with bounded, redacted history.

**Acceptance:** Controls pass, and each known-defect fixture fails before its fix and passes afterward. Tests are actually invoked in CI. Preserve existing macOS build and screenshot gates. Assert behavior rather than implementation spelling. Establish trace hooks before concurrency tuning.

**Implementation slices:**

1. Add the smallest real test target and injectable seams needed by the five current reproductions; keep controls tied to production modules, not copied algorithms.
2. Run those tests in macOS CI and establish redaction before every new event sink.
3. Collect launch/search/transfer/playback baselines separately; richer diagnostics/export is a later WP-19 slice.

**Migration / rollout / rollback:** Tests and event scaffolding do not migrate user storage. Revert a faulty diagnostic hook without disabling the reproduced regression gates.

### WP-02 — Immediate user-visible library action fixes

**Priority / owner:** P1 correctness. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-01; WP-13a account fence for async actions.

**Scope:** `LibraryQueries.downloadedSongs`, PlaylistsView context actions, LiveQuery load/error surface, and intent/CarPlay consumers.

**Build:** Use persisted completed state consistently. One-shot playlist Play/Shuffle must load songs rather than sample an unobserved LiveQuery value. Validate account/revision after loading and before playback. Show real empty, no-offline, and error outcomes. Smart-playlist global errors already exist; add persistent inline recovery and distinguish server creation from local refresh failure to prevent duplicates.

**Acceptance:** Completed downloads appear through app, Siri, and CarPlay paths. A populated, never-observed playlist plays; previously observed cached queries still work; account changes during an action cannot play old content. Keep failed/queued rows out. Do not change the native smart-playlist URL solely on the rejected slash-encoding claim.

**Implementation slices:**

1. Use one persisted DownloadState contract in LibraryQueries.downloadedSongs and validate app/Siri/CarPlay results.
2. Replace unobserved LiveQuery.value sampling with a one-shot load and account-epoch check before play/shuffle.
3. Retain existing global smart-playlist error handling; add persistent retry and distinguish server-created/local-refresh-failed to avoid duplicate creation.

**Migration / rollout / rollback:** No storage migration is required for the query spelling fix. Keep complete playlist and full-catalog playback semantics.

### WP-03 — Playback recovery identity and current intent

**Priority / owner:** P1 correctness. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-01 and WP-13a; integrate owner policy as WP-10 lands.

**Scope:** `PlayerEngine+Playback` retryCurrentStreamAfterHandoff, handleFailure/finishFailedItem, activate/clearPlayback/stopPlayer; PlayerEngine transport, source services, and async station/retempo/AutoMix paths.

**Build:** Capture account revision, queue-entry UUID, prepared-item identity, and recovery-generation token. Check after every `await` and again before mutation; invalidate on Skip, Clear, replacement, owner change, or account change. Pause updates desired intent independently; retries use the latest intention. Guard old terminal failure at the mutation point. Coalesce one recovery per current item and enforce bounded retry history.

**Acceptance:** Deterministic delayed-resolver tests prove old A cannot replace B or resume after Pause/Clear, including duplicate song IDs and distinct queue entries for the same song. A delayed old failure cannot stop B. Resume the same valid item at its captured time, without unexpected AutoMix state or duplicate scrobbling.

**Implementation slices:**

1. Fence retryCurrentStreamAfterHandoff and old terminal failures by account activation, current queue entry, prepared source and attempt generation.
2. Invalidate on replacement/Skip/Clear; read latest desired playback after awaited work instead of replaying captured autoplay.
3. Add bounded source-specific recovery coalescing without changing queue ordering, repeat, scrobbling or AutoMix handoff identity.

**Migration / rollout / rollback:** No schema rewrite. A fallback can disable only the new retry policy, never restore stale completion behavior.

### WP-04 — Correct YouTube range/representation transport

**Priority / owner:** P1 byte integrity. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-01; coordinate representation changes with WP-05.

**Scope:** `YouTubeResourceLoader` serve/probeLength, `YTStream`, `YouTubeAudioDownloader`, and source-specific error adapter.

**Build:** A bounded range reader validates 206 Content-Range start/end/total and actual body length; validates full 200 fallback rather than treating a sliced incomplete body as success; and checks positive length, EOF, offset/overflow, and 416. Preserve media type/client User-Agent and representation identity across URL refresh. If representation changes, rebuild the asset and seek by time, not the old byte offset. Reject text/error payloads before file commit. Stream bodies to bounded storage where necessary.

**Acceptance:** Cover correct 206/control, wrong start/total, truncated 200/206, ignored Range, encoded response, unknown length, corrupt probe, 416, very large offsets, and server error pages. Accept no corrupted bytes, report no false loading completion, and avoid repeated full-file downloads for small ranges.

**Implementation slices:**

1. Implement strict interval/total/actual-body checks in serve/probeLength and shared downloader validation.
2. Use stable representation identifiers/validators where supplied; equal length alone is insufficient. When remint identity cannot be established, rebuild and seek by time.
3. Define bounded sequential handling for ignored Range/unknown length or report a truthful recoverable unsupported outcome. Preserve actual server 206/416 behavior.

**Migration / rollout / rollback:** No corrupted response becomes a committed asset. Do not roll back to accepting mismatched ranges; retain the previous valid offline copy.

### WP-05 — Source-specific YouTube resolution and recovery

**Priority / owner:** P1 source ownership; P2 retry tuning. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-03/04 and thin account/endpoint revision from WP-13a.

**Scope:** `YouTubeMusic` stream/resolving/invalidate/resolveStream/pickStream; `YouTubeConfigStore.setServer`; PlayerEngine failure/reset/stall routes.

**Build:** Invalidate conditionally only for the failed stream generation. Define source-specific strategy for YouTube direct vs. authenticated service fallback vs. Navidrome LAN/WAN. Version fallback provider ownership; invalidate a `.distantFuture` cached fallback when endpoint/account changes. Remint on relevant URL expiry/revocation without storms; bound transient backoff and source fallback chain; preserve latest position and user/owner intent. Unknown provider schemas produce useful unavailable errors, not silently empty results.

**Acceptance:** Cover signed-link expiry midstream, delayed old 403 after fresh resolve, timeout/429/5xx, long pause, far seek, network change with no Navidrome base, direct source across account switch, and authenticated fallback across logout. Get one recovered current entry or one terminal report; no endless buffering/skip loop.

**Implementation slices:**

1. Scope stream caches/coalesced resolution to provider/account/endpoint and conditionally invalidate the failed generation.
2. Separate public YouTube from authenticated service and Navidrome recovery; preserve client headers, container and time position.
3. Measure bounded expiry/429/5xx/no-progress retry policy and make terminal unavailable outcomes visible.

**Migration / rollout / rollback:** Invalidate old fallback URLs on owner/config changes; preserve valid public-source behavior. No unbounded retry or permanent provider freeze.

### WP-06 — Account-owned durable transfer registry and safe migration

**Priority / owner:** P1 storage ownership and preservation. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-01 and WP-13a; precedes WP-07 and device-offline portion of WP-08.

**Scope:** `DownloadManager`/`DownloadSessionDelegate`, `StreamCache`, `LibraryDatabase` download/cache schema, `AppModel` teardown/activation, `ServiceWiring`, `StorageManager`, and safe file-key utilities.

**Build:** Use immutable transfer identity: accountID + mediaID + format/quality + attemptUUID. Keep a registry independent of the currently selected account, plus owner-scoped filesystem paths and task descriptions. Separate reusable media/representation identity from unique transfer attempt identity. Stage OS callback files synchronously under attempt ownership, then validate/promote and durably record the asset reference using a crash-recoverable journal; filesystem and SQLite updates are not one atomic transaction. Cancel/delete invalidates only the exact attempt. Reconcile orphan, staging, final, DB, and OS-task state at startup. Defer unknown-task cancellation when DB/protected data is unavailable. Detach closed writers; define a continue-across-switch policy without retargeting callbacks.

**Migration/rollback:** Preserve all existing offline copies. Infer ownership only from verified per-account rows; quarantine ambiguous same-ID collisions with recoverable UI rather than assigning them to the active account or deleting them. Version the schema/path manifest; retain the prior map until validated. Do not let an old app version overwrite new namespaces after rollback.

**Acceptance:** Cover A/B overlapping IDs and different bytes, switch during callbacks, cancel/requeue, low disk, process death at each file/DB phase, account removal, first unlock, and DB migration/read error. No cross-account hit/write/delete, and no valid OS task canceled solely because owner data is temporarily inaccessible.

**Implementation slices:**

1. Introduce scoped reusable asset identity separately from unique transfer attempts; keep public call sites through owner-aware adapters.
2. Journal staging → validation → immutable promotion → DB reference → safe retirement. Validate normal original/transcoded downloads as well as YouTube helper bytes.
3. Migrate verified per-account legacy rows without deleting bytes; preserve and expose ambiguous mappings, postpone destructive sweeps, and rehearse crash/low-space recovery.

**Migration / rollout / rollback:** Version the manifest/schema. Block unsupported old-binary writes; use forward repair or a tested downgrade/export route. A feature flag cannot undo paths/schema, and quarantine must not make the entire verified offline library unusable.

### WP-07 — Reliable native downloads outside the app

**Priority / owner:** P1 lifecycle; P2 scheduling policy. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-06 and tested protected-data/signing assumptions.

**Scope:** `DownloadManager` queue/persistence/delegates, AppDelegate background-handler registry, `AutoDownloader`, background sync, and lifecycle wiring.

**Build:** Preserve the existing background URLSession. Register/reconnect early, reconcile before queue pumping, and call each UIKit completion exactly once after safe event processing. Measure bounded pre-submission against the current three-slot wake chain. Persist retry class/attempt/next date/resume metadata where useful. Keep Pause, Cancel, and Delete distinct; make cellular/expensive/low-data/power constraints explicit. Reserve free space and make disk errors recoverable. Snapshot a stable original/transcoded format per task.

**Acceptance:** Cover 20/500-track batches, immediate background/lock, system kill/relaunch, network loss, policy-blocked queue, user force-quit, and manual relaunch. Report OS wait separately from transfer progress. OS-supported background resumption is not a manual resume-data feature; no guarantee applies after explicit force-quit. Playback gets priority and remains unstalled under download/transcode load.

**Implementation slices:**

1. Preserve the background session identifier and reattach before queue pumping; unknown ownership is not orphanhood.
2. Stage callback files and persist bounded receipts before delegate return; drain UIKit events exactly once without awaiting a future account unlock or full sync.
3. Persist classified retries and pause/cancel/delete semantics; compare bounded pre-submission with the three-slot pump under playback load.

**Migration / rollout / rollback:** Keep valid admitted tasks and old usable files across unavailable DB/protected data. Test system termination, lock-after-unlock, reboot-before-unlock, force-quit and manual reopen separately.

### WP-08 — Durable YouTube import batch and offline dependency pipeline

**Priority / owner:** P1 durable workflow enhancement. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-15b admission contract; WP-06/07 for device-offline chaining, not all of WP-05/09.

**Scope:** `NavidromeImportCenter`, `PendingImportsFile`, `YouTubeImporter`, `ImportedSongMatcher`/`ArrivalWatcher`, server `youtube.py`/`service.py`/storage, and collection download-intent model.

**Build:** The server persists admitted batch/items, authorization, and idempotency keys with a bounded queue/workers and restart recovery. Before the first HTTP send, the client persists the full requested membership, owner, stable IDs/idempotency keys and chosen Add to Library/Keep Offline intention. The server drives acquire/tag/index state independently of foreground polling. The client reconciles arrivals by stable identity/path, then admitted device-download intent targets confirmed library IDs through the OS session. Show partial outcomes and uncertain state; retry must not resubmit completed media. Aggregate import scans; avoid per-item forced full-sync polling.

**Product:** Current normal paths deliberately exclude direct YouTube offline caching; helper presence is not support. Prefer the existing import → library → durable device-download architecture. If direct saving is added later, expiring-URL/background-auth renewal and provider representation rules need a separately validated design.

**Acceptance:** Cover closing the app after the first of 20/500 items, server restart, duplicate batch submission, client relaunch on another account, partial failure, existing recording/version collision, long index delay, and disk full. Remote finished does not mean device offline available. The entire accepted server batch progresses without the native app awake.

**Implementation slices:**

1. Journal full selection, owner, stable IDs and intention before any admission HTTP request; recover lost replies with the same key.
2. Version the durable server contract with owner checks, request digest conflict, full/partial/rejected membership and restart-side-effect reconciliation.
3. Reconcile library arrivals before scheduling native transfers; keep remote and local stages separately retryable and cancellation-safe, with old-server serial fallback.

**Migration / rollout / rollback:** Server schema/API evolution is additive and capability-gated. Never discard accepted old jobs or promise exactly-once external side effects without reconciliation. Preserve recording/version matching.

### WP-09 — Downloads center and collection ownership UX

**Priority / owner:** P2 workflow and retention. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-06/07; WP-08 for imported items.

**Scope:** Downloads/Storage/Transfers UI, song/album/playlist/favorites actions, download-intention relations, accessibility, and localization.

**Build:** Durable collection intents reference shared validated local media; removing one intent must not delete a song saved through another; preserve retained copies even after the final unpin until explicit cleanup. Show queued reason, server/device stage, bytes/indeterminate progress, throughput only when reliable, partial success, Pause/Resume/Cancel/Retry/Manage Quality, and storage estimate/reserve. Keep recent outcomes until dismissed/retention. Explain cache vs. explicitly offline without exposing implementation jargon in normal user flows. The empty-offline screen offers reachable recovery. Include offline metadata/static art/lyrics policy.

**Acceptance:** Cover the same track saved through two collections, playlist/favorites changes, active quality change, unknown length, server outage, and restart. Check VoiceOver, Dynamic Type, light/dark, one-handed action, and correct live totals while the screen remains open.

**Implementation slices:**

1. Model user collection intentions separately from validated shared assets; preserve current media-retention behavior when membership disappears.
2. Offer exact item/stage status, partial outcomes, queued reason, retry and separate Pause/Cancel/Remove Local Copy.
3. Add optional follow-updated-collection semantics after snapshot downloads are reliable; include best-effort offline metadata/art/lyrics without blocking valid audio.

**Migration / rollout / rollback:** Removing the final relation is not automatic permission to delete retained media. Cleanup is explicit, explains other owners, and never touches another account.

### WP-10 — One intended audio owner across music, movies, and recognition

**Priority / owner:** P1 audio ownership. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-13a and WP-03 current-intent contract; keep early local fixes independent.

**Scope:** `DuetMedia`, `AudioSessionController`, PlayerEngine interruption/reset/remotes, recognition capture/cleanup, `VlcEngine`/classic, and NowPlaying.

**Build:** The state machine separates desired playback, actual audibility, visible world, paused/resume owner, and system interruption. Separate owner leases govern AVAudioSession and idle timer; a paused movie may keep remote focus without keeping the screen awake; activation failures become recoverable UI state. Resume only the latest valid intent after call/route/reset/recognition; headphone removal preserves privacy. Remote commands/NowPlaying publish from the current owner using safe concurrency. Paused movie ownership is explicit; do not resume music merely because the user paused video.

**Acceptance:** Cover Music → Movie → Recognition → Call → Unplug → Resume permutations, user Pause during interruption, world switch during seek/recovery, movie ending with Intermission off, and classic/VLC/HTML modes. No duplicate audio, stolen external audio, stale lock screen, or unwanted resume.

**Implementation slices:**

1. Extend current DuetMedia policy into a small owner/intent/lease coordinator across music, classic/engine/HTML movie and recognition.
2. Preserve Intermission and intentional background audio; separate paused remote focus from screen-awake need and visible world.
3. Route activation, interruption/reset/route recovery, remotes and Now Playing through the current owner with no unconditional reactivation.

**Migration / rollout / rollback:** No storage migration. Preserve existing settings and current defaults; keep backend-specific features. Integrate one backend at a time against the same state-machine contract.

### WP-11 — Duet native/web session protocol and safe lifecycle

**Priority / owner:** P1 trust/session correctness; P2 contract refinements. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-01 for immediate fixes; WP-10 for negotiated ownership integration.

**Scope:** Knight `StreamoraBridge`/Script/Stage/VlcEngine/classic; associated Streamora `vlc.js`/`native.js`/`player.js`/plugin; versioned fixtures in both repos.

**Build:** Use a typed required/default option schema with finite bounds and media URL policy; exact trusted page origin/navigation; and per-page/open session IDs in commands/events. Check JS-closed/generation after every `await`. A stale close cannot close a new engine; stale events cannot alter the new player. Serialize classic dismiss/present and dismiss the modal owner even with a child track menu. Allow at most one active movie backend; preserve web → VLC recovery. Separate protocolVersion from app version so Duet remains the update owner. Temporary capability timeout can retry. Make close idempotent and replies exactly once. Trusted-page dialogs show sender origin, cap prompt length and respect the visible scene. Bound poster bodies, redirects and per-request buffering/work; keep legitimate long movies and external CDN/LAN HTTP providers playable rather than applying an arbitrary full-movie size cutoff. Retain legitimate external CDN/LAN sources under explicit policy; do not impose a frontend-host-only media restriction.

**Acceptance:** Cover disposal during each listener/open await; rapid file/episode replacement; child menu open at movie end; hidden-stage autoplay/dialog; source/mode overlap; invalid numeric `1e300`; spoofed origin/data/blob, oversized prompts/posters and redirect loops; obsolete page callbacks; and current/previous supported frontend builds. Record exact native/web deployment revision before release. Verify the actual server fallback route and deployed proxy preserve valid 206/416, Content-Range and byte identity; the server already implements this contract.

**Implementation slices:**

1. Ship numeric/origin checks, classic modal teardown and frontend after-await disposal guards as small independent changes.
2. Add page/open IDs, capability negotiation and explicit old/new native × old/new frontend compatibility tests, including absent optional fields and delayed legacy close.
3. Stage protocol rollout with actual deployment identifiers; retain separate app-version suppression, provider URL/auth redirect policy and bounded dialogs/posters/events.

**Migration / rollout / rollback:** Support documented legacy serialized behavior or pin a compatible frontend; never assign an unscoped old close to the current new session. Test rollback combinations before deployment.

### WP-12 — Duet discoverability, focus accounting, and progress

**Priority / owner:** P2 usability and persistence; measured tuning later. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-10/11 for owner/session-dependent behavior; visible UI can be a separate compatible slice.

**Scope:** `DuetCoordinator`/HUD/settings/gestures, HTML media watcher, mode-specific progress stores, native overlay/transparency/subtitles.

**Build:** Add a visible, accessible Music/Movies switch with current world and deterministic back navigation; retain configurable gestures and Reduce Motion. Track HTML media elements/mute/unmute/ended/removal; reconcile ownership on app-driven pause/world switch. Bind windows to the actual scene/role. Recover from bounded loading/offline/web-process failure; avoid unseen blocking dialogs. Persist final native position before close/background, with local fallback when JS cannot run. Preserve web/native subtitle/track/timebase contracts and adaptive compositing across orientation/safe area. Measure state-aware idle-timer/tick/preload policies rather than guessing.

**Acceptance:** Cover all three player modes, rapid world switches/background during animation, iPad multi-scene/CarPlay, muted → unmuted, overlapping videos, scene disconnect, orientation with subtitles, and progress after kill. No permanent HUD, ghost audio, black video, stale controls, or missed accessible route.

**Implementation slices:**

1. Expose a labeled Music/Movies route and current world, with gestures retained and correct scene/CarPlay role selection.
2. Reconcile per-element HTML audibility and final native progress; persist local fallback before JS suspension/close.
3. Verify loading/offline/web-process/rotation/subtitle recovery, then measure paused/hidden event cadence, idle lease and optional preload.

**Migration / rollout / rollback:** Progress storage needs version/source identity and conflict handling. Preserve existing resume points and valid subtitle/audio-track behavior during rollout.

### WP-13 — Account/address/sync and mutation consistency

**Priority / owner:** P1 account/query foundation; P2 sync/mutations. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-13a first after WP-01; later slices consume it without a global app rewrite.

**Scope:** `AppModel`/`AccountStore`/`AddressResolver`/AddressesView, `SyncEngine`/`LibraryRepository`/LiveQuery, favorites/ratings/playlists/file edits, widgets/intent routing.

**Build:** Make account updates atomic across the active copy, resolver, and service generation; protect the final usable address and allow recovery. Cancel/invalidate old observations, shared coalescers, and async mutations. Stage partial sync with a safe deletion/full-reconciliation policy rather than blindly wiping artists or retaining them permanently. Distinguish network error from missing entity. Track revisions for optimistic mutations; roll back only their own attempt, and use an offline outbox where product semantics require it. Synced file edits report file changed vs. index confirmed and refresh consistently.

**Acceptance:** Cover address add/reorder/delete immediate effect, failed rebind, account change mid-action/query/sync, truncated successful artist response, legitimate mass deletion, server failure after partial write, concurrent edits, and offline reconnect. No false empty library or rollback over a newer change.

**Implementation slices:**

1. 13a: stable account ID + activation epoch + endpoint revision; atomic AccountStore/AppModel/resolver update and final-usable-address guard.
2. 13b: explicit LiveQuery subscriber lifetime/coalescer ownership and account fences, including A→B→A; cancelling one subscriber cannot stop another.
3. 13c/d: stage sync completeness/deletions and revisioned optimistic mutations; verify actual server semantics before adding an offline outbox or mass-deletion rule.

**Migration / rollout / rollback:** Preserve the last valid mirror on partial failure while allowing genuine mass deletions through explicit reconciliation. Retain current public APIs via scoped adapters where feasible.

### WP-14 — Large library/search/queue performance without lost behavior

**Priority / owner:** P2 measured scale; P1 observation isolation pulled to WP-13b. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-01 baseline and WP-13b ownership; no dependency on whole app redesign.

**Scope:** `LibraryQueries`, Songs/Artists/Details/DuplicateSongFinder/SongActionsMenu, entities/CarPlay/intent queries, queue persistence/undo/AutoMix preview.

**Build:** Measure query plans and main-actor work. Paginate/window UI while preserving full Play/Shuffle through lazy context/IDs. Prepare equivalent normalized duplicate keys off actor without narrowing match semantics. Fallback search filters before limit/dedup, correctly escapes LIKE, and preserves candidate completeness; add a trigram index only if benchmarks justify migration cost. Use explicit subscriber ownership/shared-subscription lifetime and account activation epoch; a subscriber cancellation cannot stop another subscriber. Move correctness work to WP-13b before performance tuning. Build menu lists on demand where measurement supports it. For song-details similar-song IDs, measure and narrow the observed query/prepared lookup with account-aware invalidation; do not recompute a full mapping for unrelated song changes without evidence it is needed. Precompute AutoMix waveform/gain samples; make preview error/stale state explicit. Decide/document queue undo/order semantics; do not claim fresh UUID alone is a bug.

**Acceptance:** Cover 0/1k/10k/50k libraries, repeated search/sort/sync, matches beyond the first 200, titles with wildcards/Unicode, duplicates with feat/accent/version differences, full-catalog shuffle, and queue edit/undo duplicates. Set numeric latency/RSS budgets from the oldest-device baseline; no arbitrary song trimming or unsupported “95% gain” claim.

**Implementation slices:**

1. Measure actual SQL plans, leading-wildcard search, limit-before-dedup, and detail/menu invalidation with large fixtures.
2. Prepare equivalent duplicate normalization and AutoMix render samples off repeated UI work; paginate/window presentation while preserving full playback context.
3. Keep original shuffle-off behavior unless explicitly approved otherwise; validate duplicates, undo and search completeness rather than imposing queue/result caps.

**Migration / rollout / rollback:** Any FTS/materialized-key migration needs compatibility fixtures, rebuild/rollback cost and complete candidate semantics. Reject unmeasured speed or memory claims.

### WP-15 — Bounded server jobs, HTTP, and AutoMix analysis

**Priority / owner:** P1 HTTP/schema/admission; P2 analysis/performance/operations. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-01 fixtures; 15a independent, 15b required by WP-08.

**Scope:** `service.py`/`youtube.py`/`analyze.py`/`planner.py`/`showcase.py`/`playlists.py`/`songs.py`/`recognize.py` and systemd/watchdog deployment.

**Build:** Validate nonnegative body lengths and enforce hard actual-read limits/socket deadlines; bound global/per-user job admission, subprocesses, and disk; persist jobs and idempotency. Preserve existing admin/playlist-owner/path checks. Strictly validate finite/versioned analysis before storage. Batch/index-candidate query/planning with correct ranking; stale-while-revalidate showcase with bounded work. Chunk/cancel long-form analysis under resource budgets while preserving global time/loudness EBU R128 semantics; no arbitrary feature cuts or RMS substitution. Protect active cache leases/partial cleanup. Provide structured, redacted errors, relevant retry headers, and status. Use constant-time service-secret comparison as low-cost hardening without claiming a reproduced timing exploit. Preserve and test the existing yt.audio_path → _send_file 206/416 route through the actual configured proxy. Make auxiliary endpoint/routing configurable. Watchdog uses semantic component probes and cooldown and respects deployment topology; do not blindly restart networking.

**Acceptance:** Cover isolated slow/partial/negative/oversize HTTP, malformed batch analysis, concurrent imports, auth revocation, trim while active, long media and worker cancel, service restart, index change, endpoint LAN/custom proxy/subpath. Do not perform live attack tests or production mutation during research. Verify actual deployment host resources before setting concurrency defaults.

**Implementation slices:**

1. 15a: actual-read/socket/body/schema bounds, preserved auth/path guards and explicit endpoint routing; no production attack testing.
2. 15b: bounded durable owner-scoped queue and admission/status/cancel/retry, subprocess/disk limits and restart reconciliation.
3. 15c: profile planner/index/showcase and long-media analysis, preserve ranking/EBU R128/global offsets; configure conservative semantic health probes for actual deployment topology.

**Migration / rollout / rollback:** Additive job/schema changes preserve admitted jobs. Retain existing stream range route; cache trimming honors active leases. Resource defaults require actual server measurement.

### WP-16 — Backup, credential writes, Discord, and updater recovery

**Priority / owner:** P1 loss/credential boundaries; P2 recovery UX. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-13a owner snapshot; early safety independent of all backup redesign.

**Scope:** `AccountBackupService`, `BackupSnapshot`/codec, `Keychain`, backup and Discord settings, `DiscordGatewayClient`/presence/art resolver, `UpdateChecker`, update UI.

**Build:** Capture backup content under its original account before suspension, then check account/session generation after each await and before local or remote side effects. Distinguish absent, corrupt, and future-format backups; stage and validate restores, retain the last usable version, and delete duplicates only after verified replacement. Define conflict history, field deletion/tombstones, size limits, chat-path validation, secret inclusion/encryption, and truthful UI copy. Preserve existing Keychain values if an update fails. Distinguish not-found from unavailable/error and validate the supported SideStore/file-protection fallback; a transient credential read cannot become a deletion in remote backup. Restore addresses only after exact scheme/normalization/trust validation and active-account generation checks; preserve legitimate LAN HTTP, and show changed endpoint destinations before sending authentication. Stage credential edits and test before reconnecting; terminal auth failure and all presence events must respect backoff. Never send credential-bearing Subsonic artwork URLs to Discord. Scope caches to account/provider/application identity, handle negative results, and reject stale socket callbacks. Detect missing heartbeat acknowledgements. Use bounded updater failure backoff and an explicit installed/release channel version policy. Define whether dismissed versions are device-local or account-owned and put only the accepted scope in backup. Verify the supported Discord authentication/integration policy and preserve the feature through a supported migration rather than assuming the current token method remains supported forever.

**Acceptance:** Delayed A backup across B activation, corrupt or future-format comments, failed replacement and Keychain writes, mixed-version settings, simultaneous devices, oversized decompression, unsafe conversation filenames, pseudo-HTTP address schemes, endpoint change preview/apply, Keychain unavailable versus not-found, fallback file protection, per-device versus account update dismissal, absent-vs-deleted secrets, stale socket errors, fatal auth close, token changes while connected, typing before Save, repeated artwork misses, offline update check followed by recovery. No old operation changes a new account, no usable backup disappears before replacement, and no third-party request contains a synthetic Subsonic credential query.

**Implementation slices:**

1. 16a: owner-captured backup inputs, corrupt/future preservation, verify-before-cleanup and safe Keychain update; remove authenticated Discord artwork requests immediately with a credential-free fallback.
2. 16b: staged restore journal across files/defaults/Keychain, immutable backup versions when no CAS exists, bounded schema/decompression/path validation and recovery from rollback failure.
3. 16c/d: scoped socket identity/ACK/backoff/staged token edits, supported-auth migration, updater attempt/success times and device-local dismissal policy; later secret-encryption/conflict UI follows an explicit recovery design.

**Migration / rollout / rollback:** Never overwrite unknown newer backup formats or delete old versions before a replacement is safe. Missing/unavailable secrets are not deletion tombstones. Retain recoverable journals and legacy backups on partial restore or downgrade.

### WP-17 — Artwork, lyrics, and dynamic provider configuration

**Priority / owner:** P1 parser bounds; P2 identity/recovery/resource limits; P3 cache tuning. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-01 for bounds; WP-13a for account scopes.

**Scope:** `Core/Artwork`, `YouTubeLyrics`, `YouTubeConfigStore`, player lyrics views/timeline/offset store, cache storage and offline metadata policy. Use the complete final-depth audit and final-depth-lead-review.md dispositions.

**Build:** Use bounded file-backed fetches, image downsampling, validated URL/redirect/provider policy, cancellation, and identity checks after awaits. Keep active playback/artwork leases safe from eviction and reconcile cache records with files. Treat missing, transient failure, and permanently unavailable artwork separately. Stop unnecessary rendering while hidden or paused. Preserve selected track identity and lyric time base through seek, offsets, source replacement, and account change. Namespace artwork, palettes and lyric offsets by account/provider, and use collision-resistant file identities. Add missing post-await generation checks to HeroArtworkView and LyricsView. Distinguish valid artwork/lyrics no-match from transient failure; retry within the same process. Validate sorted lyric timing while preserving line identity, and replace unchecked LRC Double-to-Int conversion with bounded parsing. Bound offset arithmetic/formatting too. Add palette eviction based on measured workload. Explain optional external artwork/lyrics metadata lookups and practical privacy controls in Settings/help, without a permission dialog for every lookup. Validate remote config schema/hosts/headers/size/version, reject delayed active-server tables after rebinding, retain last-known-good config, and make rollout/rollback explicit so provider recovery does not require freezing metadata forever.

**Acceptance:** Large or corrupt covers/animations, conversion cancellation, cache purge while an asset is in use, delayed old artwork/lyrics response after track replacement, same album IDs on different accounts, transient lookup failure, offset edits while seeking, lock-screen artwork, low memory, offline metadata, malformed config and rollback, oversized minute fields that currently trap, decreasing/duplicate timestamps, invalid seconds, and same-process recovery after lyric lookup failure. Device memory/energy and visual/lyric sync gates are separate from pure logic tests.

**Implementation slices:**

1. 17a: checked LRC/offset arithmetic with adversarial fixtures; no broad art rewrite required.
2. 17b: account/provider media keys, collision-resistant paths, view-generation guards, sorted timing semantics and transient-vs-no-match cache policy.
3. 17c: bounded media/conversion/config parsing, last-known-good dynamic provider profiles, static fallbacks and measured palette eviction; disclose optional metadata lookups.

**Migration / rollout / rollback:** Refetch disposable legacy art safely without deleting explicit media. Leases govern app-controlled retirement, not OS purge; recover missing cached URLs with static fallback/republication.

### WP-18 — Widgets, recognition, intents, and CarPlay

**Priority / owner:** P1 stale owner/device feasibility; P2 recognition/intent behavior; P3 bookkeeping. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-13a; WP-10 for capture audio; WP-06 for offline availability.

**Scope:** Shared snapshots/credentials/results/activity stores, widgets and controls, recognition app/broadcast handlers, App Intents, CarPlay scenes/tabs/artwork/item factories. Use the complete final-depth audit and final-depth-lead-review.md dispositions.

**Build:** Rebind or clear account-owned snapshots, credentials, and artwork on logout/switch. Use coordinated cross-process result delivery with safe group-unavailable behavior. Guard activity dismissal and artwork callbacks by owner/generation. Classify recognition endpoint errors for appropriate address fallback; bound poster work and preserve current audio-owner policy during capture. Route cold-start/locked/offline actions into the correct process with truthful outcomes. Stop old CarPlay tab observations before replacement/disconnect; late art/query results cannot mutate a replacement scene. Serialize snapshot/asset commits and cleanup with account generation and conservative freshness expiry. Reject a stale specific Favorites ID rather than choosing index zero. Make recognition result delivery an acknowledged, bounded, process-safe queue; lookup failure must not discard the event. Scope delayed ActivityKit artwork and dismissal to the exact recognition run. Re-evaluate current offline playability immediately before CarPlay playback, fence stale list rebuilds, namespace artwork, and prune completed task and dead weak-item registries. Clarify display-only Lock Screen glyphs or implement supported interactive controls. For broadcast recognition, provide truthful stop/status behavior using supported ending APIs and never leave capture running merely to avoid error wording. Bound poster bytes/dimensions/deadline and downsample; reap only after active activity consumers release them. Define user-initiated external/deep-link action policy in AppActionRouter while preserving legitimate authentication redirects. Document real signing and device entitlement support without deleting existing features to satisfy stale documentation.

**Acceptance:** App absent, locked device, first unlock, action-button/control/Siri entry, offline mixed queue, two processes delivering results, logout with widget visible, stale activity dismissal, recognition failure then alternate address success, account switch during CarPlay artwork load, repeated tab replacement, disconnected scene, and supported head-unit/simulator differences. Verify the signed installation's actual shared container and credentials path. Test user stop, extension failure, stalled/oversized poster, interrupted activity cleanup, foreign deep-link actions and allowed authentication return routes.

**Implementation slices:**

1. Fence and serialize snapshot/artwork publish/cleanup; reject stale specific Favorites IDs; stop old CarPlay tabs before ready-to-ready replacement and fence awaited actions/rebuilds.
2. Use a bounded process-safe recognition result queue with exact event acknowledgment; scope ActivityKit art/dismissal to run/activity and reconcile poster retention.
3. Verify signed containers, credentials and cold/locked AppIntent routing, safe broadcast stop/status, deep links and completed-task/weak-item pruning.

**Migration / rollout / rollback:** Do not delete widget/CarPlay features to satisfy stale documentation. Missing entitlement/group support is a truthful supported-install gate; never silently fall back to isolated credentials/results.

### WP-19 — Delivery integrity, privacy, and actionable diagnostics

**Priority / owner:** P1 redaction/auth architecture gates; P2 release integrity and diagnostics. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** Minimal slices accompany WP-01/R0; richer diagnostics later.

**Scope:** CI workflow, XcodeGen/dependency resolution, asset fetch scripts, screenshot scripts, source/release manifest, generated entitlements, `Log`, Diagnostics UI and export.

**Build:** Separate read-only build from narrowly privileged publishing, record exact tested tool/dependency versions, validate fetched/cached artifact integrity and expected slices, and make release retries safe for the same commit. Check the official installer source schema before adding digest/entitlement fields or claiming verification. Fail required screenshots explicitly and verify the expected artifact set. Move confidential client-credential exchanges off device using a supported migration. Redact before both unified logs and in-memory/file export sinks; retain bounded protected diagnostic history and offer intentional on-demand export with appropriate clipboard/file controls. Avoid leaking signed URLs or credentials while retaining useful phase/error information. Preserve standard Subsonic query authentication compatibility; require appropriate TLS/trust policy and redaction, and evaluate a versioned optional header only for the app-owned service without breaking existing servers.

**Acceptance:** Branch token scope, tampered/partial cached assets, retry after a partially published release, incomplete screenshot set, installed metadata matching artifacts, synthetic credential-bearing error objects, encoded URL queries, log retention across relaunch, export redaction and byte bounds. Repository visibility is PRIVATE; do not claim an observed public credential leak from a URL's appearance.

**Implementation slices:**

1. Redact before unified log, memory buffer and exported/persistent sinks; use synthetic credentials and bounded protected storage.
2. Separate build/publish privilege, record dependency/toolchain/artifact provenance, verify cached assets and expected screenshots, and make same-commit release retry safe.
3. Verify installer/source schema and supported Kick/Discord auth migration; later on-demand export/clipboard controls retain useful safe context without promising unsupported integrity enforcement.

**Migration / rollout / rollback:** Do not rotate secrets or publish during research. No public breach inferred from repository URL shape; checksum from the same compromised publisher is not independent authenticity.

### WP-20 — Usability and accessibility across the whole app

**Priority / owner:** P2 cohesive usability; acceptance applies to every changed surface. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** Runs across all releases; full visual pass after core state contracts.

**Scope:** Theme and design-system tokens, onboarding/account setup, Home/Search/Library/Detail/Player/Settings, all recovery and batch-operation surfaces.

**Build:** Use scalable semantic typography and adaptive layouts. Make loading, empty, offline, partial success, blocked-by-policy, and terminal error states distinct while retaining useful cached content. Expose persistent recovery for important operations rather than relying only on transient toasts. Make primary actions reachable and descriptive through VoiceOver, Switch Control, large text, light/dark, contrast, and Reduce Motion. Preserve separate row and menu actions when grouping accessibility elements. Follow current control-size guidance and inspect real hit areas; frame size alone is not proof of an accessibility violation. Test selected-letter index announcement values/actions and discovery of optional metadata-service privacy controls. Explain product outcomes in plain language, with implementation diagnostics kept in Diagnostics.

**Acceptance:** Complete the core journeys from first server setup through search, play, queue edits, save offline, leave/reopen, recover a failure, switch worlds, and remove/switch accounts. Exercise largest text sizes and assistive controls on iPhone and iPad. A user should be able to tell what happened, what is available now, and what action will recover the operation without reading developer logs.

**Implementation slices:**

1. Carry explicit loading/empty/offline/partial/uncertain/error outcomes into each changed flow and preserve useful cached content.
2. Use semantic scalable type/layout, real iOS26 glass APIs, accessible primary actions, separate row/menu interaction and selected-letter announcements.
3. Run end-to-end server setup → search/play/queue → offline/leave/reopen → recovery → Music/Movies → account removal, with iPhone/iPad and assistive controls.

**Migration / rollout / rollback:** Retain configured looks, gestures and existing functions. UI snapshots aid review but do not replace device interaction or entitlement/audio/background checks.

### WP-21 — Hermes terminal outcomes, durable run recovery and conversation UX

**Priority / owner:** P1 truthful terminal state; P2 bounded durable recovery. Owner role is assigned in the ledger; a named implementer is not assigned by this research.

**Dependencies:** WP-01 and WP-13a; richer follow/replay only after external contract verification.

**Scope:** `HermesClient` streaming event parser/status requests, `HermesService` consume/handleRunCompleted/persistence, conversation run/message state and recovery UI; chat import history. External Hermes wire schemas and dictation integration remain explicit verification gaps.

**Build:** Model running, completed, failed, cancelled, and disconnected/uncertain outcomes separately. A run.failed event is terminal failure; plain transport EOF cannot synthesize confirmed completion. Preserve partial response text and error independently. Keep existing stream-generation checks and validate account/conversation/run identity after each await. Where verified external APIs support it, follow the accepted durable run by ID with bounded reconnect/status reconciliation and event deduplication; otherwise retain an explicit uncertain state; do not create another run to recover an existing one. Keep useful visible partial content while showing Retry/Continue/Check Status only when semantics are supported. Preserve account-owned operation history and avoid clearing actionable failures on a short timer. Validate actual external event shapes and `[DONE]` meaning before changing parser compatibility. Prefix normalization without an actual affected caller remains deferred (HERM-02).

**Acceptance:** Fixture delta → run.failed → EOF, empty error → EOF, delta → EOF while remote status remains running, confirmed completed, `[DONE]`, explicit cancellation, reconnect with repeated events, late old stream after replacement, account switch, and completed imports with partial media outcomes. Assert persisted text/error/status, one terminal transition, no duplicate remote side effect, and no false completed message. Check relaunch with an accepted run and unavailable server. Dictation permissions/interruption and external API compatibility require their own real integration checks before release; the research does not claim those were tested.

**Implementation slices:**

1. 21a: persist partial text and explicit failed/cancelled/disconnected versus completed terminal outcomes; EOF never proves success.
2. 21b: verify existing status/event replay capability, then reconnect/follow accepted run IDs with deduplication and account/conversation fences.
3. 21c: expose uncertainty and distinguish Check Status/Reconnect from Start New Run; preserve import/history context and validate dictation integration separately.

**Migration / rollout / rollback:** Preserve conversations and unknown outcomes across migration. If no authoritative status API exists, show uncertainty without rerunning side effects or fabricating completion.

## Senior-review resolution

The one-time Astra review read the complete consolidated finding packet and draft, five probe result files, project guidance and four focused review excerpts. It did not independently reread production source or all raw reports. Lead source traces and corrections remain authoritative evidence. No second model round was requested.

| Review item | Lead disposition and final-plan location |
|---|---|
| MC-01 early account/lifetime contract | Accepted: R0/WP-13a and WP-13b establish activation epoch, endpoint revision and subscriber ownership before consumers; A→B→A is mandatory. |
| MC-02 reusable assets vs attempts / migration | Accepted: workflow B and WP-06 separate identities and journal promotion, retain old copies, pause destructive cleanup, and gate old-binary writes. |
| MC-03 callback completion vs unlock | Accepted: workflow B/WP-07 define durable event handoff independently of later DB commit and cover staging failure plus five distinct lifecycle states. |
| MC-04 lost admission reply | Accepted: workflow C/WP-08/15 require pre-send client journal, server key+digest, bounded item/byte admission, owner checks and restart reconciliation; legacy server fallback is explicit. |
| MC-05 mixed frontend compatibility | Accepted: workflow D/WP-11 separate immediate guards from protocol rollout, test mixed builds/absent IDs and scope authentication on redirects. |
| MC-06 native offline integrity | Accepted: workflow B/WP-04/06 validate normal downloads without callback-path full decoding, preserve generic MIME and conservative remint/sequential behavior. |
| MC-07 audio/collection defaults | Accepted: proposed defaults preserve Intermission, paused remote focus and retained downloads; screen-awake lease and intent stay distinct. |
| MC-08 narrow recovery / uncertainty | Accepted: R1/WP-16/21 separate preservation fixes from optional later design, snapshot before await, retain immutable backups without CAS and preserve unprovable Hermes outcomes. |
| MC-09 early service/security work | Accepted: R0/R1/WP-01/15/16/19 pull redaction, body/schema/routing and credential-image boundaries ahead of measured optimization; export UI is not a blocker. |

## Migration and compatibility gates

| Change | Before enabling | Failure / fallback |
|---|---|---|
| Account-owned media paths/records | Inventory all old per-account rows/files, identify verified versus ambiguous ownership, reserve disk for retained generations, rehearse crash boundaries. | Keep bytes and recovery manifest; suspend deletion on uncertainty. Forward repair or an explicitly tested downgrade/export path; never generic rollback to an old global writer. |
| Reusable media replacement | New representation validated, immutable file written, reference durably committed, old consumer leases accounted for. | Old playable copy remains authoritative until commit; interrupted promotion replays idempotently. |
| Import job protocol/store | Owner-scoped API version, durable key/digest, replay/status/cancel semantics and partial-admission membership tested under restart and overload. | Old clients keep supported routes; old servers get truthful serial client fallback; accepted jobs and side effects are reconciled, not blindly restarted. |
| Native/frontend bridge | Exact deployed/build identity; four old/new combinations; absent IDs, page reload/SPA/auth return and delayed close tested. | Capability-gated compatible features or controlled deployment; serialized legacy path documents its limitations; never target new session with unscoped stale close. |
| Backup/restore schema | Read-only decoding of legacy/current/future fixtures; bounded inputs; explicit deletion semantics; original-owner snapshot; staged restore and compensation rehearsed. | Retain previous versions/journal, expose recovery if rollback fails; do not overwrite unknown versions or erase unavailable secrets. |
| Search/normalization/index | Correctness fixtures prove equivalent Unicode/feat/version/duration semantics and full candidate coverage; profile build/storage cost. | Retain rebuildable old index/schema until compatibility is known; keep full Play/Shuffle and matching behavior. |
| Extension/signing/auth delivery | Inspect generated and signed entitlements/container behavior on the intended install path; verify supported credential flows and installer schema. | Truthful feature/support diagnostics and supported migration; no source-only promise, silent isolated store, feature deletion or research-time rotation. |

## Measurement and implementation acceptance

Use [validation-strategy.md](validation-strategy.md) for fixtures, instrumentation and device matrix, [primary-source practices](resources-and-engineering-practices.md) for platform contracts, and [music-app comparison](music-app-engineering-comparison.md) for applicable design lessons. Those comparisons are contextual inference, not copied architecture or benchmark proof.

Correctness budgets are hard gates: zero cross-account commits/deletes/hits, zero stale-intent activation, zero wrong-range success, no false completed/offline state, no loss of the last usable backup/media copy, bounded admitted jobs/buffers, exactly-once terminal handling for each local operation, and no synthetic credential in an external artwork request or diagnostic export. These are implementation requirements, not results already achieved. External side effects may be at-least-once with reconciliation; do not confuse them with local terminal-event deduplication.

Performance budgets require a baseline on the oldest supported physical device and actual server. Record commit/build/OS, library size, codecs, server resources, route/RTT/loss, thermal/power state and concurrency. Compare 0/1k/10k/50k libraries, 20/500-item batches, playback+downloads+sync/AutoMix, and repeated Music/Movies switches. Separate OS wait from wire time and useful bytes from retransmission. Report repeated median/p95 latency, hitches, RSS high-water/plateau and controlled energy data; no invented percentages or universal latency targets.

Each implementation PR must state its finding IDs, exact behavioral change, touched compatibility/storage contract, tests actually invoked, relevant macOS CI result, device/screenshot evidence where required, migration/fallback and remaining limitations. Synthetic regression fixtures belong in test targets; production remains real-server/offline-first. No commit/push/release/deployment is part of this research delivery.

## Decisions and verification still needed during implementation

| Topic | Next evidence / decision | Can independent fixes proceed? |
|---|---|---|
| Product defaults above | User reviews proposed switch/logout/retention/backup/update behavior; record any requested changes before the affected UI/storage work. | Yes: unchanged-behavior loss-prevention and source-backed regression fixes are independent. |
| Signed device support | Generated/signed App Groups, Keychain fallback, AppIntent placement, ActivityKit and actual CarPlay/head-unit permissions. | Yes: pure logic and truthful failure handling can proceed; do not promise unsupported extension operation. |
| Deployed Streamora/proxy/service | Capture actual revision/build and HTTP behavior through configured endpoints; test mixed protocol versions. | Yes: local parser/disposal guards and bounded server fixtures can proceed; protocol deployment remains gated. |
| Hermes / Discord / Kick | Verify actual event/status/replay and supported authentication/credential transition contracts using primary provider documentation and approved test accounts. | Yes: preserve failed/uncertain outcomes, safe Keychain writes and omit credential-bearing images now; don't invent unsupported APIs. |
| Sync completeness / mass deletion | Actual upstream schemas and deletion/completeness guarantees under successful partial responses and legitimate bulk removal. | Yes: preserve last good data on known error; final sweep policy needs this evidence. |
| Server transactions/resources | Verify existing storage facilities, actual host topology, capacity and disk; choose admission/conversion limits from supported media. | Yes: isolated bounds/schema validation first; no live stress/deployment during research. |
| Desktop | Recover editable source/manifest for the existing desktop build artifacts before offering a desktop implementation. | Yes: native/service research and fixes do not depend on recovering it. |

This plan is ready for review. Implementation is complete only when the accepted finding gates and relevant CI/device/migration/UX checks pass on the actual changed builds, with any disproven hypothesis closed explicitly and every remaining limitation recorded.
