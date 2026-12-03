A1 done — Independent watchdog kicks, reloads, falls back, and skips stalled streams with a banner.
A2 done — Transient failures rebuild at the saved position with 0.5/1/2/4-second backoff. YouTube renews its URL.
A3 done — Transient failures defer gapless preparation without blacklisting the successor.
A4 done — Five seconds of progress clears the failure budget. Exhaustion and unavailable sources wait for recovery with playback intent intact.
A5 done — Short eligible interruptions resume without a system hint. CallKit prevents that fallback after calls.
A6 done — Added “Keep playing when headphones disconnect” in Playback Options. It defaults to off.
A7 done — Recognition and the intro consult current playback intent before restoring the audio session.
A8 done — A newer server queue appears as a banner. Replacing the local queue requires accepting the offer.
A9 done — Streamora suspends music and resumes the same entry on release even with legacy Intermission off. Removed the obsolete toggle.
A10 done — Audio activation retries three times at 300 ms intervals and reports exhaustion through the playback banner.
A11 done — Host-synced starts restore stalling waits immediately. Retempo adoption builds a fresh gapless successor.
A12 done — One recovery task at a time, guarded by playback, seek, entry, and account generation checks.
N1 done — Retempo and AutoMix resync restore normal stream buffering.
N2 done — Server queue arrival preserves the song and playback intent.
N3 done — Recognition teardown preserves music started during capture.
S1 done — X and Cancel retain results. Clear dismisses them. SearchSession holds a 30-entry, 10-minute LRU, source scopes, and viewed-result recents.
S3 done — A 350 ms debounce cancels prior queries, dims retained results while loading, and clears stale errors without a skeleton.

Changed files
- KnightMusic/App/{PlaybackCommands,ServiceWiring}.swift
- KnightMusic/Core/Playback/{AudioSessionController,PlaybackSupport,PlaybackWatchdog,PlayerEngine}.swift
- KnightMusic/Core/Playback/PlayerEngine+{AutoMix,LibraryStash,Persistence,Playback,Queue,Retempo,Startup}.swift
- KnightMusic/Core/Recognition/ShazamService.swift
- KnightMusic/Core/Support/AppSettings.swift
- KnightMusic/Core/YouTube/{YouTubeMusic,YouTubeResourceLoader}.swift
- KnightMusic/Duet/{DuetCoordinator,DuetMedia}.swift
- KnightMusic/UI/Intro/IntroFilmController.swift
- KnightMusic/UI/Player/PlayerTransportBar.swift
- KnightMusic/UI/Search/{SearchSession,SearchView,YouTubeSearchResultsView}.swift
- KnightMusic/UI/Settings/{DuetSettingsView,PlaybackSettingsView}.swift
- KnightMusic/UI/Shell/{MiniPlayerView,UIState}.swift
- KnightMusic/UI/YouTube/YouTubeComponents.swift

Source inspection only. Claude should check the Xcode build and iOS behavior for stream position recovery, AutoMix and gapless handoffs, calls and headphone disconnects, recognition and Streamora focus, and X/Cancel/refocus.
