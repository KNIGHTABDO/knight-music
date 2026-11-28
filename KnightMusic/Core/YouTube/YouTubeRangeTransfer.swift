import Foundation

/// Collects one bounded byte range, dropping the prefix when an origin ignores Range.
final class YouTubeRangeTransfer: @unchecked Sendable {
    static let shared = YouTubeRangeTransfer()

    struct Chunk: Sendable {
        let data: Data
        let total: Int64
        let entityTag: String?
    }

    private final class Read {
        let range: ClosedRange<Int64>
        let strict: Bool
        let expectedTotal: Int64?
        let onData: (@Sendable (Int64, Chunk) -> Void)?
        let continuation: CheckedContinuation<Chunk, Error>
        var data = Data()
        var position: Int64 = 0
        var end: Int64 = 0
        var total: Int64 = 0
        var tag: String?

        init(range: ClosedRange<Int64>, strict: Bool, expectedTotal: Int64?,
             onData: (@Sendable (Int64, Chunk) -> Void)?, continuation: CheckedContinuation<Chunk, Error>) {
            self.range = range
            self.strict = strict
            self.expectedTotal = expectedTotal
            self.onData = onData
            self.continuation = continuation
        }
    }

    private let lock = NSLock()
    private var reads: [Int: Read] = [:]
    private let session: URLSession

    private init() {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        session = URLSession(configuration: config, delegate: Self.delegate, delegateQueue: nil)
    }

    private static let delegate = Forwarder()
    private final class Forwarder: NSObject, URLSessionDataDelegate, @unchecked Sendable {
        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
            completionHandler(YouTubeRangeTransfer.shared.accept(dataTask, response) ? .allow : .cancel)
        }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
            YouTubeRangeTransfer.shared.receive(dataTask, data)
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
            YouTubeRangeTransfer.shared.complete(task, error)
        }
    }

    func fetch(_ stream: YTStream, range: ClosedRange<Int64>, strict: Bool = false,
               onData: (@Sendable (Int64, Chunk) -> Void)? = nil) async throws -> Chunk {
        guard range.lowerBound >= 0, range.upperBound < Int64.max,
              range.upperBound - range.lowerBound < (2 << 20) else { throw YouTubeError.invalidResponse }
        let task = session.dataTask(with: stream.request(range: range))
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                lock.lock()
                if Task.isCancelled {
                    lock.unlock()
                    continuation.resume(throwing: CancellationError())
                    return
                }
                reads[task.taskIdentifier] = Read(range: range, strict: strict, expectedTotal: stream.contentLength,
                                                  onData: onData, continuation: continuation)
                task.resume()
                lock.unlock()
            }
        } onCancel: {
            self.complete(task, CancellationError())
            task.cancel()
        }
    }

    private func accept(_ task: URLSessionDataTask, _ response: URLResponse) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        guard let read = reads[task.taskIdentifier] else { return false }
        do {
            guard let http = response as? HTTPURLResponse else { throw YouTubeError.invalidResponse }
            let status = http.statusCode
            guard status == 206 || status == 200 else { throw YouTubeError.http(status) }
            guard http.value(forHTTPHeaderField: "Content-Encoding").map({ $0.lowercased() == "identity" }) ?? true,
                  http.mimeType?.hasPrefix("text/") != true else { throw YouTubeError.invalidResponse }
            if status == 206 {
                guard let (start, end, total) = YouTubeResourceLoader.contentRange(http.value(forHTTPHeaderField: "Content-Range")),
                      start == read.range.lowerBound, end == min(total - 1, read.range.upperBound),
                      http.expectedContentLength < 0 || http.expectedContentLength == end - start + 1 else {
                    throw YouTubeError.invalidResponse
                }
                read.position = start
                read.total = total
            } else {
                let total = http.expectedContentLength < 0 ? (read.expectedTotal ?? 0) : http.expectedContentLength
                guard !read.strict, total > read.range.lowerBound else {
                    throw YouTubeError.unsupportedRangeResponse
                }
                read.total = total
            }
            guard read.expectedTotal == nil || read.total == read.expectedTotal else {
                throw YouTubeError.representationChanged
            }
            read.end = min(read.total - 1, read.range.upperBound) + 1
            read.tag = http.value(forHTTPHeaderField: "ETag")
            return true
        } catch {
            reads[task.taskIdentifier] = nil
            read.continuation.resume(throwing: error)
            return false
        }
    }

    private func receive(_ task: URLSessionDataTask, _ data: Data) {
        lock.lock()
        guard let read = reads[task.taskIdentifier] else { lock.unlock(); return }
        let start = max(read.position, read.range.lowerBound)
        let stop = min(read.end, read.position + Int64(data.count))
        if start < stop {
            let lo = data.startIndex + Int(start - read.position)
            let hi = data.startIndex + Int(stop - read.position)
            if let onData = read.onData {
                let piece = data.subdata(in: lo..<hi)
                read.data.append(piece)
                onData(start, Chunk(data: piece, total: read.total, entityTag: read.tag))
            } else {
                read.data.append(contentsOf: data[lo..<hi])
            }
        }
        read.position += Int64(data.count)
        guard read.position >= read.end else { lock.unlock(); return }
        reads[task.taskIdentifier] = nil
        lock.unlock()
        task.cancel()
        read.continuation.resume(returning: Chunk(data: read.data, total: read.total, entityTag: read.tag))
    }

    private func complete(_ task: URLSessionTask, _ error: Error?) {
        lock.lock()
        let read = reads.removeValue(forKey: task.taskIdentifier)
        lock.unlock()
        read?.continuation.resume(throwing: error ?? URLError(.networkConnectionLost))
    }
}
