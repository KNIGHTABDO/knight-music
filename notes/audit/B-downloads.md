# Audit B: Downloads, storage, transfers

Scope read in full: Core/Downloads/* (DownloadManager, DownloadSessionDelegate, TransferReceipt, StorageManager, AutoDownloader), UI/Shell/TransfersIndicator.swift, UI/Settings/StorageView.swift, UI/Library/DownloadMostPlayedButton.swift, AppDelegate background-session hook (App/KnightMusicApp.swift), and the callers in AppModel / ServiceWiring / album, song, selection and settings UI. Streamora/Duet contain no native download or transfer code (grep for transfer|download in KnightMusic/Streamora and KnightMusic/Duet returns nothing), so nothing to audit there. Everything below was verified by reading code (no build possible).

## Summary

The core design (background URLSession, durable receipts written on the delegate queue, attempt-scoped paths, owner-scoped folders, epoch guards) is careful and I could not find a crash or a data-loss race in the happy path. The weak spots are around it: what happens when the network or address changes, when a transfer fails transiently, when the account is removed, when verification cannot read a format, and the almost complete absence of user feedback (no completion, no failure, no storage preflight). Also the observation granularity of `statuses` makes every progress tick re-render every download-aware row.

Counts: P0 0, P1 4, P2 11, P3 11.

---

## P1

### [P1] Removing an account leaves its downloaded audio on disk and its transfers running
- Where: App/AppModel.swift:389-408 (`removeAccount`), Core/Library/LibraryDatabase.swift:23-25 (`deleteFiles`), Core/Downloads/DownloadManager.swift:167-182 (`deactivate`). The doc comment at AppModel.swift:383 says "deletes its local mirror (downloads included)".
- What happens: `removeAccount` calls `LibraryDatabase.deleteFiles(for:)`, which only removes the account's library directory (the sqlite mirror, including the `download` table). Audio files live in a different tree, `Application Support/Downloads/<ownerId>/` (DownloadManager.swift:69-70, 240). Nothing deletes that folder (grep for `downloads.directory`/`Downloads` in App/ and Core/API finds no removal). `deactivate()` only clears in-memory dictionaries and never cancels URLSession tasks either, so in-flight tasks of the removed account keep running, and their staged files and `.receipts/<owner>/*.json` pile up forever (the owner is never configured again, so `reconcileReceipts` never cleans them). Scenario: user has 20 GB of FLAC downloaded, signs out to re-add the server with a new address; the 20 GB is invisible (rows are gone, StorageView shows 0) but still occupies the device, and no UI can free it.
- Fix: in `removeAccount` (before `deleteFiles`) call a new `DownloadManager.purge(ownerId:)`: cancel session tasks whose `TransferTaskIdentity.ownerId` matches (`session.allTasks` + `parse`), then delete `directory/<ownerId>` and `directory/.receipts/<ownerId>` off the main actor (`Task.detached`). Also run a launch-time sweep: any child folder of `directory` whose name is a UUID not present in `AccountStore` is removed.
- Confidence: high

### [P1] Transfers created during a network or address change bind to a stale host and fail for good
- Where: App/AppModel.swift:271-281 (`networkChanged`: `downloads.networkDidChange()` runs immediately, `reresolveAddress` only after an 800 ms sleep), Core/Downloads/DownloadManager.swift:472-505 (`startQueued` bakes `urls.streamURL`/`downloadURL` into the task), 488-491, ServiceWiring.swift:161-175 (the session observer never tells downloads about an address change).
- What happens: the URL (host included, LAN vs Tailscale) is fixed when the URLSession task is created, and up to 16 tasks are admitted at once (`maxForegroundAdmission`). When the phone leaves the home Wi-Fi, `networkChanged()` calls `startQueued()` first, while `services.urls` still points at the LAN client and `isOffline` is still false, so every task admitted at that moment targets an unreachable 192.168.x address. Tasks already admitted to iOS are never re-pointed either. They end with a connection error, become `.failed` (finished() DownloadManager.swift:593-598) and are not retried until the next app launch (see next finding). A queue of 100 songs queued at home and continued on the road burns through its admission slots against the dead address.
- Fix: (1) in `startQueued` bail out while `services.isResolvingAddress?() == true` (the hook already exists in PlaybackServices) and call `downloads.networkDidChange()` again from `reresolveAddress` after `installClient`. (2) Add `DownloadManager.addressDidChange()`: for every `active` id whose task has `countOfBytesReceived == 0` and whose `originalRequest.url?.host` differs from the new base URL, cancel the task with a "superseded" marker and re-queue it with the same attempt (needs the receipt/attempt flow to treat a superseded cancel as non-terminal). (3) Classify `NSURLErrorCannotConnectToHost/TimedOut/NotConnectedToInternet/NetworkConnectionLost/CannotFindHost` as transient (next finding).
- Confidence: high that the URL is baked at creation; medium-high that the ordering race is hit in practice (depends on how fast NWPath settles).

### [P1] Transient failures become permanent; no resume data, no backoff, no automatic retry while the app runs
- Where: Core/Downloads/DownloadSessionDelegate.swift:81-89 (error path ignores `NSURLSessionDownloadTaskResumeData`), DownloadManager.swift:593-598 (every non-staged outcome becomes `.failed`), 157-164 (the only automatic retry: once per launch).
- What happens: any `didCompleteWithError` (connection lost, timeout, 5xx while Navidrome restarts, server unreachable at start) turns the song `.failed` with the raw `localizedDescription`. A 200 MB FLAC that failed at 95 % restarts from byte 0 because the resume data in `(error as NSError).userInfo[NSURLSessionDownloadTaskResumeData]` is dropped. Nothing retries until the app is relaunched (`retryFailed()` in `configure`) or the user finds the hidden sheet. Scenario: 40-track album, Wi-Fi blips for 3 s, 12 songs are failed for the rest of the session and the user is not told (see "no feedback" below).
- Fix: carry `resumeData` in `TransferReceipt` (new optional `resumeDataBase64`), and on retry use `session.downloadTask(withResumeData:)` (keep the same taskDescription). Add a typed `DownloadFailure` (transient/network, auth, server status, disk full, unverifiable, cancelled) instead of strings; transient ones go back to `.queued` with exponential backoff (5 s, 30 s, 2 min, max 5 attempts) and are re-kicked on `networkDidChange` and when `serverReachable` flips true. Only permanent errors stay `.failed`.
- Confidence: high

### [P1] "Opus" (and any format AVAudioFile cannot open) downloads fully, then always fails verification, and is re-downloaded on every launch
- Where: UI/Settings/PlaybackSettingsView.swift:9,48-52 (download Format offers `opus`), Core/Downloads/DownloadManager.swift:231-232 (ext = format), 643 (`AVAudioFile(forReading:)` as the verifier), 697-699, 145-147, 161-163.
- What happens: with Quality = 192 kbps and Format = Opus, Navidrome returns Ogg Opus. `AVAudioFile` (and AVPlayer) on iOS cannot read Ogg Opus, so `finalize` throws, the song becomes `.failed` "Downloaded audio could not be verified", and `configure` re-queues all `.failed` rows at every launch, downloading the same unplayable audio again. The same happens with Original quality for library files in ogg/opus/wma/ape/wv (`song.suffix` is used as ext). The user wasted the whole transfer and gets a message with no remedy.
- Fix: remove Opus from the download Format picker (and from Wi-Fi/Cellular streaming format if AVPlayer cannot play it; confirm) or map it to aac for downloads; in `download(songs:)` choose a playable transcode (mp3/aac at the chosen or 256 kbps) when `song.suffix` is not in an AVFoundation-playable set; mark "unverifiable" failures as permanent (excluded from the launch auto-retry) and say so in the row ("Format not playable on iPhone; choose MP3 or AAC").
- Confidence: medium-high (Ogg Opus support in AVAudioFile on iOS 26 not 100 % certain; check on device with one .opus file).

---

## P2

### [P2] One undecodable receipt file blocks every download for that account permanently
- Where: Core/Downloads/TransferReceipt.swift:60-67 (`readAll` uses `.map { try JSONDecoder().decode(...) }`), DownloadManager.swift:383-390, 354-357, 341-345.
- What happens: a single unreadable `<attempt>.json` (truncated by a crash on a non-atomic filesystem path, a future change of the `TransferReceipt` schema, a file from a downgrade) makes `readAll` throw; `reconcileReceipts` returns false; `markRecoveryBlocked` flags every queued/downloading item; `receiptsReconciled` never becomes true and `startQueued` has `guard ... receiptsReconciled`, so nothing ever starts again. Retrying hits the same file forever. Only reinstalling fixes it.
- Fix: decode per file with `try?`; on failure move the file to `.receipts/<owner>/.corrupt/` (or delete it), log it, and continue. Reserve the "blocked" state for real I/O errors on the directory itself.
- Confidence: high on the logic; trigger probability low-medium.

### [P2] Queue is not restarted when the server becomes reachable again
- Where: App/AppModel.swift:40-52 (`serverReachable` didSet only does `refresh()`), ServiceWiring.swift:210-217 (only settings changes call `downloads.networkDidChange()`), DownloadManager.swift:473 (`!services.isOffline` where `AppModel.isOffline` in automatic mode = `!network.isConnected || !serverReachable`, AppModel.swift:90-95).
- What happens: if the user queues downloads (or auto-download fires) while `serverReachable` is false (server rebooting, Tailscale not yet up, address resolution still failing), `startQueued` returns early. When `serverReachable` flips back to true without an NWPath change, nothing calls `networkDidChange()`. The sheet shows "Waiting for your server" until some unrelated setting changes or the network path changes.
- Fix: in the `serverReachable` didSet (true branch) and after a successful `reresolveAddress` that changed the URL call `downloads.networkDidChange()`.
- Confidence: high

### [P2] No free-space check: a full disk makes every queued item download completely and then fail at the final move
- Where: DownloadManager.swift:219-291, 472-505 (no capacity check; grep for `volumeAvailableCapacity` finds none anywhere), DownloadSessionDelegate.swift:58-72 (the only disk-full detection is `moveItem` failing after the full transfer).
- What happens: queue 300 FLAC songs with 3 GB free. The first ~15 complete, then each remaining one downloads over the network until the end, fails with "Couldn't save the file: ... No space left on device", and `finished()` immediately admits the next, which repeats the waste for the entire queue. The device can also get so full that the receipt write fails (`receiptWriteFailed`) and the OS temp file is lost. The failed rows then get auto-retried on next launch.
- Fix: before admitting in `startQueued` read `URL.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])`; require headroom (e.g. max(500 MB, 2x expected file size; expected size = `song.size` for raw downloads, `duration*bitrate/8` for transcoded). When below, stop admitting, set the remaining queued items to a `.paused(.storageFull)` reason, show it in the sheet/pill and a notification, and resume on `UIApplication.didBecomeActive` re-check. Map `NSPOSIXErrorDomain` 28 / `NSFileWriteOutOfSpaceError` to the typed failure and do not auto-retry it.
- Confidence: high

### [P2] "Download over Cellular = off" does not cover Personal Hotspot / Low Data Mode, and changing it does not affect tasks already admitted
- Where: DownloadManager.swift:492-493 (`request.allowsCellularAccess = snapshot.allowsCellular` is the only constraint), 238, 482-486, ServiceWiring.swift:207-215.
- What happens: (a) With the toggle off, a phone on an iPhone hotspot or a metered/Low Data Mode Wi-Fi is not "cellular" for URLSession, so it still downloads; the stream path already treats `isExpensive` as cellular (ServiceWiring.swift:102) but downloads do not. (b) The setting is snapshotted per song at queue time (`requestSnapshots`) and up to 16 tasks are handed to iOS at once, so flipping the toggle off while on cellular changes nothing for those 16 (and for the rest, the snapshot, not the current setting, is used).
- Fix: set `request.allowsExpensiveNetworkAccess = snapshot.allowsCellular` and `request.allowsConstrainedNetworkAccess = snapshot.allowsCellular`. On `downloadOverCellular` change, re-evaluate: cancel tasks with `countOfBytesReceived == 0` (or with resume data) and re-create them with the new flag, and refresh the snapshot of queued items from current settings instead of the stale one.
- Confidence: high

### [P2] Background wake: completion handler is called before the finished download is finalized and before the queue is refilled
- Where: Core/Downloads/DownloadSessionDelegate.swift:105-108, App/KnightMusicApp.swift:8-14, 39-51, DownloadManager.swift:472-478 (`maxBackgroundRefill = 3`, `maxForegroundAdmission = 16`).
- What happens: `urlSessionDidFinishEvents` hops to the main actor and calls the system completion handler as soon as events are delivered. At that point the `finished()` Task has only just been scheduled; `finalize` (AVAudioFile verify, move, DB write) and the refill `startQueued()` (admitting at most 3) happen after the handler, when iOS may suspend the process within seconds. Items past the first 16 are only admitted by this wake chain, so a 200-song queue typically stalls after the first burst until the user opens the app. (Receipts are durable so no data is lost, it just does not progress.)
- Fix: (1) admit the whole queue to the session up front (iOS handles thousands of tasks; `httpMaximumConnectionsPerHost` already throttles), or at least a large burst (e.g. 100) independent of `applicationState`; (2) delay the handler: keep a counter of outstanding finalizations/refills in DownloadManager and call `AppDelegate.finishBackgroundEvents` when it reaches 0, wrapped in `UIApplication.beginBackgroundTask`.
- Confidence: medium (depends on the exact suspension timing; the ordering in the code is certain).

### [P2] Auto-download resurrects songs the user explicitly removed
- Where: Core/Downloads/AutoDownloader.swift:25-35 (`status(for:) == nil` means "download"), DownloadManager.swift:324-330 (`delete` / `deleteAll` clear the status), SongSwipeActions.swift:57-61, StorageView.swift:178.
- What happens: with "Download Favourite Songs" (or an auto-download playlist) on, the user swipes "Remove Download" on a favourite, or runs "Delete All Downloads". The row and status are gone, and the next time the favourites/playlist observation emits (any sync write to the tracked tables) the songs are queued and downloaded again. The file header comment promises "removing downloads is always the user's call".
- Fix: keep a persisted tombstone set (new table `downloadOptOut(songId)` or a column) filled by user-initiated `delete` of a song that is currently in an auto list; AutoDownloader skips tombstoned ids; clear the tombstone when the song leaves the list or the user taps Download on it. "Delete All Downloads" should either turn auto-download off (ask in the dialog) or tombstone everything.
- Confidence: high

### [P2] StorageView shows stale data after delete (album breakdown re-lists deleted albums, totals are frozen)
- Where: UI/Settings/StorageView.swift:177-187 (delete all), 261-288 (`deleteAlbums`), 36-37, 140-143; Core/Downloads/DownloadManager.swift:536-538, 736-757 (DB delete is queued on `persistenceTail`, asynchronous), Core/Downloads/StorageManager.swift:42-63.
- What happens: `downloads.deleteAll()` / `delete(songIds:)` update memory immediately but the GRDB delete runs later in a Task chained on `persistenceTail`. StorageView immediately calls `albumBreakdown()` (a DB read) and can read the rows before they are deleted, so "Downloads by Album" keeps the albums that were just swiped away (the row animates out, then comes back). The "Downloads" total is a snapshot taken in `StorageManager.refresh()` (`storageManager?.downloadBytes ?? downloads.completedBytes`: after the first `.task` it is frozen), so while the screen is open and downloads finish or are removed elsewhere, it does not move.
- Fix: make `DownloadManager.delete` return/await the DB commit (`func delete(...) async` that `await persistenceTail?.value`), or compute the breakdown from memory (`statuses` + `paths`) instead of the DB. Drop the snapshot: read `downloads.completedBytes/completedCount` directly (they are observable) and refresh the album list on `.onChange(of: downloads.completedCount)`.
- Confidence: high for the delete race (ordering is explicit in the code); medium for the visible flicker.

### [P2] Every progress tick re-renders every view that asks "is this song downloaded"
- Where: DownloadManager.swift:35 (single observable `statuses` dictionary), 560-572 (`progress()` writes `statuses[id]` up to 4 times/s per active task), 188 (`isDownloaded`), 37-43; readers: SongListView.swift:70,110-111, SongsView.swift:74, AlbumDetailView.swift:310-313 and 340-344, SongActionsMenu.swift:18-19, SearchView.swift:574, TransfersIndicator (pill reads `manager.statuses` on the root of all 8 tabs).
- What happens: Observation tracks the property, not the dictionary key. While a batch downloads, every write to `statuses` invalidates every visible row of every song list and the album/toolbar code, which also does O(n) `filter`s per body. With 6-16 concurrent tasks that is dozens of invalidations per second across the library UI; scrolling a long song list during a big download will drop frames, against the "no jank" rule in CLAUDE.md.
- Fix: split state from progress. Keep `statuses` (state changes only) and add a separate `@Observable TransferProgressStore` that holds `progress/bytes` per id, published at ~1 Hz and read only by the pill, sheet and the album ring. Better for rows: keep a `downloadedIds: Set<String>` property that is only mutated on completed/removed, and have `isDownloaded` read it. Cache `completedBytes/completedCount` as stored values updated on transitions.
- Confidence: high that the invalidation happens (Observation semantics); medium on measurable impact.

### [P2] Failures are invisible and not individually actionable
- Where: UI/Shell/TransfersIndicator.swift:39-65 (pill only exists while `summary` has queued/downloading items), 166-182 (failed/needsRetry/recoveryBlocked rows have no swipe actions, no per-row retry, no dismiss), DownloadManager.swift:593-598 (no toast/notification/badge on failure or on completion), 293-298 (`cancel` can already remove failed rows but the UI never calls it for them).
- What happens: when downloads fail or finish the pill disappears and nothing tells the user. The only way back to the sheet is Settings > Storage > "View Download Transfers". Failed rows (e.g. a song deleted on the server, HTTP 404) cannot be removed individually; they re-download on every launch (`retryFailed`) and stay in "Download Recovery" forever. There is no "Cancel All" and no pause.
- Fix: keep the pill visible while `failed > 0` with a red "3 downloads failed - Retry" state; add `.swipeActions` on issue rows (Retry, Remove), a "Cancel All" / "Pause All" toolbar menu, and a toast on completion of a user-initiated batch ("12 songs ready offline"). Notifications and Live Activity are specified at the end.
- Confidence: high

### [P2] Pre-migration (legacy) download files and other orphans can never be reclaimed
- Where: DownloadManager.swift:514-517, 522-526, 129-133, 142-151 (legacy rows become `needsRetry` but `remove` deletes a file only when `attempts[id] != nil` and `rel.contains(attempt)` and the path has the owner prefix), 412-416 (staged file not deleted when the row is already complete), no directory sweep anywhere (no `contentsOfDirectory` over `directory` except the receipt folder).
- What happens: for a legacy completed row (path without the owner/attempt scheme) "Save New Offline Copy" creates a second file and the old file stays; "Remove"/"Delete All" delete only the row (`legacyPaths` is used for the SQL only). Files whose DB row was deleted by the finalize-vs-delete race (move completes after `remove` removed the path), re-delivered staged files (line 414 branch) and files of old owners are never counted nor freed. StorageView totals ignore them, so the user sees a smaller "Downloads" size than the OS reports.
- Fix: a launch sweep (utility queue) in `configure`: list `directory`, delete everything not referenced by a DB row path or a live receipt (and everything in `.staging` older than the receipts), and in `remove` also delete the legacy `rel` file when `attempts[id] == nil`. Show "Other data" in StorageView if non-zero.
- Confidence: medium-high

### [P2] Interrupted-state edge: tasks of a song deleted before reattach finishes keep downloading and are never cancelled
- Where: DownloadManager.swift:518-520, 540-549 (cancel matches `cancelledEpochs[parsed.id] == parsed.epoch`; `attemptEpochs` is nil until `startQueued`/`reattachAndStart`), 442-463 (reattach ignores tasks it cannot map and never cancels them).
- What happens: right after launch (before `reattachAndStart` ran) the user deletes a queued item or "Delete All". `attemptEpochs[id]` is nil, so the surviving task from the previous launch is not cancelled; it finishes, writes a receipt that `finished()` ignores, and the staged file lingers until the next launch. The same orphan task exists for any task whose id has no live status.
- Fix: in `remove` match tasks by `attemptId` only (epoch is redundant, the attempt UUID is unique), and in `reattachAndStart` cancel every task of this owner that does not map to a live attempt.
- Confidence: medium (narrow window)

---

## P3

### [P3] Pill percentage is not batch progress and is not monotonic
- Where: UI/Shell/TransfersIndicator.swift:28-33, 89-94, 114.
- What happens: `fraction` averages only items with progress > 0 that are currently queued/downloading. Finished songs drop out and fresh ones join at 3 %, so a 40-song album shows 90 % then 12 % then 55 %. "Downloading 24 songs" counts remaining songs, not "14 of 40".
- Fix: track the batch (see design) and show (completed + sum(inflight fractions)) / total, monotonic, plus "14 of 40".
- Confidence: high

### [P3] Transcoded downloads have no determinate progress
- Where: DownloadManager.swift:570 (`expected > 0 ? ... : 0`), TransfersIndicator.swift:154-155, 241-243, 259-262.
- What happens: Navidrome's transcoded stream has no Content-Length (expected = -1), so progress stays 0 and the bar is indeterminate; the pill shows no percentage and "Verifying" detection (`progress == 1`) is never reached before the file ends.
- Fix: estimate expected bytes as `song.duration * bitRate * 125` capped at 0.99 until finished (song duration is in the mirror), or pass `estimateContentLength=true` if the server version supports it (verify behaviour with Navidrome before shipping since a wrong length can abort the transfer).
- Confidence: medium

### [P3] Album toolbar progress ring cancels the whole album with one tap, no confirmation
- Where: UI/Detail/AlbumDetailView.swift:340-359 (18 pt ring inside a plain Button calling `downloads.cancel(songIds:)`); also 329-338 "Remove Download" has no confirm.
- What happens: a tap target of about 18 pt that looks like a status indicator discards a long download; removing a fully downloaded album is also immediate and irreversible (Apple Music asks).
- Fix: make it a Menu ("Pause", "Cancel Download", progress shown) or a confirmationDialog; enlarge to 44 pt hit area (`.contentShape` + `.frame(minWidth:44,minHeight:44)`).
- Confidence: high

### [P3] Toasts overstate what was queued; YouTube songs are silently skipped
- Where: UI/DesignSystem/SongSelection.swift:129-130 (count of `picked` not of what was queued), UI/Library/DownloadMostPlayedButton.swift:30-33 (`pending` includes songs already queued/downloading/failed that `download` skips), SongSwipeActions.swift:66-67 and LibraryComponents.swift:142-143 (toast even when offline or when everything is already downloaded), DownloadManager.swift:224 (`where !song.isYouTube`).
- Fix: have `download(songs:)` return a `DownloadAdmission(queued:Int, skippedYouTube:Int, alreadyHave:Int)` and build the toast from it ("Downloading 12 songs", "3 YouTube songs need Add to Navidrome").
- Confidence: high

### [P3] Format picker has no effect at Original quality
- Where: DownloadManager.swift:231, 488-491, PlaybackSettingsView.swift:42-52.
- What happens: Quality = Original always uses `/download` (raw file); picking Format = MP3 is ignored without any hint, the user gets large FLAC files.
- Fix: disable the Format picker when Quality is Original, or footnote it ("Format applies when a quality limit is set").
- Confidence: high

### [P3] Same-owner `configure` re-run can duplicate pending entries; DB read failure leaves downloads dead silently
- Where: DownloadManager.swift:84-100 (the clear block runs only when the owner changes) with 134-140 (`pending.append` unconditionally), 107-112 (read failure returns with `ready = false`, no UI state).
- What happens: if configure is ever called again for the same owner without `deactivate` (ServiceWiring only does that when `lastConfiguredDatabaseId` changes, e.g. a re-opened DB for the same account), queued ids are appended twice and `startQueued` (no `active[id]` check) can create two tasks for one attempt. A DB read error leaves `ready == false` so downloads never start and nothing is shown.
- Fix: guard `pending.append` with `!pending.contains` and `active[id] == nil` in `startQueued`; on read failure set a visible `recoveryBlocked` summary.
- Confidence: low (needs a second configure for the same owner to confirm it can happen)

### [P3] Background-events handler can be lost if the delegate finishes before `handleEventsForBackgroundURLSession` runs
- Where: App/KnightMusicApp.swift:5-14, 39-51, DownloadSessionDelegate.swift:105-108.
- What happens: the session is created in `AppModel.init` (before the AppDelegate callback). If `urlSessionDidFinishEvents` runs first, `finishBackgroundEvents` finds no handler and returns; the handler stored afterwards is never invoked, which makes iOS think the app misused its background time and can throttle later relaunches. A second `handleEvents...` for the same identifier also overwrites (and leaks) an uncalled handler.
- Fix: keep `finishedBeforeHandler: Set<String>` under the lock; in `handleEvents...` call the handler immediately if the identifier is in it; call and replace any previous handler before storing a new one.
- Confidence: low-medium

### [P3] Main-thread file deletion
- Where: DownloadManager.swift:522-526 (synchronous `removeItem` per file inside `remove`, which `deleteAll()` calls for the whole library).
- What happens: "Delete All Downloads" on thousands of tracks blocks the main actor for seconds (the confirmation dialog stays frozen).
- Fix: collect URLs and delete in `Task.detached(priority: .utility)` after the state is cleared.
- Confidence: medium

### [P3] Pill and sheet ignore light appearance and Dynamic Type
- Where: UI/Shell/TransfersIndicator.swift:74 (`Color.white.opacity(0.18)` ring track is invisible on light glass), 86, 91, 227, 245 (fixed `.system(size:)` fonts, `lineLimit(1)` pill title truncates at large sizes, `.frame(maxWidth: 300)` caps it).
- Fix: use `Theme.label.opacity(0.18)` for the track, `.font(.footnote.weight(.semibold))`, and let the pill grow (`.frame(maxWidth: .infinity)` inside horizontal padding, `minimumScaleFactor`).
- Confidence: high

### [P3] Pill and sheet row ordering jumps
- Where: TransfersIndicator.swift:17-18 (sorted by state then song id string), 136-138.
- What happens: rows are ordered by random id, and move between the "downloading" and "queued" positions as states change, so the list re-shuffles during a batch.
- Fix: sort by `addedAt` (expose a queue sequence number from DownloadManager).
- Confidence: medium

### [P3] StorageView: no album navigation, no free-space readout, main-thread directory walk
- Where: StorageView.swift:109-132 (rows are not tappable), 207-235 (`calculateFolderSize` and `DataCache.totalSize` run synchronously on the main actor from `.task`, which is main-actor isolated), 32-67 (no device free space / "Other").
- Fix: run the sizing in `Task.detached`, add device free space (`volumeAvailableCapacityForImportantUsage`), make album rows `NavigationLink`s.
- Confidence: medium

---

## Missing / should exist

1. **Free-space preflight and a typed pause reason** (see P2 above): `DownloadState.paused(reason)` with reasons storageFull, waitingForWiFi, serverUnreachable, offlineMode, cellularBlocked. Today these are inferred in the view (`downloadDetail`) from app settings, which is wrong when tasks are already admitted.
2. **Per-batch model**: `DownloadBatch(id, title, songIds, startedAt)` created by `download(songs:title:)` ("Abbey Road", "Favourites", "Most Played"). Needed for accurate progress ("14 of 40"), notifications, the Live Activity, and a "Cancel batch" action. Persist `batchId` as a nullable column on `download` (new GRDB migration), so relaunch can rebuild it. (Cheaper alternative: batch = rows with `addedAt >= activity.startedAt`.)
3. **Cancel All / Pause All / Resume** in the Transfers sheet toolbar.
4. **Concurrency cap setting or sensible server protection**: 16 simultaneous transcodes can overload a small Navidrome host; at least cap transcoded tasks at 3-4 (`httpMaximumConnectionsPerHost = 4` on the session config).
5. **Undo for Remove Download of an album** (toast with Undo is not possible after files are deleted; use a confirmation instead).
6. **Free-space and "downloads by status" breakdown in StorageView** (downloaded, in progress, failed, other/orphans).
7. **Auto-download controls**: show what is auto-managed, and "Stop auto-downloading" after Delete All (see P2).

### Design: Download Live Activity (ActivityKit)

Goal: lock-screen banner and Dynamic Island with batch progress while a download batch runs, reusing the recognition activity pattern in KnightMusicWidgets/Shared/RecognitionActivityManager.swift and MusicRecognitionLiveActivity.swift (same Shared/ folder that compiles into the app and the widget extension; `NSSupportsLiveActivities` is already true in the app plist at project.yml:106 and in the widget extension at project.yml:174; `MusicRecognitionLiveActivity()` is registered in KnightMusicWidgetsBundle.swift, add `DownloadsLiveActivity()` next to it).

Constraints that shape it (free Apple ID, no push, no App Group):
- `Activity.request(..., pushType: nil)` works without entitlements and only from the foreground; the activity can be updated from the app process while it runs or is woken, never remotely. Background URLSession runs out of process; the app is only woken on task completion/session events (`sessionSendsLaunchEvents = true` is set, DownloadManager.swift:76). So the banner advances in steps (songs completed), and the byte-level fraction only moves while the app is foreground. Design the UI around the count ("14 of 40") with the bar as a bonus, and use `staleDate` (now + 5 min, refreshed on each update) so the view can show "Updates when Knight Music wakes" (`context.isStale`) instead of lying.
- No App Group, so the extension cannot read files from the app: do not copy the artwork-through-shared-container approach RecognitionActivityManager uses (it calls `containerURL(forSecurityApplicationGroupIdentifier:)`, which returns nil on a free-account sideload, so that artwork path likely never works either; low confidence, check on device). Use SF Symbols plus the brand red for v1. If artwork is wanted, embed one 48x48 JPEG (about 1.5 KB) in the immutable `Attributes` (the total payload limit is 4 KB).
- ActivityKit limit: 8 hours of life, plus up to 4 more on the lock screen after `end`.

Types (new file KnightMusicWidgets/Shared/DownloadActivityAttributes.swift):
```swift
public struct DownloadActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        public enum Phase: String, Codable, Hashable { case downloading, paused, verifying, completed, failed }
        public var phase: Phase
        public var completed: Int
        public var failed: Int
        public var total: Int
        public var fraction: Double          // bytes-weighted, monotonic, 0...1
        public var currentTitle: String?     // song in flight, truncated to 40 chars
        public var detail: String?           // "Waiting for Wi-Fi", "Storage full", "Server unreachable"
        public var updatedAt: Date
    }
    public var batchId: String
    public var title: String                 // "Abbey Road" / "Favourites" / "12 songs"
    public var startedAt: Date
}
```
Manager (new KnightMusic/Core/Downloads/DownloadActivityManager.swift, `@MainActor` singleton like RecognitionActivityManager, `activeActivity` computed the same way to survive relaunch):
- `begin(batch:)`: only if `UIApplication.shared.applicationState == .active`, `ActivityAuthorizationInfo().areActivitiesEnabled`, batch total >= 2 (or expected size > 50 MB) and a new setting "Download Live Activity" (Settings > Downloads, default on). If an activity exists, update it (extend `total`) instead of a second one. Auto-downloads that start in the background cannot start an activity (ActivityKit requirement), they get notifications only.
- `publish(snapshot)`: called from one funnel in DownloadManager, `publishTransferSummary()`, invoked at the end of every state mutation (finished, finalize success/failure, receiptWriteFailed, reconcile failure branch, remove, retry, pause reason change) and from `progress()` at most once per second and only when `fraction` moved >= 1 %. Wrap background-wake updates in `UIApplication.beginBackgroundTask`, and make the AppDelegate completion handler wait for them (see P2 on the handler).
- `finish(summary)` when no item is queued/downloading: update to `.completed` or `.failed` with `AlertConfiguration` (title "Downloads finished" / "3 downloads failed", body with reason) only if the app is not active, then `end(content, dismissalPolicy: .after(now + 5*60))` for completed and `.default` for failed (stays up to 4 h so Retry stays reachable). Do not also post the local notification below when the activity alert fired (avoid double buzz).
- On relaunch `Activity<DownloadActivityAttributes>.activities` is re-adopted; rebuild counts from DB rows with `addedAt >= startedAt` (or `batchId`) and update, or end it if nothing is pending (guards against zombie activities after a force-quit).

Widget UI (new KnightMusicWidgets/DownloadsLiveActivity.swift, same visual language as MusicRecognitionLiveActivity: black `activityBackgroundTint`, `brandRed`):
- Lock screen: leading `arrow.down.circle.fill` in brand red; title "Downloading Abbey Road"; subtitle "14 of 40 songs" (or `detail` when paused, red when failed); trailing percent; below a `ProgressView(value: fraction)` tinted red. States: paused (pause icon + reason), verifying (spinner "Verifying"), completed (green check "40 songs ready offline"), failed (yellow triangle "3 failed" with Retry).
- Dynamic Island: compact leading `arrow.down.circle.fill`; compact trailing a `Gauge(value: fraction)` with `.gaugeStyle(.accessoryCircularCapacity)` scaled to 22 pt (or text "14/40"); minimal: the same ring; expanded: leading icon, center title + "14 of 40", trailing percent, bottom linear progress plus two buttons.
- Buttons use App Intents so they run in the app process without opening the UI: `RetryFailedDownloadsIntent: LiveActivityIntent` (calls `AppModel.shared?.downloads.retryFailed()`) and `CancelDownloadBatchIntent` (destructive). Reuse the bridge pattern already used in Shared/QuickActionIntents.swift / PlaybackIntents.swift (`QuickActionIntentBridge.handle` set in KnightMusicApp.init). Tapping the body uses `.widgetURL` with a `knightmusic://transfers` route opening `TransfersSheet` (check how `deepLinkURL(songId:)` and AppActionRouter route today and add a `transfers` case; TransfersSheet needs to be presentable from the root rather than only from a tab's `transfersIndicator()`).

### Design: local notifications (UserNotifications, no push)

Nothing exists today for downloads: only DeviceAudioBroadcastButton.swift:24 requests `[.alert, .sound]` authorization (and a grep finds no `UNUserNotificationCenterDelegate` anywhere). Local notifications need no entitlement, so they work on a free Apple ID.

- Permission: request lazily on the first user-initiated batch of >= 3 songs, after a one-line in-app explanation (toast/sheet "Get notified when downloads finish"), options `[.alert, .sound, .badge]`. Store `notificationsAsked`. Respect denial (the sheet footer then says "Turn on notifications in Settings").
- Delegate: add `DownloadNotifications` (NSObject, `UNUserNotificationCenterDelegate`) installed in `AppDelegate.didFinishLaunching` (KnightMusicApp.swift:15-22, before `startIfNeeded` so background launches from an action work). `willPresent` returns `[]` when the app is active (the pill/toast already covers it) and `[.banner, .list]` otherwise.
- Categories, registered at launch: `downloads.failed` with actions "Retry" (`UNNotificationAction`, options `[]` so it runs in the background and calls `downloads.retryFailed()`; the AppModel must already be started by `startIfNeeded()`) and "View" (`.foreground`, opens the Transfers sheet); `downloads.done` with "Play" (`.foreground`, plays the batch via `downloadedSongs()`) ; `downloads.storage` with "Manage Storage" (`.foreground`, routes to Settings > Storage).
- Triggers (fired from the same `publishTransferSummary()` funnel, debounced 5 s so refill bursts do not produce multiple notices, identifier `downloads.batch.<batchId>` so a later one replaces an earlier one, `threadIdentifier = "downloads"`):
  1. Batch complete, only if the batch had >= 3 songs or took > 30 s, and the app is not active: title "Downloads finished", body "Abbey Road: 12 songs (480 MB) are ready offline", `interruptionLevel = .passive`, no sound.
  2. Batch finished with failures: title "3 of 40 downloads failed", body the dominant typed reason ("Not enough storage", "Server unreachable", "Format not playable"), `.active` level with the default sound, category `downloads.failed`; also `UNUserNotificationCenter.current().setBadgeCount(failedCount)` cleared when the sheet opens.
  3. Paused for storage: "Downloads paused: storage almost full" once per batch (category `downloads.storage`).
  4. Optional: "Waiting for Wi-Fi" after 15 min with no progress while cellular is blocked, to explain why nothing moved.
- Scheduling from a background wake: `UNNotificationRequest(identifier:content:trigger: nil)` (immediate) is allowed while the app is running in its wake window; wrap in `beginBackgroundTask` and add the request before calling the URLSession completion handler.
- Avoid double alerts: if a Live Activity is active, let its `AlertConfiguration` be the alert and skip notification 1/2 (still post 2 when the activity could not be requested or the user disabled Live Activities).
- Cleanup: remove delivered notifications for a batch when the user opens the sheet or when a retry starts (`removeDeliveredNotifications(withIdentifiers:)`).

Implementation order (smallest useful first): typed failures + paused reasons -> batch model + `publishTransferSummary()` funnel -> pill uses it (accurate "14 of 40", failure state) -> notifications -> Live Activity -> intent buttons.

---

## Checked and fine

- Background session setup: identifier, `sessionSendsLaunchEvents`, delegate attached at `init`, `session.allTasks` re-attach on launch (DownloadManager.swift:75-81, 442-470) is correct; tasks that finish before `configure` are recovered from the durable receipts.
- Receipts are written atomically on the delegate queue before the callback returns (DownloadSessionDelegate.swift:91-103, TransferReceipt.swift:45-58), and a `.staged` receipt is never overwritten by a later failure for the same attempt.
- Attempt-scoped immutable file paths plus epoch/owner/attempt guards make stale callbacks, delete-then-redownload of the same song, and account switches safe (`finished`, `progress`, `finalize` all re-check owner, epoch and attempt after every await).
- `finalize` verification (AVAudioFile length > 0, size > 0) runs on a detached utility task, the DB update is conditional on `attemptId` and throws when the row vanished, and the half-done case (audio saved, DB commit failed) is surfaced as `recoveryBlocked` and recovers via receipt on retry/next launch.
- HTTP status and Subsonic-error-as-200 (json/xml/text mime) detection before accepting a file (DownloadSessionDelegate.swift:45-52).
- Force-quit case: cancelled tasks deliver `NSURLErrorCancelled` at next launch, are recorded as failed and re-queued once by `retryFailed` (but see P1 about retry policy).
- Subsonic token auth in the URL does not expire (`t = md5(password+salt)`), so token expiry is not an issue; only the host baked into the URL is (P1 above).
- Duplicate-task prevention on `download(songs:)` (queued/downloading/completed are skipped; `awaitingAcceptance` blocks start until the DB row is saved; DB-write failure marks the item failed rather than leaving it queued).
- Persistence ordering through `persistenceTail` keeps writes serialized; `deleteRows` is conditional on attempt id (cannot delete a newer attempt's row).
- `downloadedSongs()` / `LibraryQueries.downloadedSongs` filter to the account-scoped GLOB path, so legacy files never appear as playable.
- Files and the staging folder are excluded from backup (`excludeFromBackup` on the Downloads directory); stored in Application Support so the OS does not purge them.
- Streamora / Duet: no native download or transfer code (VLC streaming only).
- DownloadMostPlayedButton: query is bounded (LIMIT 25, 7-day interval), YouTube songs are filtered, loading state disables the button, errors surface as a toast.
- StorageView confirmations exist for clear cache, clear artwork and delete all downloads; delete-all in SongListView also confirms.
- TransfersSheet resolves song metadata per account activation (guards against the account switching while the sheet is open) and handles empty state.
