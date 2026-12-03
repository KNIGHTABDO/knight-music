B1 done — Successor preparation, AutoMix planning, and new background transfers wait for ready plus 3 seconds or 10 seconds buffered. Very short local tracks prepare on readiness.  
B2 done — Save-ahead skips the current stream and cancels any cache transfer for it.  
B3 done — Lock-screen metadata publishes first. Static artwork renders off the main actor.  
B4 done — New playback waits up to 1.5 seconds for address resolution. Address changes reload the Navidrome stream at the same position.  
B5 done — YouTube successor prefetch uses internet availability and respects manual offline mode.  
B6 done — Cellular defaults to 256 kbps MP3 and Wi-Fi defaults to raw. Existing settings are preserved, and transcoding requests estimated length.  
B7 done — Streams request 20 seconds of forward buffer. Quick-start kicks work with unknown duration and reset for new starts and seeks.  
B8 done — Download validation runs off the main actor. Failed copies are retired and queued for replacement, with streaming fallback when available.  
B9 done — Cache scanning and queue reconstruction run off the main actor. Cold-launch Resume waits for restore.  
B10 done — Account teardown stops playback, clears the queue and stream cache, and cancels pending playback work.  
N5 done — Account switches and logout run playback teardown before closing the old database.  
B11 done — Cache lookup and admission match quality. Generation and transfer tokens reject stale writes, and eviction updates the index under the lock.  
C1 done — Up to three clients race with six-second deadlines. The persisted client gets first chance, and the winner cancels the other attempts.  
C2 done — The candidate URL returns before the 64 KB verification probe. Only a validated 206 updates `lastGoodClient`.  
C3 done — The URLSession data delegate receives byte blocks and forwards initial bytes as they arrive.  
C4 done — Each item shares a read-ahead buffer budgeted at 8 MB, with up to two ranges fetched ahead.  
C5 done — Transient range failures retry three times with backoff. Expired direct URLs renew at the requested offset when the representation matches.  
C6 done — The per-item delegate queue owns AVFoundation request callbacks, cancellation, and content information.  
C7 done — HTTP 200 bodies with a known total are sliced to the requested bytes and canceled early.  
C8 done — The client streams HTTP ranges from finalized server M4A files. Cold requests wait for the byte layout to stabilize.  
C9 done — The server uses existing ffmpeg to convert WebM/Opus to AAC/M4A. Direct AVPlayer URLs use AAC.  
C10 done — Stream metadata is capped at 200 entries. Prefetch follows the actual successor and cancels obsolete resolutions when no other caller needs them.

**Changed files**

- `KnightMusic/App/{AppActionRouter,AppModel,ServiceWiring}.swift`
- `KnightMusic/Core/API/SubsonicClient.swift`
- `KnightMusic/Core/Downloads/DownloadManager.swift`
- `KnightMusic/Core/Playback/{NowPlayingCenter,PlayQueueStore,PlayerEngine,StreamCache}.swift`
- `KnightMusic/Core/Playback/PlayerEngine+{AutoMix,Persistence,Playback,Startup}.swift`
- `KnightMusic/Core/Support/AppSettings.swift`
- `KnightMusic/Core/YouTube/{YouTubeAudioDownloader,YouTubeMusic,YouTubeRangeTransfer,YouTubeResourceLoader}.swift`
- `server/automix/automix/{service,youtube}.py`
- [round2-report.md](/home/knight/Desktop/projects/knight-music/notes/codex-v19/round2-report.md)

**Claude checks**  
Verify Xcode compilation, LAN and Tailscale startup timing, cold restore, account switching, offline repair, AutoMix and gapless handoffs, YouTube seeking and recovery after network loss, and deployed server 206, 416, and Opus conversion. Source review only. No build or tests run.