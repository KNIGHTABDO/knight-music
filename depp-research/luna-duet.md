# Duet / Streamora engineering audit

Scope: read-only review of the checked-in Duet coordinator, shared media arbitration, WKWebView bridge, VLC playback and custom classic player. Source locations below refer to the current checkout. Findings are confirmed code-path observations unless marked hypothesis; runtime behavior still needs device validation. No app changes were made.

## Findings

### High — arbitrary bridge URLs are accepted by native playback

**Confirmed.** `StreamoraBridge.call` accepts any syntactically valid `URL` from the page for both VLC engine and classic playback; online subtitle URLs are likewise passed directly into VLC. See [StreamoraBridge.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Streamora/StreamoraBridge.swift:80), lines 80–89, 140–150, and 171–175. The bridge checks only `frameInfo.isMainFrame` at lines 25–29, not the page origin; the WK message handler is installed in the page content world at [StreamoraStageController.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Streamora/StreamoraStageController.swift:32), lines 32–36.

**Trigger:** compromised Streamora JS, XSS, or a future same-origin script bug calls `engineOpen`/`play` with a non-HTTP URL (or a URL pointed at an attacker-controlled stream), or calls `extras` with hostile subtitle URLs. The bridge loads those resources in MobileVLCKit with app-level network access.

**Impact:** native playback can access local/custom schemes supported by VLC, expose network activity to attacker-selected hosts, and cause resource exhaustion. The trust boundary is the remote site, so syntactic URL parsing is not sufficient.

**Fix:** require HTTPS (and optionally an explicit host allowlist appropriate to Streamora/RD/CDN providers) for media and subtitles; reject userinfo, unexpected ports, and local/file/custom schemes. Validate the bridge caller origin (`message.frameInfo.securityOrigin`) against the configured Streamora origin, in addition to main-frame status. If media hosts are intentionally broad, use an explicit scheme policy and reject loopback/private/local targets where feasible.

**Validation:** unit-test URL policy with HTTPS allowed and `file:`, `javascript:`, `data:`, custom schemes, userinfo, malformed and local-network URLs rejected; exercise bridge calls from main and iframe and from an untrusted origin on device.

### High — movie player does not participate in app audio interruption/recovery

**Confirmed.** `AudioSessionController` owns interruption and media-services-reset callbacks for Knight Music at [AudioSessionController.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/AudioSessionController.swift:16), but neither VLC implementation registers for audio interruption, route changes, or media-services reset. Instead both set `.playback` / `.moviePlayback` and activate with `try?`, swallowing failures ([VlcEngine.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Streamora/VlcEngine.swift:69) and [StreamoraPlayerViewController.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Streamora/StreamoraPlayerViewController.swift:88)). `DuetMedia` arbitrates which media owns Now Playing/remotes, not AVAudioSession restoration.

**Trigger:** Siri/phone call/alarm interruption, Bluetooth route loss/return, or media services reset during a movie. Also occurs if session activation fails.

**Impact:** movie playback may remain paused after interruption, continue in an undesirable route state, fail to resume after media services reset, or silently play without expected audio. Music's controller may later reactivate `.default`, changing movie session mode while playback is active.

**Fix:** centralize audio-session policy for both players, with explicit acquire/release and interruption/route/reset handling; preserve whether the movie was playing before interruption and resume only when system options allow it. Surface/log activation failures. Avoid one player changing the shared session behind another.

**Validation:** device tests for call/Siri interruption, headphone unplug/replug, Bluetooth route changes, media-services reset where testable, and failed activation; verify no duplicate audio and expected resume rules.

### High — movie focus can be released while another movie source remains active

**Confirmed.** `activeSources` is a set, but `movieStopped(_:)` removes a source and defers release by 1.5 seconds; if a new `movieStarted` occurs before the task completes, it cancels the task. However `movieStarted` returns early whenever `movieHasFocus` is already true (lines 30–45), so its new source is inserted but `reclaimMovie` is not called. That is intended for retaining focus, but causes no per-source player synchronization. More concretely, `StreamoraBridge.tearDown()` calls `movieStopped(.web)` unconditionally, while native engine/classic sources can remain active (bridge lines 58–63). This does not release while those sources remain since set not empty. Main issue is source accounting relies on strict event pairing, with `.web` reporting for HTML video independent of engine/classic.

**Hypothesis:** if a web `<video>` emits `pagehide`/hash change and later a delayed `ended`, or overlapping HTML video elements play, one `watching` boolean (bridge script lines 42–52) can report `.web` stopped when one element ends while another is playing; then native focus may be handed back after debounce despite audible playback. The JS does not track the element that activated `watching` or count active videos.

**Impact:** music can resume over an active web video or take the lock screen while the movie continues.

**Fix:** track active HTML media elements individually (WeakSet/Map and recompute on play/pause/ended/emptied/volumechange), and make source ownership transitions idempotent and observable. Consider a single authoritative media-state snapshot from JS rather than edge-only boolean reports.

**Validation:** browser tests with two simultaneous videos, pause/resume, source swaps, pagehide and hash transitions; assert `DuetMedia.activeSources` stays accurate through transitions.

### Medium — WebKit external-navigation policy permits arbitrary external schemes

**Confirmed.** Main-frame navigations outside the Streamora host are canceled then sent to `UIApplication.shared.open(url)` at [StreamoraStageController.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Streamora/StreamoraStageController.swift:94), lines 94–110; popup navigation does the same at 112–115. There is no scheme restriction. `about`, `data`, and `blob` are allowed at line 103, and any non-main-frame target with a target frame is permitted at line 104.

**Trigger:** a link, redirect, or compromised page points to an arbitrary custom URL scheme (including another app's deep link), or a popup does so.

**Impact:** unsolicited app launches or OS-level URL handling; unexpected external navigation can disclose context. This is not a direct bridge escape because bridge calls are main-frame-only, but it expands the page's interaction with the device.

**Fix:** allow only expected web schemes (`https`, possibly `http` if required) for external opens; explicitly handle `mailto`/known intents if product needs them. Keep internal `about:blank`/blob allowances narrowly scoped to expected frame/navigation cases. Validate destination before opening and consider user confirmation for non-web schemes.

**Validation:** test redirect/popup cases for https, mailto, arbitrary schemes, javascript/data, same-origin and cross-origin subframes; confirm only intended URLs leave the app.

### Medium — WKWebView inspection is enabled unconditionally

**Confirmed.** `web.isInspectable = true` is set for all builds at [StreamoraStageController.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Streamora/StreamoraStageController.swift:48). This exposes Web Inspector attachment in eligible environments and is unnecessary for normal production behavior.

**Trigger:** user connects Safari Web Inspector to a running development/production app on a compatible device or simulator.

**Impact:** inspection can reveal Streamora account/session state and app bridge activity, and provides a larger debugging surface. The security impact depends on device trust and OS constraints.

**Fix:** guard inspectability behind DEBUG or an explicit diagnostics setting that is disabled by default in release builds.

**Validation:** verify generated Release configuration yields false and Debug remains inspectable if desired.

### Medium — VLC setup/teardown changes shared app-wide idle and audio state without ownership accounting

**Confirmed.** Both native players set `UIApplication.shared.isIdleTimerDisabled = true` and reset it to false on close/finish ([VlcEngine.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Streamora/VlcEngine.swift:69)–71, 194–209; [StreamoraPlayerViewController.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Streamora/StreamoraPlayerViewController.swift:127)–130, 200–215). They do not preserve the prior idle-timer value or coordinate overlapping engine/classic playback. Both also independently set/activate shared AVAudioSession.

**Trigger:** classic and engine players overlap during web/native handoff, app already has idle timer disabled for another flow, or teardown occurs from one player while another is still active.

**Impact:** screen may lock during an active movie or remain awake after it ends; audio mode can change unexpectedly. `engineOpen` closes the previous engine before opening the next but the web/classic paths are separately managed.

**Fix:** add a shared lease/refcount owner for idle timer and AVAudioSession configuration, releasing only the owner’s lease and restoring the previous app policy when no movie remains.

**Validation:** test repeated open/close, replacement streams, classic-to-engine transitions, and non-Duet app flows with idle timer already disabled.

### Medium — page-curl fallback can strand HUD state

**Confirmed.** In `switchTo`, after `isSwitching = true` and adding the HUD container, the `.movies` snapshot failure branch calls `show(...)` and `done()` correctly (lines 237–242). The music-target branch has analogous fallback and calls `done()` (253–257). However transition completion callbacks are the only cleanup for normal animations; interruption/background scene changes are not handled. The coordinator's `scene` is weak and windows are retained by coordinator, but an interrupted UIKit transition can leave `isSwitching` true and HUD visible.

**Trigger:** app backgrounds or scene deactivates during the 0.8-second curl, or window is detached during transition.

**Impact:** stuck touch-intercepting animation layer/prompt state and future switch requests rejected by the `isSwitching` guard.

**Fix:** make switch animation cancellable and observe scene deactivation; use a completion path guaranteed to run on cancellation, then settle to target world and remove the container.

**Validation:** automate background/foreground during each direction of curl, rapid repeated shakes, and Reduce Motion; assert coordinator ends in stable world with no overlay.

### Medium — stage window selection and restoration assume a single foreground scene

**Confirmed.** `currentScene()` picks first active/inactive/any scene from `connectedScenes` ([DuetCoordinator.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Duet/DuetCoordinator.swift:64)–70); `musicWindow(in:)` chooses the first normal window with a root VC (72–74). The app's window scene association is not passed into `attach()`.

**Trigger:** multiple scenes/windows, external display, or a scene activation change while Streamora's window is attached elsewhere.

**Impact:** Streamora can be attached to or switch the wrong scene, or appear over an unrelated window. Likelihood is lower for a typical single-window iPhone setup.

**Fix:** pass the owning scene/window from the root scene delegate/SwiftUI scene, bind stage/HUD to that exact scene, and reset/reparent windows explicitly when the scene disconnects.

**Validation:** iPad multiwindow and external-display scenario tests; activate two scenes and verify each Duet window remains paired with its music window.

### Medium — Streamora playback error and progress state can be lost when app backgrounds

**Confirmed.** Classic player reports progress on a 5-second timer and once on `didEnterBackground` ([StreamoraPlayerViewController.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Streamora/StreamoraPlayerViewController.swift:127)–130, 192–199). The timer is not background execution, so the single background notification is the last reliable update. `VlcEngine` has no corresponding app-background observer; it updates playback/Now Playing at 250ms while process is active, but iOS may suspend it. `close()` does not send a final position/closed event (VlcEngine lines 194–209).

**Trigger:** app is backgrounded or killed while VLC engine playback is in progress; Streamora web app relies on progress events for resume position.

**Impact:** resume progress can be stale or absent for engine playback, especially when the app is terminated; classic flow at least reports once but may not flush if suspension races.

**Fix:** send a final state event when backgrounding and when engine closes; persist current position locally at state transitions if the web side can consume it. Confirm the web app's durable progress path and background playback expectations.

**Validation:** background, force-quit, and relaunch during each player mode; verify resume position and no double completion events.

### Low — seek and playback parameters are weakly validated

**Confirmed.** Bridge numeric option helpers accept arbitrary `NSNumber` values. `VlcEngine.seek` clamps negative time but converts `Double` to `Int32` milliseconds without finite/upper-bound checks (lines 179–183); `setRate` directly casts to Float (184); audio delay similarly multiplies/casts at 173. Classic initial `start` is interpolated into a VLC option after integer conversion ([StreamoraPlayerViewController.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Streamora/StreamoraPlayerViewController.swift:115)–123). NaN/infinity or huge values can produce invalid/overflowed controls.

**Trigger:** malformed or hostile bridge options (including `NaN`, infinity, huge seek/rate/delay).

**Impact:** failed seeks, nonsensical rate or audio sync, undefined conversion behavior, or VLC parser problems.

**Fix:** validate `isFinite`, clamp seek to known duration, constrain rate/audio delay to supported ranges, and bound strings/options.

**Validation:** fuzz all numeric bridge inputs including null, fractional, negative, NaN/infinity and extrema; assert safe no-op or typed errors.

### Low — bridge methods report success for missing players and unsupported operations ambiguously

**Confirmed.** `enginePlay`, `enginePause`, `engineSeek`, `engineRate`, track setters and metadata calls reply success even if `engine == nil` (bridge lines 100–115); classic `extras`/`close` similarly no-op success without a player. Unknown methods return an error string (127–128). This is a weak web/native contract and may hide stale web state after teardown/reload.

**Trigger:** web page calls command after close, reload, player construction failure, or before open.

**Impact:** page controls can believe a command was applied when native state did not change; recovery is harder to diagnose.

**Fix:** define no-player semantics in the Streamora plugin contract and emit structured errors/state snapshots, or explicitly document no-op success where idempotence is intended.

**Validation:** contract tests for each method in before-open, active, after-close and reload states; compare behavior with upstream Capacitor plugin at the pinned source revision.

### Low — external poster URL fetch has no explicit response/size policy

**Confirmed.** `VlcEngine.setMeta` fetches poster URLs with `URLSession.shared.dataTask` and decodes all returned bytes as an image ([VlcEngine.swift](/home/knight/Desktop/projects/knight-music/KnightMusic/Streamora/VlcEngine.swift:90)–104). It checks URL parse and image decode, but not scheme, response status, content length, image dimensions, or download size.

**Trigger:** hostile/very large poster URL provided by page metadata.

**Impact:** unnecessary network access and memory pressure; image decode can consume substantial resources.

**Fix:** apply the same HTTPS/host policy as bridge URLs, use a bounded request/response and downsample before constructing artwork.

**Validation:** test oversized and invalid responses, redirect policy, and URL scheme/host rejection.

## Architecture and contract notes

- Window-level separation preserves SwiftUI state and avoids snapshotting the WebView itself. `DuetCoordinator` keeps one stage controller and hides its window, which is a sound basic lifecycle strategy for a single scene.
- Native bridge method/event inventory is documented in `StreamoraBridge.swift` and mirrored by a JS `Proxy` in `StreamoraBridgeScript.swift`; the proxy's dynamic method behavior makes compile-time drift invisible. There are no checked-in contract fixtures or tests tying the method names, argument keys, and event payloads to the Streamora upstream plugin.
- Streamora URLs and media are remote and mutable; the copied player comments identify upstream revision `71954a0`, but no automated synchronization guard is visible in this scope.
- `DuetMedia` correctly disables Knight Music's next/previous commands while movie focus is active and republishes music Now Playing on return. VLC removes command targets on close. Verify the app's remote command target installation/removal ordering around focus handoff on device; shared `MPRemoteCommandCenter` is process-global.
- `VlcEngine` emits engine state four times a second and track state only when a derived key changes. This is reasonable for controls, though high-frequency JS messaging and dictionary allocations may cost power while in background; no measurement was available.
- Stage offline handling uses an in-WebView retry document; navigation policy explicitly recognizes `duet://retry`. The offline copy is simple and actionable.

## UX / performance improvements

1. Add visible retry/loading state and a bounded timeout for initial Streamora load. `hasLoaded` is set before navigation completion; if load hangs without a provisional failure callback, user can wait indefinitely.
2. Preserve and restore the actual pre-movie status bar/home-indicator policy instead of inferring it from `world` and a mutable `statusBarHidden` bit; exercise rotation and iPad split/multitasking.
3. Clamp aspect-fill scaling and use video geometry updates carefully; current `applyFill()` recalculates after layout only, so a stream whose dimensions arrive after layout may stay unfilled until another layout pass.
4. Throttle lock-screen metadata refreshes and poster decode/downsample; current timer repeatedly rebuilds Now Playing state at 2Hz for engine mode (`infoTicks % 8`, plus play-state changes), while progress events run at 4Hz.
5. Add accessibility for player title/track chooser and ensure the overlay remains discoverable when controls auto-hide; buttons themselves have labels and minimum dimensions.
6. Consider exposing a clear “movie paused because you switched to music” affordance and a deterministic resume action; current behavior pauses native video on switching back to Knight Music but user must return to Streamora and press play.

## Test/coverage limitations

- This was static source review only. No Xcode, simulator, physical device, Web Inspector, or live Streamora session was run.
- No test files for `DuetCoordinator`, `DuetMedia`, `StreamoraBridge`, or bridge script were found in the source inventory. Verify test inventory in the full repository before treating that as a repository-wide absence.
- Findings about URL and origin enforcement are confirmed source facts; exploitability depends on Streamora's current content, hosting controls, and MobileVLCKit URL scheme handling.
- Background/resume, window transition cancellation, AVAudioSession behavior, VLC track availability, and WebKit navigation policies need device-level validation.
