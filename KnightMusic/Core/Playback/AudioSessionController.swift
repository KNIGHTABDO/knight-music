import AVFoundation
import CallKit
import Foundation

/// Owns the AVAudioSession (.playback) and translates system notifications into engine callbacks.
@MainActor
final class AudioSessionController: NSObject, CXCallObserverDelegate {
    var onInterruptionBegan: ((_ routeDisconnected: Bool) -> Void)?
    var onInterruptionEnded: ((_ shouldResume: Bool, _ routeDisconnected: Bool) -> Void)?
    var onActivationRetried: (() -> Void)?
    var onActivationFailed: ((String) -> Void)?
    var keepsPlayingOnRouteDisconnect: (() -> Bool)?
    var isCapturing = false
    var onRouteLost: ((_ headphones: Bool) -> Void)?
    var onNewDeviceAvailable: (() -> Void)?
    var onMediaServicesReset: (() -> Void)?

    private let session: AVAudioSession
    private var tokens: [NSObjectProtocol] = []
    private var lastInterruptionReason: AVAudioSession.InterruptionReason?
    private var interruptionBeganAt: TimeInterval?
    private var interruptionHadCall = false
    private let calls = CXCallObserver()
    private var activationTask: Task<Void, Never>?
    private var lastRoutePreference: Bool?

    private var hasActiveCall: Bool { calls.calls.contains { !$0.hasEnded } }

    init(session: AVAudioSession) {
        self.session = session
        super.init()
        calls.setDelegate(self, queue: .main)
        let nc = NotificationCenter.default
        tokens.append(nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            let type = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            let options = note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt
            let reasonVal = note.userInfo?[AVAudioSessionInterruptionReasonKey] as? UInt
            let reason = reasonVal.flatMap { AVAudioSession.InterruptionReason(rawValue: $0) }
            MainActor.assumeIsolated { self?.handleInterruption(type: type, options: options, reason: reason) }
        })
        tokens.append(nc.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
            let reason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
            let route = note.userInfo?[AVAudioSessionRouteChangePreviousRouteKey] as? AVAudioSessionRouteDescription
            let headphones = route?.outputs.contains {
                [.headphones, .bluetoothA2DP, .bluetoothLE, .bluetoothHFP].contains($0.portType)
            } ?? false
            MainActor.assumeIsolated { self?.handleRouteChange(reason: reason, headphones: headphones) }
        })
        tokens.append(nc.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.lastRoutePreference = nil
                self?.onMediaServicesReset?()
            }
        })
    }

    nonisolated func callObserver(_ callObserver: CXCallObserver, callChanged call: CXCall) {
        MainActor.assumeIsolated {
            if interruptionBeganAt != nil { interruptionHadCall = true }
        }
    }

    func cancelActivation() {
        activationTask?.cancel()
        activationTask = nil
    }

    func activate() {
        guard activationTask == nil else { return }
        do {
            try activateSession()
        } catch {
            PlaybackLog.logger.error("Audio session activation failed: \(error.localizedDescription)")
            activationTask = Task { [weak self] in
                for attempt in 1...3 {
                    do { try await Task.sleep(for: .milliseconds(300)) } catch { return }
                    guard let self, !Task.isCancelled else { return }
                    do {
                        try self.activateSession()
                        self.activationTask = nil
                        self.onActivationRetried?()
                        return
                    } catch {
                        PlaybackLog.logger.error("Audio session retry \(attempt) failed: \(error.localizedDescription)")
                        if attempt == 3 {
                            self.activationTask = nil
                            self.onActivationFailed?("Couldn’t activate playback audio. \(error.localizedDescription)")
                        }
                    }
                }
            }
        }
    }

    func updateRoutePreference() {
        let interrupt = !(keepsPlayingOnRouteDisconnect?() ?? false)
        guard interrupt != lastRoutePreference else { return }
        do {
            try session.setPrefersInterruptionOnRouteDisconnect(interrupt)
            lastRoutePreference = interrupt
        } catch {
            PlaybackLog.logger.error("Audio route preference failed: \(error.localizedDescription)")
            onActivationFailed?("Couldn’t update playback on headphone disconnect. \(error.localizedDescription)")
        }
    }

    private func activateSession() throws {
        if !isCapturing {
            try session.setCategory(.playback, mode: .default, options: [])
        }
        try session.setActive(true)
    }

    private func handleInterruption(type: UInt?, options: UInt?, reason: AVAudioSession.InterruptionReason?) {
        guard let type, let kind = AVAudioSession.InterruptionType(rawValue: type) else { return }
        switch kind {
        case .began:
            lastInterruptionReason = reason
            interruptionBeganAt = ProcessInfo.processInfo.systemUptime
            interruptionHadCall = hasActiveCall
            onInterruptionBegan?(reason == .routeDisconnected)
        case .ended:
            let effectiveReason = reason ?? lastInterruptionReason
            lastInterruptionReason = nil
            let opts = AVAudioSession.InterruptionOptions(rawValue: options ?? 0)
            let elapsed = interruptionBeganAt.map { ProcessInfo.processInfo.systemUptime - $0 }
            interruptionBeganAt = nil
            let routeDisconnected = effectiveReason == .routeDisconnected
            let softInterruption = effectiveReason == nil || effectiveReason == .default
            // AVAudioSession reports phone calls as a generic interruption.
            let mayResumeWithoutHint = (elapsed ?? .infinity) < 30
                && softInterruption && !interruptionHadCall && !hasActiveCall
            let shouldResume = effectiveReason != .appWasSuspended
                && (opts.contains(.shouldResume) || mayResumeWithoutHint)
            interruptionHadCall = false
            onInterruptionEnded?(shouldResume, routeDisconnected)
        @unknown default:
            break
        }
    }

    private func handleRouteChange(reason: UInt?, headphones: Bool) {
        guard let reason, let why = AVAudioSession.RouteChangeReason(rawValue: reason) else { return }
        switch why {
        case .oldDeviceUnavailable:
            onRouteLost?(headphones)
        case .newDeviceAvailable:
            onNewDeviceAvailable?()
        default:
            break
        }
    }
}
