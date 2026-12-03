import SwiftUI

/// Settings › Background: the living cover-color background, where it shows and how it moves.
struct BackgroundSettingsView: View {
    @Bindable private var settings = LivingBackgroundSettings.shared
    @Environment(PlayerEngine.self) private var player

    var body: some View {
        Form {
            Section {
                preview
                    .listRowInsets(EdgeInsets())
                Toggle("Living Background", isOn: $settings.enabled)
                    .tint(Theme.accent)
            } footer: {
                Text("Soft colors from the playing cover drift and breathe behind the app. It stays still while music is paused, in Low Power Mode and with Reduce Motion.")
            }

            if settings.enabled {
                Section("Look") {
                    Picker("Intensity", selection: $settings.intensity) {
                        ForEach(LivingBackgroundSettings.Intensity.allCases) { Text($0.title).tag($0) }
                    }
                    Picker("Speed", selection: $settings.speed) {
                        ForEach(LivingBackgroundSettings.Speed.allCases) { Text($0.title).tag($0) }
                    }
                    Toggle("Follow Light Appearance", isOn: $settings.followsLightAppearance)
                        .tint(Theme.accent)
                }

                Section {
                    ForEach(LivingBackgroundSettings.Screen.allCases) { screen in
                        Toggle(isOn: Binding(get: { settings.screens.contains(screen) },
                                             set: { settings.set(screen, $0) })) {
                            Label(screen.title, systemImage: screen.systemImage)
                        }
                        .tint(Theme.accent)
                    }
                } header: {
                    Text("Show On")
                } footer: {
                    Text("Albums use their own cover. Home and Search follow the song that is playing.")
                }
            }
        }
        .navigationTitle("Background")
        .navigationBarTitleDisplayMode(.inline)
        .animation(.easeInOut(duration: 0.25), value: settings.enabled)
    }

    private var preview: some View {
        ZStack {
            if settings.enabled {
                LivingBackground(source: .nowPlaying)
            } else {
                Theme.background
            }
            Text(player.currentSong?.title ?? "Play a song to see its colors")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.primary)
                .padding(.horizontal, 16)
        }
        .frame(height: 160)
        .clipped()
        .accessibilityHidden(true)
    }
}
