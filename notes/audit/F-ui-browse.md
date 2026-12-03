# F - UI audit part 1: browse screens (Shell, Home, Library, Detail, Search, DesignSystem, Interaction)

Method: line-by-line reading of every file in scope plus cross-checks in Core/Library (LibraryRepository, LiveQuery). Nothing was compiled or run (no Mac). No P0 found. Findings below are from reading code; confidence is stated per item.

## Summary

- 0 P0, 1 P1, 9 P2, 8 P3.
- Biggest themes: (1) state that is created but never observed (song menu playlists), (2) per-keystroke / per-row LiveQuery creation that causes skeleton flashes and cache thrash, (3) errors raised from sheets land in a toast that renders beneath the sheet, (4) the whole UI uses fixed-size fonts, so Dynamic Type is not supported, (5) a few fixed-width layouts overflow narrow widths (selection bar), (6) light appearance leftovers (white chips), (7) VoiceOver gaps on icon-only buttons and onTapGesture rows.

## Findings

### [P1] "Add to a Playlist" submenu in every song menu reads a LiveQuery that is never observed
- Where: KnightMusic/UI/Detail/SongActionsMenu.swift:20 (`let playlists = library.playlists()`), :55 (`playlists: playlists.value`), :105-121 (the submenu)
- What happens: `LiveQuery.value` is only kept current while a view runs `.observing(query)` (task(id: ObjectIdentifier(query)) { await query.run() }). SongActionsMenu creates the query and reads `.value` but never observes it. If no other screen is currently observing the same cached key (LibraryRepository.query(key:), LRU of 48), `value` is the initial empty array, so the submenu shows only "New Playlist…" and no existing playlists. When another screen observed the key earlier, the menu shows whatever snapshot it last held (possibly stale after a create/rename/delete). Which behaviour you get depends on tab history and cache eviction, so it looks random. This menu is used by every song row, the mini player context menu and the album/artist/playlist track rows.
- Fix: read the playlists on demand when the menu opens instead of through a LiveQuery. For example make the submenu a small child view `PlaylistSubmenu` with `@State var query` and `.observing(query)`, or better, drop the inline list and keep one item "Add to Playlist…" that sets `ui.playlistPicker = PlaylistPickerRequest(songs: [song])` (PlaylistPickerSheet already lists and observes playlists). The picker route also removes the 5000-playlist Menu problem.
- Confidence: medium-high (LiveQuery semantics confirmed in Core/Library/LiveQuery.swift; a currently observed identical key would mask it).

### [P2] Errors raised while a sheet is up are shown in a toast that renders underneath the sheet
- Where: KnightMusic/UI/Detail/PlaylistPickerSheet.swift:149-160 (`if (try? await library.createPlaylist(...)) != nil`) and :163-179 (add(to:) with an empty catch); KnightMusic/UI/Library/SmartPlaylistSheet.swift:93-103 (`try?`); KnightMusic/UI/Library/PlaylistsView.swift:166-205 (create sheet); toast host KnightMusic/UI/Shell/RootView.swift:116-123 and ShellBannersPresenter
- What happens: LibraryRepository reports the failure (report() -> lastError), RootView turns it into a toast, but the toast overlay lives in the shell and the sheet is presented above it. The user taps Create or Add, nothing visible happens (sheet stays or just closes silently), and the error toast appears behind the sheet or after dismissal. The code in these sheets also drops the error itself (`try?`, empty catch), so the sheet cannot show an inline message or keep its text field state.
- Fix: catch the error in the sheet and show it inline (`@State var errorText` rendered in the form, or an `.alert`), do not dismiss on failure; keep report() for the log. Same for the smart-playlist sheet.
- Confidence: medium-high.

### [P2] Artists search creates a new LiveQuery per keystroke and flashes the skeleton list each time
- Where: KnightMusic/UI/Library/ArtistsView.swift:16 (`library.artists(search: searchText)`), :22 (`if !query.isLoaded { skeleton }`), :82; compare KnightMusic/UI/Library/AlbumsView.swift:7,20-24,81-90 (200 ms debounce + `previousAlbums` fallback)
- What happens: every keystroke yields a different query key (search cache holds 2), a new instance starts with isLoaded false, so the screen swaps the artist list for 8 skeleton rows and back on every character. AlbumsView already solved this with a debounced string and the previous results; ArtistsView and FavoriteArtistsView (which filters in memory, fine) did not. The raw searchText is also not trimmed, so a trailing space changes the key.
- Fix: debounce (`.task(id: searchText) { try? await Task.sleep(for: .milliseconds(200)); debounced = trimmed }`) and keep the previous list while `!query.isLoaded` like AlbumsView, or filter the full artist list in memory as FavoriteArtistsView does.
- Confidence: high.

### [P2] Per-row LiveQueries in Playlists and Genre grids exceed the 48-entry LRU and thrash
- Where: KnightMusic/UI/Library/PlaylistsView.swift:263-290 (PlaylistRowItem creates `library.playlistSongs(id:)` and `.observing(songsQuery)` for each row to render the mosaic/count), KnightMusic/UI/Search/GenreBrowseGrid.swift (per-tile query, 16 tiles); cache in Core/Library/LibraryRepository.swift (~68-107)
- What happens: with more than ~48 distinct keys alive (a library with many playlists, plus the screen's own queries) the LRU evicts queries that are still on screen. On the next body evaluation a new instance is created with isLoaded false, the row flashes its placeholder and a second GRDB observation starts, evicting another one. Each visible row also holds its own ValueObservation (one DB observer per row, each re-reading all songs of the playlist on any change to the playlist tables).
- Fix: fetch playlist summaries (count, duration, first 4 cover art ids) in the single `library.playlists()` query (a join/aggregate in LibraryQueries) and render rows from that; same for genre tiles. If per-row queries stay, raise the cache above the max visible row count or exempt observed queries from eviction.
- Confidence: medium (eviction rule read from the repository; actual count depends on user data).

### [P2] No Dynamic Type support anywhere in the browse UI
- Where: 294 occurrences of `.system(size:)` under KnightMusic/UI; the Theme tokens themselves are fixed (KnightMusic/UI/DesignSystem/Theme.swift:35 `kmTileTitle = Font.system(size: 15)`, :37 `kmRowTitle = Font.system(size: 17)` and the others); only 3 uses of ScaledMetric/dynamicTypeSize/minimumScaleFactor in the whole UI tree
- What happens: text never scales with the user's text size or the larger Accessibility sizes. Fixed 56pt rows, 44pt buttons and one-line limits mean nothing breaks, but low-vision users cannot enlarge anything. Conversely nothing was ever tested at AX sizes, so any switch to scaling needs layout checks (rows with HStack of icon + text + chevron).
- Fix: change the Theme tokens to `Font.system(.body)`, `.subheadline`, etc. (or `.custom(size:relativeTo:)` which keeps the current sizes at default) so all token users scale at once; use `@ScaledMetric` for the 56pt artwork and 44pt buttons; add `ViewThatFits`/`dynamicTypeSize(...DynamicTypeSize.accessibility2)` caps on dense bars (SongSelectionBar, SearchFilterBar chips, mini player).
- Confidence: high (finding itself); effort is large.

### [P2] Selection action bar is wider than an iPhone screen
- Where: KnightMusic/UI/DesignSystem/SongSelection.swift:104-143 (7 buttons, each `.frame(width: 44, height: 44)`, `HStack(spacing: 10)`, `.padding(.horizontal, Theme.margin)` where margin = 16)
- What happens: required width = 7*44 + 6*10 = 368pt plus 32pt margins = 400pt. Wider than iPhone 16/17 (393), iPhone SE/mini/13 mini (375/360), iPad Split View compact (320-375) and Slide Over. The row is centered and overflows both edges, so the first and last buttons (Select All and Love) are clipped or sit under the screen edge and rounded corners.
- Fix: wrap the buttons in a horizontal `ScrollView` with `.scrollBounceBehavior(.basedOnSize)`, or reduce to 5 primary buttons plus a `Menu` ("More") for Download/Love/Add to Playlist, or use `ViewThatFits` with a compact variant.
- Confidence: high (arithmetic from the literal constants).

### [P2] Detail views ignore the loading state and show empty states or duplicate row ids while loading/reordering
- Where: KnightMusic/UI/Detail/PlaylistDetailView.swift:42 (never reads `songsQuery.isLoaded`), :68 (`id: "\($0)-\(songs[$0].id)"`), :94-113 (onMove/onDelete) 
- What happens: (a) until the first GRDB delivery the playlist shows the "empty playlist" state for a moment instead of a skeleton (visible on large playlists and on cold open). (b) The row identity includes the index, so every move/delete changes the identity of every row after the edit point: rows are torn down and recreated, the move animation is lost, scroll position can jump, and any per-row state (swipe, selection) is reset.
- Fix: gate on `songsQuery.isLoaded` (skeleton rows) and use a stable identity: playlist entries need an entry id or occurrence number (`"\(song.id)#\(occurrence)"` computed once) instead of the index.
- Confidence: medium-high.

### [P2] Unselected search scope chips are invisible in light appearance and have no selected trait
- Where: KnightMusic/UI/Search/SearchFilterBar.swift:54 (`Capsule().fill(Color.white.opacity(0.1))`), :46 (`Color.white` text on the selected chip is fine), no `.accessibilityAddTraits(.isSelected)` on the Button at :41-59
- What happens: with Look.appearance = light the unselected chip is 10 percent white on a white background, so the chips look like bare text with no tap target. VoiceOver cannot tell which scope is active.
- Fix: use `Theme.fill`/`Color(.tertiarySystemFill)` (adaptive) for the unselected background, add `.accessibilityAddTraits(selected ? .isSelected : [])`. Better on iOS 26: `.buttonStyle(.glass)` for the chips inside a `GlassEffectContainer` per CLAUDE.md.
- Confidence: high.

### [P2] Album download ring button is unlabeled and cancels the whole album download on one tap
- Where: KnightMusic/UI/Detail/AlbumDetailView.swift:346-359 (Button with only a ZStack of two Circles, no label, no confirmation); the other branches of the same toolbar build (:306-426) have labels via Label
- What happens: VoiceOver reads "button" with no name; sighted users tapping the progress ring (it looks like a progress indicator, not a button) cancel every in-flight track of the album with no confirmation. Hit target is 18pt.
- Fix: `.accessibilityLabel("Cancel Album Download")`, `.accessibilityValue(progress.formatted(.percent))`, wrap the ring in a 44pt frame, and confirm with a `confirmationDialog` or turn it into a Menu with "Cancel Download".
- Confidence: high.

### [P2] Destructive and long-running actions on rows have no confirmation or undo
- Where: KnightMusic/UI/DesignSystem/SongSwipeActions.swift:57-62 ("Remove Download" with `role: .destructive`, runs `downloads.delete` immediately), SongActionsMenu.swift:123-128 (same), KnightMusic/UI/Detail/PlaylistDetailView.swift:94-113 (swipe delete with no undo)
- What happens: one tap deletes an offline copy that may take minutes on mobile data to restore; swipe-removing a song from a playlist is immediate and the server write is not undoable from the UI.
- Fix: for downloads, confirm only when the song is the current/next queue item or on cellular; for playlist removal show a toast with an "Undo" action (ui.showToast already supports `actionTitle`).
- Confidence: low-medium (UX judgement).

### [P3] Alphabet sections put accented and non-Latin names under "#"
- Where: KnightMusic/UI/Library/LibraryComponents.swift:35-43 (`normalizeLetter`: only Unicode scalars 65...90 qualify)
- What happens: "Édith Piaf", "Çelik", "Östen" and every Arabic-script artist go under "#". For a French/Darija library this is a large "#" bucket and the index letters (E, C, O) look like they are missing items.
- Fix: fold first: `text.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: .current)` then test A-Z; keep "#" for digits/symbols/non-Latin.
- Confidence: high.

### [P3] A-Z jump logic assumes ascending sections (broken in Albums descending mode)
- Where: KnightMusic/UI/Library/LibraryComponents.swift:52-61 (`sections.first(where: { $0.letter > letter })`), KnightMusic/UI/Library/AlbumsView.swift:23 (sections reversed when `descending`), :180-183 (`refine` also reverses items)
- What happens: when the target letter has no section, the fallback picks the first section with a greater letter; in a reversed list that is the Z end, so tapping a missing letter jumps to the opposite end. The scrubber itself still shows # A...Z while the list reads Z...#.
- Fix: pass the sections' direction (or sort comparison) into scrollToLetter, and reverse the scrubber letters when `descending`.
- Confidence: high.

### [P3] Rows implemented with onTapGesture are not buttons for VoiceOver, Switch Control or pointer
- Where: KnightMusic/UI/Library/RadioStationsView.swift:64, KnightMusic/UI/Library/SongsView.swift:81, KnightMusic/UI/Library/SongListView.swift:77, KnightMusic/UI/DesignSystem/MiscComponents.swift:19 (MiniPlayerView.swift:45 has an extra accessibilityAction, fine)
- What happens: no button trait, no pressed highlight, no keyboard activation on iPad hardware keyboards. VoiceOver users hear the row as static text unless a combined element adds the trait.
- Fix: use `Button { ... } label: { row }.buttonStyle(.plain)` (keeps swipe actions and context menus working in List) or at least `.accessibilityAddTraits(.isButton)`.
- Confidence: high.

### [P3] Artists / Favorite Artists rows use the hidden-NavigationLink-in-a-ZStack trick
- Where: KnightMusic/UI/Library/ArtistsView.swift:109-117 and KnightMusic/UI/Library/FavoriteArtistsView.swift:88-96
- What happens: an invisible link (`EmptyView` at opacity 0) sits behind the row. VoiceOver exposes an extra empty "button" element per row, the List does not draw the standard disclosure highlight state correctly, and with Dynamic Type the invisible link keeps its own size.
- Fix: `NavigationLink(value: Route.artist(artist.id)) { ArtistRow(artist: artist) }` and let List supply the chevron (or keep ArtistRow's own chevron and hide the system one with `.listRowInsets` plus `.navigationLinkIndicatorVisibility(.hidden)` on iOS 26).
- Confidence: medium.

### [P3] Alphabet scrubber is not usable with VoiceOver beyond one step and drops letters on short screens
- Where: KnightMusic/UI/DesignSystem/AlphabetIndexScrubber.swift:48-55 (adjustable action without `accessibilityValue`), :19-20 (`compact = slot < 14`: alternate letters become 4pt dots), :26 (fixed 11pt font), :46 (24pt width)
- What happens: VoiceOver says only "Index" with no current letter; iPhone landscape (about 300pt of list height for 27 slots) renders half the letters as dots, which cannot be targeted by letter; the 24pt column overlaps the trailing 24pt of every row (chevrons are not tappable there; expected, but also overlaps row swipe actions on the trailing edge in RTL).
- Fix: add `.accessibilityValue(current ?? "")`; in compact height show a floating letter bubble while dragging; flip placement for `layoutDirection == .rightToLeft`.
- Confidence: medium.

### [P3] Hard-coded white/black colors that ignore the light appearance
- Where: KnightMusic/UI/Shell/TransfersIndicator.swift:74 (ring track `Color.white.opacity(0.18)` on a glass pill, almost invisible in light), KnightMusic/UI/Search/SearchFilterBar.swift:54 (see above), KnightMusic/UI/Home/HomeShelves.swift:22,137, KnightMusic/UI/Search/SearchView.swift:164, KnightMusic/UI/Detail/ArtistDetailView.swift:179, KnightMusic/UI/Search/GenreBrowseGrid.swift:52, KnightMusic/UI/Library/ReplayView.swift:344-346
- What happens: the SearchFilterBar and TransfersIndicator cases are real light-mode bugs. The others sit on artwork, accent fills or gradients, where white is intentional; I did not verify contrast against every artwork.
- Fix: TransfersIndicator ring track -> `Theme.label.opacity(0.18)` (as AlbumDetailView:350 does). For the others add a dark scrim gradient under the text so contrast is guaranteed on bright covers.
- Confidence: medium.

### [P3] Pending-route navigation uses a fixed 450 ms sleep and can push under a presented sheet
- Where: KnightMusic/UI/Shell/RootView.swift:125-138
- What happens: after dismissing the player the code waits 450 ms and then pushes. If the zoom dismissal takes longer (Reduce Motion, heavy frame load) the push happens on a stack that is still covered; the task is not cancelled when a second route arrives, so two navigations can interleave. Routes triggered while the recognition sheet, playlist picker or song info sheet is up push onto the stack behind the sheet.
- Fix: dismiss the presented sheet first (or queue the route until `ui.isPlayerPresented == false` and no sheet is active) using `onDismiss`/`.onChange(of: ui.isPlayerPresented)`; store the task and cancel it on a new route.
- Confidence: low-medium.

### [P3] Swipe "Love" on a song row and similar row actions ignore a failed result visually
- Where: KnightMusic/UI/DesignSystem/SongSwipeActions.swift:50, KnightMusic/UI/Detail/SongActionsMenu.swift:152,162,176, KnightMusic/UI/DesignSystem/SongSelection.swift:138
- What happens: `try?` discards the error here, but LibraryRepository rolls back the optimistic change and reports through lastError, so the user does see a toast. The remaining issue is only that SongSelectionBar's Love loop stops at the first failure with no summary and the selection has already ended.
- Fix: keep the selection until the loop finishes, then toast "Loved N of M".
- Confidence: medium.

## Missing / should exist

- A single "Add to Playlist" path that does not depend on an unobserved query (see P1).
- Inline error presentation inside sheets (playlist picker, smart playlist, create-playlist) and a toast layer that sits above sheets.
- Dynamic Type: scaling Theme tokens plus AX-size layout variants for rows, tiles and the chip bar.
- A narrow-width / Split View layout for SongSelectionBar and the search chip bar.
- Undo for playlist song removal and a confirmation for removing downloads.
- VoiceOver values for the alphabet index, download progress rings and the transfers pill.
- Debounce in every searchable list (Artists, Genres, Playlists) like AlbumsView.
- Diacritic-insensitive sectioning for non-English libraries.

## Checked and fine

- ReplayView: loading, empty and rank badge states are consistent (the black 0.6 badge is on artwork on purpose).
- Optimistic star and rating paths: LibraryRepository rolls back and calls report(), so the `try?` call sites still surface errors via the shell toast (outside sheets).
- Playlist mutations (create, rename, delete, duplicate, add with notOwner pre-check, remove/move with rollback) all report and rethrow in LibraryRepository.
- AlbumsView debounce, previous-results fallback and favorites/descending refine (items and sections stay consistent).
- AdaptiveAlbumGrid: adaptive minimum by size class and LookStore density; reflows on size-class change at runtime.
- ShelfSection: snapping, contentMargins and prefetch in onAppear are correct; header chevron only when tappable.
- SectionHeader: `.isHeader` trait present; LetterHeader likewise.
- AlbumTile: one-line title/subtitle, hidden subtitle keeps equal heights, drag only for real albums, combined accessibility element.
- SongSwipeActions: trailing swipes are disabled where the list owns `.onDelete`, so no conflict with system delete.
- LibraryDragItem UTType is declared (project.yml:90-91 UTExportedTypeDeclarations matches LibraryDragItem.swift:7).
- TransfersIndicator and TransfersSheet: task ids cover account switches, stale fetch results are dropped after activation changes, issues list and retry actions are wired, Done button placement is correct for sheets.
- AnimatedArtworkView: observation invalidated and player torn down in dismantleUIView, muted, no display-sleep prevention, paused when off-screen or inactive, never touches the audio session.
- RootView: toast timer cancellation via task(id: toastID), recognition follow-up handling in onDismiss, player/library lastError forwarding are all correct; fullScreenCover plus zoom transition source id match the mini player.
- PlaylistsView create sheet detents (`.height(200)`) are fine on iPhone; iPad presents it as a form sheet.
- SongInfoView and TransfersSheet detents ([.medium, .large]) behave on iPad (centered form sheet).
- ArtistDetailView, GenreDetailView, AlbumDetailView: navigation uses value-based routes, so rotation and size-class changes keep the stack (state lives in TabNavigationModel).
