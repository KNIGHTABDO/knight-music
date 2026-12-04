import SwiftUI

/// The living cover-color background: a breathing mesh of the cover's 5 colors with a vignette and grain.
/// Content only (it sits behind rows and cards); glass controls stay real glass on top.
/// Animates at up to 30 fps while music plays; freezes to one still frame with Reduce Motion,
/// Low Power Mode, in the background, behind the full player, or while paused.
struct LivingBackground: View {
    enum Source: Equatable {
        case nowPlaying
        case cover(albumId: String?, coverArt: String?)
    }

    var source: Source = .nowPlaying
    /// The full player is always dark, whatever the system appearance.
    var forceDark = false
    /// Set by the player itself; other screens freeze while the full player covers them.
    var isPlayerSurface = false

    @Environment(PlayerEngine.self) private var player
    @Environment(UIState.self) private var ui: UIState?
    @Environment(\.colorScheme) private var colorScheme
    @MusicVisualActivity private var isVisuallyActive
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var settings: LivingBackgroundSettings { .shared }
    private var lowPower: LowPowerMonitor { .shared }

    @State private var from: CoverPalette?
    @State private var to: CoverPalette?
    @State private var fadeStart = Date.distantPast
    @State private var fading = false

    private static let fade: Double = 1.6
    /// CI screenshots (`-KMDemo YES -KMAnimateBackground YES`): keep moving even if the simulator can't play audio.
    private static let demoAlwaysAnimate = UserDefaults.standard.bool(forKey: "KMDemo")
        && UserDefaults.standard.bool(forKey: "KMAnimateBackground")

    var body: some View {
        let light = !forceDark && colorScheme == .light
        let target = to ?? CoverPalette.cached(key: paletteKey) ?? .fallback
        let toColors = LivingField.adjust(target, intensity: settings.intensity, light: light)
        let fromColors = from.map { LivingField.adjust($0, intensity: settings.intensity, light: light) }
        // Content screens carry red accent text and rows over the field, so they get a darker field than the player.
        let dim = light ? 1.0 : settings.intensity.dim * (isPlayerSurface ? 1 : 0.8)
        let look = LivingField.Look(dim: Float(dim), breath: reduceMotion ? 0 : 1)
        let speed = settings.speed.multiplier

        GeometryReader { geo in
            let aspect = Float(geo.size.width / max(1, geo.size.height))
            TimelineView(.animation(minimumInterval: 1.0 / 30, paused: isFrozen && !fading)) { timeline in
                let now = timeline.date
                let k = fromColors == nil ? 1 : LivingField.ease(Float(min(1, now.timeIntervalSince(fadeStart) / Self.fade)))
                let colors = fromColors.map { LivingField.mix($0, toColors, k) } ?? toColors
                // Wrap the clock so Float keeps sub-frame precision; 40 matches the recipe's start offset.
                let t = Float((now.timeIntervalSinceReferenceDate * speed).truncatingRemainder(dividingBy: 20_000)) + 40
                let mesh = LivingField.mesh(palette: colors, time: t, aspect: aspect, look: look)
                MeshGradient(width: LivingField.side, height: LivingField.side,
                             points: mesh.points, colors: mesh.colors, smoothsColors: true)
            }
        }
        .overlay { vignette(light: light) }
        .overlay { GrainOverlay(opacity: light ? 0.04 : 0.08) }
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .task(id: paletteKey) { await loadPalette() }
        #if DEBUG
        .onAppear { CPUSampler.start() }
        #endif
    }

    private var isFrozen: Bool {
        !isVisuallyActive || lowPower.isOn || (!player.isPlaying && !Self.demoAlwaysAnimate)
            || (!isPlayerSurface && ui?.isPlayerPresented == true)
    }

    private var songIds: (albumId: String?, coverArt: String?) {
        switch source {
        case .nowPlaying: (player.currentSong?.albumId, player.currentSong?.coverArt)
        case let .cover(albumId, coverArt): (albumId, coverArt)
        }
    }

    private var paletteKey: String? { CoverPalette.key(albumId: songIds.albumId, coverArt: songIds.coverArt) }

    private func vignette(light: Bool) -> some View {
        // Dark only: a white edge wash in light mode is what made the field look grey.
        RadialGradient(colors: [.clear, Color.black.opacity(light ? 0 : 0.32)],
                       center: .center, startRadius: 0, endRadius: 640)
            .ignoresSafeArea()
            .allowsHitTesting(false)
    }

    private func loadPalette() async {
        let ids = songIds
        let next = await CoverPalette.palette(albumId: ids.albumId, coverArt: ids.coverArt)
        guard !Task.isCancelled else { return }
        guard next != to else { return }
        if to == nil {
            // First palette for this view: no fade from the placeholder if it was already cached.
            let shown = CoverPalette.cached(key: paletteKey)
            to = next
            if shown == next { return }
            from = .fallback
        } else {
            from = currentBlend()
            to = next
        }
        fadeStart = .now
        fading = true
        try? await Task.sleep(for: .seconds(Self.fade + 0.1))
        fading = false
    }

    /// What is on screen right now, so a song change mid-fade starts from there (no jump).
    private func currentBlend() -> CoverPalette? {
        guard let to else { return nil }
        guard let from else { return to }
        let k = LivingField.ease(Float(min(1, Date.now.timeIntervalSince(fadeStart) / Self.fade)))
        return CoverPalette(colors: LivingField.mix(from.colors, to.colors, k))
    }
}
