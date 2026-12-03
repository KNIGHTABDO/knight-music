# Research: Can a SideStore / free-Apple-ID sideloaded app get a real CarPlay UI on iOS 26? If not, how to make the non-entitled experience perfect.
Write to notes/carplay/r2-entitlement.md. This is the most critical question — dig hard (Apple docs, Apple Developer Forums, Reddit
r/sideloaded r/SideStore r/CarPlay r/jailbreak, GitHub issues of SideStore/AltStore/Feather/LiveContainer/ESign/Sideloadly/TrollStore,
blog posts 2024-2026).
1. What exactly does the free (personal team) provisioning profile allow? Is com.apple.developer.carplay-audio (or carplay-* managed
   entitlements) ever grantable to a free account? What does SideStore do with entitlements it can't grant (strip silently? fail install?).
   Note: the app's entitlements file currently has com.apple.security.application-groups and it installs fine via SideStore.
2. Known workarounds and their status on iOS 26: TrollStore (which iOS versions), "CarPlay entitlement via paid dev cert from
   signing services", LiveContainer, jailbreak tweaks (CarPlayEnable, CarBridge), `com.apple.developer.playable-content` legacy
   entitlement, MPPlayableContentManager (deprecated iOS 14) — does a non-entitled app with MPPlayableContentDataSource still show
   a browsable list in CarPlay? Is there ANY 2025/2026 report of a sideloaded audio app showing its own CarPlay icon + browse UI?
   Also: does the `com.apple.developer.carplay-audio` entitlement work with a development profile from a paid account WITHOUT Apple
   approval? (It needs to be added to the App ID by Apple — confirm.) Cost/route if the user later buys a $99 account: request form
   URL, typical approval time, whether personal hobby apps get approved.
3. What a NON-entitled app gets in CarPlay today: the system "Now Playing" screen when it's the active audio app. What it shows
   (title, artist, album, artwork, progress, which MPRemoteCommands are shown as buttons: like/dislike/bookmark, shuffle, repeat,
   skip intervals, playback rate), how to make it as good as possible: which MPNowPlayingInfo keys matter (elapsed time + rate sync to
   avoid drifting progress, MPNowPlayingInfoPropertyAssetURL, MPNowPlayingInfoPropertyIsLiveStream, queue index/count,
   MPMediaItemPropertyArtwork bounds/size request handler correctness, playbackState), feedback commands (likeCommand/dislikeCommand/
   bookmarkCommand show where in CarPlay?), what goes wrong commonly (artwork not appearing, progress jumping, controls greyed,
   app not appearing in Now Playing, playback stops when phone locks because files are NSFileProtectionComplete, audio session
   deactivation, AVPlayer stalls on network handoff from Wi-Fi to cellular when leaving home — LAN→Tailscale address switch mid-song!).
   Does Siri in CarPlay work for non-entitled apps ("play X on Knight Music") via INPlayMediaIntent / App Intents?
4. Conclusion: clear decision table — (a) free SideStore today, (b) with paid account, (c) other route — what CarPlay experience each gives.

## Rules for this research job
- Context: "Knight Music" is a native SwiftUI iOS/iPadOS 26 music player for a personal Navidrome (OpenSubsonic) server,
  repo in the current directory (read CLAUDE.md first). Offline-first GRDB mirror, PlayerEngine (AVPlayer based, second deck for
  AutoMix crossfades), MPNowPlayingInfoCenter + MPRemoteCommandCenter already wired (KnightMusic/Core/Playback/).
  Installed as an UNSIGNED IPA via SideStore with a FREE Apple ID (no paid developer account). Built in GitHub Actions (no Mac).
  Today is 2026-10-22; current OS is iOS 26.x, Xcode 26 SDK. Prefer Apple's current docs (developer.apple.com, WWDC 2023-2026 sessions,
  CarPlay Developer Guide PDF, CarPlay HIG). Cite URLs for every non-obvious claim. Mark anything you could not verify as UNVERIFIED.
- Do NOT edit any code files. Only write the notes file named below.
- Final response: at most 15 lines (key findings + the notes file path). Put everything else in the notes file.
