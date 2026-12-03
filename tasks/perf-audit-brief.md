# Deep audit brief: streaming speed, crashes, YouTube Music search, music recognition

You are one of three independent auditors (Claude, Gemini, GPT). Each of you audits the SAME scope on your own.
**READ ONLY. Do not edit, create, delete, commit or push any file except your one report file named below.**
Do not run builds (there is no Mac; Swift won't compile here). Do not install anything.

## The app
Repo root: `/home/knight/Desktop/projects/knight-music`. Native iOS 26 SwiftUI app "Duet" (`KnightMusic/`), a client for a
personal Navidrome server (OpenSubsonic API) plus YouTube Music (InnerTube, no official API), AVFoundation playback,
GRDB local mirror, Nuke images, ShazamKit recognition. Read `CLAUDE.md` and `docs/CLAUDE-full-reference.md` first for the map.
The current branch `perf/instant-streaming` already tried some speedups (commit 52e83c7: quick start, YouTube head prefetch,
startup cache hold). Look at `git show 52e83c7 --stat` and judge whether that work is correct and enough.

## What the user reports
1. Streaming is **very slow** to start (both Navidrome songs and YouTube Music songs), and **sometimes crashes**, or playback
   **stops / stalls** and they have to stop it manually.
2. **YouTube Music search is not user friendly** (slow, poor results, bad flow, missing features, ranking, typing lag, etc.).
3. **Music recognition (ShazamKit / "Recognize" sheet) takes a lot of time** to give a result.
4. Anything else you find that hurts speed, stability or UX.

## Where to look (start here, follow the code wherever it leads)
- Playback: `KnightMusic/Core/Playback/` (PlayerEngine*.swift, StreamCache.swift, PlaybackSupport.swift, AudioSessionController.swift,
  NowPlayingCenter.swift, RemoteCommands.swift, Scrobbler.swift), `KnightMusic/Core/API/SubsonicClient.swift` (stream URLs,
  transcoding params, timeouts), `KnightMusic/Core/Downloads/` (DownloadManager, caching interplay).
- YouTube: `KnightMusic/Core/YouTube/` (YouTubeMusic.swift, YouTubeResourceLoader.swift, YouTubeParser.swift, YouTubeConfig*.swift),
  how a YouTube stream URL is resolved (player endpoint, client type, signature/n-param, expiring URLs, range requests,
  AVAssetResourceLoader delegate correctness, throttling).
- Search UI: `KnightMusic/UI/Search/` (SearchView.swift, YouTubeSearchResultsView.swift, SearchFilterBar.swift), `KnightMusic/UI/YouTube/`.
- Recognition: `KnightMusic/Core/Recognition/ShazamService.swift`, `YouTubeTrackMatcher.swift`,
  `KnightMusic/UI/Recognition/MusicRecognitionSheet.swift`.
- Also the Navidrome server side config if relevant: `server/`.

## What to hunt for
- Time-to-first-audio: serial awaits that could run in parallel, network round-trips before play, waiting for full
  metadata/artwork/DB writes before starting audio, AVPlayer settings (`automaticallyWaitsToMinimizeStalling`,
  `preferredForwardBufferDuration`, `AVURLAsset` options), transcoding/format choice (e.g. forcing transcode, `maxBitRate`,
  `format=raw`), HTTP timeouts, resource loader chunk sizes, cache warmup blocking the main thread.
- Crashes: force unwraps, array index out of range, data races (non-Sendable state touched off the main actor, resource loader
  delegate queues), continuation misuse (resumed twice / never), KVO observers not removed, AVPlayer item reuse, audio session
  interruptions, memory blowups (whole files in memory), recursion, deadlocks.
- Stalls/stops: no stall recovery, no retry on expired YouTube URLs (403 after a few hours), no reconnect after network change,
  wrong handling of `AVPlayerItem.status == .failed`, `playbackStalled` notifications ignored, preload of next item missing.
- Search: debounce, cancellation of in-flight requests, result ranking, which InnerTube params/filters are used, suggestions,
  history, empty/error states, main-thread parsing, pagination.
- Recognition: how long it listens, signature generation settings, `SHSession` vs `SHManagedSession`, whether it streams audio
  buffers as they come or waits for a fixed duration, matching/lookup work done after the match (e.g. YouTube matching blocking
  the result), audio session category switches, permission flow delays.

## Report format (important)
Write your full report to the file named in your task line. For every finding:
`### [SEVERITY] Short title` (SEVERITY = CRITICAL / HIGH / MEDIUM / LOW), then
- **Area:** Navidrome streaming | YouTube streaming | Crash/stability | YT search | Recognition | Other
- **Where:** `path/File.swift:line` (real lines you actually read)
- **Problem:** what is wrong and why it causes slowness/crash/bad UX (be concrete, quote the code briefly)
- **Suggested fix:** one or two lines (do NOT apply it)
- **Confidence:** high / medium / low
Group by area, most severe first. Only report things you verified in the code. No generic advice without a code location.
End with a short "Top 5" list.
