# Source coverage inventory

Generated from current filesystem on 2026-11-17; this inventories review scope, not proof that every file has been read. Use individual reports’ inspected-file lists and Opus gap audit for actual coverage. Build assets, vendored dependencies and generated desktop output are excluded.

| Area | Source/config files | Review owner |
|---|---:|---|
| `.github` | 1 | Haiku delivery |
| `KickLiveWidget` | 10 | Haiku delivery |
| `KnightMusic` | 37 | Lead / coverage gap audit |
| `KnightMusic/Core/API` | 9 | Luna downloads + Gemini product |
| `KnightMusic/Core/Artwork` | 8 | Haiku delivery |
| `KnightMusic/Core/AutoMix` | 5 | Luna playback |
| `KnightMusic/Core/Backup` | 5 | Haiku delivery |
| `KnightMusic/Core/Customization` | 4 | Gemini product |
| `KnightMusic/Core/Discord` | 5 | Haiku delivery |
| `KnightMusic/Core/Downloads` | 3 | Luna downloads + Gemini product |
| `KnightMusic/Core/Hermes` | 8 | Lead / coverage gap audit |
| `KnightMusic/Core/Library` | 15 | Luna downloads + Gemini product |
| `KnightMusic/Core/Playback` | 19 | Luna playback |
| `KnightMusic/Core/Recognition` | 2 | Lead / coverage gap audit |
| `KnightMusic/Core/Support` | 6 | Lead / coverage gap audit |
| `KnightMusic/Core/YouTube` | 12 | Lead / coverage gap audit |
| `KnightMusic/UI/DesignSystem` | 17 | Gemini product |
| `KnightMusic/UI/Detail` | 9 | Gemini product |
| `KnightMusic/UI/Home` | 3 | Gemini product |
| `KnightMusic/UI/Interaction` | 1 | Gemini product |
| `KnightMusic/UI/Intro` | 2 | Gemini product |
| `KnightMusic/UI/Knight` | 3 | Gemini product |
| `KnightMusic/UI/Library` | 14 | Luna downloads + Gemini product |
| `KnightMusic/UI/Onboarding` | 1 | Gemini product |
| `KnightMusic/UI/Player` | 20 | Luna playback |
| `KnightMusic/UI/Recognition` | 3 | Gemini product |
| `KnightMusic/UI/Search` | 4 | Gemini product |
| `KnightMusic/UI/Settings` | 22 | Gemini product |
| `KnightMusic/UI/Shell` | 13 | Gemini product |
| `KnightMusic/UI/YouTube` | 7 | Gemini product |
| `KnightMusicBroadcast` | 2 | Haiku delivery |
| `KnightMusicWidgets` | 17 | Haiku delivery |
| `promo` | 23 | Lead / coverage gap audit |
| `scripts` | 7 | Haiku delivery |
| `server/always-on` | 2 | Gemini server |
| `server/automix` | 14 | Gemini server |

## File inventory

### .github

- `.github/workflows/ios.yml`

### KickLiveWidget

- `KickLiveWidget/KickAPI.swift`
- `KickLiveWidget/KickCache.swift`
- `KickLiveWidget/KickFormat.swift`
- `KickLiveWidget/KickLiveProvider.swift`
- `KickLiveWidget/KickLiveStore.swift`
- `KickLiveWidget/KickLiveWidget.swift`
- `KickLiveWidget/KickLiveWidgetView.swift`
- `KickLiveWidget/KickModels.swift`
- `KickLiveWidget/RefreshKickLiveIntent.swift`
- `KickLiveWidget/StreamerList.swift`

### KnightMusic

- `KnightMusic/App/AppActionRouter.swift`
- `KnightMusic/App/AppModel.swift`
- `KnightMusic/App/AutoMixShowcase.swift`
- `KnightMusic/App/DebugLaunch.swift`
- `KnightMusic/App/KnightMusicApp.swift`
- `KnightMusic/App/PlaybackCommands.swift`
- `KnightMusic/App/QuickActionSceneDelegate.swift`
- `KnightMusic/App/ServiceWiring.swift`
- `KnightMusic/CarPlay/CarPlayArtwork.swift`
- `KnightMusic/CarPlay/CarPlayCoordinator.swift`
- `KnightMusic/CarPlay/CarPlayDebugRouting.swift`
- `KnightMusic/CarPlay/CarPlayDetailTemplates.swift`
- `KnightMusic/CarPlay/CarPlayDownloadsTab.swift`
- `KnightMusic/CarPlay/CarPlayItemFactory.swift`
- `KnightMusic/CarPlay/CarPlayLibraryTab.swift`
- `KnightMusic/CarPlay/CarPlayListenNowTab.swift`
- `KnightMusic/CarPlay/CarPlayNowPlaying.swift`
- `KnightMusic/CarPlay/CarPlayPlaylistsTab.swift`
- `KnightMusic/CarPlay/CarPlaySceneDelegate.swift`
- `KnightMusic/Duet/DuetCoordinator.swift`
- `KnightMusic/Duet/DuetHUD.swift`
- `KnightMusic/Duet/DuetMedia.swift`
- `KnightMusic/Duet/DuetSettings.swift`
- `KnightMusic/Intents/AddCurrentSongToNavidromeIntent.swift`
- `KnightMusic/Intents/AppPlaybackHandler.swift`
- `KnightMusic/Intents/AppRecognitionHandler.swift`
- `KnightMusic/Intents/DuetIntents.swift`
- `KnightMusic/Intents/Entities.swift`
- `KnightMusic/Intents/PlayIntents.swift`
- `KnightMusic/Intents/ShortcutsProvider.swift`
- `KnightMusic/Resources/KnightMusic-CarPlay.entitlements`
- `KnightMusic/Resources/KnightMusic.entitlements`
- `KnightMusic/Streamora/StreamoraBridge.swift`
- `KnightMusic/Streamora/StreamoraBridgeScript.swift`
- `KnightMusic/Streamora/StreamoraPlayerViewController.swift`
- `KnightMusic/Streamora/StreamoraStageController.swift`
- `KnightMusic/Streamora/VlcEngine.swift`

### KnightMusic/Core/API

- `KnightMusic/Core/API/APITypes.swift`
- `KnightMusic/Core/API/AccountStore.swift`
- `KnightMusic/Core/API/AddressResolver.swift`
- `KnightMusic/Core/API/Keychain.swift`
- `KnightMusic/Core/API/Models.swift`
- `KnightMusic/Core/API/ServerAccount.swift`
- `KnightMusic/Core/API/SmartPlaylistRules.swift`
- `KnightMusic/Core/API/SubsonicClient+SmartPlaylist.swift`
- `KnightMusic/Core/API/SubsonicClient.swift`

### KnightMusic/Core/Artwork

- `KnightMusic/Core/Artwork/AnimatedArtworkService.swift`
- `KnightMusic/Core/Artwork/AnimatedArtworkStore.swift`
- `KnightMusic/Core/Artwork/AnimatedImageConverter.swift`
- `KnightMusic/Core/Artwork/ArtworkLoader.swift`
- `KnightMusic/Core/Artwork/ArtworkPalette.swift`
- `KnightMusic/Core/Artwork/HLSArtwork.swift`
- `KnightMusic/Core/Artwork/LockScreenClip.swift`
- `KnightMusic/Core/Artwork/NowPlayingAnimatedArtwork.swift`

### KnightMusic/Core/AutoMix

- `KnightMusic/Core/AutoMix/AutoMixClient.swift`
- `KnightMusic/Core/AutoMix/AutoMixPlan.swift`
- `KnightMusic/Core/AutoMix/AutoMixSummary.swift`
- `KnightMusic/Core/AutoMix/MixTap.swift`
- `KnightMusic/Core/AutoMix/TimeWarp.swift`

### KnightMusic/Core/Backup

- `KnightMusic/Core/Backup/AccountBackup.swift`
- `KnightMusic/Core/Backup/AccountBackupService.swift`
- `KnightMusic/Core/Backup/BackupSnapshot.swift`
- `KnightMusic/Core/Backup/DefaultsValue.swift`
- `KnightMusic/Core/Backup/KnightDefaults.swift`

### KnightMusic/Core/Customization

- `KnightMusic/Core/Customization/AppIconManager.swift`
- `KnightMusic/Core/Customization/HomeLayout.swift`
- `KnightMusic/Core/Customization/Look.swift`
- `KnightMusic/Core/Customization/LookStore.swift`

### KnightMusic/Core/Discord

- `KnightMusic/Core/Discord/DiscordAssetResolver.swift`
- `KnightMusic/Core/Discord/DiscordGatewayClient.swift`
- `KnightMusic/Core/Discord/DiscordModels.swift`
- `KnightMusic/Core/Discord/DiscordPresenceService.swift`
- `KnightMusic/Core/Discord/DiscordSettings.swift`

### KnightMusic/Core/Downloads

- `KnightMusic/Core/Downloads/AutoDownloader.swift`
- `KnightMusic/Core/Downloads/DownloadManager.swift`
- `KnightMusic/Core/Downloads/StorageManager.swift`

### KnightMusic/Core/Hermes

- `KnightMusic/Core/Hermes/ArrivalWatcher.swift`
- `KnightMusic/Core/Hermes/HermesClient.swift`
- `KnightMusic/Core/Hermes/HermesService.swift`
- `KnightMusic/Core/Hermes/HermesSettings.swift`
- `KnightMusic/Core/Hermes/KnightAddedParser.swift`
- `KnightMusic/Core/Hermes/KnightConversationStore.swift`
- `KnightMusic/Core/Hermes/SpeechDictationManager.swift`
- `KnightMusic/Core/Hermes/ToolStepLabel.swift`

### KnightMusic/Core/Library

- `KnightMusic/Core/Library/BackgroundSync.swift`
- `KnightMusic/Core/Library/DuplicateSongFinder.swift`
- `KnightMusic/Core/Library/LibraryDatabase.swift`
- `KnightMusic/Core/Library/LibraryQueries.swift`
- `KnightMusic/Core/Library/LibraryRepository+Discover.swift`
- `KnightMusic/Core/Library/LibraryRepository.swift`
- `KnightMusic/Core/Library/LibraryTypes.swift`
- `KnightMusic/Core/Library/LiveQuery.swift`
- `KnightMusic/Core/Library/ReplayStats.swift`
- `KnightMusic/Core/Library/RowDiff.swift`
- `KnightMusic/Core/Library/SongFileEditor.swift`
- `KnightMusic/Core/Library/SpotlightIndexer.swift`
- `KnightMusic/Core/Library/SyncEngine.swift`
- `KnightMusic/Core/Library/SyncStatus.swift`
- `KnightMusic/Core/Library/SyncedPlaylistEditor.swift`

### KnightMusic/Core/Playback

- `KnightMusic/Core/Playback/AudioSessionController.swift`
- `KnightMusic/Core/Playback/Equalizer.swift`
- `KnightMusic/Core/Playback/LongTrackPositions.swift`
- `KnightMusic/Core/Playback/NowPlayingCenter.swift`
- `KnightMusic/Core/Playback/PlayQueueStore.swift`
- `KnightMusic/Core/Playback/PlaybackSupport.swift`
- `KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift`
- `KnightMusic/Core/Playback/PlayerEngine+ImportSwap.swift`
- `KnightMusic/Core/Playback/PlayerEngine+LibraryStash.swift`
- `KnightMusic/Core/Playback/PlayerEngine+Persistence.swift`
- `KnightMusic/Core/Playback/PlayerEngine+Playback.swift`
- `KnightMusic/Core/Playback/PlayerEngine+Queue.swift`
- `KnightMusic/Core/Playback/PlayerEngine+Retempo.swift`
- `KnightMusic/Core/Playback/PlayerEngine+Station.swift`
- `KnightMusic/Core/Playback/PlayerEngine.swift`
- `KnightMusic/Core/Playback/RemoteCommands.swift`
- `KnightMusic/Core/Playback/Scrobbler.swift`
- `KnightMusic/Core/Playback/SleepTimer.swift`
- `KnightMusic/Core/Playback/StreamCache.swift`

### KnightMusic/Core/Recognition

- `KnightMusic/Core/Recognition/ShazamService.swift`
- `KnightMusic/Core/Recognition/YouTubeTrackMatcher.swift`

### KnightMusic/Core/Support

- `KnightMusic/Core/Support/AppSettings.swift`
- `KnightMusic/Core/Support/Haptics.swift`
- `KnightMusic/Core/Support/Log.swift`
- `KnightMusic/Core/Support/NetworkMonitor.swift`
- `KnightMusic/Core/Support/UpdateChecker.swift`
- `KnightMusic/Core/Support/WidgetBridge.swift`

### KnightMusic/Core/YouTube

- `KnightMusic/Core/YouTube/ImportedSongMatcher.swift`
- `KnightMusic/Core/YouTube/NavidromeImportCenter.swift`
- `KnightMusic/Core/YouTube/PendingImportsFile.swift`
- `KnightMusic/Core/YouTube/YouTubeConfig.swift`
- `KnightMusic/Core/YouTube/YouTubeConfigStore.swift`
- `KnightMusic/Core/YouTube/YouTubeImporter.swift`
- `KnightMusic/Core/YouTube/YouTubeLibraryIndex.swift`
- `KnightMusic/Core/YouTube/YouTubeLyrics.swift`
- `KnightMusic/Core/YouTube/YouTubeModels.swift`
- `KnightMusic/Core/YouTube/YouTubeMusic.swift`
- `KnightMusic/Core/YouTube/YouTubeParser.swift`
- `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift`

### KnightMusic/UI/DesignSystem

- `KnightMusic/UI/DesignSystem/AlbumBackdrop.swift`
- `KnightMusic/UI/DesignSystem/AlbumTiles.swift`
- `KnightMusic/UI/DesignSystem/AlphabetIndexScrubber.swift`
- `KnightMusic/UI/DesignSystem/AnimatedArtworkView.swift`
- `KnightMusic/UI/DesignSystem/ArtistAndPlaylistRows.swift`
- `KnightMusic/UI/DesignSystem/ArtworkPrefetch.swift`
- `KnightMusic/UI/DesignSystem/ArtworkView.swift`
- `KnightMusic/UI/DesignSystem/LibraryActivity.swift`
- `KnightMusic/UI/DesignSystem/LibraryLayout.swift`
- `KnightMusic/UI/DesignSystem/MarqueeText.swift`
- `KnightMusic/UI/DesignSystem/MiscComponents.swift`
- `KnightMusic/UI/DesignSystem/NowPlayingIndicator.swift`
- `KnightMusic/UI/DesignSystem/QualityBadge.swift`
- `KnightMusic/UI/DesignSystem/SongRow.swift`
- `KnightMusic/UI/DesignSystem/SongSelection.swift`
- `KnightMusic/UI/DesignSystem/SongSwipeActions.swift`
- `KnightMusic/UI/DesignSystem/Theme.swift`

### KnightMusic/UI/Detail

- `KnightMusic/UI/Detail/AlbumDetailView.swift`
- `KnightMusic/UI/Detail/ArtistDetailView.swift`
- `KnightMusic/UI/Detail/ArtistTopSongsView.swift`
- `KnightMusic/UI/Detail/GenreDetailView.swift`
- `KnightMusic/UI/Detail/PlaylistDetailView.swift`
- `KnightMusic/UI/Detail/PlaylistPickerSheet.swift`
- `KnightMusic/UI/Detail/SongActionsMenu.swift`
- `KnightMusic/UI/Detail/SongInfoView.swift`
- `KnightMusic/UI/Detail/SongTagEditorView.swift`

### KnightMusic/UI/Home

- `KnightMusic/UI/Home/HomeShelves.swift`
- `KnightMusic/UI/Home/HomeView.swift`
- `KnightMusic/UI/Home/PlaylistTile.swift`

### KnightMusic/UI/Interaction

- `KnightMusic/UI/Interaction/LibraryDragItem.swift`

### KnightMusic/UI/Intro

- `KnightMusic/UI/Intro/IntroFilm.swift`
- `KnightMusic/UI/Intro/IntroFilmController.swift`

### KnightMusic/UI/Knight

- `KnightMusic/UI/Knight/HermesSettingsView.swift`
- `KnightMusic/UI/Knight/KnightChatView.swift`
- `KnightMusic/UI/Knight/KnightView.swift`

### KnightMusic/UI/Library

- `KnightMusic/UI/Library/AlbumListView.swift`
- `KnightMusic/UI/Library/AlbumsView.swift`
- `KnightMusic/UI/Library/ArtistsView.swift`
- `KnightMusic/UI/Library/DownloadMostPlayedButton.swift`
- `KnightMusic/UI/Library/FavoriteArtistsView.swift`
- `KnightMusic/UI/Library/GenresView.swift`
- `KnightMusic/UI/Library/LibraryComponents.swift`
- `KnightMusic/UI/Library/LibraryHubView.swift`
- `KnightMusic/UI/Library/PlaylistsView.swift`
- `KnightMusic/UI/Library/RadioStationsView.swift`
- `KnightMusic/UI/Library/ReplayView.swift`
- `KnightMusic/UI/Library/SmartPlaylistSheet.swift`
- `KnightMusic/UI/Library/SongListView.swift`
- `KnightMusic/UI/Library/SongsView.swift`

### KnightMusic/UI/Onboarding

- `KnightMusic/UI/Onboarding/LoginView.swift`

### KnightMusic/UI/Player

- `KnightMusic/UI/Player/ArtworkLoveGesture.swift`
- `KnightMusic/UI/Player/ArtworkPulse.swift`
- `KnightMusic/UI/Player/AutoMixPreviewSheet.swift`
- `KnightMusic/UI/Player/AutoMixQueueCard.swift`
- `KnightMusic/UI/Player/FullPlayerView.swift`
- `KnightMusic/UI/Player/LyricCardView.swift`
- `KnightMusic/UI/Player/LyricsOffsetStore.swift`
- `KnightMusic/UI/Player/LyricsTimeline.swift`
- `KnightMusic/UI/Player/LyricsView.swift`
- `KnightMusic/UI/Player/PlaybackSettingsSheet.swift`
- `KnightMusic/UI/Player/PlayerArtworkStage.swift`
- `KnightMusic/UI/Player/PlayerBackgroundView.swift`
- `KnightMusic/UI/Player/PlayerBottomBar.swift`
- `KnightMusic/UI/Player/PlayerScrubberView.swift`
- `KnightMusic/UI/Player/PlayerSongHeader.swift`
- `KnightMusic/UI/Player/PlayerTransportBar.swift`
- `KnightMusic/UI/Player/PlayerVolumeRow.swift`
- `KnightMusic/UI/Player/QueueView.swift`
- `KnightMusic/UI/Player/ResumeLibraryQueueBar.swift`
- `KnightMusic/UI/Player/VinylRecord.swift`

### KnightMusic/UI/Recognition

- `KnightMusic/UI/Recognition/DeviceAudioBroadcastButton.swift`
- `KnightMusic/UI/Recognition/IdentifiedSongsView.swift`
- `KnightMusic/UI/Recognition/MusicRecognitionSheet.swift`

### KnightMusic/UI/Search

- `KnightMusic/UI/Search/GenreBrowseGrid.swift`
- `KnightMusic/UI/Search/SearchFilterBar.swift`
- `KnightMusic/UI/Search/SearchView.swift`
- `KnightMusic/UI/Search/YouTubeSearchResultsView.swift`

### KnightMusic/UI/Settings

- `KnightMusic/UI/Settings/AboutView.swift`
- `KnightMusic/UI/Settings/AddressesView.swift`
- `KnightMusic/UI/Settings/AudioEffectsSection.swift`
- `KnightMusic/UI/Settings/BackupSection.swift`
- `KnightMusic/UI/Settings/Customize/AppIconView.swift`
- `KnightMusic/UI/Settings/Customize/CustomizeView.swift`
- `KnightMusic/UI/Settings/Customize/HomeLayoutView.swift`
- `KnightMusic/UI/Settings/Customize/LookPreviewCard.swift`
- `KnightMusic/UI/Settings/Customize/LooksGallery.swift`
- `KnightMusic/UI/Settings/Customize/ScheduleSection.swift`
- `KnightMusic/UI/Settings/DiagnosticsView.swift`
- `KnightMusic/UI/Settings/DiscordSettingsView.swift`
- `KnightMusic/UI/Settings/DuetSettingsView.swift`
- `KnightMusic/UI/Settings/DuplicateSongsView.swift`
- `KnightMusic/UI/Settings/EqualizerView.swift`
- `KnightMusic/UI/Settings/PlaybackSettingsView.swift`
- `KnightMusic/UI/Settings/ServerInfoFetcher.swift`
- `KnightMusic/UI/Settings/ServerStatusView.swift`
- `KnightMusic/UI/Settings/ServersView.swift`
- `KnightMusic/UI/Settings/SettingsView.swift`
- `KnightMusic/UI/Settings/StorageView.swift`
- `KnightMusic/UI/Settings/UpdatesSection.swift`

### KnightMusic/UI/Shell

- `KnightMusic/UI/Shell/CopiedYouTubeLinkPresenter.swift`
- `KnightMusic/UI/Shell/LookEffects.swift`
- `KnightMusic/UI/Shell/MainTabsView.swift`
- `KnightMusic/UI/Shell/MiniPlayerView.swift`
- `KnightMusic/UI/Shell/RootView.swift`
- `KnightMusic/UI/Shell/RouteRootView.swift`
- `KnightMusic/UI/Shell/Routes.swift`
- `KnightMusic/UI/Shell/ShellBannersPresenter.swift`
- `KnightMusic/UI/Shell/SidebarOrientationAdapter.swift`
- `KnightMusic/UI/Shell/TabNavigationModel.swift`
- `KnightMusic/UI/Shell/TransfersIndicator.swift`
- `KnightMusic/UI/Shell/UIState.swift`
- `KnightMusic/UI/Shell/UpdateBanner.swift`

### KnightMusic/UI/YouTube

- `KnightMusic/UI/YouTube/YTAddAllMenu.swift`
- `KnightMusic/UI/YouTube/YTCategoryView.swift`
- `KnightMusic/UI/YouTube/YTDetailViews.swift`
- `KnightMusic/UI/YouTube/YTDiscoverView.swift`
- `KnightMusic/UI/YouTube/YTMoodsAndGenresView.swift`
- `KnightMusic/UI/YouTube/YouTubeComponents.swift`
- `KnightMusic/UI/YouTube/YouTubeLibraryMatching.swift`

### KnightMusicBroadcast

- `KnightMusicBroadcast/KnightMusicBroadcast.entitlements`
- `KnightMusicBroadcast/SampleHandler.swift`

### KnightMusicWidgets

- `KnightMusicWidgets/ControlCenterWidgets.swift`
- `KnightMusicWidgets/FavoritesWidget.swift`
- `KnightMusicWidgets/Info.plist`
- `KnightMusicWidgets/KnightMusicWidgets.entitlements`
- `KnightMusicWidgets/KnightMusicWidgetsBundle.swift`
- `KnightMusicWidgets/LockScreenWidgets.swift`
- `KnightMusicWidgets/MusicRecognitionLiveActivity.swift`
- `KnightMusicWidgets/NowPlayingWidget.swift`
- `KnightMusicWidgets/RecentlyPlayedWidget.swift`
- `KnightMusicWidgets/Shared/MusicRecognitionAttributes.swift`
- `KnightMusicWidgets/Shared/PlaybackIntents.swift`
- `KnightMusicWidgets/Shared/QuickActionIntents.swift`
- `KnightMusicWidgets/Shared/RecognitionActivityManager.swift`
- `KnightMusicWidgets/Shared/RecognitionClient.swift`
- `KnightMusicWidgets/Shared/RecognizedTrack.swift`
- `KnightMusicWidgets/Shared/WidgetSnapshot.swift`
- `KnightMusicWidgets/WidgetViews.swift`

### promo

- `promo/duet/.github/workflows/audit.yml`
- `promo/duet/.github/workflows/clips.yml`
- `promo/duet/.github/workflows/encode.yml`
- `promo/duet/.github/workflows/nolan.yml`
- `promo/duet/.github/workflows/probe.yml`
- `promo/duet/.github/workflows/render.yml`
- `promo/duet/assets/img/icons/list.txt`
- `promo/duet/assets/motion/beats.js`
- `promo/duet/assets/motion/gsap.min.js`
- `promo/duet/assets/motion/kit.css`
- `promo/duet/assets/motion/library.js`
- `promo/duet/assets/motion/rig.js`
- `promo/duet/assets/motion/s1-open.js`
- `promo/duet/assets/motion/s2-music.js`
- `promo/duet/assets/motion/s3-switch.js`
- `promo/duet/assets/motion/s4-movies.js`
- `promo/duet/assets/motion/s5-end.js`
- `promo/duet/assets/motion/story.js`
- `promo/duet/assets/motion/ui.js`
- `promo/duet/compositions/film.html`
- `promo/duet/compositions/ground.html`
- `promo/duet/index.html`
- `promo/duet/tools/mix.py`

### scripts

- `scripts/carplay-screens.sh`
- `scripts/fetch-intro.sh`
- `scripts/fetch-vlckit.sh`
- `scripts/gemini-task.sh`
- `scripts/make-icons.py`
- `scripts/make-source.py`
- `scripts/screens.sh`

### server/always-on

- `server/always-on/install.sh`
- `server/always-on/knight-watchdog.sh`

### server/automix

- `server/automix/automix/__init__.py`
- `server/automix/automix/analyze.py`
- `server/automix/automix/cli.py`
- `server/automix/automix/evaluate.py`
- `server/automix/automix/planner.py`
- `server/automix/automix/playlists.py`
- `server/automix/automix/recognize.py`
- `server/automix/automix/render.py`
- `server/automix/automix/service.py`
- `server/automix/automix/showcase.py`
- `server/automix/automix/songs.py`
- `server/automix/automix/youtube.py`
- `server/automix/colab_worker.py`
- `server/automix/deploy/install.sh`

## Known external-source limitations

Streamora live frontend source is not present. Desktop has generated artifacts/dependencies but no editable package/source. Device-only iOS functionality cannot be proven by static review. Existing historical notes are context only and must be revalidated.
