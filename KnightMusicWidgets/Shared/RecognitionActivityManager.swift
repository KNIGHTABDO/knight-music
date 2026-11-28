import ActivityKit
import Foundation
import os
#if canImport(UIKit)
import UIKit
#endif

private let recognitionLog = Logger(subsystem: "com.knightabdo.knightmusic", category: "recognition")

@MainActor
public final class RecognitionActivityManager {
    public static let shared = RecognitionActivityManager()

    private var currentActivity: Activity<MusicRecognitionAttributes>?
    private var dismissTask: Task<Void, Never>?
    private var posterTask: Task<Void, Never>?
    public private(set) var revision = 0
    private var endingIDs: Set<String> = []
    private var matchedContent: ActivityContent<MusicRecognitionAttributes.ContentState>?
    private let artworkSession: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForResource = 4
        return URLSession(configuration: configuration)
    }()
    private let appGroupIdentifier = "group.com.knightabdo.knightmusic"

    private var activeActivity: Activity<MusicRecognitionAttributes>? {
        // An ended activity waiting out its dismissal time ignores updates, so it can't be reused.
        if let currentActivity, currentActivity.activityState == .active { return currentActivity }
        return Activity<MusicRecognitionAttributes>.activities.first { $0.activityState == .active && !endingIDs.contains($0.id) }
    }

    private init() {}

    /// false when no Live Activity could start, which AudioRecordingIntent requires to keep recording.
    @discardableResult
    public func startListening() -> Bool {
        revision &+= 1
        let revision = self.revision
        dismissTask?.cancel()
        dismissTask = nil
        posterTask?.cancel()
        matchedContent = nil
        removeOldPosters()

        // If activity already running, update it to listening state
        if let activity = activeActivity {
            currentActivity = activity
            Task {
                guard revision == self.revision, matchedContent == nil else { return }
                await activity.update(
                    ActivityContent(
                        state: MusicRecognitionAttributes.ContentState(phase: .listening),
                        staleDate: Date().addingTimeInterval(30)
                    )
                )
            }
            return true
        }

        // Check if device supports Live Activities
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return false }

        let attributes = MusicRecognitionAttributes()
        let initialContent = ActivityContent(
            state: MusicRecognitionAttributes.ContentState(phase: .listening),
            staleDate: Date().addingTimeInterval(30)
        )

        do {
            currentActivity = try Activity.request(
                attributes: attributes,
                content: initialContent,
                pushType: nil
            )
            return true
        } catch {
            recognitionLog.error("Failed to start MusicRecognition Live Activity: \(error)")
            return false
        }
    }

    public func updateMatched(title: String, artist: String, artworkURL: URL?, localSongId: String?) async {
        guard let activity = activeActivity else { return }

        let revision = self.revision
        let content = ActivityContent(
            state: MusicRecognitionAttributes.ContentState(
                phase: .matched(title: title, artist: artist, artworkURL: artworkURL?.absoluteString,
                                artworkFileName: nil, localSongId: localSongId)
            ),
            staleDate: nil
        )
        matchedContent = content
        await activity.update(content, alertConfiguration: AlertConfiguration(title: "\(title)", body: "\(artist)", sound: .default))
        guard revision == self.revision else { return }

        if let artworkURL, let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupIdentifier) {
            posterTask?.cancel()
            posterTask = Task {
                let filename = "shazam_art_\(UUID().uuidString).jpg"
                do {
                    let (data, response) = try await artworkSession.data(from: artworkURL)
                    guard (response as? HTTPURLResponse)?.statusCode == 200, let poster = bannerPoster(from: data) else {
                        recognitionLog.warning("Couldn’t decode recognition artwork")
                        return
                    }
                    guard !Task.isCancelled, revision == self.revision else { return }
                    try poster.write(to: container.appendingPathComponent(filename))
                    await enrichMatch(revision: revision, filename: filename)
                } catch {
                    guard !Task.isCancelled else { return }
                    recognitionLog.warning("Couldn’t load recognition artwork: \(error.localizedDescription)")
                }
            }
        }

        dismissTask?.cancel()
        dismissTask = Task {
            try? await Task.sleep(for: .seconds(8))
            guard !Task.isCancelled, revision == self.revision else { return }
            let finalContent = matchedContent ?? content
            endingIDs.insert(activity.id)
            currentActivity = nil
            await activity.end(finalContent, dismissalPolicy: .after(Date().addingTimeInterval(30)))
            endingIDs.remove(activity.id)
        }
    }

    public func updateLocalSongID(_ id: String, revision: Int) async {
        await enrichMatch(revision: revision, songID: id)
    }

    private func enrichMatch(revision: Int, filename: String? = nil, songID: String? = nil) async {
        guard revision == self.revision, let activity = activeActivity, let matchedContent,
              case let .matched(title, artist, url, existingFile, localSongId) = matchedContent.state.phase else { return }
        let content = ActivityContent(
            state: MusicRecognitionAttributes.ContentState(
                phase: .matched(title: title, artist: artist, artworkURL: url,
                                artworkFileName: filename ?? existingFile, localSongId: songID ?? localSongId)
            ),
            staleDate: nil
        )
        self.matchedContent = content
        await activity.update(content)
    }

    private func bannerPoster(from data: Data) -> Data? {
        guard let image = UIImage(data: data) else { return nil }
        let size = CGSize(width: 180, height: 180)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.85) { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
    }

    private func removeOldPosters() {
        guard Activity<MusicRecognitionAttributes>.activities.isEmpty,
              let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupIdentifier),
              let files = try? FileManager.default.contentsOfDirectory(at: container, includingPropertiesForKeys: nil)
        else { return }
        for file in files where file.lastPathComponent.hasPrefix("shazam_art_") {
            try? FileManager.default.removeItem(at: file)
        }
    }

    public func updateNotFound() async {
        guard let activity = activeActivity else { return }
        let revision = self.revision

        await activity.update(
            ActivityContent(
                state: MusicRecognitionAttributes.ContentState(phase: .notFound),
                staleDate: nil
            ),
            alertConfiguration: AlertConfiguration(title: "No Match Found", body: "Knight Music couldn't identify this song.", sound: .default)
        )

        guard revision == self.revision else { return }
        dismissTask?.cancel()
        dismissTask = Task {
            try? await Task.sleep(for: .seconds(3))
            guard !Task.isCancelled, revision == self.revision else { return }
            await self.endActivity()
        }
    }

    public func updateError(_ message: String) async {
        guard let activity = activeActivity else { return }
        let revision = self.revision

        await activity.update(
            ActivityContent(
                state: MusicRecognitionAttributes.ContentState(phase: .error(message: message)),
                staleDate: nil
            )
        )

        guard revision == self.revision else { return }
        dismissTask?.cancel()
        dismissTask = Task {
            try? await Task.sleep(for: .seconds(3))
            guard !Task.isCancelled, revision == self.revision else { return }
            await self.endActivity()
        }
    }

    public func endActivity(cleanupFileName: String? = nil) async {
        revision &+= 1
        posterTask?.cancel()
        matchedContent = nil
        dismissTask?.cancel()
        dismissTask = nil

        if let cleanupFileName,
           let sharedContainer = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupIdentifier) {
            let fileURL = sharedContainer.appendingPathComponent(cleanupFileName)
            try? FileManager.default.removeItem(at: fileURL)
        }

        let activities = Activity<MusicRecognitionAttributes>.activities.filter { !endingIDs.contains($0.id) }
        endingIDs.formUnion(activities.map(\.id))
        currentActivity = nil
        for activity in activities {
            await activity.end(nil, dismissalPolicy: .immediate)
            endingIDs.remove(activity.id)
        }
    }
}
