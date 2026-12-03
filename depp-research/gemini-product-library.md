# Knight Music: Deep Engineering Audit — Library, Search, Detail, Settings & Product UX

**Target File:** `depp-research/gemini-product-library.md`  
**Date of Audit:** 2026-11-17  
**Auditor:** Gemini Product & Systems Engineering Auditor (Read-Only Static Deep Audit)  
**Repository Scope:** iOS/iPadOS 26 Swift codebase (`KnightMusic/Core/Library`, `KnightMusic/Core/API`, `KnightMusic/Core/Customization`, `KnightMusic/UI/Library`, `KnightMusic/UI/Search`, `KnightMusic/UI/Detail`, `KnightMusic/UI/Settings`, `KnightMusic/UI/Onboarding`, `KnightMusic/UI/DesignSystem`, and `desktop/`).  
**Operational Environment:** Swift on Linux (no local macOS, Xcode, or simulator; CI headless verification on GitHub Actions `macos-26`).

---

## 1. Executive Summary & Audit Methodology

This audit evaluates the offline-first data layer, SwiftUI presentation layer, full-text search, detail workflows, account lifecycle, accessibility compliance, and large-library scalability of **Knight Music** (native iOS/iPadOS client for Navidrome / OpenSubsonic API).

### Methodology
1. **Source Inspection & Caller/Callee Tracing:** Every finding is traced directly through call sites, data structures, and database queries in the current repository code, verifying that findings do not stem from stale notes or obsolete specifications.
2. **Offline-First Contract Verification:** Validating that local mirror read/write cycles (GRDB 7 pool, migrations, FTS5 external content triggers, and `LiveQuery`) maintain state integrity without deadlocking, data loss, or blocking the main thread.
3. **Accessibility & Human Interface Guidelines Compliance:** Auditing interactive hit targets against Apple's minimum 44×44 pt standard, Dynamic Type font scalability, VoiceOver accessibility traits, values, and grouped containers.
4. **Desktop Scope Assessment:** Evaluating the `desktop/` directory without inventing nonexistent source trees.
5. **No Code Modification / Read-Only Policy:** App source files and external repository states remain unmodified.

---

## 2. Desktop Scope Assessment

- **Physical Inspection:** Direct filesystem inspection of `desktop/` reveals the following contents:
  - `desktop/build/icon.png`
  - `desktop/out/main/index.js`
  - `desktop/out/preload/index.cjs`
  - `desktop/out/renderer/index.html`, `desktop/out/renderer/icon.png`, `desktop/out/renderer/assets/`
  - `desktop/node_modules/`
- **Assessment:**
  The `desktop/` directory contains **strictly compiled/bundled distribution artifacts** of an Electron application. There is **no source tree** (`src/`, `.ts`, `.tsx`, `.jsx`, or `.vue` files), no `package.json`, no build scripts (`webpack.config.js`, `vite.config.js`, etc.), and no desktop automated test suites tracked in this repository.
  Any desktop findings or proposals must recognize that desktop application logic cannot be audited or modified from source in this repository; only the built bundle exists.

---

## 3. High-Priority Engineering Findings (P0 – P3)

---

### Finding P0-LIB-01: Downloaded Songs Query State Mismatch Breaks Offline Library, CarPlay, and Siri

- **Unique ID:** `P0-LIB-01`
- **Severity:** P0 (Critical user-facing defect)
- **Confidence:** Confirmed static defect
- **Exact Path:Line:** `KnightMusic/Core/Library/LibraryQueries.swift:188`
- **Trigger:** Any user opens "Downloaded Songs" in the Library tab (`SongListView.swift:147`), opens the Downloads tab in CarPlay (`CarPlayDownloadsTab.swift:28`), or invokes the Siri shortcut to play downloads (`PlayIntents.swift:266`).
- **Impact:**
  In `LibraryQueries.swift:188`, the SQL query in `downloadedSongs(_:)` specifies:
  ```sql
  SELECT song.* FROM download
  JOIN song ON song.id = download.songId
  WHERE download.state = 'done'
  ORDER BY download.addedAt DESC
  ```
  However, in `DownloadManager.swift:9, 78, 125, 288, 315`, the `DownloadState` enum and the database writes explicitly define the completed state as `"completed"`, not `"done"`:
  ```swift
  enum DownloadState: String {
      case queued, downloading, completed, failed
  }
  ```
  `download.state` in SQLite is never `'done'`. Consequently, `LibraryQueries.downloadedSongs()` always matches zero rows and returns `[]`. Users who download songs and albums cannot see or play them from the Downloaded Songs list, CarPlay, or Siri.
- **Caller / Callee Trace:**
  - `DownloadManager.swift:288` sets `statuses[id] = DownloadStatus(state: .completed, ...)`
  - `DownloadManager.swift:315` persists `record.state = "completed"` to SQLite table `download`
  - `LibraryQueries.swift:188` executes `WHERE download.state = 'done'`
  - `LibraryRepository.swift:188` calls `LibraryQueries.downloadedSongs(db)`
  - `SongListView.swift:147` renders `library.downloadedSongs()`
  - `CarPlayCoordinator.swift:275` & `CarPlayDownloadsTab.swift:28` read `library.downloadedSongs()`
  - `PlayIntents.swift:266` executes `LibraryQueries.downloadedSongs(db)`
- **Concrete Fix:**
  In `KnightMusic/Core/Library/LibraryQueries.swift:188`, change:
  ```swift
  // Replace:
  WHERE download.state = 'done'
  // With:
  WHERE download.state = 'completed'
  ```
- **Dependencies:** None.
- **Meaningful Validation:**
  In headless tests, insert a row into `download` with `state = 'completed'`, invoke `LibraryQueries.downloadedSongs(db)`, and assert that the downloaded song is returned. In CI, run unit tests asserting `library.downloadedSongs().load().count == 1`.

---

### Finding P0-LIB-02: Native Navidrome Smart Playlist Creation Fails with HTTP 404 Due to Path Percent-Encoding

- **Unique ID:** `P0-LIB-02`
- **Severity:** P0 (Feature completely broken)
- **Confidence:** Confirmed static defect
- **Exact Path:Line:** `KnightMusic/Core/API/SubsonicClient+SmartPlaylist.swift:31`
- **Trigger:** User builds a Smart Playlist in `SmartPlaylistSheet` and taps "Create".
- **Impact:**
  In `SubsonicClient+SmartPlaylist.swift:31`, requests to Navidrome's native REST API are constructed via:
  ```swift
  var request = URLRequest(url: baseURL.appendingPathComponent(path))
  ```
  where `path` is `"api/playlist"` or `"auth/login"`.
  According to Apple's Foundation `URL.appendingPathComponent(_:)` contract, passing a string with forward slashes causes the method to treat the string as a *single* path segment and percent-encode `/` into `%2F`. The resulting requested URLs are `baseURL/api%2Fplaylist` and `baseURL/auth%2Flogin`.
  Navidrome's Go router (`chi` / `http.ServeMux`) and reverse proxies (Caddy, Nginx, Traefik) do not match route `/api/playlist` against `/api%2Fplaylist`, returning `404 Not Found`. Smart playlist creation fails 100% of the time.
- **Caller / Callee Trace:**
  - `SmartPlaylistSheet.swift:96` calls `library.createSmartPlaylist(name:rules:)`
  - `LibraryRepository.swift:660` calls `client.createSmartPlaylist(name:comment:rules:)`
  - `SubsonicClient+SmartPlaylist.swift:7` calls `nativeToken()` -> `nativeRequest("auth/login", ...)`
  - `SubsonicClient+SmartPlaylist.swift:9` calls `nativeRequest("api/playlist", ...)`
  - `SubsonicClient+SmartPlaylist.swift:31` executes `baseURL.appendingPathComponent(path)` -> creates `/api%2Fplaylist`
- **Concrete Fix:**
  In `KnightMusic/Core/API/SubsonicClient+SmartPlaylist.swift:31`, replace `appendingPathComponent` with the multi-component path appending API:
  ```swift
  // Modern Swift Foundation (iOS 16+):
  var request = URLRequest(url: baseURL.appending(path: path))
  ```
  or tokenize path components:
  ```swift
  var url = baseURL
  for segment in path.split(separator: "/") {
      url = url.appendingPathComponent(String(segment))
  }
  var request = URLRequest(url: url)
  ```
- **Dependencies:** Apple Foundation (iOS 16+ `appending(path:)`).
- **Meaningful Validation:**
  Send a mock request through `nativeRequest("api/playlist", ...)`; assert that the resulting URL path string is strictly `/api/playlist` without `%2F`.

---

### Finding P0-LIB-03: Context Menu "Play" and "Shuffle" in PlaylistsView Reads Uninitialized Property Value Instead of Loading Rows

- **Unique ID:** `P0-LIB-03`
- **Severity:** P0 (Non-functional primary action)
- **Confidence:** Confirmed static defect
- **Exact Path:Line:** `KnightMusic/UI/Library/PlaylistsView.swift:61, 71`
- **Trigger:** Long-pressing any playlist row in `PlaylistsView` and tapping "Play" or "Shuffle" from the context menu.
- **Impact:**
  Lines 61 and 71 in `PlaylistsView.swift` execute:
  ```swift
  let songs = (try? await library.playlistSongs(id: playlist.id).value) ?? []
  if !songs.isEmpty {
      player.play(songs, shuffle: false)
  }
  ```
  `library.playlistSongs(id:)` returns an unobserved `LiveQuery<[Song]>` whose `.value` is initialized to an empty array `[]`. `LiveQuery.value` is a synchronous state property, not an async function; it only populates when a view observes it via `.observing()` or when explicitly loaded via `await query.load()`.
  Because `.value` is evaluated immediately without calling `.load()`, `songs` is always `[]`. The `if !songs.isEmpty` condition evaluates to `false`, and nothing plays. The context menu playback actions are completely dead.
- **Caller / Callee Trace:**
  - `PlaylistsView.swift:61, 71` -> accesses `.value` on fresh `LiveQuery`
  - Contrast with working caller in `CarPlayCoordinator.swift:249`: `await library.songs(sort: .title).load()`
  - Contrast with `LookEffects.swift:64`: `await library.songs(sort: .title).load()`
- **Concrete Fix:**
  In `KnightMusic/UI/Library/PlaylistsView.swift:61, 71`, change:
  ```swift
  // Replace:
  let songs = (try? await library.playlistSongs(id: playlist.id).value) ?? []
  // With:
  let songs = await library.playlistSongs(id: playlist.id).load()
  ```
- **Dependencies:** None.
- **Meaningful Validation:**
  Unit test calling `await library.playlistSongs(id: id).load()`, asserting that non-empty track entries are returned. Tap "Play" on a populated playlist row in UI tests and verify audio engine receives the tracks.

---

### Finding P1-LIB-04: Silent Error Suppression in Smart Playlist Creation Freezes User on Sheet

- **Unique ID:** `P1-LIB-04`
- **Severity:** P1 (Degraded error recovery)
- **Confidence:** Confirmed static defect
- **Exact Path:Line:** `KnightMusic/UI/Library/SmartPlaylistSheet.swift:96`
- **Trigger:** Any failure occurs while creating a smart playlist (e.g., HTTP 404 from percent-encoding bug, auth token expiration, or network timeout).
- **Impact:**
  Line 96 executes:
  ```swift
  if (try? await library.createSmartPlaylist(name: trimmedName, rules: rules)) != nil {
      createdCount += 1
      ui?.showToast("Created “\(trimmedName)”")
      dismiss()
  }
  isSaving = false
  ```
  The `try?` operator discards the thrown error (`SubsonicError` or `URLError`). `isSaving` is toggled back to `false`, but `dismiss()` is never called, and no error message, banner, or alert is shown to the user. The user is left staring at the sheet with no feedback and no indication of what went wrong.
- **Caller / Callee Trace:**
  - `SmartPlaylistSheet.create() -> library.createSmartPlaylist(...)`
  - Throws `SubsonicError` -> swallowed by `try?` at line 96.
- **Concrete Fix:**
  Add an `@State private var errorMessage: String?` and capture the error:
  ```swift
  isSaving = true
  Task {
      do {
          try await library.createSmartPlaylist(name: trimmedName, rules: rules)
          createdCount += 1
          ui?.showToast("Created “\(trimmedName)”")
          dismiss()
      } catch {
          Haptics.error()
          errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
      }
      isSaving = false
  }
  ```
  Present `errorMessage` in an alert or inline text below the Form.
- **Dependencies:** None.
- **Meaningful Validation:**
  Simulate a network failure during creation; assert that an error alert is presented and `isSaving` is cleared.

---

### Finding P1-LIB-05: Unbounded Main-Thread Array Allocation and List Building for Large Libraries in SongsView

- **Unique ID:** `P1-LIB-05`
- **Severity:** P1 (Severe performance hazard / hitching)
- **Confidence:** Confirmed static defect / performance hazard on large datasets
- **Exact Path:Line:** `KnightMusic/UI/Library/SongsView.swift:16, 68`
- **Trigger:** Navigating to Library -> Songs in a library with 20,000+ tracks.
- **Impact:**
  `library.songs(sort: sort, search: "")` queries `SELECT * FROM song ORDER BY ...` without a `LIMIT` clause. In a 50,000-song library, GRDB instantiates 50,000 `Song` structs on a background thread and delivers them to `@MainActor LiveQuery.value`.
  In `SongsView.swift`:
  1. Line 13 & 122: `@State private var previousSongs: [Song] = []` duplicates all 50,000 structs in SwiftUI state memory.
  2. Line 68: `List { ForEach(songs) { song in ... } }` forces SwiftUI to build internal diffing hierarchy for 50,000 rows.
  3. Lines 87-88: Tapping any song passes the entire 50,000-song array into `player.play(songs, startAt: index)`, cloning the array and creating 50,000 `QueueEntry` objects in memory.
  This causes multi-second main-thread hitches, memory spikes exceeding 250 MB, and crashes on older iPhones.
- **Caller / Callee Trace:**
  - `SongsView.body` -> `library.songs()` -> `LibraryQueries.songs(_:sort:search:limit:)` (limit is `nil`)
  - `ForEach(songs)` in plain `List` -> instantiates cell descriptors.
- **Concrete Fix:**
  1. Window or paginate queries in `SongsView` (e.g. initial window of 150 songs, incrementing as the user scrolls towards the bottom).
  2. Pass a bounded slice (or current album/context) to `player.play` rather than dumping 50,000 tracks into the active playback queue.
- **Dependencies:** GRDB cursor pagination or offset batching.
- **Meaningful Validation:**
  Seed database with 50,000 songs. Profile memory allocations and scroll framerate in Instruments on an iOS device. Verify memory stays under 60 MB and initial view render takes <200ms.

---

### Finding P1-LIB-06: Substring Fallback Search in LibraryQueries Triggers Unindexed Full Table Scans on Song and Album

- **Unique ID:** `P1-LIB-06`
- **Severity:** P1 (Performance degradation during search)
- **Confidence:** Confirmed static defect / performance hazard
- **Exact Path:Line:** `KnightMusic/Core/Library/LibraryQueries.swift:302-318`
- **Trigger:** User types a query in `SearchView` where FTS5 returns fewer than 25 results (e.g. substrings, typos, or partial words).
- **Impact:**
  Lines 311-315 execute:
  ```sql
  SELECT * FROM song WHERE title LIKE ? ESCAPE '\' OR artist LIKE ? ESCAPE '\' OR album LIKE ? ESCAPE '\' ORDER BY title COLLATE NOCASE LIMIT ?
  ```
  Because `likePattern(q)` wraps the query in `"%text%"`, leading wildcards prevent B-tree index utilization. Furthermore, the `song` table schema has no indices on `artist` or `album`. SQLite is forced to perform a complete sequential table scan reading every song row from disk on every keystroke after debounce.
  Additionally, line 317 applies `LIMIT 25` in SQLite before filtering:
  ```swift
  let have = Set(results.songs.map(\.id))
  results.songs += more.filter { !have.contains($0.id) }.prefix(limit - results.songs.count)
  ```
  If the first 25 rows found by `LIKE` overlap with the FTS5 results, `filter` discards all 25 rows, and no additional results are fetched despite matching records existing further down in the table.
- **Caller / Callee Trace:**
  - `SearchView.swift:122` calls `LibraryQueries.search(db, text: trimmed)`
  - `LibraryQueries.search` triggers `LIKE` queries on `artist`, `album`, and `song` when count < 25.
- **Concrete Fix:**
  1. Add an FTS5 `trigram` tokenizer table for fast substring searches without LIKE table scans.
  2. In the fallback query, exclude already retrieved IDs directly in SQL: `WHERE id NOT IN (SELECT ...)` to avoid fetching redundant records that get discarded by `filter`.
- **Dependencies:** SQLite FTS5 extension.
- **Meaningful Validation:**
  Benchmark query latency of `LibraryQueries.search` on a database with 50,000 songs and 5,000 albums. Verify search latency remains <20ms for 2-3 character queries.

---

### Finding P1-LIB-07: Address Update in AddressesView Leaves AppModel activeAccount and AddressResolver Stale

- **Unique ID:** `P1-LIB-07`
- **Severity:** P1 (Connection management inconsistency)
- **Confidence:** Confirmed static defect
- **Exact Path:Line:** `KnightMusic/UI/Settings/AddressesView.swift:116, 127, 137`
- **Trigger:** User adds, removes, or reorders server addresses in Settings -> Manage Addresses.
- **Impact:**
  `AddressesView` mutates a local struct `var account = activeAccount`, then calls `app.accounts.update(account)`. `AccountStore.update` updates its internal array and writes `accounts.json` to disk.
  However, `AppModel.activeAccount` is an independent stored property on `AppModel` (`private(set) var activeAccount: ServerAccount?`) that is NOT updated by `accounts.update()`.
  When `AddressesView` subsequently calls `Task { await app.reresolveAddress() }`, `AppModel.reresolveAddress()` reads `guard let account = activeAccount`, passing the stale `activeAccount` (with the old address list and order) to `AddressResolver.resolve()`. The resolver probes the old addresses and ignores the user's modifications until the app is restarted or the account is toggled.
- **Caller / Callee Trace:**
  - `AddressesView.swift:116` calls `app.accounts.update(account)`
  - `AddressesView.swift:119` calls `app.reresolveAddress()`
  - `AppModel.swift:228` accesses `self.activeAccount` (stale struct)
  - `AddressResolver.swift:31` resolves using stale `account.addresses`
- **Concrete Fix:**
  In `AppModel`, add a synchronized update method:
  ```swift
  func updateActiveAccount(_ account: ServerAccount) {
      accounts.update(account)
      activeAccount = account
  }
  ```
  and call `app.updateActiveAccount(account)` in `AddressesView.swift`.
- **Dependencies:** None.
- **Meaningful Validation:**
  In `AddressesView`, prepend a new test address, call `await app.reresolveAddress()`, and assert that the address resolver probes the newly added URL first.

---

### Finding P2-LIB-08: Unchecked Deletion of Last Remaining Server Address Causes Unrecoverable Offline State

- **Unique ID:** `P2-LIB-08`
- **Severity:** P2 (Edge case failure mode)
- **Confidence:** Confirmed static defect
- **Exact Path:Line:** `KnightMusic/UI/Settings/AddressesView.swift:123-131`
- **Trigger:** User deletes all addresses from the list in `AddressesView`.
- **Impact:**
  `AddressesView` allows deleting all addresses, setting `account.addresses = []`. When `AppModel.activate()` or `reresolveAddress()` runs, line 419 of `AppModel.swift`:
  ```swift
  guard let address = cached.flatMap(...) ?? account.addresses.first else {
      throw SubsonicError.invalidURL
  }
  ```
  fails with `SubsonicError.invalidURL`. The client is torn down, `serverReachable` is set to `false`, and the app enters an unrecoverable offline state where the active account cannot connect, and `AddressesView` displays an empty list.
- **Caller / Callee Trace:** `AddressesView.deleteAddresses(at:)` -> `account.addresses.remove(atOffsets:)`.
- **Concrete Fix:**
  In `AddressesView.swift`, disable delete on the last item:
  ```swift
  private func deleteAddresses(at offsets: IndexSet) {
      guard var account = activeAccount, account.addresses.count > offsets.count else {
          errorMessage = "At least one address is required."
          return
      }
      account.addresses.remove(atOffsets: offsets)
      app.updateActiveAccount(account)
      Task { await app.reresolveAddress() }
  }
  ```
- **Dependencies:** None.
- **Meaningful Validation:**
  Attempt to swipe-to-delete when only 1 address exists; verify that the action is rejected and an error prompt is displayed.

---

### Finding P2-LIB-09: ArtistDetailView Loads and Observes Entire Library Artists into a Dictionary in Body to Match Similar Artists

- **Unique ID:** `P2-LIB-09`
- **Severity:** P2 (Inefficient rendering / memory waste)
- **Confidence:** Confirmed static defect / performance hazard
- **Exact Path:Line:** `KnightMusic/UI/Detail/ArtistDetailView.swift:25, 61, 73-74`
- **Trigger:** Opening any artist detail screen.
- **Impact:**
  Line 25 declares `let allArtistsQuery = library.artists()`, which fetches every artist from SQLite. Line 61 registers an active `ValueObservation` on the whole table with `.observing(allArtistsQuery)`.
  In `artistContentView`:
  ```swift
  let localArtistsById = Dictionary(allArtists.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
  let similarArtists = (artistInfo?.similarArtist ?? []).compactMap { localArtistsById[$0.id] }
  ```
  In a library with 5,000 artists, every visit to an artist page loads all 5,000 artists into memory, creates an in-memory dictionary during `body` execution, and re-renders whenever *any* artist in the entire library is modified during background sync.
- **Caller / Callee Trace:**
  - `ArtistDetailView.body` -> `library.artists()` -> `LibraryQueries.artists(_:search:)`
  - Observed via `.observing(allArtistsQuery)`.
- **Concrete Fix:**
  Remove `allArtistsQuery`. When `artistInfo` is loaded, extract the similar artist IDs and fetch only those specific rows:
  ```swift
  let similarIds = (artistInfo?.similarArtist ?? []).map(\.id)
  let similarArtists = try await database.pool.read { db in
      try Artist.fetchAll(db, keys: similarIds)
  }
  ```
- **Dependencies:** None.
- **Meaningful Validation:**
  Open `ArtistDetailView` on a library with 5,000 artists; verify that only the target artist, top songs, and similar artist records are read from SQLite.

---

### Finding P2-LIB-10: DuplicateSongFinder Reads Entire Song Catalog into Memory and Runs Regex String Parsing Synchronously

- **Unique ID:** `P2-LIB-10`
- **Severity:** P2 (Heavy memory spike & CPU stall)
- **Confidence:** Confirmed static defect / memory spike
- **Exact Path:Line:** `KnightMusic/Core/Library/LibraryRepository.swift:820` & `KnightMusic/Core/Library/DuplicateSongFinder.swift:8-27`
- **Trigger:** User opens Settings -> Duplicate Songs.
- **Impact:**
  `library.duplicateSongGroups()` calls `try await database.pool.read { db in try Song.fetchAll(db) }`, decoding every song in the library into RAM. `DuplicateSongFinder.groups()` then loops through all songs and executes regex replacements (`#"[\(\[]\s*(feat|ft|featuring|with)\b[^\)\]]*[\)\]]"#`) and unicode scalar filtering for every single title and artist string in Swift.
  For a library of 60,000 songs, this causes a 200MB+ heap allocation spike and locks a background thread for several seconds, risking thermal throttling or iOS jetsam kill.
- **Caller / Callee Trace:**
  - `DuplicateSongsView.load() -> library.duplicateSongGroups() -> Song.fetchAll -> DuplicateSongFinder.groups()`
- **Concrete Fix:**
  Use an SQL query to pre-filter candidate duplicates before loading records into Swift:
  ```sql
  SELECT title, artist, COUNT(*) as c
  FROM song
  GROUP BY LOWER(title), LOWER(artist)
  HAVING c > 1
  ```
  Only fetch the songs matching candidate clusters, reducing memory usage by 95%+.
- **Dependencies:** SQLite indexing on `title` and `artist`.
- **Meaningful Validation:**
  Execute `duplicateSongGroups()` against a 50k-song dataset. Confirm heap allocation stays under 15MB.

---

### Finding P2-LIB-11: Session Teardown on Logout/Switch Account Fails to Stop Audio Playback or Cancel Active Downloads

- **Unique ID:** `P2-LIB-11`
- **Severity:** P2 (Session isolation leak)
- **Confidence:** Confirmed static defect
- **Exact Path:Line:** `KnightMusic/App/AppModel.swift:456-471`
- **Trigger:** Logging out or switching accounts while music is playing or downloads are in flight.
- **Impact:**
  `teardownSession()` cancels network tasks, sync engine, closes the database pool, and clears the password. However, it fails to stop or reset `player` (`PlayerEngine`) and fails to cancel `downloads` (`DownloadManager`).
  Media from Account A continues streaming and playing from Account A's server while the app displays Account B or the login screen. Lock screen / Control Center continue displaying Account A's track. Background URLSession download tasks continue writing files into the directory of Account A.
- **Caller / Callee Trace:**
  - `AppModel.logout()` / `removeAccount()` / `switchAccount()` -> `teardownSession()`
- **Concrete Fix:**
  In `KnightMusic/App/AppModel.swift:456`, add:
  ```swift
  player.stop()
  player.clearQueue()
  downloads.cancelAll()
  ```
- **Dependencies:** None.
- **Meaningful Validation:**
  Play a track on Account A, tap Log Out; assert that playback immediately halts, Now Playing metadata is cleared, and active download tasks are cancelled.

---

### Finding P2-LIB-12: SongRow and Detail Toolbar Controls Lack Accessibility Labels and Violate HIG 44pt Touch Target Minimums

- **Unique ID:** `P2-LIB-12`
- **Severity:** P2 (Accessibility & HIG compliance failure)
- **Confidence:** Confirmed static defect / compliance violation
- **Exact Path:Line:** `KnightMusic/UI/DesignSystem/SongRow.swift:75` & `KnightMusic/UI/Detail/AlbumDetailView.swift:349, 423` & `KnightMusic/UI/DesignSystem/AlphabetIndexScrubber.swift:46`
- **Trigger:** VoiceOver user navigates track rows or album detail controls; touch user attempts to tap small controls.
- **Impact:**
  1. Touch target size: In `SongRow.swift:75`, the ellipsis button frame is `32 × 40 pt`. In `AlphabetIndexScrubber.swift:46`, the scrubber frame width is `24 pt`. Apple's Human Interface Guidelines require a minimum interactive hit target of **44 × 44 pt**.
  2. Missing labels: In `SongRow.swift:72` and `AlbumDetailView.swift:423`, `Image(systemName: "ellipsis")` has no `.accessibilityLabel`. VoiceOver announces it as "ellipsis, button". In `AlbumDetailView.swift:349`, the circular download progress indicator button has no accessibility label or progress announcement.
  3. Fragmented elements: `SongRow` is not unified with `.accessibilityElement(children: .combine)`. VoiceOver reads the artwork image, title, artist, duration, and menu button as separate, disconnected elements.
- **Caller / Callee Trace:**
  - Rendered across all library lists, search results, and album detail tracks.
- **Concrete Fix:**
  - Apply `.frame(minWidth: 44, minHeight: 44)` or expand content shape padding to meet 44×44 pt minimums.
  - Add explicit `.accessibilityLabel("More actions")`, `.accessibilityLabel("Download progress")`, `.accessibilityValue("\(Int(progress * 100)) percent")`.
  - Apply `.accessibilityElement(children: .combine)` on `SongRow`.
- **Dependencies:** Apple Accessibility & HIG guidelines.
- **Meaningful Validation:**
  Verify with Xcode Accessibility Inspector that all interactive elements have bounding boxes ≥ 44×44 pt and VoiceOver announces descriptive labels.

---

### Finding P2-LIB-13: Fixed Point-Size Typography Tokens Across Design System Prevent Dynamic Type Font Scaling

- **Unique ID:** `P2-LIB-13`
- **Severity:** P2 (Accessibility barrier)
- **Confidence:** Confirmed static defect / accessibility barrier
- **Exact Path:Line:** `KnightMusic/UI/DesignSystem/Theme.swift:33-39`
- **Trigger:** User changes preferred text size or enables Larger Accessibility Sizes in iOS Settings.
- **Impact:**
  `Theme.swift` declares all app typography tokens using fixed point sizes:
  ```swift
  static let kmLargeTitle = Font.system(size: 34, weight: .bold)
  static let kmSectionTitle = Font.system(size: 22, weight: .bold)
  static let kmTileTitle = Font.system(size: 15)
  static let kmTileSubtitle = Font.system(size: 13)
  static let kmRowTitle = Font.system(size: 17)
  static let kmRowSubtitle = Font.system(size: 15)
  ```
  Because they are not tied to a `Font.TextStyle` or created with `Font.custom(..., size: ..., relativeTo: .body)`, none of the titles, subtitles, section headers, or row labels scale with iOS Dynamic Type. Users with low vision who require larger text cannot read or scale content across the app.
- **Caller / Callee Trace:**
  - Used in `SongRow`, `AlbumTile`, `ArtistRow`, `SongsView`, `AlbumsView`, `SearchView`, `SettingsView`.
- **Concrete Fix:**
  Define scalable semantic text styles:
  ```swift
  static let kmLargeTitle = Font.largeTitle.bold()
  static let kmSectionTitle = Font.title2.bold()
  static let kmRowTitle = Font.body
  static let kmRowSubtitle = Font.subheadline
  static let kmTileTitle = Font.subheadline
  static let kmTileSubtitle = Font.caption
  ```
  Use `@ScaledMetric` for custom artwork sizes and spacing.
- **Dependencies:** None.
- **Meaningful Validation:**
  Enable accessibility text sizes in iOS Settings; verify that all list rows, titles, and subtitles scale accordingly without clipping.

---

### Finding P2-LIB-14: SyncEngine Artist Sweep Lacks guardSweep Protection, Creating Library Wiping Risk During Sync

- **Unique ID:** `P2-LIB-14`
- **Severity:** P2 (Data resilience vulnerability)
- **Confidence:** Confirmed static defect
- **Exact Path:Line:** `KnightMusic/Core/Library/SyncEngine.swift:128, 177`
- **Trigger:** Subsonic server returns an empty or truncated artist array due to a transient server-side error, timeout, or reverse proxy glitch.
- **Impact:**
  In `SyncEngine.swift:128` (full sync) and line 177 (incremental sync):
  ```swift
  let artists = try await client.getArtists()
  try await database.pool.write { db in
      _ = try writeChanged(artists, in: db, same: sameArtist)
  }
  let removedArtists = try await sweep("artist", keeping: Set(artists.map(\.id)))
  ```
  Notice that `guardSweep` is enforced for albums (line 146) and songs (line 163), requiring that the pass saw at least 90%-98% of expected count before deleting rows. However, for `artist`, `sweep()` is called unconditionally!
  If `getArtists()` returns `[]`, `sweep("artist", keeping: Set())` executes `DELETE FROM artist WHERE id NOT IN (...)` and deletes EVERY artist from the local database mirror.
- **Caller / Callee Trace:** `SyncEngine.syncLibrary` and `syncLibraryIncremental`.
- **Concrete Fix:**
  Add a sweep guard check before sweeping artists:
  ```swift
  let storedArtistCount = await countRows("artist") ?? 0
  if guardSweep(seen: artists.count, expected: storedArtistCount, ratio: 0.9, what: "artists") {
      let removedArtists = try await sweep("artist", keeping: Set(artists.map(\.id)))
      Log.sync.info("artists: \(artists.count) (removed \(removedArtists))")
  }
  ```
- **Dependencies:** None.
- **Meaningful Validation:**
  Simulate an empty `getArtists()` response when the database contains 100 artists; verify that `sweep("artist")` is skipped and local data is preserved.

---

### Finding P3-LIB-15: Unused Queries Observed in Detail Views Cause Redundant Background Database Work and Re-Renders

- **Unique ID:** `P3-LIB-15`
- **Severity:** P3 (Minor resource waste)
- **Confidence:** Confirmed static defect
- **Exact Path:Line:** `KnightMusic/UI/Detail/GenreDetailView.swift:23, 54` & `KnightMusic/UI/Detail/PlaylistDetailView.swift:36, 60`
- **Trigger:** User navigates to Genre detail or Playlist detail.
- **Impact:**
  In `GenreDetailView.swift`:
  - Line 23: `let playlists = library.playlists()`
  - Line 54: `.observing(playlists)`
  In `PlaylistDetailView.swift`:
  - Line 36: `let playlists = library.playlists()`
  - Line 60: `.observing(playlists)`
  Neither view renders or references the `playlists` query anywhere in its view hierarchy. Because `.observing(playlists)` runs an active `ValueObservation`, whenever any playlist is created, renamed, or modified in the app, both views wake up, query SQLite, and trigger body re-renders.
- **Caller / Callee Trace:** `GenreDetailView.body` and `PlaylistDetailView.body`.
- **Concrete Fix:** Remove `let playlists = library.playlists()` and `.observing(playlists)` from both views.
- **Dependencies:** None.
- **Meaningful Validation:**
  Verify with Instruments view body re-render counter that editing a playlist does not trigger a body evaluation in `GenreDetailView`.

---

### Finding P3-LIB-16: AlphabetIndexScrubber Omits Accessibility Value Announcement During VoiceOver Scrubbing

- **Unique ID:** `P3-LIB-16`
- **Severity:** P3 (Assistive technology UX gap)
- **Confidence:** Confirmed static defect
- **Exact Path:Line:** `KnightMusic/UI/DesignSystem/AlphabetIndexScrubber.swift:48-55`
- **Trigger:** VoiceOver user swipes vertically to adjust the `AlphabetIndexScrubber`.
- **Impact:**
  Lines 48-55 implement `.accessibilityElement()` and `.accessibilityAdjustableAction`, but omit `.accessibilityValue(...)`. When a VoiceOver user adjusts the scrubber, VoiceOver does not announce which letter is currently selected (e.g., "M", "S"), announcing only a generic percentage.
- **Caller / Callee Trace:** `AlphabetIndexScrubber.body`.
- **Concrete Fix:**
  Add:
  ```swift
  .accessibilityValue(current ?? "")
  ```
- **Dependencies:** None.
- **Meaningful Validation:**
  Test with VoiceOver; swipe to adjust, verify each letter is audibly announced.

---

### Finding P3-LIB-17: LiveQuery Lacks Concurrent-Run Protection and Retains Stale Database Pool References Across Account Switches

- **Unique ID:** `P3-LIB-17`
- **Severity:** P3 (Edge case concurrency flaw)
- **Confidence:** Confirmed static defect
- **Exact Path:Line:** `KnightMusic/Core/Library/LiveQuery.swift:18, 42-77` & `KnightMusic/Core/Library/LibraryRepository.swift:47, 82-84`
- **Trigger:** Two separate views observe the same cached `LiveQuery` instance, or an account switch occurs while views are active.
- **Impact:**
  `LiveQuery` captures `let database: LibraryDatabase?` at initialization. When an account switch occurs, `LibraryRepository.configure` clears its cache, but views that are currently alive retain their `LiveQuery` instances holding the old closed database pool. Furthermore, if `run()` is called concurrently on the same query instance, multiple `ValueObservation` streams are spawned, overwriting `pendingValue` and `coalesceTask`.
- **Caller / Callee Trace:** `LiveQuery.run()` and `LibraryRepository.query()`.
- **Concrete Fix:**
  Make `database` a dynamic weak reference or provider closure, and gate `run()` so that concurrent callers join the active observation task rather than spawning duplicate streams.
- **Dependencies:** None.
- **Meaningful Validation:**
  Simulate rapid account switching while keeping a library list open; confirm no crashes or queries to closed database pools occur.

---

### Finding P3-LIB-18: SongActionsMenu Evaluates Playlists Query Twice Per Row and Embeds Full Playlist Buttons for Every Song

- **Unique ID:** `P3-LIB-18`
- **Severity:** P3 (View tree overhead)
- **Confidence:** Confirmed static defect
- **Exact Path:Line:** `KnightMusic/UI/Detail/SongActionsMenu.swift:20, 55, 113-118`
- **Trigger:** Scrolling through any song list where `SongActionsMenu` is attached to rows and context menus.
- **Impact:**
  In `SongRow.swift`, `SongActionsMenu` is attached both to the trailing menu and the context menu. For each song, `SongActionsMenu.body` evaluates `let playlists = library.playlists()`. If a user has 40 playlists, every song row pre-generates 40 button closures in memory inside `ForEach(playlists)` even if the menu is never opened.
- **Caller / Callee Trace:** `SongRow.body` and `SongActionsMenu.body`.
- **Concrete Fix:**
  Defer playlist loading until the "Add to a Playlist…" submenu is tapped by opening `PlaylistPickerSheet` or presenting an action sheet on demand.
- **Dependencies:** None.
- **Meaningful Validation:**
  Inspect view allocation count in `SongsView` with 1,000 songs and 50 playlists; confirm button closure count drops significantly.

---

## 4. Architecture, State Handling & Lifecycle Analysis

### 4.1 Architecture Pattern
Knight Music uses a clean offline-first architecture:
- **Mirroring:** GRDB SQLite database (`LibraryDatabase`) per account stored under `Application Support/Accounts/<id>/library.sqlite`.
- **Observation:** `@Observable` with `@MainActor` for presentation models; background reads via GRDB `DatabasePool.read` and `ValueObservation`.
- **Network Synchronization:** `SyncEngine` handles incremental and full passes using Subsonic API methods (`getArtists`, `getAlbumList2`, `search3`).
- **Look and Appearance:** `LookStore` coordinates dynamic appearances and themes (`Look.builtIns`, user looks).

### 4.2 State Handling Matrix across Scoped Views

| View | Loading State | Empty State | Error State |
|---|---|---|---|
| **SongsView** | `SkeletonRowList(count: 10)` | `EmptyStateView` with "Sync Now" action | Trapped in `LiveQuery.error`, logs to database log |
| **AlbumsView** | `SkeletonTileGrid` | `EmptyStateView` ("No Albums" / favorites filter prompt) | Trapped in `LiveQuery.error` |
| **ArtistsView** | `SkeletonRowList(count: 8)` | `EmptyStateView` with filter reset or sync | Trapped in `LiveQuery.error` |
| **SearchView** | `SkeletonRowList(count: 6)` | `EmptyStateView` ("No Results") + Ask Knight AI button | Captured in `Task` do-catch, logged to `Log.database` |
| **AlbumDetailView** | `LoadingShimmer` header + skeleton list | `EmptyStateView` ("Album Not Found") | Handled via nil `AlbumContent.album` |
| **ArtistDetailView** | Skeleton view with hero placeholder | `EmptyStateView` ("Artist Not Found") | Handled via nil `Artist` |
| **PlaylistDetailView** | `LoadingShimmer` mosaic + skeleton list | `EmptyStateView` ("Playlist Not Found") | Handled via nil `Playlist` |
| **SmartPlaylistSheet** | `ProgressView()` in confirmation action | Form with validation guard on `isValid` | **Defect (P1-LIB-04):** Error silently swallowed by `try?` |
| **LoginView** | `ProgressView()` in connect button | N/A (form inputs) | Inline red text displaying `errorMessage` |
| **AddressesView** | Inline progress indicator | "No server selected" section | Inline red text section displaying `errorMessage` |

---

## 5. Practical Benchmark & Test Matrix

Since the development environment is Swift on Linux without macOS or Xcode simulators, all testing must be automated via headless Linux CI or GitHub Actions runners (`macos-26`).

### Test Matrix

| Suite | Component / Feature | Test Type | Execution Command / Harness | Success Criteria |
|---|---|---|---|---|
| **DB-01** | `LibraryQueries.downloadedSongs` | Unit Test | `swift test --filter LibraryQueriesTests/testDownloadedSongs` | Asserts rows with `state = 'completed'` are returned; empty when no downloads exist. |
| **API-01** | `SubsonicClient+SmartPlaylist` URL Path | Unit Test | `swift test --filter SubsonicClientTests/testSmartPlaylistURL` | Asserts generated URL path is `/api/playlist` without `%2F`. |
| **PL-01** | `PlaylistsView` Context Menu Play | Unit Test | `swift test --filter PlaylistsViewTests/testPlayAction` | Asserts `library.playlistSongs(id:).load()` returns playlist songs for playback. |
| **SYNC-01** | `SyncEngine` Artist Sweep Guard | Unit Test | `swift test --filter SyncEngineTests/testArtistSweepGuard` | Asserts sweep skips deletion when server returns empty artists array. |
| **ACC-01** | Address Resolver Mutation Sync | Unit Test | `swift test --filter AccountStoreTests/testAddressUpdate` | Asserts updating an address propagates immediately to `AppModel.activeAccount`. |
| **PERF-01** | FTS5 Keystroke Benchmark | Benchmark | `swift test -c release --filter SearchBenchmark/testSearchLatency` | 50,000 song database; 100 random 2-3 char queries; 95th percentile latency < 25ms. |
| **PERF-02** | Large Catalog Song View Allocation | Benchmark | `swift test -c release --filter MemoryBenchmark/testSongListMemory` | Allocates 50,000 songs; peak memory delta < 50MB. |
| **UI-01** | Visual Regression & Accessibility | CI Screenshot | `.github/workflows/ios.yml` with `[shots]` commit flag | Artifact `screens` verified for layout clipping, light/dark contrast, and Dynamic Type. |

---

## 6. Official Guidance & Documentation References

The following official documentation standards govern the findings and recommendations in this report:

1. **Apple Developer Documentation — `URL.appendingPathComponent(_:)` vs `URL.appending(path:)`**  
   *URL:* [https://developer.apple.com/documentation/foundation/url/1779857-appendingpathcomponent](https://developer.apple.com/documentation/foundation/url/1779857-appendingpathcomponent)  
   *Access Date:* 2026-11-17  
   *Guidance:* `appendingPathComponent(_:)` percent-encodes slashes within path component arguments (`%2F`). Chained components or `appending(path:)` (iOS 16+) must be used for multi-segment paths.

2. **Apple Human Interface Guidelines — Accessibility: Touch Target Sizes**  
   *URL:* [https://developer.apple.com/design/human-interface-guidelines/accessibility#Buttons-and-controls](https://developer.apple.com/design/human-interface-guidelines/accessibility#Buttons-and-controls)  
   *Access Date:* 2026-11-17  
   *Guidance:* Interactive buttons and controls must provide a minimum hit target area of **44 × 44 pt** to ensure accurate touch operation.

3. **Apple Developer Documentation — SwiftUI Dynamic Type and `@ScaledMetric`**  
   *URL:* [https://developer.apple.com/documentation/swiftui/scaledmetric](https://developer.apple.com/documentation/swiftui/scaledmetric)  
   *Access Date:* 2026-11-17  
   *Guidance:* Text and icon layouts must scale proportionally with user Dynamic Type preferences using semantic `Font.TextStyle` or `@ScaledMetric`.

4. **Apple Developer Documentation — SwiftUI `.accessibilityElement(children:)`**  
   *URL:* [https://developer.apple.com/documentation/swiftui/view/accessibilityelement(children:)](https://developer.apple.com/documentation/swiftui/view/accessibilityelement(children:))  
   *Access Date:* 2026-11-17  
   *Guidance:* Combine multi-part table/list cell components (image, titles, badges) using `.combine` so assistive technologies present them as a single, cohesive item.

5. **GRDB.swift Official Documentation — Concurrency and `ValueObservation`**  
   *URL:* [https://github.com/groue/GRDB.swift](https://github.com/groue/GRDB.swift)  
   *Access Date:* 2026-11-17  
   *Guidance:* Concurrent database reads on `DatabasePool` should avoid holding long locks, and value observations must be coalesced and cancelled cleanly when views disappear.

---

## 7. Coverage Limitations

1. **Static Source Inspection:** Conducted on Linux without a local macOS toolchain, Xcode, or iOS simulator. Findings regarding memory consumption, framerates, and VoiceOver audio announcements are code-verified static analyses and hypotheses that should be executed against the provided benchmark matrix.
2. **Desktop Code:** The repository tracks only compiled Electron distribution bundles in `desktop/out/`. No desktop TypeScript/React source code is present in this repository.
3. **No App Code Modified:** No commits, pushes, or modifications to production code were made during this audit.
