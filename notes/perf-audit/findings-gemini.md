# Deep Audit Report (Gemini): Streaming Speed, Crashes, YouTube Music Search, Music Recognition

- **Repo:** `/home/knight/Desktop/projects/knight-music` (branch `perf/instant-streaming`, HEAD `52e83c7`)
- **Scope:** Navidrome streaming, YouTube Music streaming, crashes/stability, YouTube Music search UX, music recognition (client + server), and evaluation of commit `52e83c7`.

---

## Evaluation of Commit `52e83c7` ("Instant streaming: quick start, YouTube head prefetch, startup cache hold")

Commit `52e83c7` aimed at the right symptoms, but **is both incomplete and has concrete bugs that neutralize most of its intended wins**:

1. **YouTube head prefetch made first-frame latency *worse* in key cases and introduced actor starvation:** `YouTubeMusic.pickStream` (`YouTubeMusic.swift:489-526`) downloads 256 KB **byte-by-byte** (`for try await byte in bytes`) *inside `actor YouTubeMusic`* before returning `YTStream`. `YouTubeResourceLoader.serve` (`YouTubeResourceLoader.swift:163`) also still iterates `for try await byte in bytes` (262K iterations for the head, 4M+ per song). That blocks `YouTubeMusic.shared` and delays answering even AVPlayer's initial 2-byte `contentInformationRequest` probe.
2. **The 4-second `StreamCache.holdBackground` is bypassed within ~200 ms whenever AutoMix is enabled (the default):** `activate()` (`PlayerEngine+Playback.swift:172-179`) calls `holdBackgroundCaching`, then immediately calls `prepareNext()` → `planAutoMix()` → `installPlan()` → `ensureLocal()` → `streamCache.prioritize(...)` (`urgent = true`). `StreamCache.pump()` (`StreamCache.swift:263`) explicitly exempts `urgent` jobs from `holdUntil` and runs them at `.responsiveData` priority. Meanwhile `prepareGaplessNext()` inserts `nextPrepared.item` into `AVQueuePlayer`, and `NowPlayingCenter.setSong()` immediately starts cover + animated MP4 downloads.
3. **`kickStartIfBuffered` has three bugs:** (a) `itemMetricsChanged` (`PlayerEngine+Playback.swift:629`) guards `duration > 0` *before* calling `kickStartIfBuffered`, skipping it for streams/YouTube tracks with unknown upfront duration; (b) `player.playImmediately(atRate:)` flips `timeControlStatus` asynchronously, so rapid `loadedTimeRanges` KVO callbacks can burn all `maxKicksPerStart = 3` kicks in milliseconds; (c) `startupFinished` never resets `p.kicks = 0`, disabling mid-song stall kicks.
4. **Mid-song stalls are still unrecoverable:** The 6-second stall recovery in `timeTick` (`PlayerEngine+Playback.swift:549-563`) is dead code while stalled (because `addPeriodicTimeObserver` stops firing at rate 0), and `AVPlayerItem.playbackStalledNotification` is still not observed.
5. **`prefetchUpcomingYouTube()` has wrong offline gating:** It checks `!services.isOffline` (`PlayerEngine+Startup.swift:61`) instead of `!services.isInternetOffline`, disabling prefetch whenever Navidrome is unreachable, and runs prefetches serially on the `YouTubeMusic` actor.

---

## Navidrome streaming

### [CRITICAL] 6-second stall recovery is dead code because `addPeriodicTimeObserver` stops firing while buffering
- **Area:** Navidrome streaming
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:447-450`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:461-477`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:548-563`
- **Problem:** The stall watchdog (`if isBuffering, userWantsPlaying ... now - startedAt > 6.0`) lives inside `timeTick(_:)`, which is driven solely by `player.addPeriodicTimeObserver(forInterval: 0.25s)`. In AVFoundation, periodic time observers track the item's timebase and **stop firing whenever effective playback rate is 0** (including `.waitingToPlayAtSpecifiedRate` / stalled buffering) — a fact the codebase itself notes in `PlayerEngine+AutoMix.swift:257` (`"the main time observer goes quiet when A stalls"`). In addition, `installItemNotifications()` never observes `AVPlayerItem.playbackStalledNotification`, and the watchdog only retries if `pathChanged || addressChanged` is true. Consequently, any stream that stalls mid-song or hangs at 0:00 stays frozen forever until the user manually stops or skips.
- **Suggested fix:** Start a wall-clock `Task` / `Timer` when `isBuffering` becomes `true` (cancelled when `isBuffering` clears) and observe `AVPlayerItem.playbackStalledNotification`; after ~6–8 s stalled with no forward progress, reload the stream at `elapsedNow()` (with bounded backoff) even if `NWPathMonitor` saw no path change.
- **Confidence:** high

### [CRITICAL] AutoMix urgent caching, gapless pre-insertion, and animated artwork immediately starve a starting stream
- **Area:** Navidrome streaming
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:170-180`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:308-324`, `KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift:125-132`, `KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift:189`, `KnightMusic/Core/Playback/StreamCache.swift:260-275`, `KnightMusic/Core/Playback/NowPlayingCenter.swift:72-81`, `KnightMusic/Core/Artwork/AnimatedArtworkStore.swift:117-118`, `KnightMusic/Core/Artwork/AnimatedArtworkStore.swift:179-183`
- **Problem:** `autoMixEnabled` defaults to `true` (`AppSettings.swift:90`). In `activate()`, `holdBackgroundCaching(for: prepared)` holds background downloads for 4 s, then line 179 immediately runs `prepareNext()`:
  1. `prepareGaplessNext()` inserts `nextPrepared.item` into `AVQueuePlayer`, causing AVFoundation to open a second stream connection immediately.
  2. `planAutoMix()` fires `/plan` and `/plans` (up to 20 pairs) to the Navidrome host; when `/plan` returns (~100–300 ms), `installPlan()` calls `ensureLocal(target.song)` → `streamCache.prioritize(...)` (`job.urgent = true`, `networkServiceType = .responsiveData`), which bypasses `holdUntil` (`!held || queued[0].urgent` in `StreamCache.swift:263`) and downloads the entire next song at full speed while the current song is still buffering its first seconds.
  3. `publishCurrent()` → `nowPlaying.setSong()` immediately fetches 600 px artwork, 1200 px artwork, and either two 1080p animated MP4 clips (`async let sq`, `async let tl`) or an unscaled full-resolution cover (`size: nil`) from Navidrome.
- **Suggested fix:** Defer `prepareNext()`, `planAutoMix()`, `syncCache()`, and animated-artwork / lock-screen downloads until `startupFinished(_:)` (when audio is actually playing, or after a ~2 s fallback), and honor `holdUntil` for AutoMix `prioritize` jobs until the current track has started (the blend is minutes away).
- **Confidence:** high

### [HIGH] Cold-launch `play()` ignores `isResolvingAddress`, binds to a stale LAN IP, and `servicesDidChange()` never reloads the stuck current track
- **Area:** Navidrome streaming
- **Where:** `KnightMusic/Core/Playback/PlayerEngine.swift:236-241`, `KnightMusic/Core/Playback/PlayerEngine.swift:302-327`, `KnightMusic/Core/Playback/PlayerEngine.swift:381-408`, `KnightMusic/Core/API/AddressResolver.swift:56-74`
- **Problem:** First, `AddressResolver.resolve()` waits for every higher-priority address to time out before returning a lower-priority winner (`guard let r = results[j] else { break }`): when off-LAN, Tailscale answers in ~150 ms, yet resolution stalls for the full `probeTimeout = 2.5` s waiting for the blackholed LAN IP. Second, while `resume()` waits for `isResolvingAddress`, `play()` does not — tapping any song on cold launch away from home builds an `AVPlayerItem` pointing at the cached dead LAN IP, which hangs for TCP SYN timeout (~60 s). Third, when `reresolveAddress()` switches to Tailscale and fires `servicesDidChange()`, it only calls `checkNextPreparedAddress()` — it never checks or reloads `tracked`. Combined with the dead `timeTick` watchdog, playback hangs indefinitely.
- **Suggested fix:** In `servicesDidChange()`, if `tracked` is a non-YouTube `.streaming` item whose URL does not match `currentBaseURL()` and it is buffering (or not yet ready), immediately reload `tracked` at `elapsedNow()`; also give `play()` the same fast address-resolution wait/handoff guard as `resume()`, and lower the LAN probe timeout (e.g., 0.8–1.0 s) or race with a short grace window once a fallback responds.
- **Confidence:** high

### [HIGH] `kickStartIfBuffered` (`52e83c7`) is skipped when `duration == 0`, burns all 3 kicks in one burst, and never resets
- **Area:** Navidrome streaming
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:628-633`, `KnightMusic/Core/Playback/PlayerEngine+Startup.swift:13`, `KnightMusic/Core/Playback/PlayerEngine+Startup.swift:22-33`, `KnightMusic/Core/Playback/PlayerEngine+Startup.swift:35-56`
- **Problem:** In `itemMetricsChanged`, `guard duration > 0 else { return }` exits before calling `kickStartIfBuffered(p)` — so transcoded streams (before duration resolves) and YouTube songs missing duration never receive quick-start kicks. When `kickStartIfBuffered` does fire, `player.playImmediately(atRate:)` updates `timeControlStatus` asynchronously; consecutive `loadedTimeRanges` KVO callbacks within milliseconds still see `.waitingToPlayAtSpecifiedRate`, incrementing `p.kicks` to `maxKicksPerStart` (3) on the very first start. Because `startupFinished` never resets `p.kicks = 0`, mid-song stall nudges are then permanently disabled.
- **Suggested fix:** Call `kickStartIfBuffered(p)` even when `duration <= 0`, add a cooldown timestamp (e.g. 1.5 s) between `playImmediately` kicks, and reset `p.kicks = 0` inside `startupFinished(_:)` once playback has been steady for a few seconds.
- **Confidence:** high

### [HIGH] Transcoded streams omit `estimateContentLength=true`, raw Ogg/Opus files fail to stream, and `preferredForwardBufferDuration` is unset
- **Area:** Navidrome streaming
- **Where:** `KnightMusic/Core/API/SubsonicClient.swift:74-81`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:10-14`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:30-35`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:261-287`, `KnightMusic/Core/Downloads/DownloadManager.swift:247-255`, `KnightMusic/Core/Downloads/DownloadManager.swift:784-785`
- **Problem:** On cellular, `AppSettings` defaults to `cellularMaxBitRate = 320, cellularFormat = "mp3"` (`AppSettings.swift:82-83`), triggering on-the-fly ffmpeg transcoding on Navidrome. `SubsonicClient.streamURL` never passes `estimateContentLength=true`, so Navidrome omits `Content-Length`, impairing AVPlayer's buffer/play-through calculation and seeking. Conversely, on Wi-Fi (`format=raw`), `PlayerEngine` does not replicate `DownloadManager`'s `playableFormats`/`unplayableFormats` check (`opus`/`ogg`/`oga`), so streaming an Opus/Ogg track from Navidrome passes `format=raw` straight to AVFoundation and immediately fails. Also, `AVPlayerItem.preferredForwardBufferDuration` is left at 0 (system default), letting AVFoundation buffer aggressively on high-bitrate FLAC.
- **Suggested fix:** Add `estimateContentLength=true` to `streamURL` when transcoding; force an AVFoundation-compatible format (e.g., `mp3` or `aac`) when `song.suffix` is in `unplayableFormats` (or `transcodeFormat` is `opus`); set a modest `preferredForwardBufferDuration` (e.g., 10–15 s) on streamed `AVPlayerItem`s.
- **Confidence:** high

### [MEDIUM] Non-handoff stream failures are never retried, skipping or stopping playback immediately
- **Area:** Navidrome streaming
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:692-749`
- **Problem:** `handleFailure(_:)` only retries a failed Navidrome stream if `pathChanged || addressChanged` (line 718). Any transient server hiccup, Tailscale relay reset, or socket EOF without an `NWPathMonitor` change falls straight through to `finishFailedItem()`, permanently blacklisting the entry in `failedEntryIds` and skipping the song (or stopping playback entirely on a 1-song queue because `min(max(order.count, 1), 5)` is `1`).
- **Suggested fix:** Allow 1–2 bounded retries at `elapsedNow()` for transient network/HTTP errors on the current stream (with brief backoff) before marking the entry failed and advancing.
- **Confidence:** high

### [MEDIUM] AutoMix server `Auth.check` has a 0% cache hit rate and uses HTTP/1.0 (no keep-alive)
- **Area:** Navidrome streaming
- **Where:** `server/automix/automix/service.py:196-219`, `server/automix/automix/service.py:241`, `KnightMusic/Core/API/SubsonicClient.swift:385-405`
- **Problem:** `SubsonicClient.authItems()` generates a brand-new random salt `s` on every URL (`Self.randomSalt()`), and `service.py` caches auth by `key = (user, query.get("t"), query.get("s"), query.get("p"))`. Every single `/automix/v1/*` request therefore misses the cache and makes a synchronous `ping.view` HTTP round-trip to Navidrome (up to 10 s timeout). Additionally, `Handler(BaseHTTPRequestHandler)` leaves `protocol_version = "HTTP/1.0"`, closing TCP/TLS connections after every single response (hurting `/plan`, `/yt/audio`, and `/recognize` over Tailscale).
- **Suggested fix:** Set `protocol_version = "HTTP/1.1"` on `Handler` (keeping accurate `Content-Length` headers as already sent), and either reuse a session salt per `SubsonicClient` (rotated periodically) or verify against a short-lived signed token/session on the AutoMix server.
- **Confidence:** high

---

## YouTube streaming

### [CRITICAL] Byte-by-byte async iteration (`for try await byte in bytes`) crushes YouTube streaming speed and blocks `actor YouTubeMusic`
- **Area:** YouTube streaming
- **Where:** `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:159-182`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:489-526`
- **Problem:** Both `YouTubeMusic.pickStream` (256 KB head probe) and `YouTubeResourceLoader.serve` (every chunk of the entire song) consume `URLSession.AsyncBytes` with `for try await byte in bytes { buffer.append(byte) }`. In Swift, `AsyncBytes` yields **one byte per async iterator step** — 262,144 async loop turns just to prefetch the head, and 4,000,000+ turns for a typical 4 MB M4A track. Even worse, `pickStream` executes inside `actor YouTubeMusic`: it hogs the actor during all 262K iterations (stalling search, suggestions, `head()` reads, and other stream resolutions) and **blocks returning `YTStream` until all 256 KB finish**, so `YouTubeResourceLoader` cannot even answer AVPlayer's initial 2-byte `contentInformationRequest` probe until the full 256 KB byte-by-byte download finishes.
- **Suggested fix:** Replace `session.bytes(for:)` + `for try await byte` with a `URLSessionDataDelegate` stream that forwards each `didReceive data: Data` chunk directly to `dataRequest.respond(with:)` (zero per-byte iteration); for the URL check in `pickStream`, use `session.data(for:)` on a small range (e.g. 64 KB) outside the actor's critical path (or skip downloading 256 KB synchronously before returning `YTStream`).
- **Confidence:** high

### [CRITICAL] Unhandled YouTube `n`-throttling / `signatureCipher`, huge serial fallback chain, and whole-file blocking download on server fallback
- **Area:** YouTube streaming
- **Where:** `KnightMusic/Core/YouTube/YouTubeMusic.swift:414-486`, `KnightMusic/Core/YouTube/YouTubeConfig.swift:74-99`, `server/automix/automix/youtube.py:134-162`, `server/automix/automix/service.py:274-281`
- **Problem:** `pickStream` only accepts formats with a direct `"url"` (`$0["url"] != nil`) and never transforms YouTube's `n` throttle query parameter — clients that return throttled URLs (e.g., `tv` / `TVHTML5`) download at ~40–60 KB/s (slower than real-time 128 kbps audio), causing constant stalls, while `signatureCipher` formats are rejected. When clients fail, `resolveStream` walks `playerOrder` **serially** (each with 20 s timeout, plus a `LOGIN_REQUIRED` retry calling serial `fetchVisitor` with 15 s × 2 timeouts), then runs `store.refreshAfterFailure()` (3 external fetches up to 20 s), re-fetches visitor, retries all clients serially a second time, and only then falls back to `/automix/v1/yt/audio/<videoId>`. On that fallback, `yt.audio_path(video_id)` (`youtube.py:152-156`) blocks until `yt-dlp` finishes downloading the **entire track** to disk before returning even `probeLength`'s `Range: 0-1` bytes (and retries with a 120 s `yt-dlp` self-update on error). Worst-case time-to-first-audio easily hits 30–90+ s.
- **Suggested fix:** Use short per-client timeouts (e.g. 5–6 s) and race/hedge the top two clients rather than serial 20 s waits; trigger config refresh in the background instead of blocking playback for a second full round; on the server fallback, return the resolved direct audio URL or stream `yt-dlp`'s stdout/progressive file instead of waiting for whole-file completion.
- **Confidence:** high

### [HIGH] Mid-song YouTube recovery breaks on URL expiry/CDN rotation, re-downloads 256 KB from byte 0, and never retries chunk errors
- **Area:** YouTube streaming
- **Where:** `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:107-145`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:217-230`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:705-707`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:730`
- **Problem:** Multiple defects break mid-song recovery on YouTube tracks:
  1. `var renewed = false` (`YouTubeResourceLoader.swift:93, 117`) allows at most one 403/410/404 renewal per `AVAssetResourceLoadingRequest` (which often spans the whole song via `requestsAllDataToEndOfResource`).
  2. On renewal, `sameRepresentation(stream, replacement)` (`line 218`) requires `old.client == new.client`: if the original client broke (the exact reason it returned 403) and a fallback client succeeded, playback aborts with `representationChanged`.
  3. `entityTag` (`line 94, 140`) is never cleared on renewal, so a renewed URL served from a different googlevideo CDN edge with a different `ETag` immediately throws `representationChanged`.
  4. Renewal calls `YouTubeMusic.shared.stream(videoId:)`, which wastes a 256 KB head download from byte 0 even when recovering at minute 3.
  5. Transient `URLError`s on `session.bytes(for:)` have zero retry, immediately failing the request; and `PlayerEngine.handleFailure` (`PlayerEngine+Playback.swift:705-730`) invalidates the cache asynchronously and immediately calls `finishFailedItem` (skipping/stopping) without retrying the song once.
- **Suggested fix:** Reset `entityTag = nil` and allow client changes on renewal as long as `contentLength` and `itag`/`mime` match; allow renewing whenever `stream.expires` is near or a fresh 403 occurs (bounded per minute, not once per loading request); add 2 quick retries on transient `URLError` per chunk; pass `skipHead: true` when renewing mid-song; and retry once in `handleFailure` after invalidating a YouTube stream.
- **Confidence:** high

### [MEDIUM] Serial chunk fetches without lookahead and wrong offline check in `prefetchUpcomingYouTube`
- **Area:** YouTube streaming
- **Where:** `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:107-193`, `KnightMusic/Core/Playback/PlayerEngine+Startup.swift:60-67`
- **Problem:** After the first 256 KB, `YouTubeResourceLoader` fetches each 512 KB–1 MB range strictly serially (waiting for one chunk to finish completely before sending the next HTTP `Range` request), incurring full RTT stalls between every chunk. Meanwhile `prefetchUpcomingYouTube()` guards `!services.isOffline` (which is `true` when Navidrome is unreachable, even though YouTube only needs `!services.isInternetOffline`), runs only on `startupFinished` (not on queue edits), and awaits prefetches serially.
- **Suggested fix:** Pipeline/prefetch the next chunk while draining the current one (using a small 2-chunk window), switch `prefetchUpcomingYouTube()` to `!services.isInternetOffline`, and also trigger it when upcoming YouTube tracks are added/reordered.
- **Confidence:** high

---

## Crash/stability

### [CRITICAL] `NSInvalidArgumentException` crash in `adoptTwin` from inserting an already-associated `AVPlayerItem` into a new `AVQueuePlayer`
- **Area:** Crash/stability
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+Retempo.swift:97-105`, `KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift:511`, `KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift:526-528`
- **Problem:** After an AutoMix handoff (`PlayerEngine+AutoMix.swift:511`), `prepareNext()` inserts `nextPrepared.item` (song C) into `player`. Seconds later, if `mixTail.tempo == .pending`, `tickTail()` (`line 527`) launches `startRetempo(.incoming, ...)` on a brand-new `AVQueuePlayer` (`job.twin`). When `adoptTwin(job)` runs (`PlayerEngine+Retempo.swift:100-104`):
  ```swift
  let queued = old.items().filter { $0 !== job.source.item }
  ...
  queued.forEach { old.remove($0) }
  player = job.twin
  for item in queued where player.canInsert(item, after: nil) { player.insert(item, after: nil) }
  ```
  In AVFoundation, an `AVPlayerItem` is permanently bound to the first `AVPlayer` it is added to — even after `old.remove($0)`. Inserting that item into `job.twin` throws an uncatchable Objective-C `NSInvalidArgumentException` (`"An AVPlayerItem cannot be associated with more than one instance of AVPlayer"`).
- **Suggested fix:** Do not transfer `AVPlayerItem`s from `old` to `job.twin`; remove them from `old`, clear `nextPrepared`, and call `prepareGaplessNext()` after swapping `player = job.twin` so a fresh `AVPlayerItem` is created for the new player.
- **Confidence:** high

### [CRITICAL] Off-queue `AVAssetResourceLoadingRequest` mutations and task-dictionary race in `YouTubeResourceLoader`
- **Area:** Crash/stability
- **Where:** `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:27-53`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:65-82`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:100-103`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:170-200`
- **Problem:** `shouldWaitForLoadingOfRequestedResource` launches `Task.detached` on the Swift cooperative thread pool and mutates `contentInformationRequest`, `dataRequest.respond(with:)`, and `request.finishLoading()` from arbitrary threads without synchronizing on `YouTubeResourceLoader.shared.queue` (the delegate queue on which AVFoundation delivers `didCancel`). Concurrent `respond(with:)` / `finishLoading()` against `didCancel` can crash inside `FigAssetResourceLoader` / `AVAssetResourceLoadingDataRequest` (`EXC_BAD_ACCESS` / `SIGABRT`). Furthermore, `Task.detached` starts *before* `tasks[key] = task` is recorded under `lock` (lines 31–37): a fast completion runs `finished(key)` before the insert, leaking the entry and risking removing a later request that reuses the same pointer `ObjectIdentifier`.
- **Suggested fix:** Dispatch all `contentInformationRequest`, `dataRequest.respond(with:)`, and `request.finishLoading` calls onto `self.queue` (checking `!request.isCancelled && !request.isFinished` on that queue), and guard `tasks` registration by checking completion or storing a token before starting work.
- **Confidence:** high

### [HIGH] Unvalidated `setRate(_:time:atHostTime:)` can throw `NSInvalidArgumentException`, and `automaticallyWaitsToMinimizeStalling` leaks `false`
- **Area:** Crash/stability
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift:622-624`, `KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift:634-654`, `KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift:571-598`, `KnightMusic/Core/Playback/PlayerEngine+Retempo.swift:106`
- **Problem:** `resumeAutoMixDecks()` (`lines 651-652`) calls `player.setRate(mainRate, time: player.currentTime(), atHostTime: start)` and `other.setRate(otherRate, time: other.currentTime(), atHostTime: start)` without verifying that either player has a `.readyToPlay` item or that `currentTime().isValid && currentTime().isNumeric`. Passing an invalid/indefinite `CMTime` or non-ready item throws an uncatchable `NSInvalidArgumentException`. Similarly, `pauseAutoMixDecks` moves a `.scheduled` session back to `.ready` (`line 623`), and `autoMixTick` later calls `schedule()` → `deck.setRate(...)` without re-prerolling. Finally, `adoptTwin` (`PlayerEngine+Retempo.swift:106`) and `resumeAutoMixDecks` (`line 649`) set `player.automaticallyWaitsToMinimizeStalling = false`, and `cancelMix()` never restores it to `true`, breaking stall handling for subsequent streamed tracks.
- **Suggested fix:** Validate `status == .readyToPlay` and `currentTime().isValid && currentTime().isNumeric` (falling back to `settleAutoMix(keepIncoming: true)` if invalid) before calling `setRate(_:time:atHostTime:)`; re-preroll after pausing a scheduled deck; restore `player.automaticallyWaitsToMinimizeStalling = true` in `cancelMix` and `activate`.
- **Confidence:** high

### [MEDIUM] Real-time audio thread Swift `Array` deallocations in `MixTap` and mid-playback `item.audioMix` mutation
- **Area:** Crash/stability
- **Where:** `KnightMusic/Core/AutoMix/MixTap.swift:135-145`, `KnightMusic/Core/AutoMix/MixTap.swift:302-327`, `KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift:413-420`
- **Problem:** `MixTapContext.process` runs inside CoreAudio's real-time `tapProcess` callback and executes `if let latest = automation.snapshot() { program = latest }` and `Equalizer.snapshot()`. Both `MixAutomation.Program` (containing `Curve.times: [Double]`, `values: [Float]`) and `Equalizer.Program` (`gains: [Float]`) own heap-allocated Swift arrays — replacing `program` invokes `swift_release`/`free()` on the real-time audio render thread, risking priority inversion, clicks, or real-time watchdog dropouts. Separately, `attachTap` runs in a background `Task` after `player.play()`, assigning `item.audioMix = mix` mid-playback, which can glitch or stall active playback.
- **Suggested fix:** Store fixed-size tuples/buffers or defer old `Program` release to a non-RT reclamation queue; for local files, avoid attaching the tap mid-playback when AutoMix/EQ/meter aren't immediately active (or await `MixTap.attach` only for the ~5 ms local track load before `play()`).
- **Confidence:** medium

### [MEDIUM] Synchronous main-thread DB + filesystem scans on cold launch in `StreamCache.configure` and `DownloadManager.configure`
- **Area:** Crash/stability
- **Where:** `KnightMusic/Core/Playback/StreamCache.swift:61-91`, `KnightMusic/Core/Playback/StreamCache.swift:95-114`, `KnightMusic/Core/Downloads/DownloadManager.swift:117-166`, `KnightMusic/App/ServiceWiring.swift:172-174`
- **Problem:** At launch, `ServiceWiring` calls `downloads.configure(...)` and `player.configure(...)` → `streamCache.configure(...)` synchronously on `@MainActor`. Both execute blocking `database.read` calls and iterate over every cached/downloaded song calling `FileManager.default.fileExists` (plus `contentsOfDirectory` + `removeItem` in `StreamCache`) on the main thread. On large libraries (hundreds/thousands of offline files), this blocks UI startup and risks iOS launch watchdog termination (`0x8badf00d`).
- **Suggested fix:** Move the initial DB fetch and filesystem reconciliation onto a background `Task.detached(priority: .userInitiated)` and publish the resulting index back to `@MainActor`.
- **Confidence:** high

---

## YT search

### [HIGH] 5 parallel InnerTube `/search` requests fire every 200 ms while typing, and implemented `suggestions()` is never wired up
- **Area:** YT search
- **Where:** `KnightMusic/UI/Search/SearchView.swift:96-114`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:120-139`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:163-165`, `KnightMusic/Core/YouTube/YouTubeParser.swift:213-215`
- **Problem:** `SearchView` debounces typing for only `200 ms` (`line 105`), which is suitable for local SQLite FTS5 but far too aggressive for YouTube Music. Every brief pause while typing triggers `YouTubeMusic.shared.search(text)`, which fires **5 separate InnerTube POST `/search` requests** (`songs`, `videos`, `albums`, `artists`, `playlists`) and awaits *all five* (`await [songs, videos, albums, artists, playlists]`) before showing any result — meaning the slowest request blocks the whole screen. Meanwhile `YouTubeMusic.suggestions(_:)` and `YouTubeParser.suggestions(_:)` are already implemented and **never called anywhere**, depriving users of instant typeahead suggestions and forcing full 5-request searches on incomplete prefixes.
- **Suggested fix:** Show live `YouTubeMusic.shared.suggestions(query)` while typing (debounced ~200–250 ms, 1 lightweight request) and run full search on suggestion tap, Return/submit, or a longer debounce (500–600 ms); fetch unfiltered search first (1 request) for `.top` and load category-filtered endpoints lazily when the user taps a scope chip.
- **Confidence:** high

### [HIGH] No "Top Result" card or spell-correction ("Did you mean"), because unfiltered search is skipped
- **Area:** YT search
- **Where:** `KnightMusic/Core/YouTube/YouTubeMusic.swift:120-139`, `KnightMusic/Core/YouTube/YouTubeParser.swift:209-211`, `KnightMusic/UI/Search/YouTubeSearchResultsView.swift:72-97`
- **Problem:** Unlike Library search (`SearchView.swift:274, 375-417`), YouTube Music search never shows a "Top Result". Because `YouTubeMusic.search()` skips YouTube Music's unfiltered `search` endpoint (which returns `musicCardShelfRenderer` — YouTube's ranked Top Result — and `didYouMeanRenderer` / `showingResultsForRenderer`), `YouTubeSearchResultsView` always puts 6 `Songs` first even when the user searches an exact artist name (e.g. `"Daft Punk"`) or album title, and typos silently yield weak matches with no spell-correction prompt.
- **Suggested fix:** Query unfiltered `search` for `.top`, parse `musicCardShelfRenderer` into a `Top Result` card (matching Library search's layout) and `didYouMeanRenderer` into a tappable correction banner, and render sections in the order YouTube Music ranks them.
- **Confidence:** high

### [HIGH] Results flash to skeletons on every keystroke, old errors stick on screen, and Videos has no scope chip
- **Area:** YT search
- **Where:** `KnightMusic/UI/Search/YouTubeSearchResultsView.swift:24-46`, `KnightMusic/UI/Search/YouTubeSearchResultsView.swift:88-100`, `KnightMusic/UI/Search/YouTubeSearchResultsView.swift:138-157`, `KnightMusic/UI/Search/SearchView.swift:25-32`, `KnightMusic/UI/Search/SearchView.swift:108`
- **Problem:** Four UX paper-cuts stack together:
  1. `else if let results, resultsQuery == query` (`line 32`) immediately replaces visible results with `SkeletonRowList(count: 6)` on every edit (and for the first 200 ms of typing when `debouncedQuery` is still `""`, showing a skeleton before any search even starts).
  2. `search()` (`lines 138-156`) does not clear `errorMessage = nil` when starting a new query, so an earlier failure screen stays stuck until a new search succeeds.
  3. `SearchScope` (`SearchView.swift:25-32`) has no `.videos` option; tapping the "Videos" section header (`line 90`) switches to `.songs`, where all videos are buried at the bottom of `results.songs + results.videos`.
  4. `SearchView.swift:108` resets `scope = .top` on every query edit even when the user deliberately filtered to `Artists` or `Albums`.
- **Suggested fix:** Keep previous `results` visible with a subtle inline spinner while loading a new query; clear `errorMessage = nil` at the start of `search()`; add a `.videos` chip (when `source == .youTube`) and preserve the selected `scope` across edits for the same session.
- **Confidence:** high

### [MEDIUM] No pagination, hardcoded `en`/`US` locale, and tapping a song queues unrelated search results
- **Area:** YT search
- **Where:** `KnightMusic/Core/YouTube/YouTubeParser.swift:209-211`, `KnightMusic/Core/YouTube/YouTubeConfig.swift:18-19`, `KnightMusic/UI/Search/YouTubeSearchResultsView.swift:133`, `KnightMusic/UI/YouTube/YouTubeComponents.swift:168-170`
- **Problem:** (a) `YouTubeParser.search` ignores `continuation(in: root)`, so users can never load page 2+ in any scope; (b) `YouTubeClientProfile.context` hardcodes `"hl": "en", "gl": "US"` instead of `Locale.current`, biasing search results and titles toward US English instead of the user's region/language; (c) tapping a song in `YouTubeSearchResultsView` uses `YTSongList`, which calls `player.play(songs, startAt: index)` — queuing the other 5 unrelated search hits (often covers/remixes of the same title) and making `prefetchUpcomingYouTube` prefetch them, instead of starting a radio/station from the tapped song like `YTItemTile` (`YouTubeComponents.swift:98`) does.
- **Suggested fix:** Extract and paginate search continuation tokens per scope; derive `hl`/`gl` from `Locale.current` (with fallback `"en"`/`"US"`); and play a single tapped search song via `startStation(from:)` (or single-track play) rather than queuing the search result slice.
- **Confidence:** high

---

## Recognition

### [CRITICAL] Hardcoded 5-second blind sleep before the very first attempt, followed by 5–7 s retry gaps
- **Area:** Recognition
- **Where:** `KnightMusicWidgets/Shared/RecognitionClient.swift:128-162`
- **Problem:** `RecognitionLoop` sets `attemptOffsets = [5, 10, 16, 23, 30]` and executes `try await clock.sleep(until: start + .seconds(offset))` before taking a clip and calling `RecognitionClient.identify`. Even with crystal-clear music, the user is forced to wait **5 full seconds** before the first byte is even sent (plus upload + server + Shazam RTT = ~7–10 s minimum). If the first window hits a quiet break, the next attempt does not even fire until `t = 10 s`, then `16 s`, `23 s`, `30 s`.
- **Suggested fix:** Start the first recognition attempt as soon as ~3 s of non-silent audio is buffered (poll every 0.5 s from `t = 2.5 s` until `rms >= silenceRMS`, then retry at ~`[3, 6, 10, 15, 21]` s), overlapping capture with the in-flight request.
- **Confidence:** high

### [HIGH] Serial endpoint probing with a 12-second timeout per unreachable address repeats on every retry
- **Area:** Recognition
- **Where:** `KnightMusicWidgets/Shared/RecognitionClient.swift:85-117`, `KnightMusic/Core/Recognition/ShazamService.swift:267-280`, `server/automix/automix/recognize.py:9`
- **Problem:** `RecognitionClient.identify` iterates `for endpoint in credentials.endpoints` **serially** with `timeoutInterval = 12` s and never remembers which endpoint answered. When `addresses[0]` is a blackholed LAN IP (away from home, especially in the Broadcast Extension or before `AddressResolver` finishes), **every attempt** in `attemptOffsets` hangs 12 s on the dead LAN IP before trying Tailscale (up to 60 s wasted across 5 attempts). Moreover, iOS's 12 s timeout is shorter than the server's `TIMEOUT_SECONDS = 20` (`recognize.py:9`), causing premature client timeouts and duplicate overlapping requests while the server is still waiting on Shazam.
- **Suggested fix:** Race all configured endpoints concurrently (or try the last working endpoint first with a 2–3 s LAN timeout before hedging to Tailscale), cache the winning endpoint across retries in `RecognitionLoop`, and align timeouts (e.g., server 10 s, client 12 s).
- **Confidence:** high

### [HIGH] Server runs `/automix/v1/recognize` under `Nice=10` / `CPUWeight=20` / `IOSchedulingClass=idle` with a fresh `asyncio.run` + `Shazam()` per request
- **Area:** Recognition
- **Where:** `server/automix/automix/recognize.py:51-64`, `server/automix/deploy/knight-automix.service:9`, `server/automix/deploy/knight-automix.service:16-18`, `server/automix/automix/service.py:241`, `server/automix/automix/service.py:529-545`
- **Problem:** Every recognition POST runs `asyncio.run(Shazam().recognize(clip))` inside a fresh event loop and brand-new `Shazam()` / `aiohttp` client (paying a new TCP+TLS handshake to `amp.shazam.com` on every attempt). Worse, it lives inside the `knight-automix.service` systemd unit configured with `Nice=10`, `CPUWeight=20`, and `IOSchedulingClass=idle` alongside a 4-thread PyTorch analysis worker (`AUTOMIX_THREADS=4`), so recognition requests are CPU-, GIL-, and I/O-starved whenever AutoMix is analyzing tracks or Navidrome is serving audio.
- **Suggested fix:** Keep a single long-lived background `asyncio` event loop and reusable `Shazam` / `aiohttp.ClientSession` for `/recognize`, and run the HTTP API (or a separate lightweight recognize/API worker) at normal priority instead of `IOSchedulingClass=idle` / `CPUWeight=20`.
- **Confidence:** high

### [MEDIUM] Uncompressed WAV built with 192K loop appends, RT-thread array shifts, `.default` mic mode, and active playback not paused
- **Area:** Recognition
- **Where:** `KnightMusicWidgets/Shared/RecognitionClient.swift:165-201`, `KnightMusicWidgets/Shared/RecognitionClient.swift:226-255`, `KnightMusic/Core/Recognition/ShazamService.swift:182-200`, `KnightMusic/Core/Recognition/ShazamService.swift:293-307`, `KnightMusic/UI/Recognition/MusicRecognitionSheet.swift:229-231`
- **Problem:** (a) `PCMClipCollector.wav(_:)` builds a ~384 KB uncompressed WAV via `samples.forEach { put($0) }` (192,000 individual `withUnsafeBytes` + `data.append` calls) and uploads 384 KB on every retry; (b) `PCMClipCollector.append` allocates a new `AVAudioPCMBuffer`, locks an `NSLock`, and calls `samples.removeFirst(...)` (O(N) shift of ~256K elements) on the audio tap thread; (c) `ShazamService.startCapture` uses `mode: .default` instead of `.measurement` and leaves `app?.player` playing (`.mixWithOthers`), so Duet's own music bleeds into the mic; (d) `resolveLocalMatch` runs an unindexed `LIKE '%...%'` scan over the whole `song` table while blocking all action buttons behind `"Checking Your Library…"`.
- **Suggested fix:** Copy `samples` into `Data` in one `withUnsafeBytes` append (and use a ring buffer); pause `app?.player` during mic capture (restoring on stop via existing `playerWasPlaying`); use `.measurement` mode; and query the existing `songFts` FTS5 table in `resolveLocalMatch`.
- **Confidence:** high

---

## Other

### [MEDIUM] Background offline downloads (`maxForegroundAdmission = 16`) are never paused or throttled while a stream starts
- **Area:** Other
- **Where:** `KnightMusic/Core/Downloads/DownloadManager.swift:31`, `KnightMusic/Core/Downloads/DownloadManager.swift:519-565`
- **Problem:** `DownloadManager` admits up to `16` concurrent downloads against the same Navidrome server (`maxForegroundAdmission = 16`). If the user downloads an album or has `AutoDownloader` active, those transfers (and any associated Navidrome ffmpeg transcodes) compete directly with active audio streaming.
- **Suggested fix:** Cap concurrent active downloads to 2–3 (especially when transcoding) or lower priority / pause admissions while `PlayerEngine` is starting or buffering a stream.
- **Confidence:** high

### [LOW] `ServiceWiring` spawns a redundant YouTube warm-up task on every session/address change
- **Area:** Other
- **Where:** `KnightMusic/App/ServiceWiring.swift:152-162`
- **Problem:** The `addSessionObserver` closure runs on every LAN↔Tailscale address switch and spawns a new detached 3-second sleep + `YouTubeMusic.shared.warmUp()` task each time.
- **Suggested fix:** Gate `warmUp()` behind a one-time flag (or let `YouTubeMusic.warmUp()` short-circuit immediately before sleeping).
- **Confidence:** high

---

## Top 5

1. **YouTube byte-by-byte async reads (`for try await byte in bytes`) on `YouTubeResourceLoader` & `actor YouTubeMusic`** (`YouTubeResourceLoader.swift:163`, `YouTubeMusic.swift:512`) — millions of per-byte async steps crush streaming speed and stall the `YouTubeMusic` actor; switch to chunked `URLSessionDataDelegate` delivery.
2. **Dead 6-second stall watchdog + ignored `playbackStalledNotification` + cold-launch dead LAN IP hang** (`PlayerEngine+Playback.swift:548-563`, `PlayerEngine.swift:236-241`, `AddressResolver.swift:56-74`) — `addPeriodicTimeObserver` stops firing while buffering, leaving stalled streams and stale-LAN starts frozen until manually stopped; use a wall-clock buffering watchdog, observe `playbackStalledNotification`, and reload `tracked` in `servicesDidChange()`.
3. **AutoMix `urgent` caching + gapless pre-insert + animated artwork defeat `52e83c7`'s startup hold** (`PlayerEngine+Playback.swift:172-180`, `PlayerEngine+AutoMix.swift:189`, `StreamCache.swift:263`, `NowPlayingCenter.swift:72-81`) — full-speed next-song downloads and 1080p artwork clips race the starting song immediately; defer all of them until `startupFinished(_:)`.
4. **Hard AVFoundation crashes in `adoptTwin` (reused `AVPlayerItem`), `YouTubeResourceLoader` (off-queue request mutations), and `resumeAutoMixDecks` (unvalidated `setRate`)** (`PlayerEngine+Retempo.swift:100-104`, `YouTubeResourceLoader.swift:31-38, 172`, `PlayerEngine+AutoMix.swift:651-652`) — directly explain intermittent playback crashes.
5. **Recognition 5 s blind wait + repeated 12 s dead-LAN serial timeouts + low-priority server** (`RecognitionClient.swift:87-115, 130-141`, `recognize.py:59`, `knight-automix.service:16-18`) — start first attempt at ~3 s once audio is heard, race/cache working endpoints, reuse `Shazam()`/`asyncio` loop, and move `/recognize` off `IOSchedulingClass=idle`.
