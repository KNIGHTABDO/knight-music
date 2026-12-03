# YouTube Music streaming failure analysis (source trace)

Scope: read-only source analysis of the YouTube Music playback path. No app source was changed and no device test was performed. A separate Linux FoundationNetworking probe executed the extracted production downloader and `YTStream` code with only stream resolution replaced; its evidence is recorded in `depp-research/experiments/youtube-downloader-results.json`. This is client-code failure injection, not an iOS/AVPlayer test. Line numbers below refer to the repository snapshot inspected for this report.

## Executive trace

1. YouTube discover/list/tile controls call `PlayerEngine.play(...)` or `startStation(from:)` (`KnightMusic/UI/YouTube/YouTubeComponents.swift:92-100, 165-171`; additional album/detail actions at `KnightMusic/UI/YouTube/YouTubeComponents.swift:268-280`, `KnightMusic/UI/YouTube/YTDetailViews.swift:133`). Matching songs can intentionally become Navidrome library songs; otherwise they remain IDs prefixed `yt:` (`KnightMusic/Core/YouTube/YouTubeModels.swift:174-183`).
2. `PlayerEngine.play` resets failure bookkeeping and calls `load`; `resolve` selects downloaded file, stream cache, then the synthetic `kmyt://<videoId>/audio.m4a` URL for online YouTube (`KnightMusic/Core/Playback/PlayerEngine.swift:277-302`; `PlayerEngine+Playback.swift:22-60, 88-135`). YouTube is never routed through Navidrome LAN/Tailscale stream URLs.
3. `activate` replaces the queue item, publishes state, optionally seeks, starts AVPlayer and prepares the next item (`PlayerEngine+Playback.swift:138-173`). `makeAsset` attaches `YouTubeResourceLoader` to a synthetic URL; the loader gets its own range requests because AVPlayer cannot fetch this custom scheme itself (`:240-247`).
4. Loader `serve` resolves/caches a `YTStream`, obtains a length if missing, reports content info, then fulfills AVFoundation’s requested byte interval in chunks. It may invalidate/re-mint on 403/410/404 once, then fails the loading request on other errors (`KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:55-109`).
5. `YouTubeMusic.stream` caches a resolved stream until within 5 minutes of expiry and coalesces concurrent resolves (`KnightMusic/Core/YouTube/YouTubeMusic.swift:340-355`). Resolution tries configured InnerTube clients, refreshes config/visitor and tries again, then asks configured AutoMix server for `yt/audio/<videoId>` (`:357-371`).
6. AVPlayer status/failure reaches `handleFailure`; YouTube stream IDs are invalidated, but there is no direct “retry same YouTube item at current byte/time” action. Normal player failure advances to another queue item / stops (`KnightMusic/Core/Playback/PlayerEngine+Playback.swift:579-589, 666-722`).

## Scenario coverage

| Scenario | Existing handling | Source conclusion |
|---|---|---|
| Initial YouTube play, direct URL | client order, URL probe, custom loader, chunked range | Happy path exists; no local runtime confirmation. |
| URL is already expired before play | `YTMusic.stream` refuses URLs expiring in <=300s and re-resolves | Handled before loader uses cached URL. |
| Signed URL expires/403 mid-song | Loader remints once and continues same offset | Partial recovery; several offset/body edge cases below. |
| Media server returns 404/410 | Same single re-mint branch | Handled once. |
| 401/429/5xx or transport timeout midstream | request throws or status rejected; request fails; player failure advances | No loader retry except the three listed statuses. |
| Range reads / seeks | uses AVFoundation offsets, bounded ranges, content info | Range support is explicit; EOF and malformed response behavior are risky. |
| Long media / many requests | each requested region is looped in chunks | No total-size limit apparent; signed URL remains cached while it is still >5 min from expiry. |
| Stream stalls with network change | Player retry logic only for `.streaming` plus observed path/base change | Contradiction: YouTube errors are handled as `.streaming`, but handoff retry requires Navidrome address and reloads via server; not appropriate for YouTube. |
| LAN/WAN switch | `checkNextPreparedAddress` skips YouTube; YouTube host independent | LAN/WAN server fallback does not select YouTube server unless configured; network path effects remain runtime. |
| Stream-cache quality | cache resolver wins before network; YouTube cache is AAC/M4A | Cache quality ignored for YouTube; fixed AAC selection. |
| Skip / canceled AV loading request | loader tracks Task by request identity and cancels | Cancellation can interrupt shared resolve task indirectly only at awaiting caller level; no explicit task ownership checks around request finish. |
| Account switch | YouTube resolution has no account/client parameter; media cache keyed video ID | Server fallback can become stale or cross-account as config/server changes; source coupling uncertain until config-store behavior considered. |
| Background / lock / unlock | player has audio interruption, background handler and media reset handling | No YouTube-specific refresh on resume; long pause can leave asset with expired URL. |
| AutoMix/download overlap | YouTube excluded from AutoMix and regular prefetch; explicit StreamCache recognizes synthetic URL and uses downloader | Separate `cache(...)` / prioritize path can still download YouTube, with different refresh semantics. |
| Direct-client failure | config refresh, visitor refresh, try client list, server fallback | Broad initial resolution fallback exists; mid-playback data request failure does not re-run full client/config/server chain except statuses 403/410/404. |

## Detailed findings

### 1. Midstream URL renewal is bounded to one request-local retry, not one robust stream refresh

**Trace / ordered sequence.** AV requests a resource (`PlayerEngine+Playback.swift:240-247`); loader begins `serve` (`YouTubeResourceLoader.swift:27-39,55-63`), obtains a stream from the actor cache (`YouTubeMusic.swift:340-349`), then sends a range request at `:79-84`. For 403/410/404, it sets local `renewed=true`, invalidates by video ID and resolves again, then `continue`s at `:85-91`. If the newly minted stream returns the same error, or any 401/429/5xx, the response falls to the guard and errors (`:92`, `:104-109`).

**Actual source contradiction / risk.** The comment says expired/revoked streams “are re-minted,” while actual recovery is once per individual `AVAssetResourceLoadingRequest`. AVFoundation commonly splits playback into many resource requests, so a future request may get a new chance, but the failing current request has only one retry. A run of adjacent resource requests can each cause a resolve burst if their independent task hits the expired URL simultaneously. Actor invalidation is not conditional on which stream failed; an old in-flight request can invalidate a newer stream cached by another request (`YouTubeMusic.swift:352-355`).

**Already handled.** Stream expiration is parsed from URL `expire` and cache reuse is refused with a 5-minute margin (`YouTubeMusic.swift:422-429,340-349`). Resolve itself coalesces concurrent URL minting per video ID (`:343-349`).

**Confidence:** High for one retry/request and unconditional invalidation; medium for concurrent stale invalidation impact because actor scheduling / URLSession response timing are runtime dependent.

**Fix design (compatible API).** Keep public/internal `stream(videoId:)` and `invalidate(videoId:)` call shapes if desired, add `invalidate(videoId:ifURL:)` (or `invalidate(videoId:stream:)`) that clears only if the cached URL equals the failed stream URL. In loader, bounded retry policy should permit one 403/410/404 refresh per *stream generation*, but also detect no progress and cap attempts (e.g. max 2 remints/request, 3 consecutive source failures); after refresh, restart the exact still-missing range, rejecting a newly returned URL identical to failed URL. Keep 429/5xx retry separate with bounded backoff so a rate limit does not trigger client re-resolution storms.

**Failure-injection test.** Inject a URLProtocol/fake media transport: first URL returns 206 for early ranges then 403 for a later range; remint produces a different URL that returns correct bytes; assert the failing AV loading request completes exactly once with contiguous bytes and no duplicate gaps. Add two concurrent requests where old URL gets delayed 403 after another request mints a new URL; assert old response cannot evict the new cached stream.

### 2. Successful HTTP status is not enough: range body validation can silently finish short or corrupt bytes

**Trace / sequence.** Loader computes requested inclusive end (`YouTubeResourceLoader.swift:73-77`), requests `offset...upper` (`:82-84`), accepts any non-empty 200 or 206 (`:92`), and for 206 responds with `data.prefix(expected)` without checking Content-Range start/end or exact byte count (`:94-99`). If the server sends a short 206, offset advances by the short amount and it loops (possibly recovering); if it sends a wrong range with the expected length, bytes are delivered at the wrong logical offset. If the server returns 200, it slices at `offset` assuming body begins at byte 0 (`:94-96`).

**Trigger and failure sequence.** Range ignored or intermediary returns a truncated/wrong range → loader accepts response → AV receives wrong/short bytes or a no-progress loop → decode may fail or item stalls → status failure advances queue, while no path change means no stream retry (`PlayerEngine+Playback.swift:666-722`).

**Already handled.** For 200 at nonzero offset it attempts to slice full-file response from requested offset; request end is clipped to known resource length.

**Observed evidence.** The extracted production downloader accepted a fake 206 with an incorrect `Content-Range` and exact requested byte count, committing 16 bytes of `Z` instead of expected `0123456789abcdef`; see `depp-research/experiments/youtube-downloader-results.json` case `wrong-range`. The playback loader has the same absent Content-Range validation and also lacks exact 206 length validation. **Confidence:** High for missing response-range/body validation. Actual AV response behavior after a short `respond(with:)` depends on AVFoundation contract/runtime.

**Fix design.** Parse `Content-Range` for 206 and require returned lower bound == requested offset; require body length equals requested length (or explicitly handle a valid EOF-short response only when advertised total proves EOF). For 200, use full-file mode only when offset-zero or body is demonstrably full enough; never silently slice a short response. Track `offset` progress and fail on empty/short response rather than `break` then `finishLoading` (`:101-103`). If server ignores range on a nonzero request, either use buffered full body if it covers the requested interval or fail and restart from zero using a separate bounded strategy.

**Failure-injection test.** Return 206 with `Content-Range: bytes 0-99/...` to a request for bytes 100-199; return truncated 206; return 200 body shorter than requested offset. Each should fail deterministically, never mark the requested resource loaded, and not spin.

### 3. EOF / zero-length metadata can produce an invalid requested range or false success

**Trace / sequence.** Loader uses reported content length or calls `probeLength` (`YouTubeResourceLoader.swift:57-63,112-121`). It computes `end = length - 1` for all-data requests (`:73-76`); a zero length yields -1 and request then immediately `finishLoading()` as success. `probeLength` accepts any `Content-Range` last component convertible to Int64 without checking 206, syntax, or size > 0 (`:114-121`). Direct URLs with missing contentLength also use this probe, although the comment identifies server fallback specifically.

**Trigger.** Server fallback returns `bytes 0-1/0`, malformed `Content-Range`, or a 200 with `expectedContentLength == -1`; loader can throw or silently complete empty. Long unknown-size fallback may not support range probe as expected.

**Already handled.** Probe rejects responses with no usable total and returns an HTTP error; fallback can use `expectedContentLength` on 200.

**Confidence:** High for lack of positive-length validation, medium for real fallback server headers (not traced to its implementation/config here).

**Fix design.** Require size > 0 and response-consistent range metadata; parse `bytes start-end/total`, require total positive and response range covers bytes 0-1; define zero-byte asset as explicit unavailable error. Handle AV requested offsets >= length by return success only for documented EOF semantics, otherwise ensure content info can report length and no data.

**Failure-injection test.** Fake probe responses: valid bytes 0-1/1234; zero total; missing total; malformed total; 200 unknown length. Assert only valid positive sizes proceed and empty source is surfaced as playback failure.

### 4. Long streams can outlive a URL while URL cache freshness is based only on resolve-time expiry

**Trace.** `YTStream.expires` parsed from `expire` or defaults to five hours (`YouTubeMusic.swift:422-429`). `stream(videoId:)` checks freshness once at resolution (`:340-349`). Active `serve` retains its local `stream` for the full request and only renews after selected statuses (`YouTubeResourceLoader.swift:55-91`). For a very long media item, pause/resume, or far seek, a cached URL may be near-expiry after the original asset was created; the next AV loading request gets current cache state, but already-running requests keep old URL.

**Actual source issue vs runtime unknown.** No proactive renewal or expiration check occurs per chunk/request after URL is resolved. Whether YouTube honors a signed URL exactly through its `expire` timestamp or gives a grace window is external behavior. Long duration by itself is not a guaranteed bug; it raises likelihood for later byte ranges to hit an expired URL.

**Already handled.** Each separate AV loading request calls `stream(videoId:)`; within 5 minutes of expiry it re-resolves. A 403/410/404 during a request gets one remint.

**Fix design.** Before each new range request, check `stream.expires <= now + safetyMargin`; invalidate conditionally and refresh before sending. Refresh at chunk boundaries, not during a data task. Preserve the current requested offset and avoid changing content representation (same itag/container), since byte offsets must refer to identical bytes. If refreshed format differs, fail/recreate AV item from current playback time rather than splice representations.

**Failure-injection test.** Fake a URL expiring after first range; hold playback at pause then request a later range after clock advances; verify preemptive refresh uses identical content length/itag and correct continuation offset.

### 5. Player-level stall retry is intended for Navidrome address handoff and is inapplicable to YouTube streams

**Trace / ordered sequence.** Player marks waiting state in `timeControlChanged` and after 6 seconds checks path/address changes in `timeTick` (`PlayerEngine+Playback.swift:551-566,527-539`). It only guards `tracked.resolved.kind == .streaming`, which includes YouTube (`resolve` returns `.streaming` at `:49-54`). It calls `retryCurrentStreamAfterHandoff` (`:535-537`), which requires a reachable `services.currentBaseURL`, re-resolves via `resolve(entry.song)` and activates at current position (`:625-663`). YouTube `resolve` ignores server URL and uses kmyt. If no Navidrome base is available, it returns false; caller simply clears `isRetryingHandoff`; no queue-failure action follows. Item-failure handoff similarly enters this branch on network change, then `finishFailedItem` on false (`:688-704`).

**Actual source contradiction.** “streaming” conflates Navidrome streaming and YouTube URL-loader streaming. Handoff retries were written around LAN/WAN address changes but YouTube is not served through that address (the source comment acknowledges this for next-item address checks at `:615-623`). Stall may be re-resolved as kmyt if currentBaseURL exists, but this does not force a YouTube URL renewal because `YouTubeMusic.stream` still returns its current cache entry if >5 minutes valid.

**Already handled.** Stream item failure with changed network/address gets at most two handoff retries per entry per minute (`PlayerEngine.swift:173`; `PlayerEngine+Playback.swift:625-663`); a changed LAN/WAN address is handled for Navidrome streams and for already-prepared next items.

**Confidence:** High from guards and routing; actual stall symptom is AVFoundation-dependent.

**Fix design.** Branch retry strategy on `entry.song.isYouTube` / a source-kind enum: YouTube branch invalidates/remints the YouTube stream, recreates item at current elapsed time (subject to seek reliability), bounded per-entry; Navidrome branch keeps current address resolver. Do not require `currentBaseURL` for YouTube. Consider sharing range-loader errors through a typed callback so a terminal 403/range failure can trigger player recovery rather than only status failure.

**Failure-injection test.** Start fake YouTube stream, hold resource reads, signal network path count change but no Navidrome base URL; assert YouTube branch remints/reloads or reports terminal failure, never stays indefinitely in waiting state. Control test: Navidrome stream still invokes address resolver.

### 6. Loader request failure is surfaced late to AVPlayer and cannot directly recover the current playback position

**Trace.** `serve` catches errors and calls `request.finishLoading(with:)` (`YouTubeResourceLoader.swift:104-109`). `makePrepared` observes item status and dispatches to `itemStatusChanged` (`PlayerEngine+Playback.swift:250-277,579-589`); failed tracked item invalidates YouTube URL, then `finishFailedItem` advances/stops (`:666-722`). No YouTube-specific retry/resume occurs. `failedEntryIds` ensures a failed entry is skipped on subsequent scan (`:105-108`).

**Trigger.** Any 401/429/5xx/timeout, malformed body, cancellation misclassified by AVFoundation, or second renew failure. If item’s error only appears via failed-to-play-to-end notification/status, resolution is queued asynchronously; AVPlayer may already have advanced.

**Already handled.** Queue failure is not silent: error is logged/reported and next playable item is attempted; cached local-file failure removes cache and retries from stream (`:682-686`). YouTube cached-file failure similarly triggers this cached retry, then resolves live source because the YouTube URL loader route is available.

**Confidence:** High for absent explicit YouTube retry; medium for how AVPlayer notifies the particular resource loader error.

**Fix design.** Add source-specific retry policy and idempotency keyed by `QueueEntry.id`: first network/auth URL failure invalidates exact stream, reload current item at stable position, then allow one independent retry after bounded delay; preserve explicit user pause/skip state. Terminal error after cap should use existing `finishFailedItem` reporting/advance flow. Avoid retrying cancellation from skip.

**Failure-injection test.** Inject a first-range 503 then second URL success; expect same queue entry and time 0 to recover. Inject two failures; expect one terminal report and advancement. Skip before delayed failure callback; assert callback for old `PreparedItem` cannot replace the new item.

### 7. Cancellation tracking is per AV loading request, but cancellation and late completion race at request identity boundary

**Trace.** Delegate creates detached task keyed by `ObjectIdentifier(loadingRequest)` (`YouTubeResourceLoader.swift:27-39`); cancellation removes and cancels task (`:41-47`); task always invokes `finished(key)` after `serve` returns (`:31-33,49-53`). `serve` checks cancellation before each chunk and before `respond` (`:81,97`); cancellation catches intentionally do not finish the request (`:104-105`).

**Trigger / sequence.** Skip, seek, item replacement or AVFoundation cancellation cancels work; cancellation arriving while URLSession or stream resolution is suspended does not necessarily stop all underlying actor work. If cancellation races after final check but before `respond` / finish, canceled request may receive a late response. An `ObjectIdentifier` may theoretically be reused after request deallocation while stale task cleanup is pending; map cleanup can then remove a newly registered task. This last case is low likelihood and requires object lifetime/runtime confirmation.

**Already handled.** The task is canceled; URLSession async APIs generally cooperate with Swift task cancellation; chunk loop checks cancellation; task is removed from dictionary at cancel.

**Confidence:** High for task bookkeeping approach; medium/low for late AV callback consequences and identifier reuse.

**Fix design.** Retain a request-state token with `cancelled` flag/UUID and atomically verify current task/token before `respond` and `finishLoading`; do not key lifecycle solely on pointer identity. Ensure cancellation of a loader request cannot cancel a coalesced shared resolve for other requests (currently resolve task is actor-owned; callers await its value). `finishLoading` exactly once per request, except documented canceled state.

**Failure-injection test.** Block fake range request, cancel it, release response; assert no `respond` or finish callback happens after cancel and another request remains intact. Test concurrent same-video resolves with one request canceled, other request must complete.

### 8. Server fallback uses whole-file fallback for download but ranged reads for playback; the API contract is not verified here

**Trace.** After clients and config retry fail, `resolveStream` asks `YouTubeConfigStore.server("yt/audio/<id>")`, creates stream with nil length and 8 MiB chunk (`YouTubeMusic.swift:357-371`). Playback’s `probeLength` makes range 0-1 and demands Content-Range or positive expected length (`YouTubeResourceLoader.swift:112-121`), then playback issues ranges (`:79-103`). The download path explicitly treats missing length as “server fallback” and does one full-file GET expecting HTTP 200 (`YouTubeResourceLoader.swift:146-153`).

**Unknown external/runtime contract.** This repo trace does not establish whether deployed AutoMix server endpoint supports byte ranges, returns `Content-Range`, or buffers complete yt-dlp output before response. A full-body 200 with expected length can let probe pass, but playback then re-downloads or receives full file for every requested range; nonzero-range slicing may work only if entire body fits memory. A streaming/chunked server with unknown length fails probe despite an eventual body.

**Already handled.** Downloader has distinct no-length whole-file behavior; server request timeout is 120 seconds (`YouTubeMusic.swift:29-35`); normal playback probe rejects unidentifiable length rather than guessing.

**Confidence:** High for client expectations; unknown for server implementation/deployment behavior.

**Fix design.** Verify/document endpoint byte-range contract at server source/deployment. Prefer server responses with `Accept-Ranges`, stable `Content-Length`, correct 206 and Content-Range. If not supported, playback should use an explicit sequential proxy/buffer strategy rather than pretending full-file responses are ranges; do not fetch whole file repeatedly per AV request. Add fallback telemetry including client=`server` and status/range without exposing signed URLs.

**Failure-injection test.** Run fallback transport fixtures for 206 ranges, ignored Range 200 with known total, chunked unknown-size, and failed yt-dlp status. Assert bounded network bytes and coherent playback behavior for each.

### 9. LAN/WAN and account changes affect fallback server selection, not direct YouTube stream identity

**Trace.** App playback services are rebuilt on active account/address changes (`KnightMusic/App/ServiceWiring.swift:152-156` configures server fallback; `PlayerEngine.servicesDidChange` refreshes artwork/next-item address but does not replace current item: `PlayerEngine.swift:216-221`). YouTube direct resolution never references Subsonic client/base URL (`PlayerEngine+Playback.swift:30-34,49-54`). Server fallback URL comes from `YouTubeConfigStore.server` (`YouTubeMusic.swift:366-369`).

**Finding / unknown.** The YouTubeMusic actor’s `streams` cache is keyed only by videoId, independent of active account. If server fallback URL embeds account-specific base/auth and account changes while a cached fallback stream is live, subsequent requests may keep using the old URL until expiry (distant future for server stream); `invalidate` on media error clears it. Need inspect `YouTubeConfigStore.server` for whether it reads current active config dynamically; this report did not find a playback-account hook in `YouTubeMusic.stream`. Direct YouTube URLs are intentionally not tied to Navidrome LAN/WAN choice.

**Already handled.** Navidrome network/address handoff code re-resolves base URL and re-prepares next item, but explicitly excludes YouTube in `checkNextPreparedAddress` (`PlayerEngine+Playback.swift:615-623`).

**Confidence:** High for stale fallback URL risk at source level: config closure changes, while stream cache key is videoId-only and has distant-future expiry. Whether a given server URL contains auth/account data depends on `SubsonicClient.autoMixURL` configuration.

**Fix design.** Make server fallback provider return a stable account/config generation; include fallback base/account generation in stream cache key or invalidate streams when config server changes. For media fallback, avoid embedding user secrets in error logs; current logs include only video ID/reason, which is good. On account switch, avoid forcibly interrupting direct public YouTube playback unless product policy requires it.

**Failure-injection test.** Configure fallback server A, resolve video, switch to server B, request another range; assert policy is explicit: old stable public URL remains usable or new stream is minted from B, never silently uses stale auth/base. Test direct URLs remain independent of server switch.

### 10. Cache source choice is keyed by song ID, not quality, and YouTube quality display is fixed

**Trace.** `resolve` checks DownloadManager then StreamCache before YouTube streaming (`PlayerEngine+Playback.swift:37-53`). StreamCache index records one file per song ID with quality metadata (`StreamCache.swift:16-21,287-306`); `cache` is a no-op if same song is cached, active, or queued (`:141-150`). YouTube stream selection prioritizes itag 140/139 and AAC formats, independent of app bitrate settings (`YouTubeMusic.swift:415-429`). `cacheExtension` forces M4A for YouTube (`PlayerEngine+Playback.swift:16-20`).

**Trigger.** A YouTube song cache from an earlier download remains selected after settings/quality changes; app’s settings quality is intended for Navidrome stream bitrate only. Audio quality selected by YouTube is not surfaced in `YTStream` to user-facing AudioDescription; description is “YouTube Music • AAC” (`PlaybackSupport.swift:168`).

**Already handled.** Cache quality is persisted and returned for cache playback; stream-cache view/settings can show size/provenance; YouTube is deliberately omitted from normal “save ahead” list and from AutoMix transition (`PlayerEngine+Playback.swift:378-379,410-415`; `PlayerEngine+AutoMix.swift:108-109`).

**Confidence:** High.

**Fix design.** If one fixed AAC quality is product intent, document it in stream info and don’t present Navidrome quality setting as affecting YouTube. If multiple qualities are later introduced, key cache records by `(songId, source, format/itag/quality)` or invalidate old cache when requested quality changes. Keep API contract `cachedFileURL(for:)` stable by selecting preferred variant internally.

**Failure-injection test.** Cache a YouTube item, change configured YouTube itag order, force re-download; assert selected file/metadata matches policy and no stale index points to a partial/old asset.

### 11. Explicit cache/download path has weaker URL renewal than playback loader

**Trace.** StreamCache detects synthetic YouTube URL, then calls `YouTubeAudioDownloader.download` (`StreamCache.swift:249-256`). Downloader resolves one `YTStream` once (`YouTubeResourceLoader.swift:146-148`), schedules four concurrent ranges (`:158-180`), and any non-206, short body or 403 fails the whole task (`:169-178`); 403 invalidates cache but does not retry the download (`:173-175`). For unknown length, it makes one whole-file request and requires 200 (`:148-153`).

**Trigger.** Expiration while downloading a long track or one 403 from a range → task group throws, temp file removed by outer `download`, StreamCache logs and drops activity; no user-facing retry/error callback is apparent (`StreamCache.swift:271-285`). The cache worker’s normal session cancellation controls TaskGroup, but in-flight sibling writes complete/throw before scope closes.

**Observed evidence.** Probe `expired` issued all four parallel ranges against the signed URL, received 403, then failed without any second URL resolve/range retry. Probe `html` received HTTP 200 `text/html` from the no-length path and committed the login page as an M4A cache file because that branch checks status only. Both are recorded in `depp-research/experiments/youtube-downloader-results.json`. The probe confirms its tested FoundationNetworking path; URLSession behavior on iOS remains untested. **Already handled.** Partial temp file is removed on thrown range failure; expected range byte count is checked; max 4 concurrent ranges; YouTube is excluded from routine prefetch and AutoMix in main sync paths.

**Confidence:** High.

**Fix design.** Downloader should have generation-aware bounded retry: cancel outstanding requests on generation expiry; remint once; restart failed ranges only if content identity/length match, otherwise restart whole temp file. Persist/resume only with validator (ETag/content length/content identity); never combine bytes from different signed representations. Surface failed cache state through existing activity/error affordance or allow explicit retry.

**Failure-injection test.** Fake one of four ranges returning 403 while others are delayed; remint same content; assert no partially mixed file is committed, retry succeeds, and cancellation removes temp file. Also test refreshed content length changes and require full restart.

### 12. Background, lock, interruption, and media-services reset

**Trace.** Player installs interruption callbacks: pause decks on interruption and resume only if system says resume and `userWantsPlaying` remains true (`PlayerEngine+Playback.swift:459-500`). Media-services reset captures current index/time, replaces AVQueuePlayers and reloads (`:502-515`). Background notification calls `appDidEnterBackground` (`PlayerEngine.swift:196-199`; implementation nearby in playback extension/source search). Lock-screen controls use same PlayerEngine remote command path. None of these paths contains a YouTube-specific URL invalidation check.

**Finding.** For ordinary background audio, keeping current AVPlayer/loader alive is correct. On a long suspension, an outstanding range task may time out or a later seek/resume may encounter expired URL; loader’s selected status refresh handles 403/410/404 once. A `.failed` item triggers queue advancement rather than same-track retry. Media-services reset rebuilds item but `stream(videoId:)` can reuse near-expiry URL only if still >5 minutes fresh; stale server fallback has `.distantFuture` expiry.

**Unknowns.** iOS background execution policy, AVFoundation outstanding resource request lifecycle, interruption notification ordering, and lock-screen seek behavior cannot be established by source alone.

**Already handled.** Interruption state and explicit user intent guard prevent unwanted resume; media reset restores position; normal AV asset requests are canceled by AVFoundation when replaced, with loader task cancellation support.

**Confidence:** High for source paths; runtime behavior unknown.

**Fix design.** On rebuilding YouTube item after reset/resume, explicitly refresh if URL is within safety window. Keep request-level cancellation behavior. If stream task fails on resume, route through the same source-specific retry path as finding 6 before queue advancement.

**Failure-injection test.** Simulate interruption longer than signed URL lifetime, resume, and seek from lock-screen path; ensure fresh URL, correct elapsed position, and no auto-resume if user paused during interruption. Separately simulate media-services reset with server fallback and ensure `.distantFuture` URLs are not assumed permanently valid if server config changed.

### 13. AutoMix, next preparation, skip, and concurrent requests

**Trace.** `prepareNext` prepares a gapless successor only when playable; `makePrepared` can attach a loader to YouTube, but AutoMix explicitly returns early if outgoing or incoming is YouTube (`PlayerEngine+AutoMix.swift:83-109`). StreamCache save-ahead filters YouTube from normal upcoming items (`PlayerEngine+Playback.swift:378-379,410-415`). A YouTube next item can still be resolved/inserted for gapless (`:298-313`), so its loader can start before user skips to it. `next` uses prepared fast path and calls `advanceToNextItem`/`promoteNext` (`PlayerEngine.swift:380-407`).

**Finding.** Main cache is not automatically downloading YouTube, but a prepared next YouTube item and current YouTube item may concurrently request the same video and share stream resolution. Per-request task cancellation handles skips; actor coalescing avoids duplicate resolution. Once current and next are same video (repeat-one / duplicate entries), identical stream can have parallel media reads. No loader-level concurrency cap exists.

**Already handled.** AutoMix avoids the difficult full-download transition for YouTube. Cache worker has maxConcurrent=3 (`StreamCache.swift:39-42`), but that does not cap loader requests; YouTube downloader uses 4 chunk tasks (`YouTubeResourceLoader.swift:165-180`). `promoteNext`/tracked identity checks avoid stale item status events controlling current state (`PlayerEngine+Playback.swift:569-589`).

**Confidence:** High.

**Fix design.** Add bounded per-video request concurrency or URLSession prioritization only if diagnostics show contention; preserve AVPlayer’s ability to read metadata and seek. Make `PreparedItem` generation identity part of loader callback/error path. When skip occurs, old loading request cancellation should not invalidate a stream used by the newly promoted item.

**Failure-injection test.** Queue duplicate YouTube entries with repeat mode, begin current and prepared-next metadata/range requests, skip rapidly, then deliver delayed failure to old item. Assert promoted item continues, old failure cannot invalidate new stream or move queue, and active request count stays under configured limit.

### 14. Account switches and logout are not YouTube auth changes, but server fallback config is an ownership boundary

**Trace.** `YouTubeMusic` is a global singleton (`YouTubeMusic.swift:40-53`) with in-memory video-ID cache; its APIs accept video ID, not `AppModel.client` or account ID (`KnightMusic/Core/YouTube/YouTubeMusic.swift:340-355`). Direct YouTube stream client uses public InnerTube visitor data, not Navidrome account auth. Playback service rebinding calls `servicesDidChange` (`PlayerEngine.swift:216-221`), whose only current-item behavior is artwork refresh and next address check.

**Finding.** Switching a Navidrome account should not invalidate a direct googlevideo signed URL. It may affect AutoMix server fallback configuration: `YouTubeConfigStore.server` is a closure over the active `SubsonicClient` (`KnightMusic/Core/YouTube/YouTubeConfigStore.swift:41-58`); `ServiceWiring` replaces that closure as the app session changes (`KnightMusic/App/ServiceWiring.swift:152-156`). The cached `YTStream` can outlive the closure change, specifically for server fallback (`YouTubeMusic.swift:340-355,366-369`). There is no evidence of YouTube cookies being persisted per Navidrome account; visitor session is global in process.

**Already handled.** YouTube direct stream lookup remains independent from LAN/Tailscale address and account-bound Subsonic client.

**Confidence:** High that there is no account key in the actor cache and its server fallback stream can persist across account changes; actual URL auth scope depends on client URL construction.

**Fix design.** Treat server fallback config version as part of stream identity; have config-store notify/invalidate when server target changes. Never include credentials in cache keys/log strings. Decide explicit behavior for account switch during current direct stream: continue current public media URL; only refresh if fallback endpoint changes.

**Failure-injection test.** Exercise direct source and fallback source across account switch/logout. Assert direct source continues without calling Subsonic; fallback never contacts previous account host after config change.

## Source contradictions vs runtime/library unknowns

### Actual source contradictions / gaps

- Retry comments imply an expired YouTube URL can be reminted; implementation gives one retry per resource request and no player-level same-track YouTube retry (`YouTubeResourceLoader.swift:85-109`, `PlayerEngine+Playback.swift:666-722`).
- Player handoff stall retry is keyed to `.streaming`, including YouTube, but depends on Navidrome `currentBaseURL` and resolver behavior (`PlayerEngine+Playback.swift:527-539,625-663`; YouTube resolution ignores base URL at `:30-34,49-54`).
- Range status acceptance does not validate Content-Range or exact 206 byte count (`YouTubeResourceLoader.swift:92-103`).
- Probe does not require positive length (`KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:112-121`).
- Downloader invalidates on 403 but fails rather than retrying (`KnightMusic/Core/YouTube/YouTubeResourceLoader.swift:169-178`).
- Stream invalidation is unconditional by video ID, so stale responses can clear newer cached entries (`YouTubeMusic.swift:352-355`).
- Direct player cache and URL cache have different retry policies; cache downloader can fail in a case playback loader recovers.

### Runtime/library/deployment unknowns

- AVFoundation’s exact behavior when `AVAssetResourceLoadingRequest` receives a short `respond(with:)`, is canceled while suspended, or is failed by `finishLoading(with:)`.
- Whether YouTube consistently returns exact 206 ranges, ignores ranges with 200, includes `Content-Range`, or honors signed URL expiry exactly.
- Whether AutoMix fallback endpoint supports HTTP Range and stable length; downloader and player impose different contracts.
- Whether iOS background suspension cancels a pending request, whether audio playback keeps enough execution time, and lock-screen seek timing.
- Whether a stream refreshed after expiration preserves byte-identical representation and length; safe range continuation assumes it does.
- Whether server fallback URLs are account-specific, rotated, or remain stable for the process lifetime.

## Recommended investigation order

1. Add deterministic transport seams/failure injection for loader and downloader (range headers, body lengths, status, delays, cancellation); no device needed to establish client-side contracts.
2. Resolve source contradictions: conditional invalidation, strict byte-range validation, positive length, source-specific player retry.
3. Verify deployed AutoMix endpoint’s range behavior and server fallback auth/config scoping.
4. Only then run device scenarios for AVFoundation buffering, seek, background/interruption and lock/unlock behavior. This report makes no claim those have been device tested.
