# CarPlay Audio App Production Playbook (Apple's Way — iOS 26 Reference)

*Document Version:* 1.0.0  
*Target Platforms:* iOS 26.x, iPadOS 26.x, Xcode 26 SDK  
*Target App:* **Knight Music** (Offline-first Subsonic/Navidrome client for iOS)  
*Distribution Baseline:* SideStore / Free Apple ID unsigned IPA + GitHub Actions CI (`macos-26` runner)  
*Date:* 2026-10-22  

---

## Executive Summary & Architecture Blueprint

Building a production-grade CarPlay audio application requires understanding a fundamental architectural divide:
1. **The System Now Playing Interface:** Works automatically for **any** iOS app playing audio via `AVAudioSession` and publishing metadata via `MPNowPlayingInfoCenter` / `MPRemoteCommandCenter`. This operates even without CarPlay-specific entitlements, without a custom CarPlay scene, and across Free Apple ID / SideStore installations.
2. **The CarPlay Template Application UI:** The bespoke in-car application interface (tabs, lists, albums, playlists, custom Now Playing controls) built via Apple's **`CarPlay.framework`** (`CPTemplateApplicationScene`). This requires a dedicated scene delegate, template hierarchy navigation, strict compliance with driver safety rules, and on physical devices, the restricted **`com.apple.developer.carplay-audio`** entitlement.

This playbook provides the end-to-end engineering specification to build, verify, and ship Knight Music's CarPlay integration according to Apple's official specifications.

---

## 1. Scene Setup & App Lifecycle Architecture

### 1.1 CPTemplateApplicationScene and CPTemplateApplicationSceneDelegate

CarPlay runs on an independent external display with its own window hierarchy and lifecycle. Starting with iOS 13 and unified in modern iOS SDKs, CarPlay applications do **not** instantiate custom `UIWindow` or render raw `UIView` / SwiftUI view trees on the in-dash screen. Instead, Apple provides a template-driven scene managed by `CPTemplateApplicationSceneDelegate`.

#### Protocol Definition:
```swift
import CarPlay

public protocol CPTemplateApplicationSceneDelegate: UISceneDelegate {
    // Called when CarPlay connects to the vehicle head unit
    func templateApplicationScene(
        _ templateApplicationScene: CPTemplateApplicationScene,
        didConnect interfaceController: CPInterfaceController
    )
    
    // Called when CarPlay disconnects from the vehicle
    func templateApplicationScene(
        _ templateApplicationScene: CPTemplateApplicationScene,
        didDisconnect interfaceController: CPInterfaceController
    )
    
    // Optional: Window-based connection for navigation apps (audio apps do NOT use this)
    optional func templateApplicationScene(
        _ templateApplicationScene: CPTemplateApplicationScene,
        didConnect interfaceController: CPInterfaceController,
        to window: CPWindow
    )
}
```
*Official Reference:* [CPTemplateApplicationSceneDelegate Documentation](https://developer.apple.com/documentation/carplay/cptemplateapplicationscenedelegate)

#### Connection Semantics:
* When `didConnect interfaceController:` fires, the application **must immediately** set a root template using `interfaceController.setRootTemplate(_:animated:completion:)`. Failing to provide a root template promptly causes the CarPlay session to hang or crash with an `NSGenericException`.
* When `didDisconnect interfaceController:` fires, the application must invalidate references to the interface controller, tear down observers, cancel pending thumbnail fetch tasks, and flush transient template caches.
* Audio apps receive **only** the template-based connection (`didConnect interfaceController:`). They do **not** draw into `CPWindow` (which is reserved exclusively for turn-by-turn Navigation apps rendering custom map layers).

---

### 1.2 Info.plist Scene Manifest & SwiftUI App Lifecycle

Modern SwiftUI apps (such as Knight Music, entry point `@main struct KnightMusicApp: App`) use SwiftUI's `WindowGroup` for the iPhone/iPad UI. Because CarPlay introduces a second, concurrent window scene session, the system configuration requires explicit multi-scene support.

#### The `UIApplicationSupportsMultipleScenes` Requirement:
* **MANDATORY:** `UIApplicationSupportsMultipleScenes` **must be set to `true`**.
* If `UIApplicationSupportsMultipleScenes` is set to `false`, iOS enforces single-window operation. When connected to CarPlay, iOS cannot instantiate the `CPTemplateApplicationSceneSessionRoleApplication` session alongside the phone window scene, resulting in the CarPlay screen failing to connect or crashing at launch.

#### Complete `Info.plist` Configuration (`project.yml` / Info.plist):
```xml
<key>UIApplicationSceneManifest</key>
<dict>
    <key>UIApplicationSupportsMultipleScenes</key>
    <true/>
    <key>UISceneConfigurations</key>
    <dict>
        <!-- Standard iPhone / iPad Window Scene is handled automatically by SwiftUI WindowGroup -->
        <!-- CarPlay Template Application Scene -->
        <key>CPTemplateApplicationSceneSessionRoleApplication</key>
        <array>
            <dict>
                <key>UISceneClassName</key>
                <string>CPTemplateApplicationScene</string>
                <key>UISceneConfigurationName</key>
                <string>CarPlay Configuration</string>
                <key>UISceneDelegateClassName</key>
                <string>$(PRODUCT_MODULE_NAME).CarPlaySceneDelegate</string>
            </dict>
        </array>
    </dict>
</dict>
```

#### SwiftUI App Integration Pattern:
Because SwiftUI does not have a native `CarPlayScene` declarative type, the scene is connected via UIKit delegate routing:
```swift
import SwiftUI
import CarPlay

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        if connectingSceneSession.role == UISceneSession.Role(rawValue: "CPTemplateApplicationSceneSessionRoleApplication") {
            let config = UISceneConfiguration(
                name: "CarPlay Configuration",
                sessionRole: connectingSceneSession.role
            )
            config.delegateClass = CarPlaySceneDelegate.self
            return config
        }
        
        let config = UISceneConfiguration(
            name: "Default Configuration",
            sessionRole: connectingSceneSession.role
        )
        return config
    }
}
```

---

### 1.3 Dashboard Scene, Instrument Cluster Scene, & "CarPlay Ultra"

| Scene Role | API Identifier | Allowed for Audio Apps? | Purpose & Behavior |
| :--- | :--- | :--- | :--- |
| **Main Application Scene** | `CPTemplateApplicationSceneSessionRoleApplication` | **YES** | Primary template interface (Tabs, Lists, Grids, Now Playing). |
| **Dashboard Scene** | `CPTemplateApplicationDashboardSceneSessionRoleApplication` | **NO** | Reserved strictly for Navigation apps (renders mini-maps, turn cards). Audio apps appear on the Dashboard automatically via the system's built-in media widget. |
| **Instrument Cluster Scene** | `CPInstrumentClusterScene` / `CPTemplateApplicationInstrumentClusterScene` | **NO** | Reserved for Navigation apps (renders turn guidance & map layers behind the steering wheel). |
| **Next-Gen CarPlay ("CarPlay Ultra")** | Multi-screen vehicle system integration | **NO custom cluster UI** | Introduced WWDC 2022/2024. Powers speedometer, climate, and clusters. Third-party audio apps do **not** get custom cluster rendering; they supply standard `MPNowPlayingInfoCenter` data which the vehicle cluster reads and formats. |

*Official Reference:* [CarPlay App Programming Guide — App Categories](https://developer.apple.com/documentation/carplay)

---

## 2. Templates Available to Audio Apps and Framework Limits

CarPlay strictly restricts available templates based on the app's entitlement category. Audio applications are permitted a focused subset designed for safe, low-distraction browsing and playback control.

```
                          ┌───────────────────────┐
                          │   CPTabBarTemplate    │ (Root: Max 4 Tabs)
                          └───────────┬───────────┘
                                      │
              ┌───────────────────────┼───────────────────────┐
              ▼                       ▼                       ▼
      ┌───────────────┐       ┌───────────────┐       ┌───────────────┐
      │CPListTemplate │       │CPGridTemplate │       │CPSearchTemplate│
      │  (Library)    │       │ (Quick Access)│       │  (Catalog)    │
      └───────┬───────┘       └───────────────┘       └───────────────┘
              │ Push (Max stack depth: 5)
              ▼
      ┌───────────────┐
      │CPListTemplate │
      │  (Album/Queue)│
      └───────────────┘
              ▲
              │ Presented / System Shared
      ┌───────┴───────────────┐
      │ CPNowPlayingTemplate  │ (Shared instance: CPNowPlayingTemplate.shared)
      └───────────────────────┘
```

---

### 2.1 Allowed Templates & Specifications

#### 1. `CPTabBarTemplate`
* **Role:** Standard root template for audio applications.
* **Limit:** `CPTabBarTemplate.maximumTabCount` is a class property. For audio apps, it is capped at **4 tabs** (exceeding this throws an exception or drops tabs).
* **Allowed Child Root Templates:** Child templates of a tab bar must be instances of **`CPListTemplate`** or **`CPGridTemplate`**.
* **Signature:**
  ```swift
  init(templates: [CPTemplate])
  func updateTemplates(_ newTemplates: [CPTemplate])
  ```

#### 2. `CPListTemplate` & `CPListSection`
* **Role:** Hierarchical drill-down lists (e.g., Albums, Artists, Playlists, Tracks).
* **Limits:**
  * `CPListTemplate.maximumItemCount`: Class property; system threshold is typically **500 items** across all sections combined. Excess items are discarded with an `os_log` warning.
  * `CPListTemplate.maximumSectionCount`: Class property; caps total sections.
  * **Navigation Stack Limit:** `CPInterfaceController` enforces a strict **maximum template depth limit of 5 levels**. Attempting to push a 6th template throws `NSInvalidArgumentException` and crashes the session.
* **Empty / Loading States:**
  ```swift
  let list = CPListTemplate(title: "Downloads", sections: [])
  list.emptyViewTitleVariants = ["No Downloads Found"]
  list.emptyViewSubtitleVariants = ["Downloaded songs from your server will appear here."]
  ```

#### 3. `CPListItem` & Indicators
* **Dimensions:** `CPListItem.maximumImageSize` returns the allowed point size (typically **40×40 pt** to **60×60 pt**).
* **Accessory Types:** `CPListItemAccessoryType`:
  * `.none`: No accessory icon.
  * `.disclosureIndicator`: Standard chevron for navigable collections.
  * `.cloud`: Indicates cloud-only item.
* **Now Playing Indicator & Progress:**
  * `playingIndicatorLocation`: `CPListItemPlayingIndicatorLocation`: `.none`, `.leading`, `.trailing`. Displays an animated equalizer icon on the currently playing track.
  * `playbackProgress`: `CGFloat` (0.0 to 1.0) renders an inline horizontal progress bar (iOS 14+).
* **Handler Completion Semantics (CRITICAL):**
  ```swift
  item.handler = { selectableListItem, completion in
      // 1. CarPlay immediately shows an activity spinner on this row if accessoryType is .none
      Task {
          await player.play(song)
          // 2. MUST invoke completion() once action finishes to dismiss the loading spinner
          completion()
      }
  }
  ```

#### 4. `CPListImageRowItem` & Modern Card Elements
Introduced in iOS 14 and expanded in iOS 17/18/26, `CPListImageRowItem` provides horizontal card carousels inside vertical lists:
* **Legacy:** `init(text: String?, images: [UIImage])`
* **Modern (iOS 17+ / 26):** Accepts structured element hierarchies:
  ```swift
  let card = CPListImageRowItemCardElement(
      image: albumCover,
      showsImageFullHeight: true,
      title: "Discovery Mix",
      subtitle: "Navidrome",
      tintColor: .systemRed
  )
  
  let row = CPListImageRowItem(
      text: "Featured For You",
      elements: [card],
      allowsMultipleLines: false
  )
  row.listImageRowHandler = { item, selectedIndex, completion in
      // Handle tap on specific card
      completion()
  }
  ```

#### 5. `CPAssistantCellConfiguration` ("Ask Siri to Play")
Enables an assistant cell at the top or bottom of a list to trigger Siri intents directly:
```swift
let assistantConfig = CPAssistantCellConfiguration(
    position: .top,
    visibility: .always,
    assistantAction: .playMedia
)
let list = CPListTemplate(title: "Music", sections: [section], assistantCellConfiguration: assistantConfig)
```

#### 6. `CPNowPlayingTemplate`
Audio apps do **not** instantiate `CPNowPlayingTemplate()`. They configure and observe the system-provided singleton: **`CPNowPlayingTemplate.shared`**.
* **Transport Controls (`updateNowPlayingButtons(_:)`):**
  Accepts up to **5 buttons** displayed across the player toolbar. Subclasses of `CPNowPlayingButton`:
  * `CPNowPlayingShuffleButton` (cycles shuffle modes)
  * `CPNowPlayingRepeatButton` (cycles repeat modes)
  * `CPNowPlayingPlaybackRateButton` (cycles playback speeds: 1×, 1.25×, 1.5×, 2×)
  * `CPNowPlayingAddToLibraryButton` (add to favorites / library)
  * `CPNowPlayingMoreButton` (action sheet / options)
  * `CPNowPlayingImageButton` (custom image action)
* **Metadata & Up Next Integration:**
  * `isAlbumArtistButtonEnabled: Bool`: When `true`, tapping the album/artist label triggers `nowPlayingTemplateAlbumArtistButtonTapped(_:)`.
  * `isUpNextButtonEnabled: Bool`: When `true`, displays the "Up Next" button; tapping triggers `nowPlayingTemplateUpNextButtonTapped(_:)`.
  * `upNextTitle: String?`: Configures localized title (e.g. "Queue (12)").
* **Observer Protocol (`CPNowPlayingTemplateObserver`):**
  ```swift
  extension CarPlayTemplateManager: CPNowPlayingTemplateObserver {
      func nowPlayingTemplateAlbumArtistButtonTapped(_ nowPlayingTemplate: CPNowPlayingTemplate) {
          guard let album = player.currentSong?.albumId else { return }
          pushAlbumDetail(albumId: album)
      }

      func nowPlayingTemplateUpNextButtonTapped(_ nowPlayingTemplate: CPNowPlayingTemplate) {
          pushQueueTemplate()
      }
  }
  ```
* **iOS 18.4+ / 26 Addition — `CPNowPlayingMode` & Sports Mode:**
  `CPNowPlayingMode` allows switching the player layout:
  * `CPNowPlayingMode.default`: Standard full-bleed music/album player.
  * `CPNowPlayingModeSports`: Specialized two-team broadcast layout (`leftTeam`, `rightTeam`, `eventStatus`, `backgroundArtwork`) for sports radio / audio streams.

#### 7. `CPSearchTemplate`
* **Allowed for Audio Apps:** **YES.** Pushed onto `interfaceController`.
* **Behavior:** Presents search field and localized software keyboard.
* **Delegate (`CPSearchTemplateDelegate`):**
  ```swift
  func searchTemplate(
      _ searchTemplate: CPSearchTemplate,
      updatedSearchText searchText: String,
      completionHandler: @escaping ([CPListItem]) -> Void
  ) {
      Task {
          let results = await repository.search(query: searchText)
          let items = results.map { CPListItem(text: $0.title, detailText: $0.artist) }
          completionHandler(items)
      }
  }
  ```

#### 8. `CPAlertTemplate` & `CPActionSheetTemplate`
Modal templates for confirmation (e.g., "Clear Play Queue?", "Download All").

---

### 2.2 Strictly Forbidden Templates for Audio Apps

| Template | Status for Audio Apps | Consequence of Misuse |
| :--- | :--- | :--- |
| **`CPPointOfInterestTemplate`** | **FORBIDDEN** (Navigation / Charging / Parking only) | Immediate runtime exception or App Store rejection. |
| **`CPInformationTemplate`** | **FORBIDDEN** (Quick ordering / Parking details) | Runtime crash / template validation error. |
| **`CPMapTemplate`** | **FORBIDDEN** (Navigation only) | Exception thrown on setRootTemplate / pushTemplate. |

---

### 2.3 `CPSessionConfiguration` (Vehicle Limitations)

CarPlay monitors driving state and imposes dynamic safety restrictions:
```swift
final class SessionMonitor: NSObject, CPSessionConfigurationDelegate {
    private var config: CPSessionConfiguration?

    func start() {
        config = CPSessionConfiguration(delegate: self)
        evaluate(config?.limitedUserInterfaces ?? [])
    }

    func sessionConfiguration(_ sessionConfiguration: CPSessionConfiguration, limitedUserInterfacesChanged limitedUserInterfaces: CPLimitableUserInterface) {
        evaluate(limitedUserInterfaces)
    }

    private func evaluate(_ limits: CPLimitableUserInterface) {
        if limits.contains(.keyboard) {
            // Vehicle is in motion: disable text entry or hide search tab
        }
        if limits.contains(.lists) {
            // Truncate long lists to top 12 items to prevent deep browsing distraction
        }
    }
}
```
* `contentStyle`: `CPContentStyle`: Returns `.light` or `.dark` based on vehicle sensor ambient light, allowing the app to select high-contrast artwork assets.

---

## 3. Apple CarPlay Developer Guide (Audio Section) Rules

### 3.1 What is Required vs Forbidden

* **No Video Playback While Driving:** Video playback is strictly forbidden while the vehicle is in gear. Any attempt to present `AVPlayerLayer` or video tracks over CarPlay will fail review. (Parked video requires a dedicated Video category entitlement).
* **No Custom UIKit/SwiftUI Views:** The developer cannot draw custom buttons, views, or layouts on the CarPlay screen. All screens must be constructed from `CPTemplate` classes.
* **Zero Phone Interaction Required:** The app **must not** require the driver to touch or unlock their iPhone to operate the app. Screens stating "Please unlock your iPhone" or "Log in on iPhone" during active driving violate Apple's safety review guidelines.
* **Uninterrupted Lock-Screen Operation:** CarPlay is used while the phone remains locked in pockets, bags, or wireless charging pads.

---

### 3.2 Data Protection & Locked Operation (`NSFileProtection`)

> [!CAUTION]
> **The Locked iPhone Trap:** By default, standard iOS files and databases can inherit `NSFileProtectionComplete`. If files use complete protection, the encryption key is purged from memory when the iPhone locks. Accessing GRDB/SQLite or cache files while the phone is locked throws `NSFileReadNoPermissionError` / `sqlite3_open_v2 error 14 (cantopen)`.

#### Resolution for Knight Music:
1. **Database & File Cache Storage:** All SQLite databases (GRDB pool), WAL files, downloaded audio files, and artwork caches must be written with:
   ```swift
   // File attribute setting:
   try FileManager.default.setAttributes(
       [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
       ofItemAtPath: databaseURL.path
   )
   ```
2. **GRDB Configuration:** Ensure the `DatabasePool` is opened with flags that permit access while locked:
   ```swift
   var config = Configuration()
   config.defaultTransactionKind = .deferred
   config.fileAttributes = [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
   let dbPool = try DatabasePool(path: dbPath, configuration: config)
   ```
3. **Keychain Item Accessibility:** Server passwords and authentication tokens in the Keychain must use:
   `kSecAttrAccessibleAfterFirstUnlock` (never `kSecAttrAccessibleWhenUnlocked`).

---

### 3.3 Audio Session Policy & Route Sharing

Knight Music uses `AVPlayer` for streaming and AutoMix. Apple specifies precise audio session configuration for media applications:

#### Required Category, Mode, and Route Sharing Policy:
```swift
let session = AVAudioSession.sharedInstance()
try session.setCategory(
    .playback,
    mode: .default,
    policy: .longFormAudio, // Crucial for AirPlay 2 / CarPlay route arbitration
    options: []
)
try session.setActive(true)
```
*Official Reference:* [AVAudioSessionRouteSharingPolicy.longFormAudio](https://developer.apple.com/documentation/avfaudio/avaudiosessionroutesharingpolicy/longformaudio)

* **`.longFormAudio` Policy:** Signals to iOS that Knight Music is an extended media player (music/podcast). This prevents routing collisions and registers the app with system route arbitration on the vehicle bus.
* **Mode:** `.default` for music (causes navigation prompts to smoothly **duck** music volume); `.spokenAudio` for podcasts/audiobooks (causes music to **pause** and resume during navigation prompts).

#### Interruption Handling:
* **Phone Calls & Siri:** Triggers `AVAudioSession.interruptionNotification`. On `.began`, pause playback. On `.ended`, check `InterruptionOptions.shouldResume` before resuming.
* **Navigation Voice Prompts:** Handled automatically at the hardware/OS level when `.playback` is used. iOS ducks audio level by ~12dB during Siri or CarPlay Maps navigation speech, then restores full volume.

---

### 3.4 Connection & Playback Resume Rules

> [!IMPORTANT]
> **Strict Prohibition on Unsolicited Autoplay:**  
> Apple's CarPlay Human Interface Guidelines and Developer Guide explicitly state:  
> **An audio app MUST NOT automatically start playing audio when CarPlay connects unless the user was actively playing audio immediately prior to the connection.**

* If audio was playing on iPhone speaker/AirPods when connecting to the car, seamless handoff to car audio is expected.
* If audio was stopped or paused, the app must connect silently, present the root template, populate Now Playing metadata, and **await user interaction** (touching a track or pressing Play).
* Violating this rule is one of the most common reasons for App Store rejection under Guideline 2.5.1 / CarPlay HIG.

---

### 3.5 Media Center Contracts: MPNowPlayingInfoCenter & Remote Commands

CarPlay reads directly from `MPNowPlayingInfoCenter.default()`:

#### Essential Now Playing Properties:
```swift
var info: [String: Any] = [
    MPMediaItemPropertyTitle: song.title,
    MPMediaItemPropertyArtist: song.artist ?? "",
    MPMediaItemPropertyAlbumTitle: song.album ?? "",
    MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
    MPNowPlayingInfoPropertyElapsedPlaybackTime: elapsedSeconds,
    MPMediaItemPropertyPlaybackDuration: durationSeconds,
    MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? 1.0 : 0.0,
    MPNowPlayingInfoPropertyDefaultPlaybackRate: 1.0,
    MPNowPlayingInfoPropertyPlaybackQueueIndex: currentQueueIndex, // 0-based
    MPNowPlayingInfoPropertyPlaybackQueueCount: totalQueueCount,   // Total tracks
    MPNowPlayingInfoPropertyIsLiveStream: false
]

// Artwork closure must supply resized images on demand
info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: CGSize(width: 600, height: 600)) { size in
    return downscaledImage(for: size)
}

MPNowPlayingInfoCenter.default().nowPlayingInfo = info
MPNowPlayingInfoCenter.default().playbackState = isPlaying ? .playing : .paused
```

#### Deprecation of `MPPlayableContentManager`:
* `MPPlayableContentManager` was deprecated in iOS 14.
* Apps relying solely on `MPPlayableContentManager` do **not** receive modern CarPlay template capabilities.
* Apps lacking the `com.apple.developer.carplay-audio` entitlement cannot use `MPPlayableContentManager` as a backdoor; non-entitled apps only appear in the system's generic "Now Playing" app when actively streaming audio.

---

### 3.6 Siri Voice Control: SiriKit vs Modern App Intents (iOS 26)

To support voice commands like *"Hey Siri, play Daft Punk in Knight Music"* while driving:

#### 1. Legacy SiriKit (`INPlayMediaIntent`):
Requires an Intents Extension conforming to `INPlayMediaIntentHandling`:
```swift
final class IntentHandler: INExtension, INPlayMediaIntentHandling {
    func handle(intent: INPlayMediaIntent, completion: @escaping (INPlayMediaIntentResponse) -> Void) {
        // Resolve media items and hand off to audio player
        completion(INPlayMediaIntentResponse(code: .success, userActivity: nil))
    }
}
```

#### 2. Modern App Intents (`AudioPlaybackIntent` & Assistant Schemas):
In modern iOS SDKs, Apple converges media intents into Swift-native App Intents using **Assistant Schemas**:
```swift
import AppIntents

@AssistantIntent(schema: .audio.playAudio)
struct PlayAudioAssistantIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Play Audio"

    @Parameter(title: "Target Media")
    var target: AudioContentEntity?

    @MainActor
    func perform() async throws -> some IntentResult {
        guard let songId = target?.id else { return .result() }
        await AppModel.shared.player.playSongById(songId)
        return .result()
    }
}
```
*Official Reference:* [AppIntents.AudioPlaybackIntent](https://developer.apple.com/documentation/appintents/audioplaybackintent)

---

## 4. Image & Artwork Handling

CarPlay displays vary from low-resolution 800×480 resistive head units to ultra-wide 4K digital cockpits. Handling artwork improperly leads to visual distortion, UI hitches, and system watchdog terminations.

### 4.1 Trait Collections & Sizing

```swift
// Query CarPlay display scale
let carPlayTrait = UITraitCollection(userInterfaceIdiom: .carPlay)
let scale = carPlayTrait.displayScale // Typically 1.0, 2.0, or 3.0
```

#### Dimension Standards:
| Location | Point Size | Max Pixel Size (@2x / @3x) | Target Aspect Ratio |
| :--- | :--- | :--- | :--- |
| **List Row Item (`CPListItem`)** | `CPListItem.maximumImageSize` (~40×40 to 60×60 pt) | 80×80 to 180×180 px | 1:1 Square |
| **Card Item (`CPListImageRowItemCardElement`)** | Variable (~120×120 pt) | 240×240 to 360×360 px | 1:1 or 3:4 Tall |
| **Now Playing Screen Artwork** | Adaptive | 600×600 to 1024×1024 px | 1:1 Square |

---

### 4.2 Asynchronous Image Loading Pattern

Because CarPlay list items are reference objects, images should be loaded asynchronously via Nuke and updated dynamically:

```swift
func configureArtwork(for item: CPListItem, coverArtId: String?) {
    guard let coverArtId else { return }
    let targetSize = CPListItem.maximumImageSize
    
    Task { @MainActor [weak item] in
        guard let image = await ArtworkLoader.shared.image(
            coverArt: coverArtId,
            size: Int(targetSize.width * 2)
        ) else { return }
        
        // Dynamically update the row thumbnail without reloading the entire section
        item?.setImage(image)
    }
}
```

* **Memory Guardrails:** Raw image data received over network streams must **never** be assigned directly to `item.setImage()`. Always decode and downscale to `CPListItem.maximumImageSize` in background tasks before dispatching to `@MainActor`.

---

## 5. Testing Without a Mac & Headless CI Verification

Because Knight Music is developed on Linux and built via GitHub Actions (`macos-26` runner), testing CarPlay requires automated tooling without physical hardware.

```
┌─────────────────────────────────────────────────────────────┐
│                 GitHub Actions macos-26 Runner              │
│                                                             │
│  1. Enable CarPlay: defaults write com.apple.iphonesimulator│
│  2. Boot Simulator: xcrun simctl boot <UDID>                │
│  3. Launch Simulator.app (Window Server active)             │
│  4. Attach Display: osascript click "I/O > External > CP"   │
│  5. Launch App: xcrun simctl launch <UDID> <bundleId>       │
│  6. Capture Head Unit:                                      │
│     xcrun simctl io booted screenshot --display=external    │
└─────────────────────────────────────────────────────────────┘
```

### 5.1 Simulator Entitlement Bypass (Crucial Finding)

> [!NOTE]
> **Simulator Verification Advantage:**  
> The iOS Simulator **does not cryptographically enforce** the `com.apple.developer.carplay-audio` provisioning profile signature. As long as `Info.plist` declares `CPTemplateApplicationSceneSessionRoleApplication` and `KnightMusic.entitlements` contains the entitlement key, the Simulator **will connect `CPTemplateApplicationSceneDelegate` and render the full CarPlay UI**, even with an unsigned or ad-hoc build!

---

### 5.2 Concrete Headless CI Automation Script

To enable the external display and capture screenshots in GitHub Actions:

```bash
#!/usr/bin/env bash
set -euo pipefail

# 1. Unlock CarPlay display in Simulator defaults
defaults write com.apple.iphonesimulator CarPlay -bool YES
defaults write com.apple.iphonesimulator CarPlayExtraOptions -bool YES

# 2. Boot the target device
SIM_ID=$(xcrun simctl list devices available | grep -m 1 "iPhone" | awk -F '[()]' '{print $2}')
xcrun simctl boot "$SIM_ID"

# 3. Open Simulator GUI (required for external display window server)
open -a Simulator

# 4. Trigger CarPlay Display Attachment via AppleScript
osascript <<'EOF'
tell application "System Events"
    tell process "Simulator"
        tell menu bar 1
            tell menu bar item "I/O"
                tell menu "I/O"
                    tell menu item "External Displays"
                        tell menu "External Displays"
                            click menu item "CarPlay"
                        end tell
                    end tell
                end tell
            end tell
        end tell
    end tell
end tell
EOF

sleep 3

# 5. Launch Knight Music with CarPlay debug arguments
xcrun simctl launch "$SIM_ID" com.knightabdo.knightmusic -CarPlayDebug YES

sleep 2

# 6. Capture the external CarPlay head unit screenshot!
xcrun simctl io "$SIM_ID" screenshot --display=external --mask=black /tmp/carplay-screen.png

# 7. Capture primary iPhone screen for comparison
xcrun simctl io "$SIM_ID" screenshot --display=internal /tmp/iphone-screen.png
```

* **Screenshot Command Syntax:**
  `xcrun simctl io booted screenshot --display=external <output.png>`
  * `--display=internal`: Captures phone display.
  * `--display=external`: Captures CarPlay head unit display.
  * `--mask=black`: Renders hardware bezel mask cleanly.

---

## 6. Entitlements & The Free Apple ID / SideStore Reality

### 6.1 Entitlement Request Process

The entitlement key for template audio applications is:
```xml
<key>com.apple.developer.carplay-audio</key>
<true/>
```

#### Official Request Workflow:
1. An organization must have an active paid Apple Developer Program membership ($99/year).
2. The developer submits an application at [Apple CarPlay Entitlement Request](https://developer.apple.com/contact/carplay/).
3. Apple evaluates the app category (Audio, Navigation, Charging, Parking, Communication).
4. Once granted, the capability becomes available in Developer Portal App IDs, allowing it to be baked into Provisioning Profiles.

---

### 6.2 What Happens at Runtime Without the Entitlement?

| Environment | Entitlement Present? | Behavior |
| :--- | :--- | :--- |
| **Xcode Simulator / CI** | **NO** (Unsigned / Free ID) | **Full Template UI Works.** Simulator ignores profile restrictions. `didConnect interfaceController:` fires, templates render, screenshots work. |
| **Physical Device (SideStore / Free ID)** | **NO** | **Template UI Does Not Launch.** SpringBoard hides the Knight Music app icon on the CarPlay display. `CPTemplateApplicationSceneDelegate` is **never called**. |
| **Physical Device (SideStore / Free ID)** | **NO** (Audio Playing) | **Audio & Now Playing Work.** System routes audio to vehicle speakers. System "Now Playing" app shows track title, artist, artwork, and responds to steering wheel remote controls (`RemoteCommands`). |
| **Physical Device (Paid Account + Profile)** | **YES** | **Full Native Experience.** Knight Music app icon appears on CarPlay dashboard; tapping opens custom `CPTabBarTemplate`. |

---

### 6.3 Knight Music Two-Tier Architecture Strategy

Because Knight Music targets users installing via SideStore with Free Apple IDs, the architecture must cleanly bifurcate into two tiers:

1. **Tier 1 (Universal / Physical Hardware on Free Apple ID):**
   * Robust `NowPlayingCenter` and `RemoteCommands` integration.
   * Lock-screen and car audio streaming over USB/Bluetooth/CarPlay.
   * Zero crashes when `CPTemplateApplicationScene` is ignored by the OS.
2. **Tier 2 (Template UI / Simulator, CI, & Entitled Builds):**
   * Full `CPTabBarTemplate` with Library, Playlists, Search, and Queue.
   * Compiles cleanly into the same binary.
   * Fully validated via GitHub Actions CI screenshots using the `--display=external` workflow.

---

## 7. Concrete Swift Implementation Sketches

Below are production-ready Swift sketches tailored to Knight Music's existing `PlayerEngine`, `LibraryRepository`, and `ArtworkLoader`.

### 7.1 CarPlaySceneDelegate.swift

```swift
import CarPlay
import UIKit

@MainActor
final class CarPlaySceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate {
    private var interfaceController: CPInterfaceController?
    private var templateManager: CarPlayTemplateManager?

    func templateApplicationScene(
        _ templateApplicationScene: CPTemplateApplicationScene,
        didConnect interfaceController: CPInterfaceController
    ) {
        self.interfaceController = interfaceController
        
        guard let appModel = AppModel.shared else {
            Log.carplay.error("AppModel.shared uninitialized during CarPlay didConnect")
            return
        }

        let manager = CarPlayTemplateManager(
            interfaceController: interfaceController,
            appModel: appModel
        )
        self.templateManager = manager
        manager.setupRootTemplate()
    }

    func templateApplicationScene(
        _ templateApplicationScene: CPTemplateApplicationScene,
        didDisconnect interfaceController: CPInterfaceController
    ) {
        templateManager?.tearDown()
        self.templateManager = nil
        self.interfaceController = nil
    }
}
```

---

### 7.2 CarPlayTemplateManager.swift

```swift
import CarPlay
import Foundation

@MainActor
final class CarPlayTemplateManager: NSObject {
    private weak var interfaceController: CPInterfaceController?
    private let appModel: AppModel

    init(interfaceController: CPInterfaceController, appModel: AppModel) {
        self.interfaceController = interfaceController
        self.appModel = appModel
        super.init()
    }

    func setupRootTemplate() {
        guard let interfaceController else { return }

        // 1. Library Tab (ListTemplate)
        let libraryTab = makeLibraryTemplate()

        // 2. Playlists Tab (ListTemplate)
        let playlistsTab = makePlaylistsTemplate()

        // 3. Search Tab (SearchTemplate)
        let searchTab = makeSearchTemplate()

        // 4. Tab Bar (Max 4 tabs for audio apps)
        let tabBar = CPTabBarTemplate(templates: [libraryTab, playlistsTab, searchTab])

        // Configure Now Playing Template buttons
        configureNowPlayingTemplate()

        interfaceController.setRootTemplate(tabBar, animated: false, completion: nil)
    }

    func tearDown() {
        CPNowPlayingTemplate.shared.remove(self)
    }

    private func makeLibraryTemplate() -> CPListTemplate {
        let albumsItem = CPListItem(text: "Albums", detailText: "Browse full albums", image: UIImage(systemName: "square.stack"))
        albumsItem.handler = { [weak self] _, completion in
            self?.pushAlbumsList(completion: completion)
        }

        let artistsItem = CPListItem(text: "Artists", detailText: "Browse by artist", image: UIImage(systemName: "music.mic"))
        artistsItem.handler = { [weak self] _, completion in
            self?.pushArtistsList(completion: completion)
        }

        let section = CPListSection(items: [albumsItem, artistsItem])
        let template = CPListTemplate(title: "Library", sections: [section])
        template.tabImage = UIImage(systemName: "music.note.house")
        return template
    }

    private func makePlaylistsTemplate() -> CPListTemplate {
        let template = CPListTemplate(title: "Playlists", sections: [])
        template.tabImage = UIImage(systemName: "music.note.list")
        
        Task { [weak template, weak self] in
            guard let self, let template else { return }
            let playlists = (try? await self.appModel.library.allPlaylists()) ?? []
            let items = playlists.map { pl in
                let item = CPListItem(text: pl.name, detailText: "\(pl.songCount) tracks", image: nil)
                item.handler = { [weak self] _, completion in
                    self?.pushPlaylistDetail(playlistId: pl.id, completion: completion)
                }
                return item
            }
            template.updateSections([CPListSection(items: items)])
        }
        return template
    }

    private func makeSearchTemplate() -> CPSearchTemplate {
        let search = CPSearchTemplate()
        search.tabImage = UIImage(systemName: "magnifyingglass")
        search.delegate = self
        return search
    }

    private func configureNowPlayingTemplate() {
        let np = CPNowPlayingTemplate.shared
        np.add(self)
        np.isAlbumArtistButtonEnabled = true
        np.isUpNextButtonEnabled = true
        np.upNextTitle = "Queue"

        let shuffle = CPNowPlayingShuffleButton { [weak self] _ in
            guard let player = self?.appModel.player else { return }
            player.setShuffle(!player.shuffleEnabled)
        }

        let repeatBtn = CPNowPlayingRepeatButton { [weak self] _ in
            guard let player = self?.appModel.player else { return }
            let next: RepeatMode = player.repeatMode == .off ? .all : (player.repeatMode == .all ? .one : .off)
            player.setRepeat(next)
        }

        let rate = CPNowPlayingPlaybackRateButton { [weak self] _ in
            // Cycle playback speed
        }

        np.updateNowPlayingButtons([shuffle, repeatBtn, rate])
    }

    private func pushAlbumsList(completion: @escaping () -> Void) {
        Task { [weak self] in
            defer { completion() }
            guard let self, let interfaceController = self.interfaceController else { return }
            let albums = (try? await self.appModel.library.allAlbums()) ?? []
            let items = albums.prefix(CPListTemplate.maximumItemCount).map { album in
                let item = CPListItem(text: album.name, detailText: album.artist, image: nil)
                item.handler = { [weak self] _, itemCompletion in
                    self?.pushAlbumTracks(albumId: album.id, completion: itemCompletion)
                }
                return item
            }
            let list = CPListTemplate(title: "Albums", sections: [CPListSection(items: Array(items))])
            interfaceController.pushTemplate(list, animated: true, completion: nil)
        }
    }

    private func pushAlbumTracks(albumId: String, completion: @escaping () -> Void) {
        Task { [weak self] in
            defer { completion() }
            guard let self, let interfaceController = self.interfaceController else { return }
            let songs = (try? await self.appModel.library.songs(forAlbumId: albumId)) ?? []
            let items = songs.map { song in
                let item = CPListItem(text: song.title, detailText: song.artist, image: nil)
                item.handler = { [weak self] _, trackCompletion in
                    self?.appModel.player.play(songs, startAt: songs.firstIndex(where: { $0.id == song.id }) ?? 0, shuffle: false)
                    trackCompletion()
                }
                return item
            }
            let list = CPListTemplate(title: "Tracks", sections: [CPListSection(items: items)])
            interfaceController.pushTemplate(list, animated: true, completion: nil)
        }
    }

    private func pushPlaylistDetail(playlistId: String, completion: @escaping () -> Void) {
        // Similar drill-down pattern
        completion()
    }
}

// MARK: - CPSearchTemplateDelegate
extension CarPlayTemplateManager: CPSearchTemplateDelegate {
    func searchTemplate(
        _ searchTemplate: CPSearchTemplate,
        updatedSearchText searchText: String,
        completionHandler: @escaping ([CPListItem]) -> Void
    ) {
        Task {
            let results = (try? await appModel.library.search(query: searchText)) ?? []
            let items = results.prefix(50).map { song in
                let item = CPListItem(text: song.title, detailText: song.artist, image: nil)
                item.handler = { [weak self] _, completion in
                    self?.appModel.player.play([song], startAt: 0, shuffle: false)
                    completion()
                }
                return item
            }
            completionHandler(Array(items))
        }
    }
}

// MARK: - CPNowPlayingTemplateObserver
extension CarPlayTemplateManager: CPNowPlayingTemplateObserver {
    func nowPlayingTemplateAlbumArtistButtonTapped(_ nowPlayingTemplate: CPNowPlayingTemplate) {
        guard let albumId = appModel.player.currentSong?.albumId else { return }
        pushAlbumTracks(albumId: albumId, completion: {})
    }

    func nowPlayingTemplateUpNextButtonTapped(_ nowPlayingTemplate: CPNowPlayingTemplate) {
        guard let interfaceController else { return }
        let queue = appModel.player.queue
        let items = queue.map { song in
            CPListItem(text: song.title, detailText: song.artist, image: nil)
        }
        let template = CPListTemplate(title: "Up Next", sections: [CPListSection(items: items)])
        interfaceController.pushTemplate(template, animated: true, completion: nil)
    }
}
```

---

## 8. Production Checklist

This checklist contains concrete, actionable requirements for production CarPlay readiness in Knight Music:

- [ ] **Scene Manifest Configuration:** Set `UIApplicationSupportsMultipleScenes: true` and declare `CPTemplateApplicationSceneSessionRoleApplication` pointing to `CarPlaySceneDelegate` in `project.yml` / `Info.plist`.
- [ ] **Immediate Root Template:** Set root template synchronously or immediately upon `templateApplicationScene(_:didConnect:)` to prevent watchdog timeouts.
- [ ] **Data Protection Audit:** Set `FileProtectionType.completeUntilFirstUserAuthentication` on the GRDB database folder, WAL files, downloaded music tracks, and artwork image caches.
- [ ] **Keychain Accessibility Audit:** Ensure authentication tokens and passwords use `kSecAttrAccessibleAfterFirstUnlock`.
- [ ] **Audio Session Configuration:** Verify `setCategory(.playback, mode: .default, policy: .longFormAudio, options: [])` is set before activating the session.
- [ ] **Autoplay Prohibition:** Confirm no audio begins playing automatically when CarPlay connects without explicit prior playback or user input.
- [ ] **Interruption & Ducking:** Validate that navigation prompts duck audio levels and phone calls/Siri trigger pause/resume with `shouldResume` checking.
- [ ] **Template Stack Guardrails:** Limit navigation drill-down depth to ≤ 4 levels (strict system limit is 5).
- [ ] **Tab Bar Bounds:** Limit root tabs to ≤ 4 tabs (strict audio app limit).
- [ ] **List Count Bounds:** Truncate dynamic lists to `CPListTemplate.maximumItemCount` (500 items).
- [ ] **Handler Completion Discipline:** Ensure every `CPListItem.handler` executes `completion()` on all code paths.
- [ ] **Now Playing Singleton:** Use `CPNowPlayingTemplate.shared` (do not instantiate `CPNowPlayingTemplate()`).
- [ ] **Observer Registration:** Implement `CPNowPlayingTemplateObserver` for Album-Artist and Up Next actions.
- [ ] **Artwork Downsampling:** Downsample all row thumbnails to `CPListItem.maximumImageSize` in background threads before calling `item.setImage()`.
- [ ] **Free Apple ID Graceful Fallback:** Ensure that if `com.apple.developer.carplay-audio` is not present in the mobileprovision profile, the app functions normally as an audio streamer via lock-screen/steering-wheel remote commands.
- [ ] **CI Visual Regression Testing:** Integrate `defaults write com.apple.iphonesimulator CarPlay -bool YES` and `xcrun simctl io booted screenshot --display=external` into GitHub Actions workflow.

---

## References & Official Citations

1. Apple Developer Documentation: [CarPlay Framework Reference](https://developer.apple.com/documentation/carplay)
2. Apple Developer Documentation: [CPTemplateApplicationSceneDelegate](https://developer.apple.com/documentation/carplay/cptemplateapplicationscenedelegate)
3. Apple Developer Documentation: [CPNowPlayingTemplate](https://developer.apple.com/documentation/carplay/cpnowplayingtemplate)
4. Apple Developer Documentation: [AVAudioSessionRouteSharingPolicy.longFormAudio](https://developer.apple.com/documentation/avfaudio/avaudiosessionroutesharingpolicy/longformaudio)
5. Apple Developer Documentation: [AppIntents AudioPlaybackIntent](https://developer.apple.com/documentation/appintents/audioplaybackintent)
6. Apple CarPlay Human Interface Guidelines: [CarPlay Design Guidance](https://developer.apple.com/design/human-interface-guidelines/carplay)
7. Apple WWDC 2024: *Say hello to the next generation of CarPlay design system*
8. Apple WWDC 2024: *Bring your App to Siri with App Intents*
9. Apple Developer Portal: [CarPlay Entitlement Application](https://developer.apple.com/contact/carplay/)
