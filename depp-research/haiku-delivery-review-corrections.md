# Lead review: delivery and extensions

Reviewed current draft sections 2.1–2.3 and supporting notes. Every original ID in those sections is dispositioned below; the remaining saved sections are reviewed in the addendum below. The final CLI status was an error after the report was written. No rotation, deployment, or secret read was performed; no app changes. Runtime/device claims remain tests to run, not accomplished work.

| ID | Decision | Constraint / correction |
|---|---|---|
| HDX-SIG-01 | Policy + real-device entitlement gate | Current user authorization includes existing features; do not remove widgets/broadcast to satisfy stale no-App-Groups documentation. Verify actual signing capabilities, show container diagnostics and update docs to tested supported install path. |
| HDX-SIG-02 | Accept runtime transport-policy risk P2 | Local HTTP is required for some personal servers. Define per-account LAN/trust policy and HTTPS remote defaults; ATS global config alone is not proof of observed exposure. |
| HDX-SIG-03 | Accept distributable client-secret architecture risk P1 | No secret values were read. The GitHub API check now confirms the repository is PRIVATE; reject the claimed public-download inference. Plan server exchange/public-client design and owner-controlled rotation of actual exposed credential; no rotation or credential access in research. |
| HDX-SIG-04 | Intentional capability limitation; documentation/device gate | Preserve free-account supported scope; simulator screenshot is not real-head-unit proof. Do not claim CarPlay device support without entitlement. |
| HDX-SIG-05 | Accept reproducibility enhancement P2 | Record exact resolved GRDB/Nuke versions or deliberate pins; maintain an update policy rather than freeze indefinitely. |
| HDX-SIG-06 | Accept incremental concurrency/build-policy enhancement P2 | Tighten checker per domain after ownership tests; confirm build phases before sandbox enable. Minimal checking itself is not a proven race. |
| HDX-SIG-07 | Accept dev-build version clarity; reject suggested comparison replacement | Updater correctly compares running bundle against candidate release. Give branch builds distinct build/channel identity or skip release prompts; do not compare latest release tag against itself. |
| HDX-SIG-08 | Keep plist-layout hypothesis; verify official spec/generated artifact | No move based only on blog/example. Inspect generated Info.plist and device sample delivery; current XcodeGen nested layout matters. |
| HDX-CI-01 | Accept least-privilege CI P2 | Build job read-only; isolated publish job write scope. Behavior/config validation instead of grep occurrence count as full proof. |
| HDX-CI-02 | Accept pin/update tooling enhancement P2 | Pin action SHAs and supported XcodeGen/toolchain; controlled dependency updates. Floating macOS image cannot simply be eliminated; record tested versions. |
| HDX-CI-03 | Accept artifact integrity/timeout gap P2 | Pinned checksum/size/media validation for intro; verify local download failure branches and bounded timeout without fetching laptop VLCKit. |
| HDX-CI-04 | Accept cache validity gap P2 | Marker only proves prior completion, not current integrity. Validate version/expected framework slices/files or trusted manifest; avoid reusing partial/corrupt cache. |
| HDX-CI-05 | Accept release retry/idempotency gap P2 | Use safe existing-release verification and retry only missing same-commit artifacts. Do not blindly clobber immutable published assets or delete release. |
| HDX-CI-06 | Accept missing behavior test gates P1/P2 | Add real invoked test targets and extracted-code regression seams; CI compilation alone does not prove runtime. Do not invent a Swift test harness claim. |
| HDX-CI-07 | Duplicate SIG-03/CI-01 | Branch secret injection reduced as part of auth/least-privilege redesign; generated ignored file does not prevent binary extraction. |
| HDX-CI-08 | Checked/cleared | Preserve env-based commit-message handling and strict fetch-script flags; no fix necessary. |
| HDX-CI-09 | Review incomplete in current draft | Await remaining scripts read; final review/plan must resolve, not count as cleared. |
| HDX-EXT-01 | Accept stale shared snapshot/account ownership risk P1/P2 | Clear/rebind queries and account-generation snapshot/artwork ownership on logout; do not destroy another active account saved media. LiveQuery global reset can hurt other subscribers; scope lifecycle explicitly. |
| HDX-EXT-02 | Accept stale credential revocation/retention risk P1 | Clear on logout/removal, rebind on switch, safe app-extension credential channel. No Keychain does not imply no filesystem data protection; suite file protection and actual access must be verified. No credential values needed. |
| HDX-EXT-03 | Accept endpoint fallback classification gap P2 | Retry next configured endpoint on transport/route-specific 5xx/404 as policy; auth and application-terminal 4xx handled explicitly. Do not retry every `.server` error indiscriminately or re-record/duplicate expensive work without ID. |
| HDX-EXT-04 | Duplicate service credential-URL exposure risk SEC-01 | Protocol uses query auth today; actual logging not proven. Redaction/TLS plus compatible optional service header auth, no breaking Subsonic transport contract. |
| HDX-EXT-05 | Keep process-execution/cold-start hypothesis P1/P2 | Verify actual AppIntent process policy/target; missing handler must give actionable outcome or route correct app. Do not promise UI opens when system disallows. |
| HDX-EXT-06 | Accept broadcast success/error UX design P2 | Official supported ending APIs and system behavior verified before changing. Avoid keeping microphone broadcast running unexpectedly solely to avoid error wording; explicit user stop/status. |
| HDX-EXT-07 | Accept bounded poster work enhancement P2 | URLSession has defaults; no custom timeout does not mean infinite. Bound bytes/dimensions, deadline, downsample, skip art on failure; extension-specific device memory check. |
| HDX-EXT-08 | Accept cross-process last-writer risk P1/P2 | Single writer plus append-only mailbox requires actual process-safe append/lock/atomic queue, not just moving race to another file. Explicit group unavailable state, no silent isolated fallback. |
| HDX-EXT-09 | Accept poster retention/reconciliation P3 | Delete only unreferenced posters after active ActivityKit consumers release; safe stale sweep. Verify cleanup on interrupted activity. |
| HDX-EXT-10 | Keep async activity-generation race hypothesis P2 | Token check around await and cancellation; old dismissal cannot end newer activity. Deterministic injected delivery order. |
| HDX-EXT-11 | Accept wildcard/candidate matching gap P2 | Escape LIKE inputs; preserve artist/duration/version identity before LIMIT1, not arbitrary first row. Search fixtures literal percent/underscore/Unicode. |
| HDX-EXT-12 | Merge INT-03/shared audio ownership P1/P2 | `stopCapture` already restores active music or deactivates. Blindly restore sampled previous category can override a new movie/intent; restore current valid owner policy. |
| HDX-INT-01 | Explicit product/privacy policy | Locked-device media controls commonly intended. Verify process/target-specific policy and entity exposure; do not change all intents to auth without accepted UX decision. Pause safety remains usable. |
| HDX-INT-02 | Accept truthful offline intent outcome P2 | Shared source availability/reason API; engine may skip unavailable entries intentionally. Announce actual accepted operation/empty result instead of false Playing. |
| HDX-INT-03 | Accept consistent no-result/error UX P2 | Define result type and user feedback by entrypoint; AppPlaybackHandler signature/caller may not permit throw directly. No invented API. |
| HDX-INT-04 | Product/idempotent action decision P3 | Pause when no app/no audio can legitimately be success no-op; throwing `notSignedIn` is misleading unless auth actually required. Verify cold-process route first. |
| HDX-INT-05 | Accept query cost/fair sampling investigation P2 | `ORDER BY RANDOM` cost measured; random row ID range can bias/miss sparse IDs/account boundaries. Preserve full-library Shuffle meaning; bounded intent 200 may be product choice, not CarPlay fix target. |
| HDX-INT-06 | Accept result completeness defect P2 | Filter/escape in SQL before limit, dedup/order semantics tested beyond first 200; same pattern as LIB-06. |
| HDX-INT-07 | Checked/cleared synchronous bootstrap path | Retain account-availability error handling; not generic cold-start race in this path. |
| HDX-INT-08 | Checked/cleared source guard | Import intent guards YouTube; no fix. |
| HDX-CP-01 | Accept stale tab task lifecycle P1/P2 | Stop/cancel old query tasks before replace, detach scene on disconnect, generation guard late callbacks. Verify captures retain old objects before claiming exact growth. |
| HDX-CP-02 | Merge LIB-05/INT-05 performance work | Lazy queue/context preserves whole-library shuffle; arbitrary 200-song cap would narrow feature and is rejected. |
| HDX-CP-03 | Policy/checked inert in normal use | Debug routing availability is not runtime defect with guarded demo flag. Evaluate release diagnostics policy without removing useful supported routes. |

## Cross-cutting review constraints

Preserve authorized product features; stale documentation does not require deleting App Groups/widgets or silently changing lock-screen behavior. Signing limits need real-device evidence. Validate generated config/artifacts and actual access scope, not only grep counts. Conditional recovery and lifetime ownership are more important than adding callbacks or throwing in every no-op path. Secret material must never enter notes, diagnostics, logs or source artifacts; credential architecture/rotation are implementation/owner tasks with a tested migration.

This file is a working review. Remaining HDX-BKP/DSC/ART/UPD/OBS findings must be added after the same live reviewer completes; the final plan may not treat missing sections as cleared.


## Repository visibility verification

Read-only gh repository metadata check on 2026-11-17 returned visibility `PRIVATE` / `isPrivate=true` (runs/github-visibility.json). A public-looking releases URL is not evidence of public-release access. HDX-SIG-03 remains a client-secret architecture risk for holders of distributed IPA, but the draft’s claim of public exposure and urgent rotation based solely on URL shape is unsupported. Plan secret removal/rotation based on actual distribution and a supported authentication design; no secret values were read or changed.


## Saved remaining sections reviewed after terminal quota error

Haiku saved 722 lines, including 2.4–2.8, tests, policy questions, and exact coverage limits, before its final CLI result failed with a weekly-limit/compaction error. This is a useful saved report, not a terminal-success run. Primary model `claude-haiku-5-5`; auxiliary `claude-fable-5-2` in usage. Three permission denials are recorded; no user permission was obtained by agent. Root read the remaining sections and verified critical Discord art and Keychain/backup source paths.

| ID | Decision | Constraint / correction |
|---|---|---|
| HDX-CI-09 | Accept manifest/integrity gap; validate supported source schema | Do not invent SHA-256 field or claim SideStore verifies it. Publish digest/commit provenance and use officially supported source integrity/entitlement metadata; audit all embedded extension entitlements. |
| HDX-CI-10 | Accept screenshot truthfulness gate | Explicitly fail required capture/build/artifact operations and verify expected image set; `set -e` alone has shell conditional/pipeline exceptions and may break intentional best-effort work. |
| HDX-BKP-07 | Accept P1 corrupt/future backup preservation; merge OPS-02 | Separate absent/invalid/unsupported, no overwrite/delete of unknown newer backup; commit/verify replacement before cleanup. |
| HDX-BKP-02 | Accept backup trust/UI mismatch P1/P2 | Explicitly designed secret backup is not automatically unauthorized leak, but exclusively-Keychain copy is false. Choose optional exclusion/encryption with recovery policy. Substring no-plaintext test is invalid: zlib/base64 already hides substring while remaining reversible. Test decoded schema exclusion or authenticated encryption/integrity and recovery. |
| HDX-BKP-01 | Narrow mixed-version restore semantics risk | apply also sets unknown keys included in the remote backup, so an older build does not necessarily erase newer backup keys as described. Missing fields/deletions need versioned namespaces/tombstones or merge policy; reproduce exact direction old backup→new settings before asserting loss. |
| HDX-BKP-03 | Accept bounded content/restore resource policy P2 | Cap compressed and decoded sizes/counts, validate conversation paths/filenames and keys; avoid fragmenting into arbitrary playlists without transactional manifest. Readback verify digest, not length alone. |
| HDX-BKP-04 | Accept explicit conflict retention/policy P2 | Keep remote revision/history or safe deterministic merge; timestamps alone can suffer clock skew. Notify conflict without repeated destructive upload loop. |
| HDX-BKP-05 | Future schema hygiene enhancement P3 | No current affected key; explicit namespace/allowlist migration must preserve existing legitimate data. |
| HDX-BKP-06 | Accept cleanup diagnostics P3; merge OPS-02 | Cleanup after verified replacement with retention; do not retry deletions blindly after concurrent remote change. |
| HDX-BKP-08 | Product restore/secret policy with P1 transactional safety | Restore-at-first-login intentional; preview/bounded selection or policy for existing local state, preserve rollback. Keep legitimate user-deleted secrets semantics using explicit tombstones, not universally keep missing. |
| HDX-BKP-09 | Accept exact-address policy validation P2 | `scheme.hasPrefix("http")` accepts invalid pseudo-schemes. Reuse exact normalization/trust allow policy and active account update. HTTPS-only blanket breaks valid LAN addresses; show changes before transmitting auth to new endpoint. |
| HDX-SEC-KEYCHAIN-FALLBACK | Accept runtime entitlement/storage risk P1/P2 | File protected until first unlock; no evidence all device backups unencrypted or signed installs hit fallback. Validate supported SideStore path; separate unavailable/error/not found so transient read never deletes remote secrets. Preserve supported unsigned test paths. |
| HDX-SEC-KEYCHAIN-02 | Accept delete-before-write data-loss path P1 | Use SecItemUpdate for existing, add if absent, preserve previous on error; transactional restore with rollback and injected failure. No late account restore may affect current owner. |
| HDX-UPD-01 | Accept bounded failure backoff P2; duplicate OPS-04 | Separate attempt/success times; reconnect-triggered retry with dedup/backoff, manual check stays available. |
| HDX-UPD-02 | Correct version examples; enhancement P3 | Numeric parser mishandles suffix, but stable 1.2.0 should compare newer than 1.2.0-beta. Raw proposed expected-false is wrong under normal SemVer; define release-channel policy, installed identity and pre-release exclusion first. |
| HDX-UPD-03 | Accept artifact provenance/installer-trust enhancement P2 | GitHub repo PRIVATE verified; public automatic distribution not proven. Digest from same compromised publisher is not independent authenticity. Confirm installer actually supports verification before UI claims. |
| HDX-UPD-04 | Product device-preference scope P3 | Dismiss per-device vs per-account decision; supported backup key namespace prevents accidental cross-device suppression. |
| HDX-DSC-04 | Accept credential-bearing third-party artwork request P1 | Source verified `resolveArtworkURL` → `fetchAndRegister` → `registerWithDiscord`. Never send Subsonic auth URLs to an external proxy; use credential-free art or controlled, scoped, non-replayable asset endpoint. Test semantic URL query/body redaction with synthetic values. |
| HDX-DSC-03 | Supported integration/product policy | Official policy/currentsupportedauth needs verification; preserve requested feature where a supported alternative exists. Do not silently remove functionality or treat account-risk claim as measured incident. |
| HDX-DSC-01 | Accept fatal-state/backoff bypass risk P1/P2 | Read actual WebSocket close code, terminal auth state until credential change/explicit retry; all presence paths respect backoff. Merge OPS-03 generation/ACK work. |
| HDX-DSC-05 | Accept token-edit/connection lifecycle hypothesis P2 | staged settings value with explicit Save/Test and atomic Keychain update; token shape cannot prove validity. No secret/backup network actions per keystroke. |
| HDX-DSC-06 | Accept negative-cache/request-dedup enhancement P2 | Scope key by account/provider/application/track, TTL and transient vs. permanent classes; avoid a 24-hour black hole after a short outage. |
| HDX-DSC-07 | Accept connected-identity replacement bug P1/P2 | Generation-bound active auth identity; disconnect old session before new-token connection; delayed old callbacks cannot reconnect or publish for the new owner. |
| HDX-ART-01 | Accept external artifact bounds/URL policy P1/P2 | Validate trusted lookup/playlist redirects and expected media; external CDN hosts must remain usable. Bounded download/staging/verification, actual size cap derived from supported assets not arbitrary 200 MB. |
| HDX-ART-02 | Product metadata disclosure policy | Explain existing optional art/lyrics services with sensible controls; do not add a permission modal to everylookup. No logs or private URL leaks. |
| HDX-ART-03 | Accept memory/IObudget risk P2 | File-backed transfer/downsample/conversion memory limits, cancellation/lifetime; no measured peak/speed-gain claim. More full-source review assigned. |
| HDX-ART-04 | Accept validated dynamic config/versioning risk P2 | Runtime config intentionallyrecoversproviderchanges; pinning forever breaksrecovery. Use reviewed versioned/signed or hash-verified schema,last-known-good, exact host/size/type bounds androllback. Parser full review assigned. |
| HDX-OBS-01 | Accept redaction boundary requirement; runtime leak claim hypothesis | Redact before both OSLog and in-memory/export sink. LocalizedDescription alone can still contain a private URL; structured safe error fields plus allowlisted context. Test decoded URL/encoded query/headers, not just literal `t=` grep. |
| HDX-OBS-02 | Accept explicit export/clipboard privacy enhancement P2 | optional local-only/expiry/shared-file policy consistent with user export intent. Redaction first; clipboard settings alone not protection. |
| HDX-OBS-03 | Accept logging policy P2 | The current wrapper erases interpolation privacy by constructing a String. Structured safe events and redaction before buffering; marking the whole message private only fixes unified log, not export. |
| HDX-OBS-04 | Accept export-context control P3 | `Log.exportText` header does not automatically include `activeAddressString`; verify actual address log entries. Masking first DNS label can still identify the host; safe user review/export redaction. |
| HDX-OBS-05 | Accept bounded diagnostic persistence enhancement P2 | Crash/relaunch is useful only with storage quota/retention/redaction/protection; avoid unbounded persistent private data. Snapshot UI refresh may be intentional, live toggle optional. |
| HDX-OBS-06 | Accept on-demand export cost hypothesis P3 | Prepare redacted immutable snapshot/file only on export request; verify actual UI cost, cancel a superseded copy-reset task. No performance gain asserted. |

### Policy questions and claimed completion limits

Q-1/2/4/5/6/8/9/10/11/12/13/14 are product/entitlement/trust choices, mapped to implementation work with sensible compatibility defaults; they are not all blockers needing user approval during research. Q-7 is resolved: repository PRIVATE verified by API, contradicting public IPA inference. Q-3's distributed client-secret concern remains independent of repo visibility. Built-inhosts may be deliberate personal defaults; don't delete them merely because agent assumed public release.

The report's “nothing runnable on Linux” statement is false for isolated Foundation/JS logic: root executed four source-based probes. No iOS app/device build was run. Missing full artwork/lyrics and widget/CarPlay reads are being closed by two targeted Luna reviews, not counted as cleared. Remaining historical notes are context, not required source proof. Test plans using substring absence to prove encryption, grep count to prove permissions, or marker presence to prove integrity must be strengthened as above.
