# G - UI: Player, Settings, Onboarding, CarPlay, Customization (read-only audit)

Scope: KnightMusic/UI/Player, UI/Settings (+Customize), UI/Onboarding, CarPlay, Core/Customization. Method: line-by-line reading only (no Mac, no build, no run). Nothing in the repo was changed except this file.
Caveat: part of my first-pass notes (player files) was lost to a context reset, so the player files were re-read for this report; the Settings files AboutView, DiagnosticsView, ServerInfoFetcher, ServerStatusView, EqualizerView, AppIconView, HomeLayoutView, LookPreviewCard and the second half of CustomizeView were only skimmed or not read, and are not in "Checked and fine".

Totals: 3 x P1, 14 x P2, 15 x P3. Biggest themes: (1) gesture state kept in @State that never resets on cancel (scrubber, volume, skip-swipe); (2) destructive or stuck account flows in Settings > Servers; (3) CarPlay observation tasks that outlive their templates plus a few half-working CarPlay screens; (4) the full player has no scroll/adaptive fallback, so short iPad windows, Stage Manager and Dynamic Type overflow; (5) accessibility gaps (auto-hide controls, state-less toggles).

---

## Findings

### [P1] Swipe-to-delete a server in Manage Servers wipes its local library and downloads with no confirmation
- Where: UI/Settings/ServersView.swift:52-57 (`.onDelete { ... app.removeAccount(id: account.id) }`), App/AppModel.swift:389-408 (`LibraryDatabase.deleteFiles(for: id)` + `accounts.remove(id)`), Core/Library/LibraryDatabase.deleteFiles (removes the whole account directory).
- What happens: one accidental full swipe on a server row deletes the account, its Keychain password, the GRDB mirror and every downloaded song of that account (offline-first app: downloads can be tens of GB and cannot be re-fetched on the road). Log Out in SettingsView has a confirmationDialog; this path has none and has no undo.
- Fix: replace .onDelete with a swipeAction/contextMenu Button(role: .destructive) that sets a `pendingRemoval` account, and show a confirmationDialog stating "Removes N downloads (X GB) from this device". Disable full-swipe (`allowsFullSwipe: false`). Optionally move the directory to a trash folder and purge on next launch to allow undo.
- Confidence: high.

### [P1] AutoMixPreviewSheet can trap on duplicate ids
- Where: UI/Player/AutoMixPreviewSheet.swift:169 `let order = Dictionary(uniqueKeysWithValues: ids.enumerated().map { ($1, $0) })` in loadMatches(for:).
- What happens: `ids` comes straight from `player.autoMixMatches(after:)` (server planner). If the same song id appears twice, Swift traps at runtime ("Duplicate values for key") and the app crashes when the user opens the AutoMix card. Line 157 in the same file already uses `uniquingKeysWith`, i.e. the risk was known there but not here.
- Fix: `Dictionary(ids.enumerated().map { ($1, $0) }, uniquingKeysWith: { first, _ in first })` (or dedupe `ids` with an ordered Set first).
- Confidence: medium (depends on the server ever returning a duplicate; the fix is trivial regardless).

### [P1] Scrubber (and volume, skip-swipe) keep drag state in @State that is never reset when the gesture is cancelled
- Where: UI/Player/PlayerScrubberView.swift:12-17, 132-171 (`DragGesture(minimumDistance: 0)` with `@State isDragging/scrubTime`; reset only in `.onEnded`, `player.beginScrubbing()` at :143, `endScrubbing` at :167). Same pattern: PlayerVolumeRow.swift:57-58, 78-89; PlayerArtworkStage.swift:84-119 (SkipSwipeModifier `dragX`).
- What happens: SwiftUI does not call `onEnded` when a gesture is cancelled (system gesture such as Control Center / app switcher swipe mid-drag, incoming call, notification banner pull, the fullScreenCover's interactive dismiss stealing the touch because the scrubber starts with minimumDistance 0). Result: scrubber stays at 10pt "dragging" height, label shows "Hi-Speed Scrubbing" forever and, worse, `PlayerEngine.isScrubbing` stays true so the engine stops overwriting `currentTime` (PlayerEngine.swift:470-475): the time label and bar freeze while audio keeps playing, until the next full scrub. Volume row stays thick; the artwork stays rotated/offset after a cancelled swipe.
- Fix: use `@GestureState` for the transient bits (it resets automatically) and call `player.endScrubbing` from `.onChange(of: isDragging)`/`.onDisappear`/scenePhase change as a safety net; or drive the scrubber with a `Slider`-like UIKit control. At minimum add `.onDisappear { if isDragging { player.endScrubbing(at: scrubTime) } }`. Also lower interference with the zoom-dismiss gesture by using `.gesture(..., including: .all)` plus a small `minimumDistance` (e.g. 2).
- Confidence: medium-high for the SwiftUI cancel behaviour; real-world frequency is low but the failure is sticky.

### [P2] Lyrics load has no cancellation guard: a slow previous song can overwrite the current song's lyrics
- Where: UI/Player/LyricsView.swift:123-132 (`.task(id: song.id) { ... lyricsList = ... await ...; rebuildLyricsState(); isLoading = false }`), Core/Library/LibraryRepository.swift:252 (`lyrics(songId:)` swallows errors and returns `[]`).
- What happens: skip from song A (lyrics not cached, slow server) to B (cached). B's task finishes first and shows B's lyrics; A's task then completes (cancellation is not honored because lyrics(songId:) catches the error and returns normally) and assigns A's lyrics (or an empty list) to B, so B shows the wrong lyrics or "No lyrics available" until the next song change. Synced offsets (stored per song id) then also look wrong.
- Fix: after the await add `guard !Task.isCancelled, song.id == currentID else { return }` (compare to the id captured at task start), and make `lyrics(songId:)` rethrow `CancellationError` / check `Task.isCancelled` before writing the "none" result to the cache (a cancelled request must not be cached as "no lyrics" for a week).
- Confidence: high for the missing guard; medium for the cache poisoning (not verified in getLyricsBySongId).

### [P2] Compact-landscape player: controls are only faded (opacity 0), so they stay tappable while lyrics hide them
- Where: UI/Player/FullPlayerView.swift:379 `.opacity(controlsHidden ? 0 : 1)` (compareable portrait layout removes the controls, :177).
- What happens: after 4 s of lyrics playback the right column becomes invisible but every button remains hit-testable. A tap meant to "reveal controls" lands on an invisible Next, Repeat, Dismiss or Sleep button (the reveal tap is a simultaneousGesture, so both fire). Also the lyrics column does not use the freed width.
- Fix: `.allowsHitTesting(!controlsHidden)` and `.accessibilityHidden(controlsHidden)` on that column, or branch with a transition like the portrait layout.
- Confidence: high.

### [P2] Auto-hide of player controls removes them for VoiceOver / Switch Control users
- Where: UI/Player/FullPlayerView.swift:114-141 (autoHideControls, no accessibility check), :164-193 (controls removed from the tree); no `isVoiceOverRunning`/`isSwitchControlRunning` anywhere in UI/Player (grep).
- What happens: while Lyrics are open and music plays, after 4 s the scrubber, transport and bottom bar vanish from the accessibility tree. A VoiceOver user cannot pause, skip or leave the lyrics panel; focus jumps. Only a visual tap (`revealControls`) brings them back and VoiceOver activation of lyric lines does not necessarily trigger it.
- Fix: skip auto-hide when `UIAccessibility.isVoiceOverRunning || isSwitchControlRunning` (observe `UIAccessibility.voiceOverStatusDidChangeNotification`), or when `accessibilityReduceMotion`; also give the lyrics panel an accessibility action "Show Controls".
- Confidence: high.

### [P2] Full player has no adaptive fallback: short iPad windows, Stage Manager and large Dynamic Type overflow
- Where: UI/Player/FullPlayerView.swift:50-66 (layout by `hSizeClass == .regular` and `width > height`), 260-333 (regularLayout / regularControls with fixed spacing 24/36 and a 50%-height artwork), all fixed `.system(size:)` fonts in UI/Player/* (no `ScaledMetric`, no ScrollView).
- What happens: iPad portrait with a window around 700 pt high: artwork is up to 0.5*height (350 pt) while regularControls needs roughly 380-420 pt plus spacing 36 and the grabber, so the VStack overflows: the artwork overlaps the grabber and the bottom bar is clipped (nothing scrolls). The same applies to an iPhone Pro Max in landscape, which reports a regular horizontal size class: the iPad "regularLayout" is chosen in about 390 pt of height with ~24 pt spacings, so title, scrubber, transport, volume and bottom bar do not fit. With Dynamic Type nothing grows (fixed fonts), so accessibility sizes are ignored rather than overflowing, which is a separate P3.
- Fix: decide the layout from the actual size (`geo.size.height < 600` => compact landscape layout), wrap `regularControls` in `ViewThatFits(in: .vertical)` falling back to a ScrollView or a layout that shrinks the artwork (`min(side, available - controlsHeight)`), and measure controls height with a preference key.
- Confidence: medium (layout math estimated from the code, not rendered; the iPhone Max landscape size-class claim is from memory of UIKit behaviour).

### [P2] Queue rows show a drag handle that does nothing until "Reorder" is toggled
- Where: UI/Player/QueueView.swift:302-306 (`if !isReordering { Image(systemName: "line.3.horizontal") ... }`), :94 (`editMode` is only active while `isReordering`); header comment says "always-on drag handles".
- What happens: the always visible grip icon looks draggable; users drag it, the list scrolls instead (editMode inactive, onMove ignored). Reordering needs the separate Reorder button, which is easy to miss. Also, while `isReordering` the whole List (History/Now Playing sections too) is in edit mode, so the delete controls appear on rows.
- Fix: either make the handle real (`.onMove` works with `editMode = .active` permanently on the upcoming ForEach only, using a custom `.draggable`/`.dropDestination`), or remove the fake icon and keep the Reorder button.
- Confidence: high.

### [P2] Stream cache limit pickers disagree between the player sheet and Storage settings
- Where: UI/Player/PlaybackSettingsSheet.swift:121-126 (512/1024/2048/**4096**) vs UI/Settings/StorageView.swift:20-26, 70-74 (512/1024/2048/**5120/10240**).
- What happens: picking 5 GB or 10 GB in Storage leaves the player sheet's Picker with a selection that has no matching tag (blank value, SwiftUI "selection not found" warning, and the next tap silently rewrites the limit); picking 4 GB in the sheet blanks the Storage picker.
- Fix: one shared `StreamCacheLimit` option list used by both pickers (and clamp/round a stored legacy value to the nearest option).
- Confidence: high.

### [P2] Add Server sheet reuses LoginView, which never dismisses
- Where: UI/Settings/ServersView.swift:202-204 (`.sheet(isPresented: $showingAddServerSheet) { LoginView() }`), UI/Onboarding/LoginView.swift (no `dismiss`, no cancel button), App/AppModel.swift:320-369 (login adds the account and makes it active; nothing closes sheets).
- What happens: the user adds a second server, login succeeds and the app switches to it, but the sheet stays up showing the same filled login form (it is pre-filled from KnightDefaults). There is no Cancel/close control either, so the only exit is swiping the sheet away. Pressing Connect again creates a duplicate account.
- Fix: give LoginView an `onFinish` closure / `@Environment(\.dismiss)` plus a Cancel toolbar button when presented as a sheet; dismiss on success; block duplicates (same name+username+first address) in `app.login`.
- Confidence: high (no dismiss call found in the files read).

### [P2] Deleting every address of the active server leaves it permanently unreachable
- Where: UI/Settings/AddressesView.swift:123-131 (`account.addresses.remove(atOffsets:)` then `reresolveAddress()`), App/AppModel.swift (`reresolveAddress` returns nil when there are no addresses).
- What happens: the last address can be swiped away; the account is saved with `addresses == []`, the client becomes nil, the library shows nothing and the sync fails, with no error message. Offline-first UI keeps showing the mirror, so the user may not notice until playback of non-downloaded songs fails.
- Fix: refuse removal of the last address (disable delete when count == 1 and show a footer/alert), and surface an "No server address" banner if it ever happens.
- Confidence: high.

### [P2] CarPlay: observation loops and LiveQuery tasks of detail templates are not stopped on disconnect
- Where: CarPlay/CarPlayCoordinator.swift:66-90 (`disconnect()` calls `disappearanceHandlers.removeAll()` at :84 instead of running them), :115 (`showTabBar()` replaces the root without calling `stop()` on the old tab controllers), CarPlay/CarPlayDetailTemplates.swift (every `make*` factory registers `coordinator.trackDisappearance(of:) { isObserving = false; queryTask?.cancel() }` and its `rebuild` closure captures `coordinator` strongly).
- What happens: when the phone is unplugged or the session/active account changes while a detail template (artist, album, playlist, letter list...) is on the stack, the cleanup handlers are dropped unexecuted. The `withObservationTracking` re-arming loops and GRDB live-query tasks keep running (and keep rebuilding CarPlay templates that no longer exist) for the rest of the process; each reconnect adds another set. Memory/CPU grow and stale templates can receive `updateSections` after the interface controller is gone.
- Fix: in `disconnect()` and before `showTabBar()` run `disappearanceHandlers.values.forEach { $0() }` before clearing; make `rebuild` capture `[weak coordinator]`; give each tab controller an explicit `stop()` and call it on session revision change.
- Confidence: medium-high (read of the code paths; not run).

### [P2] CarPlay Listen Now "Recently Played" row never refreshes
- Where: CarPlay/CarPlayItemFactory.swift:129-150 (`areSectionsEqual`; image rows compared only by `userInfo` and `text`, :146 `if id1 != id2 || row1.text != row2.text`), CarPlay/CarPlayListenNowTab.swift ~393-434 (row with fixed userInfo "recently-played-row"), :239 (`areSectionsEqual` gate before `updateSections`).
- What happens: the Recently Played image row (the element that holds the album artworks) has constant text and a constant userInfo id, so the diff always says "equal" and `updateSections` is skipped: after playing new albums the row keeps showing the old covers until the template is rebuilt (reconnect).
- Fix: include the row's `elements` identity (the album ids joined) in userInfo, or compare `row.elements.map(\.text)`/`images`.
- Confidence: high.

### [P2] CarPlay Library "Songs" row actually lists only favourite songs
- Where: CarPlay/CarPlayLibraryTab.swift:64 (`CPListItem(text: "Songs" ...)`) and :279-284 (`pushSongs()` loads `coordinator.library.favoriteSongs()` and titles the template "Songs").
- What happens: a driver opening Library > Songs gets only starred songs (empty state if there are none) instead of the library; the label is wrong or the feature is half implemented.
- Fix: either rename to "Favorites" (and add the real song list with A-Z sections limited by `CPListTemplate.maximumItemCount`), or query all songs.
- Confidence: medium-high (title/source mismatch is clear; intent unknown).

### [P2] CarPlay depth guard is checked before the awaits, not at push time
- Where: CarPlay/CarPlayLibraryTab.swift:101, 191, 280, 347, 381 (`guard coordinator.canPush` then `Task { await library... ; pushTemplate }`), CarPlay/CarPlayCoordinator.swift:38 (`canPush` = templates.count < 4).
- What happens: two quick taps (or a tap while a previous push is still loading) both pass the guard and the later push happens when the stack is already at the CarPlay template-depth limit (5); depending on iOS version that is a failed push with an error in the completion handler or an NSException ("template stack too deep"), and in the best case the spinner row does nothing.
- Fix: re-check `canPush` immediately before `pushTemplate` and set a `isPushing` flag during the load; handle the completion error with `Log`.
- Confidence: medium (stack-depth behaviour is documented but varies by iOS version).

### [P2] Player toggles do not expose their state to VoiceOver
- Where: UI/Player/PlayerTransportBar.swift:24-34 (Shuffle) and :109-119 (Repeat): image-only buttons with no accessibilityLabel/value/selected trait (VoiceOver reads "shuffle" and "repeat 1"), UI/Player/PlayerBottomBar.swift:74-105 (Lyrics and Queue toggles use accent colour only, no `.isSelected`), :136-152 (sleep timer: remaining time and active state not announced).
- What happens: blind users cannot tell whether shuffle/repeat/lyrics/queue/sleep timer are on; accent colour is also the only visual cue for people who cannot distinguish the red.
- Fix: `.accessibilityLabel("Shuffle").accessibilityValue(on ? "On" : "Off")`, repeat value "Off/All/One", `.accessibilityAddTraits(isOn ? .isSelected : [])`, sleep timer value from `remaining`. QueueView.queueToggle already does the selected trait; reuse that pattern.
- Confidence: high.

### [P2] Volume control may silently do nothing when the hidden MPVolumeView has no slider yet
- Where: UI/Player/PlayerVolumeRow.swift:36-51 (`makeUIView` reads `view.subviews...UISlider` immediately; `updateUIView` retries only on a view update).
- What happens: MPVolumeView builds its slider lazily (after layout). If the slider is nil at `makeUIView` and no SwiftUI update happens afterwards, `controller.slider` stays nil; dragging the bar changes the displayed fill only (`volume = clamped`), but the system volume does not change, and the fill snaps back on the next KVO tick.
- Fix: resolve the slider lazily in `set(_:)` (`mpView.subviews` search at call time, keep a weak ref to the MPVolumeView) or subclass MPVolumeView and expose the slider after `layoutSubviews`.
- Confidence: medium-low (depends on iOS 26 MPVolumeView timing; not verifiable by reading).

### [P3] Rating is optimistic and never reverted on failure; the star can disagree with the server
- Where: UI/Player/FullPlayerView.swift:36-46 (`currentRating = newRating` before `library.setRating`; the catch only shows a toast).
- Fix: store the previous rating and restore it in the catch; also re-read from `library` instead of the queue's `Song` snapshot (`song.userRating` at :99) so returning to a song shows the latest rating.
- Confidence: high for the revert; low for the snapshot staleness (not verified).

### [P3] Sleep timer presets differ between the two entry points
- Where: UI/Player/PlayerTransportBar.swift:76 (`[15, 30, 45, 60]`, long-press on play) vs UI/Player/PlayerBottomBar.swift:116 (`SleepTimer.presetMinutes` = 5, 10, 15, 30, 45, 60).
- Fix: use `SleepTimer.presetMinutes` in both; show the remaining time and "Turn Off" only when active in the long-press dialog as well.
- Confidence: high.

### [P3] Legibility veil is a hand-made frosted panel, which CLAUDE.md forbids
- Where: UI/Player/FullPlayerView.swift:79-84 (`Rectangle().fill(.ultraThinMaterial).overlay(Color.black.opacity(0.45))`).
- Fix: it is a content-legibility scrim, not glass, so keep it, but prefer a plain gradient/blur-free dim (`Color.black.opacity(0.55)`) so the animated background isn't blurred twice and costs less GPU; or document the exception.
- Confidence: medium (policy interpretation).

### [P3] Fixed-size fonts throughout the player and sheets ignore Dynamic Type
- Where: `.font(.system(size:))` in PlayerScrubberView, PlayerTransportBar, PlayerBottomBar, PlayerSongHeader, QueueView, LyricsView (lyrics size comes from Look.lyricsScale only), LoginView, DiscordSettingsView snippets.
- Fix: use `@ScaledMetric` or text styles (`.font(.title3.weight(.bold))`) for text, keep icon sizes fixed; the player is a dark always-on view so only text needs to scale.
- Confidence: high.

### [P3] The animated artwork clip can be decoded twice (background + artwork stage) and is looked up twice
- Where: UI/Player/FullPlayerView.swift:97-113 and UI/Player/PlayerBackgroundView.swift:57-74 each call `artworkService.animatedArtwork(for:)` and keep their own state; on iPad and compact landscape the background plays the square clip full-bleed (`isTall: false`) while PlayerArtworkStage plays the same clip (:267, :280, :345).
- What happens: two AVPlayerLayers/AVPlayerLoopers for the same MP4 (battery/thermal), and the two views can show different states for a moment (stage has video while the background is still the palette).
- Fix: load once in FullPlayerView and pass `animatedArtwork` to PlayerBackgroundView; skip the background video when the stage shows it.
- Confidence: medium.

### [P3] Long-press and swipe shortcuts are undiscoverable on iPhone (`.help` does nothing there)
- Where: PlayerTransportBar.swift:51-52, 71-72, 100-101 (long-press for +/-30 s and sleep timer), PlayerSongHeader.swift:36-37, 51-52, PlayerArtworkStage.swift:120, ArtworkLoveGesture.swift:23, LyricsView.swift:197.
- Fix: surface them as contextMenu/accessibility actions (already partially there), a first-run tip (TipKit) or an entry in the ••• menu ("Skip Back 30 s", "Sleep Timer").
- Confidence: high.

### [P3] Lyrics timeline: out-of-order timestamps leave `startTimes` unsorted, and unsynced lines in a synced list do nothing on tap
- Where: UI/Player/LyricsTimeline.swift:57-64 (`lastStart` is tracked but the returned value is the raw `start`, so a line with an earlier stamp breaks the binary search), UI/Player/LyricsView.swift:284 and :309 (`guard let start = line.start else { return }`, no feedback).
- Fix: return `max(lastStart, start) - offset`; for lines without a start disable the button and drop the `.isButton` trait.
- Confidence: medium (malformed LRC only).

### [P3] Lyrics a11y/motion: active line has no trait, karaoke/blur ignore Reduce Motion
- Where: LyricsView.swift:163-201 (no `.isSelected` on the active line), :182-187 (scale/blur/glow animations without `accessibilityReduceMotion`).
- Fix: add `.accessibilityAddTraits(isActive ? .isSelected : [])` and skip the blur/scale animation when Reduce Motion is on.
- Confidence: high.

### [P3] Discord token is written to the Keychain (and a backup-changed notification is posted) on every keystroke
- Where: UI/Settings/DiscordSettingsView.swift:202-204 (`.onChange(of: tokenInput) { settings.token = newValue }`) and Core/Discord/DiscordSettings.swift:42-54 (Keychain write + `.knightBackupContentChanged` in `didSet`); the Test & Connect button repeats the same assignment (:97).
- Fix: commit the token on "Test & Connect"/field submit only; debounce the backup notification. Also the gateway `.error(message)` badge is `lineLimit(1)` (:238) and truncates the reason; allow 2-3 lines.
- Confidence: high.

### [P3] BackupSection and Updates footer messages
- Where: UI/Settings/BackupSection.swift:66 (`lineLimit(1)` on a failure string hides the cause), UI/Settings/UpdatesSection.swift:7, 15, 46, 56 (`message` is set but never cleared, so "SideStore isn't installed" stays as the footer forever, even after the user installs it and taps again successfully).
- Fix: allow multi-line, clear `message` at the start of each action.
- Confidence: high.

### [P3] StorageView does synchronous disk work on the main actor
- Where: UI/Settings/StorageView.swift:207-217 and 224-235 (`calculateFolderSize` walks the AnimatedArtwork folder, `DataCache(name:)` + `totalSize` are opened on every `refreshSizes()`), also in the delete callbacks (:151, :165, :181).
- Fix: compute sizes in a detached task (`Task.detached`), publish results, and keep one DataCache instance.
- Confidence: medium (animated artwork folder can hold thousands of files).

### [P3] Customization: deleting a look leaves schedule references dangling; swatches read as hex codes
- Where: Core/Customization/LookStore.swift:168-174 (`delete` does not touch `dayLookId/nightLookId`), UI/Settings/Customize/ScheduleSection.swift:28-36 (Picker with a selection that no longer exists shows blank), CustomizeView.swift:128 (`.accessibilityLabel(hex)`).
- Fix: on delete, repoint schedule ids to a built-in; give swatches names ("Knight Red").
- Confidence: medium.

### [P3] DuplicateSongsView resets the selection after a failed removal; pre-selects every non-best copy
- Where: UI/Settings/DuplicateSongsView.swift:387-391 (`load()` always recomputes `selected`), :403 (`library.lastError = nil` clears a shared error), :393-409.
- Fix: keep the user's selection on failure (intersect with the new groups); do not clear a shared error state.
- Confidence: medium.

### [P3] CarPlay minor issues
- Up Next builds list items for the whole queue (CarPlay/CarPlayNowPlaying.swift:64-103) even though CarPlay shows at most `CPListTemplate.maximumItemCount`; the "current item" row calls `skip(to: currentIndex ?? 0)` (:80) which restarts the current track when tapped.
- `songItemMap` (CarPlay/CarPlayCoordinator.swift:23, 287-291) appends a weak box per registered item and is pruned only in bulk; it grows during long sessions.
- `makeArtistDetail` (CarPlay/CarPlayDetailTemplates.swift) has no empty state text when the artist has no albums/songs.
- CarPlayArtwork.tasks is cleared only through cancelLoads/cancelAll; templates popped without a handler leak load tasks.
- Fix: clamp to `maximumItemCount` before building items, do not seek on the current row, prune the map on each registration, add empty states.
- Confidence: medium.

### [P3] PlayerVolumeRow recreates its SystemVolumeController on every parent body pass
- Where: UI/Player/PlayerVolumeRow.swift:56 (`@State private var controller = SystemVolumeController()`).
- What happens: the initializer expression runs each time the parent re-evaluates (SwiftUI discards the extra instances but each one registers and removes an AVAudioSession KVO observer).
- Fix: create it lazily in `.task`/`onAppear` or hold it in the environment once.
- Confidence: medium.

---

## Missing / should exist
- A real "Library > Songs" list in CarPlay (currently favourites only) and an empty-state for every pushed CarPlay template.
- Confirmation (with size summary) before any destructive account action (swipe delete) and a "last address" guard.
- Reduce Motion handling in the player: marquee titles, lyrics blur/scale, artwork pulse, vinyl rotation (only the blurred cover background checks it).
- VoiceOver-friendly player: state values for toggles, active-line trait in lyrics, auto-hide disabled when VoiceOver runs.
- Layout robustness: a size-driven layout switch, a scroll/ViewThatFits fallback for Stage Manager and Dynamic Type, and a Stage Manager window-resize test in the UI audit harness.
- Gesture safety net: `@GestureState` or scenePhase/disappear cleanup for scrub, volume and swipe.
- Login: cancel button, dismiss on success, duplicate-account check, field validation (URL scheme, empty fields) and localized error text (read as LoginView.swift; not all branches verified).
- A single source of truth for option lists shared by two screens (cache limit, sleep presets).

## Checked and fine
- FullPlayerView forces `.preferredColorScheme(.dark)` (UI/Shell/RootView.swift:60), so the Theme.secondaryLabel colours inside the player and its sheets are legible even when the app appearance is Light.
- Zoom transition anchor: `matchedGeometryEffect(id: "albumArtwork")` anchors exist in both the stage and the animated-artwork branch (FullPlayerView.swift:208, 221).
- Empty player state has a Close button and a ContentUnavailableView (FullPlayerView.swift:386-412).
- Queue history tap maps to the right absolute index (QueueView.swift:250-258 vs PlayerEngine.history = order[..<currentIndex]); `skip(toUpcomingOffset:)` is relative to `currentIndex + 1`.
- Queue undo (changeQueue) re-checks radio/current entry/ids before restoring (QueueView.swift:102-118).
- Engine seek is clamped to the duration and ignores radio (PlayerEngine.swift:442-466); scrub(to:) clamps (:471).
- Scrubber accessibility: adjustable action with +/-10 s and a labelled value; remaining/total time toggle is a labelled button (PlayerScrubberView.swift:80-86, 117-124).
- Lyrics: binary search for the active line is correct for sorted input; user offset math (tap-to-sync) matches `effectiveOffset` (LyricsView.swift:280-306); only one view observes `player.currentTime` for the index (LyricsTimeTracker); auto-scroll pauses 3 s after a drag.
- ArtworkLoveGesture and SkipSwipe expose accessibility actions; double-tap on YouTube songs is guarded.
- PlaybackSettingsSheet bindings call `player.settingsDidChange()` where the engine needs it; ServiceWiring mirrors AppSettings into PlaybackSettings via withObservationTracking (App/ServiceWiring.swift:16-45, 101-131).
- Account lifecycle: AppModel.login removes the half-added account on failure; removeAccount clears Keychain, DB files and store; Log Out has a confirmation dialog.
- LookStore/Look: tolerant decoding with fallbacks, reload, schedule application, delete keeps the current look as unsaved copy; AppIconManager and HomeLayout read without findings.
- Looks gallery: chips expose name, button and selected traits; Rename/Delete only for non-built-in looks.
- Duet settings: toggles bind to DuetSettings/LookStore; sign-out has a confirmation and a disabled-while-running guard.
- StorageView confirmation dialogs exist for cache clearing and delete-all; per-album deletion reads song ids from the DB before deleting.
- CarPlay: root templates, `maximumItemCount` clamping on lists (letter lists), section-equality gating before `updateSections` (except the image-row bug above), offline filter handling and `canPush` guard exist on the main paths.
