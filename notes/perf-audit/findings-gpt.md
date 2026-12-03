# Duet performance and stability audit

Static review of `perf/instant-streaming` at `5b520a6`, including the patch in `52e83c7`. I traced the normal tap-to-play, restored queue, gapless, network handoff, search, mic, and ReplayKit paths. Device timings, crash logs, and live Navidrome configuration were unavailable. High confidence indicates a behavior established by the code. Where the impact depends on a provider, codec, or AVFoundation callback, the finding states that condition.

**Assessment of `52e83c7`.** The two-second contiguous-buffer kick is a bounded improvement once AVFoundation has a ready item and playable bytes. It respects playback intent, seeks, and transition ownership. The 256 KiB head cache has a fixed entry cap, and 64 KiB loader flushes reduce the wait for a full data range. Reusing the last working YouTube client, sharing an in-flight resolution, warming visitor data, and moving the current song’s cache job behind upcoming songs can help. The patch still leaves cold-start round trips in series, accepts failed range probes, defers only newly queued background cache work, and adds buffer nudges without a wall-clock recovery deadline. Its log measures a player state transition and omits some start paths.

## Crash/stability

### [HIGH] A stalled item can outlive its recovery trigger

- **Area:** Crash/stability
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:444`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:461`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:538`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:574`, `KnightMusic/Core/Playback/PlayerEngine+Startup.swift:35`, `KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift:257`, `KnightMusic/UI/Player/PlayerTransportBar.swift:62`
- **Problem:** The six-second recovery check runs inside the media-time observer, behind the scrub and pending-seek guards, and requires a path or address change. The AutoMix code explicitly notes that this observer goes quiet when the deck stalls. Item notifications cover end and failure only. The startup nudge requires an already-ready item and more buffered media, so a frozen buffer or item stuck at unknown has no independent escape. After a path event, the explicit retry also exits for YouTube. Meanwhile `status != .paused` marks AVPlayer’s waiting state as playing and the primary transport keeps showing Pause.
- **Suggested fix:** Add an item-scoped, monotonic no-progress deadline driven by wait, seek, and stall events. Recover the active entry at its position within a bounded budget, expose buffering and Retry, and cancel recovery when the user pauses or the item changes.
- **Confidence:** high

### [HIGH] Failed offline files permanently shadow the stream

- **Area:** Crash/stability
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:37`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:692`, `KnightMusic/Core/Downloads/DownloadManager.swift:203`, `KnightMusic/Core/Downloads/DownloadManager.swift:713`
- **Problem:** Source resolution always picks an existing completed download. Playback failure falls back only for `.cached` items. A damaged or subsequently unreadable completed download is still selected on every explicit retry, while failures of that file as the successor blacklist the queue entry. Initial download validation opens the file and checks length and size, so a valid header or a file damaged after verification can still pass the selection gate.
- **Suggested fix:** Temporarily bypass the failed downloaded representation and try the same queue entry from the cache or network at its last position. Surface an offline-copy repair action and reserve queue skipping for exhausted sources.
- **Confidence:** high

### [MEDIUM] Ready-to-play resets the failure budget before any progress

- **Area:** Crash/stability
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:604`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:733`, `KnightMusic/Core/Playback/PlayerEngine+Startup.swift:21`
- **Problem:** `consecutiveFailures = 0` runs on `.readyToPlay`. If multiple entries become ready and then fail as reads continue, each readiness event erases the previous failure, so the purported five-failure ceiling can be bypassed and the queue advances through more songs. This can happen before meaningful playback, for example when initial media bytes are valid but subsequent reads fail.
- **Suggested fix:** Reset the consecutive-failure counter after sustained playback progress. Keep per-entry retry budgets and the queue-wide failure limit independent.
- **Confidence:** high

### [MEDIUM] Multiple failure callbacks can launch overlapping handoffs

- **Area:** Crash/stability
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:267`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:470`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:548`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:652`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:715`
- **Problem:** Item status KVO and failed-to-end notifications both call `handleFailure`. The failure branch starts a handoff without checking or setting `isRetryingHandoff`, which only guards the stall/path triggers. If failure notifications arrive while a handoff is awaiting resolution, the same item can consume both retry slots or hit the limit and be skipped while its earlier handoff is still in progress. The failed-to-end notification also discards its error payload, leaving `item.error` or “Unknown playback error.”
- **Suggested fix:** Make failure and handoff single-flight per item generation and retain the first concrete error, including the error supplied with the failed-to-end notification.
- **Confidence:** medium

### [MEDIUM] Cancelled cache jobs can still publish into a newer cache

- **Area:** Crash/stability
- **Where:** `KnightMusic/Core/Playback/StreamCache.swift:61`, `KnightMusic/Core/Playback/StreamCache.swift:170`, `KnightMusic/Core/Playback/StreamCache.swift:190`, `KnightMusic/Core/Playback/StreamCache.swift:299`, `KnightMusic/Core/Playback/StreamCache.swift:318`, `KnightMusic/Core/Playback/StreamCache.swift:369`
- **Problem:** `retainOnly` and `clear` unregister jobs before cancelling them. A detached job that has passed `Task.checkCancellation()` can still remove or replace the shared destination, publish its index entry, and schedule its DB write after the clear or after another job for the same ID was admitted. The DB reference is replaced under lock in `configure` but read unlocked by `write`, including from detached jobs. The current cancellation guard protects the active-slot cleanup only.
- **Suggested fix:** Give transfers unique staging paths, bind them to a cache generation and DB, and arbitrate commit, removal, and eviction on a serialized owner. Drop late callbacks from superseded attempts.
- **Confidence:** high

### [MEDIUM] Out-of-range duration and lyric timestamps can trap

- **Area:** Crash/stability
- **Where:** `KnightMusic/Core/YouTube/YouTubeParser.swift:72`, `KnightMusic/Core/YouTube/YouTubeParser.swift:115`, `KnightMusic/Core/YouTube/YouTubeParser.swift:304`, `KnightMusic/Core/YouTube/YouTubeLyrics.swift:61`, `KnightMusic/UI/Player/LyricsView.swift:129`
- **Problem:** YouTube duration parsing accepts arbitrarily long leading components and colon groups, then reduces with `$0 * 60 + (Int($1) ?? 0)`. A leading value of `Int.max` followed by `:00` passes the regex and integer conversion, then traps at multiplication. The separate LRC parser converts unchecked double milliseconds to `Int`, which also traps for a timestamp outside the representable range. These are input-level traps reachable from search, radio, or lyrics. A connection to the reported field crashes is unverified.
- **Suggested fix:** Bound duration and timestamp syntax and values, use checked arithmetic and conversion, and skip out-of-range metadata.
- **Confidence:** high

### [MEDIUM] Remote command focus is read across threads without synchronization

- **Area:** Crash/stability
- **Where:** `KnightMusic/Core/Playback/RemoteCommands.swift:15`, `KnightMusic/Duet/DuetMedia.swift:12`, `KnightMusic/Duet/DuetMedia.swift:40`, `KnightMusic/Duet/DuetMedia.swift:90`
- **Problem:** The MediaPlayer command callback reads `movieHasFocus` before its main-actor hop. Duet declares this value `nonisolated(unsafe)` and changes it on the main actor. The code supplies no synchronization for its explicitly intended off-main readers, so a remote command concurrent with a music/movie switch can route against stale focus. The command also returns success before the deferred handler executes.
- **Suggested fix:** Isolate focus access and command dispatch together or use a synchronized focus snapshot with a main-actor recheck before executing the command.
- **Confidence:** medium

### [MEDIUM] Audio-session activation failure does not change transport intent

- **Area:** Crash/stability
- **Where:** `KnightMusic/Core/Playback/AudioSessionController.swift:34`, `KnightMusic/Core/Playback/PlayerEngine.swift:323`, `KnightMusic/Core/Playback/PlayerEngine.swift:373`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:170`
- **Problem:** Category and activation errors are logged and swallowed. Play and resume still set playback intent, request play, and optimistically publish a playing state. During an audio-session conflict, this leaves the caller without a reason or a way to decide whether to retry activation. Interruption callbacks only cover interruptions the session actually reports.
- **Suggested fix:** Return activation errors to the transport, show the specific recoverable state, and resume on an eligible interruption end or explicit retry.
- **Confidence:** high

### [LOW] A cancelled remote seek loop can drop the new loop’s handle

- **Area:** Crash/stability
- **Where:** `KnightMusic/Core/Playback/RemoteCommands.swift:67`, `KnightMusic/Core/Playback/RemoteCommands.swift:72`, `KnightMusic/Core/Playback/PlayerEngine.swift:461`
- **Problem:** A second begin-seeking cancels the previous task and installs a new `seekTask`. After cancellation wakes its sleep, the old task still runs `self?.seekTask = nil`. A subsequent end-seeking then has no handle for the live loop, which can continue issuing exact seeks every 350 ms.
- **Suggested fix:** Tag press-and-hold sessions with a generation, and allow only the owning loop to clear the handle.
- **Confidence:** high

## Navidrome streaming

### [HIGH] Startup still competes with gapless, full cache fills, and offline downloads

- **Area:** Navidrome streaming
- **Where:** `KnightMusic/Core/Support/AppSettings.swift:89`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:170`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:308`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:383`, `KnightMusic/Core/Playback/PlayerEngine+Startup.swift:15`, `KnightMusic/Core/Playback/StreamCache.swift:238`, `KnightMusic/Core/Playback/StreamCache.swift:260`, `KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift:187`, `KnightMusic/Core/Downloads/DownloadManager.swift:29`, `KnightMusic/Core/Downloads/DownloadManager.swift:519`
- **Problem:** Gapless and AutoMix default on. Activation inserts a second streamed item that AVQueuePlayer can prepare and separately queues full save-ahead downloads for the same next song and the currently streamed song. The four-second hold only affects new nonurgent `StreamCache` jobs. Already active jobs, the AutoMix urgent job, the gapless stream, and the independent background download session can still use bandwidth. Offline transfers can submit up to 16 requests to iOS. The cache may start all eligible jobs four seconds in even when the current stream is still waiting. For a transcoded song, separate stream and cache requests also give the server multiple requests for the same conversion.
- **Suggested fix:** Gate new foreground-adjacent and bulk work on actual current-item progress, budget urgent prep, and choose a single next-item source or share downloaded bytes. Apply a smaller budget on expensive links.
- **Confidence:** high

### [HIGH] Music can wait for endpoint selection or keep using a stale endpoint

- **Area:** Navidrome streaming
- **Where:** `KnightMusic/App/AppModel.swift:229`, `KnightMusic/App/AppModel.swift:237`, `KnightMusic/App/AppModel.swift:433`, `KnightMusic/Core/API/AddressResolver.swift:39`, `KnightMusic/App/ServiceWiring.swift:83`, `KnightMusic/Core/Playback/PlayerEngine.swift:373`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:119`
- **Problem:** Cold launch installs the cached address or first configured address optimistically. Resume of a restored stream waits up to five seconds if probing is under way, even when the cached host works. Probes run in parallel, but a fast secondary has to wait for earlier addresses, and an all-failed quick round starts another with an eight-second per-request timeout. An explicit play often takes the existing URL immediately. When address selection later changes, the current URL is fixed in its item, while the service callback only re-prepares the successor. The recheck closure also discards the probe outcome and returns the client’s previous base URL if the probe failed.
- **Suggested fix:** Start on the best known endpoint under a short readiness budget, allow a proven alternate to take over a stuck item, and report the recheck’s actual result. Coalesce probes from playback and app connectivity.
- **Confidence:** high

### [MEDIUM] Streaming and download paths disagree on playable formats

- **Area:** Navidrome streaming
- **Where:** `KnightMusic/Core/Support/AppSettings.swift:80`, `KnightMusic/App/ServiceWiring.swift:100`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:10`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:30`, `KnightMusic/UI/Settings/PlaybackSettingsView.swift:8`, `KnightMusic/Core/Downloads/DownloadManager.swift:247`
- **Problem:** At unlimited bitrate, `currentQuality()` discards the selected format and the stream URL sends `format=raw`. At a capped bitrate, a Raw selection has already been mapped to nil and becomes MP3. Opus remains selectable for streaming and raw streams pass original containers directly to AVFoundation. The downloader has explicit compatibility handling for Ogg/Opus and other unsupported originals, while playback has no equivalent or same-entry transcode fallback. Default cellular settings request MP3 at 320 kbps, and default Wi-Fi permits large originals even when the Wi-Fi uplink to the server is slow. The deployed server’s actual passthrough/transcoding behavior is unverified.
- **Suggested fix:** Share an explicit format and bitrate policy across streaming and downloads, preserve the reported settings semantics, and offer a compatible, lower-rate retry for failed raw playback.
- **Confidence:** high

### [MEDIUM] Resume and handoff request the original stream before exact seeking

- **Area:** Navidrome streaming
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:30`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:158`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:683`, `KnightMusic/Core/Playback/PlayerEngine.swift:461`, `KnightMusic/Core/API/SubsonicClient.swift:74`
- **Problem:** The URL builder supports `timeOffset`, but playback always supplies nil. A saved long-track position and handoff both install a fresh item and issue a zero-tolerance AVPlayer seek. This hands all repositioning to AVFoundation and the new response. When a server’s transcoded response has limited seek support, the app has no alternate way to reopen the stream at the desired time. The quick-start gate also stays closed throughout the pending seek, and the completion clears the gate without itself checking the buffer.
- **Suggested fix:** Use a capability-checked offset strategy for supported transcodes with correct logical time mapping. Add a seek deadline and re-evaluate readiness when the latest seek completes.
- **Confidence:** high

### [MEDIUM] Cache hits ignore quality changes and the in-flight URL stays pinned

- **Area:** Navidrome streaming
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:37`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:401`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:641`, `KnightMusic/Core/Playback/StreamCache.swift:24`, `KnightMusic/Core/Playback/StreamCache.swift:144`, `KnightMusic/Core/Playback/PlayerEngine.swift:243`
- **Problem:** Cache admission, availability, and playback use song ID only. Quality is recorded and displayed after selection. An older low-rate file can therefore win when the listener sets Original, and an already queued or running fill keeps its prior URL and quality after changes. The address update mechanism refreshes the AVQueuePlayer successor but does not rebind retained cache jobs for that successor.
- **Suggested fix:** Define which cached representations satisfy the selected settings, key cache work by representation and endpoint generation, and update retained jobs when a source becomes obsolete.
- **Confidence:** high

### [LOW] A stall or failure has no bounded Navidrome media-request policy

- **Area:** Navidrome streaming
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:250`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:714`, `KnightMusic/Core/API/SubsonicClient.swift:53`, `KnightMusic/Core/API/SubsonicClient.swift:435`
- **Problem:** Navidrome playback uses a plain `AVURLAsset`. The timeouts, retry loop, and transport-error callback on `SubsonicClient` apply to its separate JSON session and therefore cannot repair AVFoundation’s media connection. On unchanged connectivity, a current streamed item reaching terminal failure advances without one bounded retry of that entry.
- **Suggested fix:** Classify AVPlayer failure and access-log information and apply an independent media budget. Retry transient errors at the saved position before trying the next queue entry.
- **Confidence:** high

## YouTube streaming

### [HIGH] The URL probe can mark an unplayable client as last known good

- **Area:** YouTube streaming
- **Where:** `KnightMusic/Core/YouTube/YouTubeMusic.swift:68`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:431`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:489`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:129`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:183`
- **Problem:** `pickStream` returns success for a range-ignoring 200 or an unexpected `Content-Range`. It also returns the URL after an interrupted or incomplete head body. The actual loader rejects 200 and strictly validates 206. `tryClients` persists that client as the next first choice as soon as the probe returns a stream, so later taps can repeatedly choose the same unusable client and never reach the rest of the list.
- **Suggested fix:** Require a usable media range before recording client success. Distinguish an inconclusive probe from a valid range and continue to the next candidate on protocol failure.
- **Confidence:** high

### [HIGH] Cold resolution can spend multiple serial timeout windows before it plays

- **Area:** YouTube streaming
- **Where:** `KnightMusic/App/ServiceWiring.swift:152`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:80`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:351`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:366`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:396`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:414`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:451`, `KnightMusic/Core/YouTube/YouTubeConfigStore.swift:63`
- **Problem:** Playback can await two visitor pages in succession, then wait for each configured client’s player POST and media probe. A login-required result can refresh the visitor again per client. After all clients fail, the first eligible caller also awaits config refresh, fetches a new visitor, and runs another client round before using the server. Per-request tolerances include 15 seconds per visitor request, a 20-second API session timeout, and 30 seconds for direct media requests. No single end-to-end deadline governs these steps. Warmup is delayed three seconds after a client-bearing session notification. `stream` awaits an unstructured resolution task, so stopping the only loader waiter does not itself cancel that resolution.
- **Suggested fix:** Set an end-to-end foreground resolution budget and use a narrowly timed preferred-client attempt, a bounded alternate, and a prompt fallback. Move refresh off the critical path and cancel shared resolution when its last consumer leaves.
- **Confidence:** high

### [HIGH] The cold server fallback waits for a complete file before the first byte

- **Area:** YouTube streaming
- **Where:** `KnightMusic/Core/YouTube/YouTubeMusic.swift:33`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:423`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:59`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:232`, `server/automix/automix/service.py:274`, `server/automix/automix/youtube.py:102`, `server/automix/automix/youtube.py:134`
- **Problem:** The server fallback returns a URL with nil length. AVPlayer’s two-byte length probe then waits for `yt.audio_path()` to download the entire M4A, move it into place, and trim the cache before response headers are sent. The subprocess can run up to 300 seconds per attempt, and a nonzero exit can trigger an update and second attempt. The app’s media request allows 120 seconds on this path. The upcoming-track prefetch just resolves and caches this fallback URL, so it never initiates the first file fill. Once the file exists, the handler can serve 206 ranges.
- **Suggested fix:** Give cold fallback time-to-first-byte a real request budget and kick off a bounded server warmup for the actual successor. For immediate cold fallback, use a media format and endpoint designed for progressive playback.
- **Confidence:** high

### [HIGH] Range renewal is narrower than item recovery needs

- **Area:** YouTube streaming
- **Where:** `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:55`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:93`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:111`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:138`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:177`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:215`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:692`
- **Problem:** A data request can remint once on 403, 404, or 410. The length probe is outside this path, and transient transport errors, short reads, or different renewal representations fail the request. Keeping representation checks is necessary for safe byte splicing. At the item level, however, a YouTube failure only invalidates the saved URL and proceeds to the skip/stop path. There is no bounded rebuild of the same entry preserving its position if a different playable representation is the only one now available.
- **Suggested fix:** Use conditional invalidation of the URL that failed, share one refresh per failed representation, and retry transient ranges from the last delivered offset. Rebuild the item once at its logical position when bytes cannot safely be joined.
- **Confidence:** high

### [MEDIUM] First-byte prefetch adds a full head transfer to cold startup

- **Area:** YouTube streaming
- **Where:** `KnightMusic/Core/YouTube/YouTubeMusic.swift:77`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:472`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:489`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:507`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:95`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:157`
- **Problem:** The loader cannot set content information or deliver any data until `stream(videoId:)` has consumed the up-to-256 KiB probe to completion. This is useful when prefetch finishes first and when a head hit replaces a later request. On a cold, slow link, though, it puts the full head transfer ahead of AVFoundation’s first byte. Both the probe and range path iterate byte by byte. The range path allocates only a 64 KiB staging buffer and flushes early, but the probe waits until the full head is ready.
- **Suggested fix:** Validate and expose a small first range under a tight budget, then share a progressive, block-buffered read for useful remaining bytes. Keep the larger head warmup off the cold critical path.
- **Confidence:** high

### [MEDIUM] Loader requests share URL resolution but issue separate media reads

- **Area:** YouTube streaming
- **Where:** `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:27`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:55`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:93`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:107`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:194`
- **Problem:** Each AVAsset loading request spawns its own detached worker. A shared stream lookup and head cache help, but overlapping reads past the head issue independent HTTP requests, and every request for a lengthless server stream can issue another length probe. The serial delegate queue registers requests, while detached tasks deliver content info, data, and completion. Cancellation removes the tracking entry and cancels the worker without serializing delivery with cancellation. There is a race between each cancellation check and its subsequent AVFoundation call, and the content-info-only branch has no cancellation check after resolution. This establishes a lifecycle race and duplicate-work path. No AVFoundation crash from it was confirmed.
- **Suggested fix:** Serialize request mutation and terminal state on one owner, bound and share overlapping reads and length probes per representation, and stop delivery once a request is cancelled.
- **Confidence:** high

### [MEDIUM] Upcoming-track prefetch ignores the actual successor and queue edits

- **Area:** YouTube streaming
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:64`, `KnightMusic/Core/Playback/PlayerEngine+Startup.swift:21`, `KnightMusic/Core/Playback/PlayerEngine+Startup.swift:58`, `KnightMusic/Core/Playback/PlayerEngine+Queue.swift:109`, `KnightMusic/App/ServiceWiring.swift:117`
- **Problem:** The first audible state starts a detached, sequential prefetch of YouTube IDs found within the next two raw queue slots. That is independent of gapless successor choice, failed entries, Repeat All wrap, and edits made after startup. The guard uses `services.isOffline`, which includes Navidrome reachability, even though direct YouTube streaming uses `isInternetOffline`. When Navidrome is down but YouTube playback works, the prefetch is skipped.
- **Suggested fix:** Derive prefetch from real playable successors, key it to queue generation and internet availability, and keep one cancellable look-ahead job with an explicit foreground priority.
- **Confidence:** high

### [MEDIUM] Resolver supports only direct AAC URLs and one candidate per client

- **Area:** YouTube streaming
- **Where:** `KnightMusic/Core/YouTube/YouTubeConfig.swift:99`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:431`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:472`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:489`
- **Problem:** The resolver filters for `audio/mp4` with a direct `url` and tries only `ranked.first` for each client. Responses with only ciphered formats are discarded. The selected URL is passed through verbatim, with no `n` handling, and the probe measures neither sustained throughput nor whether the initial range policy holds. A failed preferred AAC format also skips a potentially valid lower-ranked direct AAC format from the same player response. This describes supported paths in the code. Current client-specific availability and throttling were unmeasured.
- **Suggested fix:** Try a bounded set of compatible formats from a returned player response, track range and throughput outcomes, and route unsupported representations promptly through the existing fallback.
- **Confidence:** high

### [MEDIUM] Concurrent cold server fills can race cache trimming

- **Area:** YouTube streaming
- **Where:** `server/automix/automix/youtube.py:134`, `server/automix/automix/youtube.py:156`, `server/automix/automix/youtube.py:164`, `server/automix/automix/service.py:274`, `server/automix/automix/service.py:294`, `server/automix/automix/service.py:577`
- **Problem:** Cache fills coalesce by video ID, but different cold video IDs can finish together on different handler threads. Each scans and deletes from the same cache without a shared trim lock. One trim can remove a victim while another is getting its size or removing it. That error propagates as 502 even after the requested file was moved into place. The response also stats the selected path before opening it, leaving a deletion window between those operations.
- **Suggested fix:** Serialize eviction, make missing victims harmless, and open then stat the file handle before headers. Protect the representation being handed out from eviction until its request has opened it.
- **Confidence:** high

### [LOW] The whole-file helper buffers range bodies before validating them

- **Area:** YouTube streaming
- **Where:** `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:266`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:278`, `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:285`, `KnightMusic/Core/Playback/StreamCache.swift:281`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:395`
- **Problem:** The helper’s four concurrent `session.data(for:)` calls check status and length only after the bodies are buffered. A range-ignoring response can buffer an entire file per worker and is only then rejected. Matching byte count and 206 are also accepted without checking the returned range start. Ordinary YouTube queue caching currently filters these songs out, so this is a hazard in the retained helper and is outside the normal tap-to-play route.
- **Suggested fix:** Reuse the bounded, header-validated range reader and write each valid block directly to disk.
- **Confidence:** high

### [LOW] The signed stream map retains stale entries and old fallback origins

- **Area:** YouTube streaming
- **Where:** `KnightMusic/Core/YouTube/YouTubeMusic.swift:62`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:396`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:423`, `KnightMusic/Core/YouTube/YouTubeConfigStore.swift:41`, `KnightMusic/App/ServiceWiring.swift:152`
- **Problem:** The eight-entry cap covers byte heads only. The stream map stores one URL per resolved ID and only checks expiry when that ID is used again. Fallbacks use `.distantFuture`, so switching server address or account leaves old-origin fallback URLs eligible until an explicit invalidation or process restart.
- **Suggested fix:** Cap and prune stream descriptors, and scope server fallbacks to a current endpoint generation with a short validity period.
- **Confidence:** high

## YT search

### [HIGH] Every query waits for the slowest of five filtered searches

- **Area:** YT search
- **Where:** `KnightMusic/UI/Search/SearchView.swift:44`, `KnightMusic/UI/Search/SearchView.swift:96`, `KnightMusic/UI/Search/YouTubeSearchResultsView.swift:49`, `KnightMusic/UI/Search/YouTubeSearchResultsView.swift:138`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:120`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:309`
- **Problem:** Each debounced nonempty query launches Songs, Videos, Albums, Artists, and Playlists via `async let`, then awaits all five before publishing any results. The current scope is irrelevant to the requests. A quick song result stays hidden behind a slow or retried playlist request, and even a one-character pause issues all five requests. The shared visitor task is awaited before every cold catalog POST. Parsing runs on the YouTube actor.
- **Suggested fix:** Fetch a mixed top-results response first, fetch only the selected type for scoped views, and publish results as soon as each relevant response arrives. Use a small normalized query cache and avoid full searches for single-character prefixes.
- **Confidence:** high

### [HIGH] Search failures can become false “No Results” messages

- **Area:** YT search
- **Where:** `KnightMusic/Core/YouTube/YouTubeMusic.swift:127`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:141`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:152`, `KnightMusic/UI/Search/YouTubeSearchResultsView.swift:24`, `KnightMusic/UI/Recognition/MusicRecognitionSheet.swift:401`
- **Problem:** `searchItems` catches every error and returns nil. A failed category is rendered as an empty list. When all five fail, the unfiltered request is used as an error probe, but its successful payload is discarded with `_ = try await call(...)`. That path returns an empty result page even if the fallback contained valid hits. `searchSongs` similarly discards the response and returns `[]`, leading recognition to say the song is absent. Cancellation at the filtered-request layer can also take the fallback branch instead of exiting immediately.
- **Suggested fix:** Propagate cancellation and typed per-scope failures, parse and use the successful fallback response, and offer retry for failed scopes while retaining successful sections.
- **Confidence:** high

### [MEDIUM] Top Results drops ranking and search has no continuation

- **Area:** YT search
- **Where:** `KnightMusic/Core/YouTube/YouTubeMusic.swift:120`, `KnightMusic/Core/YouTube/YouTubeParser.swift:177`, `KnightMusic/Core/YouTube/YouTubeParser.swift:200`, `KnightMusic/Core/YouTube/YouTubeParser.swift:209`, `KnightMusic/Core/YouTube/YouTubeModels.swift:122`, `KnightMusic/UI/Search/YouTubeSearchResultsView.swift:72`
- **Problem:** The parser only traverses `musicShelfRenderer` for search, so rows represented outside those shelves and any top-card metadata are ignored. The Top tab renders Songs, Artists, Albums, Videos, then Playlists in a hard-coded order, with no cross-type relevance signal. The response model keeps no continuation and the “more” action only changes scope over already loaded arrays. The Songs scope appends videos, and the Videos header leads to that same combined list, which has no deduplication by video ID.
- **Suggested fix:** Preserve the mixed response’s top items and order, add a dedicated Videos scope, deduplicate by stable ID within each scope, and consume continuation tokens on demand.
- **Confidence:** high

### [MEDIUM] Search leaves stale results actionable while typing and retries can race

- **Area:** YT search
- **Where:** `KnightMusic/UI/Search/SearchView.swift:37`, `KnightMusic/UI/Search/SearchView.swift:73`, `KnightMusic/UI/Search/SearchView.swift:96`, `KnightMusic/UI/Search/YouTubeSearchResultsView.swift:24`, `KnightMusic/UI/Search/YouTubeSearchResultsView.swift:138`
- **Problem:** The field updates `query` immediately while the child receives only `debouncedQuery`. During the 200 ms delay, the old rows can still be played under the new text. Editing also sets scope back to Top once the debounce expires, so choosing a scope while entering text can be undone. The normal task has SwiftUI cancellation, but Retry launches an unowned `Task`. Its results and errors only check task cancellation, so an earlier retry can publish after the new query’s request and hide or replace its UI. Search submission only records history and does not bypass the debounce.
- **Suggested fix:** Track source, current input, scope, and request generation together. Cancel or ignore every superseded retry, retain the selected scope, invalidate old actions while typing, and submit immediately on Search.
- **Confidence:** high

### [MEDIUM] Matching against the library can make a playable YouTube result skip or fail

- **Area:** YT search
- **Where:** `KnightMusic/Core/YouTube/YouTubeLibraryIndex.swift:34`, `KnightMusic/UI/YouTube/YouTubeComponents.swift:90`, `KnightMusic/UI/YouTube/YouTubeComponents.swift:165`, `KnightMusic/UI/YouTube/YouTubeComponents.swift:354`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:49`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:107`
- **Problem:** The views replace a result with its library match before calling `player.play`. The index describes metadata similarity or import identity, with no availability check. A result can therefore work before the index resolves and fail afterward when Navidrome is down but YouTube is reachable. The queue scanner may choose a later entry, so tapping a named result can play a different song.
- **Suggested fix:** Preserve the YouTube candidate as a same-entry fallback. Check the matched library source’s availability and give the row an explicit option to play the YouTube version.
- **Confidence:** high

### [MEDIUM] Long playlists and artist results block on extra pages

- **Area:** YT search
- **Where:** `KnightMusic/Core/YouTube/YouTubeMusic.swift:174`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:189`, `KnightMusic/UI/YouTube/YTDetailViews.swift:43`, `KnightMusic/UI/YouTube/YTDetailViews.swift:72`, `KnightMusic/UI/YouTube/YouTubeComponents.swift:42`
- **Problem:** Opening a playlist keeps the loader visible while up to nine continuation calls run serially. A late continuation error throws away the first page and all pages that succeeded. Opening an artist can issue an extra awaited request just to fill Top Songs durations, although the first response already has the artist and songs.
- **Suggested fix:** Render the first page immediately, load continuations in the view when needed, and treat failed later pages and optional artist duration enrichment as independent work.
- **Confidence:** high

### [MEDIUM] Discover continuations can append old results to a new feed

- **Area:** YT search
- **Where:** `KnightMusic/UI/YouTube/YTDiscoverView.swift:76`, `KnightMusic/UI/YouTube/YTDiscoverView.swift:166`, `KnightMusic/UI/YouTube/YTDiscoverView.swift:227`, `KnightMusic/UI/YouTube/YTDiscoverView.swift:278`
- **Problem:** Near the bottom of For You, a task outside the view lifecycle starts pagination. After awaiting, `loadMore` appends to whichever `feed` is current and replaces its token. Switching chips, switching tabs, or refreshing while the request is in flight can mix old shelves into the new feed. A single `isLoadingMore` also blocks a new feed’s pagination while the old request is running. Failed continuations only log.
- **Suggested fix:** Bind pagination to the feed identity and exact token, cancel it on a selection change, and let the user retry the current continuation in place.
- **Confidence:** high

### [LOW] Autocomplete is implemented but disconnected from Search

- **Area:** YT search
- **Where:** `KnightMusic/Core/YouTube/YouTubeMusic.swift:163`, `KnightMusic/Core/YouTube/YouTubeParser.swift:213`, `KnightMusic/UI/Search/SearchView.swift:73`, `KnightMusic/UI/Search/SearchView.swift:189`, `KnightMusic/UI/Search/SearchView.swift:593`, `KnightMusic/UI/Search/YouTubeSearchResultsView.swift:78`
- **Problem:** The catalog offers `suggestions(_:)` and a parser, with no caller. The search field shows no completions as it is typed. The empty state does show recent terms, but uses one array and UserDefaults key for both sources. Picking a Top Results artist, album, video, or playlist tile goes through a shelf without the selection callback used by the scoped views, so these taps do not consistently update history.
- **Suggested fix:** Add debounced, cancellable suggestions for YouTube input and route all selections through one source-aware history update.
- **Confidence:** high

### [LOW] Search and media clients always use US English context

- **Area:** YT search
- **Where:** `KnightMusic/Core/YouTube/YouTubeConfig.swift:17`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:309`, `KnightMusic/Core/YouTube/YouTubeParser.swift:109`
- **Problem:** Every InnerTube context sends `hl=en`, `gl=US`, and UTC. The parser also filters literal English byline labels and suffixes. The app has no path to request results in the listener’s market or language, which limits relevance for listeners who expect local titles and results.
- **Suggested fix:** Allow catalog locale and region to follow the user with a stable override. Parse structured renderer types where available and test the byline fallback across locales.
- **Confidence:** high

## Recognition

### [HIGH] The normal mic path schedules its first lookup at five seconds

- **Area:** Recognition
- **Where:** `KnightMusic/Core/Recognition/ShazamService.swift:107`, `KnightMusic/Core/Recognition/ShazamService.swift:120`, `KnightMusicWidgets/Shared/RecognitionClient.swift:85`, `KnightMusicWidgets/Shared/RecognitionClient.swift:128`, `KnightMusicWidgets/Shared/RecognitionClient.swift:225`, `server/automix/automix/recognize.py:1`, `server/automix/automix/recognize.py:51`
- **Problem:** The shipping recognizer collects PCM, uploads a WAV to AutoMix, and waits for the server’s Shazam lookup through `shazamio`. It uses neither `SHSession` nor `SHManagedSession`. Captured buffers go into a rolling collector, while lookup starts only at fixed offsets of 5, 10, 16, 23, and 30 seconds. The collector can already form a clip at three seconds. For a clear recording, the first possible result still requires the scheduled wait, upload, server processing, and upstream round trip.
- **Suggested fix:** Trigger the first upload from enough usable audio and validate the earliest clip length against match quality. Keep a longer rolling retry for difficult audio. Evaluate native matching separately for a distribution that can enable its service.
- **Confidence:** high

### [HIGH] Serial clip retries can extend the listening UI well past 30 seconds

- **Area:** Recognition
- **Where:** `KnightMusicWidgets/Shared/RecognitionClient.swift:85`, `KnightMusicWidgets/Shared/RecognitionClient.swift:128`, `KnightMusic/Core/Recognition/ShazamService.swift:267`, `server/automix/automix/service.py:196`, `server/automix/automix/service.py:529`, `server/automix/automix/recognize.py:8`, `KnightMusic/UI/Recognition/MusicRecognitionSheet.swift:142`
- **Problem:** Each scheduled step awaits a full lookup before the next iteration. The client tries addresses sequentially for transport failures with a 12-second per-request timeout; the server separately allows up to 20 seconds for Shazam plus body and authentication work. A fresh per-run salt misses the server’s credential cache across runs, adding a Navidrome ping on the first lookup. If a lookup runs past later offsets, those scheduled sleeps are already due, so the loop can immediately launch another lookup over the latest clip. There is no end-to-end deadline and the UI shows “Listening for Music…” during upload and matching too. Conversely, a transport-successful 502 throws immediately out of the address loop and the next scheduled attempt starts on the same first address.
- **Suggested fix:** Align client and server budgets, remember the successful recognition origin within the run, and cap repeated network failures with a monotonic deadline. Publish simple listening and checking states.
- **Confidence:** high

### [MEDIUM] Recognition can resume or deactivate music against the latest user intent

- **Area:** Recognition
- **Where:** `KnightMusic/Core/Recognition/ShazamService.swift:182`, `KnightMusic/Core/Recognition/ShazamService.swift:246`, `KnightMusic/Core/Playback/PlayerEngine.swift:358`, `KnightMusic/Core/Playback/PlayerEngine.swift:373`
- **Problem:** `startCapture` snapshots `userWantsPlaying` once. At finish, a true snapshot causes playback activation and a call to `resume()` if the player is currently paused, even if the user paused during recognition. A false snapshot always attempts to deactivate the shared session, even if the user started playing during the capture. Since the app switches to `.playAndRecord` on capture start, the only restoration logic follows this stale snapshot.
- **Suggested fix:** Give capture and playback an explicit audio-session ownership handoff. Recheck the current playback intent and generation at teardown, and restore only a change owned by that recognition run.
- **Confidence:** high

### [MEDIUM] Capture restart failure leaves the matcher processing stale audio

- **Area:** Recognition
- **Where:** `KnightMusic/Core/Recognition/ShazamService.swift:202`, `KnightMusic/Core/Recognition/ShazamService.swift:227`, `KnightMusicWidgets/Shared/RecognitionClient.swift:139`, `KnightMusicWidgets/Shared/RecognitionClient.swift:225`
- **Problem:** An audio-engine configuration change tears down the engine. If starting the replacement throws, the service only logs and leaves capture marked active with its previous collector. Retries can upload the same pre-change audio because clipping has no freshness or new-frame check. An empty collector presents as “heard nothing” after the remaining schedule, masking the actual capture failure.
- **Suggested fix:** Signal the failure to the active recognition task, permit a bounded route restart, and require fresh samples before a new lookup.
- **Confidence:** high

### [MEDIUM] A cancelled mic run can overwrite a newer run during permission handling

- **Area:** Recognition
- **Where:** `KnightMusic/Core/Recognition/ShazamService.swift:37`, `KnightMusic/Core/Recognition/ShazamService.swift:57`, `KnightMusic/Core/Recognition/ShazamService.swift:91`, `KnightMusic/Core/Recognition/ShazamService.swift:110`, `KnightMusic/Core/Recognition/ShazamService.swift:126`
- **Problem:** Stop clears the shared `run` slot immediately, permitting another start. If a cancelled run returns from a denied microphone permission request, it calls `conclude` before the cancellation check. That writes the error and clears whichever run now owns the slot. The background deferral after awaiting Live Activity cleanup similarly has no generation check before clearing state.
- **Suggested fix:** Check cancellation and run identity after every suspension, including denial and deferral branches, before clearing shared state or changing audio-session ownership.
- **Confidence:** medium

### [MEDIUM] The matched title renders quickly, but follow-up actions can wait on a scan or pick the wrong recording

- **Area:** Recognition
- **Where:** `KnightMusic/Core/Recognition/ShazamService.swift:132`, `KnightMusic/Core/Recognition/ShazamService.swift:293`, `KnightMusic/UI/Recognition/MusicRecognitionSheet.swift:89`, `KnightMusic/UI/Recognition/MusicRecognitionSheet.swift:227`, `KnightMusic/UI/Recognition/MusicRecognitionSheet.swift:391`, `KnightMusic/Core/Recognition/YouTubeTrackMatcher.swift:11`
- **Problem:** Recognition publishes the match before any local or YouTube lookup. The sheet then blocks its primary action and More menu behind the local query, which fetches all songs matching a leading-wildcard title pattern and takes the first artist substring match without ranking or ISRC. It can prefer another song with a longer title that contains the recognized one. An explicit YouTube action still waits for a fresh songs-only query before playback resolution, and its auto-play rule strips bracketed version labels and accepts artist substrings. Remixes and similarly named artists can therefore auto-play or be queued.
- **Suggested fix:** Use a bounded indexed local candidate lookup and rank exact title, artist, and available ISRC evidence. Keep a direct YouTube action available during enrichment and require a clear identity match before autoplay.
- **Confidence:** high

### [MEDIUM] Background recognition alerts wait on artwork and local enrichment

- **Area:** Recognition
- **Where:** `KnightMusic/Core/Recognition/ShazamService.swift:140`, `KnightMusicWidgets/Shared/RecognitionActivityManager.swift:69`, `KnightMusicWidgets/Shared/RecognitionActivityManager.swift:98`, `KnightMusicBroadcast/SampleHandler.swift:30`, `KnightMusicBroadcast/SampleHandler.swift:48`
- **Problem:** The Live Activity waits for the local match and then awaits a shared-session artwork download, poster generation, and file write before sending the text alert. The broadcast extension saves the match and mailbox first, but waits on an artwork request before posting the notification and ending the broadcast. Slow artwork can therefore keep background users waiting after identification has succeeded.
- **Suggested fix:** Publish the track text and schedule the alert immediately. Attach artwork and the local song ID as optional, time-bounded updates.
- **Confidence:** high

### [LOW] An optional broadcast permission prompt appears during mic recognition

- **Area:** Recognition
- **Where:** `KnightMusic/UI/Recognition/MusicRecognitionSheet.swift:77`, `KnightMusic/UI/Recognition/MusicRecognitionSheet.swift:155`, `KnightMusic/UI/Recognition/DeviceAudioBroadcastButton.swift:22`, `KnightMusic/Core/Recognition/ShazamService.swift:91`
- **Problem:** Opening Recognize starts the microphone path, while rendering the separate “Listen to This Device” button runs its notification authorization task on appearance. A first-time mic user can see an optional notification prompt without choosing broadcast recognition, alongside the microphone permission flow.
- **Suggested fix:** Ask for notification permission in the explicit device-audio flow and show a permission-specific state before the capture starts.
- **Confidence:** high

### [LOW] The mic tap does conversion, allocation, and locking in its callback

- **Area:** Recognition
- **Where:** `KnightMusic/Core/Recognition/ShazamService.swift:210`, `KnightMusic/Core/Recognition/ShazamService.swift:222`, `KnightMusicWidgets/Shared/RecognitionClient.swift:175`, `KnightMusicWidgets/Shared/RecognitionClient.swift:225`
- **Problem:** The tap synchronously enters an `NSLock`, allocates a conversion buffer, converts PCM, appends samples, and occasionally shifts the array. The clip task also copies a rolling suffix under that lock. The capture callback can therefore wait while a clip is copied, or do extra work during route format changes. The array is bounded. Actual missed audio deadlines were unmeasured.
- **Suggested fix:** Keep the tap bounded with preallocated PCM handoff and run conversion and clip assembly on a worker outside the capture callback.
- **Confidence:** high

## Other

### [HIGH] Playback queue and stream-cache state survive a server account change

- **Area:** Other
- **Where:** `KnightMusic/App/AppModel.swift:433`, `KnightMusic/App/AppModel.swift:477`, `KnightMusic/App/ServiceWiring.swift:163`, `KnightMusic/Core/Playback/PlayerEngine+Persistence.swift:75`, `KnightMusic/Core/Playback/PlayQueueStore.swift:55`, `KnightMusic/Core/Playback/StreamCache.swift:49`, `KnightMusic/Core/Playback/StreamCache.swift:61`
- **Problem:** Teardown clears the client and library but leaves the shared player and its logical queue. The next account rewires the source provider, while restore preserves a nonempty in-memory queue and the persisted queue is global. Old queue IDs can then resolve through the new account. Downloaded files are owner-scoped, but the stream cache uses a shared folder with per-account DB rows. Configuring account B removes files absent from B’s index as “orphans,” which can delete account A’s warmed copies, while a previous fill can still commit after reconfiguration.
- **Suggested fix:** Save and restore playback per account, stop or detach the old account’s player work before rewiring, and give each account its own stream-cache namespace and generation.
- **Confidence:** high

### [MEDIUM] Cold setup performs synchronous queue and cache work on the UI actor

- **Area:** Other
- **Where:** `KnightMusic/App/ServiceWiring.swift:168`, `KnightMusic/Core/Playback/PlayerEngine.swift:221`, `KnightMusic/Core/Playback/StreamCache.swift:61`, `KnightMusic/Core/Playback/PlayQueueStore.swift:70`, `KnightMusic/Core/Downloads/DownloadManager.swift:91`, `KnightMusic/Core/Downloads/DownloadManager.swift:428`, `KnightMusic/Core/Downloads/TransferReceipt.swift:62`
- **Problem:** Session wiring invokes setup on the main actor. It synchronously fetches all download and cached-song rows, checks file existence, scans and removes cache orphans, and waits on `ioQueue.sync` to decode the stored queue. Receipt reconciliation also enumerates and decodes receipt files before its first DB await. The path scales with saved data and can block input and delay the earliest playback request at launch or on account switch. Queue saves normally encode asynchronously.
- **Suggested fix:** Load file and database snapshots off the UI actor, publish account-scoped results together, and defer orphan maintenance until playback and navigation are usable.
- **Confidence:** high

### [MEDIUM] Lock-screen cover rendering is in the tap-to-play path

- **Area:** Other
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:164`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:184`, `KnightMusic/Core/Playback/NowPlayingCenter.swift:61`, `KnightMusic/Core/Playback/NowPlayingCenter.swift:164`, `KnightMusic/Core/Artwork/ArtworkLoader.swift:114`
- **Problem:** `activate` publishes the current track before calling `player.play()`. Lock-screen publication tries several artwork cache sizes and, on a hit, immediately redraws the image into a bitmap before installing Now Playing state. That synchronous work runs on the main actor and is outside the startup timer. Network artwork work already runs in a separate task.
- **Suggested fix:** Request playback promptly and publish text metadata immediately. Prepare or reuse the normalized lock-screen bitmap asynchronously, then merge it for the still-current item.
- **Confidence:** high

### [MEDIUM] Adding a YouTube playlist does per-song searches and repeated snapshots on the UI actor

- **Area:** Other
- **Where:** `KnightMusic/UI/YouTube/YTAddAllMenu.swift:28`, `KnightMusic/Core/YouTube/NavidromeImportCenter.swift:113`, `KnightMusic/Core/YouTube/NavidromeImportCenter.swift:156`, `KnightMusic/Core/YouTube/NavidromeImportCenter.swift:171`, `KnightMusic/Core/YouTube/NavidromeImportCenter.swift:459`, `KnightMusic/Core/YouTube/PendingImportsFile.swift:29`
- **Problem:** Add All filters its items on the main actor using a separate synchronous general library search for each unique song. Queue admission then reads every library song ID and attaches the entire ID set to each job. Even when the in-memory sets share storage, pending jobs encode that set once per song into an atomic file write on the main actor. Large playlists and libraries amplify both the initial UI freeze and subsequent saves.
- **Suggested fix:** Batch duplicate detection off the UI actor and persist one baseline per import batch, or store only the candidate IDs needed to confirm an import.
- **Confidence:** high

### [LOW] The reported startup timer omits user-visible phases and some starts

- **Area:** Other
- **Where:** `KnightMusic/Core/Playback/PlayerEngine.swift:302`, `KnightMusic/Core/Playback/PlayerEngine.swift:373`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:164`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:333`, `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:574`, `KnightMusic/Core/Playback/PlayerEngine+Startup.swift:21`
- **Problem:** `startRequestedAt` is set just before `player.play()`, after audio-session activation, source lookup, item creation, synchronous Now Playing publication, and any prior cold endpoint wait. Resume of an existing item does not set it, and a ready gapless promotion may call `startupFinished` with no timestamp. The log stops when AVPlayer reports `.playing`, a proxy for audible onset. It records the broad source kind, which does not distinguish YouTube from Navidrome when both are streaming.
- **Suggested fix:** Log from user intent across source resolution, first media bytes, ready state, and first advancing playback time. Tag provider, cache status, endpoint class, fallback, and recovery outcome without including URLs or credentials.
- **Confidence:** high

### [LOW] The root builds a full YouTube matching index for the library

- **Area:** Other
- **Where:** `KnightMusic/UI/Shell/RootView.swift:34`, `KnightMusic/Core/YouTube/YouTubeLibraryIndex.swift:12`, `KnightMusic/Core/YouTube/YouTubeLibraryIndex.swift:67`, `KnightMusic/UI/YouTube/YouTubeLibraryMatching.swift:25`
- **Problem:** The root subscribes to an index built with `Song.fetchAll`, including full song values. Each rebuild generates a new revision and requests fresh matching on visible shelves, with each shelf starting a detached task. This avoids per-row DB lookup and leaves CPU work outside the main actor, but it gives large or frequently updated libraries extra allocation and lookup work through the root even when the user is elsewhere.
- **Suggested fix:** Demand-load a compact index of match fields where YouTube is visible, and invalidate only for changes to the fields that affect recognition of a library copy.
- **Confidence:** high

## Top 5

1. Add bounded, item-scoped stall recovery that runs independently of the media clock and retries the same entry before skipping it.
2. Fix YouTube range validation and renewal, cap cold resolution, and make the server fallback useful before its entire file is downloaded.
3. Give Navidrome startup a clear media budget by coalescing endpoint probes and preventing gapless prep, AutoMix, and duplicate fills from starving the current track.
4. Replace the five-request search barrier with progressive mixed and scoped results, real failure states, and continuation.
5. Start recognition once usable audio is available, cap total lookup time, and publish the match before optional enrichment.
