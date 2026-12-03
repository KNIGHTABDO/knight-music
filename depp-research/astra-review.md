# One-time senior review — implementation plan

2026-11-17. Research/planning only. Native baseline `89f802b`; associated Streamora source `b5e5b102614912b620b54d0d092d4121d1c2169c`; deployed frontend revision unknown.

## Verdict and evidence boundary

The draft is comprehensive enough to become the implementation plan after the changes below. Its strongest parts are preservation of full-library semantics, distinction between server import and device availability, correction of earlier unsupported claims, and explicit stale-operation ownership. Its principal weakness is executable sequencing: cross-cutting correctness contracts remain scattered across later packages, and several safety fixes are bundled with substantial enhancements. A work-package assignment alone does not establish a safe release boundary.

The five saved probes establish concrete algorithm failures: wrong-range and truncated-200 success; latent downloader acceptance of wrong ranges/HTML; recovery resurrecting A after Skip/Pause or Clear; frontend open after disposal; and LRC integer-conversion traps. They do not establish iOS decoder, scheduling, UI, memory, or signing behavior. The downloader helper is not evidence of supported direct YouTube offline saving. No other runtime claim is independently established by this review.

Files actually read:

- `depp-research/briefs/astra-review-packet.md` and `depp-research/implementation-plan.draft.md`, fully.
- All five `depp-research/experiments/*-results.json`: `youtube-loader`, `youtube-downloader`, `handoff-race`, `duet-web-disposal`, and `lyrics-parser`, fully.
- `CLAUDE.md`, fully.
- Focused review excerpts: `depp-research/deep-scenario-review.md` lines 1–100; `depp-research/lead-recovery-gap-audit.md` lines 1–65; `depp-research/haiku-bridge-and-deep-review.md` lines 55–73; `depp-research/luna-background-transfers-deep.md` lines 1–100.

No production source was independently reread, probe rerun, raw corpus/entire ledger read, network accessed, or product changed. Claims outside the saved results rely on the lead's dispositions and focused traces. Project instructions require macOS CI for implementation; this document neither authorizes nor performs implementation, push, CI, deployment, or credential operations. Preserve existing features despite stale entitlement guidance in `CLAUDE.md`; verify supported installations later. Update the draft's obsolete Opus-review status to the actually authorized Astra review.

## Required plan changes

IDs below retain their packet namespaces where ambiguous. These are changes to the plan, not 245 new bugs.

### MC-01 — Extract the account/lifetime contract before its consumers

**IDs:** LD-01/02/03, LEAD-01, product P1-LIB-07/P2-LIB-11/P3-LIB-17, OPS-01, WCP-01/07/08. **Packages:** 02/03/06/13/14/16/18.

WP-02/03/06 require account revisions before WP-13 defines them; WP-14 places a P1 observation-ownership fix among performance work. Introduce a small early foundation: stable account identity, activation epoch, endpoint/config revision, and operation-specific attempt/session identity. Define who advances each and which commits validate it. Do not use one global generation that cancels unrelated valid work, or confuse account deactivation with revoking an independently owned transfer.

Move P3-LIB-17's subscriber lifecycle/account isolation into correctness work. A shared observation needs subscriber ownership; canceling one view must not stop another. Preserve existing public signatures through scoped adapters where possible, rather than forcing a simultaneous whole-app API rewrite. Gate A→B→A delayed completions as well as A→B; account ID equality alone cannot identify the current activation.

### MC-02 — Separate durable media identity from transfer-attempt identity

**IDs:** LD-01/02/03/04, BG-01/03/05/06, ART-01/03. **Packages:** 06/09/17/18.

WP-06's “immutable transfer identity” is appropriate for callbacks, but insufficient as the reusable asset key. Specify two identities: scoped media+representation for validated reusable content, and a unique attempt for task/staging/commit. Otherwise deduplication, collection sharing, replacement, and cancellation can disagree.

Define a crash-recoverable promotion protocol across file and database state; “transactionally record” cannot make a filesystem rename and SQLite commit one transaction. Keep the old usable file until replacement is validated and durably referenced. Reconciliation must be idempotent at every crash point and must distinguish incomplete staging from valid legacy media. Quarantine preserves bytes and exposes recovery; it must not silently make the user's entire offline library unusable. On uncertainty, suspend destructive cleanup.

Explicitly gate old-binary writes after migration. A feature flag cannot undo a storage migration. Use forward repair or a tested downgrade/export path, with disk-space accounting for retained copies; do not promise generic rollback.

### MC-03 — Make background callback completion independent of eventual account unlock

**IDs:** BG-02/04/05/06, LD-04/06. **Packages:** 06/07.

“Call each UIKit completion exactly once after safe event processing” needs a precise boundary. Require synchronous preservation of the ephemeral callback file into attempt-owned staging, then a durable bounded handoff. Do not hold the system completion indefinitely waiting for protected data, remote validation, or a full account database migration. Define failure behavior when staging itself is unavailable or disk-full: report/reconcile recoverably, never claim completion or lose the only usable existing copy.

Retain unknown OS tasks while ownership data is unavailable; unknown is not orphaned. A completion-handler registry is inexpensive future-proofing, not a reason to replace the already functioning single background session. Distinguish system termination, lock after first unlock, reboot before first unlock, force-quit, and manual reopen in separate expected-state tests. Force-quit cancels background transfers and suppresses automatic relaunch until reopen; reconcile/recreate afterward. Never promise that server completion schedules a new device task while the app cannot execute.

### MC-04 — Close the lost-acceptance window in durable batch admission

**IDs:** DEEP-04/05, INT-02/04, server CONC-01/RES-02, YT-10/11. **Packages:** 08/15/09.

Persist the client operation ID, owner, selected item snapshot, and Add/Keep Offline intention **before sending admission**. On the server, persist owner-scoped idempotency key, request digest, and admitted item records atomically before acknowledging. A retry after a lost reply must return the same operation; reuse of a key with different content must fail explicitly. “Persist IDs before confirming acceptance” alone leaves the request/response crash window unspecified.

Separate “request recorded locally” from “accepted durably by server.” Define bounded admission for a 500-item request, including truthful partial acceptance or an explicit rejection; never silently truncate. Bound both worker concurrency and queued items/bytes, with fair per-owner admission. Define job ownership checks for status/cancel/retry, credential revocation behavior, and retry/cancel effects after an import has already produced a file. Restart recovery must reconcile side effects before rerunning acquire/tag/index. Do not claim exactly-once external side effects merely because requests have idempotency keys.

New clients must detect old servers and retain the existing serial import path with truthful foreground/reopen semantics. Native download scheduling remains a separate reconciled stage. Existing recording/version matching and full batch membership must be preserved.

### MC-05 — Specify native/web compatibility before requiring session IDs

**IDs:** WEB-04/05/06/11/12, BR-06/07/16/17, AE-02/03. **Packages:** 10/11/12/19.

The disposal result supports an immediate frontend closed/generation guard; it does not require waiting for a complete audio-owner rewrite. Split that fix, numeric validation, and classic close handling from the negotiated protocol change.

Add a matrix for old/new native × old/new frontend, including page reload and a delayed old close after replacement. Missing session IDs cannot be mapped casually to “whatever is current”; that reintroduces the defect. Document serialized legacy behavior or a controlled compatible rollout, and its known limitation. New frontend behavior must be capability-gated; a transient timeout is not permanent unsupported status. Native page generation must guard events as well as commands. Preserve intentional blank application version and separate protocol features.

Trust the configured exact frontend origin; independently authorize media URLs/redirects under provider and LAN policy. Never forward account authorization across a redirect merely because the destination is a permitted media host. Full navigation, SPA/hash navigation, and authentication returns need distinct fixtures. Gate release against actual deployed bytes or a reproducible build identifier; adjacent checkout alone is insufficient.

### MC-06 — Extend media-integrity gates to normal offline downloads

**IDs:** LD-04, DEEP-01/02, YT-02/03/08/11. **Packages:** 04/06/07.

The focused background trace says normal DownloadManager currently checks status, MIME heuristic, and nonempty bytes without establishing playable media. WP-04 is detailed for YouTube, while “validate/promote” in WP-06 is underspecified. State the normal original/transcoded-file validation contract too: response completeness where knowable, supported container/track plausibility, declared representation, and nonempty usable media before “Available Offline.” Do not require a costly full decode on the callback path or reject valid generic MIME types solely by MIME.

Range transport needs stable representation identity beyond equal length. Missing validators require a conservative policy for URL remint, not an assertion that equal lengths prove equal bytes. Unknown-length and ignored-Range sources need an explicit bounded sequential fallback or truthful unsupported/recoverable outcome. Progressive responses may deliver verified intervals, but final success cannot follow incomplete fulfillment. Retain the existing service 206/416 behavior and test the deployed proxy separately.

### MC-07 — Write audio and collection defaults before implementation

**IDs:** BR-05/09/10/13/19, WEB-01/02/07, UX-03, LP-01, LD-07, P2-LIB-11. **Packages:** 07/09/10/12/14.

Keep audibility, playback intent, world visibility, paused remote ownership, audio-session activation, and idle-timer need separate. A paused movie retaining remote ownership must not automatically retain the screen-awake lease. Intermission is an existing feature: preserve its setting and resume eligible music only after an actual movie release and only if no later user/system intent superseded it. A hidden stale movie request must not acquire focus; intentional established background movie audio remains supported.

The background trace states collection removal currently retains downloaded copies. WP-09 must preserve that default: removing an automatic collection membership stops future acquisition, while explicit “remove local copy” controls deletion and explains other retaining intents. Reference counting alone must not silently introduce deletion on the final unpin. Preserve original shuffle-off behavior unless a separately accepted product decision changes it; no queue caps or narrower matching.

### MC-08 — Narrow early recovery scope and preserve ambiguous outcomes

**IDs:** INT-01, HERM-01/02, OPS-01/02, HDX-BKP-01/02/03/04/07/08, HDX-SEC-KEYCHAIN-02/FALLBACK. **Packages:** 16/21.

Split loss-prevention fixes from new backup encryption/conflict UI and comprehensive durable-run recovery. An early release can preserve unknown/future backups, stop premature cleanup, guard owner snapshots, and update Keychain safely without settling every backup product choice. Capture account-owned backup content before suspension; post-await guards alone cannot correct a snapshot assembled from B and uploaded through A.

Without a server compare-and-swap primitive, multi-device backup cleanup needs immutable retained versions and conservative reconciliation; do not imply timestamps or readback verification prevent concurrent overwrites. Define restore atomicity across defaults, files and Keychain, including failure/rollback failure. Secret deletion requires explicit tombstones; transient unavailable reads cannot produce them. Secret-inclusion/encryption is a proposal requiring a recovery model, not an automatic feature removal.

For Hermes, immediately preserve failed versus EOF/disconnected outcomes and partial text. Do not make recovery depend on an undocumented status API. Where status/event replay cannot prove the outcome, display uncertainty and avoid reissuing the side effect. “Retry” must distinguish reconnect/follow from starting a new run.

### MC-09 — Pull security and service correctness out of the late optimization lane

**IDs:** LEAD-03, server DOS-01/SEC-02/CONC-01/NET-01, HDX-DSC-04/SIG-03/CI-01/CI-06/OBS-01/03. **Packages:** 01/15/16/19.

Body/read/socket bounds, analysis validation, explicit endpoint routing, and credential-bearing Discord artwork are independently reviewable correctness/security work, not contingent on performance benchmarking. Preserve artwork through a credential-free delivery design; do not relabel reversible auth queries as harmless signed media URLs. Client-secret migration needs supported-auth compatibility and an owner-controlled credential transition, not research-time rotation.

Split WP-01 into minimal invoked regression seams and the later diagnostics product. Redaction must precede any new persistent/exported diagnostics; a comprehensive export UI must not delay the reproduced fixes. Record test/artifact provenance and minimum release integrity checks early. Do not demand all of WP-19 before every unrelated fix.

## Release cuts and dependency graph

1. **R0 — Reproducible foundation:** actual source-linked regressions, minimal safe events, shared account/operation contracts from MC-01. Record exact tested native/frontend/service revisions and toolchain. No claim of passing device tests.
2. **R1 — Independent corrections:** WP-02, WP-03, WP-04 streaming integrity, LYR-04 bounds, frontend disposal guard, bridge numeric checks/classic close, Keychain and backup preservation, credential-free Discord artwork, Hermes terminal distinction, isolated service HTTP/schema/routing fixes. Each ships only with its applicable integration gate; R1 is a set of small releases, not one mandatory mega-patch.
3. **R2 — Account and media lifecycle:** WP-06 migration → WP-07 background recovery; account/query/snapshot fences from 13/14/18; WP-10 ownership → negotiated WP-11 sessions → relevant WP-12 lifecycle/progress. Existing behaviors stay functional during compatible transitions.
4. **R3 — Durable end-to-end imports:** server bounded durable admission/status/idempotency → client durable journal/reconciliation; combine with R2 transfers for Keep Offline. Then collection-intent UI and history. This does not depend on all YouTube recovery tuning, all server analysis optimization, or all Downloads-center redesign.
5. **R4 — Measured enhancements:** remaining WP-05/09/12/14–20 work, backup policy evolution, richer Hermes recovery after external schema verification. Resource-safety bounds needed for earlier releases move earlier; numerical performance tuning waits for measurements. Accessibility acceptance accompanies every changed surface rather than waiting wholly for R4.

In compact form: `R0 → independent R1`; `account contract → transfer registry → background → offline pipeline`; `durable server admission → client journal/reconcile → offline pipeline`; `audio policy → negotiated sessions → lifecycle UI`. Minimal scoped fixes can precede broader coordinators when their invariants are testable.

## Proposed defaults, gates, and remaining uncertainty

- Account switch preserves validated A files and explicitly admitted, independently owned A transfers; it rebinds visible state to B. Logout/removal revokes new authenticated work and invalidates callbacks without silently wiping media. Any continuation of foreground A playback across switch needs explicit owner semantics; never reinterpret it as B.
- Retain configured network/quality preferences. Snapshot representation per transfer. A quality change creates a replacement attempt and keeps the old playable copy until success. Do not set arbitrary concurrency/size/latency defaults without supported-media and device/server measurements.
- Keep paused movie focus, configured Intermission, intentional background movie audio, idempotent no-player close/pause, full-library Play/Shuffle, existing optional metadata services, and current collection-retention behavior. A visible loading/error/recovery state is part of each delivery, not postponed polish.
- Gate storage changes on old-data fixtures, overlapping account/media IDs, A→B→A, cancel/requeue reversed completions, low disk, and crash injection around every promotion/commit boundary. Verify bytes and ownership, not only counts or UI labels.
- Gate release on real invoked macOS tests and appropriate signed-device runs: AVPlayer seeking/ranges, URLSession restoration and unlock, VLC interruption/remote behavior, multi-scene and extension containers. Widget timelines are not exact schedulers. CarPlay simulator success does not establish head-unit entitlement support.
- Gate protocol changes on mixed revisions, old messages/events, capability timeout, and known deployment provenance. Gate server work with an isolated restart/overload harness and request ownership checks; preserve long media, EBU R128 and ranking/candidate completeness.

The ledger still needs concrete per-finding functions and gates where packet entries merely say “reproduce the scenario,” especially BG/OPS/DEEP aliases. Consolidate duplicates without dropping acceptance cases. Accepted enhancements must not inherit “confirmed defect” status, and rejected claims must not acquire corrective work through a broad package.

Unresolved: deployed frontend/proxy versions; actual supported signing/entitlements; external Hermes event/status contracts; supported Discord authentication migration; authoritative sync completeness/deletion semantics; server transactional facilities/resources; physical-device performance and interruption behavior. Resolve these at the relevant release gate. None warrants deleting a feature, silently truncating a library, claiming a public breach, or delaying independent loss-prevention fixes.
