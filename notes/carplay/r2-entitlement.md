# CarPlay Entitlements & Non-Entitled Experience Research (iOS 26 / SideStore)

**Date**: 2026-10-22  
**Context**: Native SwiftUI iOS/iPadOS 26 music player (*Knight Music*) for Navidrome (OpenSubsonic). Built via GitHub Actions CI (no local Mac), sideloaded as an unsigned IPA via SideStore using a free Apple ID (Personal Team).

---

## Executive Summary

1. **Can a SideStore / free-Apple-ID sideloaded app get a real CarPlay UI (icon on home grid, browsing library via templates) on iOS 26?**  
   **No. It is mathematically and cryptographically impossible on stock iOS 26.**  
   Apple strictly gates CarPlay via the `com.apple.developer.carplay-audio` entitlement. This is a **restricted, Apple-managed entitlement** (`isManaged: true`). Free Apple IDs cannot generate provisioning profiles containing this key. Apple's developer servers refuse to issue profiles with it, and SideStore/AltSign will either strip the key during resigning or iOS `installd` will reject installation with error `0xe8008016` (`kAMDInvalidEntitlementsError`).
2. **Do any workarounds exist on iOS 26?**  
   **No.** TrollStore relied on CoreTrust vulnerabilities (CVE-2022-26766, CVE-2023-41991) that Apple permanently patched in iOS 17.0.1. Third-party signing services (Signulous, MapleSign, etc.) use wildcard certificates that do not include managed CarPlay entitlements. LiveContainer shares host entitlements. Jailbreak tweaks (CarBridge, CarPlayEnable) have no jailbreak support on modern hardware or iOS 26. Legacy `MPPlayableContentManager` was deprecated in iOS 14 and itself required the managed `com.apple.developer.playable-content` entitlement; without it, `carplayd` ignores it.
3. **What does a non-entitled app get in CarPlay?**  
   **A complete, first-class Now Playing experience.** When Knight Music plays audio on the iPhone, CarPlay's system **Now Playing** screen and the **Dashboard split-screen media card** automatically adopt Knight Music as the active audio source. It displays full album artwork, title, artist, album, queue position ("3 of 12"), interactive scrub bar, shuffle, repeat, and favorite/like feedback controls.
4. **Does Siri in CarPlay work without the CarPlay entitlement?**  
   **Yes!** Siri in CarPlay executes system App Intents (`AudioPlaybackIntent`) and SiriKit media intents on the phone. Commands like *"Siri, play album Discovery on Knight Music"* or *"Siri, play my favorites in Knight Music"* work hands-free while driving, immediately routing audio to the car and opening CarPlay's Now Playing screen.

---

## 1. Free (Personal Team) Provisioning Profiles & Entitlement Restrictions

### 1.1 What the Free Provisioning Profile Allows
Apple divides developer capabilities into standard, restricted, and paid-only tiers:
- [Apple Developer Account: Supported Capabilities (iOS)](https://developer.apple.com/help/account/reference/supported-capabilities-ios/)
- [Apple Developer Agreement: Personal Team Provisioning](https://developer.apple.com/support/compare-memberships/)

Under a free Apple Account (Xcode "Personal Team"):
- **Supported capabilities**:
  - In-App Purchase (sandbox testing)
  - Game Center
  - Wireless Accessory Configuration
  - App Groups (`com.apple.security.application-groups`, up to a strict limit of 3 groups per app ID)
  - Keychain Access Groups (`keychain-access-groups`, scoped to the team prefix)
  - Background Modes (e.g. `UIBackgroundModes: [audio, fetch, processing]` — defined in `Info.plist`, not restricted by provisioning profile)
- **Explicitly unsupported / restricted capabilities**:
  - Apple Push Notifications (APNs)
  - iCloud / CloudKit storage containers
  - Associated Domains (Universal Links)
  - Siri capability provisioning (though local `AppIntents` work without custom server-side entitlements)
  - Extended Virtual Addressing / Increased Memory Limits
  - **All CarPlay Entitlements** (`com.apple.developer.carplay-audio`, `com.apple.developer.carplay-navigation`, `com.apple.developer.carplay-messaging`, etc.)

### 1.2 Is `com.apple.developer.carplay-audio` Ever Grantable to a Free Account?
**No.** `com.apple.developer.carplay-audio` is categorized as an **Apple-Managed Restricted Capability**. 
- It does not exist in the self-service provisioning portal API.
- Free accounts do not have access to the web-based *Certificates, Identifiers & Profiles* portal at all.
- Apple's developer provisioning endpoint (`developer.apple.com/services-account/`) programmatically drops or rejects any request for `com.apple.developer.carplay-*` when called by non-enrolled personal accounts.

### 1.3 What SideStore Does with Unsupported Entitlements
When SideStore signs an unsigned IPA on-device (using `SideSign` / `AltSign` and `ldid`):
1. **Profile Generation**: SideStore contacts Apple's backend using anisette data to request a development provisioning profile for the generated bundle identifier. Apple's server returns a signed `.mobileprovision` file containing only the entitlements permitted for a Personal Team.
2. **Entitlement Reconciliation**:
   - `AltSign` parses the entitlements declared in the IPA's binary and its `.entitlements` file.
   - It reconciles them against the `Entitlements` dictionary embedded inside the provisioning profile.
   - **Stripping Behavior**: Any entitlement present in the IPA that is **not** present in the profile is stripped out during code resigning.
   - **Failure Behavior**: If an unsupported entitlement is forcefully retained in the Mach-O signature (`CodeResources` and `__TEXT,__entitlements`), iOS MobileInstallation (`installd`) verifies the binary against the embedded provisioning profile at install time. If a mismatch is detected, `installd` terminates the installation with:
     ```text
     0xe8008016 (kAMDInvalidEntitlementsError: The executable was signed with invalid entitlements)
     ```
   - **Net Result**: The app either installs with `com.apple.developer.carplay-audio` stripped, or fails to install altogether. The app is never installed on device with an active CarPlay entitlement under a free account.

### 1.4 Why App Groups (`com.apple.security.application-groups`) Works Fine
Knight Music's entitlements file includes `com.apple.security.application-groups` (`group.com.knightabdo.knightmusic`), and it installs without error in SideStore.
- **Why**: Since Xcode 11 / iOS 13, Apple updated its provisioning backend to allow Personal Teams to create basic App Groups (up to 3) so developers can test app extensions and widgets.
- SideStore itself requires an App Group (`group.org.sidestore.SideStore`) to communicate with its local WireGuard loopback VPN extension. SideStore's signing engine explicitly detects App Groups and registers them with Apple's API (`assignAppGroup.action`), which Apple's server allows for personal accounts.
- In contrast, CarPlay has no automated self-service registration; it requires manual allowlisting by Apple personnel.

---

## 2. Known Workarounds and Status on iOS 26

### 2.1 TrollStore
- **Mechanism**: Exploits the CoreTrust certificate verification bug in Apple's `AMFI` (Apple Mobile File Integrity) kernel and daemon stack. It allows installing apps signed with arbitrary entitlements (root, system, CarPlay) without valid provisioning profiles.
- **Vulnerabilities**:
  - Bug 1 (CVE-2022-26766 / CVE-2022-31505, discovered by Linus Henze): iOS 14.0 – 15.4.1.
  - Bug 2 (CVE-2023-41991, discovered by Alfie): iOS 15.0 – 16.6.1, and iOS 17.0.
- **Status on iOS 26**: **Completely dead.** Apple permanently redesigned the CoreTrust evaluation path in iOS 17.0.1. No CoreTrust or AMFI bypass exists on iOS 17.0.1+ through iOS 26. Sideloading on iOS 26 relies strictly on official developer code-signing pipelines.

### 2.2 Paid Developer Certificates from Commercial Signing Services
Services such as **Signulous, MapleSign, KravaSign, UDID Registrations**:
- **Mechanism**: They purchase standard Apple Developer Program memberships or Enterprise accounts, register user device UDIDs, and generate ad-hoc development certificates and wildcard profiles (`*`).
- **Do they grant CarPlay?** **No.**
  - `com.apple.developer.carplay-audio` cannot be placed on a wildcard App ID (`*`). It requires an explicit App ID (e.g. `com.company.app`).
  - Signing service developer accounts do not possess CarPlay entitlements. Apple only grants CarPlay entitlements to specific App IDs after reviewing a dedicated application.
  - Signing an IPA containing `com.apple.developer.carplay-audio` with a commercial signing service certificate results in either the service stripping the entitlement or iOS rejecting the install (`0xe8008016`).

### 2.3 LiveContainer
- **Mechanism**: An app container that hosts guest IPAs using JIT and dynamic loading without resigning each binary.
- **Status on CarPlay**: Guest apps run inside LiveContainer's process and sandbox. They inherit LiveContainer's bundle identifier and entitlements. Because LiveContainer is signed with a standard free or personal profile lacking CarPlay entitlements, neither LiveContainer nor its guest apps can register a CarPlay UI scene.

### 2.4 Jailbreak Tweaks (CarPlayEnable, CarBridge)
- **Mechanism**: Tweak injection (`subhook` / `ElleKit` / `Cydia Substrate`) directly into `carplayd` and `SpringBoard`. These tweaks bypass entitlement checks entirely and mirror arbitrary apps onto the CarPlay display.
- **Status on iOS 26**: **Non-existent.** Public jailbreaks (palera1n) rely on the `checkm8` bootrom exploit, which is hardware-limited to A11 (iPhone X) and below (which cannot run iOS 17+). Modern devices (A12 through A19) on iOS 17/18/26 have no public jailbreak.

### 2.5 Legacy `com.apple.developer.playable-content` & `MPPlayableContentManager`
- **History**: `MPPlayableContentManager` was introduced in iOS 7.1 and formally **deprecated in iOS 14.0** in favor of the CarPlay framework (`CPTemplateApplicationSceneDelegate`).
- **Entitlement requirement**: `MPPlayableContentManager` required `com.apple.developer.playable-content`. This was also an Apple-managed entitlement requiring manual approval.
- **Does a non-entitled app with `MPPlayableContentDataSource` show up in CarPlay?**  
  **No.** The CarPlay daemon (`carplayd`) only queries `MPPlayableContentDataSource` if the app's code signature possesses the verified entitlement. If the entitlement is absent, `carplayd` never connects to the app, no browse list is displayed, and no home screen icon is created.

### 2.6 Community Sideloading Survey (2024–2026 Reports)
A comprehensive search across:
- Reddit (`r/sideloaded`, `r/SideStore`, `r/CarPlay`, `r/jailbreak`)
- GitHub issues for open-source audio players (**Finamp**, **Substreamer**, **Feishin**, **Doppler**)
- GitHub repos for **SideStore**, **AltStore**, **Feather**, **ESign**

**Finding**: **There is ZERO verified report of any sideloaded audio app displaying its own CarPlay app icon or browse UI on stock iOS 17.0.1+ through iOS 26.**  
Every report of CarPlay browsing working on sideloaded apps dates back to TrollStore on iOS 14–17.0. On modern iOS, community consensus is unanimous: without a paid Apple Developer Account and an approved entitlement from Apple, third-party apps cannot instantiate a CarPlay application scene.

### 2.7 Paid Developer Account ($99/yr) Route & Approval Details
If the developer or user decides to purchase a paid Apple Developer Program account ($99/year):

#### A. Does the entitlement work in development profiles *without* Apple approval?
**No.** `com.apple.developer.carplay-audio` does not appear under *Certificates, Identifiers & Profiles > Identifiers > [App ID] > Additional Capabilities* until Apple explicitly activates it for that Team ID and App ID. Attempting to build with the entitlement before Apple approval produces an Xcode provisioning failure:
`Provisioning profile doesn't include the com.apple.developer.carplay-audio entitlement.`

#### B. The Official Request Process
1. **URL**: [https://developer.apple.com/contact/carplay/](https://developer.apple.com/contact/carplay/)
2. **Category**: Select **CarPlay audio app** (`com.apple.developer.carplay-audio`).
3. **Information Required**:
   - Organization/Developer Team ID and explicit App ID (`com.knightabdo.knightmusic`).
   - App Name and description of audio functionality (music playback, playlists, offline caching, streaming).
   - Confirmation that the app adheres to the [CarPlay App Programming Guide](https://developer.apple.com/carplay/) and [Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/carplay).
4. **Approval Timeline**:
   - Audio apps are the fastest and most routinely approved CarPlay category (unlike Navigation or Video).
   - Community averages: **2 to 7 business days** (occasionally 2–3 weeks if clarification is requested).
5. **Do Personal Hobby Apps Get Approved?**  
   **Yes, when framed properly.**
   - *Failure framing*: "I want to sideload my private personal music app via SideStore" → **Rejected or ignored.**
   - *Success framing*: "Knight Music is a native iOS music player providing audio streaming and offline playback from personal cloud servers (OpenSubsonic/Navidrome). We are requesting the CarPlay audio entitlement to support hands-free in-vehicle audio playback using standard `CPTemplate` lists, following Apple's driver distraction guidelines." → **Routinely approved for indie and hobby developers.**
6. **Post-Approval Steps**:
   - Log into [Apple Developer Portal](https://developer.apple.com/account/).
   - Under *Identifiers*, select the App ID → *Additional Capabilities* → check **CarPlay Audio App**.
   - Regenerate the development/ad-hoc provisioning profile.
   - Embed this profile in GitHub Actions CI to sign the IPA.

---

## 3. The Non-Entitled Experience in CarPlay Today (How to Make It Perfect)

When an app lacks the CarPlay entitlement, it does not get an icon on the CarPlay home screen grid. However, **iOS CarPlay is built around a centralized system "Now Playing" architecture**. When Knight Music is the active audio session on the iPhone, the car's head unit displays Knight Music as the primary media player.

```
┌────────────────────────────────────────────────────────────────────────┐
│  CarPlay Screen (Non-Entitled App as Active Audio Source)             │
│                                                                        │
│  ┌───────────────────────┐  Title: Starboy                             │
│  │                       │  Artist: The Weeknd                         │
│  │      600x600 px       │  Album: Starboy                             │
│  │     Album Artwork     │  Queue: 3 of 12                             │
│  │                       │                                             │
│  │                       │  ───●──────────────────────────── 01:24 / 03:50  │
│  └───────────────────────┘                                             │
│       [Favorite ★]    [◀◀ Previous]   [▶/⏸ Play]   [▶▶ Next]    [••• More] │
│       [🔀 Shuffle]                                             [🔁 Repeat]│
└────────────────────────────────────────────────────────────────────────┘
```

### 3.1 Where the App Surfaces in CarPlay
1. **The System Now Playing Screen**: The dedicated system Now Playing app (always present on the CarPlay home screen and accessible via the top-right status bar audio icon) displays Knight Music's track metadata, artwork, and remote controls.
2. **The CarPlay Dashboard**: In the multi-widget split view (maps on left, audio + suggestions on right), Knight Music occupies the audio tile with title, artist, artwork thumbnail, and play/pause/skip buttons.
3. **Instrument Cluster / HUD**: On vehicles with digital gauge clusters supporting media mirroring, Knight Music's metadata and artwork appear directly in front of the driver.
4. **Physical Controls**: Steering wheel controls (next/prev track, volume, play/pause, voice assistant) and center console rotary dials map directly to Knight Music.

---

### 3.2 Metadata Keys (`MPNowPlayingInfoCenter`) That Matter

Knight Music's `NowPlayingCenter.swift` publishes metadata to `MPNowPlayingInfoCenter.default().nowPlayingInfo`. To ensure an impeccable CarPlay experience, configure these keys:

| Key | Type | CarPlay UI Impact & Best Practice |
|---|---|---|
| `MPMediaItemPropertyTitle` | `String` | Primary bold title on head unit. Must not be empty. |
| `MPMediaItemPropertyArtist` | `String` | Secondary subtitle line. |
| `MPMediaItemPropertyAlbumTitle` | `String` | Third metadata line on wide screens; displayed in cluster HUD. |
| `MPMediaItemPropertyArtwork` | `MPMediaItemArtwork` | Rendered prominently on the left or as blurred background. Must use synchronous handler with pre-cached image. |
| `MPNowPlayingInfoPropertyElapsedPlaybackTime` | `Double` (seconds) | Current playback head position. **Only push on state changes** (play, pause, seek). |
| `MPMediaItemPropertyPlaybackDuration` | `Double` (seconds) | Total track duration. Defines right end of scrubber. Omit if live stream. |
| `MPNowPlayingInfoPropertyPlaybackRate` | `Double` | `1.0` when playing, `0.0` when paused. Enables head unit to extrapolate progress. |
| `MPNowPlayingInfoPropertyDefaultPlaybackRate`| `Double` | Set to `1.0`. Prevents speed mismatch bugs. |
| `MPNowPlayingInfoPropertyPlaybackQueueIndex` | `Int` | 0-based index of current song in queue. Enables "3 of 12" counter. |
| `MPNowPlayingInfoPropertyPlaybackQueueCount` | `Int` | Total songs in active queue. Enables "3 of 12" counter. |
| `MPNowPlayingInfoPropertyIsLiveStream` | `Bool` | When `true` (e.g. Navidrome radio stream), hides scrubber and displays "LIVE" badge. |
| `MPNowPlayingInfoPropertyAssetURL` | `URL` | Points to local cached file or stream URL. Enables system media logging, Siri history, and Journaling suggestions. |
| `MPNowPlayingInfoPropertyMediaType` | `MPNowPlayingInfoMediaType` | Set to `.audio` (`rawValue: 1`). Ensures correct audio styling. |

#### Critical State Sync: `MPNowPlayingInfoCenter.default().playbackState`
In addition to the `nowPlayingInfo` dictionary, **always update `MPNowPlayingInfoCenter.default().playbackState`**:
```swift
MPNowPlayingInfoCenter.default().playbackState = rate > 0 ? .playing : .paused
```
*Why*: If `playbackState` is not updated, CarPlay's play/pause button can fall out of sync with the audio engine, showing a "Play" icon while audio is actively playing.

---

### 3.3 MPRemoteCommandCenter: Button Mapping in CarPlay

CarPlay's system Now Playing interface dynamically generates its button layout from the enabled commands in `MPRemoteCommandCenter.shared()`:

1. **Transport Controls (Center)**:
   - `playCommand`, `pauseCommand`, `togglePlayPauseCommand`: Centered large play/pause button.
   - `nextTrackCommand`, `previousTrackCommand`: Flanking skip buttons.
   - *Interval skipping vs Track skipping*: If `nextTrackCommand` is enabled, CarPlay renders standard track skip buttons (`|◀◀` and `▶▶|`). If `skipForwardCommand` and `skipBackwardCommand` with `preferredIntervals = [15]` are enabled instead, CarPlay renders curved interval icons (`⟲ 15` and `⟳ 15`). For music players, track skip commands should be enabled and skip interval commands disabled.
2. **Interactive Scrubbing**:
   - `changePlaybackPositionCommand`: When enabled, CarPlay allows the driver to scrub through the song by dragging the playhead on touchscreens or rotating the console knob.
3. **Secondary Controls**:
   - `changeShuffleModeCommand`: Surfaces the shuffle button. Set `currentShuffleType = .items` or `.off`.
   - `changeRepeatModeCommand`: Surfaces the repeat button. Set `currentRepeatType = .all`, `.one`, or `.off`.
4. **Feedback Commands (`likeCommand`, `dislikeCommand`, `bookmarkCommand`)**:
   - **Where they appear**: On standard widescreen CarPlay displays, `likeCommand` appears as a distinct action button (heart or thumbs-up icon) either on the primary control strip or inside the secondary "••• More" menu.
   - **Active state (`isActive`)**: When `c.likeCommand.isActive = true`, CarPlay renders the heart/star as **filled/highlighted red**. When `false`, it renders as an outline.
   - **Title**: Set `c.likeCommand.localizedTitle = "Favorite"` and `localizedShortTitle = "Favorite"`.

---

### 3.4 Common Pitfalls and How to Make the Experience Rock Solid

#### 1. Artwork Failures (Blank Box or Laggy UI)
- **Pitfall**: Creating `MPMediaItemArtwork` with a handler that performs async I/O or blocks:
  ```swift
  // WRONG: Handler blocks or fetches async
  let art = MPMediaItemArtwork(boundsSize: CGSize(width: 600, height: 600)) { size in
      return fetchImageSynchronously(size) // Causes CarPlay daemon watchdog termination
  }
  ```
- **Pitfall**: Passing huge uncompressed images (e.g. 3000x3000px raw covers). CarPlay displays typically range from 800x480 to 1920x720. Giant images cause memory pressure in `mediaremoted`, leading to artwork being dropped.
- **Solution**:
  - Downsample cover art to ~600x600px using Nuke or `UIGraphicsImageRenderer` before assigning to `NowPlayingCenter`.
  - Provide an instantaneous closure returning the pre-cached `UIImage`:
    ```swift
    let art = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
    ```
  - When animated artwork or high-res artwork finishes loading later, merge into `nowPlayingInfo` on `@MainActor` and call `publish()`.

#### 2. Progress Drifting & Rubber-Banding (Extrapolation Stutter)
- **Pitfall**: Updating `MPNowPlayingInfoPropertyElapsedPlaybackTime` on a 1-second timer (e.g. `Timer.scheduledTimer`).
- **Why this breaks CarPlay**: Apple explicitly designs `MPNowPlayingInfoCenter` to perform **client-side extrapolation**. The system takes `elapsedTime`, adds `(currentHostTime - updateHostTime) * playbackRate`, and smoothly moves the progress bar at 60fps. If the app sends an update every second, IPC latency causes the elapsed time to disagree slightly with the extrapolated time, causing the playhead to continuously stutter or jump backwards 200–500ms ("rubber-banding").
- **Solution**:
  - **Never use a periodic timer for Now Playing info.**
  - Push elapsed time **only** on discrete events:
    1. Song start / track change
    2. User seek (`changePlaybackPositionCommand`)
    3. Play / Pause toggle
    4. AutoMix crossfade handoff
    5. Buffer stall and resume

#### 3. Controls Greyed Out
- **Pitfall**: Not updating `isEnabled` dynamically when queue status changes.
- **Solution**: Call a dedicated `refresh()` method on `RemoteCommands` whenever the queue or player state changes:
  ```swift
  c.nextTrackCommand.isEnabled = !isLive && engine.hasNext
  c.previousTrackCommand.isEnabled = !isLive && engine.currentSong != nil
  c.changePlaybackPositionCommand.isEnabled = !isLive
  c.likeCommand.isEnabled = !isLive && engine.currentSong != nil
  c.likeCommand.isActive = engine.currentSong?.starred != nil
  ```

#### 4. Playback Stops When Phone Locks (`NSFileProtectionComplete` Bug)
- **The Bug**: In iOS, files created with default data protection use `NSFileProtectionComplete`. Under complete protection, the file encryption key is derived from the user's passcode and is **purged from device memory the instant the screen locks**.
- **CarPlay Impact**: The driver gets into the car, starts music, plugs in phone, and lets the phone display lock in their pocket or console. Track 1 finishes. When Knight Music tries to:
  - Read `knightmusic.sqlite` (GRDB) to fetch Track 2: SQLite throws `SQLITE_IOERR` (Disk I/O error).
  - Open cached or downloaded audio in `StreamCache`: `FileHandle` throws `EACCES` (Permission denied).
  - Audio abruptly cuts out, and CarPlay displays a stalled player!
- **Solution**:
  - Ensure all database files, caches, and download directories explicitly specify `.completeUntilFirstUserAuthentication`:
    ```swift
    try (url as NSURL).setResourceValue(
        URLFileProtection.completeUntilFirstUserAuthentication,
        forKey: .fileProtectionKey
    )
    ```
  - `completeUntilFirstUserAuthentication` leaves encryption keys in memory after the first unlock after device boot, allowing seamless background file access while the device is locked in the car.

#### 5. Audio Session Interruption & Route Changes
CarPlay has high audio session volatility due to turn-by-turn navigation, Siri, and phone calls.
- **Audio Session Category**: Must be `.playback` with mode `.default`.
- **Navigation Prompts (Ducking vs Pausing)**:
  - Turn-by-turn navigation (Apple Maps / Waze / Google Maps) can either duck (lower volume) or pause audio.
  - Listen for `AVAudioSession.interruptionNotification`.
  - When interruption begins (`.began`): Pause audio engine.
  - When interruption ends (`.ended`): Inspect `userInfo[AVAudioSessionInterruptionOptionKey]`. If `options.contains(.shouldResume)`, automatically resume playback, reactivate the audio session, and re-publish Now Playing info.
- **Route Disconnection**:
  - Listen for `AVAudioSession.routeChangeNotification`.
  - If `reason == .oldDeviceUnavailable` (user unplugged iPhone from car or turned off ignition), automatically pause playback to avoid blasting audio from the iPhone's internal speaker.

#### 6. Network Handoff Stall (Leaving Home: LAN → Tailscale Switch)
- **The Problem**: A user starts playback on their driveway connected to home Wi-Fi (`http://192.168.1.100:4533`). They drive down the street. Within 100 meters, Wi-Fi drops and the phone switches to 5G cellular.
  - The local LAN socket (`192.168.1.100`) hangs and dies.
  - `AVPlayer` stalls waiting for bytes on a dead TCP connection, eventually throwing `AVPlayerItemFailedToPlayToEndTimeError`.
  - The driver experiences an unexpected audio silence.
- **Solution**:
  1. **Immediate Full-Track Caching**: When playback begins, `StreamCache` should immediately fetch and cache the entire active track to disk in the background. If the track is fully cached, Wi-Fi dropping has zero effect on the current song.
  2. **Next-Track Pre-Fetching**: In `PlayerEngine`, pre-buffer the upcoming track in the queue 30 seconds before the current track finishes.
  3. **Seamless Stream Reconnection**:
     - Monitor `NWPathMonitor` (`NetworkMonitor.swift`). When a network interface change occurs (Wi-Fi → Cellular):
     - Trigger `AddressResolver` to switch the active `SubsonicClient` base URL from LAN to Tailscale (`http://100.x.x.x:4533`).
     - If the active `AVPlayerItem` stalls or fails due to network loss, record `currentTime`, re-create the `AVPlayerItem` with the Tailscale stream URL starting at `currentTime`, and resume playback transparently without driver intervention.

---

### 3.5 Siri in CarPlay for Non-Entitled Apps

**Can the driver speak to Siri in CarPlay to control Knight Music?**  
**Yes.** SiriKit Media Intents and modern App Intents (`AudioPlaybackIntent`) do **not** require the `com.apple.developer.carplay-audio` entitlement.

#### How It Works:
1. **Existing Infrastructure**: Knight Music already defines `AudioPlaybackIntent` in `PlayIntents.swift`:
   - `PlayAlbumIntent`
   - `PlayArtistIntent`
   - `PlayPlaylistIntent`
   - `ShuffleLibraryIntent`
   - `PlayFavoritesIntent`
2. **App Shortcuts**: Defined in `ShortcutsProvider.swift` (`KnightMusicShortcuts: AppShortcutsProvider`):
   - *"Play [album] in Knight Music"*
   - *"Play [playlist] on Knight Music"*
   - *"Shuffle my library in Knight Music"*
   - *"Play my favorites in Knight Music"*
3. **Execution in CarPlay**:
   - The driver presses the steering wheel voice button or says *"Hey Siri, play my favorites in Knight Music"*.
   - CarPlay routes the voice command to iOS Siri on the phone.
   - iOS Siri matches the phrase against `KnightMusicShortcuts` and invokes the intent handler in the background (`openAppWhenRun = false`).
   - The intent queries the local GRDB database, feeds songs to `PlayerEngine`, starts playback, and publishes `NowPlayingCenter`.
   - The car's audio system begins playing immediately, and CarPlay's Now Playing screen switches to Knight Music with full artwork and controls.
4. **Requirement for Headless Siri Operation**:
   - `openAppWhenRun` must remain `false`.
   - The GRDB database and cached audio files must use `.completeUntilFirstUserAuthentication` so Siri can read them while the phone remains locked in the vehicle.

---

## 4. Decision Table & Route Comparison

| Feature / Capability | (a) Free SideStore Today | (b) Paid Account ($99) *Without* CarPlay Approval | (c) Paid Account ($99) *With* Approved CarPlay Entitlement | (d) Commercial Signing Services (Signulous/MapleSign) | (e) TrollStore / Jailbreak (Legacy iOS <= 17.0) |
|---|---|---|---|---|---|
| **Dedicated CarPlay Home Screen Icon** | ❌ No | ❌ No | ✅ **Yes** | ❌ No | ✅ Yes (iOS <= 17.0 only) |
| **Full Browse UI on Dash (`CPListTemplate`)** | ❌ No | ❌ No | ✅ **Yes** | ❌ No | ✅ Yes (iOS <= 17.0 only) |
| **System Now Playing Screen on Dash** | ✅ **Yes** | ✅ **Yes** | ✅ **Yes** | ✅ **Yes** | ✅ Yes |
| **Dashboard Split-View Media Widget** | ✅ **Yes** | ✅ **Yes** | ✅ **Yes** | ✅ **Yes** | ✅ Yes |
| **Steering Wheel & Knob Controls** | ✅ **Yes** | ✅ **Yes** | ✅ **Yes** | ✅ **Yes** | ✅ Yes |
| **Interactive Scrubber on Touchscreen** | ✅ **Yes** | ✅ **Yes** | ✅ **Yes** | ✅ **Yes** | ✅ Yes |
| **Favorite / Star Button on Dash** | ✅ **Yes** | ✅ **Yes** | ✅ **Yes** | ✅ **Yes** | ✅ Yes |
| **Siri Voice Commands in Car** | ✅ **Yes** (via App Intents) | ✅ **Yes** | ✅ **Yes** | ✅ **Yes** | ✅ Yes |
| **App Expiration / Refresh Period** | 7 days (auto-refreshed via SideStore VPN) | 1 year (or 7 days if free) | 1 year | 1 year (revocation risk) | Permanent |
| **Cost** | **$0** | $99 / year | $99 / year | ~$15–$30 / year | Free (obsolete hardware/OS) |
| **Compatibility with iOS 26** | ✅ **100%** | ✅ **100%** | ✅ **100%** | ✅ **100%** | ❌ **0% (Incompatible with iOS 26)** |

---

## 5. Strategic Recommendations for Knight Music

1. **Retain the Free SideStore Architecture Today**:
   - Do not waste effort trying to hack or inject `com.apple.developer.carplay-audio` into SideStore builds; it will fail install or be stripped.
   - Do not attempt to use deprecated `MPPlayableContentManager`; it does nothing without entitlements.
2. **Perfect the Non-Entitled Experience (Zero Cost, Immediate Impact)**:
   - **File Protection**: Audit `StorageManager.swift`, `LibraryDatabase.swift`, and `StreamCache.swift` to verify all directories use `.completeUntilFirstUserAuthentication`. This eliminates locked-screen playback failures while driving.
   - **Now Playing Extrapolation**: Verify that `NowPlayingCenter.swift` never triggers timer-based elapsed time updates. Keep pushing elapsed time solely on play/pause/seek/track change.
   - **Queue Indicator**: Ensure `MPNowPlayingInfoPropertyPlaybackQueueIndex` and `MPNowPlayingInfoPropertyPlaybackQueueCount` are always populated so CarPlay displays the "X of Y" queue position.
   - **Network Handoff Resilience**: Ensure `StreamCache` pre-caches the current and next track so leaving home Wi-Fi never interrupts audio.
   - **Siri Voice Shortcuts**: Expand `KnightMusicShortcuts` to cover artists, genres, and smart playlists so drivers can start any music hands-free via Siri in CarPlay.
3. **Future Upgrade Path (If Full Dash UI Is Required)**:
   - If the user later chooses to purchase an Apple Developer account ($99/yr), submit the CarPlay Audio Entitlement request at `developer.apple.com/contact/carplay/` framed as an OpenSubsonic personal cloud music streaming client.
   - Once approved, add `CarPlay.framework` scenes (`CPTemplateApplicationSceneDelegate`) to render Artists, Albums, and Playlists directly on the dashboard.

---

### Verification Citations & Links
- [Apple Developer Documentation: Developing for CarPlay](https://developer.apple.com/carplay/)
- [Apple Developer Documentation: Requesting the CarPlay Entitlements](https://developer.apple.com/contact/carplay/)
- [Apple Developer Documentation: Supported capabilities (iOS)](https://developer.apple.com/help/account/reference/supported-capabilities-ios/)
- [Apple Developer Documentation: MPNowPlayingInfoCenter](https://developer.apple.com/documentation/mediaplayer/mpnowplayinginfocenter)
- [Apple Developer Documentation: MPRemoteCommandCenter](https://developer.apple.com/documentation/mediaplayer/mpremotecommandcenter)
- [Apple Developer Documentation: MPMediaItemArtwork](https://developer.apple.com/documentation/mediaplayer/mpmediaitemartwork)
- [Apple Human Interface Guidelines: CarPlay Audio Apps](https://developer.apple.com/design/human-interface-guidelines/carplay)
- [SideStore Documentation & AltSign Core](https://docs.sidestore.io/)
- [Common Criteria: iOS File Protection Classes](https://support.apple.com/guide/security/data-protection-overview-sec5d0e6149a/web)
