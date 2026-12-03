# Claude auditor findings (Opus 5.5)

Read only. All lines verified on branch `perf/instant-streaming` (HEAD 5b520a6).

## Navidrome streaming

### [HIGH] The current song is downloaded twice, and up to ~5 downloads compete at start
- **Area:** Navidrome streaming
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+Playback.swift` (activate → play, prepareNext, syncCache), `KnightMusic/Core/Playback/StreamCache.swift:263-264`, `PlayerEngine+Startup.swift` (`holdBackground(seconds: 4)`)
- **Problem:** With "save upcoming locally" on, syncCache queues the songs from `currentIndex` up to depth 3, which includes the song that is already streaming. The AVPlayer stream, the gapless next item (inserted right away by prepareNext) and up to 3 (+1 urgent) StreamCache jobs all share the same uplink (often Tailscale or Funnel). The 4 s hold only blocks *new* non-urgent jobs and runs out before a slow start has buffered. With `.original`/`format=raw` (the default when wifiMaxBitRate is 0), these are full FLAC files.
- **Suggested fix:** Never cache the playing song while it streams (or play from the cache file itself). Delay prepareNext and the cache jobs until the current item is `isPlaybackLikelyToKeepUp`, and keep cache jobs at 1 while a stream is starting.
- **Confidence:** high

### [HIGH] A mid-song network error skips the song or stops playback; there is no retry unless the network path changed
- **Area:** Navidrome streaming / Crash-stability
- **Where:** `PlayerEngine+Playback.swift:470-476` (failedToPlayToEndTime → handleFailure), `:715-722`, and the timeTick stall retry (`if pathChanged || addressChanged`)
- **Problem:** handleFailure only reloads a Navidrome stream when `pathChanged || addressChanged`. Otherwise a Wi-Fi blip, a server hiccup or a Funnel timeout goes to finishFailedItem, which skips the song or stops. The stall watchdog in timeTick has the same condition, so after the 3 quick-start kicks a stall with no network change has no recovery at all. AVPlayer sits in `.waitingToPlayAtSpecifiedRate` forever, so the user has to stop it.
- **Suggested fix:** Always allow one or two reloads at `currentTime` on a stream failure or a long stall (e.g. 10 s waiting with an empty buffer), with backoff, whatever the network change state.
- **Confidence:** high

### [MEDIUM] Raw/original FLAC is the default stream format
- **Area:** Navidrome streaming
- **Where:** `PlayerEngine+Playback.swift` resolve() (quality `.original` → `format "raw"` when `wifiMaxBitRate == 0`), `KnightMusic/Core/API/SubsonicClient.swift:74-78`
- **Problem:** A 30-50 MB FLAC over Tailscale/Funnel needs a lot more bytes buffered before AVPlayer starts, and it is what the cache jobs fetch too. Slow uplinks make the start slow and cause stalls.
- **Suggested fix:** Default the remote (non-LAN) path to a transcode (for example AAC/Opus 256k), and keep raw for LAN or downloads.
- **Confidence:** medium

### [MEDIUM] A transient failure of the preloaded next song blacklists that entry
- **Area:** Navidrome streaming
- **Where:** `PlayerEngine+Playback.swift:695-702`
- **Problem:** If the gapless next item fails (often because it was competing for bandwidth, see above), `failedEntryIds.insert(p.entry.id)` marks it failed, and that song is skipped later.
- **Suggested fix:** Don't mark it failed. Just drop the preload and resolve it again when it becomes current.
- **Confidence:** medium

### [LOW] Synchronous file I/O on the main actor while resolving each song
- **Area:** Navidrome streaming
- **Where:** `PlayerEngine+Playback.swift` resolve() (`FileManager.attributesOfItem` for downloaded and cached files)
- **Problem:** This is small, but it runs on the main actor in the tap-to-play path, and again for the gapless next item.
- **Suggested fix:** Keep the cache index in memory, or check it off the main actor.
- **Confidence:** medium

### [LOW] AutoMix opens the stream URL with precise timing
- **Area:** Navidrome streaming
- **Where:** `KnightMusic/Core/Playback/PlayerEngine+AutoMix.swift:356`
- **Problem:** `AVURLAssetPreferPreciseDurationAndTimingKey: true` on a network URL can make AVFoundation read much more of the file just to load `.duration`. This is an extra download during a mix.
- **Suggested fix:** Use the duration you already know (song.duration or the plan) instead of loading it.
- **Confidence:** medium

## YouTube streaming

### [HIGH] A YouTube failure skips the song instead of renewing the URL and retrying
- **Area:** YouTube streaming
- **Where:** `PlayerEngine+Playback.swift:705-707` (invalidate, then fall through to skip), `:715` (`!p.entry.song.isYouTube` excludes YouTube from the handoff retry), `KnightMusic/Core/YouTube/YouTubeResourceLoader.swift` (renews once on 403/410/404, any other error → `request.finishLoading(with: error)`)
- **Problem:** The URL gets invalidated, but the song is not reloaded with a fresh URL. A transient URLError (timeout, connection lost) inside the loader is not retried at all. `representationChanged` fails the item. A paused song that sat for hours fails on resume (the URL expired). From the outside this looks like "it stopped" or "it jumped to the next song".
- **Suggested fix:** On a YouTube failure, reload the same entry at `currentTime` once or twice (the URL is resolved again after invalidate). In the loader, retry a chunk 2-3 times with backoff on transient URLErrors.
- **Confidence:** high

### [HIGH] The worst-case wait for a YouTube URL is very long, all serial
- **Area:** YouTube streaming
- **Where:** `KnightMusic/Core/YouTube/YouTubeMusic.swift` resolveStream / tryClients / visitor() / pickStream / server fallback
- **Problem:** The clients are tried one after another (20 s request timeout each), after a visitor fetch (15 s timeout). On failure there is a refresh round with a forced new visitor and a second walk, then the server `yt/audio/<id>` fallback with a 120 s timeout. pickStream also waits for a 256 KB head GET before it returns. When the first client is blocked, the user waits tens of seconds or minutes with a spinner.
- **Suggested fix:** Race the first 2 clients (or hedge the second after ~1.5 s). Lower the per-client timeout to ~6-8 s. Start the server fallback in parallel after ~5 s instead of last. Don't block on the head GET; let the loader serve it.
- **Confidence:** high

### [MEDIUM] Chunks are fetched one at a time; every chunk costs a full round trip
- **Area:** YouTube streaming
- **Where:** `YouTubeResourceLoader.swift` (sequential ranged requests per loading request; 512 KB for android_vr/tv, 1 MB otherwise)
- **Problem:** Each chunk waits for the previous one to finish. On a high-latency link (or with googlevideo throttling) throughput is capped by chunk/RTT, which causes stalls on seeks and on the first seconds.
- **Suggested fix:** Pipeline: keep 1-2 next chunk requests in flight, or use bigger chunks once playback has started.
- **Confidence:** medium

### [MEDIUM] Bytes are copied one at a time through AsyncBytes
- **Area:** YouTube streaming
- **Where:** `YouTubeResourceLoader.swift` (`for try await byte in bytes { buffer.append(byte) ... }`), the same pattern in the pickStream head GET in `YouTubeMusic.swift`
- **Problem:** One async iteration per byte (millions per song) uses a lot of CPU and battery, and adds delay on slower devices.
- **Suggested fix:** Use a URLSessionDataDelegate (`didReceive data`) or `URLSession.data(for:)` per chunk.
- **Confidence:** high

### [LOW] A 200 response (range ignored) is a hard failure
- **Area:** YouTube streaming
- **Where:** `YouTubeResourceLoader.swift` (throws `unsupportedRangeResponse`)
- **Problem:** Some CDN edges or the server fallback can answer 200 to a range. That fails the item immediately, and then the song gets skipped (see above).
- **Suggested fix:** Treat it as renew-and-retry, or accept the 200 when the range started at 0.
- **Confidence:** low

## YouTube Music search

### [HIGH] Every typing pause fires 5 full YouTube searches and blanks the results
- **Area:** YT search
- **Where:** `KnightMusic/UI/Search/SearchView.swift:96-114` (200 ms debounce), `KnightMusic/UI/Search/YouTubeSearchResultsView.swift:31,43,49,138-157`, `KnightMusic/Core/YouTube/YouTubeMusic.swift:120-139`
- **Problem:** A 200 ms debounce is shorter than a normal pause between keystrokes. Each new `debouncedQuery` cancels the last request and starts 5 parallel InnerTube calls (songs, videos, albums, artists, playlists), and `await`s all 5 before showing anything. The view only renders results when `resultsQuery == query`, so the old results vanish into a skeleton on every pause. It feels slow and flickers. The 5 JSON parses also run one after another on the `YouTubeMusic` actor.
- **Suggested fix:** Use live suggestions while typing (below), and run the full search on submit or after ~400-500 ms. Keep the old results visible while the new ones load. Show each section as soon as its call returns.
- **Confidence:** high

### [MEDIUM] Search suggestions exist but are never used
- **Area:** YT search
- **Where:** `KnightMusic/Core/YouTube/YouTubeMusic.swift:164` (`suggestions()` → `music/get_search_suggestions`), with no caller anywhere in `KnightMusic/`
- **Problem:** No autocomplete or spelling correction while typing, which YouTube Music users expect.
- **Suggested fix:** Show `suggestions(query)` as `.searchSuggestions` while typing.
- **Confidence:** high

### [MEDIUM] No "Top result" and no paging
- **Area:** YT search
- **Where:** `YouTubeMusic.swift:120-139` (only filtered searches), `YouTubeSearchResultsView.swift` (fixed sections, no load-more)
- **Problem:** The unfiltered search (with YouTube's own top result card, e.g. the artist) is only called when all filters fail. The ranking is just "first songs". The parser already has `continuation(in:)` (`YouTubeParser.swift:200`), but search never uses it, so the Songs/Albums tabs stop at the first page.
- **Suggested fix:** Run the unfiltered search for the Top tab and show its top card. Load continuations on scroll in the scoped tabs.
- **Confidence:** medium

### [LOW] Search results are not cached
- **Area:** YT search
- **Where:** `YouTubeSearchResultsView.swift:10-11` (`@State results/resultsQuery`)
- **Problem:** Results live in view state. Going back to a recent search, or the view being rebuilt, does all 5 calls again.
- **Suggested fix:** Keep a small LRU cache of query → results in `YouTubeMusic`.
- **Confidence:** medium

## Recognition

### [HIGH] It isn't on-device ShazamKit: every try uploads a ~400 KB WAV to the home server, which calls Shazam
- **Area:** Recognition
- **Where:** `KnightMusicWidgets/Shared/RecognitionClient.swift:128-160` (RecognitionLoop), `:84-118` (identify), `server/automix/automix/recognize.py:51-64`, `server/automix/automix/service.py:529-545`
- **Problem:** The time to a result is roughly 5 s wait + upload of an uncompressed 16 kHz WAV (12 s ≈ 384 KB) over Tailscale/Funnel + the server-side shazamio call (a new `Shazam()` and a new `asyncio.run` event loop and HTTP session every request) + the reply. The first try only happens at 5 s. Tries are at fixed offsets `[5, 10, 16, 23, 30]`, so a miss costs 5-7 s more.
- **Suggested fix:** First try at ~3 s. Send a compressed clip (AAC/Opus, ~10x smaller), or compute the Shazam signature on the phone and send only the signature. Keep one Shazam client alive on the server.
- **Confidence:** high

### [HIGH] A dead server address costs 12 s on every try
- **Area:** Recognition
- **Where:** `RecognitionClient.swift:86-90` (`for endpoint in credentials.endpoints`, `timeoutInterval: 12`), `KnightMusic/Core/Recognition/ShazamService.swift` makeCredentials (`addresses = [client.baseURL] + accounts.active.addresses`)
- **Problem:** The endpoints are tried one after another, and the list isn't reordered by what worked. If the first address is the LAN IP while you're away (or Funnel is slow), every try waits the full 12 s before it tries the next one. That can add 12 s × 5 tries.
- **Suggested fix:** Use the address the app is connected to right now first, remember the last one that worked, and race the endpoints or use a short connect timeout (~3 s).
- **Confidence:** medium

### [MEDIUM] Client timeout (12 s) is shorter than server timeout (20 s), so slow lookups are wasted and repeated
- **Area:** Recognition
- **Where:** `RecognitionClient.swift:89` vs `server/automix/automix/recognize.py:9` (`TIMEOUT_SECONDS = 20`)
- **Problem:** When Shazam is slow, the phone gives up at 12 s and sends the same clip to the next endpoint (same server, same work again). The server's answer at 13-20 s is thrown away.
- **Suggested fix:** Make the client timeout longer than the server's (or lower the server's to ~8 s). Don't retry the same server through another address after a read timeout.
- **Confidence:** medium

### [MEDIUM] Tries are serial; a slow lookup pushes every later try back
- **Area:** Recognition
- **Where:** `RecognitionClient.swift:136-157`
- **Problem:** `clock.sleep(until: start + offset)` and then `await identify`. While a 6-10 s lookup runs, no new clip is sent, so total time = the sum of the lookups. The first clip (taken at 5 s) is only 5 s of audio.
- **Suggested fix:** Allow overlapping tries (start the next one on schedule even while the last one is in flight, cancel the rest on the first match).
- **Confidence:** medium

### [LOW] "In your library" check is a full table scan with LIKE '%title%'
- **Area:** Recognition
- **Where:** `KnightMusic/Core/Recognition/ShazamService.swift` resolveLocalMatch (`Column("title").like("%\(wanted)%")`), `KnightMusic/UI/Recognition/MusicRecognitionSheet.swift:89-105`
- **Problem:** On a big library this delays the "Play" action after a match. `%` or `_` in titles also break the pattern.
- **Suggested fix:** Use the FTS index that LibraryQueries.search already has, and escape LIKE wildcards.
- **Confidence:** medium

### [LOW] Play after a match needs another YouTube search
- **Area:** Recognition
- **Where:** `MusicRecognitionSheet.swift:393-419`, `KnightMusic/Core/Recognition/YouTubeTrackMatcher.swift:11-18`
- **Problem:** The YouTube lookup only starts when the user taps, then the stream resolves (see the YouTube section). That's two slow steps in a row after the match.
- **Suggested fix:** Start `YouTubeTrackMatcher.lookup` (and a stream prefetch) the moment a match arrives, in parallel with the local check.
- **Confidence:** high

## Top 5
1. Stalls and failures have no real retry: Navidrome only retries on a network change, YouTube never retries, so songs stop or skip (HIGH).
2. The current Navidrome song is downloaded twice while up to ~5 downloads compete, with raw FLAC by default (HIGH).
3. The YouTube URL resolve is a long serial chain (clients × 20 s, visitor, head GET, refresh, 120 s fallback) (HIGH).
4. YouTube search fires 5 calls on every 200 ms pause, waits for all of them, and blanks the old results. Suggestions are never used (HIGH).
5. Recognition goes through the server: 5 s before the first try, an uncompressed upload, a 12 s timeout per dead address, and serial tries (HIGH).
