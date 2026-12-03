# Audit A: Playback core (Duet / Knight Music)

Scope read: Core/Playback/** (PlayerEngine + all extensions, PlayQueueStore, NowPlayingCenter, RemoteCommands, Scrobbler, SleepTimer, StreamCache, AudioSessionController, Equalizer, PlaybackSupport, LongTrackPositions), Core/AutoMix/** (planner client, plan, TimeWarp, MixTap), App/PlaybackCommands.swift, Core/Artwork/NowPlayingAnimatedArtwork.swift, LockScreenClip.swift. Method: code reading only (no Mac, nothing run). Paths below are relative to `KnightMusic/`.

## Summary

The engine is carefully built (revision counters guard async work, `tracked`/`nextPrepared` ownership is consistent, media-services reset recovery exists, MixTap's real-time path is lock-free and allocation-free, queue persistence uses entry ids and a revision so a restored position can never attach to the wrong queue). No crash-class or data-corruption bug was found in the audio-thread code. The real problems are about **sticky failure state** (a transient network error permanently blacklists a queue entry), **lock-screen / server-sync state that goes stale**, and a few **data-loss-of-position** paths.

Counts: P0 0, P1 1, P2 6, P3 14.

## Findings

### [P1] A transient failure permanently blacklists a queue entry (`failedEntryIds` is never cleared by retry)
- Where: `Core/Playback/PlayerEngine+Playback.swift:108`, `:680`, `:716`; reset only in `play()`, `finishQueue()`, `resumeServerQueue` (`PlayerEngine+Persistence.swift:150`) and `resumeStashedLibraryQueue`.
- What happens: `finishFailedItem` does `failedEntryIds.insert(p.entry.id)` and `handleFailure` does the same for a failed `nextPrepared` of kind streaming (`:680`). `load()` then does `if failedEntryIds.contains(entry.id) { continue }` (`:108`) and `nextExplicitIndex` also skips it. Scenario: on a train, the next song's gapless item fails because of a 2 s dropout. Back online, the user taps that very song in the queue (or presses play on it after a failure stop): `load(index:)` silently skips it and plays the next song instead (or reports "Couldn't find a playable source" if it was the last). The same happens for a stream that failed while the server address was re-resolving. The flag lives until the queue is replaced, so it also survives the user going back online, restarting the song with Previous, etc.
- Fix: treat failures as time-boxed. Store `failedEntryIds: [UUID: Date]` and ignore entries older than ~60 s; additionally clear the entry (a) in `load(index:)` when called from an explicit user selection (tap in queue/list, `previous()`), (b) in `resume()`, (c) from `networkDidChange` when the status goes from offline to online. Keep the set for the "skip to the next playable song" auto-advance only.
- Confidence: high.

### [P2] Server "resume your queue" offer is wrong when the queue contains YouTube songs and can replace the local queue
- Where: `Core/Playback/PlayerEngine+Persistence.swift:116-118` and `:183-187`; filtering in `App/ServiceWiring.swift:19-20`.
- What happens: `let sameQueue = remoteQueue.songs.map(\.id) == serverQueueWindowIds()`. `serverQueueWindowIds()` returns every `song.id` in the window, including YouTube ids, while `SubsonicServerActions.savePlayQueue` filters those out before uploading (`let ids = songIds.filter { !$0.hasPrefix(Song.youTubePrefix) }`) and sends `current = nil` when the current song is YouTube. So for any mixed queue `sameQueue` is always false, `sameCurrent` is false when the current song is YouTube, and since the push lands more than 2 s after `localSavedAt`, `serverNewer` is true. On every cold launch (when not playing) the user is shown the "resume queue from server" toast for a queue that is the same minus the YouTube songs; accepting it `order = entries` replaces the local queue and silently drops all YouTube songs. Also the current index window is derived from the unfiltered list, so the 500-song window can differ from what the server holds.
- Fix: make `serverQueueWindowIds()` filter `Song.youTubePrefix` (same rule as the wiring, ideally one shared helper), and compare `sameCurrent` using `currentSong.flatMap { $0.isYouTube ? nil : $0.id }`. In `resumeServerQueue`, when the local queue has YouTube songs, merge instead of replace, or ask first.
- Confidence: high.

### [P2] `next()` fast path erases the saved resume position of long tracks
- Where: `Core/Playback/PlayerEngine.swift:413-420` and `Core/Playback/PlayerEngine+Playback.swift:181-183`.
- What happens: the fast path does `player.advanceToNextItem(); ... currentTime = 0; promoteNext()`. `promoteNext` reaches `publishCurrent`, which does `if let outgoing = currentSong, outgoing.id != song.id { longTrackPositions.record(outgoing, at: currentTime) }`. `currentTime` is already 0, so the position stored for a 15 minute+ track (podcast, DJ set, audiobook) is overwritten with 0. Skip a long track at minute 40 and later reopen it: it starts from the beginning instead of resuming. The slow path (`load`) does not zero first, so the behaviour depends on whether the successor was prepared.
- Fix: do not assign `currentTime = 0` before `promoteNext()`; set it after, or let `publishCurrent` set `currentTime = startAt` (it already does at `:188`). Alternatively record the outgoing position at the top of `next()`.
- Confidence: high.

### [P2] One permanently failing pending scrobble blocks the whole scrobble queue
- Where: `Core/Playback/Scrobbler.swift:67-73`.
- What happens: `flushPending` iterates rows in id order and on any error does `PlaybackLog.logger.error(...); return` without deleting or counting the row. If the row's song was removed from the server (or the server answers with a "data not found" error), every later flush retries the same row first and returns again, so no scrobble after it is ever sent, and the `pendingScrobble` table grows forever.
- Fix: distinguish transport errors (stop, retry later) from definitive server errors (SubsonicError with code 70 "not found", 40-50 auth excluded): delete the row on a definitive rejection; for everything else add an `attempts` column and drop rows after N (e.g. 5) failures or after 30 days. Continue to the next row instead of `return` for definitive errors.
- Confidence: medium (depends on how `SubsonicClient.scrobble` maps a not-found response; the control flow is certain).

### [P2] Lock screen / CarPlay "Next" stays stale after connectivity or settings changes
- Where: `Core/Playback/RemoteCommands.swift:99` (`c.nextTrackCommand.isEnabled = !live && engine.hasNext`); `refresh()` has no caller on network or settings change.
- What happens: `hasNext` depends on `isPlayable`, which depends on offline state and downloaded/cached status. Going offline mid-queue (or toggling offline mode, or a download finishing) changes `hasNext`, but `refresh()` is only called after queue/song/repeat/shuffle changes. The lock screen and CarPlay then show Next enabled when nothing can play (tap does nothing or skips into a failure chain), or disabled after coming back online until the next song change.
- Fix: call `remote?.refresh()` from `networkDidChange`, `servicesDidChange` and the settings observer in PlayerEngine, and from the DownloadManager "file became available" callback.
- Confidence: medium.

### [P2] New audio device connecting while interrupted forces playback and a wrong "playing" state
- Where: `Core/Playback/PlayerEngine+Playback.swift:494-503`; `isInterrupted` is written at `:468` and `:480` and never read.
- What happens: `audioSession.onNewDeviceAvailable` does `if self.userWantsPlaying, !self.isPlaying { self.player.play(); self.isPlaying = true; ... }`. During a phone call or Siri interruption `isPlaying` is false and `userWantsPlaying` is still true (that is the point of the flag), so plugging in headphones or connecting CarPlay mid-call calls `player.play()` inside the interruption: the UI and lock screen say "playing" while the session is not active (or music talks over the call). It also bypasses `audioSession.activate()` and `resumeAutoMixDecks()`, so with an AutoMix session paused the spare deck stays paused.
- Fix: guard with `!self.isInterrupted`, call `audioSession.activate()` then `if !resumeAutoMixDecks() { player.play() }` (the same sequence as `resume()`).
- Confidence: medium.

### [P2] Cold-launch Play button gives no feedback for up to 5 s
- Where: `Core/Playback/PlayerEngine.swift:367-389`.
- What happens: after launch with a restored non-local queue, tapping play while `isResolvingAddress` is true enters a Task that awaits `waitForAddressResolution(5.0)` before `player.play()`; `isPlaying` stays false and `nowPlaying` is not updated during the wait. The button looks dead, the user taps again (which toggles `userWantsPlaying` off in `togglePlayPause` if it reads `isPlaying`), and playback is cancelled by the guard at `:375`.
- Fix: set `isBuffering = true` (or a `isPreparing` flag) immediately and show the spinner state; make a second tap during the wait a no-op.
- Confidence: medium.

### [P3] `restoreSavedQueue` can leave the mini player empty when sources cannot be resolved at launch
- Where: `Core/Playback/PlayerEngine+Persistence.swift:101` and `PlayerEngine+Playback.swift:106-112`.
- What happens: `load(index:..., silent: true)` walks the sequence and `continue`s when `resolve(entry.song)` is nil (offline flag set, `services.urls` not yet wired). If none resolves, `tracked`/`currentSong` remain nil while `order` is non-empty and `currentIndex` set: queue exists but no current song, so the mini player is hidden and the saved position is lost on the next `saveQueueNow` (`currentSong == nil` means `longTrackPositions` and `currentIndex` are written but `entryID` of an unresolved entry is kept, OK, but the UI is empty).
- Fix: when restore fails to activate, still publish `currentSong` as a paused, unresolved placeholder (song metadata is in `order`), and re-run `load` from `servicesDidChange`.
- Confidence: low (needs the AppModel configure order to confirm that urls are set before `restoreSavedQueue`).

### [P3] AutoMix `handOff` overwrites a still-running `mixTail` without stopping it
- Where: `Core/AutoMix/../Playback/PlayerEngine+AutoMix.swift:500` (`mixTail = MixTail(player: outgoingPlayer, ...)`).
- What happens: if a second hand-off happens before `tickTail` retired the previous tail (very short songs, or skipping through a queue while a tail is fading), the previous tail's deck is replaced in `mixTail` without `stopOutgoing`. That deck stays as `spareDeck` "busy" and keeps playing audibly until it ends, or it is reused by `takeSpareDeck` while still playing.
- Fix: before assigning, `if let old = mixTail { stopOutgoing(old) }`.
- Confidence: medium.

### [P3] The "AutoMix pauses while playing to AirPlay" guard probably never triggers
- Where: `Core/Playback/PlayerEngine+AutoMix.swift:99` (`guard !player.isExternalPlaybackActive`).
- What happens: `AVPlayer.isExternalPlaybackActive` is a video-AirPlay flag; audio-only AirPlay output does not set it. Host-time scheduling across two decks is exactly what breaks on AirPlay (latency, buffered output), so mixes may be scheduled to HomePods and glitch.
- Fix: check `AVAudioSession.sharedInstance().currentRoute.outputs` for `.airPlay` (also `.bluetoothA2DP` if latency matters) in addition to the flag.
- Confidence: low.

### [P3] `schedule()` silently leaves the session in `.ready` when the outgoing item has no timebase
- Where: `PlayerEngine+AutoMix.swift:445-446` (`let timebase = session.outgoing.item.timebase else { return }`).
- What happens: the mix never starts and nothing logs; the song then ends and a non-gapless `load` happens (an audible gap in a feature promising seamless transitions).
- Fix: `cancelMix(reprepare: true)` with a log line instead of a bare return, so `nextPrepared` gapless prefetch is rebuilt.
- Confidence: low.

### [P3] Sleep timer "end of song" with Repeat One moves on to the next song (paused) instead of stopping on the repeated one
- Where: `PlayerEngine+Playback.swift:351-360`.
- What happens: `if endOfSongArmed { ...; userWantsPlaying = false; if let i = nextExplicitIndex() { load(index: i, autoplay: false) } ... }`. With repeat one the user expects the song to stay selected; the queue silently advances one entry while the timer ends the session.
- Fix: when `repeatMode == .one`, `load(index: currentIndex, autoplay: false)` (start at 0).
- Confidence: medium.

### [P3] StreamCache `run()` clears `active[songId]` after a cancel, which can remove a newer job
- Where: `Core/Playback/StreamCache.swift:278-283`.
- What happens: the cleanup after the `do/catch` is unconditional. If a job is cancelled (`retainOnly`, queue change) and a new job for the same song is registered before the cancelled one unwinds, the old job wipes `active[songId]`, `fractions` and `urgentIds` of the new one; the pump may then start a duplicate download of the same file (two writers to the same temp name) and progress/urgency is lost.
- Fix: store a token with each job and only clear when `active[job.songId]?.token == job.token`.
- Confidence: low.

### [P3] Now Playing info always reports `DefaultPlaybackRate` 1.0
- Where: `Core/Playback/NowPlayingCenter.swift:45`.
- What happens: with `playbackSpeed` = 1.25 the lock screen scrubber extrapolates at the actual rate from `PlaybackRate`, but the default rate tells the system the "normal" rate, which Control Center/CarPlay use when resuming from pause for the elapsed-time animation, so the scrubber drifts after pause/resume at non-1x speeds.
- Fix: set `MPNowPlayingInfoPropertyDefaultPlaybackRate` to `Double(settings.playbackSpeed)` and refresh on speed change.
- Confidence: low.

### [P3] Seek-hold on the lock screen issues zero-tolerance seeks every 350 ms and never reaches "end"
- Where: `Core/Playback/RemoteCommands.swift:77-84` (`engine.seek(to: newTime)` every `.milliseconds(350)`, `maxTime = duration - 1`).
- What happens: +/-10 s per 350 ms is about 28x speed, each a precise seek (decode from keyframe on VBR MP3/FLAC streams causes stutter and, on streams, lots of range requests). Holding fast-forward stops at `duration - 1` and never advances to the next song, and the handler returns `.success` even when nothing happened (disabled/empty queue).
- Fix: use a smaller per-tick delta scaled to the song (e.g. 5 % of duration per tick), `toleranceBefore/After` loose while holding and a precise seek on `endSeeking`; return `.noActionableNowPlayingItem` when `currentSong == nil`.
- Confidence: medium.

### [P3] `.oldDeviceUnavailable` pauses without checking what the previous route was
- Where: `Core/Playback/AudioSessionController.swift:65-66` (`case .oldDeviceUnavailable: onRouteLost?()`) and `PlayerEngine+Playback.swift:490-493` (`self?.pause()`).
- What happens: the standard rule is to pause only when the previous route's output was headphones (wired/Bluetooth/AirPlay). Any "old device unavailable" (for example a CarPlay or HDMI/USB-dongle output switching between non-headphone ports) pauses playback.
- Fix: read `AVAudioSessionRouteChangePreviousRouteKey` and pause only if one of its outputs was `.headphones`, `.bluetoothA2DP`, `.bluetoothLE`, `.bluetoothHFP`, `.airPlay` or `.carAudio`.
- Confidence: low.

### [P3] Station refill task clears the property after being cancelled
- Where: `Core/Playback/PlayerEngine+Station.swift:33-39` (`self.stationRefillTask = nil` runs before the `isCancelled` check).
- What happens: `endStation()` cancels and nils the task, a new station starts and creates a new refill task, then the old (cancelled) task finishes awaiting `stationSongs` and sets `stationRefillTask = nil`, so `refillStationIfNeeded` can start a second refill in parallel and `enqueue` duplicates picks.
- Fix: check `guard !Task.isCancelled` before touching the property, or compare identity (`if self.stationRefillTask === me`).
- Confidence: low.

### [P3] Removing or reshuffling during an AutoMix blend cuts the blend abruptly
- Where: `Core/Playback/PlayerEngine+Queue.swift` (`remove`, `setShuffle` -> `queueMutated` -> `prepareNext` -> `cancelMix`), `PlayerEngine+AutoMix.swift:564-591`.
- What happens: any queue mutation while the session is `.mixing` cancels it: the incoming deck is dropped mid-fade and the outgoing song jumps back to full volume or ends. The user hears a lurch for something unrelated to the playing songs (for example removing a song far down the queue).
- Fix: in `queueMutated`, only cancel when the removed/moved entry is the mix's incoming entry (`session.incoming.entry.id`); otherwise keep the session and just re-run `prepareNext` after `settleAutoMix`.
- Confidence: medium.

### [P3] Saved queue keeps stale Song metadata (starred/rating) because the signature only hashes ids
- Where: `PlayerEngine+Persistence.swift:16-33` and `:47`.
- What happens: `SavedQueue` stores full `Song` values, but `QueueSignature` hashes only entry ids, so starring/rating a song changes `order` without changing the signature and the snapshot on disk is not rewritten. After relaunch the heart state shown for queued songs is the old one until a sync overwrites it.
- Fix: add `starred != nil` and `userRating` to the hasher, or rewrite the queue in `appDidEnterBackground` unconditionally.
- Confidence: low (the library mirror may overwrite these fields at launch).

### [P3] Lock-screen crop export has no in-flight de-duplication or cancellation
- Where: `Core/Artwork/LockScreenClip.swift:11-12` and `:43-50`.
- What happens: two concurrent callers for the same `cropURL` (song change twice in quick succession, tall and square slots) each start an `AVAssetExportSession` of the full clip, both finishing with `removeItem(at: cropURL)` then `moveItem`. The second one can delete a crop the first one just placed (and the system already references). Export is not cancelled when the song changes.
- Fix: keep a `[URL: Task<URL?, Never>]` of in-flight crops in an actor and await the existing task; cancel the export (`export.cancelExport()`) via `withTaskCancellationHandler`.
- Confidence: low.

### [P3] Background task in `appDidEnterBackground` can be ended twice
- Where: `PlayerEngine+Persistence.swift:206-212`.
- What happens: the expiration handler calls `endBackgroundTask(background)` and the Task later calls it again with the same identifier (iOS logs a warning, and if the task ran past expiry the push is not cancelled). Not harmful, but the push is never cancelled on expiry.
- Fix: set `background = .invalid` after ending in a small helper and cancel the push Task in the expiration handler.
- Confidence: medium.

## Missing / should exist
- No `changePlaybackRateCommand` (lock-screen speed picker even though `playbackSpeed` exists), no `ratingCommand`/`dislikeCommand`, no `bookmarkCommand`.
- No user-facing "Retry" for a song that failed to play, and no toast/notice when auto-advance silently skips a failed or unresolvable song (the only signal is `report(...)` for the failing one).
- No explicit offline/"waiting for network" state when the network drops mid-song (the item simply stalls; `isBuffering` is the only cue). Suggest `playerNotice = "Waiting for connection"` and an automatic retry of the current item once `networkDidChange` reports online.
- No interruption-ended UI cue when playback does not auto-resume after a call (the user has to discover it is paused).
- No persisted-state migration test/guard for `PlayQueue.json` decode failures: a decode error only logs and silently drops the queue (`PlayQueueStore.read`); keep the corrupt file as `.bad` for diagnostics.

## Checked and fine
- `advanceAfterEnd` being reachable twice (`didPlayToEnd` plus the `currentItem == nil` KVO) is benign: `currentItemChanged` re-reads live state and the `tracked != nil` guard dedupes.
- `timeControlChanged` derives `isPlaying/isBuffering` from live player state, so a stale KVO callback cannot leave the UI wrong.
- YouTube ids never reach `scrobble`, `setStarred` or `savePlayQueue` (all filtered in `App/ServiceWiring.swift`); YouTube songs cannot poison the scrobble queue.
- `QueueSignature` uses `Hasher` only in-process (never persisted), so per-launch hash seeding is not a bug.
- `recoverFromMediaServicesReset` recreates both decks, observers and reloads the current item at the current time.
- Task + `[weak self]` usage in the engine, StreamCache, Scrobbler and SleepTimer shows no retain cycles.
- Handoff retry after LAN/Tailscale switch is limited to 2 per 60 s; `consecutiveFailures` stops the failure cascade at `min(order.count, 5)`.
- `restoreSavedQueue` matches position by entry id + queue revision, handles duplicate songs and legacy index-only snapshots.
- StreamCache's NSLock usage is deadlock-free (no callbacks while locked); LRU eviction and `retainOnly` are consistent with the GRDB table.
- `saveQueueNow(synchronous: true)` on background is the right call; JSON writes are atomic.
- Scrobble thresholds (50 % or 4 minutes, 30 s minimum) follow Last.fm rules; now-playing and submission are separate.
- `currentTime` assignments are guarded against NaN/negative (`timeTick` `t.isFinite, t >= 0`), so `Int(currentTime * 1000)` in `pushServerQueue` cannot trap.
- MixTap: real-time path uses a try-lock snapshot (`withLockIfAvailable`), no allocation in `process`, filters have state reset when (re)entered, gain is ramped per 64-frame block (no zipper noise), clientInfo retain/release is balanced on both the success and create-failure paths, unsupported formats pass audio through untouched.
- AutoMixClient: network-first fetch with 6 s timeout and stored-plan fallback, plans expire after 7 days, only final plans persisted, `isMix` validates rate bounds (0.8 to 1.25) and curve consistency; TimeWarp bakes tempo in an `AVComposition` correctly.
- NowPlayingAnimatedArtwork: artwork id carries file signature so a re-encoded clip never reuses a cached (possibly failed) id; preview is rendered up front.
- PlaybackCommands (hardware keyboard): space/arrow shortcuts are disabled when there is no current song and act on the shared engine; no actor issues.
