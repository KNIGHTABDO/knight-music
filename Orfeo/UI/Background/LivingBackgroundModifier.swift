import SwiftUI

extension View {
    /// Screen background: the living cover colors when Settings › Background has this screen on,
    /// otherwise the plain theme background.
    func livingBackground(_ screen: LivingBackgroundSettings.Screen,
                          source: LivingBackground.Source = .nowPlaying) -> some View {
        modifier(LivingBackgroundModifier(screen: screen, source: source))
    }
}

private struct LivingBackgroundModifier: ViewModifier {
    let screen: LivingBackgroundSettings.Screen
    let source: LivingBackground.Source

    @Environment(PlayerEngine.self) private var player
    @Environment(\.colorScheme) private var colorScheme

    func body(content: Content) -> some View {
        content.background {
            if isActive {
                LivingBackground(source: source)
                    .transition(.opacity)
            } else {
                Theme.background.ignoresSafeArea()
            }
        }
        .animation(.easeInOut(duration: 0.6), value: isActive)
    }

    private var isActive: Bool {
        let settings = LivingBackgroundSettings.shared
        guard settings.isOn(for: screen) else { return false }
        if colorScheme == .light && !settings.followsLightAppearance { return false }
        // Nothing playing: a now-playing background would only show placeholder colors.
        if source == .nowPlaying && player.currentSong == nil { return false }
        return true
    }
}

extension LivingBackgroundSettings {
    /// Whether a screen with its own cover (album page) is painted by the living background.
    @MainActor func paints(_ screen: Screen, colorScheme: ColorScheme) -> Bool {
        isOn(for: screen) && (colorScheme == .dark || followsLightAppearance)
    }
}
