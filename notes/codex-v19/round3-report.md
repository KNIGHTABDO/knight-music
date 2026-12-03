S2 done — Mixed results publish first, then categories fill independently with retries. [InnerTube search reference](https://github.com/sigma67/ytmusicapi/blob/main/ytmusicapi/mixins/search.py)  
S4 done — Suggestions use a cancellable 150 ms debounce.  
S5 done — Each category has its own continuation and load-more control. [InnerTube continuation reference](https://github.com/sigma67/ytmusicapi/blob/main/ytmusicapi/continuations.py)  
S6 done — Added spelling corrections, a Videos scope, and device locale with en/US fallbacks.  
S7 done — SearchSession caches mixed, scoped, and paged results in its LRU.  
S8 done — Search song taps start playback and seed YouTube radio.  
S9 done — Search uses an available local copy or preserves the playable YouTube result.  
E1 partly — First try starts at 3 s. The 30 s offset ends the run because a new upload there would exceed the cap.  
E2 done — At most two uploads overlap. The first match cancels the others.  
E3 done — The resolved address goes first, with a 2 s reachability probe before fallback.  
E4 done — Tries have a 22 s client budget and a 20 s server budget.  
E5 done — Recognition uses HTTP keep-alive, one Shazam instance and event loop, and credential-aware caching. AutoMix analysis stays niced.  
E6 done — Early attempts use at most 8 s of WAV audio.  
E7 done — Run tokens prevent stale updates. A microphone restart failure ends the run and restores playback audio where applicable.  
E8 done — The match appears before indexed library matching, YouTube lookup, and Live Activity artwork.  
F1 done — Guarded lyric timestamp arithmetic and YouTube duration parsing.  
F2 done — Music and Streamora route remote commands on the main actor. Seek loops retain their own handles.  
F3 done — Bulk imports prepare duplicates off the UI actor and persist one baseline per batch.  
F4 done — Discover paging is bound to the feed and token. Long playlists render their first page immediately.  
F5 partly — Matching builds a shared compact index on demand. Startup logs through first playback progress, with buffered media as the Navidrome timing proxy.  
F6 done — YouTube warm-up is scheduled once. Notification permission is requested on explicit device-audio selection.

**Changed files**  
`KnightMusic/App/ServiceWiring.swift`, `KnightMusic/Core/Library/LiveQuery.swift`  
`KnightMusic/Core/Playback/{PlayerEngine.swift, PlayerEngine+Playback.swift, PlayerEngine+Startup.swift, PlayerEngine+Station.swift, RemoteCommands.swift}`  
`KnightMusic/Core/Recognition/{ShazamService.swift, YouTubeTrackMatcher.swift}`  
`KnightMusic/Core/YouTube/{NavidromeImportCenter.swift, PendingImportsFile.swift, YouTubeConfig.swift, YouTubeLibraryIndex.swift, YouTubeLyrics.swift, YouTubeModels.swift, YouTubeMusic.swift, YouTubeParser.swift, YouTubeResourceLoader.swift}`  
`KnightMusic/Duet/DuetMedia.swift`, `KnightMusic/Streamora/{StreamoraPlayerViewController.swift, VlcEngine.swift}`  
`KnightMusic/UI/Player/{LyricsOffsetStore.swift, LyricsTimeline.swift, LyricsView.swift}`, `KnightMusic/UI/Shell/RootView.swift`  
`KnightMusic/UI/Recognition/{DeviceAudioBroadcastButton.swift, MusicRecognitionSheet.swift}`  
`KnightMusic/UI/Search/{SearchFilterBar.swift, SearchSession.swift, SearchView.swift, YouTubeSearchResultsView.swift}`  
`KnightMusic/UI/YouTube/{YTAddAllMenu.swift, YTDetailViews.swift, YTDiscoverView.swift, YTPlaylistView.swift, YouTubeComponents.swift, YouTubeLibraryMatching.swift}`  
`KnightMusicWidgets/Shared/{RecognitionActivityManager.swift, RecognitionClient.swift}`  
`server/automix/{automix/recognize.py, automix/service.py, deploy/knight-automix.service}`

**Claude review**  
`python3 -m py_compile` passed for both server modules. Swift and device behavior remain unverified. Check localized InnerTube paging, recognition overlap and old-client compatibility, and lock-screen routing during a Streamora focus change. On first broadcast use, the permission prompt is followed by a second tap to open ReplayKit.