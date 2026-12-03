import SwiftUI
import UIKit

/// One home-screen icon. Alternates are `Icon-*` app icon sets in the asset catalog (listed in
/// `ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES`); the gallery shows the matching `IconPreview-*` image.
struct AppIconChoice: Identifiable, Hashable, Sendable {
    enum Unlock: Hashable, Sendable {
        /// Hours of listening (all time, from Replay).
        case hours(Int)
        /// Hidden until found in the icon gallery.
        case secret
    }

    let id: String
    let name: String
    let caption: String
    var unlock: Unlock?

    static let primaryId = "AppIcon"

    /// Value for `setAlternateIconName` (nil = primary icon).
    var alternateName: String? { id == Self.primaryId ? nil : id }
    var previewImage: String { "IconPreview-\(id)" }

    static let all: [AppIconChoice] = [
        AppIconChoice(id: primaryId, name: "Orfeo", caption: "Music and movies, interlocked"),
        AppIconChoice(id: "Icon-OrfeoRed", name: "Orfeo Red", caption: "He looks back for the music"),
        AppIconChoice(id: "Icon-LaurelNotes", name: "Laurel Notes", caption: "A crown made of notes"),
        AppIconChoice(id: "Icon-OrpheusEmber", name: "Ember", caption: "Red on black, a wave of sound"),
        AppIconChoice(id: "Icon-OrpheusGold", name: "Gold Song", caption: "Singing in gold leaf"),
        AppIconChoice(id: "Icon-RedFigure", name: "Red Figure", caption: "Painted on an old Greek vase"),
        AppIconChoice(id: "Icon-TwoFaces", name: "Duet", caption: "Two faces, one lyre"),
        AppIconChoice(id: "Icon-MarbleBeats", name: "Marble Beats", caption: "A statue with headphones"),
        AppIconChoice(id: "Icon-Deco", name: "Deco", caption: "Gold lines on emerald"),
        AppIconChoice(id: "Icon-Ink", name: "Ink", caption: "Black and white woodcut"),
        AppIconChoice(id: "Icon-NeonLyre", name: "Neon Lyre", caption: "Purple glow, all night"),
        AppIconChoice(id: "Icon-Delft", name: "Delft", caption: "Painted blue porcelain"),
        AppIconChoice(id: "Icon-SunsetMarble", name: "Sunset Marble", caption: "A statue at golden hour"),
        AppIconChoice(id: "Icon-Mosaic", name: "Mosaic", caption: "Laid tile by tile"),
        AppIconChoice(id: "Icon-LaurelLyre", name: "Red Lyre", caption: "The lyre in a crown"),
        AppIconChoice(id: "Icon-SoundRing", name: "Sound Ring", caption: "Leaves turn into sound"),
        AppIconChoice(id: "Icon-LaurelNavy", name: "Navy Laurel", caption: "Quiet and classic"),
        AppIconChoice(id: "Icon-LaurelVinyl", name: "Laurel Vinyl", caption: "A record worth a crown"),
        AppIconChoice(id: "Icon-OliveNote", name: "Olive Note", caption: "Olive leaves, one note"),
        AppIconChoice(id: "Icon-BurgundyFoil", name: "Burgundy Foil", caption: "Gold pressed into leather"),
        AppIconChoice(id: "Icon-GlowWreath", name: "Glow Wreath", caption: "Leaves of red light"),
        AppIconChoice(id: "Icon-EmeraldLyre", name: "Emerald Lyre", caption: "Gold on green"),
        AppIconChoice(id: "Icon-LaurelPhones", name: "Laurel Phones", caption: "Crowned in headphones"),
        AppIconChoice(id: "Icon-NeonWreath", name: "Neon Wreath", caption: "Cyan tubes on brick"),
        AppIconChoice(id: "Icon-SunsetWave", name: "Sunset Wave", caption: "A heartbeat in leaves"),
        AppIconChoice(id: "Icon-Golden", name: "Golden Laurel", caption: "For 100 hours of music", unlock: .hours(100)),
        AppIconChoice(id: "Icon-Phantom", name: "Eurydice", caption: "You found her", unlock: .secret)
    ]
}

/// Switches the home-screen icon and remembers found secrets.
@MainActor @Observable
final class AppIconManager {
    static let shared = AppIconManager()

    private(set) var currentId: String = UIApplication.shared.alternateIconName ?? AppIconChoice.primaryId
    var secretFound: Bool = UserDefaults.standard.bool(forKey: "icon.secretFound") {
        didSet { UserDefaults.standard.set(secretFound, forKey: "icon.secretFound") }
    }

    var supportsAlternates: Bool { UIApplication.shared.supportsAlternateIcons }

    func isUnlocked(_ icon: AppIconChoice, listenedHours: Int) -> Bool {
        switch icon.unlock {
        case nil: true
        case .hours(let needed): listenedHours >= needed
        case .secret: secretFound
        }
    }

    func setIcon(_ icon: AppIconChoice) async throws {
        guard icon.id != currentId else { return }
        try await UIApplication.shared.setAlternateIconName(icon.alternateName)
        currentId = icon.id
        UserDefaults.standard.set(icon.id, forKey: Self.chosenKey)
    }

    private static let chosenKey = "icon.chosen"

    /// After a backup restore: pick up a found secret and put back the icon chosen before the reinstall.
    func reload() {
        secretFound = UserDefaults.standard.bool(forKey: "icon.secretFound")
        guard let chosen = UserDefaults.standard.string(forKey: Self.chosenKey), chosen != currentId,
              let icon = AppIconChoice.all.first(where: { $0.id == chosen }) else { return }
        Task {
            do { try await setIcon(icon) } catch { Log.app.error("Restoring the app icon failed: \(error)") }
        }
    }
}
