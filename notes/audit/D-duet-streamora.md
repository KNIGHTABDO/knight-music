# Audit D: Duet + Streamora

Scope: KnightMusic/Duet/**, KnightMusic/Streamora/**, UI/Settings/DuetSettingsView.swift, UI/Intro/**, Intents/DuetIntents.swift, and how RemoteCommands / NowPlayingCenter honour DuetMedia.movieHasFocus. Method: line-by-line read, no build (no Mac). Bridge cross-checked against /home/knight/Desktop/projects/streamora (js/player/vlc.js, js/player/native.js, app/plugin/ios StreamoraPlayerPlugin.swift, js/core/visibility.js, login.html).
Line numbers are approximate to the version on branch audit/full-debug.

## Summary

| Severity | Count |
|---|---|
| P0 | 0 |
| P1 | 0 |
| P2 | 5 |
| P3 | 14 |

No crash-on-launch or data-loss bug found. The bridge matches the web source on every method, event and payload. The real risks are integer traps on page-controlled numbers, dead lock-screen controls during classic playback, and an error-state overwrite on HTTP failures.

## Findings

### P2

#### P2-1. Page-controlled doubles trap Int32/Int conversions in VlcEngine (crash)
- Where: Streamora/VlcEngine.swift seek (~179-183, `Int32(max(0,t)*1000)`), init (~76, `":start-time=\(Int(start))"`), setAudioDelay (`Int(seconds * 1_000_000)`); fed by StreamoraBridge.Options.double (~179) which returns NaN/inf/huge unchecked. Same pattern in StreamoraPlayerViewController.tick (~152-190) Int32 time math.
- What happens: Swift traps on Int32()/Int() of NaN, infinity or out-of-range doubles. A page bug (e.g. seeking with duration NaN from an unloaded video, which is common in web players) or any script running in the page kills the whole app, music included.
- Fix: in Options.double return nil unless isFinite; clamp before conversion (`Int32(clamping: Int64(max(0, min(t, 1e6)) * 1000))`).
- Confidence: high that it traps; medium that the real site ever sends such values.

#### P2-2. Classic player has no lock screen / remote commands while music's are disabled
- Where: Streamora/StreamoraPlayerViewController.swift (no MPNowPlayingInfoCenter or MPRemoteCommandCenter setup anywhere); Duet/DuetMedia.swift movieStarted (~40-58) clears nowPlayingInfo; RemoteCommands.swift (~20) returns .commandFailed while movieHasFocus.
- What happens: for URLs played through the classic player (the `play` bridge method) the lock screen shows nothing, and play/pause on headset, AirPods and Control Center does nothing, because music's handlers fail and the classic player registers none. VlcEngine does set this up (setupRemote ~123-148), so behaviour differs by player.
- Fix: share VlcEngine's remote/Now Playing setup with the classic controller, or have DuetMedia route play/pause to the active movie player.
- Confidence: high.

#### P2-3. HTTP error state can be overwritten by a WebKit 102 failure
- Where: Streamora/StreamoraStageController.swift decidePolicyFor navigationResponse (~138-147, cancels HTTP >= 400 and shows .http) vs. didFailProvisionalNavigation -> handleNavigationFailure (~157-162); StreamoraLoadFailure.init?(error:) (line 8) maps every non-NSURLErrorDomain error to .loadFailed.
- What happens: cancelling a response in the policy callback typically produces WebKitErrorDomain code 102 ("Frame load interrupted"). That arrives as an error, is mapped to .loadFailed, and replaces the specific .http(status) screen, so the 429 "Too many attempts" message and the status code are lost. Order-dependent, so it may flicker.
- Fix: ignore WebKitErrorDomain 102 (and any failure while a policy-cancel is pending) or keep a per-navigation flag that suppresses the later failure.
- Confidence: medium (WebKit behaviour, not verified on device).

#### P2-4. Intermission can release focus between auto-next episodes, music resumes then is paused again
- Where: Duet/DuetMedia.swift movieStopped (~60-70, 1.5 s debounce releaseTask) and giveFocusToMusic (~89-107).
- What happens: when an episode ends and the web player resolves the next source (network lookup + engineClose then engineOpen), the gap can exceed 1.5 s. Focus goes back to music, interrupted music resumes (Intermission on), then the next engineOpen pauses it again: audible blip of music, track position and Now Playing churn.
- Fix: longer debounce (4-5 s) or hold focus while location.hash is `#/watch/` (the script already tracks hashchange); do not resume music while the stage window is still the active world.
- Confidence: medium.

#### P2-5. ensureStage reuses one StreamoraStageController across scenes without detaching it from the old window
- Where: Duet/DuetCoordinator.swift ensureStage (~76-90); project.yml sets UIApplicationSupportsMultipleScenes true (~92-124).
- What happens: if the scene changes (second iPad window, scene discard and reconnect), the same controller instance becomes rootViewController of a new UIWindow while the old window still references it. UIKit logs a view-controller parent conflict and the old window can hold the web view, so the new window can show blank content or the web view is stolen mid-load.
- Fix: set `stageWindow?.rootViewController = nil` and hide/release the old window before reuse; or rebuild the controller per scene and tear down the bridge.
- Confidence: medium (needs a multi-scene case to trigger).

### P3

#### P3-1. call and media bridge messages do not validate origin; main-frame data:/blob:/about: allowed
- Where: StreamoraBridge.swift userContentController (~25-54; only the `auth` case checks origin, ~37-47); StreamoraStageController.decidePolicyFor (~110-126, `local = ["about","data","blob"]` at ~119; any scheme allowed for the home host).
- What happens: the bridge is only injected for the loaded page, but a navigation to a blob/data main frame (or a compromised third-party redirect that lands on the same origin) could call engineOpen with arbitrary URLs. Only isMainFrame is checked.
- Fix: require https + home host + port for all message kinds, and disallow data:/blob: main-frame navigations.
- Confidence: medium (hardening).

#### P3-2. web.isInspectable = true in release builds
- Where: StreamoraStageController.loadView (~56).
- Fix: `#if DEBUG`. Confidence: high.

#### P3-3. VlcEngine ticks 4 times per second and posts JS events while the Streamora window is hidden
- Where: VlcEngine.tick (~219-249), 0.25 s timer; emit goes through callAsyncJavaScript each tick.
- What happens: battery and CPU while a movie plays behind the music window. When hidden the page may not even need updates.
- Fix: lower the rate (1 Hz) or skip emit when the stage window is hidden and send one catch-up on show. Confidence: medium.

#### P3-4. Pending open/toggle requests are dropped during a curl transition
- Where: DuetCoordinator.open/toggle (~136-144) and switchTo guard (~199-267) while isSwitching.
- What happens: a Siri/Shortcut or quick action that arrives mid-curl (~0.8 s) is silently ignored; the user sees nothing happen. Note `pending` exists but is not used for this case.
- Fix: stash the latest request and replay it in the curl `done` closure. Confidence: medium.

#### P3-5. movieStarted disables only next/previous; like, seek, repeat and shuffle stay live on lock screen and CarPlay
- Where: DuetMedia.movieStarted (~40-58); RemoteCommands.swift guard (~20).
- What happens: tapping them does nothing (returns .commandFailed) rather than being hidden, and NowPlayingCenter is cleared, so mostly the controls simply do not appear. Cosmetic/inconsistent state on CarPlay. Fix: disable all non-play/pause commands while movieHasFocus and restore on release. Confidence: medium.

#### P3-6. VlcEngine.close() and the classic player never deactivate the audio session
- Where: VlcEngine.close (~194-209), StreamoraPlayerViewController.finish (~200-216).
- What happens: category stays .playback/.moviePlayback; other apps' audio (that was ducked or stopped) is not told to resume (no setActive(false, .notifyOthersOnDeactivation)). Music's own AudioSessionController then re-activates, so it is mostly harmless inside Duet but visible when the user backgrounds the app after a movie. Confidence: low-medium.

#### P3-7. VLCMediaPlayer.stop() called synchronously on the main thread
- Where: VlcEngine.close (~194-209).
- What happens: stop can block for hundreds of ms on a network stream; hitch when closing or switching world. Fix: stop on a background queue and release afterwards. Confidence: low.

#### P3-8. Offline copy promises a retry that only happens once
- Where: StreamoraStageController.showFailure (~195-226, NWPathMonitor single auto-retry), StreamoraLoadFailure.detail offline ("Duet will retry when it can connect"), StreamoraRecoveryView.showConnecting hides the message.
- What happens: after the one automatic retry fails, the user must tap Try Again; the copy over-promises. Fix: keep the monitor until a successful load, or change the wording. Confidence: high.

#### P3-9. Prompt pill is not accessible
- Where: Duet/DuetHUD.swift (fixed `.system(size:)` fonts, hardcoded white/black, 4 s auto-dismiss in DuetCoordinator.showPrompt ~154-169, no accessibility announcement).
- What happens: VoiceOver users never hear the prompt and cannot reach it in 4 s; text ignores Dynamic Type; hardcoded colors ignore light appearance. Fix: post UIAccessibility.Notification.announcement, extend or disable timeout when VoiceOver/Switch Control is running, use semantic styles. Confidence: high.

#### P3-10. Hidden Knight Music window stays in the accessibility tree
- Where: DuetCoordinator.show (~269-279).
- What happens: VoiceOver can focus controls under the Streamora window. Fix: accessibilityElementsHidden on the hidden side or `accessibilityViewIsModal` on the stage. Confidence: low.

#### P3-11. Recovery view and skip button colors ignore the app accent / appearance
- Where: StreamoraRecoveryView (~28, `.systemPink`), StreamoraPlayerViewController skip button hardcoded black on white.
- Fix: use the Look accent / semantic colors. Confidence: high.

#### P3-12. DuetSettingsView actions
- Where: UI/Settings/DuetSettingsView.swift (~105 lines).
- What happens: the Shake to Switch toggle writes `shakeAction = on ? .switchWorld : .off`, overwriting other choices; Reload Streamora and Sign Out give no feedback; Sign Out clears local website data only (server session is not revoked, Google session in Safari persists, so signing back in is one tap and not a real sign-out); clearWebsiteData (StreamoraStageController ~98-106) loads Streamora in the hidden window and flips hasLoaded false then true through reload().
- Fix: toast on completion, add a revoke call on the Streamora side, keep a separate enabled flag. Confidence: medium.

#### P3-13. Intro film robustness
- Where: UI/Intro/IntroFilm.swift, IntroFilmController.swift.
- What happens: handoffTime hardcoded to 93.0 s (breaks if the asset is replaced); only failedToPlayToEndTime is observed, an item that fails at load leaves the film frozen until Skip; finished() calls makeKey only when the scene is foregroundActive so the key window can stay on the intro window's predecessor after backgrounding; presentIfDue marks the film seen when it is presented, not when it completes, so a crash or kill mid-film never shows it again.
- Fix: observe item.status == .failed, derive handoff from asset duration, mark seen on finish, makeKey on next activation. Confidence: medium.

#### P3-14. Shake behaviour in the movies world
- Where: DuetCoordinator.wantsShake / handleShake (~113-123), LookEffects.handleShake and motionEnded (LookEffects.swift ~80-87).
- What happens: wantsShake is always true in the movies world, so shaking while watching prompts even with Shake to Switch off (documented in the footer, but surprising during landscape playback). One long shake can emit two motionEnded events more than 0.7 s apart and confirm the prompt unintentionally. Confidence: low.

## Missing / should exist
- Toast or banner feedback for Reload Streamora and Sign Out.
- Lock screen / remote command ownership for the classic player (or a single shared implementation with VlcEngine).
- VoiceOver announcement and a non-expiring prompt for assistive users.
- Replay of a request that arrives mid-curl.
- Observer for intro item load failure.
- Stop ticking JS events while the stage window is hidden.
- deinit / explicit teardown in VlcEngine (relies on close() being called).
- Rate limiting or finite checks on the bridge's numeric inputs.

## Checked and fine
- Bridge parity with the web: methods play, close, extras, capabilities, engineOpen, enginePlay, enginePause, engineSeek, engineRate, engineVolume, engineAudio, engineSub, engineMeta, engineAudioDelay, engineClose; events progress, next, closed, engine, tracks, remote, metadata; payload shapes and option names match js/player/vlc.js, native.js and the Capacitor plugin.
- addListener handle with remove(), the Proxy `then`/`toJSON` exclusions, removeAllListeners.
- auth: https + home host + port check, URL and state validation, ASWebAuthenticationSession callback scheme knightmusic/streamora-auth.
- capabilities returns an empty version/build to suppress Streamora's own update prompt.
- movieHasFocus guards in RemoteCommands (~20) and NowPlayingCenter (publish, republish, clear, setPlaybackState).
- Music engine does not auto-resume under a movie: movieStarted pauses it, and onInterruptionEnded only resumes when userWantsPlaying.
- Reclaim / give-back flow between VlcEngine and DuetMedia; engineOpen ordering (close old, movieStarted, create, delay).
- WKWebView content-process termination: tearDown, reload when visible, flag and reload when hidden.
- Recovery view layout at large Dynamic Type (low-priority centered content height inside a scroll view).
- DuetHUDWindow hitTest pass-through, prompt countdown task identity check, shake debounce.
- AppActionRouter does not block Duet intents on session == .ready.
- iPhone landscape supported in Info.plist; no retain cycles in bridge/stage/VlcEngine (weak refs); setVisible publishing logic; curl done closure always resets isSwitching.
