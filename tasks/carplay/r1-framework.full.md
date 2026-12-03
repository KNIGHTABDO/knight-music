# Research: CarPlay audio app — the complete production playbook (Apple's way)
Write a thorough engineering reference to notes/carplay/r1-framework.md covering how Apple expects a CarPlay AUDIO app to be built
on iOS 26, so we can implement a production-grade one. Include concrete Swift API names/signatures and short code sketches.
1. Scene setup: CPTemplateApplicationScene, CPTemplateApplicationSceneDelegate (didConnect interfaceController/window, didDisconnect),
   Info.plist UIApplicationSceneManifest with CPTemplateApplicationSceneSessionRoleApplication alongside a SwiftUI app
   (SwiftUI App lifecycle + UIApplicationDelegateAdaptor + scene configuration). UIApplicationSupportsMultipleScenes requirement?
   CarPlay dashboard scene (CPTemplateApplicationDashboardScene) / instrument cluster scene — do audio apps get them? iOS 26 "CarPlay Ultra"?
2. Templates available to audio apps and limits: CPTabBarTemplate (max tabs), CPListTemplate (sections, CPListItem, CPListImageRowItem,
   CPListImageRowItem new elements in iOS 26?), CPGridTemplate, CPNowPlayingTemplate (shared instance, CPNowPlayingButton subclasses:
   shuffle, repeat, playback rate, add-to-library, more, image button; upNextButton + albumArtistButton and observer), CPAlertTemplate,
   CPActionSheetTemplate, CPSearchTemplate (is search allowed for audio apps?), CPInformationTemplate, CPPointOfInterest? List
   `CPListTemplate.maximumItemCount`, `maximumSectionCount`, template depth limits (max 5 levels?), CPSessionConfiguration
   limitedUserInterfaces / contentStyle (light/dark), CPListItem.maximumImageSize, accessoryType, isPlaying / playingIndicatorLocation,
   handler completion semantics, loading states, assistantCellConfiguration (CPAssistantCellConfiguration — "Ask Siri to play"),
   iOS 18/26 additions to CarPlay framework (e.g. sports mode, CPListImageRowItem card elements, new list item styles,
   CPNowPlayingTemplate `isAlbumArtistButtonEnabled`, CPNowPlayingMode*, playback rate). Check what's new in CarPlay for iOS 26 (WWDC25).
3. Apple CarPlay Developer Guide (audio section) rules: what is required, what's forbidden (no video, no custom UI, text limits,
   "must not require phone interaction", must work while phone locked, data protection: files must be readable when locked —
   NSFileProtectionCompleteUntilFirstUserAuthentication for DB/cache!), audio session category/mode/route sharing policy (.longFormAudio?),
   interruption handling (navigation prompts ducking, Siri, phone calls), spoken audio vs music, resume behaviour on connect
   (MPRemoteCommand play on connect / "start playback automatically when CarPlay connects"), MPNowPlayingInfoCenter fields CarPlay reads,
   playbackState, MPNowPlayingInfoPropertyPlaybackQueueIndex/Count, artwork sizes, MPContentItem / MPPlayableContentManager (deprecated —
   but is it still how non-entitled apps appear?), INPlayMediaIntent + SiriKit for "Hey Siri play X in Knight Music" in car,
   App Intents vs INPlayMediaIntent for media domain on iOS 26 (AudioPlaybackIntent? `AppIntent` with media assistant schemas
   `@AssistantIntent(schema: .media.*)`?), MPMusicPlayerController? Also CarPlay "Now Playing" app-switching behaviour.
4. Image handling: UIImage traits for CarPlay (UITraitCollection carPlay displayScale, imageAsset with light/dark), recommended
   artwork pixel sizes, async image loading into list items (item.setImage later), memory limits.
5. Testing without a Mac: CarPlay Simulator (Mac only), Xcode simulator "I/O > External Displays > CarPlay" — any way to screenshot CarPlay
   UI in GitHub Actions macos runner (xcrun simctl, `-CarPlay` launch args, `simctl io` external display)? Find concrete methods.
6. Entitlement: com.apple.developer.carplay-audio — how it's requested, what happens if missing at runtime (scene never connects?).
Organize as numbered sections with a final "Production checklist" (bullets, each actionable).

## Rules for this research job
- Context: "Knight Music" is a native SwiftUI iOS/iPadOS 26 music player for a personal Navidrome (OpenSubsonic) server,
  repo in the current directory (read CLAUDE.md first). Offline-first GRDB mirror, PlayerEngine (AVPlayer based, second deck for
  AutoMix crossfades), MPNowPlayingInfoCenter + MPRemoteCommandCenter already wired (KnightMusic/Core/Playback/).
  Installed as an UNSIGNED IPA via SideStore with a FREE Apple ID (no paid developer account). Built in GitHub Actions (no Mac).
  Today is 2026-10-22; current OS is iOS 26.x, Xcode 26 SDK. Prefer Apple's current docs (developer.apple.com, WWDC 2023-2026 sessions,
  CarPlay Developer Guide PDF, CarPlay HIG). Cite URLs for every non-obvious claim. Mark anything you could not verify as UNVERIFIED.
- Do NOT edit any code files. Only write the notes file named below.
- Final response: at most 15 lines (key findings + the notes file path). Put everything else in the notes file.
