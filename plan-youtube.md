# YouTube Music Frontend Fixes & BitChord-Style Discover Implementation Plan

# Part 1 — Architectural Placement & Zero-Impact Navidrome Guarantee

### 1. Why & Where "Discover" Lives (Without Touching a Single Navidrome Pixel)
To keep your personal Navidrome setup 100% pure while making YouTube Music a first-class discovery experience across iPhone and iPad, **YouTube Music Discover** is placed in **three natural, non-destructive places**:

1. **A New `"Discover"` Category in Library & iPad Sidebar (`Route.youTubeDiscover`)**
   - **Why not a 6th root tab on iPhone?** `MainTabsView.compactTabs` currently has 5 tabs (`Home`, `Library`, `Knight`, `Settings`, and the detached `Search` role tab). Adding a 6th root tab on iPhone (`compact` size class) forces UIKit/SwiftUI `TabView` to collapse tabs into a `"More…"` overflow tab, which would ruin your 1-tap `Knight` and `Settings` tabs.
   - **iPad (`MainTabsView.regularTabs`)**: Added to `MainTabsView.libraryItems` (or right under `Home`/`Search` in the sidebar) with `title: "Discover"`, `systemImage: "globe"`, `route: .youTubeDiscover`, `customizationId: "library.youTubeDiscover"`, and its own dedicated `NavigationPath` (`nav.youTubeDiscover`) in `TabNavigationModel`.
   - **iPhone (`LibraryHubView.hubItems`)**: Added as a top-tier entry in `LibraryHubView` (`HubItem(title: "Discover", icon: "globe", route: .youTubeDiscover)`) using the exact `20pt` `Theme.accent` icon and `.kmRowTitle` typography as `Radio Stations` and `Knight Replay`.
   - **Optional `HomeSection.youTubeDiscover` (Default Off/Bottom in Home Layout)**: We do **not** alter your default Navidrome `HomeView` shelves, SQLite tables, or sync loop.

2. **`SearchView` Empty-Query State When Switched to `"YouTube Music"`**
   - **Current flaw**: In [`SearchView.swift:61-63`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/UI/Search/SearchView.swift#L61-L63), when `trimmed.isEmpty` and the user switches the segmented picker (`SearchFilterBar`) from `Library` to `YouTube Music`, the screen still shows `GenreBrowseGrid()` (your local Navidrome SQLite genres!).
   - **Fix**: When `source == .youTube && trimmed.isEmpty`, `emptyQueryView` keeps `Recently Searched` at the top and replaces the local `GenreBrowseGrid()` with **`YouTubeExploreEmbedView`** — showing quick-jump pills (*Discover Feed*, *New Releases*, *Charts*, *Moods & Genres*) plus YouTube Music’s **Moods & Genres duotone/stripe cards** and **Trending / New Releases** shelves right inside Search before you even type a character.

3. **Deep-Link & Header Continuity Across All YouTube Screens**
   - Every shelf header (`More ›`), mood/genre card, chart playlist, new-release album, and artist discography routes cleanly within the active tab’s `NavigationStack` via `.withAppRoutes()`.

---

# Part 2 — Detailed Specification of the 6 Frontend Fixes

### Fix 1: Scoped Empty States in `YouTubeSearchResultsView`
- **File**: [`KnightMusic/UI/Search/YouTubeSearchResultsView.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/UI/Search/YouTubeSearchResultsView.swift) (lines 40–89)
- **Problem**: If `results.isEmpty` is `false` overall (e.g., songs exist), but the user taps the `Albums`, `Artists`, `Songs`, or `Playlists` scope chip and that specific array is empty, `sections(_:)` renders an empty `VStack` or `AdaptiveAlbumGrid` (blank screen).
- **Exact Change**:
  - Add helper `private func isScopeEmpty(_ results: YTSearchResults) -> Bool`:
    - `.top`: `results.isEmpty`
    - `.songs`: `results.songs.isEmpty && results.videos.isEmpty`
    - `.artists`: `results.artists.isEmpty`
    - `.albums`: `results.albums.isEmpty`
    - `.playlists`: `results.playlists.isEmpty`
  - When `isScopeEmpty(results)` is `true`, render:
    ```swift
    EmptyStateView(
        title: "No \(scope == .top ? "Results" : scope.rawValue)",
        systemImage: "magnifyingglass",
        message: "YouTube Music has no \(scope == .top ? "results" : scope.rawValue.lowercased()) for \u{201C}\(query)\u{201D}"
    )
    .padding(.top, 60)
    ```

### Fix 2: Interactive Section Headers (`Chevron ›`) in `YouTubeSearchResultsView` Top Results
- **File**: [`KnightMusic/UI/Search/YouTubeSearchResultsView.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/UI/Search/YouTubeSearchResultsView.swift) (lines 42–59) & [`KnightMusic/UI/YouTube/YouTubeComponents.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/UI/YouTube/YouTubeComponents.swift) (lines 206–215)
- **Problem**: In `.top` scope, the `"Songs"` section header has `action: { scope = .songs }`, showing a chevron (`›`) that switches the filter chip. However, `"Artists"`, `"Albums"`, and `"Playlists"` use `YTShelfView(shelf:)` with `more: nil`, so they have no chevron and cannot be tapped to switch scopes.
- **Exact Change**:
  - Add `var onHeaderTap: (() -> Void)? = nil` to `YTShelfView` in `YouTubeComponents.swift` and pass `onHeaderTap: onHeaderTap` to `ShelfSection`.
  - In `YouTubeSearchResultsView.swift` under `case .top:`:
    - `"Artists"` shelf passes `onHeaderTap: { withAnimation(.snappy(duration: 0.25)) { scope = .artists } }`
    - `"Albums"` shelf passes `onHeaderTap: { withAnimation(.snappy(duration: 0.25)) { scope = .albums } }`
    - `"Playlists"` shelf passes `onHeaderTap: { withAnimation(.snappy(duration: 0.25)) { scope = .playlists } }`
    - `"Videos"` shelf passes `onHeaderTap: { withAnimation(.snappy(duration: 0.25)) { scope = .songs } }`

### Fix 3: Instant Playback When Tapping Song Tiles & Starting Stations
- **Files**:
  - [`KnightMusic/Core/Playback/PlayerEngine+Station.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+Station.swift) (lines 9–16)
  - [`KnightMusic/UI/YouTube/YouTubeComponents.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/UI/YouTube/YouTubeComponents.swift) (lines 49–55)
- **Problem**: `startStation(from song: Song)` currently awaits `stationSongs(after: song)` (an InnerTube `next` network request taking 1–2s) *before* calling `play([song] + picks, startAt: 0, shuffle: false)`. Tapping a song tile in `YTItemTile` or `"Start Station"` feels frozen until the network call finishes.
- **Exact Change in `PlayerEngine+Station.swift`**:
  - Start playing the seed song **immediately** so audio and the mini-player respond on the exact frame of the tap, then append the fetched station picks to the queue when the network returns:
    ```swift
    func startStation(from song: Song) async {
        stationRefillTask?.cancel()
        stationRefillTask = nil
        play([song], startAt: 0, shuffle: false)
        stationSeed = song
        let picks = await stationSongs(after: song, excluding: [song.id])
        guard !Task.isCancelled, stationSeed?.id == song.id else { return }
        if picks.isEmpty {
            report("No similar songs found for \(song.title).")
        } else {
            enqueue(picks, next: false)
        }
    }
    ```

### Fix 4: Unblock YouTube Radio When Navidrome Server Is Unreachable
- **File**: [`KnightMusic/Core/Playback/PlayerEngine+Station.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/Playback/PlayerEngine+Station.swift) (line 37)
- **Problem**: Line 37 checks `guard !services.isOffline else { return [] }` inside `if let videoId = song.youTubeVideoId`. Because `services.isOffline` is `true` whenever your personal Navidrome server is unreachable, YouTube radio fails even when internet is working (missed in commit `0256e55`).
- **Exact Change**:
  - Change line 37 from `guard !services.isOffline else { return [] }` to `guard !services.isInternetOffline else { return [] }`.

### Fix 5: Skip Redundant Local SQLite FTS Queries When Searching YouTube Music
- **File**: [`KnightMusic/UI/Search/SearchView.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/UI/Search/SearchView.swift) (lines 83–133)
- **Problem**: `.task(id: query)` in `SearchView` runs `LibraryQueries.search(db, text: trimmed)` on every keystroke even when `source == .youTube`, and switching `source` back to `.library` while a query is typed wouldn’t have fresh results if skipped blindly.
- **Exact Change**:
  - Change `.task(id: query)` to `.task(id: "\(source.rawValue):\(query)")`.
  - After updating `debouncedQuery = trimmed`, if `source == .youTube`, set `isSearching = false` and `return` immediately without hitting GRDB/SQLite. If the user flips `source` back to `.library`, the composite task ID automatically triggers the local SQLite search for `trimmed`.
  - Also pass `onSelectResult: { addRecentSearch(debouncedQuery) }` into `YouTubeSearchResultsView` so tapping a YouTube search result records the query in `recentSearches` just like local search does.

### Fix 6: Stable Composite Row Identity in `YTSongList` & `YTShelf`
- **Files**:
  - [`KnightMusic/UI/YouTube/YouTubeComponents.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/UI/YouTube/YouTubeComponents.swift) (line 107)
  - [`KnightMusic/Core/YouTube/YouTubeModels.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/YouTube/YouTubeModels.swift) (lines 60–65)
- **Problem**: Community playlists and YouTube shelves occasionally contain duplicate `videoId`s or two shelves with the same title. `ForEach(Array(songs.enumerated()), id: \.element.id)` logs SwiftUI duplicate-ID warnings and glitches scroll animations.
- **Exact Change**:
  - In `YTSongList`: Use `ForEach(Array(songs.enumerated()), id: \.offset) { index, song in ... }`.
  - In `YTShelf`: Include item count and `more?.browseId` in `id` (`"\(title)|\(more?.browseId ?? "")|\(items.first?.id ?? "")|\(items.count)"`).

---

# Part 3 — Detailed BitChord-Style YouTube Music Discover & Browse Plan

## 1. InnerTube Endpoints & Data Flow (How BitChord Does It)
From BitChord’s `Innertube.kt`, `InnertubeParser.kt`, and `YtMusicRepository.kt`, YouTube Music’s discovery catalog is powered by 5 `WEB_REMIX` `browse` endpoints (using the exact same `YouTubeMusic.shared` client and `visitorData` session already in `KnightMusic/Core/YouTube/YouTubeMusic.swift`):

| Surface | InnerTube `browseId` | `params` / Continuation | What It Returns |
| :--- | :--- | :--- | :--- |
| **Home Feed** | `"FEmusic_home"` | Optional mood filter `params` from `chipCloudChipRenderer` + `nextContinuationData` / `continuationCommand` token | Filter chips (*Energize*, *Chill*, *Workout*, *Focus*, *Commute*…) + personalized/featured shelves (*Quick picks*, *Listen again*, *Mixed for you*, *Forgotten favorites*, album/playlist carousels) + infinite scroll continuation pages |
| **Explore Hub** | `"FEmusic_explore"` | `nil` | Top navigation buttons (*New releases*, *Charts*, *Moods & genres*), *New albums & singles* carousel, *Trending* song columns shelf, *Moods & genres* preview strip, *New music videos* |
| **Moods & Genres** | `"FEmusic_moods_and_genres"` | `nil` | Grouped `gridRenderer` sections (*Moods & moments*, *Genres*) containing `musicNavigationButtonRenderer` items with `buttonText`, `solid.leftStripeColor` (32-bit ARGB integer), and `clickCommand.browseEndpoint` (`browseId` + `params`) |
| **Mood / Genre Category Page** | `"FEmusic_moods_and_genres_category"` (or endpoint `browseId`) | Category `params` from the button | Multiple `musicCarouselShelfRenderer` and `musicShelfRenderer` playlist/album/song shelves curated for that mood or genre (e.g., *Chill Hits*, *Lo-Fi Beats*, *Acoustic Chill*) |
| **New Releases** | `"FEmusic_new_releases"` / `"FEmusic_new_releases_albums"` | `nil` | *Albums & singles* grid/shelves and *Music videos* shelf |
| **Charts** | `"FEmusic_charts"` | Optional country `params` (default global/region) | *Top songs*, *Top music videos*, *Trending*, *Top artists* shelves |

---

## 2. File-by-File Map of Additions & Modifications

### A. Data Models — `KnightMusic/Core/YouTube/YouTubeModels.swift`
**Modify** [`KnightMusic/Core/YouTube/YouTubeModels.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/YouTube/YouTubeModels.swift) to add:

1. **`YTFeedChip`** (for `FEmusic_home` mood filter chips like *Chill*, *Workout*, *Energize*, *Focus*):
   ```swift
   struct YTFeedChip: Hashable, Sendable, Identifiable {
       var title: String
       var target: YTBrowseTarget
       var id: String { title + "|" + (target.params ?? "") }
   }
   ```
2. **`YTMoodGenreItem` & `YTMoodGenreSection`** (modeled directly on BitChord’s `MoodGenre` and `MoodGenreSection` in `InnertubeParser.kt:200-230`):
   ```swift
   struct YTMoodGenreItem: Hashable, Sendable, Identifiable {
       var title: String
       var target: YTBrowseTarget
       /// 32-bit ARGB integer from `solid.leftStripeColor` (e.g. 0xFF99CCFF).
       var stripeColor: UInt32?
       var id: String { "\(target.browseId)|\(target.params ?? "")|\(title)" }
   }

   struct YTMoodGenreSection: Hashable, Sendable, Identifiable {
       var title: String
       var items: [YTMoodGenreItem]
       var id: String { title }
   }
   ```
3. **Enhanced `YTShelf`**:
   ```swift
   struct YTShelf: Hashable, Sendable, Identifiable {
       enum Style: String, Hashable, Sendable {
           case carousel      // Horizontal square/circle tiles (Albums, Playlists, Artists, Videos)
           case songColumns   // Apple Music / BitChord 3-row horizontal paged song columns ("Quick picks", "Trending")
           case moodStrip     // Horizontal strip of Mood/Genre cards (on FEmusic_explore)
       }
       var title: String
       var strapline: String?
       var items: [YTItem]
       var moodItems: [YTMoodGenreItem] = []
       var more: YTBrowseTarget?
       var style: Style = .carousel
       var id: String { "\(title)|\(more?.browseId ?? "")|\(items.first?.id ?? moodItems.first?.id ?? "")|\(items.count)" }
   }
   ```
4. **`YTDiscoverFeed`** (holds shelves, filter chips, and pagination continuation token):
   ```swift
   struct YTDiscoverFeed: Sendable {
       var title: String?
       var chips: [YTFeedChip] = []
       var shelves: [YTShelf] = []
       var continuation: String?
   }
   ```
5. **Smart `YTBrowseTarget.destinationRoute(title:)`**:
   - Currently, `YTBrowseTarget` only has `gridRoute(title:)` and `songsRoute(title:)`.
   - On `FEmusic_explore` and `FEmusic_home`, a shelf’s `"More"` button can point to:
     - A playlist (`browseId.hasPrefix("VL")` or `browseId.hasPrefix("RDCLAK")` or `browseId.hasPrefix("OLAK")` or `browseId.hasPrefix("PL")`) → routes to `Route.playlist(Song.youTubePrefix + browseId)`
     - Moods & Genres (`browseId == "FEmusic_moods_and_genres"`) → routes to `Route.youTubeMoodsAndGenres`
     - A multi-shelf category page (`browseId == "FEmusic_moods_and_genres_category"` or `browseId == "FEmusic_new_releases"` or `browseId == "FEmusic_charts"` or `browseId == "FEmusic_explore"`) → routes to `Route.youTubeCategory(browseId: browseId, params: params, title: title)`
     - Otherwise → routes to `Route.youTubeGrid(browseId: browseId, params: params, title: title)`.

---

### B. Parser Enhancements — `KnightMusic/Core/YouTube/YouTubeParser.swift`
**Modify** [`KnightMusic/Core/YouTube/YouTubeParser.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/YouTube/YouTubeParser.swift) to add BitChord’s proven parsing rules:

1. **Universal Carousel Header & `"More"` Target Extraction (`carouselMoreTarget(_ header: JSON)`)**:
   - Port BitChord’s 5-path fallback (`InnertubeParser.kt:328-341`) so `"More"` chevrons work on every shelf across Home, Explore, New Releases, Category pages, and Artist pages:
     1. `header["title"]["runs"][0]["navigationEndpoint"]["browseEndpoint"]`
     2. `header["moreContentButton"]["buttonRenderer"]["navigationEndpoint"]["browseEndpoint"]`
     3. `header["moreContentButton"]["musicMoreContentButtonRenderer"]["navigationEndpoint"]["browseEndpoint"]`
     4. `header["endIcons"][0]["musicNavigationButtonRenderer"]["clickCommand"]["browseEndpoint"]` (or `["navigationEndpoint"]["browseEndpoint"]`)
     5. `header["navigationEndpoint"]["browseEndpoint"]`
2. **Carousel & Shelf Parsing (`parseShelf(_ node: JSON) -> YTShelf?`)**:
   - Handles both `musicCarouselShelfRenderer` and `musicShelfRenderer`:
   - Extracts `title` and `strapline` (`header["strapline"]`).
   - If the carousel contains `musicNavigationButtonRenderer` children (like the *"Moods & genres"* shelf on `FEmusic_explore`), parses them as `moodItems: [YTMoodGenreItem]` with `style: .moodStrip`.
   - If the carousel or `musicShelfRenderer` contains `musicResponsiveListItemRenderer` rows that resolve to audio `.song` items (like *"Quick picks"* on `FEmusic_home` or *"Trending"* on `FEmusic_explore`), sets `style: .songColumns` (unless they are music videos, which stay `.carousel`).
   - If a `musicResponsiveListItemRenderer` in a chart carousel is a `"Top artists"` row without a `videoId`, falls back to `.artist(YTArtistItem)` (just like BitChord’s `parseArtistRow` in `InnertubeParser.kt:272`).
   - Skips non-music podcast episode renderers (`musicMultiRowListItemRenderer` / `"Popular episodes"`).
3. **`discoverFeed(_ root: JSON) -> YTDiscoverFeed`**:
   - Extracts `chipCloudChipRenderer` chips from `sectionListRenderer.header.chipCloudRenderer.chips` (each chip’s label and `browseEndpoint` `browseId` + `params`).
   - Extracts all ordered shelves (`musicCarouselShelfRenderer`, `musicShelfRenderer`, and `gridRenderer` containing `musicTwoRowItemRenderer` tiles such as on `FEmusic_new_releases` or `FEmusic_moods_and_genres_category`).
   - Extracts the section list’s continuation token (`continuation(in: sectionListRenderer["continuations"])`).
4. **`discoverContinuation(_ root: JSON) -> (shelves: [YTShelf], continuation: String?)`**:
   - Port of BitChord’s `parseHomeContinuation` (`InnertubeParser.kt:242-256`): walks `continuationContents` / `onResponseReceivedActions` in document order collecting `musicCarouselShelfRenderer` and `musicShelfRenderer` plus the next continuation token.
5. **`moodAndGenres(_ root: JSON) -> [YTMoodGenreSection]`**:
   - Port of BitChord’s `parseMoodAndGenres` (`InnertubeParser.kt:200-232`):
   - Walks `gridRenderer` sections, reading `gridHeaderRenderer.title` and `musicNavigationButtonRenderer` items (`buttonText`, `solid.leftStripeColor`, `clickCommand.browseEndpoint` / `navigationEndpoint.browseEndpoint`).
   - Deduplicates any leading `"For you"` shortcut section whose `(browseId, params)` pairs repeat in the main *Moods & moments* or *Genres* grids.

---

### C. Catalog API & Caching — `KnightMusic/Core/YouTube/YouTubeMusic.swift`
**Modify** [`KnightMusic/Core/YouTube/YouTubeMusic.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/Core/YouTube/YouTubeMusic.swift) to add:

1. **In-Memory Session Cache for Instant Tab Switching**:
   - `private var feedCache: [String: (feed: YTDiscoverFeed, fetchedAt: Date)] = [:]`
   - `private var moodSectionsCache: (sections: [YTMoodGenreSection], fetchedAt: Date)?`
   - TTL of 10 minutes (with `forceRefresh: Bool = false` for pull-to-refresh) so switching between Discover, Search, and detail screens is instantaneous with zero flicker.
2. **New Actor Methods**:
   - `func home(params: String? = nil, forceRefresh: Bool = false) async throws -> YTDiscoverFeed`
     Calls `browse("FEmusic_home", params: params)` and parses via `YouTubeParser.discoverFeed`.
   - `func continueHome(token: String) async throws -> (shelves: [YTShelf], continuation: String?)`
     Calls `call("browse", ["continuation": token])` (also passing query params `ctoken`/`continuation` if needed) and parses via `YouTubeParser.discoverContinuation`.
   - `func explore(forceRefresh: Bool = false) async throws -> YTDiscoverFeed`
     Calls `browse("FEmusic_explore")`.
   - `func newReleases(forceRefresh: Bool = false) async throws -> YTDiscoverFeed`
     Calls `browse("FEmusic_new_releases")`.
   - `func charts(forceRefresh: Bool = false) async throws -> YTDiscoverFeed`
     Calls `browse("FEmusic_charts")` (with fallback to `FEmusic_explore`’s trending/charts shelves if a region omits standalone charts).
   - `func moodsAndGenres(forceRefresh: Bool = false) async throws -> [YTMoodGenreSection]`
     Calls `browse("FEmusic_moods_and_genres")`.
   - `func category(_ target: YTBrowseTarget, forceRefresh: Bool = false) async throws -> YTDiscoverFeed`
     Calls `browse(target.browseId, params: target.params)` for any Mood/Genre category or multi-shelf page.

---

### D. Navigation & Shell Integration (Zero-Disruption to Existing Tabs)
1. **[`KnightMusic/UI/Shell/Routes.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/UI/Shell/Routes.swift)**:
   Add 3 routes to `enum Route: Hashable`:
   ```swift
   case youTubeDiscover
   case youTubeMoodsAndGenres
   case youTubeCategory(browseId: String, params: String?, title: String)
   ```
2. **[`KnightMusic/UI/Shell/RouteRootView.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/UI/Shell/RouteRootView.swift)**:
   Wire the 3 cases in `RouteRootView.body`:
   ```swift
   case .youTubeDiscover:
       YTDiscoverView()
   case .youTubeMoodsAndGenres:
       YTMoodsAndGenresView()
   case .youTubeCategory(let browseId, let params, let title):
       YTCategoryView(target: YTBrowseTarget(browseId: browseId, params: params), title: title)
   ```
3. **[`KnightMusic/UI/Shell/TabNavigationModel.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/UI/Shell/TabNavigationModel.swift)**:
   - Add `var youTubeDiscover = NavigationPath()`
   - In `binding(for route: Route)`, add:
     ```swift
     case .youTubeDiscover:
         return Binding(get: { self.youTubeDiscover }, set: { self.youTubeDiscover = $0 })
     ```
4. **[`KnightMusic/UI/Shell/MainTabsView.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/UI/Shell/MainTabsView.swift)**:
   - Add `LibraryTabItem(id: .youTubeDiscover, title: "Discover", systemImage: "globe", route: .youTubeDiscover, customizationId: "library.youTubeDiscover")` to `Self.libraryItems` (right at the top or alongside `Radio Stations` / `Knight Replay`).
   - On iPad (`regularTabs`), it appears in the sidebar with its own persistent navigation stack.
   - On iPhone (`compactTabs`), the 5 bottom tabs (`Home`, `Library`, `Knight`, `Settings`, `Search`) remain **100% untouched**.
5. **[`KnightMusic/UI/Library/LibraryHubView.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/UI/Library/LibraryHubView.swift)**:
   - Add `HubItem(title: "Discover", icon: "globe", route: .youTubeDiscover)` to `hubItems` so iPhone users can open the full `YTDiscoverView` from Library in one tap, matching `Radio Stations` and `Knight Replay`.

---

### E. New UI Views & Components

#### 1. `KnightMusic/UI/YouTube/YTDiscoverView.swift` (**Create New File**)
The flagship YouTube Music discovery screen, combining BitChord’s `HomeScreen.kt` and `ExploreScreen.kt` with Knight Music’s Liquid Glass and `HomeView` aesthetic:

- **Top Scope Bar (Horizontal Capsule Chips with `.matchedGeometryEffect`)**:
  - Primary scopes:
    - **`For You`** (`FEmusic_home` — personalized/featured feed + infinite scroll continuation)
    - **`Explore`** (`FEmusic_explore` — Trending songs, New albums & singles, Moods & genres strip, New music videos)
    - **`Moods & Genres`** (`FEmusic_moods_and_genres` — full BitChord color-stripe grid)
    - **`New Releases`** (`FEmusic_new_releases` — latest albums & singles)
    - **`Charts`** (`FEmusic_charts` — top songs, trending, top artists)
  - Secondary dynamic mood chips (when on **`For You`** and `feed.chips` is non-empty):
    - Sub-row of translucent glass/capsule pills (*Chill*, *Energize*, *Workout*, *Focus*, *Feel good*, *Commute*, *Party*) from `FEmusic_home`. Tapping a mood chip reloads `YouTubeMusic.shared.home(params: chip.target.params)` with a smooth transition; tapping the selected chip deselects it back to the main feed.
- **Shelf Rendering by `YTShelf.Style`**:
  - **`.songColumns` (`YTSongColumnsShelf`)**:
    - Reuses the exact layout geometry of `SongColumnsShelf` in [`HomeShelves.swift:41-72`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/UI/Home/HomeShelves.swift#L41-L72):
      - `columnWidth: CGFloat = sizeClass == .regular ? 340 : 300`
      - `LazyHGrid(rows: Array(repeating: GridItem(.fixed(56), spacing: 4), count: min(4, max(songs.count, 1))), spacing: 18)`
      - `.scrollTargetBehavior(.viewAligned)` + `.contentMargins(.horizontal, Theme.margin, for: .scrollContent)`
      - Tapping a song row plays the shelf’s song list starting at `index` (`player.play(songs, startAt: index, shuffle: false)`), with `SongActionsMenu(song: song)` on the `•••` button and `.contextMenu`.
  - **`.carousel` (`YTShelfView`)**:
    - Uses `ShelfSection` (`150pt` tile width on iPhone compact, `200pt` on iPad regular; `120pt`/`160pt` circular tiles when all items in the shelf are `.artist`).
    - Supports `shelf.strapline` as `subtitle` in `ShelfSection`.
    - Connects `headerRoute: shelf.more?.destinationRoute(title: shelf.title)` so every shelf with more content shows the `Chevron ›` and navigates on tap.
  - **`.moodStrip` (`YTMoodShelfView`)**:
    - Horizontal scrolling 2-row grid of `YTMoodGenreCard`s (width `180pt` on iPhone, `210pt` on iPad, height `92pt`), with `SectionHeader(title: shelf.title, route: .youTubeMoodsAndGenres)`.
- **Infinite Scroll Continuation on `For You`**:
  - When the user scrolls to the bottom of `For You` and `feed.continuation != nil`, triggers `YouTubeMusic.shared.continueHome(token:)` once per token and appends new shelves seamlessly with a subtle `SkeletonRowList(count: 3)` footer while loading.
- **Pull-to-Refresh & Error/Skeleton States**:
  - `.refreshable { await reload(force: true) }`
  - Loading state: `SkeletonTileGrid(count: 6)` + `SkeletonRowList(count: 4)` matching `HomeView`.
  - Error state: `EmptyStateView` with `"Try Again"` button.
  - Toolbar: Search shortcut button (`magnifyingglass`) that switches to `Search` with `source = .youTube`.

#### 2. `KnightMusic/UI/YouTube/YTMoodsAndGenresView.swift` (**Create New File**)
Modeled after BitChord’s `ExploreScreen.kt` (`MoodGenreSleeve`) and Knight Music’s `GenreBrowseGrid.swift`:

- **`YTMoodGenreCard`**:
  - Uses `item.stripeColor` (from YouTube’s `solid.leftStripeColor` 32-bit ARGB int, with deterministic hash hue fallback from `GenreBrowseGrid.color(for:)` when nil).
  - Left accent stripe (`6pt` wide vivid bar on the leading edge) + rich dark gradient body (`LinearGradient` blending `stripeColor.mix(with: .black, by: 0.25)` to `stripeColor.mix(with: .black, by: 0.62)`), matching BitChord’s `moodTone` while staying harmonious with Knight Music’s pure-black theme and `LookStore.shared.current.tileRadius` / `Theme.Radius.card` (`12pt` continuous corners).
  - Bold `17pt` white title top-leading with subtle drop shadow for legibility on pastel stripes (`Energize`, `Feel good`).
- **Responsive Grid**:
  - `LazyVGrid(columns: [GridItem(.adaptive(minimum: sizeClass == .regular ? 200 : 160, maximum: 280), spacing: 12)], spacing: 12)`
  - Preserves YouTube’s section headers (*Moods & moments*, *Genres*) with `SectionHeader(title: section.title)`.
  - Every card is a `NavigationLink(value: Route.youTubeCategory(browseId: item.target.browseId, params: item.target.params, title: item.title))`.

#### 3. `KnightMusic/UI/YouTube/YTCategoryView.swift` (**Create New File**)
Modeled after BitChord’s `MoodGenrePlaylistsScreen`:
- Renders the multi-shelf page behind any Mood/Genre card, New Releases drill-down, or Charts category (`target: YTBrowseTarget`, `title: String`).
- Uses `YTLoader(id: target.browseId + (target.params ?? "")) { try await YouTubeMusic.shared.category(target) }`.
- Renders each shelf in `feed.shelves` using `YTShelfItemDispatcher` (`.songColumns`, `.carousel`, or `AdaptiveAlbumGrid` if the page is a single grid).

#### 4. `KnightMusic/UI/Search/SearchView.swift` Empty-Query Enhancement
- **Modify** [`KnightMusic/UI/Search/SearchView.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/UI/Search/SearchView.swift) (line 185):
  - In `emptyQueryView`:
    ```swift
    if source == .youTube {
        YouTubeSearchBrowseView()
    } else {
        GenreBrowseGrid()
    }
    ```
- **`YouTubeSearchBrowseView`** (in `KnightMusic/UI/YouTube/YTMoodsAndGenresView.swift` or `YouTubeSearchResultsView.swift`):
  - Shows a prominent **"Discover YouTube Music ›"** banner/header linking to `Route.youTubeDiscover`, quick-jump category pills (*New Releases*, *Charts*, *Moods & Genres*), and the **Moods & Genres** color-tile browse grid right inside the Search tab when `YouTube Music` is selected and the search query is empty.
  - When `source == .library`, `SearchView` continues to show `GenreBrowseGrid()` (your local Navidrome genres) without a single pixel changed.

#### 5. Context Menus on YouTube Album & Playlist Tiles (`YTItemTile`)
- **Modify** [`KnightMusic/UI/YouTube/YouTubeComponents.swift`](file:///home/knight/Desktop/projects/knight-music/KnightMusic/UI/YouTube/YouTubeComponents.swift) (lines 48–75):
  - Currently, `.song` tiles in `YTItemTile` have `.contextMenu { SongActionsMenu(song: s.song) }`, while `.album`, `.artist`, and `.playlist` tiles have no context menu.
  - Add `.contextMenu` to `.album`, `.playlist`, and `.artist` tiles in `YTItemTile`:
    - **Album / Playlist tiles**: *Play*, *Shuffle*, and *Share Link* (`https://music.youtube.com/browse/\(browseId)`).
    - **Song tiles**: Add *"Play Now"* (`player.play([s.song], startAt: 0, shuffle: false)`), *"Start Station"*, *"Play Next"*, *"Add to Queue"*, *"Add to Navidrome"*, *"Go to Album"*, *"Go to Artist"*.

---

# Part 4 — Step-by-Step Task Breakdown (Execution Plan)

### Task 1: Fix the 6 Existing YouTube Music Frontend & Playback Issues
- **Files**:
  - Modify `KnightMusic/Core/Playback/PlayerEngine+Station.swift` (instant seed playback in `startStation(from:)`; `!services.isInternetOffline` in `stationSongs(after:excluding:)`).
  - Modify `KnightMusic/UI/Search/YouTubeSearchResultsView.swift` (scoped `EmptyStateView` when `.songs`/`.artists`/`.albums`/`.playlists` is empty; `onHeaderTap` scope switching on Top Results shelves; `onSelectResult` callback to record recent searches).
  - Modify `KnightMusic/UI/Search/SearchView.swift` (`.task(id: "\(source.rawValue):\(query)")` to skip local SQLite FTS when `source == .youTube`; wire `onSelectResult`).
  - Modify `KnightMusic/UI/YouTube/YouTubeComponents.swift` (`id: \.offset` in `YTSongList`; `onHeaderTap` on `YTShelfView`).

### Task 2: Expand `YouTubeModels`, `YouTubeParser`, and `YouTubeMusic` for InnerTube Discovery
- **Files**:
  - Modify `KnightMusic/Core/YouTube/YouTubeModels.swift` (`YTFeedChip`, `YTMoodGenreItem`, `YTMoodGenreSection`, `YTShelf.Style`, `YTDiscoverFeed`, `YTBrowseTarget.destinationRoute(title:)`).
  - Modify `KnightMusic/Core/YouTube/YouTubeParser.swift` (5-path `carouselMoreTarget`, `discoverFeed`, `discoverContinuation`, `moodAndGenres`, `SongColumns` classification for track shelves, artist-row fallback in charts).
  - Modify `KnightMusic/Core/YouTube/YouTubeMusic.swift` (`home(params:forceRefresh:)`, `continueHome(token:)`, `explore(forceRefresh:)`, `newReleases(forceRefresh:)`, `charts(forceRefresh:)`, `moodsAndGenres(forceRefresh:)`, `category(_:forceRefresh:)`, with 10-minute in-memory cache).

### Task 3: Build `YTDiscoverView`, `YTMoodsAndGenresView`, `YTCategoryView`, and `YTSongColumnsShelf`
- **Files**:
  - Create `KnightMusic/UI/YouTube/YTDiscoverView.swift` (Scope bar for *For You*, *Explore*, *Moods & Genres*, *New Releases*, *Charts*; dynamic mood filter chips; infinite continuation scrolling; pull-to-refresh).
  - Create `KnightMusic/UI/YouTube/YTMoodsAndGenresView.swift` (`YTMoodGenreCard` with `stripeColor` duotone/gradient, `YTMoodsAndGenresView`, and `YouTubeSearchBrowseView` for empty YouTube search).
  - Create `KnightMusic/UI/YouTube/YTCategoryView.swift` (multi-shelf category drill-down screen).
  - Modify `KnightMusic/UI/YouTube/YouTubeComponents.swift` (add `YTSongColumnsShelf`, `YTMoodShelfView`, and `.contextMenu` actions on album/playlist tiles).

### Task 4: Wire Routes, iPad Sidebar, iPhone Library Hub, and Search Empty State
- **Files**:
  - Modify `KnightMusic/UI/Shell/Routes.swift` (`.youTubeDiscover`, `.youTubeMoodsAndGenres`, `.youTubeCategory`).
  - Modify `KnightMusic/UI/Shell/RouteRootView.swift` (map new routes to `YTDiscoverView`, `YTMoodsAndGenresView`, `YTCategoryView`).
  - Modify `KnightMusic/UI/Shell/TabNavigationModel.swift` (`var youTubeDiscover = NavigationPath()`).
  - Modify `KnightMusic/UI/Shell/MainTabsView.swift` (add `"Discover"` item to `libraryItems` for iPad sidebar).
  - Modify `KnightMusic/UI/Library/LibraryHubView.swift` (add `"Discover"` item to `hubItems` for iPhone Library).
  - Modify `KnightMusic/UI/Search/SearchView.swift` (show `YouTubeSearchBrowseView()` in `emptyQueryView` when `source == .youTube`).

### Task 5: CI Build & Pixel-Perfect Screenshot Verification (`[shots]`)
- **Files**:
  - Modify `KnightMusic/App/DebugLaunch.swift` & `scripts/screens.sh` (optional `"discover"` debug screen target so CI captures iPhone + iPad portrait & landscape screenshots of `YTDiscoverView`).
  - Push branch, watch GitHub Actions `macos-26` build (`gh run watch`), download screenshot artifacts, and inspect every pixel on iPhone and iPad.
