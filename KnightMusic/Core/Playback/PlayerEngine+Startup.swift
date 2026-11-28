import AVFoundation
import Foundation

// Fast starts for streamed songs. AVPlayer's own start rule (`automaticallyWaitsToMinimizeStalling`) waits
// until it predicts the whole song can play through, which on a slow link or a lossless original can take
// many seconds even though plenty of audio is already buffered. Once a few seconds are in hand the start is
// nudged with `playImmediately`; if the link really cannot keep up AVPlayer stalls and recovers by itself.
extension PlayerEngine {
    /// Seconds buffered past the playhead before a first start (or a start after a seek) is forced.
    private static let quickStartAhead: Double = 2
    /// After a mid-song stall more must be in hand, so a slow link does not play/stall/play in quick succession.
    private static let stallRecoveryAhead: Double = 8
    private static let maxKicksPerStart = 3

    func holdBackgroundCaching(for p: PreparedItem) {
        guard !p.isRadio else { return }
        p.startupDeferred = true
        if p.startRequestedAt == nil { p.startRequestedAt = ProcessInfo.processInfo.systemUptime }
        cancelYouTubePrefetch()
        if p.resolved.kind == .streaming {
            streamCache.holdBackground()
            streamCache.cancelTransfer(songId: p.entry.song.id)
        } else {
            streamCache.releaseHold()
        }
        downloads?.prioritizePlayback(songId: p.resolved.kind == .streaming ? p.entry.song.id : nil, startup: true)
        readyForStartupWork(p)
    }

    func readyForStartupWork(_ p: PreparedItem) {
        guard p === tracked, p.startupDeferred, p.item.status == .readyToPlay, p.readyWork == nil else { return }
        let duration = p.item.duration.seconds
        if p.resolved.kind != .streaming, duration.isFinite, duration > 0, duration <= 3 {
            runStartupWork(p)
            return
        }
        p.readyWork = Task { [weak self, weak p] in
            do { try await Task.sleep(for: .seconds(3)) }
            catch { return }
            guard let self, let p else { return }
            self.runStartupWork(p)
        }
    }

    func runStartupWork(_ p: PreparedItem) {
        guard p === tracked, p.startupDeferred, p.item.status == .readyToPlay else { return }
        p.startupDeferred = false
        p.startupWorkDone = true
        p.readyWork?.cancel()
        p.readyWork = nil
        prepareNext()
        syncCache()
        guard p === tracked else { return }
        streamCache.releaseHold()
        downloads?.prioritizePlayback(songId: p.resolved.kind == .streaming ? p.entry.song.id : nil, startup: false)
    }

    func releaseStartupWork() {
        tracked?.startupDeferred = false
        tracked?.readyWork?.cancel()
        tracked?.readyWork = nil
        streamCache.releaseHold()
        downloads?.prioritizePlayback(songId: nil, startup: false)
    }

    /// The tracked song is audibly playing.
    func startupFinished(_ p: PreparedItem) {
        let freshStart = p.quickStart
        p.quickStart = false
        if let requested = p.startRequestedAt {
            p.startRequestedAt = nil
            let ms = Int((ProcessInfo.processInfo.systemUptime - requested) * 1000)
            PlaybackLog.logger.info("Start: \(ms, privacy: .public) ms to sound (\(String(describing: p.resolved.kind), privacy: .public), kicks \(p.kicks, privacy: .public))")
        }
        if freshStart {
            p.kicks = 0
            p.lastKickUptime = -.infinity
        }
        guard !p.startedOnce else { return }
        p.startedOnce = true
        readyForStartupWork(p)
    }

    func kickStartIfBuffered(_ p: PreparedItem) {
        guard p === tracked, p.resolved.kind == .streaming, playbackAllowed, !watchdog.isRecovering,
              !isRetryingHandoff, !isScrubbing, seekTarget == nil,
              p.kicks < Self.maxKicksPerStart, player.currentItem === p.item, p.item.status == .readyToPlay,
              player.timeControlStatus == .waitingToPlayAtSpecifiedRate,
              // AutoMix and retempo drive their own decks and rates; never interfere with a blend.
              mixTail == nil, retempoJob == nil, mixSession.map({ $0.phase == .planned }) ?? true else { return }
        let reason = player.reasonForWaitingToPlay
        guard reason == .evaluatingBufferingRate || reason == .toMinimizeStalls else { return }
        let now = p.item.currentTime().seconds
        guard now.isFinite else { return }
        let ranges = p.item.loadedTimeRanges.map(\.timeRangeValue)
        guard let range = ranges.first(where: { now >= $0.start.seconds - 0.25 && now < ($0.start + $0.duration).seconds }) else { return }
        let ahead = (range.start + range.duration).seconds - now
        let remaining = p.item.duration.seconds - now
        let needed = p.quickStart ? Self.quickStartAhead : Self.stallRecoveryAhead
        // Near the end of the song whatever is left counts as enough.
        guard ahead >= needed || (remaining.isFinite && remaining > 0 && ahead >= remaining - 0.25) else { return }
        let uptime = ProcessInfo.processInfo.systemUptime
        guard uptime - p.lastKickUptime >= 0.25 else { return }
        p.kicks += 1
        p.lastKickUptime = uptime
        let rate = player.defaultRate > 0 ? player.defaultRate : 1
        PlaybackLog.logger.info("Start: playing with \(ahead, format: .fixed(precision: 1), privacy: .public) s buffered (\(reason?.rawValue ?? "-", privacy: .public))")
        player.playImmediately(atRate: rate)
    }

    /// Warm the successor selected by repeat, shuffle, and the current availability rules.
    func prefetchUpcomingYouTube() {
        guard !services.isInternetOffline, currentRadio == nil, !endOfSongArmed,
              let index = naturalNextIndex(), order.indices.contains(index),
              let id = order[index].song.youTubeVideoId,
              !isLocal(order[index].song) else {
            cancelYouTubePrefetch()
            return
        }
        guard prefetchedYouTubeID != id else { return }
        cancelYouTubePrefetch()
        prefetchedYouTubeID = id
        youTubePrefetchTask = Task(priority: .utility) {
            await YouTubeMusic.shared.prefetch(videoId: id)
        }
    }

    func cancelYouTubePrefetch() {
        youTubePrefetchTask?.cancel()
        youTubePrefetchTask = nil
        prefetchedYouTubeID = nil
    }
}
