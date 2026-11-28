import AVFoundation
import Foundation

/// One delegate and byte cache per AVPlayer item. The delegate queue owns all playback requests.
final class YouTubeResourceLoader: NSObject, AVAssetResourceLoaderDelegate, @unchecked Sendable {
    static let scheme = "kmyt"
    let queue = DispatchQueue(label: "com.knightabdo.knightmusic.youtube-loader")

    private struct Block {
        let range: ClosedRange<Int64>
        let data: Data
    }

    private let videoId: String
    private let serverOnly: Bool
    private var requests: [ObjectIdentifier: AVAssetResourceLoadingRequest] = [:]
    private var opening: Task<Void, Never>?
    private var reads: [ClosedRange<Int64>: Task<Void, Never>] = [:]
    private var blocks: [Block] = []
    private var stream: YTStream?
    private var length: Int64 = 0
    private var entityTag: String?
    private var delivered = false
    private let timingLock = NSLock()
    private var firstResponse: TimeInterval?

    var firstMediaAt: TimeInterval? { timingLock.withLock { firstResponse } }
    private var progressiveRange: ClosedRange<Int64>?

    init(videoId: String, serverOnly: Bool) {
        self.videoId = videoId
        self.serverOnly = serverOnly
    }

    deinit {
        opening?.cancel()
        for task in reads.values { task.cancel() }
    }

    static func url(videoId: String, serverOnly: Bool = false) -> URL? {
        let suffix = serverOnly ? "?server=1" : ""
        return URL(string: "\(scheme)://\(videoId)/audio.m4a\(suffix)")
    }

    static func videoId(in url: URL) -> String? { url.scheme == scheme ? url.host : nil }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                        shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest) -> Bool {
        requests[ObjectIdentifier(request)] = request
        if stream != nil { drain() }
        else if opening == nil { open() }
        return true
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader, didCancel request: AVAssetResourceLoadingRequest) {
        requests[ObjectIdentifier(request)] = nil
        if requests.isEmpty {
            opening?.cancel()
            for task in reads.values { task.cancel() }
        }
    }

    private func open() {
        let videoId = self.videoId
        let serverOnly = self.serverOnly
        opening = Task.detached(priority: .userInitiated) { [weak self] in
            do {
                let stream: YTStream
                if serverOnly {
                    let config = await YouTubeConfigStore.shared.current()
                    if config.disabled { throw YouTubeError.disabled(config.message) }
                    guard let fallback = await YouTubeMusic.shared.serverStream(videoId: videoId) else {
                        throw YouTubeError.unavailable("The YouTube audio fallback server isn’t configured.")
                    }
                    stream = fallback
                } else {
                    stream = try await YouTubeMusic.shared.stream(videoId: videoId)
                }
                let head = await YouTubeMusic.shared.head(videoId: videoId, url: stream.url)
                try Task.checkCancellation()
                self?.queue.async { [weak self] in
                    guard let self else { return }
                    self.opening = nil
                    self.stream = stream
                    self.length = head?.total ?? stream.contentLength ?? 0
                    if let head, !head.data.isEmpty {
                        self.entityTag = head.entityTag
                        self.blocks = [Block(range: 0...(Int64(head.data.count) - 1), data: head.data)]
                    }
                    self.drain()
                }
            } catch {
                self?.queue.async { [weak self] in
                    guard let self else { return }
                    self.opening = nil
                    if Self.isCancellation(error) {
                        if !self.requests.isEmpty { self.open() }
                    } else {
                        self.failAll(error)
                    }
                }
            }
        }
    }

    private func drain() {
        guard let stream, !requests.isEmpty else { return }
        if length <= 0 {
            read(0...((64 << 10) - 1), from: stream)
            return
        }
        var demand: [Int64] = []
        for (key, request) in Array(requests) {
            if let info = request.contentInformationRequest {
                info.contentType = AVFileType.m4a.rawValue
                info.contentLength = length
                info.isByteRangeAccessSupported = true
            }
            if let target = request.dataRequest {
                let offset = target.currentOffset
                let (end, overflow) = target.requestedOffset.addingReportingOverflow(Int64(target.requestedLength))
                guard offset >= 0, offset >= target.requestedOffset, !overflow else {
                    requests[key] = nil
                    request.finishLoading(with: YouTubeError.invalidResponse)
                    continue
                }
                let limit = target.requestsAllDataToEndOfResource ? length : min(length, end)
                var cursor = offset
                while cursor < limit, let index = blocks.firstIndex(where: { $0.range.contains(cursor) }) {
                    // A seek can reuse a block. Keep it recent so sequential read-ahead cannot evict it first.
                    let block = blocks.remove(at: index)
                    blocks.append(block)
                    let stop = min(limit, block.range.upperBound + 1)
                    let lo = Int(cursor - block.range.lowerBound)
                    if !delivered {
                        timingLock.withLock { firstResponse = ProcessInfo.processInfo.systemUptime }
                    }
                    target.respond(with: block.data.subdata(in: lo ..< Int(stop - block.range.lowerBound)))
                    cursor = stop
                    delivered = true
                }
                if cursor < limit {
                    demand.append(cursor)
                    continue
                }
                if cursor > offset, cursor < length { demand.append(cursor) }
            }
            requests[key] = nil
            request.finishLoading()
        }
        for offset in demand {
            schedule(at: offset, from: stream)
        }
    }

    private func schedule(at offset: Int64, from stream: YTStream) {
        var offset = offset
        for _ in 0..<3 where offset < length {
            if let block = blocks.first(where: { $0.range.contains(offset) }) {
                offset = block.range.upperBound + 1
                continue
            }
            if let range = reads.keys.first(where: { $0.contains(offset) }) {
                offset = range.upperBound + 1
                continue
            }
            let size: Int64 = delivered ? min(stream.chunkSize, 2 << 20) : min(stream.chunkSize, 512 << 10)
            let end = offset + min(size, length - offset) - 1
            read(offset...end, from: stream)
            offset = end + 1
        }
    }

    private func read(_ range: ClosedRange<Int64>, from stream: YTStream) {
        guard reads[range] == nil, reads.count < 3 else { return }
        let reserved = reads.keys.reduce(0) { $0 + Int($1.upperBound - $1.lowerBound + 1) }
            + Int(range.upperBound - range.lowerBound + 1)
        trimBlocks(reserving: reserved)
        let videoId = self.videoId
        let progressive = !delivered && progressiveRange == nil
        if progressive { progressiveRange = range }
        reads[range] = Task.detached(priority: .userInitiated) { [weak self] in
            let result: Result<(YTStream, YouTubeRangeTransfer.Chunk), Error>
            do {
                let onData: (@Sendable (YTStream, Int64, YouTubeRangeTransfer.Chunk) -> Void)?
                if progressive {
                    onData = { [weak self] source, offset, chunk in
                        self?.queue.async { [weak self] in
                            self?.received(source, offset: offset, chunk: chunk)
                        }
                    }
                } else {
                    onData = nil
                }
                result = .success(try await Self.fetch(range, stream: stream, videoId: videoId, onData: onData))
            } catch {
                result = .failure(error)
            }
            self?.queue.async { [weak self] in self?.completed(range, result) }
        }
    }

    private func received(_ source: YTStream, offset: Int64, chunk: YouTubeRangeTransfer.Chunk) {
        guard !requests.isEmpty, accepts(source, chunk: chunk) else { return }
        let range = offset...(offset + Int64(chunk.data.count) - 1)
        if !blocks.contains(where: { $0.range.contains(offset) && $0.range.contains(range.upperBound) }) {
            blocks.append(Block(range: range, data: chunk.data))
            trimBlocks(reserving: reads.keys.reduce(0) { $0 + Int($1.upperBound - $1.lowerBound + 1) })
        }
        drain()
    }

    private func accepts(_ source: YTStream, chunk: YouTubeRangeTransfer.Chunk) -> Bool {
        let changed = (length > 0 && chunk.total != length)
            || (entityTag != nil && chunk.entityTag != entityTag)
            || (delivered && stream.map { !Self.sameRepresentation($0, source) } == true)
        guard !changed else {
            failAll(YouTubeError.representationChanged)
            return false
        }
        if stream == nil || (stream?.expires ?? .distantPast) <= source.expires { stream = source }
        length = chunk.total
        if entityTag == nil { entityTag = chunk.entityTag }
        return true
    }

    private func trimBlocks(reserving bytes: Int) {
        var total = blocks.reduce(bytes) { $0 + $1.data.count }
        while total > (8 << 20), !blocks.isEmpty { total -= blocks.removeFirst().data.count }
    }

    private func completed(_ range: ClosedRange<Int64>, _ result: Result<(YTStream, YouTubeRangeTransfer.Chunk), Error>) {
        reads[range] = nil
        if progressiveRange == range { progressiveRange = nil }
        switch result {
        case .success(let (newStream, chunk)):
            guard accepts(newStream, chunk: chunk) else { return }
            blocks.removeAll { range.contains($0.range.lowerBound) && range.contains($0.range.upperBound) }
            blocks.append(Block(range: range.lowerBound...(range.lowerBound + Int64(chunk.data.count) - 1), data: chunk.data))
            trimBlocks(reserving: reads.keys.reduce(0) { $0 + Int($1.upperBound - $1.lowerBound + 1) })
        case .failure(let error):
            if !Self.isCancellation(error),
               requests.values.contains(where: {
                   $0.dataRequest.map { range.contains($0.currentOffset) } ?? (length == 0)
               }) {
                failAll(error)
                return
            }
        }
        drain()
    }

    private func failAll(_ error: Error) {
        Log.playback.warning("YouTube \(self.videoId) loading failed: \(error.localizedDescription)")
        let failed = Array(requests.values)
        requests.removeAll()
        for task in reads.values { task.cancel() }
        for request in failed { request.finishLoading(with: error) }
    }

    private static func fetch(_ range: ClosedRange<Int64>, stream: YTStream, videoId: String,
                              onData: (@Sendable (YTStream, Int64, YouTubeRangeTransfer.Chunk) -> Void)?) async throws
        -> (YTStream, YouTubeRangeTransfer.Chunk) {
        var current = stream
        var retries = 0
        var renewals = 0
        while true {
            try Task.checkCancellation()
            do {
                let source = current
                let chunk: YouTubeRangeTransfer.Chunk
                if let onData {
                    chunk = try await YouTubeRangeTransfer.shared.fetch(source, range: range) { offset, chunk in
                        onData(source, offset, chunk)
                    }
                } else {
                    chunk = try await YouTubeRangeTransfer.shared.fetch(source, range: range)
                }
                return (source, chunk)
            } catch let YouTubeError.http(status) where [403, 404, 410].contains(status) && current.client != "server" && renewals < 2 {
                renewals += 1
                let replacement = try await YouTubeMusic.shared.renew(videoId: videoId, expired: current, status: status)
                guard sameRepresentation(current, replacement) else { throw YouTubeError.representationChanged }
                try await Task.sleep(nanoseconds: 250_000_000)
                current = replacement
            } catch let error as URLError where [.timedOut, .networkConnectionLost, .notConnectedToInternet,
                                                  .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed].contains(error.code)
                && retries < 3 {
                try await Task.sleep(nanoseconds: UInt64(500_000_000) << retries)
                retries += 1
            } catch {
                if !Task.isCancelled, !isCancellation(error) {
                    if case .http(403)? = error as? YouTubeError {
                        await YouTubeMusic.shared.reject(videoId: videoId, stream: current)
                    } else if range.lowerBound == 0 && current.contentLength == nil
                                || error is URLError || (error as? YouTubeError).map(isHTTPError) == true {
                        await YouTubeMusic.shared.invalidate(videoId: videoId, matchingURL: current.url)
                    }
                }
                throw error
            }
        }
    }

    private static func isCancellation(_ error: Error) -> Bool {
        error is CancellationError || (error as? URLError)?.code == .cancelled
    }

    private static func isHTTPError(_ error: YouTubeError) -> Bool {
        if case .http = error { return true }
        return false
    }

    private static func sameRepresentation(_ old: YTStream, _ new: YTStream) -> Bool {
        if old.url == new.url { return true }
        return old.itag != nil && old.itag == new.itag && old.contentLength == new.contentLength
    }

    static func contentRange(_ value: String?) -> (Int64, Int64, Int64)? {
        guard let value, value.hasPrefix("bytes ") else { return nil }
        let parts = value.dropFirst(6).split(separator: "/", omittingEmptySubsequences: false)
        guard parts.count == 2, let total = Int64(parts[1]), total > 0 else { return nil }
        let bounds = parts[0].split(separator: "-", omittingEmptySubsequences: false)
        guard bounds.count == 2, let start = Int64(bounds[0]), let end = Int64(bounds[1]),
              start >= 0, end >= start, end < total else { return nil }
        return (start, end, total)
    }

}
