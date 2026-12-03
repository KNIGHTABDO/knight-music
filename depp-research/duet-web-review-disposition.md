# Lead review: complete local web/native Duet contract

Read the final12-heading Luna report plus actual local vlc.js/native.js/player cleanup paths and Knight bridge/native sources. Associated frontend revisionb5e5b10; native89f802b. This supersedes earlier statements that frontend source was unavailable; exact deployment revision is still unverified. All original mode traces, method/event tables, scenario matrix and limitations are retained.

| ID (report heading) | Lead decision | Fix constraint / evidence |
|---|---|---|
| WEB-01 | Accept audibility/ownership reconciliation risk; P1/P2 | Muted→unmuted lacks playing event, can overlap music. Pausing a visible movie may intentionally retain lock-screen ownership; do not blindly equate pause with release/resume music. Separate world, desired intent, audibility and ownership. |
| WEB-02 | Accept aggregate media-state risk; P2 | Per-element active membership/recompute; test overlapping/removal/ended sources, actual frontend occurrence still device/path dependent. |
| WEB-03 | Enhancement/protocol documentation; P2 | Engine/classic differing events are coherent with actual callers. Final native snapshot/generation can strengthen persistence; no false contract mismatch claim. |
| WEB-04 | Accept generation defect; P1 | Actual local VlcVideo disposal probe demonstrates engineClose→engineOpen afterclosed. Bind commands/events to exact session, check after each await, cleanup only own session. |
| WEB-05 | Accept protocol-version negotiation enhancement; P2 | Preserve blank app-version update suppression; add separate protocolVersion/features with backward compatibility. |
| WEB-06 | Accept transient capability false caching; P2 | Cache success; distinguish genuinely unsupported from bridge timeout; retry negative decision with bounded TTL/reopen, no permanent downgrade from one slowreply. |
| WEB-07 | Retain state-preserving windows; P2 lifecycle tests | World visibility independent from audio focus; pause on music switch, stay paused on return unless explicit user intent; generation/scene guards. |
| WEB-08 | Accept durable final progress enhancement; P2 | Native snapshot before background/close plus persisted local state if JS cannot execute; a final JS event alone is not a background durability guarantee. |
| WEB-09 | Visual contract/device validation risk; P2 | Inspect CSS native-layer mode and verify geometry/transparency across rotation/safeareas. No demonstrated black-screen bug just from implicit contract. |
| WEB-10 | Subtitle/audio semantics and validation; P2 | Preserve per-mode capabilities, timebase and language preference; track membership/finite IDs; no duplicate captions or forced removal of embedded-track features. |
| WEB-11 | Accept bounded cross-engine recovery; P1/P2 | Native final timestamp+generation; cap overall source retries, preserve latest intent; no stale error can reject/close replacement stream. |
| WEB-12 | Deployment provenance gap; P2 delivery gate | Localb5e5b10 source reviewed; deployed bytes not proven. Versioned contract/build identifier and supported-revision fixtures, no need user login for release verification. |

## Cross-module fix sequence

First establish movie session identity and safe typed edge; preserve update-host/version behavior. Next serialize native presentation, exact-session open/close and page generation. Then reconcile movie/music/recognition desired intent and ownership across worlds, including HTML video audibility transitions. Add final state persistence and source-specific bounded recovery. Only after those invariants hold tune timers/preload/poster caching or consolidate duplicated wrappers. Run all three playback modes and source/episode handoffs; a single MKV smoke test is insufficient.

For WEB-04 the executable result is experiments/duet-web-disposal-results.json, produced by actual imported frontend module with deterministic fake plugin. Not WKWebView/device playback. For numeric and modal presentation behavior, native source and official UIKit docs support targeted tests; actualiPhone regression remains required. No code changes made in either source repo.
