# Duet / Streamora player contract analysis

## Scope and evidence boundary

Read-only trace across the local Streamora frontend checkout, Knight Music's embedded web shim, bridge, native players, window coordinator and shared audio focus. Frontend revision: `b5e5b102614912b620b54d0d092d4121d1c2169c` (2026-11-13, “Lock Streamora to two Google accounts”). The checkout is a local source snapshot; this does not prove that the currently deployed `streamora-5w5.pages.dev` serves this exact revision. Knight Music stage navigates to that deployed URL (`KnightMusic/Streamora/StreamoraStageController.swift:7-8`). No browser sign-in, live account, device test or source edit was used.

There are no applicable `AGENTS.md` or `CLAUDE.md` files in the Streamora checkout. Knight Music's `CLAUDE.md` describes the Duet architecture and says the bridge ports Streamora's plugin methods/events; source traces below verify those method/event details.

## Contract in one sequence

### Engine mode (current app path for MKV/non-MP4; also fallback from WebKit MP4)

1. Streamora `AppPlayer` asks `vlcEngineAvailable()`; that awaits `StreamoraPlayer.capabilities()` (1.5-second timeout) and checks only `engine` truthiness. If engine is supported and file is not `.mp4/.m4v`, it selects `vlc`; if WebKit MP4 fails, it switches `web` → `vlc` and passes last position (`streamora/js/player/native.js:29-44`, `streamora/js/player/vlc.js:6-15`).
2. `Player(engine='vlc')` instantiates `VlcVideo`, whose `open()` registers `engine`, `remote`, and `tracks` listeners *before* calling `engineOpen({url,start,audioLang,title,subtitle,poster,audioDelay})`; it fires media-like `play` and `waiting` events (`js/player/vlc.js:19-35,81-95`).
3. In Duet, the injected script replaces Capacitor globals with a proxy. `addListener` returns a resolved removable handle; every other property call posts `{kind:'call',method,options}` through WKWebView reply handler (`KnightMusic/Streamora/StreamoraBridgeScript.swift:13-40`). This maps to `StreamoraBridge.call`; `capabilities` returns `{engine:true,version:'',build:'',host:'duet'}` (`StreamoraBridge.swift:25-48,75-80`).
4. `engineOpen` closes any prior engine, marks movie focus active, creates `VlcEngine` using the WKWebView and URL, applies audio delay, hides status bar and resolves the plugin promise (`StreamoraBridge.swift:80-99`). `VlcEngine` inserts a noninteractive host view below WKWebView with constraints matching all four web view edges; then makes the web view and scroll background transparent so the native picture is visible behind page controls (`KnightMusic/Streamora/VlcEngine.swift:40-67`).
5. The native engine starts VLC immediately, sets playback audio session/idle timer, chooses start time and audio language; subtitles are disabled in VLC initially because JS draws its own online/parsed overlay (`VlcEngine.swift:69-85`). Every 250ms it emits `engine` timing/state and on change `tracks`; Now Playing/remote commands are active only while `DuetMedia.movieHasFocus` (`VlcEngine.swift:109-148,219-262`).
6. `VlcVideo.onEngine` turns these into HTML media-shaped events: duration → loadedmetadata; buffering → waiting; real motion → playing; `timeupdate` on each report; track/remote state updates; engine error → `error` + `onFatal`; `ended` → pause + ended (`js/player/vlc.js:115-145`). `player.js` uses those events for subtitle cue timing, progress, scrubber, UI, Trakt event emission, sleep/next episode (`js/player/player.js:158-165,201-209,233-255,257-271,446-464,475-508`).
7. `engineClose` closes/removes host, restores previous WKWebView opacity/background, clears status bar, and schedules movie focus release (`StreamoraBridge.swift:116-118,132-138`; `KnightMusic/Streamora/VlcEngine.swift:194-209`). The JS detach cleanup calls `engineClose` (`js/player/vlc.js:96-101`).

### Classic full-screen mode

1. If capabilities times out/reports no engine, or user selects classic, `AppPlayer` uses `NativePlayer` (`js/player/native.js:29-43`). It subscribes to `metadata`, `progress`, `next`, `closed` before invoking `play({url,title,subtitle,start,hasNext,audioLang,subsLang})` (`native.js:46-111`).
2. Bridge creates full-screen `StreamoraPlayerViewController`; VLC draws into its own view and UIKit overlay supplies close/play/seek/track/fill/skip controls (`StreamoraBridge.swift:140-158`; `StreamoraPlayerViewController.swift:25-49,84-130,302-383`). It emits `metadata` when duration becomes known, `progress` every 5 seconds and on app background; `next` on Next; `closed` on finish with `{position,duration,ended,error?}` (`StreamoraPlayerViewController.swift:152-190,192-215,447-464`).
3. JS uses progress to save resume state, emit `streamora:playback` when pause/play state changes and prefetch the next episode; `closed` finalizes progress and routes to next/back or reports error (`native.js:73-107`).
4. `extras({subs:[{label,lang,url}],intro:[start,end]?,outro:[start,end]?})` carries fetched online subs and skip ranges to native classic view (`native.js:115-120`; bridge `StreamoraBridge.swift:121-123`; view `StreamoraPlayerViewController.swift:218-240,264-282`).

### Web MP4 mode

The MP4 WebKit path does not invoke the Streamora plugin's `play` or `engineOpen`; the actual HTML `<video>` remains in the page. The shim's document capture listeners set Duet movie focus on an audible `playing` event and clear it on video `ended`, leaving `#/watch/`, or `pagehide` (`StreamoraBridgeScript.swift:42-53`). This is the only local focus signal for inline HTML video.

## Scenario coverage matrix

| Path/scenario | Code behavior | Assessment |
|---|---|---|
| Engine capability discovery | shim says engine true, empty version/build, host duet; web plugin only checks `engine` | Compatible; intentionally suppresses Streamora release prompt. It is not a version compatibility handshake. |
| Engine initialization failure | bad URL / missing web view rejected; failed VLC host creation stops movie source and restores status bar | Handled on promise failure; web Player routes `onFatal` back to source-selection/error flow. |
| Engine status/progress | 250ms native ticks feed simulated media events; time interpolation fills intervals | Present; high rate is ~4 notifications/sec plus tracks compare each tick. |
| Ended, user close, error | Engine exposes `ended`/`error` fields, JS turns into `ended` or fatal; classic emits `closed` with fields | Covered; event shapes differ by mode by design. |
| Seek and subtitles | Engine JS drives VLC seek, progress interpolated; parsed subtitle cues follow `currentTime`; classic gets online extras/native tracks | Covered on source, runtime subtitle sync remains device-dependent. |
| Remote commands | Native VLC acts then sends `remote {action,time?}` to page; page updates shadow state | Explicitly handled. Remote seek updates VLC and page's seek target. |
| App switch to music during engine/classic | `musicTakesFocus` pauses movie, then music may resume; movie remains mounted/paused; returning does not auto-resume movie | Intended Intermission model. User can press movie play, which retakes focus. |
| App switch to music during web MP4 | pause calls WKWebView pauseAllMediaPlayback, but shim sends no inactive event on pause | Source-proven stale `.web` active source risk; see finding 1. |
| Mute/volume changes during web MP4 | only initial `playing` checks audibility; no volumechange listener | Source-proven focus mismatch when muted-at-start then unmuted, or active playback muted. See finding 1. |
| Multiple media elements | one boolean `watching`, but ended from any HTML video calls stop | No per-element/count ownership; overlapping elements can release focus incorrectly. See finding 2. |
| Background / return | classic reports one progress snapshot on background; engine relies on audio session/timer; bridge web tracker does not listen visibility changes | Resume/progress persistence differs between modes; exact WebKit/VLC background behavior is runtime-dependent. |
| Stage hide/show | separate `.normal+1` Streamora window hidden/shown above music `.normal`; VLC engine remains attached and transparency state persists while hidden | Window state is retained. Focus is paused before switching to music; page lifecycle does not inherently reset. |
| Reload/website-data clear/process termination | Bridge tears down native players before reload/clear; stage status bar reset; process termination tears down then reloads | Explicit cleanup exists. |
| Overlap engine/classic/web focus sources | `DuetMedia.activeSources` is a set; focus releases only when set empty; engine/classic have close callbacks, web depends on injected script | Robust for balanced events; web's incomplete stop signaling can strand the set. |
| Frontend/native version drift | local frontend revision is newer than Native code copy marker; copied Swift source matches upstream base with Duet additions/adaptations | Contract differs mainly due to injected bridge, not demonstrated incompatibility. Deployed site revision is unverified. |

## Findings

### 1. Web MP4 pause and audible-state transitions do not clear/set Duet movie focus

**Call path and trigger.** Inline MP4 enters WebKit as `engine='web'` through `AppPlayer` (`streamora/js/player/native.js:34-43`). The document capture handler posts `media active=true` only on `playing` when `!muted && volume>0` (`KnightMusic/Streamora/StreamoraBridgeScript.swift:42-49`). The bridge maps true/false to `DuetMedia.movieStarted(.web)` / `.movieStopped(.web)` (`StreamoraBridge.swift:25-38`). On switching to music, `pauseEverything` calls `webView.pauseAllMediaPlayback()` but does not call `movieStopped(.web)` (`StreamoraBridge.swift:51-56`); the page shim listens only to `ended`, watch-route hashchange and pagehide (`StreamoraBridgeScript.swift:50-52`). There is no `pause`, `volumechange`, or `visibilitychange` handler.

**Failure order.** Audible video plays → `.web` inserted in `activeSources`, `movieHasFocus=true`, music pauses → user switches to Knight Music → web video is paused, focus is explicitly given to music (`DuetMedia.swift:59-66,76-92`) but `.web` remains in `activeSources` → later another source starts/stops (engine/classic) → its removal leaves `.web` nonempty, so debounced music release never runs (`DuetMedia.swift:47-57`). Separately, a muted-at-start video emits no active signal; unmuting a playing element emits `volumechange`, not `playing`, so music may continue underneath audible video. Muting an active video similarly never clears focus.

**Already handled.** Explicit `musicTakesFocus` immediately pauses web playback and returns lock screen to music. `tearDown()` calls `movieStopped(.web)`, and normal ended/non-watch route/pagehide sends false. That handles those exits, not ordinary pause/mute/volume changes.

**Confidence:** High for missing event paths and unbalanced source set. Whether `pauseAllMediaPlayback` dispatches DOM `pause` is not needed to prove the gap because no pause listener exists; exact native event ordering still depends on WebKit.

**Fix design.** Replace global `watching` boolean with a `Set<HTMLMediaElement>` or one elected active element; install capture listeners for `playing`, `pause`, `ended`, and `volumechange`. Recompute audibility from all connected video elements on every event and send a deduplicated `active` value. On visibility/pagehide and hash changes, recompute/clear; make the bridge idempotent for duplicate state and clear web source on teardown. Avoid reporting muted elements as active, but reconcile when they become audible.

**Failure-injection test.** In a WKWebView harness, play an audible HTML video, switch focus and invoke `pauseAllMediaPlayback`, then start/stop an engine movie. Assert source set returns empty and music focus release runs. Also start muted, then unmute; start audible then mute; pause/resume; overlap two videos and end one while the other continues. Assert focus follows actual aggregate audible playback.

### 2. Web focus aggregation is not per-video; one element can stop another's active playback

**Trace.** Script uses one `watching` bool (`StreamoraBridgeScript.swift:42-44`): any audible `playing` sets true; any HTML video `ended` calls `stop()` without checking whether it was the active element or whether another is still audible (`:45-50`). Route exit and pagehide also use that same singleton. Bridge has only one `.web` source bit (`StreamoraBridge.swift:36-38`), and `DuetMedia.activeSources` deduplicates with a Set (`DuetMedia.swift:15,22,47-57`).

**Trigger / sequence.** Two video elements overlap (e.g. old element finishing during source/episode replacement, PiP or page transition) → both playing events collapse to one true → either element ends and calls stop, turning `.web` false even though the other remains audible → Knight music may resume or take lock screen while video continues. This possibility is code-established; whether UI can create overlapping audio elements in deployed routes is a runtime/product path question.

**Already handled.** Native engine/classic sources are independently represented (`.engine`, `.classic`), so closing one does not release focus while another native source remains. This distinction is absent within `.web`.

**Confidence:** High for current aggregation logic, medium for occurrence frequency.

**Fix design.** Track element identity and recompute active count/audibility from document's video set; only send false when no audible, non-ended video remains. On `emptied`, `pause`, removal/mutation, consider a debounced reconciliation to cover detached video nodes without event race.

**Failure-injection test.** Play two fake media elements, dispatch `playing` for both, then end/pause one; assert media active remains true until second pauses/ends. Include remove-node, route transition, and PiP movement cases.

### 3. Classic and engine have different progress/error lifecycle semantics; callers must not assume `closed` exists in engine mode

**Trace.** Classic `PlayerViewController` periodically emits `progress`; end/error calls `finish`, which emits `closed {position,duration,ended,error?}` unless notify is false (`KnightMusic/Streamora/StreamoraPlayerViewController.swift:152-215`). The matching frontend `NativePlayer` subscribes to `metadata/progress/next/closed` and saves/routes based on these events (`streamora/js/player/native.js:85-107`). Engine bridge exposes `engine`, `tracks`, `remote` only through `VlcEngine` (`KnightMusic/Streamora/VlcEngine.swift:219-262,123-148`), while JS `VlcVideo` synthesizes media events and `player.js` persists progress and handles ended/fatal (`streamora/js/player/vlc.js:81-145`, `player.js:158-165,233-255,257-271,497-508`).

**Finding.** This is currently coherent because AppPlayer uses distinct components, but it is a fragile split contract. Engine errors are `engine {error}`; there is no `closed` callback carrying final position. If future shared native wrapper changes expect `closed`, or if `engineClose` occurs before JS processes last timeupdate, progress relies on last synthetic tick and web-side save-on-unmount. Classic receives a final exact position. The code should document and test the mode-specific protocol.

**Already handled.** VlcVideo forwards each engine tick into timeupdate; `player.js` saves every five seconds, on visibility hidden/pagehide, and on unmount. Classic reports on background and before Next.

**Confidence:** High. Data-loss magnitude depends on timing and JS lifecycle.

**Fix design.** Define an explicit bridge event contract table/version; engineClose can return final time/duration or emit a final engine state/closed event with a generation ID, with JS persisting before listener cleanup. Keep UI synthesized media events for reuse, but make progress finalization shared and idempotent.

**Failure-injection test.** Close/replace engine between native 250ms ticks, then background/reload page; verify saved position equals most recent native time within bounded tolerance and no duplicate final Trakt stop. Test error, ended, user close, source switch, and hidden page separately.

### 4. Delayed callbacks and replacement can cross player generations

**Trace.** `VlcVideo.open` registers event listeners and sets `opened` after awaited engineOpen; `close` marks closed/removes handles and asynchronously calls engineClose (`streamora/js/player/vlc.js:81-101`). Bridge is global singleton `engine`, replacement `engineOpen` closes old engine and sets nil then constructs next (`KnightMusic/Streamora/StreamoraBridge.swift:80-99`). Native event sender emits to page listeners by event name, with no per-open identifier (`StreamoraBridge.swift:44-48,65-72`).

**Trigger.** Rapid file/episode/source changes: old `VlcEngine.close()` doesn't emit a terminal event, but any already queued `engine`/`tracks`/`remote` callbacks have no generation tag. If delivered after new listeners are registered, old state can update the new `VlcVideo` (time/duration/ended, track IDs), or old remote event can change its shadow state. The engine timer's `done` guard prevents new ticks after close, but already-dispatched JS calls can still arrive.

**Already handled.** JS `closed` flag ignores event callbacks after a particular VlcVideo is closed; native engine `done` stops periodic callbacks and removes remote targets. Event registrations are removed on close.

**Confidence:** Medium-high; exact already-enqueued WK call ordering is runtime-dependent, but protocol lacks generation data.

**Fix design.** Add an `openId` (UUID/string) to engineOpen and all engine/tracks/remote payloads; VlcVideo ignores nonmatching generation. Or guarantee serialization/drain and remove old listener before bridge closes/replaces engine. Make engineClose accept expected ID so a stale cleanup cannot close a newer engine.

**Failure-injection test.** Delay an old engine event and engineClose reply, open a new item, then deliver old `ended`, `tracks`, and `remote` payloads; assert new player state is unchanged and stale close cannot affect it.

### 5. Streamora `capabilities()` is only a boolean engine probe, not a protocol version check

**Trace.** The app's injected shim answers `{engine:true, version:'', build:'', host:'duet'}` (`KnightMusic/Streamora/StreamoraBridge.swift:75-80`); production Streamora iOS plugin answers `{engine:true, version:<bundle short version>, build:<bundle build>}` (`streamora/app/plugin/ios/Sources/StreamoraPlayer/StreamoraPlayerPlugin.swift:37-40`). Frontend `vlcEngineAvailable` tests only boolean `c.engine` and caches the promise (`streamora/js/player/vlc.js:8-15`). Separately `nativeVersion()` reads `.version` for app update logic (`js/lib/update.js:11-16`); empty version suppresses that prompt by design.

**Finding.** The two capabilities payloads intentionally differ in version/build/host. Since frontend currently only consumes `engine`, playback method contract works. A future frontend requiring a minimum engine protocol version will still select VLC because the shim hardcodes `engine:true`; there is no negotiated API version. Conversely, empty version is coupled to the site's update suppression behavior.

**Already handled.** `engine:true` accurately reflects this app build's embedded `VlcEngine`; empty app version delegates updates to Knight Music as source comment says. Timeout safely falls back to classic player.

**Confidence:** High.

**Fix design.** Add stable `protocolVersion` separate from app `version`, include it in both Capacitor plugin and shim, and have JS check compatibility. Retain blank version solely for update suppression if intended. Make capability result include per-method/features only if older builds differ.

**Failure-injection test.** Fixture capabilities `{engine:false}`, timeout, missing `protocolVersion`, supported version, and too-old version. Verify fallback to classic or engine selection without hanging and verify update check still treats blank product version as suppressed.

### 6. Capability timeout is cached as a permanent classic-player decision

**Trace.** `vlcEngineAvailable()` assigns `caps` to a `Promise.race` between `capabilities()` and a 1500ms false timeout; subsequent calls reuse the same settled promise (`streamora/js/player/vlc.js:8-15`). `AppPlayer` uses that boolean to choose `classic` vs VLC/web mode (`streamora/js/player/native.js:34-43`). The Duet bridge returns capabilities synchronously through the WK reply path (`KnightMusic/Streamora/StreamoraBridgeScript.swift:14,24`; `StreamoraBridge.swift:25-35,75-80`).

**Trigger / sequence.** Initial call begins before page bridge is ready or WK reply stalls >1.5s → race resolves false and is stored in module-level `caps` → later route visits keep selecting classic even if bridge capabilities now answers true. The classic mode can still play, so this is a persistent engine-feature fallback, not total playback failure.

**Already handled.** Failure to negotiate VLC is designed to fall back to classic; it preserves playback capability. The issue is that failure is cached for page lifetime rather than retried.

**Confidence:** High for permanent memoization after timeout/rejection; low/medium for real-world frequency.

**Fix design.** Cache only a successful capabilities response or expose a retryable `false` with timestamp; retry after timeout on next player open. Include `protocolVersion` in result so a successful but incompatible engine is distinguished from temporary bridge unavailability.

**Failure-injection test.** Make first capabilities call delay 2s, second return `{engine:true}`; assert first player falls back gracefully and next playback re-probes and selects engine. Also test a rejection followed by successful reply.

### 7. App-window switching retains the Streamora page, but only native players have explicit pause callbacks

**Trace.** Coordinator maintains separate windows (music normal, Streamora normal+1, HUD normal+2) and hides/shows stage without destruction (`KnightMusic/Duet/DuetCoordinator.swift:72-103,200-279`). On switching to music it calls `DuetMedia.musicTakesFocus()` before animation; that calls bridge `pauseMovie` then returns now-playing/remote commands to music (`DuetCoordinator.swift:209-211`; `DuetMedia.swift:59-66`). Bridge pauses engine/classic and calls `WKWebView.pauseAllMediaPlayback` (`StreamoraBridge.swift:51-56`). Stage hidden is not a page reload. For classic UI the controller remains presented inside Stage; for engine the video host stays below WKWebView; classic pause displays overlay (`StreamoraPlayerViewController.swift:452-458`).

**Finding.** This is intentionally state-preserving: position and page remain. It means all resume semantics must travel through pause/play state. Native classic has `pauseFromApp`; native engine calls `remotePause`, which sends a `remote` pause event; web MP4 has no page callback beyond WebKit's DOM pause, which player.js handles for its own UI but the bridge watcher does not (Finding 1). On return to movies, coordinator only unhides stage; it does not resume any player. That is coherent with “movie waits here” and is user initiated.

**Already handled.** Intermission can remember music pause and resume it when movie closes/switches back; setting is captured when focus first transfers (`DuetMedia.swift:30-44,76-92`). Reopening last side only changes visible window; no player teardown (`DuetCoordinator.swift:48-61`).

**Confidence:** High for source path; exact UIKit presentation behavior with hidden owning window needs device confirmation.

**Fix design.** Keep separate world visibility and playback focus state explicit. Ensure each media mode reports pause and release on every app-driven pause; for web mode add bridged `pauseMovie` command/event or derive focus from the video element event stream. Do not auto-resume on show unless product requirement says so.

**Failure-injection test.** Open each mode, play, switch to music, assert movie paused and music focus restored; switch back and assert still paused; press play and assert movie regains focus and pauses music. Repeat with Intermission off/on and app background while each world is visible.

### 8. Engine mode has no explicit background progress snapshot; classic does

**Trace.** Classic controller registers `UIApplication.didEnterBackgroundNotification` and calls `report()` (`KnightMusic/Streamora/StreamoraPlayerViewController.swift:127-130,192-198`). Engine controller has a 250ms timer, but no background notification observer; it emits engine state only from `tick()` while timer runs (`KnightMusic/Streamora/VlcEngine.swift:83-85,219-249`). Web player saves every five seconds and on hidden/pagehide (`streamora/js/player/player.js:257-271`).

**Trigger / sequence.** Background while engine mode is playing → system suspends WK/VLC timer before next JS tick or page visibility save → no final native timestamp is explicitly pushed; resume position may lag last saved time. Classic path has a deliberate one-shot report before suspension. Whether iOS keeps VLC/time observers scheduled is runtime behavior.

**Already handled.** Web page periodically saves while playing; classic reports on background. Engine continues native audio playback through playback audio session; current position is periodically published while execution continues.

**Confidence:** High that engine source has no explicit app-background progress path, medium for resulting lost-position window (execution and WebKit event behavior are device-dependent).

**Fix design.** Add an app-background hook to `VlcEngine` that emits a final `engine` snapshot including current time (or a dedicated `progress` event) before suspension; JS should persist it immediately. Use same contract as `engineClose` and avoid duplicate Trakt state events.

**Failure-injection test.** Instrument foreground time, background immediately between JS save ticks, kill/relaunch and restore; assert saved time is within expected tolerance. Verify classic and engine paths produce a final snapshot, and paused movie does not advance resume state.

### 9. Native overlay geometry is full-WebView and the transparent-web requirement is an implicit cross-layer contract

**Trace.** Stage constraints WKWebView edge-to-edge in root view (`KnightMusic/Streamora/StreamoraStageController.swift:54-63`). VLC host is inserted immediately below WebView with all edge constraints (`KnightMusic/Streamora/VlcEngine.swift:40-60`); engine then sets WebView opacity false and both background colors clear (`:62-67`) and restores saved values on close (`:202-207`). CSS/player controls must remain painted above this transparent WebView while the video comes from sibling native view. Classic mode avoids this compositing arrangement by using full-screen native view and overlay (`StreamoraPlayerViewController.swift:84-111,302-383`).

**Finding.** Geometry is deliberately full-window, not aspect-fit. VLC video view fills host and VLC chooses its own drawable presentation; if the page's root/player box paints an opaque background, the video behind it will be hidden. The native source sets webview/scroll backgrounds transparent but cannot clear opaque CSS surfaces. The local player styles and host opacity behavior are therefore a visual contract, and app-window status bar changes are coordinated through stage (`StreamoraBridge.swift:96-99,132-138`). No visual device proof is available in this source review.

**Already handled.** Full-stage constraints adapt to rotation/size; host and drawable resize; app mode hides status bar and home indicator while engine is open; classic controller supports all iPad orientations and all but upside-down on phone.

**Confidence:** High for frame and opacity code; presentation result is runtime/CSS dependent.

**Fix design.** Document a `data-native-video-layer` body/player transparency contract in the frontend and test it whenever root backgrounds change. If transparency is not maintained, use an explicit transparent player shell only during engine mode; ensure page overlays (subtitles/controls) remain above native host.

**Failure-injection test.** Device visual check across portrait/landscape, safe areas, fullscreen, page menu open/closed, subtitle overlay, and stage hide/show; compare web video bounds to WKWebView bounds and verify no opaque background obscures or leaks the video layer.

### 10. Subtitles and audio selection are split across browser-rendered and VLC tracks

**Trace.** Engine starts native VLC with selected audio language and subtitles disabled (`KnightMusic/Streamora/VlcEngine.swift:73-79`); `VlcVideo.tracks` feeds track metadata to player controls, setters forward selected track IDs, and `audioDelay` maps seconds to native microseconds (`streamora/js/player/vlc.js:70-79,85-90,241-262`; bridge `StreamoraBridge.swift:107-115`). Web player loads external subtitles into cue arrays and draws them at `realNow(v)-delay` in a browser overlay; in iOS native fullscreen it additionally makes a VTT `<track>` visible only on fullscreen entry (`player.js:316-330,446-473`). Classic path passes subtitle URLs and language prefs to native; `extras` fills `onlineSubs`, intro/outro, auto-selects matching online subtitle when embedded track unavailable (`native.js:109-120`; classic `StreamoraPlayerViewController.swift:218-240`).

**Finding.** These code paths are not equivalent: engine VLC does not receive `subsLang` in `engineOpen`, by design; JS subtitles overlay is used. Classic receives `subsLang` and may use embedded VLC subtitle tracks, then online fallback. Changing engine audio uses VLC IDs, while the native API uses `Int32`; JS wrappers accept arbitrary numeric IDs. Data type/track selection works source-side, but per-codec language availability, VTT timing offsets, and URL reachability are runtime unknowns. External online subtitles in web player are rendered by page overlay and need native host transparency.

**Already handled.** Online subtitle options are included in classic extra data, app-selected language preference is passed both paths, audio delay is available on engine mode, cue timing follows simulated currentTime, and fullscreen native `<track>` avoids double-rendering by hiding it inline.

**Confidence:** High for split source architecture; content compatibility is runtime-dependent.

**Fix design.** Specify subtitle/audio semantics per engine in a shared contract, validate track ID membership before native calls, keep web cues disabled when VLC's own track is selected to avoid duplicates, and convert all time bases in one helper (especially resumed position and VTT offset).

**Failure-injection test.** Fixture embedded and external subs, missing language, `off`, audio switch, audio delay, seek while subtitle visible, fullscreen entry/exit. Assert no duplicate captions, expected language selected, subtitle timestamps stay aligned after resume and seek.

### 11. Error handling differs by engine and may advance fallback at different times

**Trace.** Engine timer maps VLC `.error` to `engine {error}` (`KnightMusic/Streamora/VlcEngine.swift:235-244`); JS `VlcVideo.onEngine` fires an `error` event then `onFatal` at current synthetic time (`streamora/js/player/vlc.js:115-126`); player can switch WebKit MP4 to VLC with resume position (`native.js:37-43`) or parent `onFatal` can reject source/retry (`native.js:56-68,121-123`). Classic timer maps `.error` to `closed {error,position}` (`StreamoraPlayerViewController.swift:177-183,200-215`); native JS calls `onFatal(error, d.position)` (`native.js:97-106`).

**Finding.** Error detection and recovery have mode-specific current-time sources. Engine passes `this.currentTime` from VlcVideo interpolation; classic passes VLC's exact millisecond time at finish. Errors before first tick may produce `start` rather than current progress. Source fallback code should treat the provided position as best effort, not guaranteed exact.

**Already handled.** Web MP4 failure retries once same URL from currentTime (`streamora/js/player/engine.js:56-70`), then AppPlayer can hand off to VLC at saved position (`native.js:37-43`). Engine reports pre-play vs during-play distinct user-facing error strings; classic likewise distinguishes `everPlayed`.

**Confidence:** High for event sequence; precise currentTime at failure depends on tick timing.

**Fix design.** Ensure terminal error payload includes a final native time snapshot and generation, and JS uses monotonic max/current position where appropriate. Cap retries across WebKit→VLC→parent fallback to avoid cycling; current WebKit local retry is one per attach, but cross-engine parent policy should remain bounded.

**Failure-injection test.** Fail before first tick, during buffering, during playback, after seek; assert user sees one terminal error or a successful fallback at position within defined tolerance and no stale player overlay remains.

### 12. Local frontend contract is not proof of deployed site contract

**Trace.** Stage loads a fixed Cloudflare Pages URL (`KnightMusic/Streamora/StreamoraStageController.swift:7-8`). This review read local Streamora repository at `b5e5b102614912b620b54d0d092d4121d1c2169c`; comments in Knight native VLC files say copied from Streamora source commit `71954a0`, with Duet-specific media-focus changes (`KnightMusic/Streamora/VlcEngine.swift:7-8`; `StreamoraPlayerViewController.swift:1`). The frontend repo's plugin implementation has same `engine`/method/event names expected by shim (`streamora/app/plugin/ios/Sources/StreamoraPlayer/StreamoraPlayerPlugin.swift:5-11,16-31`), while Duet's shim supplies its own plugin methods (`StreamoraBridge.swift:4-8,75-129`).

**Finding.** Local frontend and bridge method names align in inspected code. It does not establish deployed frontend SHA or whether page code has changed since the local checkout. The bridge proxy also turns *any* plugin property access into a callable method unless it is `addListener`/`removeAllListeners`; an unexpected method returns an error only once posted and rejected. This is deliberate compatibility behavior, not a method whitelist.

**Already handled.** Stage permits only same host in main-frame navigation; external links open outside (`StreamoraStageController.swift:94-110`). Website reload and process termination close native players first (`:74-89,129-134`).

**Confidence:** High for local source and app's configured URL; unknown for deployed JS bytes at runtime.

**Fix design.** Add a build/revision string in local landing/app diagnostics without exposing secrets; at runtime log only app host and frontend build identifier if available. Keep contract tests in both repos that compare method/event schema and capability payload. Add a non-secret `/version.json` response if deployed revision needs auditability.

**Failure-injection test.** Load a locally served frontend at current and previous supported revision against the WK shim; verify capability probe, method calls, event payload keys, close lifecycle. Separately verify deployed page revision through an authorized release artifact; no account login needed.

## Source contradictions vs runtime unknowns

### Source-proven gaps

- Web media focus source becomes active only on audible `playing`; ordinary pause, mute and volume transitions are not reconciled (`StreamoraBridgeScript.swift:42-53`).
- A single `watching` bit lets any HTML video end clear the source even if another is still playing (`:42-50`).
- Event payloads do not include a player generation, so late event messages have no protocol-level stale-instance guard (`StreamoraBridge.swift:44-48`; `VlcEngine.swift:219-245`; `js/player/vlc.js:81-101`).
- Capability field `engine` is a feature boolean; no protocol version is negotiated (`StreamoraBridge.swift:75-80`; `js/player/vlc.js:8-15`).
- Engine and classic paths use separate progress/end/error protocols and persist position differently (`StreamoraPlayerViewController.swift:152-215`; `js/player/vlc.js:115-145`; `player.js:257-271`).

### Runtime/deployment unknowns

- Exact deployed frontend commit and page CSP/asset behavior on the date of a user report.
- WKWebView's actual `pauseAllMediaPlayback` event ordering and whether detached video emits `ended`/pause in target iOS.
- MobileVLCKit track IDs, audio session focus/route, background execution, engine tick callbacks and remote command ownership on device.
- Whether presenting UIKit classic VC from hidden Stage window behaves consistently across iPhone/iPad/scene states.
- Visual compositing of page CSS over VLC's sibling host and subtitle overlays during rotation/resize.
- External subtitle URL availability and subtitle/audio sync across codecs.

## Recommended verification order

1. Fix/reconcile the web video source accounting (Finding 1 and 2), because it affects shared audio focus for inline MP4 regardless of VLC.
2. Add player-generation IDs and final progress contract (Findings 3 and 4).
3. Make capabilities schema explicit and retry a timeout before adding frontend requirements (Findings 5 and 6).
4. Validate the two app switches, background/lock-screen progress and pause paths on iPhone and iPad; then verify transparent compositor and subtitle timing.
5. Verify the deployed frontend revision separately from the local checkout before claiming a production mismatch.
