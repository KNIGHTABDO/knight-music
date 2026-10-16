# Miscellaneous Features Porting & Gap Analysis

This document evaluates native iOS app features (`KnightMusic/`) against the Linux desktop app (`desktop/src`), detailing exact iOS behaviour, desktop implementation status (**done**, **partial**, or **missing**), file references, and specific porting requirements.

---

## 1. Feature Comparison Matrix

| Feature | iOS Location | Desktop Location | Status | Summary of Gaps |
|---|---|---|---|---|
| **Update Checker & Banner** | `Core/Support/UpdateChecker.swift`, `UI/Shell/UpdateBanner.swift`, `UI/Settings/UpdatesSection.swift` | `renderer/src/ui/screens/settings/AboutPage.tsx` | **Missing** | Desktop only has static link to GitHub. No release check, no update notification banner. |
| **Media Integration (NowPlaying & Remote Commands)** | `Core/Playback/NowPlayingCenter.swift`, `RemoteCommands.swift` | `main/index.ts:18`, `core/playback/playerEngine.ts:612-648` | **Partial** | Basic MPRIS works via MediaSession (play/pause/skip/seek/metadata). Missing queue indices, genre/track numbers, favorite command, and animated artwork entries. |
| **Lyrics & Timing Sync** | `UI/Player/LyricsView.swift`, `LyricsTimeline.swift`, `LyricsOffsetStore.swift` | `core/lyrics/*`, `ui/player/LyricsPanel.tsx` | **Partial** | Desktop has synced auto-scroll and ±0.5s offset, but lacks **Tap-to-Sync**, ±0.1s adjustment, 1/3 viewport anchor, and progressive blur. |
| **Library Hub View** | `UI/Library/LibraryHubView.swift` | `ui/shell/Sidebar.tsx`, `app/router.ts` | **Partial** | Desktop uses persistent sidebar rather than hub landing page; missing "Recently Played", "Frequently Played", "Random" links and embedded "Recently Added" grid. |
| **Favorite Artists View** | `UI/Library/FavoriteArtistsView.swift` | `ui/screens/Artists.tsx:79-88`, `ui/shell/Shell.tsx:58-59` | **Partial** | Reuses `<Artists starred />`. Virtualized list and A-Z scrubber exist, but missing in-page search, sort by album count, and context menu. |
| **Transfers Indicator & Sheet** | `UI/Shell/TransfersIndicator.swift` | `ui/screens/Downloads.tsx`, `ui/shell/Sidebar.tsx:54` | **Missing** | No global floating transfer indicator pill or transfer sheet modal. Downloads only visible by navigating to the Downloads page; cache prefetching not visible. |
| **Intents & Widgets** | `KnightMusicWidgets/*` | N/A (Linux D-Bus / MPRIS) | **Not Applicable** | Apple WidgetKit / Siri Intents are platform-specific; replaced on Linux by MPRIS over D-Bus. |
| **Playback Settings & Volume Row** | `UI/Player/PlaybackSettingsSheet.swift`, `PlayerVolumeRow.swift` | `ui/player/PlaybackSettingsModal.tsx`, `PlayerVolume.tsx` | **Done** | Custom WebAudio volume slider and playback settings popover map cleanly to desktop. |
| **Home Screen Shelves** | `UI/Home/HomeView.swift` | `ui/screens/Home.tsx`, `ui/design/Carousel.tsx` | **Partial** | 5 album carousels implemented. Missing "Up Next" queue shelf, "Playlists" shelf, and toolbar quick actions ("Shuffle All", "Play Random", "Ask Knight"). |

---

## 2. In-Depth Feature Analysis

### 2.1 UpdateChecker, UpdateBanner, and UpdatesSection

#### iOS Behaviour
- **Update Checking (`UpdateChecker.swift`)**:
  - Endpoint: `GET https://api.github.com/repos/KNIGHTABDO/knight-music/releases/latest`
  - Throttled: Checked at most every 6 hours (`throttle = 6 * 3600`).
  - Compares semantic version (`x.y.z`) against `CFBundleShortVersionString`.
  - Parses assets for `.ipa` URL and browser page URL.
  - Sideloading Hand-off: Directly opens `sidestore://install?url=<ipaURL>` or `sidestore://source?url=<sourceURL>`.
- **Floating Banner (`UpdateBanner.swift`)**:
  - Glass capsule hovering above the tab bar.
  - Label: `"Knight Music \(release.version) available"`, `"Update"` button, and dismiss `x` button.
  - Stored dismissal: `UserDefaults.standard.set(version, forKey: "dismissedUpdateVersion")`.
- **Settings Section (`UpdatesSection.swift`)**:
  - In Settings $\to$ About: `"Install \(release.version) with SideStore"`, release notes snippet, `"Check for Updates"` button with spinner / status text, and `"Add Knight Music Source to SideStore"`.

#### Desktop Status: MISSING
- **Current Desktop Code**: `desktop/src/renderer/src/ui/screens/settings/AboutPage.tsx` only contains a static anchor link:
  ```tsx
  <a href="https://github.com/KNIGHTABDO/knight-music" target="_blank" rel="noreferrer">
    <span style={{ color: 'var(--accent)' }}>GitHub Repository</span>
  </a>
  ```
- **Porting Plan for Desktop (Electron/Linux)**:
  1. Add an `UpdateChecker` module in Electron main or renderer:
     - Query GitHub API `releases/latest` on startup (throttled every 6–12h).
     - Compare version against `package.json` version.
     - Find release assets (e.g. `.AppImage`, `.deb`, or release page).
  2. Implement `UpdateBanner` floating at the bottom or top of `Shell.tsx` when an update is available.
  3. Add update checking status and release notes to `AboutPage.tsx`.

---

### 2.2 Media Integration: NowPlayingCenter / RemoteCommands vs MPRIS

#### iOS Behaviour
- **`NowPlayingCenter.swift`**:
  - Integrates with `MPNowPlayingInfoCenter.default()`.
  - Sets metadata: `title`, `artist`, `album`, `mediaType = .audio`, `playbackDuration`, `elapsedPlaybackTime`, `playbackRate`, `playbackQueueIndex`, `playbackQueueCount`, `albumTrackNumber`, `genre`, `isLiveStream`.
  - Fetches 600px square cover art and attaches `MPMediaItemArtwork`.
  - Listens for `.animatedArtworkDidBecomeReady` to push animated artwork representations to lock screen.
  - Updates elapsed time only on seek or rate change (OS extrapolates).
- **`RemoteCommands.swift`**:
  - Integrates with `MPRemoteCommandCenter.shared()`.
  - Supported controls: `play`, `pause`, `togglePlayPause`, `nextTrack`, `previousTrack`, `changePlaybackPosition`, `like` ("Favorite"), `changeRepeatMode`, `changeShuffleMode`.
  - Disables seek/skip/rating for live streams (radio).

#### Desktop Status: PARTIAL
- **Current Desktop Code**:
  - `desktop/src/main/index.ts:18`: Enables Chromium features:
    ```ts
    app.commandLine.appendSwitch('enable-features', 'HardwareMediaKeyHandling,MediaSessionService')
    ```
    Chromium automatically exposes MediaSession to Linux MPRIS over D-Bus (`org.mpris.MediaPlayer2.chromium.*` or app name).
  - `desktop/src/renderer/src/core/playback/playerEngine.ts:612-648`:
    - `updateMediaSession(song)`: sets `navigator.mediaSession.metadata` (title, artist, album, artwork URL).
    - `updatePositionState()`: sets `duration`, `position`, `playbackRate`.
    - Handlers registered: `play`, `pause`, `nexttrack`, `previoustrack`, `seekto`, `seekbackward`, `seekforward`.
- **Gaps on Desktop**:
  1. **Metadata**: Does not set track number or album artist.
  2. **Track Rating / Star**: Desktop does not register a rating or favorite action handler on MPRIS (Chromium MediaSession supports `navigator.mediaSession.setActionHandler('like', ...)`).
  3. **Queue Indicators**: Does not communicate queue index or count.

---

### 2.3 Lyrics Features

#### iOS Behaviour (`LyricsView.swift`, `LyricsTimeline.swift`, `LyricsOffsetStore.swift`)
- **Sources**: Local SQLite `lyrics` table first (cached indefinitely if found, 7-day TTL if empty); queries server `getLyricsBySongId` if not cached.
- **Display**:
  - Synced font: 28 pt semibold (iPad 34 pt).
  - Active line: 100% white. Inactive lines: 45% white with progressive blur for distant lines:
    ```swift
    let distance = abs(index - (activeIndex ?? 0))
    let blurRadius: CGFloat = distance > 2 ? min(CGFloat(distance - 2) * 1.0, 2.0) : 0
    ```
  - Auto-scroll anchors the active line at **1/3 screen height** (`UnitPoint(x: 0.5, y: 0.33)`).
- **Tap-to-Seek**: Outside sync mode, tapping a line seeks to `max(0, (start - effectiveOffset) / 1000.0)`.
- **Sync Adjuster Panel**:
  - Top capsule button displays current offset badge (`+1.2s`, `−0.5s`, or `"Sync"`).
  - Tapping toggles a floating bottom adjustment panel with:
    - Hint: `"Lyrics early? tap + • Tap line to sync"`
    - Buttons: `−0.5s`, `−0.1s`, `+0.1s`, `+0.5s`, and Reset.
- **Tap-to-Sync**:
  - When sync mode is active, tapping any line calculates:
    ```swift
    let newOffset = line.start - currentPlaybackMs - serverOffset
    offsetStore.setOffset(newOffset, for: song.id)
    ```
  - That line immediately becomes active, a success haptic fires, an inline `"Synced"` badge and toast appear, and sync mode closes.
- **User Scroll Pause**: Scrolling pauses auto-follow for **3 seconds**.

#### Desktop Status: PARTIAL
- **Current Desktop Code**:
  - `desktop/src/renderer/src/core/lyrics/lyrics.ts`: Database cache + OpenSubsonic `getLyricsBySongId` + fallback to legacy Subsonic `getLyrics(artist, title)` for plain lyrics.
  - `desktop/src/renderer/src/core/lyrics/lyricsOffsetStore.ts`: Zustand store for user offsets in milliseconds.
  - `desktop/src/renderer/src/ui/player/LyricsPanel.tsx`:
    - Auto-scrolls active line using `el.scrollIntoView({ behavior: 'smooth', block: 'center' })`.
    - 3-second user scroll pause timeout.
    - Tap-to-seek on lyric line.
    - Basic offset toolbar with `−0.5s`, `+0.5s`, and `Reset`.
- **Gaps on Desktop**:
  1. **No Tap-to-Sync**: Desktop lacks the core ability to tap a line to instantly align the timing offset.
  2. **No Fine Adjustments**: Only has `±0.5s` buttons; lacks `±0.1s` buttons.
  3. **Viewport Alignment**: Centers line in middle of panel (`block: 'center'`) instead of Apple Music-style 1/3 top anchor.
  4. **Visual Styling**: Lacks progressive distance-based blur.
  5. **Layout**: Lyrics are confined to a side panel in the full player rather than having a dedicated lyrics-focused full screen overlay.

---

### 2.4 LibraryHubView vs Desktop Sidebar

#### iOS Behaviour (`LibraryHubView.swift`)
- Hub screen for the "Library" tab on iPhone.
- Navigation items list:
  - Playlists, Artists, Albums, Songs, Genres
  - Favorite Artists, Favorite Albums, Favorite Songs
  - Downloaded
  - Radio Stations
  - Recently Played (`.albumList(.recentlyPlayed)`)
  - Frequently Played (`.albumList(.frequentlyPlayed)`)
  - Random (`.albumList(.random)`)
- Bottom Section: Embedded "Recently Added" album grid (`library.homeList(.newest)`).

#### Desktop Status: PARTIAL (Different Navigation Pattern)
- **Current Desktop Code**: `desktop/src/renderer/src/ui/shell/Sidebar.tsx` and `app/router.ts`.
- Desktop implements the library via a persistent collapsible sidebar group:
  - Artists, Albums, Songs, Favorite Artists, Favorite Albums, Favorite Songs, Downloaded Songs, Radio Stations, Genres, Playlists.
- **Gaps on Desktop**:
  1. The sidebar omits quick links to "Recently Played", "Frequently Played", and "Random" album lists (though the database queries exist).
  2. Desktop has no landing page showing the library categories alongside the "Recently Added" grid.

---

### 2.5 FavoriteArtistsView

#### iOS Behaviour (`FavoriteArtistsView.swift`)
- Lists favorite artists from `library.favoriteArtists()`.
- Searchable filter bar at top.
- Sort menu: `"Name"` vs `"Album Count"`.
- A-Z alphabet scrubber on right edge.
- Empty state: `"No Favorite Artists"`.
- Context menu (`ArtistContextMenu`) on each artist row.

#### Desktop Status: PARTIAL
- **Current Desktop Code**:
  - `desktop/src/renderer/src/ui/shell/Shell.tsx:58-59`:
    ```tsx
    case 'favoriteArtists':
      return <Artists title="Favorite Artists" starred />
    ```
  - `desktop/src/renderer/src/ui/screens/Artists.tsx:79-88`: Calls `repo.starredArtists()`. Virtualized list with `@tanstack/react-virtual` and A-Z index jumper.
- **Gaps on Desktop**:
  1. No search bar to filter favorite artists.
  2. No sorting toggle (by album count vs alphabetical).
  3. No context menu on artist rows.

---

### 2.6 TransfersIndicator & TransfersSheet

#### iOS Behaviour (`TransfersIndicator.swift`)
- **Global Indicator Pill**:
  - Appears floating above the tab bar on ANY screen whenever downloads or audio cache transfers are running (`TransferSummary.count > 0`).
  - Circular progress ring + download arrow icon + title (`"Downloading \"Song Title\""` or `"Downloading N songs"`) + percentage.
- **Transfers Modal Sheet (`TransfersSheet.swift`)**:
  - Tapping the pill opens a detailed modal.
  - Section 1: **Downloads** (user-initiated offline songs, swipe to cancel, file size / progress bar).
  - Section 2: **Saving for Playback** (background caching for upcoming songs and AutoMix pre-roll, labeled with `"AutoMix"` badge if urgent).

#### Desktop Status: MISSING
- **Current Desktop Code**:
  - Active downloads are only rendered in `desktop/src/renderer/src/ui/screens/Downloads.tsx`.
  - Sidebar (`Sidebar.tsx:54`) only renders library metadata sync (`useSyncStatus()`), NOT song downloads.
- **Gaps on Desktop**:
  1. No global floating pill or indicator in the shell indicating active file downloads.
  2. Background stream-cache prefetching transfers are completely invisible.
  3. No quick-access Transfers sheet/modal.

---

### 2.7 Intents & Widgets

#### iOS Behaviour (`KnightMusicWidgets/*`)
- iOS Widgets: `NowPlayingWidget`, `RecentlyPlayedWidget`, `LockScreenWidgets`, `ControlCenterWidgets`.
- App Intents: Interactive widgets and Siri shortcuts (`Play`, `Pause`, `Next`, `Previous`, `PlayFavoriteSongs`).
- Data sharing: App Group container `group.com.knight.music` via `WidgetSnapshot.swift`.

#### Desktop Status: NOT APPLICABLE (Replaced by MPRIS / D-Bus)
- Apple WidgetKit and App Intents are iOS/macOS proprietary frameworks.
- On Linux, system integration is handled via **MPRIS** over D-Bus, which connects directly to desktop environment media widgets (GNOME lock screen, KDE Plasma media widget, XFCE panel applet, Playerctl).

---

### 2.8 PlaybackSettingsSheet & PlayerVolumeRow

#### iOS Behaviour
- **`PlaybackSettingsSheet.swift`**:
  - Quick modal presented from player bottom bar:
    - AutoMix toggle
    - Gapless toggle
    - ReplayGain mode picker (Off / Track / Album)
    - Streaming Quality (Wi-Fi vs Cellular bitrates: Original, 320, 256, 192, 128 kbps)
    - Stream Cache Limit picker (512MB, 1GB, 2GB, 4GB)
    - Save Next Songs Ahead picker (Off, On Wi-Fi, Always)
- **`PlayerVolumeRow.swift`**:
  - Wraps `MPVolumeView` (`UISlider`) to control iOS hardware output level without showing the system volume overlay HUD.

#### Desktop Status: DONE
- **`PlaybackSettingsModal.tsx`**: Provides popover card with Gapless toggle, AutoMix toggle, ReplayGain selector, and Bitrate quality selector. (Cache and download storage limits are configured in main Settings).
- **`PlayerVolume.tsx`**: Implements custom HTML pointer-capture slider with mute toggle and max buttons, bound to WebAudio gain (`player.setVolume`).

---

### 2.9 Home Screen Sections

#### iOS Behaviour (`HomeView.swift`)
1. Sync progress banner during initial library scan.
2. **"Up Next" Shelf**: Horizontal shelf showing upcoming songs in queue; tap skips to that song; tap header opens queue sheet.
3. **Album Shelves**:
   - "Recently Played" (`.recent`)
   - "Recently Added" (`.newest`)
   - "Most Played" (`.frequent`)
   - "Favorite Albums" (`.starred`)
   - "Random" (`.random`)
4. **"Playlists" Shelf**: Horizontal shelf displaying user playlists.
5. **Toolbar Menu**:
   - `"Ask Knight"` (if Hermes configured)
   - `"Shuffle All"`
   - `"Play Random Songs"`

#### Desktop Status: PARTIAL
- **Current Desktop Code**: `desktop/src/renderer/src/ui/screens/Home.tsx` and `ui/design/Carousel.tsx`.
  - Implements the 5 album carousels ("Recently Played", "Recently Added", "Most Played", "Favorites", "Random").
- **Gaps on Desktop**:
  1. **"Up Next" queue shelf is missing** from Home.
  2. **"Playlists" carousel is missing** from Home.
  3. **Toolbar quick actions are missing** ("Shuffle All", "Play Random Songs", "Ask Knight").
