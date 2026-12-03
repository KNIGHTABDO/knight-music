# Duet ↔ Streamora bridge: contract and boundary audit

- Audit date: 2026-11-17 (read-only). No app code, git state, `depp-research/briefs/*` or `depp-research/runs/*` was changed.
- Repo: `knight-music`, `main` working tree.
- Scope: `KnightMusic/Duet/*` (DuetCoordinator, DuetMedia, DuetHUD, DuetSettings) and `KnightMusic/Streamora/*` (StreamoraStageController, StreamoraBridgeScript, StreamoraBridge, VlcEngine, StreamoraPlayerViewController). Callers and callees checked: RootView, LookEffects, DuetSettingsView, AppActionRouter (partly), NowPlayingCenter, PlayerEngine.resume, AudioSessionController, RemoteCommands, project.yml.
- Method: static reading of current source, caller/callee tracing, and targeted greps for each sink (idle timer, shake, numeric conversions, presentation/dismissal, Now Playing, Log, event sends). No compile, simulator or device run: this is a Linux host, and CI is the compiler.
- Not read: the Streamora web app (external repo). See §9.

Confidence labels used below:
- **confirmed static defect**: the code path is read and the defect is visible in source. The runtime effect may still need a device check.
- **hypothesis needing runtime**: depends on WebKit, UIKit or device behavior, or on web-side behavior, that cannot be checked here.

---

## 0. Findings at a glance

| ID | Sev | Confidence | Where (primary) | Summary |
|---|---|---|---|---|
| BR-01 | P1 | confirmed static defect | VlcEngine.swift:76, 173, 181; StreamoraPlayerViewController.swift:119, 287 | Bridge-supplied numbers reach unchecked `Int`/`Int32` conversions. A finite value like `1e300` traps the app. |
| BR-02 | P1 | confirmed static defect | StreamoraPlayerViewController.swift:200-216, 518-531 | If the track sheet is up when playback ends or the page sends `play`/`close`, `dismiss` removes only the sheet. The player stays on screen, stopped, and Close does nothing. |
| BR-03 | P2 | confirmed static defect | StreamoraStageController.swift:178-183 | JS alert/confirm/prompt from the hidden stage is presented on a hidden window. The user never sees it, and the page waits. |
| BR-04 | P2 | hypothesis needing runtime | StreamoraBridge.swift:148-157 | `play` re-entry during classic dismissal: focus is recorded before the present, and the reply is sent only on present completion. A dropped present leaves `.classic` focus with no player. |
| BR-05 | P2 | hypothesis needing runtime | StreamoraBridge.swift:25-42, 80-104, 140-158 | A hidden stage page can start a movie and take movie focus (pausing music) while Knight Music is in front. |
| BR-06 | P2 | confirmed static defect | StreamoraStageController.swift:67-134 | No teardown on page-initiated navigation. The VLC overlay, hidden status bar and movie focus survive into the next document. |
| BR-07 | P2 | confirmed static defect | StreamoraBridge.swift:25-28; StreamoraStageController.swift:94-110; project.yml:104-106 | The bridge trusts any main-frame document. The navigation allow-list is host-only and scheme-agnostic. |
| BR-08 | P2 | confirmed static defect | StreamoraStageController.swift:48 | `isInspectable = true` in every build. |
| BR-09 | P2 | confirmed static defect | VlcEngine.swift:71, 208; StreamoraPlayerViewController.swift:128, 209 | Idle timer is held from engine open until engine close, including while paused or parked. It is one global flag. |
| BR-10 | P2 | confirmed static defect | StreamoraBridge.swift:80-99, 140-158 | The engine and the classic player can run at once. Neither closes the other. |
| BR-11 | P2 | confirmed static defect | DuetMedia.swift:40-43; StreamoraBridge.swift:22; RemoteCommands.swift:17-20 | The classic player has no lock-screen info or remote commands. Music's commands fail for the whole movie. |
| BR-12 | P2 | confirmed static defect | StreamoraBridge.swift:96, 107-115, 145 | Missing arguments silently become defaults (`engineSeek` seeks to 0; `play` starts at 0). Success is still replied. |
| BR-13 | P3 | hypothesis needing runtime | VlcEngine.swift:236-237; StreamoraBridgeScript.swift:42-52 | Engine `ended` and `<video>` pause do not release movie focus by themselves. This depends on the web calling `engineClose`. |
| BR-14 | P3 | confirmed static defect | StreamoraBridge.swift:28, 40, 93, 106-118, 45-47 | Bridge errors and no-op engine calls are never logged. `callAsyncJavaScript` completions are discarded. |
| BR-15 | P3 | confirmed static defect | StreamoraStageController.swift:151-175 | JS dialogs have no origin label. |
| BR-16 | P3 | confirmed static defect | StreamoraBridge.swift:81, 141; VlcEngine.swift:95-103 | Media and poster URLs accept any scheme. The poster fetch has no timeout or size cap. |
| BR-17 | P3 | confirmed static defect | VlcEngine.swift:14; StreamoraBridge.swift:77-79 | Contract drift: an event comment omits `paused`, the engine has no `closed` event, and `capabilities` returns empty version/build. |
| BR-18 | P3 | hypothesis needing runtime | DuetMedia.swift:13; VlcEngine.swift:128 | `movieHasFocus` and `done` are read from remote-command handlers without synchronization. |
| BR-19 | P3 | confirmed static defect | VlcEngine.swift:69; StreamoraPlayerViewController.swift:88-89; AudioSessionController.swift:34-42 | The movie path sets `.moviePlayback` and never restores `.default`. Only music's `activate()` restores it. |
| BR-20 | P3 | confirmed static defect (maintainability) | VlcEngine.swift:40-262; StreamoraPlayerViewController.swift:84-190 | Two player implementations duplicate VLC setup, state, and lock-screen logic. |
| BR-21 | P3 | hypothesis needing runtime | StreamoraStageController.swift:108-116; project.yml:82-85 | Non-web URLs go to `UIApplication.shared.open` with no user-gesture check, including the app's own `knightmusic://` scheme. AppActionRouter was not traced. |
| BR-22 | P3 | confirmed static defect (low likelihood) | StreamoraPlayerViewController.swift:470, 536 | Two more unchecked `Int32`/`Int` conversions. Not bridge-fed. |

---

## 1. Source inventory (current source)

| File | Role | Key lines (verified this audit) |
|---|---|---|
| `KnightMusic/Streamora/StreamoraStageController.swift` | Owns the stage `WKWebView`, bridge wiring, navigation policy, JS dialogs | 8 home URL; 26-36 config (`mediaTypesRequiringUserActionForPlayback = []`, shim injected `.atDocumentStart`, `forMainFrameOnly: true`, handler `duet` in `.page`); 48 `isInspectable = true`; 51-52 `bridge.webView`/`stage`; 67-90 `loadIfNeeded`, `reload`, `clearWebsiteData`; 94-110 `decidePolicyFor`; 112-116 `createWebViewWith`; 118-134 navigation failure, didFinish, process terminate (`Log.app.error` at 121, 130); 151-175 three JS dialog delegates (`title: nil`); 178-183 `presentDialog` |
| `KnightMusic/Streamora/StreamoraBridgeScript.swift` | Injected JS shim (`window.Capacitor`, `Plugins.StreamoraPlayer`, `__duet.emit`, media tracking) | 11 handler; 14 `post`; 15-26 Proxy; 18-22 `addListener`; 23 `removeAllListeners` (local only); 27-33 `window.__duet.emit`; 34-40 `window.Capacitor`; 42-52 media active tracking |
| `KnightMusic/Streamora/StreamoraBridge.swift` | Native dispatcher for `window.webkit.messageHandlers.duet` | 14 `weak classic`; 17 `isMoviePlaying`; 21-22 `DuetMedia.pauseMovie`/`reclaimMovie` hooks; 25-42 `didReceive` (27 main-frame guard, 28 "Bad message", 32 `call`, 36 `media`, 40 "Unknown message"); 45-47 `emit` (`callAsyncJavaScript`, completion discarded); 52-56 `pauseEverything`; 59-63 `tearDown`; 65-73 `sender`; 77-128 `call` switch; 80-99 `engineOpen`; 100-104 `enginePlay`; 106-118 engine controls; 119-123 `play`/`extras`; 124-126 `close`; 128 default error; 132-138 `closeEngine`; 140-158 `play()`; 162-183 `Options` (`range()` 178-182) |
| `KnightMusic/Streamora/VlcEngine.swift` | Engine: VLC behind a transparent web view, lock screen, state events | 14-15 event comment; 40-86 `init` (69 audio session `.moviePlayback`, 71 idle timer on, 76 `Int(start)`); 90-107 `setMeta` (poster fetch 95-103); 109-121 `updateNowPlaying` (guard 110); 123-148 `setupRemote` (guard 128); 150-171 remote handlers; 155-159 `reclaimLockScreen`; 173 `setAudioDelay`; 179-183 `seek` (181 `Int32`); 187 volume; 194-209 `close` (208 idle off); 219-249 `tick` (230-234 event data incl. `paused`; 236-243 states; 244 `send("engine")`); 251-262 `sendTracks` (261 `send("tracks")`) |
| `KnightMusic/Streamora/StreamoraPlayerViewController.swift` | Full-screen classic VLC player (presented modally) | 6-21 options; 54 `finished`; 78-80 orientation (iPhone allButUpsideDown, iPad all); 84-131 `viewDidLoad` (88-89 audio session; 119 `Int(opts.start)`; 128 idle on); 152-190 `tick` (170 `metadata`, 179/185 ended, 182 error); 195 `progress`; 200-216 `finish` (201 guard, 203 `onFinish`, 208 stop, 209 idle off, 213 `closed`, 215 `dismiss`); 287 `Int32(t*1000)`; 446 `tapClose`; 453-458 `pauseFromApp`; 463-464 `tapNext` (`next` event, `finish(notify:false)`); 470 `Int32` scrub; 518-531 track action sheet with `present(sheet)` at 531; 536 `Int(s)` |
| `KnightMusic/Duet/DuetCoordinator.swift` | Switch orchestration, windows, prompt, curl | 44 `wantsShake`; 49-62 `attach`; 76-90 `ensureStage` (81 level `.normal+1`); 92-104 `ensureHUD` (95 `.normal+2`); 113-123 `handleShake`; 126-133 `request`; 154-170 `showPrompt` (156 `loadIfNeeded`); 172-185 `promptDetail`; 200-268 `switchTo` (210 `musicTakesFocus`); 270-279 `show` (272-273 `makeKey`); 283 `reloadStreamora`; 286-293 `clearStreamoraData` |
| `KnightMusic/Duet/DuetMedia.swift` | Movie vs music focus arbiter | 13 `movieHasFocus` (`nonisolated(unsafe)`); 15 `Source`; 18-20 hooks; 22 `activeSources`; 30-45 `movieStarted` (34-39 focus/pause, 40 Now Playing cleared, 41-42 next/prev disabled, 43 reclaim); 47-57 `movieStopped` (1.5 s debounce); 60-66 `musicTakesFocus`; 69-74 `musicStartedPlaying`; 76-93 `giveFocusToMusic` |
| `KnightMusic/Duet/DuetHUD.swift` | Top-most HUD window and prompt pill | 6-7 `canBecomeKey = false`; 9-18 `hitTest` passthrough |
| `KnightMusic/UI/Shell/LookEffects.swift` | Shake delivery | 28-30 receives `.deviceDidShake`; 44-50 Duet owns shake when `wantsShake`; 80-87 `UIWindow.motionEnded` posts the notification |
| `KnightMusic/UI/Shell/RootView.swift` | Duet attach; music starting | 163-166, 167-171 attach on appear/active; 172-175 `musicStartedPlaying` on `player.isPlaying` |
| `KnightMusic/Core/Playback/NowPlayingCenter.swift` | Music Now Playing | 123-133 `republish` (guard 124; clears when no current song) |
| `KnightMusic/Core/Playback/PlayerEngine.swift` | Music resume | 346-349 `resume` (calls `audioSession.activate()`) |
| `KnightMusic/Core/Playback/AudioSessionController.swift` | Music session | 34-42 `activate()` sets `.playback` / `.default` |
| `KnightMusic/Core/Playback/RemoteCommands.swift` | Music remote commands | 17-20 guard `!DuetMedia.movieHasFocus` → `.commandFailed` (read earlier this audit) |
| `KnightMusic/UI/Settings/DuetSettingsView.swift` | Duet settings | Open/Reload/Sign-out actions; footer copy |
| `project.yml` | Build config | 45-46 MobileVLCKit embed; 82-85 `knightmusic` URL scheme; 102 background modes (`audio, fetch, processing`); 104-106 main-app ATS `NSAllowsArbitraryLoads: true`, `NSAllowsLocalNetworking: true`; 143-145 the same ATS exception on the broadcast extension target; 113-116 iPhone orientations (portrait + both landscapes); 117-121 iPad (all four) |

---

## 2. Contract table (current source)

### 2.1 Web → native calls (`window.Capacitor.Plugins.StreamoraPlayer.<method>(options)`)

Envelope: the shim posts `{kind:'call', method, options: options || {}}` (StreamoraBridgeScript.swift:15-26). The bridge replies through `WKScriptMessageHandlerWithReply`. Every path in `call()` replies. Unknown methods get `"<method> is not implemented on iOS"` (StreamoraBridge.swift:128).

| # | Method | Options (type, default) | Native behavior (file:line) | Success reply | Error replies (exact strings) | Notes / findings |
|---|---|---|---|---|---|---|
| 1 | `capabilities` | none | 77-79 | `{engine:true, version:"", build:"", host:"duet"}` | none | version and build empty (BR-17) |
| 2 | `engineOpen` | `url` (string, required, `URL(string:)` only); `start` (double, 0); `audioLang`, `title`, `subtitle`, `poster` (string, ""); `audioDelay` (double, 0) | 80-99: closes old engine; `movieStarted(.engine)` before creating `VlcEngine`; sets `statusBarHidden`; calls `setAudioDelay` (96) | success after creation | "No playable link" (81); "No view to play in" (93) | no scheme check (BR-16); `start` into `Int` (BR-01); no visibility check (BR-05); does not close `classic` (BR-10) |
| 3 | `enginePlay` | none | 100-104: `movieStarted(.engine)` then `engine.play()` if engine exists | always | none | silent success with no engine (BR-14); movie focus from hidden stage (BR-05) |
| 4 | `enginePause` | none | 106 | always | none | silent success with no engine |
| 5 | `engineSeek` | `time` (double, **default 0**) | 107 → `VlcEngine.seek` 179-183 | always | none | missing `time` seeks to 0 (BR-12); huge `time` traps at 181 (BR-01) |
| 6 | `engineRate` | `rate` (double, default 1) | 108 | always | none | silent default (BR-12) |
| 7 | `engineVolume` | `volume` (double, default 1); `muted` (bool, default false) | 109 | always | none | silent default (BR-12) |
| 8 | `engineAudio` | `id` (int32, **default -1**) | 110 | always | none | `-1` meaning not traced (`setAudio`) |
| 9 | `engineSub` | `id` (int32, default -1) | 111 | always | none | as #8 |
| 10 | `engineMeta` | `title`, `subtitle`, `poster` (string, "") | 112-114 → `setMeta` 90-107 | always | none | poster fetched for any scheme, no cap (BR-16) |
| 11 | `engineAudioDelay` | `seconds` (double, default 0) | 115 → `setAudioDelay` 173 | always | none | `Int(seconds*1e6)` traps for huge or non-finite (BR-01) |
| 12 | `engineClose` | none | 116-118 → `closeEngine` 132-138 | always | none | silent success with no engine; closing engine does not emit `closed` (BR-17) |
| 13 | `play` | `url` (string, required, `URL(string:)`); `title`, `subtitle`, `audioLang`, `subsLang` (string, ""); `start` (double, 0); `hasNext` (bool, false) | 119-120 → `play()` 140-158: `classic?.finish(notify:false)` (148); `movieStarted(.classic)` (149); presents VC (156-157) | on present completion (157) | "No playable link" (141); "No view to present from" (142) | present re-entry (BR-04); `start` into `Int` (BR-01); focus from hidden stage (BR-05) |
| 14 | `extras` | `subs` (array via `o.subs()`, url validated only by `URL(string:)`); `intro`, `outro` (`range()`: two numbers, `y > x`, no finiteness or bound) | 121-123 → `classic?.setExtras` (no-op if no classic) | always | none | `range()` allows infinity and huge values (BR-01) |
| 15 | `close` | none | 124-126 → `classic?.finish(notify:false)` | always | none | silent success with no classic |

Bridge-side message kinds (`WKScriptMessageHandlerWithReply`, `didReceive` 25-42):
- Non-dictionary body or non-main frame: `reply(nil, "Bad message")` (28). Subframe rejection is correct (see §4).
- `kind:'call'` → `call()`.
- `kind:'media'` with `active` (bool) → `DuetMedia.movieStarted(.web)` / `movieStopped(.web)`, `reply(nil,nil)` (36-39). Sent only from the shim's `<video>` tracking (StreamoraBridgeScript.swift:42-52).
- Anything else: `reply(nil, "Unknown message")` (40).

Engine error strings that surface to the web via events: `"The stream stopped."`, `"This file couldn't be played."` (VlcEngine.swift:241).

### 2.2 Native → web events (`window.__duet.emit(event, data)`)

Delivery: `StreamoraBridge.emit` (45-47) calls `webView.callAsyncJavaScript("window.__duet && window.__duet.emit(e, d)", arguments: ["e": event, "d": data], in: nil, in: .page, completionHandler: nil)`. Sends are hopped to main via `sender()` (65-73). Each listener is wrapped in try/catch (StreamoraBridgeScript.swift:27-33); the native side never learns of listener errors (BR-14).

| Event | Sent from (file:line) | Trigger / cadence | Data |
|---|---|---|---|
| `engine` | VlcEngine.swift:244 | `tick()` every 0.25 s while open (~4/s per comment at :14) | `time`, `duration`, `playing`, `paused`, `buffering`, `rate`, `width`, `height`, `ended?` (true when `.ended` or near-end stop), `error?` |
| `tracks` | VlcEngine.swift:261 | on key change (checked every tick) | `audio:[{id,name}]`, `subs:[{id,name}]`, `audioId`, `subId` |
| `remote` | VlcEngine.swift:150, 160, 169 | lock-screen/remote command | `action` ∈ `play`/`pause`/`seek`; `time` for seek |
| `metadata` | StreamoraPlayerViewController.swift:170 | once per duration | `duration` |
| `progress` | StreamoraPlayerViewController.swift:195 | every 5 s from `report()` | `position`, `duration`, `paused` |
| `closed` | StreamoraPlayerViewController.swift:213 | `finish()` when `notify` | `position`, `duration`, `ended`, `error?` (classic only; engine has none, BR-17) |
| `next` | StreamoraPlayerViewController.swift:463 | `tapNext` | `{}` |

### 2.3 Capacitor shim surface (StreamoraBridgeScript.swift)

- `window.Capacitor` (34-40): `platform:'ios'`, `isNative:true`, `duet:true`, `getPlatform()`, `isNativePlatform()` → true, `isPluginAvailable(name)` → `name === 'StreamoraPlayer'`, `Plugins.StreamoraPlayer`.
- `Plugins.StreamoraPlayer` is a Proxy (15-26). Any property name except `then`/`toJSON` returns a function that posts a call. So existence-based feature detection always passes. This is a property of the contract, not a web bug. The web should use `isPluginAvailable` or call results.
- `addListener(name, fn)` (18-22) stores `fn` and returns a Promise of `{remove()}`.
- `removeAllListeners` (23) clears local listeners only; native is not told.
- `window.__duet.emit(event, data)` (27-33): per-listener try/catch.

### 2.4 Lifecycle states

| Object | States | Transitions (file:line) |
|---|---|---|
| Stage page | not loaded → loaded (hidden or front) → reloaded or terminated | `loadIfNeeded` (switch to movies 210; prompt 156); `show` toggles `isHidden` (DuetCoordinator 270-279); `reload` = `tearDown` then load (StreamoraStageController 75); terminate = `tearDown` then reload (131). No teardown on page navigation (BR-06). |
| Engine | none → open (`engineOpen`, `movieStarted(.engine)`) → playing / paused / ended → closed | open 80-99; `enginePlay` 100-104; `pauseFromApp` 153; `ended` only sent (236-237), no close; close via `engineClose` (116-118) or `closeEngine` (132-138) which calls `movieStopped(.engine)` |
| Classic | none → presented (`play`) → finished → dismissed | `play` 140-158; `finish` 200-216 (`onFinish` → `movieStopped(.classic)`, `player.stop`, idle off, `closed`, `dismiss`); replaced by `play` (148) |
| Movie focus | `movieHasFocus` + `activeSources` set | `movieStarted` (30-45) pauses music, sets focus, clears Now Playing; `movieStopped` (47-57) releases after 1.5 s when the set empties; `musicTakesFocus` (60-66) pauses movies and returns focus; `musicStartedPlaying` (69-74); `giveFocusToMusic` (76-93) does not clear `activeSources` |

---

## 3. Findings

Each finding: ID, severity, confidence, location, trigger, impact, fix, dependencies, validation.

### BR-01 — P1 — confirmed static defect
**Bridge-supplied numbers reach unchecked `Int`/`Int32` conversions; a finite huge value traps the app.**
- Locations:
  - VlcEngine.swift:181 `Int32(max(0, t) * 1000)` (seek; reached from `engineSeek` StreamoraBridge.swift:107, from the remote seek at VlcEngine.swift:169, and from `changePlaybackPosition`).
  - VlcEngine.swift:173 `Int(seconds * 1_000_000)` (`setAudioDelay`; from `engineAudioDelay` :115 and `engineOpen` audioDelay :96).
  - VlcEngine.swift:76 `Int(start)`, guarded only by `start > 1`, so `+∞` passes (`start` from StreamoraBridge.swift:86).
  - StreamoraPlayerViewController.swift:119 `Int(opts.start)` (from `play` StreamoraBridge.swift:145).
  - StreamoraPlayerViewController.swift:287 `Int32(t * 1000)` (tapSkip). `t` comes from `range()` (StreamoraBridge.swift:178-182), which checks only `y > x`.
- Trigger: from the page, `engineSeek` with `{time: 1e300}`; or `play` with `{start: 1e300}`; or `extras` with `{intro: [0, 1e300]}` followed by tapping Skip Intro. Finite values are enough; no WebKit detail is needed.
- Impact: Swift runtime trap, so the app crashes while a movie is open. Reachable from any main-frame document that receives the shim (BR-07).
- Fix: add a pure helper, for example `MediaNumber.milliseconds(_:maxSeconds:) -> Int32?` that requires `isFinite`, `0 ≤ s ≤ 2_000_000` (this keeps `s*1000` below `Int32.max`), and `MediaNumber.audioDelayMicros` for `|s| ≤ 1_000`. Use it at the sites above. Make `range()` require finite values, `0 ≤ x < y ≤ 2_000_000`, and reply an error otherwise. Reject NaN explicitly; `max(0, NaN)` returns 0 in Swift, which hides the bad input.
- Dependencies: BR-12 (argument validation), BR-07 (who may call).
- Validation: CI build. Add a test target (none exists) covering NaN, ±∞, `1e300`, `2.2e9`. On a debug build, in the Web Inspector console (page world): `window.webkit.messageHandlers.duet.postMessage({kind:'call', method:'engineSeek', options:{time:1e300}})` must return an error, not crash. The trap semantics are from Swift language knowledge (Apple doc fetch returned no body, §8).

### BR-02 — P1 — confirmed static defect
**Closing the classic player while its track sheet is up dismisses only the sheet; the player stays on screen, stopped.**
- Locations: StreamoraPlayerViewController.swift:518-531 (`UIAlertController` `.actionSheet` presented with `present(sheet, animated: true)` on the player itself, :531). `finish()` (200-216) ends with `dismiss(animated: true)` (:215). Callers: tick end/error (:179, :182, :185), bridge `play` re-entry (StreamoraBridge.swift:148), bridge `close` (:124-126), `tearDown` (:60) and reload.
- Trigger: open the audio or subtitle menu, then the movie reaches its end or errors, or the page sends `play` or `close`, while the sheet is still up.
- Path: `finish()` runs once (`finished = true`, `onFinish` → `movieStopped(.classic)`, `player.stop()`, idle off, `closed` sent). Then `dismiss` removes the sheet, which is the player's `presentedViewController`. The player stays presented.
- Impact: a stopped full-screen player stays up. `tapClose` (:446) calls `finish()`, which is guarded by `finished` (:201), so it does nothing. The user is stuck until the page sends a new `play`. The page has already been told `closed`, so the web and the screen disagree. Music focus was already returned.
- Fix: dismiss from the presenter, after checking `!isBeingDismissed`: `(presentingViewController ?? self).dismiss(animated: true)`. Alternatively dismiss `presentedViewController` first (`animated: false`) and dismiss self in its completion. Keep `finish()` idempotent.
- Dependencies: BR-04 (same dismissal chain), BR-10.
- Validation: device: start a movie, open the audio menu, let the movie end with the menu up. The player must disappear and Knight Music must get focus. Debug build: log `presentedViewController` inside `finish()`. The UIKit semantics that `dismiss` acts on `presentedViewController` come from UIKit knowledge; the doc fetch returned title only (§8).

### BR-03 — P2 — confirmed static defect
**JS alert/confirm/prompt from the hidden stage is presented on a hidden window; the user never sees it and the page waits.**
- Locations: StreamoraStageController.swift:151-175 (three delegates, `title: nil`); :178-183 `presentDialog`, whose only window check is `view.window != nil` (:181). The stage window is kept hidden while Knight Music is in front (DuetCoordinator.swift:270-279); the page loads and runs regardless (`loadIfNeeded` :156 and :210).
- Trigger: Knight Music is in front (stage hidden) and the page calls `alert()`, `confirm()` or `prompt()` (its own timer, error path, sign-in notice).
- Impact: `view.window` remains non-nil while its window is hidden (UIKit keeps the hierarchy attached; runtime to confirm). The alert is presented on a hidden window. WebKit waits for the completion handler, so the page script stalls. When the user switches to Streamora, a stale dialog appears.
- Fix: `guard let window = view.window, !window.isHidden, window.isKeyWindow else { return fallback() }`. Keep the `UIAlertController` fallback. The fallback answers immediately (`false` for confirm, `nil` for prompt).
- Dependencies: DuetCoordinator should expose stage visibility (BR-05 uses the same).
- Validation: debug build, Knight Music in front, run `alert('x')` in the stage page from Web Inspector. It must return at once with no hidden alert. Switch to Streamora: no stale dialog.

### BR-04 — P2 — hypothesis needing runtime (static basis confirmed)
**`play` re-entry during classic dismissal: focus is recorded before the present and the reply comes only on present completion. A dropped present leaves `.classic` focus with no player.**
- Locations: StreamoraBridge.swift:148 (`finish(notify:false)`), :149 (`movieStarted(.classic)` before any present), :156 (top walk skips `isBeingDismissed`, so `top` falls back to the stage while the old player is still animating out), :157 (reply only in present completion). StreamoraPlayerViewController.swift:200-216.
- Trigger: `tapNext` (StreamoraPlayerViewController.swift:463-464: `send("next")`, then `finish(notify:false)`). The page answers with `play` for the next episode inside the dismissal animation (~0.35 s).
- Impact: (a) If UIKit drops a present that runs during a dismissal, the completion never runs. The JS promise for `play` does not settle on that path. Hang versus rejection is WebKit-defined. (b) `movieStarted(.classic)` already set focus with no VC left to call `onFinish`. `activeSources` keeps `.classic`, `movieHasFocus` stays true, music's remote commands fail (RemoteCommands.swift:17-20), and `hasMovie` stays true. Switching to Knight Music does not clear `activeSources` (DuetMedia.swift:76-93).
- Fix: wait for the old player's dismissal completion before presenting (`finish(notify:, completion:)`). Move `movieStarted(.classic)` into the present completion. If present fails, call `movieStopped(.classic)` and reply an error.
- Dependencies: BR-02.
- Validation: debug build, send two `play` calls, the second from `next`. Check the `duet: movie has focus` logs and the `activeSources` state, and confirm the reply arrives. Cannot be checked on Linux.

### BR-05 — P2 — hypothesis needing runtime (static path confirmed)
**A hidden stage page can start a movie and take movie focus while Knight Music is in front.**
- Locations: StreamoraBridge.swift:25-42 (no visibility or foreground check); :100-104 (`enginePlay` → `movieStarted(.engine)`); :80-99 (`engineOpen`); :140-158 (`play` → `movieStarted(.classic)` at :149); StreamoraBridgeScript.swift:42-52 (`media active:true` from any audible `<video>`); DuetMedia.swift:30-45 (pauses music, takes lock screen). StreamoraStageController.swift:26-36 sets `mediaTypesRequiringUserActionForPlayback = []`.
- Trigger: Knight Music playing; the hidden stage page starts an audible `<video>` or the engine/classic player (its own timer, autoplay, or push).
- Impact: music is paused and the lock screen is taken while the user is in Knight Music, with no UI explaining why. Intermission later resumes music. The movie plays invisibly on the hidden stage.
- Fix: the bridge checks "stage is front" (DuetCoordinator `world == .movies`). When not front, `play`/`engineOpen`/`enginePlay` reply an error, and `media active:true` pauses the media instead of calling `movieStarted`. Do not rely on `mediaTypesRequiringUserActionForPlayback`, which does not gate native-initiated calls.
- Dependencies: DuetCoordinator exposing stage visibility; BR-06.
- Validation: debug build. Switch to Music, call `engineOpen` from Web Inspector; expect an error reply and no pause of music.

### BR-06 — P2 — confirmed static defect
**No teardown on page-initiated navigation; VLC, the transparent web view, the hidden status bar and movie focus survive into the next document.**
- Locations: StreamoraStageController.swift:67-90 (`tearDown` only in reload at :75, the clear path at :85, and process terminate at :131 — per earlier trace); :118-134 (didFail, didFinish, terminate; no `didCommit` hook). StreamoraBridge.swift:59-63 `tearDown`. VlcEngine.swift:40-86 inserts the host below the web view and makes the web view transparent.
- Trigger: the Streamora page does a full-document navigation to another same-host page (passes `decidePolicyFor` at :94-110) while an engine is open and the page has not sent `engineClose`.
- Impact: VLC stays behind the transparent web view under the new document. Lock-screen commands act on the old engine. The status bar stays hidden (`engineOpen` sets `statusBarHidden = true`). `movieHasFocus` stays set, so music's lock-screen commands stay blocked. The new document knows nothing about the engine.
- Fix: implement `webView(_:didCommit:)` for main-frame navigations and call `bridge.tearDown()`. Also add a page generation id so messages from an older document are rejected.
- Dependencies: BR-07, BR-09.
- Validation: needs to know whether the web app ever does full-page navigations (unknown, §9). Device: open an engine, trigger a same-host navigation from a debug link, check overlay and lock screen.

### BR-07 — P2 — confirmed static defect (exploit path: hypothesis)
**The bridge trusts any main-frame document; the navigation allow-list is host-only and scheme-agnostic.**
- Locations: StreamoraBridge.swift:25-28 (`guard message.frameInfo.isMainFrame`, no `securityOrigin` check). StreamoraStageController.swift:94-110 (`about`/`data`/`blob` allowed for all main-frame navigations; host-only compare at :104, `url.host == Self.home.host`; the scheme is never checked). StreamoraStageController.swift:26-36 (shim `forMainFrameOnly: true` in this content controller). project.yml:104-106 (ATS `NSAllowsArbitraryLoads: true` on the main app target; the broadcast extension also has it at :143-145).
- Trigger: (a) the page navigates to `data:`, `blob:` or `about:` (allowed), and the resulting main-frame document receives the shim; (b) `http://streamora-5w5.pages.dev/…` (same host, plain http) passes :104, and ATS does not block it. An attacker who can force that load on a hostile network could inject script. The first load is https, so (b) needs a navigation to http.
- Impact: any main-frame document that gets past navigation policy can drive VLC with arbitrary URLs (`play`, `engineOpen`, BR-16), take movie focus (BR-05), and read or change media state. The bridge cannot tell the first-party page from another document.
- Fix: allow main-frame navigations only for `https` + the home host; cancel the rest. In the bridge, check `message.frameInfo.securityOrigin` (scheme, host, port) against the home origin and reply `"Not allowed"` otherwise. Keep the `about`/`data`/`blob` allowance for subframes only. The ATS exception is app-wide; the LAN Navidrome connections are a dependency, so scope it only if the Navidrome setup allows.
- Dependencies: BR-06, BR-16, BR-21.
- Validation: debug build. In Web Inspector, `location = 'data:text/html,…'` must be blocked after the fix, and a data-origin frame must get `"Not allowed"`. The `WKFrameInfo.securityOrigin` API and its fields must be confirmed against the SDK header (doc fetch failed, §8).

### BR-08 — P2 — confirmed static defect
**The stage page is inspectable in release builds.**
- Location: StreamoraStageController.swift:48 `web.isInspectable = true`.
- Trigger: any Mac that the phone is paired with attaches Web Inspector while the app runs.
- Impact: an attached inspector can read the Streamora page's DOM, JavaScript, storage and cookies (session data).
- Fix: `#if DEBUG web.isInspectable = true #endif`.
- Dependencies: none. BR-03's validation needs a debug build.
- Validation: release build on device; the Safari Develop menu must not list the stage page.

### BR-09 — P2 — confirmed static defect (device effect: runtime)
**The idle timer is held from engine open until engine close, whether the movie is playing, paused, ended or parked. It is one global flag.**
- Locations: VlcEngine.swift:71 (set at init), :208 (cleared only in `close()`); StreamoraPlayerViewController.swift:128 (set), :209 (cleared in `finish()`). `pauseFromApp` (VlcEngine.swift:153) only pauses. `musicTakesFocus` (DuetMedia.swift:60-66) does not close the engine. Engine `ended` (:236-237) does not close.
- Trigger: open an engine movie, pause it, switch to Knight Music. Or let the engine reach `ended` and leave the page open.
- Impact: the screen does not auto-lock while the engine is open, until the page calls `engineClose` or the app backgrounds. Both players share the flag, so closing one clears it for the other (BR-10).
- Fix: an idle lease driven by playing state. Set `isIdleTimerDisabled = isPlaying && movieOnScreen`, updated on play, pause, ended and close, with one helper that counts owners for both players.
- Dependencies: BR-10.
- Validation: device: pause, switch to Knight Music, wait past the auto-lock interval; the screen must lock.

### BR-10 — P2 — confirmed static defect
**The engine and the classic player can run at once; neither closes the other.**
- Locations: StreamoraBridge.swift:80-99 (`engineOpen` closes only the old engine; does not finish `classic`); :140-158 (`play` finishes only `classic`, not the engine). DuetMedia.swift:30-45 (both sources enter one set; VlcEngine owns the lock screen). Shared idle flag (BR-09).
- Trigger: start a classic movie with `play`, then `engineOpen` from the page (or the reverse). Both VLC instances play. The engine view sits below the stage web view, and the classic player covers it.
- Impact: double audio. One player's close clears the idle flag for the other. Lock screen belongs to the engine only. Both set `.moviePlayback` (BR-19).
- Fix: one active movie. `engineOpen` finishes `classic` (`notify:false`), and `play` closes the engine via `closeEngine`. Longer term, a single `MovieSession` owner (AE-1).
- Dependencies: BR-02, BR-09, BR-11.
- Validation: device: classic open, then `engineOpen` from Web Inspector (debug build). Expect one audio source.

### BR-11 — P2 — confirmed static defect
**The classic player has no lock-screen info or remote commands, and music's commands fail while it plays.**
- Locations: DuetMedia.swift:40-43 (`movieStarted` clears Now Playing and disables next/prev). StreamoraPlayerViewController.swift: no `MPNowPlayingInfoCenter` or `MPRemoteCommandCenter` code (grep found none in Streamora). StreamoraBridge.swift:22 `reclaimMovie` calls only `engine?.reclaimLockScreen()`. RemoteCommands.swift:17-20 fails commands while `movieHasFocus`.
- Trigger: any `play` (classic) movie; lock the screen, or use headphone or Control Center controls.
- Impact: lock screen shows no title; play, pause and seek fail silently. Music's own controls fail for the whole movie.
- Fix: move the lock-screen block from VlcEngine.swift:88-171 into a shared `MovieLockScreen` used by both players. The classic player needs a poster (`play` has none) and title/subtitle, which it already receives.
- Dependencies: BR-10, BR-20.
- Validation: device: classic movie; the lock screen shows the title, and pause from the lock screen works.

### BR-12 — P2 — confirmed static defect
**Missing arguments silently become defaults, and at least one default is destructive.**
- Locations: StreamoraBridge.swift:107 `engineSeek` `o.double("time") ?? 0` (seeks to 0); :108 rate default 1; :109 volume default 1, `muted` default false; :110-111 `id` default -1; :115 `seconds` default 0; :96 `engineOpen` audioDelay default 0; :145 `play` start default 0. All reply success.
- Trigger: a call with a misspelled or missing key (e.g. `{tme: 300}`), or a value the `NSNumber` read rejects.
- Impact: a seek to zero restarts the movie silently, and the page gets success back. Whether `-1` means "no change" or "disable track" depends on `setAudio`/`setSub`, which were not traced.
- Fix: for required fields, `guard let t = o.double("time") else { return reply(nil, "engineSeek needs time") }`. Keep defaults only where the contract says so, and write the contract down once (AE-2).
- Dependencies: BR-01, BR-14.
- Validation: debug build, post `{method:'engineSeek', options:{}}`; expect an error reply. CI build.

### BR-13 — P3 — hypothesis needing runtime
**Focus release depends on web behavior: engine `ended` and `<video>` pause do not release movie focus by themselves.**
- Locations: VlcEngine.swift:236-237 (`ended` sent, no close or release); StreamoraBridgeScript.swift:42-52 (`active:false` on `ended`, hash change and pagehide; not on pause); DuetMedia.swift:47-57 (release only when the set empties).
- Trigger: the movie ends or is paused, and the page never calls `engineClose` or sends `active:false`.
- Impact: music's lock-screen commands fail (`movieHasFocus` stays true), and `hasMovie` stays true (the prompt then says "Pauses the movie"). Keeping focus while paused is intentional for the engine; keeping it after the end is probably not.
- Fix: on engine `ended`, release after a short grace period, the same debounce as `movieStopped`, unless the page reopens. Write the pause semantics into the contract.
- Dependencies: web behavior (unknown, §9).
- Validation: device: let a movie end, then check music's lock-screen controls within a few seconds.

### BR-14 — P3 — confirmed static defect
**Bridge errors and no-op engine calls are never logged; the `callAsyncJavaScript` completions are discarded.**
- Locations: StreamoraBridge.swift:28, 40, 93, 128 (error replies, no `Log`); :106-118 (engine calls reply success with no engine); :45-47 (`completionHandler: nil`). In Streamora, `Log.app.error` appears only at StreamoraStageController.swift:121 and :130.
- Trigger: any error path above, or a JS error in a listener (caught at StreamoraBridgeScript.swift:27-33, never reaches native).
- Impact: silent failures. CLAUDE.md requires errors to reach `Log` and the user, not be swallowed.
- Fix: `Log.app.error` on error replies and in the `callAsyncJavaScript` completion. For engine calls with no engine, reply an error such as "No movie is open". This changes success semantics, so coordinate with the web (BR-12).
- Dependencies: web contract.
- Validation: CI build. Device: Console filtered on subsystem `com.knightabdo.knightmusic`.

### BR-15 — P3 — confirmed static defect
**JS dialogs have no origin label.**
- Locations: StreamoraStageController.swift:153, 160, 168 (`title: nil`; the `frame` argument is unused).
- Trigger: any frame in the stage calls `alert`, `confirm` or `prompt`.
- Impact: the user can't tell which origin asked. Combined with BR-07, a non-first-party frame could ask for input under Streamora's name. Low likelihood today.
- Fix: derive a title from `frame.securityOrigin.host` (or `frame.request.url?.host`), and cap prompt text length.
- Validation: debug build; an alert from a subframe shows the host label.

### BR-16 — P3 — confirmed static defect
**Media and poster URLs accept any scheme; the poster fetch has no timeout or size cap.**
- Locations: StreamoraBridge.swift:81 (`engineOpen` url, `URL(string:)` only), :141 (`play` url only). VlcEngine.swift:95-103 (poster `URLSession.shared.dataTask` for any scheme; no size cap; `UIImage(data:)` on any data).
- Trigger: `play` with `file:///…`, or a huge poster URL, or a LAN-address poster (ATS local networking is allowed, project.yml:106).
- Impact: `file:` playback of local files; the app sends requests to arbitrary hosts; large images consume memory.
- Fix: allow `https` (and the home host) only for `play`, `engineOpen` and poster. Set a 10 s `timeoutInterval`, check `Content-Length`, and cap at about 5 MB.
- Dependencies: BR-07.
- Validation: CI build; debug: `play` with `file://` must be rejected.

### BR-17 — P3 — confirmed static defect (contract drift)
**The contract text and the code disagree in places.**
- Locations: VlcEngine.swift:14 comment lists the `engine` fields without `paused`, but the data at :230-234 includes it. The engine emits no `closed` event (classic does, StreamoraPlayerViewController.swift:213). `capabilities` returns `version: ""` and `build: ""` (StreamoraBridge.swift:77-79).
- Impact: the web cannot rely on a version or an engine close event. This is the drift risk CLAUDE.md warns about.
- Fix: update the comment; return a real version (e.g. `"1"`); send `closed` from the engine, or document the asymmetry. Keep one contract table (AE-2).
- Validation: web-side check (unknown, §9).

### BR-18 — P3 — hypothesis needing runtime
**`movieHasFocus` and `VlcEngine.done` are read from remote-command handlers without synchronization.**
- Locations: DuetMedia.swift:13 (`nonisolated(unsafe) static var`); written on main at :35 and :78; VlcEngine.swift:128 (handler reads `self.done` and `DuetMedia.movieHasFocus`); RemoteCommands.swift:17-20 (same pattern).
- Trigger: a remote command is delivered on a non-main thread while focus flips on main. The handler thread is unverified (§8).
- Impact: a stale or torn read accepts or refuses a command at the wrong moment. Swift 6 strict concurrency would reject this; Swift 5 mode accepts it. Low practical risk for a Bool.
- Fix: protect with `OSAllocatedUnfairLock` or `Atomic`, or hop to the main actor inside the handler and decide there.
- Validation: CI with Thread Sanitizer enabled for the scheme (`-enableThreadSanitizer YES`).

### BR-19 — P3 — confirmed static defect
**The movie path sets `.moviePlayback` and never restores `.default`.**
- Locations: VlcEngine.swift:69 (`setCategory(.playback, mode: .moviePlayback)`); StreamoraPlayerViewController.swift:88-89 (same); AudioSessionController.swift:34-42 (music `activate()` sets `.playback` / `.default`).
- Session check (advisor item 4): `PlayerEngine.resume()` (346-349) does call `audioSession.activate()`, which resets the mode to `.default`. So resuming music restores it. The gap is any path that starts music without calling `activate()`, and the case where Intermission is off and nothing resumes music.
- Trigger: a movie ends and music does not go through `resume()`.
- Impact: the session stays in movie mode after the movie. Low impact (system audio processing and route defaults).
- Fix: call `AudioSessionController.activate()` in `DuetMedia.giveFocusToMusic` unconditionally.
- Validation: device: movie ends with Intermission off; play music; check the session mode in a debug log.

### BR-20 — P3 — confirmed static defect (maintainability)
**Two player implementations duplicate VLC setup, state handling and lock-screen logic.**
- Locations: VlcEngine.swift:40-86 vs StreamoraPlayerViewController.swift:84-131 (media options: network-caching, start-time, sub-language, audio-language); tick loops VlcEngine.swift:219-249 vs classic :152-190. Drift is already visible: the engine sends `paused`/`buffering`, the classic sends `progress`/`metadata`/`closed`.
- Fix: one shared `VLCMovieCore` (options builder, time/state model, lock screen) used by both players.
- Validation: after the refactor, CI build and a device playback smoke test.

### BR-21 — P3 — hypothesis needing runtime
**Stage navigation hands non-web URLs to the system, including the app's own URL scheme.**
- Locations: StreamoraStageController.swift:108-109 (`decisionHandler(.cancel)`, then `UIApplication.shared.open(url)` for any URL that isn't local or home); :112-116 (`createWebViewWith` opens externally); project.yml:82-85 (`knightmusic` URL scheme). AppActionRouter's URL handling was not traced in this audit.
- Trigger: the page links or navigates to `knightmusic://…` (or `tel:`, `sms:`, another app's scheme). `decidePolicyFor` does not require `navigationType == .linkActivated`, so no user gesture is checked.
- Impact: if the app's URL handler runs queue or playback actions from web-supplied URLs, the page can trigger app actions. Unverified.
- Fix: open only `https` links to other sites, and only for `.linkActivated`. Refuse the app's own scheme and any other scheme.
- Validation: trace AppActionRouter's URL handling (not done) and test a debug link.

### BR-22 — P3 — confirmed static defect (low likelihood)
**Two more unchecked `Int32`/`Int` conversions, not bridge-fed.**
- Locations: StreamoraPlayerViewController.swift:470 `Int32(Double(slider.value) * duration * 1000)` (scrub; bounded by the UI slider and VLC's duration); :536 `Int(s)` (time formatting; traps on NaN or infinity).
- Trigger: a non-finite duration, a duration above about 2.1e6 s, or a NaN position reaching the formatter.
- Fix: the same `MediaNumber` helper (BR-01).
- Validation: unit test of the formatter with NaN and infinity.

---

## 4. Checked and cleared (no finding filed)

- **Subframe access to the bridge.** StreamoraBridge.swift:27 rejects non-main frames. Correct.
- **Engine setters after close, and the nil-webView branch at StreamoraBridge.swift:84.** Unreachable as traced. Not filed.
- **Proxy callable for any property (StreamoraBridgeScript.swift:15-26).** A property of the contract, not a defect. Feature detection should use `isPluginAvailable` (correct at :34-40) or call results.
- **Shake returns to Knight Music while Streamora is open (advisor item 2).** `UIWindow.motionEnded` (LookEffects.swift:80-87) posts the notification, and RootView receives it (:28-30). `DuetHUDWindow` never becomes key (DuetHUD.swift:7), so the key window is the stage (movies side) or the music window. The classic player is presented from the stage (StreamoraBridge.swift:156-157), so its responder chain ends at the stage window. A focused text field in an alert passes the shake to its chain first, which still ends at the window. Runtime check listed in §7.
- **Orientation (advisor item 3).** project.yml:113-121 allows landscape on iPhone (both sides) and all four on iPad. StreamoraPlayerViewController.swift:78-80 sets allButUpsideDown (iPhone) and all (iPad). The stage has no override. No defect.
- **Stale movie metadata after focus returns to music (advisor item 4).** `VlcEngine.updateNowPlaying` returns early unless `movieHasFocus` (VlcEngine.swift:110). `NowPlayingCenter.republish` clears info when there is no current song (NowPlayingCenter.swift:123-129) and is guarded by `movieHasFocus` (:124). `movieStarted` clears Now Playing (DuetMedia.swift:40). No stale movie metadata found.
- **Music resume re-activating the session (advisor item 4).** See BR-19: `resume()` calls `activate()`.
- **Volume clamp (VlcEngine.swift:187).** Clamped before the `Int32` conversion; no trap path found.
- **Idle-timer set/clear inventory (advisor item 1).** Set at VlcEngine.swift:71 and StreamoraPlayerViewController.swift:128; cleared only at VlcEngine.swift:208 and StreamoraPlayerViewController.swift:209. Confirmed. Finding BR-09.

---

## 5. Stale notes vs current source

- In-repo notes (`HANDOFF.md`, `plan-youtube.md`, `docs/*.md`, `notes/*.md`, `tasks/*.md`): an earlier grep found no references to the bridge. Nothing stale to correct there.
- Project `CLAUDE.md`, Duet section: matches current source on names and levels. `DuetCoordinator` (`.normal+1` stage at DuetCoordinator.swift:81, `.normal+2` HUD at :95), `DuetMedia` `movieHasFocus` (DuetMedia.swift:13), `DuetHUDWindow` touch-through (DuetHUD.swift:9-18), the `Plugins.StreamoraPlayer` shim name (StreamoraBridgeScript.swift:34-40), and the file list.
- Not verifiable here: CLAUDE.md's "keep method/event names in sync with Streamora's web". The web side was not read. §2 is the list to sync against.
- Not relied on: any commit-based claim from earlier notes (for example, a commit hash that the web repo was said to have touched). That cannot be verified from this repo, so it is not used.
- Source comment drift (current source): VlcEngine.swift:14 (BR-17).

---

## 6. Enhancements

### Architecture
- **AE-1 One `MovieSession` owner.** One movie at a time, owning the VLC instance, idle lease, lock screen, focus source and audio mode. Replaces the engine/classic/web split. Addresses BR-04, BR-09, BR-10, BR-11.
- **AE-2 One contract module.** A Swift file with method names and option schemas (required, default, range), plus the matching JS table. Version in `capabilities` (BR-17), and the event list in §2.2.
- **AE-3 Page generation id.** Increment per navigation; reject messages from an older generation; tear down on `didCommit` (BR-06).
- **AE-4 Typed options with validation at the edge.** Replace `o.double(...) ?? 0` with typed decoding that rejects missing or out-of-range values (BR-01, BR-12).
- **AE-5 Event queue.** Coalesce `engine` events and log `callAsyncJavaScript` completion errors (BR-14).

### UX
- **UX-1 Dialogs.** Label the origin, and show dialogs only when the stage is front (BR-03, BR-15).
- **UX-2 Classic Close.** Close must work with the track menu open, and the menu must not strand the player (BR-02).
- **UX-3 Movie started from Music.** Refuse it (AE-3, BR-05) or show a short toast saying a movie started and music paused.
- **UX-4 Lock screen for the classic player** (BR-11).
- **UX-5 Movie open failures.** A `play`/`engineOpen` error reaches the web only; the user sees nothing native. Show a toast in Duet.

### Performance
- **PF-1 Engine event rate.** `engine` events go out every 0.25 s (VlcEngine.swift:244), and `sendTracks` rebuilds a key string every tick (:255-256). Send at 4 Hz while playing and about 1 Hz while paused. Compare track keys only on VLC track-change notifications.
- **PF-2 Stage in Music.** The stage `WKWebView` keeps running (JS timers, network) while Knight Music is in front. Consider `pauseAllMediaPlayback` on hide (media only), and measure the rest on device.
- **PF-3 Prompt preload.** `showPrompt` loads the Streamora page while Knight Music is in front (DuetCoordinator.swift:156). A cold network load on the first prompt. Acceptable trade-off; measure the cost.
- **PF-4 Poster cache.** No cache and no size cap (BR-16). Cache by URL and cap bytes.

---

## 7. Validation plan

- **CI (build only; no test target exists).** `ios.yml` runs `xcodebuild build` only. Add a unit-test target for `MediaNumber` and `range()` parsing (pure Swift, XcodeGen target). Run Thread Sanitizer for BR-18.
- **Debug device, Web Inspector page-world console** (debug build only, since BR-08 gates inspection): post crafted messages for BR-01 (`engineSeek` `1e300`), BR-12 (`engineSeek` with no `time`), BR-16 (`play` with `file://`), BR-04 (two `play` calls), BR-07 (`data:` frame).
- **Device checklist:**
  1. Classic movie, track menu open, movie ends (BR-02).
  2. Knight Music in front; page `alert()` (BR-03).
  3. Knight Music in front; `engineOpen` from the page (BR-05).
  4. Engine paused, switch to Music, wait past auto-lock (BR-09).
  5. Classic open, then `engineOpen` (BR-10).
  6. Classic lock screen: title, pause from the lock screen (BR-11).
  7. Shake to return while the classic player is up (checked by reading in §4; device confirms).
  8. Engine `ended`, then music's lock-screen controls (BR-13).
  9. Release build: no inspector entry for the stage (BR-08).

---

## 8. Official documentation status

Browsing was attempted on 2026-11-17 with WebFetch. The pages returned title-only content or an error, so **no Apple documentation is cited in this report**. Every framework claim is marked as unverified where it appears.

| URL attempted | Result on 2026-11-17 |
|---|---|
| https://developer.apple.com/documentation/uikit/uiviewcontroller/dismiss(animated:completion:) | title only |
| https://developer.apple.com/documentation/webkit/wkuidelegate/webview(_:runjavascriptalertpanelwithmessage:initiatedbyframe:completionhandler:) | title only |
| https://developer.apple.com/documentation/webkit/wknavigationdelegate/webview(_:didreceiveserverredirectforprovisionalnavigation:) | title only |
| https://developer.apple.com/documentation/webkit/wkframeinfo/securityorigin | title only |
| https://developer.apple.com/documentation/webkit/wkwebview/isinspectable | title only |
| https://developer.apple.com/documentation/webkit/wkscriptmessagehandlerwithreply | title only |
| https://developer.apple.com/documentation/swift/int32/init(_:) | HTTP 404 |

Claims that depend on these pages and are therefore unverified:
- `UIViewController.dismiss` acts on `presentedViewController` (BR-02, BR-04).
- JS dialog handlers must be called; behavior when not called (BR-03).
- Server redirects bypass `decidePolicyFor` (BR-07).
- `WKFrameInfo.securityOrigin` availability and fields (BR-07, BR-15).
- `isInspectable` default and availability (BR-08).
- `WKScriptMessageHandlerWithReply` behavior when the reply is never called (BR-04).
- Swift trap semantics for out-of-range or non-finite `Double`-to-integer conversion (BR-01, BR-22).

---

## 9. Coverage limitations

- **No compile, simulator or device run.** The host is Linux. Every result is static. Every runtime item is a hypothesis until a device run confirms it.
- **Web side not read.** The Streamora web app was not read. The external repo read at `~/Desktop/projects/streamora` was blocked by a permission prompt and not retried. Items that depend on web behavior (BR-06 navigations, BR-13 `engineClose` after `ended`, BR-14/BR-17 contract semantics, BR-16 http sources) remain open.
- **Apple documentation unavailable** (§8). Framework semantics are from knowledge and marked.
- **Partial traces.** AppActionRouter URL handling (BR-21) was not traced. RemoteCommands was read earlier in the audit, not re-read. `setAudio`/`setSub` semantics for `-1` (BR-12) were not traced. The `engineOpen` success path (StreamoraBridge.swift:97-99) was not re-read.
- **Generated plist.** Info.plist is generated by XcodeGen and is not in the repo. ATS is taken from project.yml:104-106.
- **No unit-test target.** CI builds only. Several findings can be settled only by adding tests or device runs.
- **Concurrency.** Swift 5 language mode. The Swift 6 checker was not run.
- **Not verified:** whether the stage's `WKWebView` runs JS while hidden at full rate; whether `view.window` stays non-nil when its window is hidden (BR-03); whether a present during dismissal is dropped (BR-04).
