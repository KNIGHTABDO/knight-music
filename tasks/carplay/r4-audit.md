# Research: Audit Knight Music's iOS playback stack for CarPlay / in-car readiness
Write to notes/carplay/r4-audit.md. Read the actual code in this repo (KnightMusic/Core/Playback/*, Core/Library/LibraryDatabase.swift,
Core/Downloads/*, Core/Playback/StreamCache.swift, Core/API/AddressResolver.swift, Core/Support/NetworkMonitor.swift,
App/KnightMusicApp.swift, App/AppModel.swift, App/ServiceWiring.swift, Intents/*, project.yml, KnightMusic/Resources/*).
Report, with file:line references, everything that would make the in-car experience imperfect, e.g.:
1. MPNowPlayingInfoCenter: which keys are set and when; elapsed/rate updates (drift?), playbackState updates, artwork (size handler,
   animated artwork interplay), queue index/count, radio/live stream handling, AutoMix two-deck handoff (does Now Playing switch
   at the right moment? does it flicker?), updates while app is backgrounded/phone locked.
2. MPRemoteCommandCenter: enabled commands, refresh timing, previous-track behaviour (restart vs previous), like command,
   missing commands CarPlay could show.
3. Audio session: category/mode/options, policy, interruption + route change handling (car disconnect should pause; CarPlay connect),
   ducking/navigation prompts (.spokenAudio vs music), Siri interruptions, phone calls, resume after interruption, AutoMix decks under
   interruptions.
4. Locked-phone operation: data protection class of GRDB database, stream cache, downloads, keychain accessibility (password needed
   to stream while locked! kSecAttrAccessible value), animated artwork cache — anything that fails when the device is locked
   and the app is launched/resumed in background by CarPlay.
5. Cold launch in background (CarPlay launches the app without UI): what does AppModel do on init? anything waiting on UI/scene,
   SwiftUI-only initialisation, player restore of last queue, sync work that could block playback.
6. Network in car: AddressResolver LAN→Tailscale switch while driving away from home mid-song, AVPlayer stall recovery, buffering,
   prefetch next song, offline fallback to downloads/cache, cellular data constraints (allowsCellularAccess, constrained network/
   Low Data Mode), timeouts.
7. Siri/App Intents present (Intents/*) and whether they would work hands-free in a car.
8. Any architecture hooks a CarPlay scene would need: how to fetch lists (LibraryRepository APIs), play songs (PlayerEngine.play),
   observe state — list the exact type/method names a CarPlay module would call, with signatures.
Prioritize findings (P0 = breaks in car, P1 = noticeably imperfect, P2 = polish).
