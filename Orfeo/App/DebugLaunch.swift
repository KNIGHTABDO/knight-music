import Foundation
import GRDB
import SwiftUI

/// Screenshot mode for CI (scripts/screens.sh): `-KMDemo YES -KMScreen <name>`.
/// Logs into demo.navidrome.org, waits for the first sync and exposes the requested screen. Inert in normal launches.
enum DebugLaunch {
    /// CI screenshots only (`-KMDemo YES -KMAppearance light|dark`): shoot both appearances whatever the Look says.
    static let appearanceOverride: ColorScheme? = {
        let d = UserDefaults.standard
        guard d.bool(forKey: "KMDemo") else { return nil }
        switch d.string(forKey: "KMAppearance") {
        case "light": return .light
        case "dark": return .dark
        default: return nil
        }
    }()

    static var isDemo: Bool { UserDefaults.standard.bool(forKey: "KMDemo") }
    static var screen: String? { UserDefaults.standard.string(forKey: "KMScreen") }
    static let demoServer = URL(string: "https://demo.navidrome.org")!
    static let demoUser = "demo"
    static let demoPassword = "demo"

    /// Returns true if it handled startup (login + sync), so the caller skips its normal refresh.
    @MainActor @discardableResult
    static func applyIfNeeded(_ app: AppModel) async -> Bool {
        guard isDemo else { return false }
        app.debugScreen = screen
        if app.activeAccount == nil {
            do {
                try await app.login(name: "Navidrome Demo", addresses: [demoServer], username: demoUser, password: demoPassword)
            } catch {
                Log.app.error("demo login failed: \(error)")
                return true
            }
        } else {
            await app.refresh()
        }
        await app.waitForSync()
        return true
    }

    /// Screenshot routing: applies the requested `-KMScreen <name>` once after sync is complete.
    @MainActor
    static func applyRouting(
        screen: String,
        app: AppModel,
        ui: UIState,
        nav: TabNavigationModel,
        isRegular: Bool
    ) async {
        switch screen {
        case "home":
            ui.selectedTab = .home
        case "home-live":
            // Home with a song playing, so the living background shows real cover colors (and moves).
            ui.selectedTab = .home
            if let database = app.database,
               let songs = try? await database.pool.read({ db -> [Song] in
                   guard let album = try LibraryQueries.albums(db, sort: .name, search: "", limit: 1).first else { return [] }
                   return try LibraryQueries.album(db, id: album.id).songs
               }), !songs.isEmpty {
                app.player.play(songs, startAt: 0, shuffle: false)
            }
        case "search":
            ui.selectedTab = .search
        case "discover":
            if isRegular {
                ui.selectedTab = .section(.youTubeDiscover)
            } else {
                ui.selectedTab = .library
                nav.library.append(Route.youTubeDiscover)
            }
        case "artists":
            if isRegular {
                ui.selectedTab = .section(.artists)
            } else {
                ui.selectedTab = .library
                nav.library.append(Route.artists)
            }
        case "albums":
            if isRegular {
                ui.selectedTab = .section(.albums)
            } else {
                ui.selectedTab = .library
                nav.library.append(Route.albums)
            }
        case "songs":
            if isRegular {
                ui.selectedTab = .section(.songs)
            } else {
                ui.selectedTab = .library
                nav.library.append(Route.songs)
            }
        case "playlists":
            if isRegular {
                ui.selectedTab = .section(.playlists)
            } else {
                ui.selectedTab = .library
                nav.library.append(Route.playlists)
            }
        case "album":
            if let database = app.database {
                let firstAlbum = try? await database.pool.read { db in
                    try LibraryQueries.albums(db, sort: .name, search: "", limit: 1).first
                }
                if let firstAlbum {
                    if isRegular {
                        ui.selectedTab = .section(.albums)
                        nav.albums.append(Route.album(firstAlbum.id))
                    } else {
                        ui.selectedTab = .library
                        nav.library.append(Route.album(firstAlbum.id))
                    }
                }
            }
        case "artist":
            if let database = app.database {
                let firstArtist = try? await database.pool.read { db in
                    try LibraryQueries.artists(db, search: "").first
                }
                if let firstArtist {
                    if isRegular {
                        ui.selectedTab = .section(.artists)
                        nav.artists.append(Route.artist(firstArtist.id))
                    } else {
                        ui.selectedTab = .library
                        nav.library.append(Route.artist(firstArtist.id))
                    }
                }
            }
        case "player", "lyrics", "queue":
            if let database = app.database {
                let albumContent = try? await database.pool.read { db -> AlbumContent? in
                    guard let firstAlbum = try LibraryQueries.albums(db, sort: .name, search: "", limit: 1).first else { return nil }
                    return try LibraryQueries.album(db, id: firstAlbum.id)
                }
                if let songs = albumContent?.songs, !songs.isEmpty {
                    app.player.play(songs, startAt: 0, shuffle: false)
                    app.player.pause()
                    switch screen {
                    case "player":
                        ui.playerPanel = .artwork
                    case "lyrics":
                        ui.playerPanel = .lyrics
                    case "queue":
                        ui.playerPanel = .queue
                    default:
                        break
                    }
                    try? await Task.sleep(nanoseconds: 200_000_000)
                    ui.isPlayerPresented = true
                }
            }
        case "recognize":
            ui.startRecognition()
        case "recognized":
            // Use the history entry point: unsigned simulators cannot share the broadcast mailbox's App Group.
            let track = RecognizedTrack(id: "demo", title: "New Person, Same Old Mistakes", artist: "Tame Impala", album: "Currents")
            RecognizedTracksStore.shared.add(track)
            ui.openRecognition(track)
        case "identified":
            if RecognizedTracksStore.shared.tracks.isEmpty, let database = app.database,
               let song = try? await database.pool.read({ db in try Song.fetchOne(db) }) {
                RecognizedTracksStore.shared.add(RecognizedTrack(
                    id: song.id, title: song.title, artist: song.artist ?? "Unknown Artist", album: song.album,
                    artworkURL: song.coverArt.flatMap { app.client?.coverArtURL(id: $0, size: 120) }
                ))
            }
            if isRegular {
                ui.selectedTab = .section(.identifiedSongs)
            } else {
                ui.selectedTab = .library
                nav.library.append(Route.identifiedSongs)
            }
        case "playlist-picker":
            if let database = app.database,
               let song = try? await database.pool.read({ db in try Song.fetchOne(db) }) {
                ui.playlistPicker = PlaylistPickerRequest(songs: [song])
            }
        case "settings":
            ui.selectedTab = .settings
        case "customize", "icons":
            ui.selectedTab = .settings
            nav.settings.append(Route.customize)
            if screen == "icons" { nav.settings.append(Route.appIcons) }
        case "server":
            // SettingsView is a stub; if it exposes a server status page push it, else just settings
            ui.selectedTab = .settings
        case "downloads":
            if isRegular {
                ui.selectedTab = .section(.songList(.downloaded))
            } else {
                ui.selectedTab = .library
                nav.library.append(Route.songList(.downloaded))
            }
        case "streamora":
            DuetCoordinator.shared.switchTo(.movies, animated: false)
        case "duet-pill":
            DuetCoordinator.shared.request(.movies, confirm: true)
        case "duet":
            ui.selectedTab = .settings
            nav.settings.append(Route.duet)
        case "onboarding":
            // Handled in RootView by presenting LoginView regardless of session
            break
        case "library-hub":
            ui.selectedTab = isRegular ? .home : .library
        case "genres":
            show(.genres, ui: ui, nav: nav, isRegular: isRegular)
        case "radio":
            show(.radioStations, ui: ui, nav: nav, isRegular: isRegular)
        case "replay":
            show(.replay, ui: ui, nav: nav, isRegular: isRegular)
        case "favorite-artists":
            show(.favoriteArtists, ui: ui, nav: nav, isRegular: isRegular)
        case "recent-albums":
            show(.albumList(.recentlyAdded), ui: ui, nav: nav, isRegular: isRegular)
        case "favorite-songs":
            show(.songList(.favorites), ui: ui, nav: nav, isRegular: isRegular)
        case "playlist":
            if let playlist = try? await app.database?.pool.read({ db in try LibraryQueries.playlists(db).first }) {
                show(.playlist(playlist.id), ui: ui, nav: nav, isRegular: isRegular)
            }
        case "genre":
            if let genre = try? await app.database?.pool.read({ db in try LibraryQueries.genres(db).first }) {
                show(.genre(genre.value), ui: ui, nav: nav, isRegular: isRegular)
            }
        case "song-info":
            if let song = try? await app.database?.pool.read({ db in try Song.fetchOne(db) }) {
                ui.songInfo = song
            }
        default:
            break
        }
    }

    /// Pushes a route where a user would find it: its sidebar section on iPad (or Home when it has none),
    /// the Library tab on iPhone.
    @MainActor
    private static func show(_ route: Route, ui: UIState, nav: TabNavigationModel, isRegular: Bool) {
        if isRegular {
            if MainTabsView.libraryItems.contains(where: { $0.route == route }) {
                ui.selectedTab = .section(route)
            } else {
                ui.selectedTab = .home
                nav.home.append(route)
            }
        } else {
            ui.selectedTab = .library
            nav.library.append(route)
        }
    }
}

