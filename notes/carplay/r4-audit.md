# Knight Music: CarPlay & In-Car Audio Stack Research Audit

**Date:** 2026-10-22  
**Target Environment:** iOS 26.x / iPadOS 26.x (Xcode 26 SDK), Native SwiftUI + AVFoundation + GRDB  
**Distribution Context:** Unsigned IPA via SideStore (Free Apple ID), GitHub Actions CI  
**Scope:** Core playback engine, audio session, lock-screen/in-car metadata (`MPNowPlayingInfoCenter`), remote transport controls (`MPRemoteCommandCenter`), background cold launch, SQLite data protection, network handoff, Siri App Intents, and CarPlay scene architecture hooks.

---

## Executive Summary & Priority Matrix

| Priority | Count | Description |
| :--- | :---: | :--- |
| **P0 (Breaks in Car)** | **5** | Hard failures: no CarPlay scene declaration, missing interruption begin wiring causing two-deck AutoMix desync, database I/O lock when device is locked in pocket, cold-launch address freeze (LAN stuck on Wi-Fi drop), and mid-song LAN→Tailscale failure without current-song retry. |
| **P1 (Noticeably Imperfect)** | **8** | Degraded experience: Now Playing artwork flicker on every AutoMix handoff and track start, Now Playing elapsed time drift due to unrepresented rate ramping, live radio displaying "1 of 1" and 0:00 scrubber, steering wheel hold-to-seek disabled, missing Siri shortcuts for artists/songs, unhandled Low Data Mode prefetching. |
| **P2 (Polish & Conformance)** | **6** | Minor issues: Missing `longFormAudio` route sharing policy, hardcoded 600px artwork ignoring CarPlay request bounds, lack of dislike/rating remote commands, missing `INPlayMediaIntent` domain handling, missing secondary audio ducking hints. |

---

## Area 1: MPNowPlayingInfoCenter Bridge

### 1.1 Published Keys & Setting Schedule
* **File Reference:** [`KnightMusic/Core/Playback/NowPlayingCenter.swift#L33-L71`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/NowPlayingCenter.swift#L33-L71)
* **Keys Set:**
  * `MPMediaItemPropertyTitle`
  * `MPMediaItemPropertyArtist`
  * `MPMediaItemPropertyAlbumTitle`
  * `MPNowPlayingInfoPropertyMediaType` (`.audio`)
  * `MPNowPlayingInfoPropertyElapsedPlaybackTime`
  * `MPNowPlayingInfoPropertyPlaybackRate`
  * `MPNowPlayingInfoPropertyDefaultPlaybackRate` (hardcoded `1.0`)
  * `MPNowPlayingInfoPropertyPlaybackQueueIndex`
  * `MPNowPlayingInfoPropertyPlaybackQueueCount`
  * `MPNowPlayingInfoPropertyIsLiveStream`
  * `MPMediaItemPropertyPlaybackDuration` (conditional: `duration > 0 && !isLive`)
  * `MPMediaItemPropertyAlbumTrackNumber` (conditional: `song.track != nil`)
  * `MPMediaItemPropertyGenre` (conditional: `song.genre != nil`)
  * `MPMediaItemPropertyArtwork` (merged asynchronously upon image fetch)
  * `MPNowPlayingInfoProperty1x1AnimatedArtwork` / `MPNowPlayingInfoProperty3x4AnimatedArtwork` (merged asynchronously)
* **Timing & Drift Risks:**
  1. **Rate Ramping Drift [P1]:** In [`PlayerEngine+AutoMix.swift#L192-L196`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift#L192-L196) and [`PlayerEngine+AutoMix.swift#L357-L362`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift#L357-L362), AutoMix modulates `player.rate` and `deck.rate` (e.g. 0.94x to 1.06x) to beat-match tracks. `nowPlaying.updatePlayback(elapsed:rate:)` is **never called** when tempo ramping occurs. `MPNowPlayingInfoCenter` extrapolates elapsed time based on the last set elapsed timestamp and playback rate (`1.0`). Over a 10–16 second transition, the car's progress bar drifts noticeably from actual audio.
  2. **Buffering Drop to Zero [P1]:** In [`PlayerEngine+Playback.swift#L440`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+Playback.swift#L440), when AVPlayer stalls (`status == .waitingToPlayAtSpecifiedRate`), `nowPlaying.updatePlayback` is invoked with `rate: 0`. While correct for pausing extrapolation, setting rate to 0 flips `MPNowPlayingInfoCenter.default().playbackState` to `.paused` ([`NowPlayingCenter.swift#L78`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/NowPlayingCenter.swift#L78)), causing CarPlay transport buttons to flicker between Play and Pause during temporary network stalls.

### 1.2 Artwork Sizing & CarPlay Interplay
* **File Reference:** [`KnightMusic/Core/Playback/NowPlayingCenter.swift#L58-L70`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/NowPlayingCenter.swift#L58-L70)
* **Initial Artwork Flash [P1]:** On every track transition, `publish()` is called synchronously on line 58 with metadata **before** artwork is fetched. Artwork is loaded asynchronously via `Task { await provider.image(coverArt: ..., size: 600) }`. When the image resolves, `merge([MPMediaItemPropertyArtwork: art])` re-publishes the dictionary. In CarPlay, this causes the Now Playing screen to briefly flash an empty/placeholder tile before popping the album artwork into place.
* **Hardcoded Size Handler [P2]:** Line 64 constructs:
  ```swift
  let art = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
  ```
  The closure ignores the system-requested `CGSize` parameter and always passes the 600x600 image. While iOS scales it down, Apple's CarPlay guidelines recommend honoring the size handler closure to downsample images to the car display resolution (commonly 256x256 or 300x300 pt), avoiding memory pressure in vehicle display daemons.
  * *Ref:* [Apple Developer: MPMediaItemArtwork](https://developer.apple.com/documentation/mediaplayer/mpmediaitemartwork)
* **Animated Artwork Interplay [P2]:** CarPlay does not support video playback or animated artwork ([CarPlay Developer Guide](https://developer.apple.com/carplay/documentation/CarPlay-App-Programming-Guide.pdf)). Lines 67–69 inject `MPNowPlayingInfoProperty1x1AnimatedArtwork` and `3x4AnimatedArtwork`. While CarPlay ignores these video asset request handlers, generating lock-screen video clips (`LockScreenClip.clip`) and AVAssetImageGenerator frames off-screen wastes CPU cycles in a hot car environment.

### 1.3 Queue Index & Count
* **File Reference:** [`KnightMusic/Core/Playback/NowPlayingCenter.swift#L50-L51`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/NowPlayingCenter.swift#L50-L51)
* `MPNowPlayingInfoPropertyPlaybackQueueIndex` is passed `queueIndex` (0-based) and `MPNowPlayingInfoPropertyPlaybackQueueCount` is passed `order.count`. This matches Apple's 0-indexed specification and renders correctly as "Track X of Y" in CarPlay.

### 1.4 Live Radio Stream Handling
* **File Reference:** [`KnightMusic/Core/Playback/NowPlayingCenter.swift#L47-L54`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/NowPlayingCenter.swift#L47-L54)
* **Radio Queue/Scrubber Artifacts [P1]:** When playing internet radio (`isLive == true`):
  * `MPMediaItemPropertyPlaybackDuration` is correctly omitted (line 54).
  * However, `MPNowPlayingInfoPropertyElapsedPlaybackTime: 0`, `MPNowPlayingInfoPropertyPlaybackQueueIndex: 0`, and `MPNowPlayingInfoPropertyPlaybackQueueCount: 1` are **unconditionally included** (lines 47, 50, 51).
  * In CarPlay, setting queue index 0 and count 1 alongside elapsed time 0 causes vehicle head units to display "1 of 1" and a frozen 0:00 progress bar instead of CarPlay's dedicated "Live Broadcast" indicator.
  * *Fix:* For live streams, omit `MPNowPlayingInfoPropertyPlaybackQueueIndex`, `MPNowPlayingInfoPropertyPlaybackQueueCount`, and `MPNowPlayingInfoPropertyElapsedPlaybackTime`.

### 1.5 AutoMix Two-Deck Handoff Interplay
* **File Reference:** [`KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift#L185-L186`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift#L185-L186), [`PlayerEngine+AutoMix.swift#L317-L349`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift#L317-L349)
* **Handoff Timing & Metadata Flicker [P1]:**
  * During `.mixing` phase (between `a.start` and `a.handoff`), both decks are playing audio simultaneously. Deck A is fading out, Deck B is fading in.
  * Now Playing continues showing Deck A until `a.handoff` (line 185).
  * At `a.handoff`, `handOff(session)` executes: `player = deck` (Deck B), and `publishCurrent` is called (line 338).
  * Now Playing immediately switches title and artist to Song B. However, because `setSong` wipes `info` and cancels previous artwork tasks, the artwork drops to blank and re-downloads/re-merges asynchronously.
  * On a car screen, right in the middle of a smooth musical blend, the car display flickers its album art.

---

## Area 2: MPRemoteCommandCenter Integration

* **File Reference:** [`KnightMusic/Core/Playback/RemoteCommands.swift#L14-L78`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/RemoteCommands.swift#L14-L78)

### 2.1 Enabled & Disabled Commands
* **Enabled:**
  * `playCommand` -> `engine.resume()`
  * `pauseCommand` -> `engine.pause()`
  * `togglePlayPauseCommand` -> `engine.togglePlayPause()`
  * `nextTrackCommand` -> `engine.next()`
  * `previousTrackCommand` -> `engine.previous()`
  * `changePlaybackPositionCommand` -> `engine.seek(to:)`
  * `likeCommand` -> `engine.toggleStarCurrent()` (localizedTitle = "Favorite")
  * `changeRepeatModeCommand` -> `engine.setRepeat(...)`
  * `changeShuffleModeCommand` -> `engine.setShuffle(...)`
* **Explicitly Disabled:**
  * `skipForwardCommand.isEnabled = false` ([`RemoteCommands.swift#L53`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/RemoteCommands.swift#L53))
  * `skipBackwardCommand.isEnabled = false` ([`RemoteCommands.swift#L54`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/RemoteCommands.swift#L54))
  * `seekForwardCommand.isEnabled = false` ([`RemoteCommands.swift#L55`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/RemoteCommands.swift#L55))
  * `seekBackwardCommand.isEnabled = false` ([`RemoteCommands.swift#L56`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/RemoteCommands.swift#L56))

### 2.2 Missing In-Car Steering Wheel & Console Controls
1. **Hold-to-Seek Steering Wheel Controls Disabled [P1]:**
   * Many vehicles (Audi MMI, BMW iDrive, Mercedes MBUX, VW Group) implement track forward/back steering wheel buttons where:
     * *Short press* sends `nextTrackCommand` / `previousTrackCommand`.
     * *Long press / hold* sends `seekForwardCommand` / `seekBackwardCommand` with `MPSeekCommandEventType.beginSeeking` and `.endSeeking`.
   * Because `seekForwardCommand` and `seekBackwardCommand` are hardcoded to `isEnabled = false`, holding steering wheel buttons does nothing or produces a system beep.
2. **Rotary Knob & Head Unit Jump Controls Disabled [P2]:**
   * Car displays often provide 15s/30s quick skip buttons on screen. With `skipForwardCommand` and `skipBackwardCommand` disabled, CarPlay cannot render interval jump controls.
3. **Dislike Command Absent [P2]:**
   * CarPlay Now Playing template supports both `likeCommand` and `dislikeCommand`. Only `likeCommand` is configured. If a user wants to unstar or downvote while driving, there is no negative feedback command.

### 2.3 Previous-Track Logic
* **File Reference:** [`KnightMusic/Core/Playback/PlayerEngine.swift#L313-L325`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine.swift#L313-L325)
* Lines 317–320:
  ```swift
  if currentTime > 3 || (currentIndex == 0 && repeatMode != .all) {
      seek(to: 0)
      return
  }
  let target = currentIndex > 0 ? currentIndex - 1 : order.count - 1
  ```
* **Evaluation:** This conforms to Apple's Human Interface Guidelines. If more than 3 seconds into a song, hitting "Previous" on the steering wheel restarts the current song. Hitting it again within 3 seconds steps backward to `currentIndex - 1`.
* **Async Return Caveat [P2]:** In [`RemoteCommands.swift#L17-L23`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/RemoteCommands.swift#L17-L23), remote handlers immediately return `.success` synchronously while dispatching actions to a detached `Task { @MainActor in handler(...) }`. While common to avoid blocking MediaPlayer IPC, if the engine fails to seek or skip, the system receives a false `.success`.

---

## Area 3: Audio Session, Interruptions & Route Changes

* **File Reference:** [`KnightMusic/Core/Playback/AudioSessionController.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/AudioSessionController.swift), [`PlayerEngine+Playback.swift#L392-L399`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+Playback.swift#L392-L399)

### 3.1 Category, Mode, Options & Route Sharing Policy
* **Current Config:**
  ```swift
  try session.setCategory(.playback, mode: .default, options: [])
  try session.setActive(true)
  ```
* **Missing Long-Form Audio Policy [P2]:**
  * Apple recommends setting `AVAudioSessionRouteSharingPolicy.longFormAudio` for dedicated music players:
    `try session.setCategory(.playback, mode: .default, policy: .longFormAudio, options: [])`
  * Omitting `longFormAudio` prevents the system from prioritizing high-quality AirPlay 2 buffering and can cause CarPlay to miscategorize the app against system navigation audio.
  * *Ref:* [Apple Developer: AVAudioSessionRouteSharingPolicy.longFormAudio](https://developer.apple.com/documentation/avfaudio/avaudiosessionroutesharingpolicy/longformaudio)

### 3.2 Interruption Handling Failure (Phone Calls / Siri)
* **File Reference:** [`AudioSessionController.swift#L40-L51`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/AudioSessionController.swift#L40-L51), [`PlayerEngine+Playback.swift#L392-L399`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+Playback.swift#L392-L399)
* **P0 BUG — `onInterruptionBegan` Is Never Wired:**
  * In `AudioSessionController.swift`, `var onInterruptionBegan: (() -> Void)?` is declared on line 7 and triggered on line 44 when `AVAudioSession.InterruptionType.began` arrives.
  * In `PlayerEngine+Playback.swift` (`wireAudioSession()`, lines 392–399):
    ```swift
    func wireAudioSession() {
        audioSession.onInterruptionEnded = { [weak self] shouldResume in
            guard let self, shouldResume, self.userWantsPlaying else { return }
            self.resume()
        }
        audioSession.onRouteLost = { [weak self] in self?.pause() }
        audioSession.onMediaServicesReset = { [weak self] in self?.recoverFromMediaServicesReset() }
    }
    ```
  * `audioSession.onInterruptionBegan` **is never set**!
  * **Consequences in the Car:**
    1. When an incoming phone call rings, Siri is invoked, or spoken turn-by-turn navigation claims the audio session, iOS halts audio hardware output.
    2. Because `onInterruptionBegan` is nil, `PlayerEngine.pause()` is **not** called. `userWantsPlaying` remains `true`.
    3. More critically, `pauseAutoMixDecks()` ([`PlayerEngine+AutoMix.swift#L434`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift#L434)) is **not** called.
    4. If an AutoMix transition is scheduled (`session.phase == .scheduled`), the second deck was scheduled against host time (`setRate:time:atHostTime:`). Host time continues marching while the driver is on the phone.
    5. When the phone call ends and `onInterruptionEnded` fires with `shouldResume = true`, `resume()` is called. The scheduled blend time has already expired; the two decks are desynchronized or play into dead silence.

### 3.3 Car Disconnect vs CarPlay Connect
* **File Reference:** [`AudioSessionController.swift#L53-L56`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/AudioSessionController.swift#L53-L56)
* Line 55: `if why == .oldDeviceUnavailable { onRouteLost?() }` -> triggers `engine.pause()`.
  * **Disconnect:** Unplugging USB CarPlay or turning off the car ignition correctly triggers `.oldDeviceUnavailable` and pauses playback.
  * **Connect:** Connecting to CarPlay triggers `.newDeviceAvailable`. The app stays paused until the driver taps Play or CarPlay auto-requests resumption via remote command. This is standard behavior.

### 3.4 Ducking & Navigation Prompts
* In iOS, navigation guidance (Apple Maps, Google Maps, Waze) configures its session with `.duckOthers`.
* Because Knight Music uses `.playback` mode `.default`, iOS automatically ducks Knight Music's volume in hardware during navigation prompts and restores volume afterward.
* However, Knight Music does not observe `AVAudioSession.silenceSecondaryAudioHintNotification` ([Apple Docs](https://developer.apple.com/documentation/avfaudio/avaudiosession/silencesecondaryaudiohintnotification)). If the user is playing speech/podcasts or wants music paused instead of ducked under complex navigation instructions, the app has no mechanism to support it.

---

## Area 4: Locked-Phone Background Operation

*When a driver enters their vehicle, connects to CarPlay (wired or wireless), the iPhone frequently remains locked in their pocket, purse, or console cubby.*

### 4.1 GRDB SQLite Data Protection Class
* **File Reference:** [`KnightMusic/Core/Library/LibraryDatabase.swift#L31-L40`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Library/LibraryDatabase.swift#L31-L40)
* **P0 BUG — Default `NSFileProtectionComplete` Locks the Database:**
  * `LibraryDatabase` creates its database pool at `Application Support/Accounts/<id>/library.sqlite`.
  * Lines 31–38 do **not** set any file protection attribute on the directory or the `.sqlite` file.
  * In iOS, files created inside `Application Support` default to **`NSFileProtectionComplete`** unless the app or parent directory specifies otherwise.
  * Under `NSFileProtectionComplete`, the file encryption key is evicted from device memory when the screen locks.
  * **Failure Mode in Car:**
    * When CarPlay cold-launches the app while the phone is locked, or when playback finishes a song while locked and attempts to:
      1. Fetch upcoming songs (`LibraryQueries.songs` / `topSongs`).
      2. Record scrobbles to `pendingScrobble` table.
      3. Mark played state via `markPlayed` (`UPDATE song SET played = ...`).
      4. Save stream cache records (`CachedSongRecord.save`).
    * GRDB throws a fatal SQLite error: `sqlite3_step failure 10: disk I/O error` or `attempt to write a readonly database`.
  * *Ref:* [Apple Developer: Encrypting Your App's Files](https://developer.apple.com/documentation/uikit/protecting_the_user_s_privacy/encrypting_your_app_s_files), [GRDB: Database Protection Class](https://github.com/groue/GRDB.swift#database-file-protection)
  * *Remediation:* Explicitly set `FileProtectionType.completeUntilFirstUserAuthentication` on the database file and directory:
    ```swift
    try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: directory.path)
    ```

### 4.2 PlayQueueStore Persistence
* **File Reference:** [`KnightMusic/Core/Playback/PlayQueueStore.swift#L77`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayQueueStore.swift#L77)
* **P0 BUG — Unprotected Queue Writes:**
  * Line 77 writes `PlayQueue.json` and `PlayPosition.json` with:
    `try data.write(to: url, options: .atomic)`
  * It does **not** specify `.completeFileProtectionUntilFirstUserAuthentication`.
  * In [`PlayerEngine+Playback.swift#L431`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+Playback.swift#L431), `savePositionNow()` is called **every 10 seconds** during playback.
  * When driving with a locked phone, writing to `PlayPosition.json` fails with an authorization error once data protection engages.

### 4.3 Keychain Password Accessibility
* **File Reference:** [`KnightMusic/Core/API/Keychain.swift#L26`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/API/Keychain.swift#L26), [`Keychain.swift#L92`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/API/Keychain.swift#L92)
* **Verified Working:**
  * Line 26 sets `item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock`.
  * Line 92 sets `options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]` on the file fallback.
  * The password for the Navidrome server **can** be retrieved while the phone is locked, provided the user has unlocked the device at least once after device boot.

### 4.4 StreamCache and DownloadManager Disk Access
* **File References:** [`KnightMusic/Core/Playback/StreamCache.swift#L48-L57`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/StreamCache.swift#L48-L57), [`KnightMusic/Core/Downloads/DownloadManager.swift#L51-L55`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Downloads/DownloadManager.swift#L51-L55)
* `StreamCache` writes to `Caches/StreamCache`. `Caches` directory files are generally retained across locks, but `StreamCache` calls `database.write { try record.save($0) }` (line 295), which crashes if GRDB is locked with `NSFileProtectionComplete`.
* `DownloadManager` writes to `Application Support/Downloads`. It also calls `database.write { try record.save($0) }` (line 314), failing under lock for the same reason.

---

## Area 5: Cold Launch in Background (CarPlay Without UI)

### 5.1 AppModel Initialization vs SwiftUI Lifecycle
* **File References:** [`KnightMusic/App/KnightMusicApp.swift#L46`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/App/KnightMusicApp.swift#L46), [`KnightMusic/App/AppModel.swift#L53-L64`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/App/AppModel.swift#L53-L64), [`AppModel.swift#L93-L100`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/App/AppModel.swift#L93-L100)
* **P0 BUG — `app.start()` Never Runs on CarPlay Cold Launch:**
  * In `KnightMusicApp.swift`:
    ```swift
    WindowGroup {
        RootView()
            ...
            .task { await app.start() }
    }
    ```
  * `.task { await app.start() }` is bound directly to `RootView()`.
  * When CarPlay cold-launches the app without the iPhone unlocking or presenting UI:
    1. `AppModel.init()` executes:
       * `restoreSession()` opens the database, reads account, and initializes `SubsonicClient`.
       * `installServiceWiring()` calls `player.configure(...)`, which calls `restoreSavedQueue()`.
    2. **However, `WindowGroup` is never rendered**, because the phone screen remains off and CarPlay runs on its own scene or in the background.
    3. Therefore, `app.start()` ([`AppModel.swift#L93`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/App/AppModel.swift#L93)) **is never called**!
  * **What Fails As a Result:**
    * `app.start()` is the **only** place where `await refresh()` is triggered at launch.
    * `refresh()` triggers `await reresolveAddress(maxAge: 20)` ([`AppModel.swift#L143`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/App/AppModel.swift#L143)).
    * Because `reresolveAddress` never runs, the `SubsonicClient` remains stuck on whatever `baseURL` was loaded from `cachedAddress` (line 318).
    * If `cachedAddress` was your home LAN address (`http://192.168.1.50:4533`), the client will **never switch to Tailscale** when launching in the car!
    * Streaming fails immediately; all network calls time out.

### 5.2 CarPlay Scene Manifest & Entitlements
* **File References:** [`project.yml#L66-L68`](file:///home/knight/Desktop/projects/knight-music/project.yml#L66-L68), [`KnightMusic/Resources/KnightMusic.entitlements`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Resources/KnightMusic.entitlements)
* **P0 ARCHITECTURAL GAP — No CarPlay Scene Manifest:**
  * `project.yml` lines 66–68 state:
    ```yaml
    UIApplicationSceneManifest:
      UIApplicationSupportsMultipleScenes: false
    ```
  * There is **no CarPlay scene manifest** in `Info.plist`.
  * Apple's CarPlay specification requires an audio application to declare:
    ```xml
    <key>UIApplicationSceneManifest</key>
    <dict>
        <key>UIApplicationSupportsMultipleScenes</key>
        <true/>
        <key>UISceneConfigurations</key>
        <dict>
            <key>CPTemplateApplicationSceneSessionRoleApplication</key>
            <array>
                <dict>
                    <key>UISceneConfigurationName</key>
                    <string>CarPlay</string>
                    <key>UISceneDelegateClassName</key>
                    <string>KnightMusic.CarPlaySceneDelegate</string>
                </dict>
            </array>
            <key>UIWindowSceneSessionRoleApplication</key>
            <array> ... </array>
        </dict>
    </dict>
    ```
  * Without this declaration, iOS **will not display Knight Music on the CarPlay screen**. The user can only control audio via the generic "Now Playing" app if playback was manually started from the iPhone before driving.
* **SideStore / Free Apple ID Constraint:**
  * `com.apple.developer.carplay-audio` is a restricted entitlement requiring Apple developer approval.
  * Under SideStore with a free Apple ID, custom entitlements cannot be signed by Apple's provisioning server.
  * *Verification Status:* **UNVERIFIED** on stock non-jailbroken device whether a free Apple ID certificate can install an app declaring `CPTemplateApplicationSceneSessionRoleApplication` without the provisioning profile failing validation during SideStore signing, or if it requires TrollStore / developer team override.

---

## Area 6: In-Car Network Dynamics & Handoff

### 6.1 Driving Away From Home: LAN → Tailscale Switch
* **File References:** [`KnightMusic/Core/Support/NetworkMonitor.swift#L28-L43`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Support/NetworkMonitor.swift#L28-L43), [`KnightMusic/App/AppModel.swift#L193-L203`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/App/AppModel.swift#L193-L203), [`KnightMusic/Core/Playback/PlayerEngine+Playback.swift#L489-L522`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+Playback.swift#L489-L522)
* **The Driveway Scenario:**
  1. The user starts playback at home on Wi-Fi. The song streams from `http://192.168.1.x:4533/rest/stream`.
  2. The user gets in the car and drives down the street. Wi-Fi signal degrades and drops.
  3. `NetworkMonitor` detects the path change from Wi-Fi to Cellular and notifies `AppModel.networkChanged()` ([`AppModel.swift#L193`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/App/AppModel.swift#L193)).
  4. `AppModel` sleeps 800ms and calls `reresolveAddress()`.
  5. `AddressResolver.resolve()` concurrently probes addresses; the LAN IP times out after 2.5s, while the Tailscale address (`http://100.x.y.z:4533`) succeeds.
  6. `AppModel` updates `client = SubsonicClient(baseURL: tailscaleURL)` and notifies session observers.
* **P0 BUG — Active Song Fails and Skips to Next Track:**
  * While `AppModel.client` is updated with the new Tailscale URL, **the currently playing `AVPlayerItem` is never updated**.
  * The active item's underlying `AVURLAsset` remains pointed to the dead LAN IP.
  * AVPlayer plays out whatever audio was buffered in RAM (10–30 seconds), then stalls and throws `AVPlayerItem.failedToPlayToEndTimeNotification`.
  * `PlayerEngine.handleFailure(p)` executes ([`PlayerEngine+Playback.swift#L489`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+Playback.swift#L489)).
  * It logs `"Item failed"`, marks the entry as failed (`failedEntryIds.insert(p.entry.id)`), and calls `load(index: nextExplicitIndex(), autoplay: true)`.
  * **Result:** The song the user was enjoying is abruptly aborted and skipped to the next song in the queue, instead of recovering and resuming from `currentTime` via the new Tailscale address.

### 6.2 Low Data Mode & Cellular Restrictions
* **File References:** [`KnightMusic/Core/Playback/StreamCache.swift#L50-L54`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/StreamCache.swift#L50-L54), [`KnightMusic/Core/API/SubsonicClient.swift#L53-L60`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/API/SubsonicClient.swift#L53-L60)
* **P1 Finding:**
  * In `StreamCache.swift`, `URLSessionConfiguration.default` is created without configuring:
    * `config.allowsConstrainedNetworkAccess` (defaults to `true`)
    * `config.allowsExpensiveNetworkAccess` (defaults to `true`)
  * When the vehicle is tethered to a cellular personal hotspot or an in-car Wi-Fi SIM with **Low Data Mode** active (`path.isConstrained == true`), `StreamCache` aggressively downloads 2–3 songs ahead in the queue at full bitrate ([`PlayerEngine+Playback.swift#L310`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+Playback.swift#L310)), burning metered data against user intent.
  * Only `AnimatedArtworkService` honors Low Data Mode via `UnmeteredPathMonitor`. `StreamCache` and `SubsonicClient` ignore it.

### 6.3 Timeout Intervals in Dead Zones
* `StreamCache` uses `timeoutIntervalForRequest = 30` ([`StreamCache.swift#L53`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/StreamCache.swift#L53)).
* When driving through mountain passes or tunnels with zero reception, background prefetch requests hang for 30 seconds before failing. While not fatal, this stalls the queue pump and delays switching to local downloads/cached files.

---

## Area 7: Siri & App Intents In-Car Hands-Free Audit

* **File References:** [`KnightMusic/Intents/PlayIntents.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Intents/PlayIntents.swift), [`KnightMusic/Intents/Entities.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Intents/Entities.swift), [`KnightMusic/Intents/ShortcutsProvider.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Intents/ShortcutsProvider.swift)

### 7.1 Existing Intents & Shortcuts
* The codebase implements 8 intents:
  1. `PlayAlbumIntent` (with `AlbumEntity`)
  2. `PlayArtistIntent` (with `ArtistEntity`)
  3. `PlayPlaylistIntent` (with `PlaylistEntity`)
  4. `PlayPauseIntent`
  5. `NextTrackIntent`
  6. `PreviousTrackIntent`
  7. `ShuffleLibraryIntent`
  8. `PlayFavoritesIntent`
* `KnightMusicShortcuts` (`AppShortcutsProvider`) registers 6 shortcuts:
  * *"Play \(\.$album) in Knight Music"*
  * *"Play \(\.$playlist) on Knight Music"*
  * *"Shuffle my library in Knight Music"*
  * *"Play my favorites in Knight Music"*
  * *"Pause Knight Music"*
  * *"Next song in Knight Music"*

### 7.2 In-Car Siri Hands-Free Deficiencies
1. **`PlayArtistIntent` Missing From App Shortcuts [P1]:**
   * While `PlayArtistIntent` is implemented in `PlayIntents.swift#L33`, it is **not registered** in `KnightMusicShortcuts.appShortcuts` ([`ShortcutsProvider.swift#L5-L53`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Intents/ShortcutsProvider.swift#L5-L53)).
   * If a driver says: *"Hey Siri, play Pink Floyd in Knight Music"*, Siri fails to recognize the command.
2. **No `PlaySongIntent` [P1]:**
   * There is no intent or entity for individual songs. Drivers cannot request specific tracks hands-free.
3. **No "Play" or "Resume" Phrases [P1]:**
   * `PlayPauseIntent` only defines the phrase `"Pause \(.applicationName)"` ([`ShortcutsProvider.swift#L40`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Intents/ShortcutsProvider.swift#L40)).
   * If a driver says *"Hey Siri, play Knight Music"* or *"Resume Knight Music"*, Siri does not match the shortcut and will typically start Apple Music instead.
4. **Missing `PreviousTrackIntent` Shortcut [P2]:**
   * `PreviousTrackIntent` is defined in `PlaybackIntents.swift`, but omitted from `ShortcutsProvider.swift`.
5. **No Media Domain `INPlayMediaIntentHandling` [P2]:**
   * Modern CarPlay voice interaction benefits from adopting Apple's Media Intents domain (`INPlayMediaIntent`). Without `INPlayMediaIntentHandling`, the app cannot act as the system's default audio provider or handle natural-language queries like *"Play 90s alternative"*.
6. **Locked Phone Intent Execution Failure [P0]:**
   * All queries in `Entities.swift` (`AlbumQuery`, `ArtistQuery`, `PlaylistQuery`) execute against `AppModel.shared?.database.pool.read { ... }`.
   * Because `library.sqlite` lacks `completeUntilFirstUserAuthentication` (Area 4), invoking any Siri shortcut while the phone is locked fails with an encrypted SQLite read error.

---

## Area 8: Architecture Hooks for a CarPlay Scene Module

To implement a native CarPlay template hierarchy (`CPTemplateApplicationSceneDelegate`, `CPTabBarTemplate`, `CPListTemplate`), the CarPlay scene module would interact with the existing architecture through the following types and methods:

```
┌────────────────────────────────────────────────────────┐
│               CarPlaySceneDelegate                     │
│         (CPTemplateApplicationSceneDelegate)           │
└───────────────┬────────────────────────┬───────────────┘
                │                        │
       Queries & Lists             Playback Control
                ▼                        ▼
┌──────────────────────────────┐ ┌───────────────────────┐
│      LibraryRepository       │ │     PlayerEngine      │
│  (LiveQuery<[T]> & One-Shot) │ │   (@Observable State) │
└───────────────┬──────────────┘ └───────────────────────┘
                │
         Database Pool
                ▼
┌──────────────────────────────┐
│        LibraryQueries        │
│    (Direct SQLite Reads)     │
└──────────────────────────────┘
```

### 8.1 List Fetching APIs (`LibraryRepository`)
* **Live Queries (Observation-backed):**
  * `func homeList(_ kind: HomeKind) -> LiveQuery<[Album]>`  
    *(Kinds: `.recent`, `.newest`, `.frequent`, `.starred`)*
  * `func playlists() -> LiveQuery<[Playlist]>`
  * `func playlistSongs(id: String) -> LiveQuery<[Song]>`
  * `func albums(sort: AlbumSort, search: String, limit: Int?) -> LiveQuery<[Album]>`  
    *(Sorts: `.name`, `.artist`, `.year`, `.recentlyAdded`, `.mostPlayed`, `.recentlyPlayed`)*
  * `func favoriteAlbums() -> LiveQuery<[Album]>`
  * `func albums(artistId: String) -> LiveQuery<[Album]>`
  * `func album(id: String) -> LiveQuery<AlbumContent>`
  * `func artists(search: String) -> LiveQuery<[Artist]>`
  * `func favoriteArtists() -> LiveQuery<[Artist]>`
  * `func favoriteSongs() -> LiveQuery<[Song]>`
  * `func downloadedSongs() -> LiveQuery<[Song]>`
  * `func radioStations() -> LiveQuery<[RadioStation]>`
* **Direct Asynchronous Lookups (Non-Live, ideal for CarPlay `CPListItem` builders):**
  * `func songs(ids: [String]) async -> [Song]`
  * `func song(id: String) async -> Song?`
  * `func albumContent(id: String) async -> AlbumContent`
  * `database.pool.read { db in try LibraryQueries.albums(db, sort: .recentlyAdded, search: "", limit: 25) }`

### 8.2 Playback Control APIs (`PlayerEngine`)
* **Transport & Queue Control:**
  * `func play(_ songs: [Song], startAt: Int? = nil, shuffle: Bool = false)`
  * `func playRadio(_ station: RadioStation)`
  * `func togglePlayPause()`
  * `func pause()`
  * `func resume()`
  * `func next()`
  * `func previous()`
  * `func seek(to time: TimeInterval)`
  * `func skip(to index: Int)`
  * `func enqueue(_ songs: [Song], next: Bool = false)`
  * `func setRepeat(_ mode: RepeatMode)`
  * `func setShuffle(_ on: Bool)`
* **Observing Playback State (for `CPNowPlayingTemplate` / Car UI):**
  * `var currentSong: Song? { get }`
  * `var isPlaying: Bool { get }`
  * `var isBuffering: Bool { get }`
  * `var currentTime: TimeInterval { get }`
  * `var duration: TimeInterval { get }`
  * `var currentIndex: Int { get }`
  * `var order: [QueueEntry] { get }`
  * `var queue: [Song] { get }`
  * `var repeatMode: RepeatMode { get }`
  * `var shuffleEnabled: Bool { get }`
  * `var currentRadio: RadioStation? { get }`

### 8.3 In-Car Artwork Loading
* **API:**
  * `ArtworkLoader.shared.image(coverArt: String?, size: Int) async -> UIImage?`
  * For CarPlay `CPListItem` images, request `size: 120` or `300` bucket to avoid scaling latency.

---

## Prioritized Action Plan

### Tier 1: P0 Fixes (Must fix before car testing)
1. **Wire Audio Interruption Began:** In [`PlayerEngine+Playback.swift#L392`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+Playback.swift#L392), set:
   ```swift
   audioSession.onInterruptionBegan = { [weak self] in
       self?.pause()
   }
   ```
2. **Set GRDB & Store Protection Classes:** In [`LibraryDatabase.swift#L32`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Library/LibraryDatabase.swift#L32) and [`PlayQueueStore.swift#L41`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayQueueStore.swift#L41), apply `FileProtectionType.completeUntilFirstUserAuthentication` to Application Support subdirectories and files so database and queue operations survive phone lock.
3. **Trigger Session Start in Background:** Move `await app.start()` out of `RootView.task` into `AppModel.init()` (or a non-UI lifecycle hook) so address resolution and server sync run when cold-launched by CarPlay or Siri.
4. **Active Song Address Reconnect:** In `PlayerEngine`, add recovery logic when network path changes and address resolver picks a new URL: if currently streaming, reload the current track from the new base URL at `currentTime` instead of failing to the next song.

### Tier 2: P1 Fixes (In-Car Usability & Audio Integrity)
1. **Enable Steering Wheel Seek:** In [`RemoteCommands.swift#L55-L56`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/RemoteCommands.swift#L55-L56), enable `seekForwardCommand` and `seekBackwardCommand` wired to scrub start/end.
2. **Clean Now Playing Radio Metadata:** In [`NowPlayingCenter.swift#L42-L57`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/NowPlayingCenter.swift#L42-L57), omit `playbackQueueIndex`, `playbackQueueCount`, and `elapsedPlaybackTime` when `isLive` is true.
3. **Synchronous Artwork Cache Lookup on Publish:** Check Nuke's memory cache synchronously in `setSong` so cached album covers publish on the first pass, eliminating the CarPlay blank-image pop.
4. **Register Missing Siri Shortcuts:** Add `PlayArtistIntent`, "Play Knight Music", and "Resume Knight Music" phrases to `KnightMusicShortcuts`.
5. **Update Now Playing on AutoMix Rate Ramps:** Push rate updates to `NowPlayingCenter` when AutoMix alters playback speed to prevent car progress bar drift.

### Tier 3: P2 Polish
1. Add `AVAudioSessionRouteSharingPolicy.longFormAudio` to audio session category configuration.
2. Respect requested size in `MPMediaItemArtwork` handler closure.
3. Add `c.dislikeCommand` to `RemoteCommands`.
