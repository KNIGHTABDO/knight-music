import Foundation

/// Saves validated AAC ranges into a file. The companion server can transcode WebM/Opus to AAC.
enum YouTubeAudioDownloader {
    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        return URLSession(configuration: configuration)
    }()

    static func download(videoId: String, progress: @escaping @Sendable (Double) -> Void) async throws -> URL {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("yt-\(videoId)-\(UUID().uuidString).m4a")
        do {
            let stream = try await YouTubeMusic.shared.stream(videoId: videoId)
            do {
                try await fetch(stream, to: tmp, progress: progress)
            } catch {
                try Task.checkCancellation()
                guard stream.client != "server", let server = await YouTubeMusic.shared.serverStream(videoId: videoId) else {
                    throw error
                }
                Log.playback.info("YouTube \(videoId): falling back to server download: \(error.localizedDescription)")
                try? FileManager.default.removeItem(at: tmp)
                try await fetchFile(server, to: tmp)
                progress(1)
            }
            return tmp
        } catch {
            try? FileManager.default.removeItem(at: tmp)
            throw error
        }
    }

    private static func fetchFile(_ stream: YTStream, to tmp: URL) async throws {
        let (file, response) = try await session.download(for: stream.request(range: nil))
        guard let http = response as? HTTPURLResponse else { throw YouTubeError.invalidResponse }
        guard http.statusCode == 200 else { throw YouTubeError.http(http.statusCode) }
        let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard size > 0, http.mimeType?.hasPrefix("text/") != true,
              stream.contentLength == nil || stream.contentLength == Int64(size) else {
            throw YouTubeError.invalidResponse
        }
        try FileManager.default.moveItem(at: file, to: tmp)
    }

    private static func fetch(_ stream: YTStream, to tmp: URL,
                              progress: @escaping @Sendable (Double) -> Void) async throws {
        guard let length = stream.contentLength, length > 0 else {
            try await fetchFile(stream, to: tmp)
            progress(1)
            return
        }

        let firstRange: ClosedRange<Int64> = 0...(min(length, stream.chunkSize) - 1)
        let first: YouTubeRangeTransfer.Chunk
        do {
            first = try await YouTubeRangeTransfer.shared.fetch(stream, range: firstRange, strict: true)
        } catch YouTubeError.unsupportedRangeResponse {
            try await fetchFile(stream, to: tmp)
            progress(1)
            return
        }

        try first.data.write(to: tmp)
        let handle = try FileHandle(forWritingTo: tmp)
        defer { try? handle.close() }
        var nextOffset = Int64(first.data.count)
        var written = nextOffset
        progress(Double(written) / Double(length))

        try await withThrowingTaskGroup(of: (Int64, Data).self) { group in
            func add() {
                guard nextOffset < length else { return }
                let offset = nextOffset
                let end = offset + min(stream.chunkSize, length - offset) - 1
                nextOffset = end + 1
                group.addTask {
                    let chunk = try await YouTubeRangeTransfer.shared.fetch(stream, range: offset...end, strict: true)
                    guard first.entityTag == nil || first.entityTag == chunk.entityTag else {
                        throw YouTubeError.representationChanged
                    }
                    return (offset, chunk.data)
                }
            }
            for _ in 0..<4 { add() }
            while let (offset, data) = try await group.next() {
                try handle.seek(toOffset: UInt64(offset))
                try handle.write(contentsOf: data)
                written += Int64(data.count)
                progress(Double(written) / Double(length))
                add()
            }
        }
    }
}
