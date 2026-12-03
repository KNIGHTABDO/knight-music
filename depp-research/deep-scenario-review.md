# Deeper scenario review and executable evidence

This pass responds to the user's 2026-11-17 correction that the initial audits stayed too close to individual files and did not sufficiently investigate real streaming/background workflows. It supplements, rather than replaces, the full project audit. Current production source remains unchanged.

## What actually ran

Three isolated Linux Swift/Foundation probes execute extracted **current production functions**, not reimplementations of their algorithm. Network fixtures run only on a temporary loopback HTTP server; compilation/output files are temporary. Resolver and AVFoundation/engine request objects are explicitly stubbed where Linux cannot supply them. These tests prove algorithm behavior at those seams, not iPhone audio decoding, background scheduling, thread affinity or live YouTube behavior. Source SHA256 values are saved with results so stale results can be detected.

| Probe | Control | Failure observation | Evidence |
|---|---|---|---|
| Actual YouTubeAudioDownloader + YTStream | Correct 206 ranges reconstruct all 16 expected bytes | Wrong Content-Range accepted as successful corrupt file; HTTP200 HTML fallback accepted as successful file; 403 fails without remint retry | experiments/youtube_downloader_probe.py; experiments/youtube-downloader-results.json |
| Actual resource-loader serve/probeLength + YTStream | Correct ranges deliver16/16 expected bytes and finish | Wrong ranges deliver corrupt bytes and finish; server ignoring Range with truncated200 body delivers4/16 bytes then finishes successfully | experiments/youtube_loader_probe.py; experiments/youtube-loader-results.json |
| Actual retryCurrentStreamAfterHandoff | Deterministic gate suspends at real re-resolution await | Skip to B+pause, or clear playback, then old retry completes: A is activated with autoplay=true while latest userWantsPlaying=false | experiments/handoff_race_probe.py; experiments/handoff-race-results.json |

## DEEP-01 / P1 — YouTube streaming accepts bytes from the wrong range

**Reachable chain:** YouTube song UI → PlayerEngine.resolve (:49–53 in PlayerEngine+Playback.swift) → kmyt URL → makePrepared (:241–243) installs shared resource loader → YouTubeResourceLoader.serve (:55–103) → direct resolved URL or server fallback. This is the normal YouTube streaming route.

**Failure:** At YouTubeResourceLoader.swift:83–99, only status200/206 and nonempty body are checked; no Content-Range start/end/total validation. A206 body of the right byte count but belonging to another range is forwarded to AVPlayer. Loopback experiment requested four different ranges; fixture replied Content-Range0–3 every time and different bytes; function reported success for all16 bytes. Decoder outcome is not tested, but the byte integrity contract is already broken.

**Fix design:** Shared HTTP range reader parses and validates206 Content-Range against requested bounds, actual length and stable representation total. Reject inconsistent bytes before respond/write. Pin representation identity (itag/container/length and ETag where supplied); a renewed different representation must recreate the asset and seek by media time, never splice at old byte offsets. Preserve exact User-Agent/client binding. Reuse this validator for cache path to avoid divergent semantics.

**Acceptance:** Correct partial ranges, partial final range, wrong start, wrong total, malformed header, changed representation, encoded body,206 body-length mismatch,416 and EOF boundaries. Every invalid response fails recoverably with no corrupted commit. Real AVPlayer seek/start tests follow on iOS.

## DEEP-02 / P1 — A truncated range-ignoring200 response is declared successfully loaded

**Code:** YouTubeResourceLoader.swift:93–103 slices a200 body as if it is the complete representation. If the new slice is empty, it breaks and calls finishLoading rather than verifying requested bytes were delivered.

**Reproduction:** Declared stream length16; fixture ignores Range and returns only first4 bytes. First request receives4; second request at offset4 produces an empty slice. Actual function reports success with4 bytes received and declared length16. This is a reachable streaming algorithm, not just the dormant whole-file helper.

**Fix design:** Treat200 to a range request as a full-body response only with valid full length and bounded streaming handling; require complete fulfillment before success. Avoid repeatedly downloading whole files per small chunk. On short/early EOF, emit a typed incomplete-response error and retry only safe missing intervals under a bounded budget. Ensure offset addition/length arithmetic is checked and nonnegative.

**Acceptance:** Add short200 fixture to native tests and require failure, not success. Full200 response can be deliberately supported once without N repeated downloads, with memory bounds. Zero-length/probe-error/offset-at-EOF cases must finish consistently.

## DEEP-03 / P1 — Network recovery can undo Skip, Pause or Clear after an await

**Code path:** PlayerEngine+Playback.swift:626–663 captures old tracked entry, position and userWantsPlaying, awaits services.reresolveAddress (:645), then unconditionally activates captured entry (:661). It does not revalidate tracked/current queue/account/intent generation. The isRetryingHandoff flag prevents some concurrent scheduling but does not validate the captured operation after reentrancy. Failure callback scheduling (:694–699) can also run finishFailedItem on an old prepared item; helper (:707 onward) lacks its own current-item guard.

**Reproduction:** Actual extracted retry function was paused by a deterministic async resolver gate. After changing tracked from A to B and user intent to paused, release returned retry_result=true, activated_song=A, autoplay=true, latest_user_wants_playing=false. Clearing tracked entirely during gate produced the same resurrection.

**Fix design:** Capture a playback recovery token containing account generation, queue entry UUID, prepared-item identity and recovery generation. After every await, require token still current before resolve/activate/failure side effects. Use latest desired play state; a user Pause cancels autoplay intent even if recovery remains valid. Stop/Clear/Skip/scene-owner change invalidates token. Serialize/dedup recovery per item and guard finishFailedItem at point of mutation. Do not blindly retry YouTube through Navidrome address discovery: use source-specific recovery.

**Acceptance:** Deterministic delayed resolver tests for skip, pause, clear, account switch, duplicate same-song entries, movie/recognition focus change, concurrent retry and old failure. None may resurrect old audio or stop new audio. Preserve elapsed-time resume only for the same active entry/representation.

## DEEP-04 / P1 enhancement — Completing an album after leaving the app requires durable work admission

**Current chain:** Add All enqueues local NavidromeImportCenter Jobs. drain (:214–220) runs one job and waits for it before submitting next. YouTubeImporter uses a normal URLSession request and2-second polling, not a persistent background URLSession workflow. A submitted server youtube.py._import thread can continue on the server while the app is suspended; the rest of a client-local batch has not yet been submitted. Hermes imports are also driven by client queue/run-follow logic. Persistent local pending entries help relaunch recovery but do not execute code while iOS suspends the app.

**Implication:** An already admitted remote import and an entire user-selected playlist are different guarantees. Background audio execution can incidentally keep client work alive, but it must not be the basis of download promises. This is the specific end-to-end behavior the initial file audits did not explain clearly.

**Fix design:** Admit a bounded batch durably on server, with per-account/user authorization, idempotency keys, restart-safe job records and persistent queue. Native app journals operation and batch/item IDs before UI says accepted. Server drives download→tag→scan/index confirmation independently; native app reattaches by IDs, not by reissuing downloads. For user-requested local offline copies, once imported library IDs are confirmed, create account-owned background URLSession download tasks and reconcile staged files. Native UI distinguishes server queued/downloading/indexing from device queued/transferring/verifying/available offline. Surface partial success and retry only unfinished items.

**Acceptance:**20/500-item batch admitted, close app after first item, restart server mid-batch, relaunch client on another account, duplicate admission, auth revoked and disk full. All accepted work stays bounded and queryable. Server completion is not falsely labeled device-offline availability.

## DEEP-05 / capability gap — YouTube offline support is not established by a helper enum

Normal DownloadManager.download (:139) excludes YouTube. Both save-ahead cache branches (:379,:410) exclude it. AutoMix excludes YouTube (:109). The YouTubeAudioDownloader helper is referenced from StreamCache's generic run path but no ordinary YouTube offline admission route was found in those callers. Therefore its reproduced validation failures are latent unless another caller reaches it or a new offline feature enables it. Do not advertise existing YouTube background/offline support because the helper is present.

**Product path:** Make “Add to Library” and “Keep Offline” outcomes explicit. The existing import→Navidrome→normal background download architecture can support both without relying on expiring direct YouTube links or JavaScript execution in the background. Persist the dependency operation so server import completion can be reconciled to pending local download on the next permitted OS wake/foreground. Reliable fully automatic chaining while suspended requires device validation and iOS scheduling design; no promise of execution after force-quit.

## Background contract: precise promise

[Apple's background-session documentation](https://developer.apple.com/documentation/foundation/urlsessionconfiguration/background(withidentifier:).md), accessed2026-11-17, distinguishes OS-managed transfer continuation from ordinary in-process requests. System termination and explicit user force-quit differ: force-quit cancels background transfers and prevents automatic relaunch until the user reopens the app. Native background file transfer can survive normal suspension/system termination when correctly reattached; a Task, timer or networkServiceType.background does not create that guarantee.

The full capability matrix and first-unlock/callback/storage issues are in luna-background-transfers-deep.md. The14-scenario resolver/stream/cache analysis is in luna-youtube-streaming-deep.md. These must be read in full by Opus along with this experimental evidence.

## HTTP correctness reference

[RFC9110 range semantics](https://www.rfc-editor.org/rfc/rfc9110.html#name-content-range), accessed2026-11-17, defines range response metadata and partial representations. Our project-specific application is to validate correspondence and representation continuity before joining bytes. This is separate from validating codec/container metadata with AVFoundation after the file is complete.

## Required next depth beyond these examples

Apply the same async-boundary and accepted-work trace to account edits/switches, queue restoration, offline search, import matching and duplicate handling, backup apply/upload, artwork decode/eviction, lyrics fetching, Duet media ownership, recognition capture, CarPlay/intent activation and server watchdog recovery. A useful finding must identify the operation owner, durable state, cancellation boundary, stale-result guard and user-visible recovery, rather than only saying “add retries” or “optimize.” The final plan must map every such scenario to concrete work and acceptance evidence.


## WEB-LEAD-01 / P1 — Associated frontend can open VLC after disposal

Associated local Streamora source exists at /home/knight/Desktop/projects/streamora, revisionb5e5b10 (newer than native baseline89f802b); this is not proof the exact checkout is deployed. js/player/vlc.js:83–95 awaits three listener registrations before engineOpen, without checking closed between awaits. close(:97–102) sets closed and calls engineClose, but does not invalidate the pending open sequence.

Actual module probe experiments/duet_web_disposal_probe.mjs gates first addListener, closes the VlcVideo, then releases gate. Result in duet-web-disposal-results.json: calls engineClose then engineOpen, object closed=true and opened=true; all listeners removed. Thus a component can dispose its controller yet subsequently request native playback without remaining listeners. Native bridge engineOpen creates VLC and takes focus, making hidden/ghost playback a concrete cross-boundary risk. This is actual JS lifecycle execution with a fake plugin, not a physical device playback test.

Fix: one session generation/abort token shared by open and close; after each await, verify generation and closed before registration/side effects; if closure occurs after native open was issued, cleanup must close only that exact session, not a newer player's global engine. Native bridge commands/events should carry session IDs so old teardown cannot close new playback. On failure/abort remove all handles, settle promise and suppress stale play/waiting events. Validation: dispose at each listener-await and engine-open reply boundary, replace stream immediately, delayed native events, repeated open/close; never native-open after invalidation, never close newer session.

Full two-sided contract research is in luna-duet-web-contract-deep.md. Earlier declarations that local Streamora source is unavailable are superseded by direct filesystem inspection. Deployed frontend revision remains unverified.
