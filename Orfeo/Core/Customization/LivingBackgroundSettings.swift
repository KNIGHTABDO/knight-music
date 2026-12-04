import Foundation
import Observation

/// Settings for the living cover-color background (Settings › Background). Stored in UserDefaults.
@MainActor @Observable
final class LivingBackgroundSettings {
    static let shared = LivingBackgroundSettings()

    enum Intensity: String, CaseIterable, Identifiable, Sendable {
        case subtle, normal, vivid
        var id: String { rawValue }
        var title: String { rawValue.capitalized }
        /// Overall brightness of the field in dark mode.
        var dim: Float {
            switch self {
            case .subtle: 0.72
            case .normal: 0.92
            case .vivid: 1.05
            }
        }
        var saturation: Float {
            switch self {
            case .subtle: 0.85
            case .normal: 1.2
            case .vivid: 1.4
            }
        }
        /// Light mode: lightness of the darkest blob (the rest go up to +0.20). Lower = more color.
        var lightFloor: Double {
            switch self {
            case .subtle: 0.74
            case .normal: 0.66
            case .vivid: 0.60
            }
        }
    }

    enum Speed: String, CaseIterable, Identifiable, Sendable {
        case calm, normal, lively
        var id: String { rawValue }
        var title: String { rawValue.capitalized }
        var multiplier: Double {
            switch self {
            case .calm: 0.55
            case .normal: 1.0
            case .lively: 1.8
            }
        }
    }

    enum Screen: String, CaseIterable, Identifiable, Sendable {
        case player, queue, album, home, search
        var id: String { rawValue }
        var title: String {
            switch self {
            case .player: "Now Playing"
            case .queue: "Queue & Lyrics"
            case .album: "Albums"
            case .home: "Home"
            case .search: "Search"
            }
        }
        var systemImage: String {
            switch self {
            case .player: "play.circle"
            case .queue: "list.bullet"
            case .album: "square.stack"
            case .home: "house"
            case .search: "magnifyingglass"
            }
        }
    }

    var enabled: Bool { didSet { defaults.set(enabled, forKey: Keys.enabled) } }
    var intensity: Intensity { didSet { defaults.set(intensity.rawValue, forKey: Keys.intensity) } }
    var speed: Speed { didSet { defaults.set(speed.rawValue, forKey: Keys.speed) } }
    var screens: Set<Screen> { didSet { defaults.set(screens.map(\.rawValue).sorted(), forKey: Keys.screens) } }
    /// In light appearance: a pale, airy version of the colors instead of forcing the dark look.
    var followsLightAppearance: Bool { didSet { defaults.set(followsLightAppearance, forKey: Keys.followsLight) } }

    func isOn(for screen: Screen) -> Bool { enabled && screens.contains(screen) }

    func set(_ screen: Screen, _ on: Bool) {
        if on { screens.insert(screen) } else { screens.remove(screen) }
    }

    @ObservationIgnored private let defaults = UserDefaults.standard

    private enum Keys {
        static let enabled = "livingBackground.enabled"
        static let intensity = "livingBackground.intensity"
        static let speed = "livingBackground.speed"
        static let screens = "livingBackground.screens"
        static let followsLight = "livingBackground.followsLight"
    }

    private init() {
        let d = UserDefaults.standard
        enabled = d.object(forKey: Keys.enabled) as? Bool ?? true
        intensity = Intensity(rawValue: d.string(forKey: Keys.intensity) ?? "") ?? .normal
        speed = Speed(rawValue: d.string(forKey: Keys.speed) ?? "") ?? .normal
        if let saved = d.stringArray(forKey: Keys.screens) {
            screens = Set(saved.compactMap(Screen.init(rawValue:)))
        } else {
            screens = Set(Screen.allCases)
        }
        followsLightAppearance = d.object(forKey: Keys.followsLight) as? Bool ?? true
    }
}
