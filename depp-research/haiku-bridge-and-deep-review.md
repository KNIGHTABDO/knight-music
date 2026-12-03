# Lead review: Haiku bridge report and deeper scenarios

Read final bridge report (431lines, including method/event contract tables, all22 findings, cleared cases, enhancements and documentation limits), spot-checked source and fetched official docs. Raw notes remain immutable research input; decisions here supersede unqualified confidence or sample fixes.

| ID | Decision | Constraint / correction |
|---|---|---|
| BR-01 | Accept P1 numeric conversion defect | Consolidate DU-10. Bound finite values before all integer conversions; reject malformed required params. Exact max needs supported media/time API, not arbitrary2million seconds. |
| BR-02 | Accept P1 dismissal defect supported by UIKit docs; device gate | Player.finish:215 dismisses immediate child when action sheet exists; finished guard can strand player. Dismiss owning modal hierarchy and reply exactly once after coordinated teardown. |
| BR-03 | Narrow to P2 visibility/dialog runtime hypothesis | view.window!=nil alone does not prove visible; check owning scene/world/window, not only isKeyWindow. Native full-screen child may legitimately own key state. |
| BR-04 | Accept P1/P2 presentation reentry risk | Serialize close/present and reply failure; move focus at correct successful activation point, avoid leaving audio overlap until completion. |
| BR-05 | Accept hidden-world takeover risk P1/P2 | Explicit media intent/ownership policy required. Do not simply refuse every background request if product allows background movie audio; guard user-visible world transitions and prior session intent. |
| BR-06 | Accept document-generation/lifecycle risk P1/P2 | Navigation teardown coordinated with SPA/full navigation and event delivery; close old session before new page obtains control. Same-document hash changes need own contract. |
| BR-07 | Accept P1 origin/navigation trust gap | Merge DU-01/LEAD-02. Official securityOrigin available iOS9+ and consists protocol/host/port; exact trusted origin validation. |
| BR-08 | Accept P3 diagnostics hardening | Official isInspectable defaultsfalse; debug/user-opt-in diagnostics can enable. No remote exploitation demonstrated. |
| BR-09 | Accept P2 idle lease behavior | Pause/park/hidden/end needs defined lease policy; closing one owner must not unlock another owner unexpectedly. |
| BR-10 | Accept P1 movie exclusivity invariant | Mutual exclusion across engine/classic/html; preserve handoff semantics with source generation and audio-owner coordinator. |
| BR-11 | Accept P2 classic remote/NowPlaying feature gap | Native classic has no MPNowPlaying handler; share state/remote publisher. Confirm VLC internal behavior on device before absolute controls-fail claims. |
| BR-12 | Accept typed argument validation P2 | Some defaults (start0, rate1) intentional upstream. Required seek.time missing must error; preserve documented defaults/idempotent close. |
| BR-13 | Product/contract decision and runtime hypothesis | Paused video normally should retain remote focus. Local frontend now available; trace ended→onEnd/next/unmount/close before inventing missing engineClose. |
| BR-14 | Accept structured diagnostics enhancement P2 | Bound/dedup logs, omit URLs/tokens/text. No-player close can be idempotent success; not every no-op is error. |
| BR-15 | Accept origin-labelled safe dialog enhancement P2 | Trusted document check plus sender origin display and bounded prompt length. |
| BR-16 | Accept P1/P2 URL/response resource policy; reject home-host-only media fix | Movie bytes/posters intentionally come from external providers/CDNs and may require LAN HTTP. Main-page origin policy differs from media URL provider policy; home-host-only breaks playback. |
| BR-17 | Narrow to contract documentation/version negotiation | Empty version deliberately disables Streamora updater per native comment. Native engine absence of closed event is not mismatch if web VlcVideo does not subscribe. Local vlc.js subscribes engine/remote/tracks, classic native.js subscribes closed/progress/metadata/next. Preserve host-specific updater ownership. |
| BR-18 | Accept concurrency audit risk P2 | Use actor-safe ownership snapshot/serialization; do not introduce dependency for Atomic casually. Remote command synchronous result must reflect safe acceptance semantics. |
| BR-19 | Reject unconditional audio activation fix; fold into owner policy | resume does activate; inactive mode while no playback is not automatically a bug. Unconditionally activating music on movie close can steal external audio or restore undesired session. Restore only current intended owner. |
| BR-20 | Accept maintainability option, not defect | Share policy/state/validated core where useful; preserve distinct native classic/web overlay features and avoid rewrite before regression gates. |
| BR-21 | Accept navigation/deep-link policy risk; trace completed by lead | AppActionRouter.submit can switch worlds/resume/favorites/recognize/import via routed actions. Allow only intentional user-initiated external actions; do not break legitimate auth redirects by requiring linkActivated universally. |
| BR-22 | Accept P2 finite conversion hardening | Use same validated time conversion helper; invalid VLC duration may be uncommon but should not trap UI formatter/scrubber. |

## Bridge architecture/UX/performance recommendations

AE-1..5 retained as shared movie ownership, typed/versioned contract, page generation, bounded event delivery and diagnostics. Ownership should include music and recognition, not only merge two VLC implementations. UX-1..5 map to visible safe dialogs, reliable Close with child menus, explicit hidden-stage behavior, classic remotes and actionable open failures. PF-1..4 are measurement-backed tuning candidates: state-aware event cadence, hidden web work, optional preload and bounded poster caching. None has a measured speedup or energy claim. Local web frontend is now available; exact consumers must be checked before changing event names/semantics. Upcoming web-contract report is required Opus input.

## Primary-source verification that closes Haiku doc gaps

Fetched2026-11-17: [UIKit dismiss](https://developer.apple.com/documentation/uikit/uiviewcontroller/dismiss(animated:completion:).md) specifies immediate child and higher controllers are dismissed when called lower in a modal stack; this supports BR-02's source scenario. [WKFrameInfo.securityOrigin](https://developer.apple.com/documentation/webkit/wkframeinfo/securityorigin.md) documents protocol/host/port and iOS9+ availability. [WKWebView.isInspectable](https://developer.apple.com/documentation/webkit/wkwebview/isinspectable.md) documents defaultfalse and Safari inspector exposure. Device-specific presentation timing/dialog/remote callback behavior remains unmeasured.

## Deeper YouTube report dispositions (numbered headings1..14)

| Scenario | Disposition and fix contract |
|---|---|
| YT-01 request-local remint | Accept conditional generation invalidation and bounded source recovery; one retry is not automatically too few, benchmark policy with no-progress/rate limits. |
| YT-02 range integrity | Confirmed by actual extracted loader/downloader probes; strict Content-Range/body/fullfillment validation, DEEP-01/02. |
| YT-03 EOF/probe length | Accept positive-size/offset/overflow/416 contract validation; zero-byte media must not masquerade as playable audio. |
| YT-04 long/paused expiry | Enhancement and external-runtime risk; preserve format/representation identity on remint and seek by time on representation change. |
| YT-05 generic handoff | Accept source-specific recovery; YouTube does not require Navidrome base. DEEP-03 additionally proves stale retry resurrection. |
| YT-06 player retry | Accept same-entry bounded recovery preserving latest pause/skip/focus intent; terminal advance only after policy. |
| YT-07 cancellation | Retain tokens/exactly-once state; ObjectIdentifier reuse claim weak because serve/task retains request until cleanup. Existing cooperative cancellation is present; don't invent proven use-after-free. |
| YT-08 fallback Range | Close source gap: service.py:274–281 routes yt.audio_path→_send_file; :294–334 implements206/Accept-Ranges/length/416 for valid ranges. Deployed proxy still unverified. Not absent server implementation. |
| YT-09 config change | Accept fallback generation/account invalidation; cached .distantFuture URL must not outlive active endpoint owner. |
| YT-10 cache quality | Product intent/future variant enhancement; ordinary YT offline route is excluded, not existing reachable saved quality feature. |
| YT-11 downloader | Actual code validation failures reproduced, but ordinary YT callers excluded; classify latent helper defect unless enabling supported offline path. |
| YT-12 background/reset | Existing audio interruption/reset guards preserved. Real iOS loader/seek behavior gate; no blanket background failure claim. |
| YT-13 overlap | Existing resolution coalescing and prepared-item guards present. Priority/concurrency tuning only after measuring; no arbitrary cap that deadlocks metadata/seeks. |
| YT-14 account policy | DuplicateYT-09; distinguish direct public YouTube from authenticated service fallback ownership. |

## Background lifecycle report dispositions

Read full92-line report and capability matrix. Six numbered hazards retained: BG-01 account reconciliation (duplicateLD-01), BG-02 destructive unknown-task cancellation on unavailable DB/protected data (hypothesis), BG-03 cancellation generation race (duplicateLD-03), BG-04 single completion-slot growth/identifier guard (P3future-proofing), BG-05 staged commit/reconcile (duplicateLD-04), BG-06 teardown writer lifetime (duplicateLEAD-01). Proposed architecture/validation gates retained in full.

Correct force-quit promise explicitly: current Apple docs say OS cancels background transfers and does not relaunch until manual open, not merely an unspecified delay. Neither server timers nor Swift Tasks guarantee client execution while suspended. UI should distinguish device-available offline, OS-waiting and remote-server working states. BG registry must preserve unknown ownership until data unlock/migration completes, not cancel valid work on failed DB read.

## Expanded experimental findings

DEEP-01/02/03 accepted as algorithm behaviors reproduced with explicit test seams; physical device consequences pending. DEEP-04 is a durable batch admission/offline pipeline enhancement, not a claim that an already submitted server job stops. DEEP-05 prevents incorrectly advertising existing YT offline support. All scripts/results/source hashes in experiments must remain linked to final plan. Additional associated-web actual-code disposal probe is being evaluated separately.


## Individual enhancement decisions and original ID aliases

Normalized ledger IDs retain the original AE-1/UX-1/PF-1 aliases. These lead decisions override raw enhancement implementation sketches and unmeasured claims.

| ID | Original ID | Lead decision | Constraint and regression gate |
|---|---|---|---|
| AE-01 | AE-1 | P1; Shared movie session ownership | Share music/movie/recognition ownership policy while preserving the distinct classic, engine and web backends. Coordinate one intended movie, idle lease and Now Playing owner; no mandatory wrapper rewrite. Gate: Overlap backend opens and ownership handoffs; only the current session may activate audio, publish remotes or release its lease. |
| AE-02 | AE-2 | P2; Typed versioned bridge contract | Share method/option/event fixtures with actual frontend consumers; add separate protocolVersion and preserve blank app version for host-owned updates. Gate: Current and previous supported frontend fixtures agree on required/default options, events and update ownership. |
| AE-03 | AE-3 | P1; Page and session generation | Fence commands/events by document and open session; define full navigation versus SPA/hash lifecycle instead of assuming didCommit alone solves every case. Gate: Late old-page calls/events and close during listener setup cannot open or close a replacement session. |
| AE-04 | AE-4 | P1; Validated bridge options | Reject missing required and nonfinite/out-of-range values; preserve documented defaults such as start=0 and rate=1. Gate: Huge numeric values never trap; absent optional defaults still work; malformed required seek fails once with no side effect. |
| AE-05 | AE-5 | P2; Bounded bridge event delivery | Coalesce transient progress and bound/redact delivery errors; preserve terminal state ordering and current session identity. Gate: Slow or replaced page cannot create unbounded event work, lose final state, or receive stale events. |
| UX-01 | UX-1 | P2; Safe visible dialogs | Display trusted sender origin, bound prompt length and use the actual visible scene/world; a native full-screen child may legitimately own focus. Gate: Hidden, foreign-origin and excessive prompts fail safely; valid visible prompts complete exactly once. |
| UX-02 | UX-2 | P1; Reliable classic Close | Dismiss the owning modal hierarchy even with a child track menu; synchronize finish state and exactly-once bridge reply. Gate: End or Close while the track menu is open dismisses both levels and releases only that movie session. |
| UX-03 | UX-3 | P2; Movie request while Music is visible | Define explicit user-intent and visibility policy. Do not reject every background movie request blindly or resume music solely because movie paused; show accepted ownership changes clearly. Gate: Test hidden-page autoplay versus explicit movie intent, with latest Pause/Skip respected and one audible owner. |
| UX-04 | UX-4 | P2; Classic player remote controls | Publish classic movie state through the shared current-owner remote/Now Playing coordinator; verify VLC internal behavior on device. Gate: Lock-screen commands target the current intended classic movie and never a replaced music or movie item. |
| UX-05 | UX-5 | P2; Visible movie-open recovery | Make mode-appropriate failures visible and actionable in the active world; check existing web error presentation to avoid claiming no feedback or adding duplicate toasts. Gate: Failed open recovers focus and displays one useful retry/back outcome; delayed old failure cannot dismiss a new movie. |
| PF-01 | PF-1 | P2; State-aware engine event cadence | Measure current tick/track-key cost before tuning playing/paused cadence or notification-based updates; no prescribed 1 Hz value or measured energy gain. Gate: Compare paused/playing CPU and event counts on device; track changes, seek and terminal events stay timely and ordered. |
| PF-02 | PF-2 | P2; Hidden stage resource use | Measure hidden web timers/network/decoding and pause nonessential media under owner policy while preserving state and intentional background audio. Gate: Repeated world switches preserve position and desired intent; hidden resource metrics improve without ghost audio or broken restoration. |
| PF-03 | PF-3 | P3; Prompt preload trade-off | Compare cold/warm prompt latency with network/memory cost; optional preload is a product/performance trade-off, not a proven defect. Gate: Offline and slow first-prompt paths remain bounded and recoverable; choose preload from oldest-device evidence. |
| PF-04 | PF-4 | P2; Bounded poster cache | Bound poster bytes/dimensions/redirects, cancel stale fetches and use scoped cache keys; preserve legitimate providers and do not impose poster limits on full movie size. Gate: Oversized/corrupt poster and delayed old response fall back safely; valid long movies and CDN/LAN sources remain playable. |
