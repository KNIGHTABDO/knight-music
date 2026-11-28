import AVFoundation
import Foundation
import MediaPlayer
import UIKit

// Loading items, gapless preparation, player observation and failure handling.
extension PlayerEngine {
    // MARK: Source resolution

    func currentQuality() -> StreamQuality {
        let s = settings
        let rate = services.network == .cellular ? s.cellularMaxBitRate : s.wifiMaxBitRate
        return rate > 0 ? StreamQuality(maxBitRate: rate, format: s.transcodeFormat ?? "mp3") : .original
    }

    func cacheExtension(for song: Song, quality: StreamQuality) -> String {
        if song.isYouTube { return "m4a" }
        if quality.maxBitRate != nil { return quality.format ?? "mp3" }
        return song.suffix ?? "mp3"
    }

    /// Side-effect free availability check (no cache LRU touch).
    func isPlayable(_ song: Song) -> Bool {
        if downloads?.localFileURL(for: song.id) != nil { return true }
        if streamCache.contains(song.id) { return true }
        if song.isYouTube { return !services.isInternetOffline }
        return !services.isOffline && services.urls != nil
    }

    func streamURL(for song: Song, quality: StreamQuality) -> URL? {
        if let videoId = song.youTubeVideoId { return YouTubeResourceLoader.url(videoId: videoId) }
        return services.urls?.streamURL(songId: song.id, maxBitRate: quality.maxBitRate,
                                 format: quality.format ?? (quality.maxBitRate == nil ? "raw" : nil),
                                 timeOffset: nil)
    }

    func resolve(_ song: Song) -> ResolvedSource? {
        if let url = downloads?.localFileURL(for: song.id) {
            let bytes = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.intValue
            return ResolvedSource(url: url, kind: .downloaded, quality: nil,
                                  description: AudioDescription.make(kind: .downloaded, song: song, quality: nil,
                                                                     fileExtension: url.pathExtension, fileBytes: bytes))
        }
        if let url = streamCache.cachedFileURL(for: song.id) {
            let q = streamCache.quality(for: song.id)
            return ResolvedSource(url: url, kind: .cached, quality: q,
                                  description: AudioDescription.make(kind: .cached, song: song, quality: q))
        }
        if song.isYouTube {
            guard !services.isInternetOffline else { return nil }
            guard let url = streamURL(for: song, quality: .original) else { return nil }
            return ResolvedSource(url: url, kind: .streaming, quality: .original,
                                  description: AudioDescription.make(kind: .streaming, song: song, quality: nil))
        }
        guard !services.isOffline else { return nil }
        let q = currentQuality()
        guard let url = streamURL(for: song, quality: q) else { return nil }
        return ResolvedSource(url: url, kind: .streaming, quality: q,
                              description: AudioDescription.make(kind: .streaming, song: song, quality: q))
    }

    func recoverySource(for song: Song, fallback: Bool) -> ResolvedSource? {
        guard var resolved = resolve(song) else { return nil }
        guard fallback, resolved.kind == .streaming else { return resolved }
        if let videoID = song.youTubeVideoId {
            guard let url = YouTubeResourceLoader.url(videoId: videoID, serverOnly: true) else { return nil }
            resolved.url = url
        } else {
            let targetRate = resolved.quality?.format == "mp3" ? 128 : 192
            let quality = StreamQuality(maxBitRate: min(resolved.quality?.maxBitRate ?? targetRate, targetRate),
                                        format: "mp3")
            guard let url = streamURL(for: song, quality: quality) else { return nil }
            resolved = ResolvedSource(url: url, kind: .streaming, quality: quality,
                                      description: AudioDescription.make(kind: .streaming, song: song, quality: quality))
        }
        return resolved
    }

    // MARK: Order navigation

    func nextExplicitIndex() -> Int? {
        guard !order.isEmpty else { return nil }
        func usable(_ i: Int) -> Bool {
            !failedEntryIds.contains(order[i].id) && isPlayable(order[i].song)
        }
        let cur = min(max(currentIndex, 0), order.count - 1)
        if cur + 1 < order.count {
            for i in (cur + 1)..<order.count where usable(i) { return i }
        }
        if repeatMode == .all {
            for i in 0...cur where usable(i) { return i }
        }
        return nil
    }

    func naturalNextIndex() -> Int? {
        if repeatMode == .one, let entry = currentEntry, !failedEntryIds.contains(entry.id) {
            return currentIndex
        }
        return nextExplicitIndex()
    }

    // MARK: Loading

    /// Make `index` (or the nearest playable entry) current. Returns false if nothing was playable.
    @discardableResult
    func load(index: Int, autoplay: Bool, startAt: TimeInterval = 0,
              scanBackward: Bool = false, silent: Bool = false) -> Bool {
        playbackLoadRevision += 1
        watchdog.itemChanged()
        isAwaitingAddress = false
        guard !order.isEmpty else {
            clearPlayback()
            return false
        }
        let start = min(max(index, 0), order.count - 1)
        var sequence: [Int]
        if scanBackward {
            sequence = Array((0...start).reversed())
            if repeatMode == .all, start + 1 < order.count { sequence += Array(((start + 1)..<order.count).reversed()) }
        } else {
            sequence = Array(start..<order.count)
            if repeatMode == .all, start > 0 { sequence += Array(0..<start) }
        }
        for i in sequence {
            let entry = order[i]
            // An explicit request for this very entry is a retry: an earlier (possibly transient) failure must not veto it.
            if i == index { failedEntryIds.remove(entry.id) }
            if failedEntryIds.contains(entry.id) { continue }
            guard let resolved = resolve(entry.song) else { continue }
            currentIndex = i
            activate(entry: entry, resolved: resolved, autoplay: autoplay, startAt: i == index ? startAt : 0)
            return true
        }
        stopPlayer()
        scrobbler.end()
        currentIndex = start
        currentTime = startAt
        let song = order[start].song
        currentSong = song
        source = .streaming
        formatDescription = ""
        duration = song.durationSeconds
        bufferedFraction = 0
        nowPlaying.setSong(song, isLive: false, duration: duration, elapsed: startAt, rate: 0,
                           queueIndex: start, queueCount: order.count)
        remote?.refresh()
        if autoplay { waitForPlayableSource(immediate: !silent) }
        if !silent {
            if autoplay {
                report(services.isOffline ? "Waiting for a connection to play this queue."
                                          : "Couldn’t find a playable source. Will try again.")
            } else {
                report("Couldn’t find a playable source for this queue.")
            }
        }
        return false
    }

    func activate(entry: QueueEntry, resolved: ResolvedSource, autoplay: Bool, startAt: TimeInterval) {
        settleRetempo()
        settleAutoMix(keepIncoming: false)
        scrobbler.end()
        seekGeneration += 1
        seekTarget = nil
        remote?.cancelSeeking()
        tracked?.observations.removeAll()
        nextPrepared?.observations.removeAll()
        nextPrepared = nil
        let prepared = makePrepared(entry: entry, resolved: resolved)
        tracked = prepared
        var startAt = startAt
        if startAt == 0, entry.song.id != currentSong?.id,
           let resume = longTrackPositions.resumePosition(for: entry.song) {
            startAt = resume
            playerNotice = "Resumed at \(KMFormat.duration(resume))"
        }
        player.pause()
        player.removeAllItems()
        player.insert(prepared.item, after: nil)
        let shouldPlay = autoplay && playbackAllowed
        publishCurrent(prepared, startAt: startAt, playing: shouldPlay)
        if startAt > 0 { seek(to: startAt) }
        applyVolume()
        if shouldPlay {
            prepared.startRequestedAt = ProcessInfo.processInfo.systemUptime
            holdBackgroundCaching(for: prepared)
            player.play()
            isPlaying = true
        } else {
            isPlaying = false
            isBuffering = false
        }
        prepareNext()
        syncCache()
        saveQueueSoon()
    }

    func publishCurrent(_ p: PreparedItem, startAt: TimeInterval, playing: Bool) {
        playbackLoadRevision += 1
        watchdog.itemChanged()
        if playing { lastPlaybackStartedAt = ProcessInfo.processInfo.systemUptime }
        watchdog.didActivate(p.entry.id)
        let song = p.entry.song
        if let outgoing = currentSong, outgoing.id != song.id {
            longTrackPositions.record(outgoing, at: currentTime)
        }
        currentSong = song
        source = p.resolved.kind
        formatDescription = p.resolved.description
        duration = p.isRadio ? 0 : song.durationSeconds
        currentTime = startAt
        bufferedFraction = (p.resolved.kind == .streaming || p.resolved.kind == .radio) ? 0 : 1
        scrobbleBegun = false
        remote?.cancelSeeking()
        if let i = order.firstIndex(where: { $0.id == p.entry.id }) { currentIndex = i }
        let rate = playing ? Double(player.rate > 0 ? player.rate : 1.0) : 0.0
        nowPlaying.setSong(song, isLive: p.isRadio, duration: duration, elapsed: startAt, rate: rate,
                           queueIndex: currentIndex, queueCount: order.count)
        remote?.refresh()
        refillStationIfNeeded()
    }

    func stopPlayer() {
        playbackLoadRevision += 1
        watchdog.itemChanged()
        seekGeneration += 1
        seekTarget = nil
        settleRetempo()
        settleAutoMix(keepIncoming: false)
        tracked?.observations.removeAll()
        nextPrepared?.observations.removeAll()
        tracked = nil
        nextPrepared = nil
        player.pause()
        player.removeAllItems()
        isPlaying = false
        isBuffering = false
    }

    func clearPlayback() {
        stopPlayer()
        scrobbler.end()
        remote?.cancelSeeking()
        order = []
        originalOrder = []
        currentIndex = 0
        currentSong = nil
        currentRadio = nil
        duration = 0
        currentTime = 0
        bufferedFraction = 0
        formatDescription = ""
        nowPlaying.clear()
        remote?.refresh()
        streamCache.retainOnly([])
        saveQueueNow()
    }

    /// Reached the end of the queue (repeat off): park on the first playable song, paused.
    func finishQueue() {
        scrobbler.end()
        userWantsPlaying = false
        audioSession.cancelActivation()
        failedEntryIds = []
        remote?.cancelSeeking()
        load(index: 0, autoplay: false, silent: true)
        nowPlaying.updatePlayback(elapsed: 0, rate: 0, state: .stopped)
    }

    // MARK: Gapless preparation

    func makeAsset(for resolved: ResolvedSource) -> AVURLAsset {
        if YouTubeResourceLoader.videoId(in: resolved.url) != nil {
            let asset = AVURLAsset(url: resolved.url)
            asset.resourceLoader.setDelegate(YouTubeResourceLoader.shared, queue: YouTubeResourceLoader.shared.queue)
            return asset
        }
        guard let headers = resolved.headers, !headers.isEmpty else { return AVURLAsset(url: resolved.url) }
        return AVURLAsset(url: resolved.url, options: ["AVURLAssetHTTPHeaderFieldsKey": headers])
    }

    /// `asset` reuses an already loaded asset (a retempo twin); `tap: false` leaves the tap to the caller.
    func makePrepared(entry: QueueEntry, resolved: ResolvedSource, asset: AVAsset? = nil, tap: Bool = true) -> PreparedItem {
        let item = AVPlayerItem(asset: asset ?? makeAsset(for: resolved))
        let prepared = PreparedItem(item: item, entry: entry, resolved: resolved)
        prepared.networkChangeCount = services.networkChangeCount?()
        if settings.speedChanged { item.audioTimePitchAlgorithm = .spectral }
        if tap, settings.mixesTransitions || settings.eqEnabled || settings.metersLevel { attachTap(prepared) }
        prepared.observations = [
            item.observe(\.status, options: [.new]) { [weak self, weak prepared] _, _ in
                Task { @MainActor in
                    guard let self, let prepared else { return }
                    self.itemStatusChanged(prepared)
                }
            },
            item.observe(\.duration, options: [.new]) { [weak self, weak prepared] _, _ in
                Task { @MainActor in
                    guard let self, let prepared else { return }
                    self.itemMetricsChanged(prepared)
                }
            },
            item.observe(\.loadedTimeRanges, options: [.new]) { [weak self, weak prepared] _, _ in
                Task { @MainActor in
                    guard let self, let prepared else { return }
                    self.itemMetricsChanged(prepared)
                }
            },
        ]
        return prepared
    }

    /// Ensure the player holds exactly [current, next-to-play], and plan an AutoMix transition into it.
    func prepareNext() {
        guard tracked != nil else { return }
        if let session = mixSession, session.phase != .planned {
            // A transition already under way keeps going as long as its song is still the one up next.
            if settings.mixesTransitions, repeatMode != .one, !endOfSongArmed, let index = naturalNextIndex(),
               order.indices.contains(index), order[index].id == session.target.id { return }
            cancelMix(reprepare: false)
        }
        prepareGaplessNext()
        planAutoMix()
    }

    /// The gapless successor only (used when a planned transition is abandoned for this song).
    func prepareNextWithoutAutoMix() {
        autoMixPlanTask?.cancel()
        prepareGaplessNext()
    }

    func prepareGaplessNext() {
        guard let tracked else { return }
        // The player may already have moved on to the queued item before its KVO change was delivered:
        // replacing it now would leave the new song playing while the old one stays "current".
        if let next = nextPrepared, player.currentItem === next.item {
            promoteNext()
            return
        }
        for item in player.items() where item !== tracked.item { player.remove(item) }
        nextPrepared?.observations.removeAll()
        nextPrepared = nil
        guard settings.gapless, !endOfSongArmed, !tracked.isRadio,
              let index = naturalNextIndex(), watchdog.canPrepare(order[index].id),
              let resolved = resolve(order[index].song) else { return }
        let prepared = makePrepared(entry: order[index], resolved: resolved)
        player.insert(prepared.item, after: tracked.item)
        nextPrepared = prepared
    }

    /// A song saved ahead finished after its successor item was already queued as a stream: swap in the local file.
    func refreshGaplessNextIfCached() {
        guard !settings.mixesTransitions, let next = nextPrepared, next.resolved.kind == .streaming,
              streamCache.contains(next.entry.song.id) else { return }
        prepareGaplessNext()
    }

    func promoteNext() {
        guard let next = nextPrepared else { return }
        scrobbler.end()
        tracked?.observations.removeAll()
        tracked = next
        nextPrepared = nil
        seekGeneration += 1
        seekTarget = nil
        publishCurrent(next, startAt: 0, playing: playbackAllowed)
        applyVolume()
        if player.currentItem === next.item, next.item.status == .readyToPlay, player.timeControlStatus == .playing {
            startupFinished(next)               // gapless handoff: already audible
        } else {
            next.startRequestedAt = ProcessInfo.processInfo.systemUptime
            holdBackgroundCaching(for: next)
        }
        prepareNext()
        syncCache()
        saveQueueSoon()
    }

    func advanceAfterEnd() {
        guard let tracked, !watchdog.hasFailure, tracked.item.status != .failed else { return }
        if tracked.isRadio {
            handleFailure(tracked)
            return
        }
        // The outgoing song ended before its planned handoff: the incoming deck is already playing, keep it.
        if let session = mixSession, session.phase == .scheduled || session.phase == .mixing, session.incoming != nil {
            settleAutoMix(keepIncoming: true)
            return
        }
        cancelMix(reprepare: false)
        if endOfSongArmed {
            endOfSongArmed = false
            sleepTimer.endOfSongReached()
            userWantsPlaying = false
            audioSession.cancelActivation()
            // Repeat One keeps the repeated song selected instead of silently moving on.
            if let i = repeatMode == .one ? currentIndex : nextExplicitIndex() {
                load(index: i, autoplay: false)
            } else {
                finishQueue()
            }
            return
        }
        if let i = naturalNextIndex() {
            load(index: i, autoplay: userWantsPlaying)
        } else if userWantsPlaying, currentIndex + 1 < order.count || repeatMode != .off {
            let next = currentIndex + 1 < order.count ? currentIndex + 1 : 0
            load(index: next, autoplay: true)
        } else {
            finishQueue()
        }
    }

    // MARK: Cache feeding

    func syncCache() {
        if settings.savesUpcomingLocally {
            guard settings.streamCacheEnabled, !services.isOffline, currentRadio == nil,
                  services.urls != nil, currentIndex < order.count else {
                // AutoMix still needs its incoming song as a local file when the stream cache is off.
                // With AutoMix off nothing is saved ahead: pending background downloads are cancelled.
                let keep = plannedMix.map { Set([$0.to.id]) } ?? []
                if !settings.savesUpcomingLocally || !settings.streamCacheEnabled || currentRadio != nil { streamCache.retainOnly(keep) }
                return
            }
            let depth = services.network == .cellular ? 2 : 3
            let upper = min(order.count, currentIndex + depth)
            // YouTube songs stream on demand; saving them ahead is what "Add to Navidrome" is for.
            // The current song is already streaming: its local copy is queued after the upcoming ones.
            let window = order[currentIndex..<upper].map(\.song).filter { !$0.isYouTube }
            let currentId = order[currentIndex].song.id
            let songs = window.filter { $0.id != currentId } + window.filter { $0.id == currentId }
            streamCache.retainOnly(Set(songs.map(\.id) + (plannedMix.map { [$0.to.id] } ?? [])))
            let quality = currentQuality()
            for song in songs where downloads?.localFileURL(for: song.id) == nil && !streamCache.contains(song.id) {
                guard let url = streamURL(for: song, quality: quality) else { continue }
                streamCache.cache(songId: song.id, url: url, quality: quality,
                                  fileExtension: cacheExtension(for: song, quality: quality),
                                  limitMB: settings.streamCacheLimitMB)
            }
            return
        }

        let networkAllowed: Bool
        switch settings.saveAheadMode {
        case .off:
            networkAllowed = false
        case .wifiOnly:
            networkAllowed = (services.network == .wifi)
        case .always:
            networkAllowed = (services.network == .wifi || services.network == .cellular)
        }

        guard networkAllowed, settings.streamCacheEnabled, !services.isOffline, currentRadio == nil,
              services.urls != nil else {
            let keep = plannedMix.map { Set([$0.to.id]) } ?? []
            streamCache.retainOnly(keep)
            return
        }

        let start = currentIndex + 1
        let upper = min(order.count, start + 2)
        let songs = start < upper ? Array(order[start..<upper].map(\.song)).filter { !$0.isYouTube } : []
        let keep = Set(songs.map(\.id) + (plannedMix.map { [$0.to.id] } ?? []))
        streamCache.retainOnly(keep)
        let quality = currentQuality()
        for song in songs where downloads?.localFileURL(for: song.id) == nil && !streamCache.contains(song.id) {
            guard let url = streamURL(for: song, quality: quality) else { continue }
            streamCache.cache(songId: song.id, url: url, quality: quality,
                              fileExtension: cacheExtension(for: song, quality: quality),
                              limitMB: settings.streamCacheLimitMB)
        }
    }

    // MARK: Observation

    func installPlayerObservers() {
        player.actionAtItemEnd = .advance
        player.automaticallyWaitsToMinimizeStalling = true
        timeObserver = player.addPeriodicTimeObserver(
            forInterval: CMTime(seconds: 0.25, preferredTimescale: 600), queue: .main) { [weak self] time in
            MainActor.assumeIsolated { self?.timeTick(time) }
        }
        playerObservations = [
            player.observe(\.timeControlStatus, options: [.new]) { [weak self] _, _ in
                Task { @MainActor in self?.timeControlChanged() }
            },
            player.observe(\.currentItem, options: [.new]) { [weak self] _, _ in
                Task { @MainActor in self?.currentItemChanged() }
            },
        ]
    }

    func installItemNotifications() {
        let nc = NotificationCenter.default
        notificationTokens.append(nc.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: nil, queue: .main) { [weak self] note in
            let item = note.object as? AVPlayerItem
            MainActor.assumeIsolated {
                guard let self, let item, self.tracked?.item === item else { return }
                if let next = self.nextPrepared, next.item.status != .failed,
                   self.player.items().contains(where: { $0 === next.item }) { return }
                self.advanceAfterEnd()
            }
        })
        notificationTokens.append(nc.addObserver(forName: AVPlayerItem.failedToPlayToEndTimeNotification, object: nil, queue: .main) { [weak self] note in
            let item = note.object as? AVPlayerItem
            let error = note.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error
            MainActor.assumeIsolated {
                guard let self, let item,
                      let prepared = [self.tracked, self.nextPrepared].compactMap({ $0 }).first(where: { $0.item === item }) else { return }
                self.handleFailure(prepared, error: error)
            }
        })
        notificationTokens.append(nc.addObserver(forName: AVPlayerItem.playbackStalledNotification, object: nil, queue: .main) { [weak self] note in
            let item = note.object as? AVPlayerItem
            MainActor.assumeIsolated {
                guard let self, let item, self.tracked?.item === item else { return }
                self.watchdog.noteStall()
            }
        })
    }

    func wireAudioSession() {
        audioSession.keepsPlayingOnRouteDisconnect = { [weak self] in
            self?.settings.keepPlayingOnHeadphoneDisconnect ?? false
        }
        audioSession.onActivationFailed = { [weak self] message in self?.report(message) }
        audioSession.onActivationRetried = { [weak self] in
            guard let self, self.playbackAllowed, self.tracked != nil, !self.watchdog.hasFailure,
                  self.player.timeControlStatus == .paused else { return }
            if !self.resumeAutoMixDecks() { self.player.play() }
        }
        audioSession.onInterruptionBegan = { [weak self] routeDisconnected in
            guard let self else { return }
            PlaybackLog.logger.info("Audio interruption began")
            self.isInterrupted = !routeDisconnected
            self.settleAutoMix(keepIncoming: true)
            self.suspendPlayback()
            self.nowPlaying.updatePlayback(elapsed: self.elapsedNow(), rate: 0, state: .interrupted)
        }
        audioSession.onInterruptionEnded = { [weak self] shouldResume, routeDisconnected in
            guard let self else { return }
            self.isInterrupted = false
            self.interruptionPreventsResume = !shouldResume && !routeDisconnected && self.userWantsPlaying
            PlaybackLog.logger.info("Audio interruption ended (automatic resume=\(!self.interruptionPreventsResume))")
            if self.playbackAllowed {
                self.resume()
            } else {
                self.nowPlaying.updatePlayback(elapsed: self.elapsedNow(), rate: 0, state: .paused)
            }
        }
        audioSession.onRouteLost = { [weak self] headphones in
            guard let self else { return }
            if !headphones || self.settings.keepPlayingOnHeadphoneDisconnect {
                if self.playbackAllowed { self.resume() }
            } else {
                PlaybackLog.logger.info("Audio route lost (disconnect): pausing playback")
                self.pause()
            }
        }
        audioSession.onNewDeviceAvailable = { [weak self] in
            guard let self, self.playbackAllowed, !self.isPlaying else { return }
            self.resume()
        }
        audioSession.onMediaServicesReset = { [weak self] in self?.recoverFromMediaServicesReset() }
    }

    func recoverFromMediaServicesReset() {
        let wasPlaying = userWantsPlaying
        audioSession.cancelActivation()
        let position = seekTarget ?? elapsedNow()
        let index = currentIndex
        settleAutoMix(keepIncoming: false)
        uninstallPlayerObservers()
        stopPlayer()
        player = AVQueuePlayer()
        spareDeck = AVQueuePlayer()
        installPlayerObservers()
        audioSession.updateRoutePreference()
        if playbackAllowed { audioSession.activate() }
        guard !order.isEmpty else { return }
        if currentRadio != nil {
            retryWaitingPlayback(autoplay: wasPlaying)
        } else {
            load(index: index, autoplay: wasPlaying, startAt: position)
        }
    }

    func timeTick(_ time: CMTime) {
        autoMixTick()
        let now = ProcessInfo.processInfo.systemUptime
        let delta = min(max(now - lastTickUptime, 0), 1)
        lastTickUptime = now
        guard let tracked, player.currentItem === tracked.item, !isScrubbing, seekTarget == nil else { return }
        let t = tracked.songTime(time.seconds)
        guard t.isFinite, t >= 0 else { return }
        currentTime = t

        guard isPlaying, !isBuffering else { return }
        if !scrobbleBegun, let song = currentSong, currentRadio == nil {
            scrobbleBegun = true
            scrobbler.begin(song)
        }
        scrobbler.addPlayed(delta)
        if now - lastPositionSave > 10 { savePositionNow() }
    }

    func timeControlChanged() {
        let status = player.timeControlStatus
        let playing = playbackAllowed && status != .paused
        if isPlaying != playing { isPlaying = playing }
        let buffering = playbackAllowed && (watchdog.hasFailure || (tracked == nil && watchdog.isRecovering)
            || isAwaitingAddress || (status == .waitingToPlayAtSpecifiedRate && player.reasonForWaitingToPlay != .noItemToPlay))
        if isBuffering != buffering { isBuffering = buffering }
        // While buffering publish rate 0 so the car's progress bar does not run ahead
        let effectiveRate = playing && !buffering && status == .playing ? 1.0 : 0.0
        nowPlaying.updatePlayback(elapsed: elapsedNow(), rate: effectiveRate)
        if playing, status == .playing, let tracked, player.currentItem === tracked.item { startupFinished(tracked) }
        if buffering, let tracked { kickStartIfBuffered(tracked) }
    }

    func currentItemChanged() {
        let live = player.currentItem
        if live === tracked?.item { return }
        if let live, let next = nextPrepared, live === next.item {
            promoteNext()
            return
        }
        if live == nil, let tracked, tracked.item.status == .failed { handleFailure(tracked) }
    }

    func itemStatusChanged(_ p: PreparedItem) {
        switch p.item.status {
        case .readyToPlay:
            if p === tracked {
                itemMetricsChanged(p)
            }
        case .failed:
            handleFailure(p)
        default:
            break
        }
    }

    func itemMetricsChanged(_ p: PreparedItem) {
        guard p === tracked else { return }
        let d = p.songTime(p.item.duration.seconds)
        if !p.isRadio, d.isFinite, d > 0, abs(d - duration) > 0.5 {
            duration = d
            nowPlaying.updateDuration(d)
        }
        switch p.resolved.kind {
        case .downloaded, .cached:
            if bufferedFraction != 1 { bufferedFraction = 1 }
        case .streaming:
            guard duration > 0 else { return }
            let end = p.item.loadedTimeRanges.map { $0.timeRangeValue }
                .map { ($0.start + $0.duration).seconds }.filter { $0.isFinite }.max() ?? 0
            bufferedFraction = min(max(end / duration, 0), 1)
            kickStartIfBuffered(p)
        case .radio:
            break
        }
    }

    // MARK: - Failures and Handoff

    func checkNextPreparedAddress() {
        // YouTube streams don't go through the server address.
        guard let next = nextPrepared, next.resolved.kind == .streaming, !next.entry.song.isYouTube,
              let curBase = services.currentBaseURL?() else { return }
        if !next.resolved.url.absoluteString.hasPrefix(curBase.absoluteString) {
            PlaybackLog.logger.info("Re-preparing nextPrepared (\(next.entry.song.title)) because URL points to old address")
            prepareNext()
        }
    }

    func handleFailure(_ p: PreparedItem, error: Error? = nil) {
        let error = error ?? p.item.error
        let message = error?.localizedDescription ?? "Audio ended unexpectedly."
        var kind = PlaybackWatchdog.classify(error, httpStatus: p.item.errorLog()?.events.last?.errorStatusCode)
        if p.resolved.kind == .cached, kind == .decode { kind = .other }
        PlaybackLog.logger.error("Item failed (\(p.entry.song.id), \(kind.rawValue)): \(message)")
        if p === nextPrepared, player.currentItem !== p.item {
            if p.resolved.kind == .cached { streamCache.remove(songId: p.entry.song.id) }
            if kind == .decode {
                failedEntryIds.insert(p.entry.id)
            } else {
                watchdog.deferPreparation(p.entry.id)
            }
            prepareNext()
            return
        }
        if p === nextPrepared { promoteNext() }
        guard p === tracked else { return }
        if playbackAllowed, retempoJob != nil || mixTail != nil || mixSession.map({ $0.phase != .planned }) == true {
            // A real failure ends a transition using the same handoff as an early outgoing end.
            settleAutoMix(keepIncoming: true)
            guard p === tracked else { return }
        }
        let position = p.isRadio ? 0 : (seekTarget ?? elapsedNow())
        if seekTarget != nil {
            seekGeneration += 1
            seekTarget = nil
            p.item.cancelPendingSeeks()
        }
        if playbackAllowed {
            isBuffering = true
            nowPlaying.updatePlayback(elapsed: position, rate: 0)
        }
        watchdog.recordFailure(p, position: position, message: message, kind: kind, engine: self)
    }

    private func waitForPlayableSource(immediate: Bool) {
        watchdog.waitForSource(immediate: immediate)
        isBuffering = playbackAllowed
        nowPlaying.updatePlayback(elapsed: currentTime, rate: 0, state: .paused)
    }

    func retryWaitingPlayback(autoplay: Bool = true) {
        guard let entry = currentEntry, !autoplay || playbackAllowed else { return }
        if let station = currentRadio, let url = URL(string: station.streamUrl) {
            guard !autoplay || !services.isInternetOffline else {
                waitForPlayableSource(immediate: false)
                return
            }
            let resolved = ResolvedSource(url: url, kind: .radio, quality: nil, description: "Live Radio")
            activate(entry: entry, resolved: resolved, autoplay: autoplay, startAt: 0)
        } else if !failedEntryIds.contains(entry.id) {
            load(index: currentIndex, autoplay: autoplay, startAt: currentTime, silent: true)
        } else if let index = nextExplicitIndex() {
            load(index: index, autoplay: autoplay, silent: true)
        }
    }

    func finishFailedItem(_ p: PreparedItem, position: TimeInterval, message: String, permanent: Bool) {
        guard p === tracked, playbackAllowed else { return }
        if permanent { failedEntryIds.insert(p.entry.id) }
        report("Couldn’t play “\(p.entry.song.title)”. \(message)")
        consecutiveFailures += 1
        if !p.isRadio, consecutiveFailures < 5, let i = nextExplicitIndex(), i != currentIndex {
            load(index: i, autoplay: true, silent: true)
        } else {
            stopPlayer()
            scrobbler.end()
            currentTime = position
            waitForPlayableSource(immediate: false)
        }
    }
}
