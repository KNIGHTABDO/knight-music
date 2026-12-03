import Foundation
import Observation

/// Publishes Low Power Mode so animated backgrounds can freeze to a still frame.
@MainActor @Observable
final class LowPowerMonitor {
    static let shared = LowPowerMonitor()

    private(set) var isOn = ProcessInfo.processInfo.isLowPowerModeEnabled
    @ObservationIgnored private var observer: NSObjectProtocol?

    private init() {
        observer = NotificationCenter.default.addObserver(
            forName: .NSProcessInfoPowerStateDidChange, object: nil, queue: .main
        ) { [weak self] _ in
            let on = ProcessInfo.processInfo.isLowPowerModeEnabled
            Task { @MainActor in self?.isOn = on }
        }
    }
}
