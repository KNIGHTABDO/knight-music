# Open-Source & Commercial CarPlay Audio App Architectures (Reference Study)

> **Context:** Engineering research for **Knight Music** (native SwiftUI iOS/iPadOS 26 Navidrome / OpenSubsonic client). Offline-first GRDB mirror, dual-deck AVPlayer engine (`PlayerEngine` + AutoMix), Nuke 12 artwork, MPNowPlayingInfoCenter / MPRemoteCommandCenter, distributed via SideStore (free Apple ID) and built in GitHub Actions.  
> **Date:** 2026-10-22 | **Target OS:** iOS 26.x | **Target SDK:** Xcode 26 SDK.

---

## 1. Architectural Comparison Matrix

| Application | Backend API | Tab Bar Structure (Max 4) | Image Loading Strategy | Paging & Limits Handling | Playback State Sync | Offline / Cached Handling | Search & Siri Integration | Threading Model |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Amperfy**<br>([BLeeEZ/amperfy](https://github.com/BLeeEZ/amperfy)) | Subsonic / Ampache | 1. Home<br>2. Library<br>3. Cached<br>4. Playlists | `userInfo` tracking + async notification; calls `item.setImage(...)` | Clamps by `CPListTemplate.maximumItemCount / sections.count` | Only checks on connect; no live `item.isPlaying` indicator | Dedicated "Cached" tab + global offline toggle | `CPAssistantCellConfiguration` on root tabs; no keyboard search tab | `@MainActor` class; `NSFetchedResultsControllerDelegate` with `MainActor.assumeIsolated` |
| **Cassette**<br>([CassetteLab/cassette](https://github.com/CassetteLab/cassette)) | OpenSubsonic / Subsonic | 1. Home<br>2. Recents<br>3. Library<br>4. Search (proxy list) | `CarPlayArtwork.attach`: async Nuke/cache fetch + resize to `maximumImageSize` | `var itemLimit: Int { CPListTemplate.maximumItemCount }` prefixes | Updates button states; Up Next shows `queue.dropFirst(index+1)` | Online-first with offline fallback ("Unavailable") | `CPSearchTemplate` pushed via proxy list row; disables when driving via `CPSessionConfiguration` | Clean Swift Concurrency (`@MainActor`, async/await, cancelled `Task` on query) |
| **Vibrdrome**<br>([ddmoney420/vibrdrome](https://github.com/ddmoney420/vibrdrome)) | Subsonic / Navidrome | 1. Library<br>2. Playlists<br>3. Radio (optional)<br>4. Search (in Library) | Direct `URLSession` data fetch + `item.setImage(image)` | Clamps to `CPListTemplate.maximumItemCount` | Live `NowPlayingManager` updates + `item.playingIndicatorLocation = .trailing` | Online-first; fallback error templates | Push search template from library list; Siri intents | Task set management (`taskMap`); navigation lock (`isNavigating`); depth cap 4 |
| **Tromme**<br>([sweatyeggs69/Tromme](https://github.com/sweatyeggs69/Tromme)) | Plex / Subsonic / Jellyfin | 1. Home<br>2. Artists<br>3. Albums<br>4. Playlists | Async image fetch into `CPListItem` / condensed rows | Clamps tracks to `CPListTemplate.maximumItemCount - 1` | `withObservationTracking` async loop; guarded `isSelected` on buttons | Caches recent/favorites in local slot arrays | Siri media domain; background reprobe on wake | `@MainActor` extensions; async continuation-based Swift Observation |
| **A-Playa-Named-Gus**<br>([eslutz/A-Playa-Named-Gus](https://github.com/eslutz/A-Playa-Named-Gus)) | Jellyfin | 1. Albums<br>2. Audiobooks | System symbol fallbacks | Hard queries capped at 100/300 | `CPNowPlayingTemplate.shared` pushed on play | Session-based offline items | Siri playback intents | Modern async/await; helper wrapper `performTemplateOperation` |
| **Apple Music** | Apple Music / Cloud | 1. Listen Now<br>2. Browse<br>3. Radio<br>4. Library | Pre-cached progressive CDN assets | Strict section slicing + alphabet scrubbing | Native dynamic Now Playing + Up Next sheet | Downloaded section in Library + iOS 26 Pins at top | Siri steering wheel button + keyboard search parked | Native system daemon |
| **Spotify** | Spotify CDN | 1. Home<br>2. Your Library | Progressive thumbnail caching | Infinite scroll virtualized in CarPlay driver | Shared player state, trailing indicators | "Downloaded" filter in Your Library | Voice search button + parked keyboard | Native C++/Objective-C audio core |
| **Plexamp** | Plex Media Server | 1. Recent<br>2. Library<br>3. Downloads | Local cache mirror + thumbnail server | Paginated grids / letter indexes | State broadcast via MPNowPlayingInfo | Dedicated "Downloads" tab; drops offline gracefully | SiriKit intents | Native wrapper around React Native / C++ core |
| **Substreamer**<br>([ghenry22/substreamer](https://github.com/ghenry22/substreamer)) | Subsonic / Navidrome | 1. Home<br>2. Library<br>3. Offline<br>4. Playlists | Snapshot thumbnail loading | Fixed item count | MPNowPlayingInfoCenter reflection | Offline snapshots (local sqlite cache) | SiriKit media intents | Hybrid Cordova/Capacitor with native scene plugin |

---

## 2. Deep-Dive: Real Open-Source Source Code Analysis

### 2.1 Amperfy (`BLeeEZ/amperfy`)
*Source code on GitHub:* [`BLeeEZ/amperfy`](https://github.com/BLeeEZ/amperfy)

Amperfy is the most mature open-source Subsonic/Ampache iOS client with dedicated CarPlay support. It implements a complete `CPTemplateApplicationSceneDelegate` in Swift with Core Data `NSFetchedResultsController` bindings.

#### 1. Scene Connection & Lifecycle
Amperfy isolates scene handling in [`Amperfy/CarPlay/CarPlaySceneDelegate.swift`](https://github.com/BLeeEZ/amperfy/blob/master/Amperfy/CarPlay/CarPlaySceneDelegate.swift#L71-L161):
```swift
// CarPlaySceneDelegate.swift
nonisolated func templateApplicationScene(
  _ templateApplicationScene: CPTemplateApplicationScene,
  didConnect interfaceController: CPInterfaceController
) {
  Task { @MainActor in
    os_log("CarPlay: didConnect", log: self.log, type: .info)
    appDelegate.notificationHandler.register(self, selector: #selector(refreshSort), name: .fetchControllerSortChanged, object: nil)
    appDelegate.notificationHandler.register(self, selector: #selector(refreshOfflineMode), name: .offlineModeChanged, object: nil)
    
    appDelegate.player.addNotifier(notifier: self)
    CPNowPlayingTemplate.shared.add(self)
    self.interfaceController = interfaceController
    self.interfaceController?.delegate = self
    self.configureNowPlayingTemplate()

    // Account check: If no account configured, show disconnected placeholder
    guard let accountInfo = activeAccountInfo else {
      self.interfaceController?.setRootTemplate(disconnectedTemplate, animated: true, completion: nil)
      return
    }
    self.interfaceController?.setRootTemplate(rootBarTemplate, animated: false, completion: nil)
    
    if self.appDelegate.player.currentlyPlaying != nil, self.appDelegate.player.isPlaying {
      self.updatePlayerQueueSection()
      self.displayNowPlaying(immediately: true) {}
    }
  }
}
```
*Key insight:* When connecting, if music is already active, Amperfy immediately updates the queue and pushes `CPNowPlayingTemplate.shared`.

#### 2. Root Tab Structure (Max 4 Tabs)
Amperfy enforces Apple's CarPlay tab cap using `.prefix(upToAsArray: CPTabBarTemplate.maximumTabCount)` in [`CarPlaySceneDelegate.swift#L208-L216`](https://github.com/BLeeEZ/amperfy/blob/master/Amperfy/CarPlay/CarPlaySceneDelegate.swift#L208-L216):
- **Tab 1: Home** (`CPListTemplate`) — Contains dynamic rows (Recently Added, Recently Played, Random Albums/Artists) rendered with `CPListImageRowItem`.
- **Tab 2: Library** (`CPListTemplate`) — Top-level menu: Artists, Albums, Favorite Artists, Favorite Albums, Favorite Songs, Genres, Podcasts, Radios.
- **Tab 3: Cached** (`CPListTemplate`) — Mirror of Library showing downloaded/cached media only.
- **Tab 4: Playlists** (`CPListTemplate`) — Alphabetic list of server playlists.

#### 3. Image Row Carousels (`CPListImageRowItem`)
In [`Amperfy/CarPlay/CarPlayHomeTabExtension.swift#L80-L130`](https://github.com/BLeeEZ/amperfy/blob/master/Amperfy/CarPlay/CarPlayHomeTabExtension.swift#L80-L130), Amperfy leverages `CPListImageRowItem` to display horizontal artwork carousels:
```swift
let row = CPListImageRowItem(
  text: title,
  elements: imageRowElements,
  allowsMultipleLines: isDetailTemplate
)
row.listImageRowHandler = { [weak self] item, index, completion in
  guard let self, let selectedPlayable = sharedHome.data[section]?[index].playableContainable else { completion(); return }
  Task { @MainActor in
    if let album = selectedPlayable as? Album {
      let albumTemplate = createAlbumSongListTemplate(for: album, onlyCached: isOfflineMode)
      let _ = try? await interfaceController?.pushTemplate(albumTemplate, animated: true)
      completion()
    } else {
      self.appDelegate.player.play(context: PlayContext(containable: selectedPlayable))
      displayNowPlaying { completion() }
    }
  }
}
```

#### 4. Async Image Loading Architecture
CarPlay cannot wait for network requests while drawing tables. Amperfy populates `CPListItem` with a placeholder or cached thumbnail, sets `userInfo` tracking keys, and updates the image asynchronously once fetched ([`CarPlaySceneDelegate.swift#L598-L612`](https://github.com/BLeeEZ/amperfy/blob/master/Amperfy/CarPlay/CarPlaySceneDelegate.swift#L598-L612)):
```swift
if isThisRelatedToTheDownload {
  if let playable = playable {
    item.setImage(getImage(for: playable, isTrackDisplayed: isTrackDisplayed))
  } else if let entity = entity {
    item.setImage(
      LibraryEntityImage.getImageToDisplayImmediately(libraryEntity: entity, ...).carPlayImage(carTraitCollection: traits)
    )
  }
}
```

#### 5. Now Playing Controls & Up Next Queue
In [`Amperfy/CarPlay/CarPlayNowPlayingExtension.swift#L37-L80`](https://github.com/BLeeEZ/amperfy/blob/master/Amperfy/CarPlay/CarPlayNowPlayingExtension.swift#L37-L80):
- **Transport Buttons:**
  1. `CPNowPlayingRepeatButton` (cycles off -> all -> one).
  2. `CPNowPlayingShuffleButton` (toggles shuffle).
  3. `CPNowPlayingImageButton` (heart/favorite toggle, switching `.heartFill` / `.heartEmpty`).
  4. `CPNowPlayingPlaybackRateButton` (pushes a `CPListTemplate` containing 0.5x, 0.75x, 1.0x, 1.25x, 1.5x, 2.0x).
- **Header Actions:**
  - `isUpNextButtonEnabled = true` -> Pushes `playerQueueSection` (`CPListTemplate(title: "Queue")`).
  - `isAlbumArtistButtonEnabled = true` -> Pushes `createAlbumSongListTemplate(for: album)`.
- **Queue Limits Safeguard:**
  Amperfy strictly bounds items against `CPListTemplate.maximumItemCount` in [`CarPlayNowPlayingExtension.swift#L130-L155`](https://github.com/BLeeEZ/amperfy/blob/master/Amperfy/CarPlay/CarPlayNowPlayingExtension.swift#L130-L155):
  ```swift
  let userQueueMax = min(userQueueCount - 1, CPListTemplate.maximumItemCount - 1)
  // ...
  if (userQueue.count + nextQueueItems.count) >= CPListTemplate.maximumItemCount { break }
  ```

---

### 2.2 Cassette (`CassetteLab/cassette`)
*Source code on GitHub:* [`CassetteLab/cassette`](https://github.com/CassetteLab/cassette)

Cassette is a modern Swift-native client for Subsonic/OpenSubsonic servers modeled after Apple Music. Its CarPlay architecture is exceptionally clean and written against current Swift Concurrency standards.

#### 1. Headless Launch Handling
In [`Cassette/CarPlay/CarPlaySceneDelegate.swift#L10-L37`](https://github.com/CassetteLab/cassette/blob/main/Cassette/CarPlay/CarPlaySceneDelegate.swift#L10-L37), Cassette documents and solves a major CarPlay edge case:
```swift
/// CarPlay can start the process with no window at all, so the container is obtained through
/// `AppContainer.launched()` — the same shared launch the iPhone window awaits — and never from
/// `CassetteApp`'s `@State`, which does not exist when no window ever connected.
final class CarPlaySceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate {
    func templateApplicationScene(_ templateApplicationScene: CPTemplateApplicationScene, didConnect interfaceController: CPInterfaceController) {
        Task { @MainActor in
            guard let container = await AppContainer.launched() else {
                let item = CPListItem(text: "Cassette unavailable", detailText: "Open the app on your iPhone")
                let template = CPListTemplate(title: "Cassette", sections: [CPListSection(items: [item])])
                interfaceController.setRootTemplate(template, animated: false, completion: nil)
                return
            }
            let library = CarPlayLibrary(container: container, interfaceController: interfaceController)
            self.library = library
            library.start()
        }
    }
}
```

#### 2. The `CPSearchTemplate` Tab Bar Crash Workaround
In [`Cassette/CarPlay/CarPlayLibrary.swift#L25-L28`](https://github.com/CassetteLab/cassette/blob/main/Cassette/CarPlay/CarPlayLibrary.swift#L25-L28):
```swift
private let searchTemplate = CPSearchTemplate()
/// The tab itself is a list: CPTabBarTemplate only accepts certain template classes, and a
/// search template handed to it directly takes the whole root down with it.
private let searchTabTemplate: CPListTemplate
```
*Why this matters:* `CPTabBarTemplate` in CarPlay **only** accepts `CPListTemplate` or `CPGridTemplate`. Directly placing a `CPSearchTemplate` into `CPTabBarTemplate(templates:)` causes CarPlay to fail validation and display a black screen. Cassette creates a `searchTabTemplate` list whose only row is "Search your library", tapping which pushes `searchTemplate`.

#### 3. Driving Restriction Awareness (`CPSessionConfiguration`)
In [`Cassette/CarPlay/CarPlaySessionLimits.swift#L10-L38`](https://github.com/CassetteLab/cassette/blob/main/Cassette/CarPlay/CarPlaySessionLimits.swift#L10-L38), Cassette monitors driver distractions:
```swift
@MainActor
final class CarPlaySessionLimits: NSObject, CPSessionConfigurationDelegate {
    var isKeyboardAvailable: Bool {
        guard let configuration else { return true }
        return !configuration.limitedUserInterfaces.contains(.keyboard)
    }
    nonisolated func sessionConfiguration(_ sessionConfiguration: CPSessionConfiguration, limitedUserInterfacesChanged limitedUserInterfaces: CPLimitableUserInterface) {
        Task { @MainActor in self.onChange() }
    }
}
```
If the vehicle moves, Cassette replaces the search field with a passive informational cell:
`"Search is unavailable while driving — Ask Siri, or search once you have stopped"`.

#### 4. Artwork Resizing via UIGraphicsImageRenderer
In [`Cassette/CarPlay/CarPlayArtwork.swift#L20-L54`](https://github.com/CassetteLab/cassette/blob/main/Cassette/CarPlay/CarPlayArtwork.swift#L20-L54):
```swift
/// CarPlay sizes its rows from `maximumImageSize`; handing it anything larger wastes memory in
/// a process that also plays audio, and anything smaller renders soft on a car screen.
static func fitted(_ image: UIImage, to size: CGSize) -> UIImage {
    guard size.width > 0, size.height > 0 else { return image }
    let format = UIGraphicsImageRendererFormat.default()
    format.opaque = false
    return UIGraphicsImageRenderer(size: size, format: format).image { _ in
        image.draw(in: CGRect(origin: .zero, size: size))
    }
}
```

#### 5. Up Next Queue Filter
In [`Cassette/CarPlay/CarPlayNowPlaying.swift#L70-L82`](https://github.com/CassetteLab/cassette/blob/main/Cassette/CarPlay/CarPlayNowPlaying.swift#L70-L82):
```swift
// What is left to play, not the whole queue: the driver asked what is coming, and the
// tracks already behind them are noise on a car screen.
let upcoming = Array(state.queue.dropFirst(state.currentIndex + 1).prefix(library.itemLimit))
```
Cassette slices the queue from `currentIndex + 1` rather than dumping 2,000 tracks onto the driver's screen.

---

### 2.3 Vibrdrome (`ddmoney420/vibrdrome`)
*Source code on GitHub:* [`ddmoney420/vibrdrome`](https://github.com/ddmoney420/vibrdrome)

Vibrdrome is a Subsonic/Navidrome client with advanced defensive programming against CarPlay-specific runtime crashes.

#### 1. Template Stack Depth Guard (Preventing `clientExceededHierarchyDepthLimit`)
In [`Vibrdrome/CarPlay/CarPlayManager.swift#L184-L202`](https://github.com/ddmoney420/vibrdrome/blob/develop/Vibrdrome/CarPlay/CarPlayManager.swift#L184-L202):
```swift
/// Push a template while respecting CarPlay's 5-template hierarchy cap.
/// CarPlay throws `clientExceededHierarchyDepthLimit` if the stack ever
/// reaches 6, and the framework can auto-push `CPNowPlayingTemplate` when
/// the user taps the system Now Playing icon at the top-right. To leave
/// room for that auto-push, our own pushes are capped at depth 4 (root
/// tab bar + 3 user pushes); if a fourth user push is requested, the
/// topmost template is popped first so the new template replaces it.
private func safelyPushTemplate(_ template: CPTemplate, animated: Bool) {
    let maxOwnDepth = 4
    let stack = interfaceController.templates
    if stack.count >= maxOwnDepth {
        interfaceController.popTemplate(animated: false) { [weak self] _, _ in
            self?.interfaceController.pushTemplate(template, animated: animated) { _, _ in }
        }
    } else {
        interfaceController.pushTemplate(template, animated: animated) { _, _ in }
    }
}
```

#### 2. Navigation Debounce Guard (`isNavigating`)
On bumpy roads, drivers frequently double-tap buttons. Vibrdrome guards template pushes with a boolean latch ([`CarPlayManager.swift#L159-L182`](https://github.com/ddmoney420/vibrdrome/blob/develop/Vibrdrome/CarPlay/CarPlayManager.swift#L159-L182)):
```swift
private func navigateTo(_ builder: @escaping @MainActor () async throws -> CPListTemplate?) {
    guard !isNavigating else { return }
    isNavigating = true
    trackTask { [weak self] in
        guard let self else { return }
        defer { self.isNavigating = false }
        // async fetch and safelyPushTemplate...
    }
}
```

#### 3. Trailing Playing Indicator
In [`Vibrdrome/CarPlay/CarPlayManager.swift#L458`](https://github.com/ddmoney420/vibrdrome/blob/develop/Vibrdrome/CarPlay/CarPlayManager.swift#L458):
```swift
item.playingIndicatorLocation = .trailing
```
Setting `playingIndicatorLocation` allows the CarPlay equalizer animation to sit cleanly at the right edge without displacing title or album artwork.

---

### 2.4 Tromme (`sweatyeggs69/Tromme`)
*Source code on GitHub:* [`sweatyeggs69/Tromme`](https://github.com/sweatyeggs69/Tromme)

Tromme is a Plex/Subsonic audio client built with Swift Concurrency and `@Observable`.

#### 1. Preventing Now Playing Button Flashing
In [`Tromme/CarPlay/CarPlaySceneDelegate+NowPlaying.swift#L33-L64`](https://github.com/sweatyeggs69/Tromme/blob/main/Tromme/CarPlay/CarPlaySceneDelegate%2BNowPlaying.swift#L33-L64), Tromme solves a visual glitch where updating Now Playing buttons re-renders the entire row and flashes the shuffle button:
```swift
// One button whose selected state marks a favorite. Swapping two buttons via
// updateNowPlayingButtons() re-sends the whole row and flashes shuffle/repeat.
let favorite = CPNowPlayingImageButton(image: UIImage(systemName: "star.fill") ?? UIImage()) { [weak self] _ in
    self?.toggleFavorite()
}
self.favoriteButton = favorite

func rebuildNowPlayingButtons() {
    guard let favorite = favoriteButton,
          lastPublishedFavoriteState != currentTrackFavorited else { return }
    lastPublishedFavoriteState = currentTrackFavorited
    favorite.isSelected = currentTrackFavorited
}
```
*Crucial insight:* Modifying `button.isSelected` updates state in place without calling `CPNowPlayingTemplate.shared.updateNowPlayingButtons(...)`.

#### 2. Swift Observation Integration (`withObservationTracking`)
In [`Tromme/CarPlay/CarPlaySceneDelegate+NowPlaying.swift#L87-L100`](https://github.com/sweatyeggs69/Tromme/blob/main/Tromme/CarPlay/CarPlaySceneDelegate%2BNowPlaying.swift#L87-L100):
```swift
func startObservingPlayer() {
    observationTask?.cancel()
    observationTask = Task { [weak self] in
        while !Task.isCancelled {
            guard let self else { return }
            let p = self.player
            await withCheckedContinuation { continuation in
                withObservationTracking {
                    _ = p.isShuffled
                    _ = p.repeatMode
                    _ = p.currentTrack
                } onChange: {
                    continuation.resume()
                }
            }
            guard !Task.isCancelled else { return }
            self.syncMixButtons()
        }
    }
}
```

#### 3. Top Condensed Action Rows (`CPListImageRowItemCondensedElement`)
In [`Tromme/CarPlay/CarPlaySceneDelegate+Rows.swift#L25-L52`](https://github.com/sweatyeggs69/Tromme/blob/main/Tromme/CarPlay/CarPlaySceneDelegate%2BRows.swift#L25-L52), Tromme renders side-by-side Play and Shuffle buttons at the top of an album or playlist using `CPListImageRowItemCondensedElement`:
```swift
let playElement = CPListImageRowItemCondensedElement(
    image: (UIImage(systemName: "play.fill") ?? UIImage()).withTintColor(.label, renderingMode: .alwaysOriginal),
    imageShape: .roundedRectangle,
    title: "Play",
    subtitle: nil,
    accessorySymbolName: nil
)
let shuffleElement = CPListImageRowItemCondensedElement(
    image: (UIImage(systemName: "shuffle") ?? UIImage()).withTintColor(.label, renderingMode: .alwaysOriginal),
    imageShape: .roundedRectangle,
    title: "Shuffle",
    subtitle: nil,
    accessorySymbolName: nil
)
let row = CPListImageRowItem(text: nil, condensedElements: [playElement, shuffleElement], allowsMultipleLines: false)
```

---

## 3. Commercial App CarPlay Analysis

### 3.1 Apple Music
* **Tabs (4):**
  1. **Listen Now (or Home):** Top shelf with "Top Picks", personalized stations, and dynamic carousels.
  2. **Browse:** Top charts, new releases, editorial mood playlists.
  3. **Radio:** Live Apple Music 1 broadcast and genre stations.
  4. **Library:** Playlists, Artists, Albums, Songs, Downloaded. In **iOS 26**, Apple added **Music Pins** to the very top of the Library tab for instant access to pinned albums/playlists while driving.
* **Now Playing Controls:**
  - Standard scrubber and transport.
  - Up Next queue button (opens full draggable/scrollable list).
  - Album/Artist jump button (`isAlbumArtistButtonEnabled`).
  - Context menu (`...`) for Love, Dislike, Create Station.
* **Offline Handling:** The "Downloaded" section in Library filters purely for local media; when cell service drops, non-downloaded items gray out with an informative warning.

### 3.2 Spotify
* **Tabs (2 to 3):**
  1. **Home:** Dynamic shelf with "Recently Played", "Heavy Rotation", "Daily Mix".
  2. **Your Library:** Structured categories (Playlists, Liked Songs, Albums, Artists, Podcasts).
* **Now Playing Controls:**
  - Shuffle and Repeat buttons.
  - Heart / Liked button.
  - Green equalizer bar indicator for active song in lists.
* **Offline Handling:** "Downloaded" filter button inside Your Library.

### 3.3 Plexamp
* **Tabs:** **Recent**, **Library**, **Downloads**.
* **Now Playing Controls:** Shuffle, Repeat, Star Rating / Favorite, Sonic Adventure / Mix Builders.
* **Offline Handling:** Dedicated "Downloads" tab. Known pain point: if network connection drops while browsing the server tab, Plexamp lists can freeze or drop items unless pre-cached.

### 3.4 play:Sub & Substreamer
* **play:Sub:** Allows switching between multiple Subsonic servers; features dedicated offline cache browsing; supports multi-format playback (FLAC/ALAC) with gapless transitions.
* **Substreamer:** Employs an offline snapshot architecture. However, Substreamer GitHub Issue [#295](https://github.com/ghenry22/substreamer/issues/295) documented that Substreamer failed to launch on CarPlay unless opened on the iPhone first because its state was tied to the view controller hierarchy.

---

## 4. Concrete Pitfalls & Anti-Patterns from Issue Trackers

### Pitfall 1: Template Stack Depth Overflow (`clientExceededHierarchyDepthLimit`)
* **Discovered in:** Vibrdrome & Amperfy issue discussions.
* **Symptom:** Uncaught Objective-C exception `NSInternalInconsistencyException: clientExceededHierarchyDepthLimit` when pushing more than 5 templates.
* **Root cause:** Apple strictly enforces a maximum navigation depth of 5 templates on `CPInterfaceController`. If the user drills: `Root TabBar (1) -> Library List (2) -> Artist (3) -> Album (4) -> Song Queue (5)`, and CarPlay's system top-right Now Playing button auto-pushes `CPNowPlayingTemplate`, depth hits 6 and crashes.
* **Fix (Vibrdrome pattern):** Cap own pushes at depth 4. If `interfaceController.templates.count >= 4`, pop the topmost template before pushing the next.

### Pitfall 2: Re-creating Sections Resets Rotary Knob / Touchpad Focus
* **Discovered in:** Amperfy Issue [#796](https://github.com/BLeeEZ/amperfy/issues/796) & Issue [#647](https://github.com/BLeeEZ/amperfy/issues/647).
* **Symptom:** In cars with rotary knobs or touchpads (BMW iDrive, Mercedes COMAND, Mazda Commander), the menu selection jumps back to the top or snaps up/down while the driver scrolls.
* **Root cause:** Calling `template.updateSections(...)` indiscriminately when background sync or downloads complete. Even if items didn't change, re-creating sections resets table view selection.
* **Fix:** Check if data actually changed before calling `updateSections`, or implement `updateSectionsIfChanged(_:)`.

### Pitfall 3: Flashing Button Rows on State Changes
* **Discovered in:** Tromme (`CarPlaySceneDelegate+NowPlaying.swift`) & Amperfy Issue [#830](https://github.com/BLeeEZ/amperfy/issues/830).
* **Symptom:** Tapping favorite or changing track causes the shuffle and repeat buttons to flash/flicker.
* **Root cause:** Calling `CPNowPlayingTemplate.shared.updateNowPlayingButtons(...)` re-transmits the entire remote toolbar across the car link.
* **Fix:** Instantiate buttons once during setup. Toggle `button.isSelected = true/false` directly.

### Pitfall 4: Direct `CPSearchTemplate` Placement in `CPTabBarTemplate`
* **Discovered in:** Cassette (`CarPlayLibrary.swift`) & Vibrdrome (`CarPlayManager.swift`).
* **Symptom:** App fails scene validation on connect, rendering a black screen.
* **Root cause:** `CPTabBarTemplate` only accepts `CPListTemplate` and `CPGridTemplate`. `CPSearchTemplate` is an uncontained modal template.
* **Fix:** Put a "Search" `CPListTemplate` in the tab bar containing a single row ("Search your library"), and push `CPSearchTemplate` from its handler.

### Pitfall 5: Exceeding `CPListTemplate.maximumItemCount` / Hardcoded Limits
* **Discovered in:** Amperfy Issue [#779](https://github.com/BLeeEZ/amperfy/issues/779) & Finamp Issue [#1592](https://github.com/finamp-app/finamp/issues/1592).
* **Symptom:** Playlists list cuts off at letter "H"; or app crashes with item count exceeded.
* **Root cause:** CarPlay headunits expose dynamic maximum item counts (`CPListTemplate.maximumItemCount`, historically 12 to 24 in older units, up to 100-250 in newer). Passing arrays larger than the limit throws an exception.
* **Fix:** Always slice arrays using `prefix(CPListTemplate.maximumItemCount)`. Divide item count evenly across sections when using alphabetic grouping.

### Pitfall 6: Headless Startup Failures & File Protection
* **Discovered in:** Substreamer Issue [#295](https://github.com/ghenry22/substreamer/issues/295) & Cassette (`CarPlaySceneDelegate.swift`).
* **Symptom:** App does not launch or shows blank screen on CarPlay if phone is locked in driver's pocket.
* **Root cause:** If the app process starts headless from CarPlay, SwiftUI views never instantiate. Furthermore, if SQLite databases or caches use default `NSFileProtectionComplete`, the filesystem is encrypted while the phone is locked.
* **Fix:**
  1. Boot database and services in `AppModel.shared` / `launched()` independent of `UIWindowScene`.
  2. Ensure SQLite database files, WAL, and caches are configured with `NSFileProtectionCompleteUntilFirstUserAuthentication`.

### Pitfall 7: Retain Cycles in Item Handlers
* **Discovered in:** Amperfy Issue [#832](https://github.com/BLeeEZ/amperfy/issues/832).
* **Symptom:** CarPlay scene memory leaks across connect/disconnect cycles.
* **Root cause:** `CPListItem` handlers capturing `self` or capturing their own `row` strongly for refresh actions.
* **Fix:** Always use `[weak self]` in item handlers. In scene disconnection (`didDisconnectInterfaceController`), explicitly tear down controllers and cancel active tasks.

### Pitfall 8: Multi-Disc Track Ordering Glitch
* **Discovered in:** Amperfy Issue [#231](https://github.com/BLeeEZ/amperfy/issues/231).
* **Symptom:** Album tracks sort as Disc 1 Track 1, Disc 2 Track 1, Disc 1 Track 2, Disc 2 Track 2.
* **Root cause:** Sorting solely by `trackNumber` without compounding `discNumber * 1000 + trackNumber`.
* **Fix:** Sort by `(discNumber, trackNumber)`.

---

## 5. Recommended Design for Knight Music CarPlay

Synthesizing the best architectural patterns from Amperfy, Cassette, Vibrdrome, and Tromme, tailored directly to Knight Music's offline-first GRDB mirror, Navidrome backend, and dual-deck AutoMix `PlayerEngine`.

### 5.1 Tab Layout (Strict 4-Tab Cap)

```
┌────────────────────────────────────────────────────────────────────────┐
│  [Home]             [Library]          [Downloaded]         [Search]   │
└────────────────────────────────────────────────────────────────────────┘
```

1. **Tab 1: Home (`house`)**
   - **Row 0: Jump Back In (`CPListImageRowItem`)** — Horizontal carousel of recently played albums (up to 8 covers, using `ArtworkLoader`).
   - **Section 1: Quick Mixes**
     - "Quick Play Random Songs" (`shuffle`) -> Instant playback of 50 random cached/starred tracks.
     - "Recently Added" (`clock`) -> Pushes list of newly added albums.
     - "Most Played" (`flame`) -> Top played tracks from Navidrome stats.
   - **Section 2: Starred Playlists** -> First 5 favorite playlists.

2. **Tab 2: Library (`music.note.house`)**
   - **Artists** (`person.2`) -> Alphabetic list grouped with section index titles (`A`, `B`, `C`...).
   - **Albums** (`square.stack`) -> Chronological or alphabetic album list.
   - **Playlists** (`music.note.list`) -> All Navidrome playlists with track counts.
   - **Genres** (`guitars`) -> Top genres with track counts.

3. **Tab 3: Downloaded (`arrow.down.circle.fill`)**
   - Direct offline view reading from `DownloadManager` and local GRDB database.
   - Zero network dependency — works completely offline when driving through cellular dead zones.
   - Filter sections: Downloaded Albums, Downloaded Playlists, Downloaded Songs.

4. **Tab 4: Search (`magnifyingglass`)**
   - Implemented as a `CPListTemplate` proxy row to prevent tab bar crash:
     - When vehicle parked: Row "Search your library" -> pushes `CPSearchTemplate`. Uses local GRDB FTS5 full-text search (instant results on keystroke, no network latency).
     - When driving (`limitedUserInterfaces.contains(.keyboard)`): Cell shows `"Search unavailable while driving — Use Siri or search when stopped"`.

---

### 5.2 Album & Track Detail Layout

- **Top Condensed Action Row:**
  - Using `CPListImageRowItemCondensedElement` (Tromme pattern):
    - `[ Play ]` (starts track 1 linear).
    - `[ Shuffle ]` (shuffles track list).
- **Track Rows (`CPListItem`):**
  - `text: song.title`
  - `detailText: "\(song.artist) • \(song.formattedDuration)"`
  - `image: local artwork thumbnail fitted to CPListItem.maximumImageSize`
  - `accessoryType: isDownloaded ? .cloud : .none`
  - `playingIndicatorLocation: .trailing` (animated equalizer for currently playing song)
  - Multi-disc sorting: Sorted strictly by `(song.discNumber, song.trackNumber)`.

---

### 5.3 Now Playing Template Configuration

```
┌────────────────────────────────────────────────────────────────────────┐
│                                                                        │
│               [Cover Art]           Song Title                         │
│                                     Artist Name — Album                │
│                                                                        │
│      [◄◄]             [ ► / ❚❚ ]             [►►]                      │
│                                                                        │
│   [Shuffle]     [Repeat]     [★ Favorite]     [AutoMix]      [Queue]   │
└────────────────────────────────────────────────────────────────────────┘
```

1. **Buttons:**
   - **Shuffle Button (`CPNowPlayingShuffleButton`):** Toggles `player.shuffleEnabled`.
   - **Repeat Button (`CPNowPlayingRepeatButton`):** Cycles `player.repeatMode` (off -> all -> one).
   - **Favorite Button (`CPNowPlayingImageButton`):** Shows `star.fill` or `star`. Toggles song star on Navidrome server + GRDB. Updates `button.isSelected` in place to prevent transport flashing.
   - **AutoMix Button (`CPNowPlayingImageButton`):** Shows `wand.and.stars`. Toggles Knight Music's dual-deck AutoMix mode on/off.
2. **Up Next Button (`isUpNextButtonEnabled = true`, title: `"Queue"`):**
   - Tapping pushes `CPListTemplate(title: "Queue")`.
   - Populated with `player.queue.dropFirst(player.currentIndex + 1).prefix(CPListTemplate.maximumItemCount)`.
   - Tapping an upcoming track jumps directly to it.
3. **Album / Artist Navigation (`isAlbumArtistButtonEnabled = true`):**
   - Tapping album title pushes album track list template.

---

### 5.4 Defensive Engineering Checklist for Knight Music

1. **Independent App Container:** Initialize `AppModel.shared`, GRDB database, and player engine in a static container so CarPlay connects headless without needing `WindowGroup` or SwiftUI view lifecycle.
2. **File Protection Level:** Explicitly set `NSFileProtectionCompleteUntilFirstUserAuthentication` on the GRDB database file and Nuke image cache so CarPlay can read library data while the phone is locked.
3. **Hierarchy Depth Guard:** Clamp own template pushes to 4 (`CPTabBarTemplate` + 3 subviews) to prevent `clientExceededHierarchyDepthLimit`.
4. **Navigation Debounce:** Maintain an `isNavigating` latch to ignore rapid button double-taps.
5. **Rotary Knob Focus Preservation:** Compare new list items with current list items before calling `updateSections(...)`. Never reload unchanged sections.
6. **Task Cancellation:** Store active async `Task` instances in a dictionary and cancel all of them when `didDisconnectInterfaceController` fires.
7. **Fast Local FTS5 Search:** Route CarPlay search directly to Knight Music's local GRDB SQLite full-text search mirror, delivering sub-10ms response times without network roundtrips.
