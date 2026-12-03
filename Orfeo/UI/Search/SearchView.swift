import SwiftUI
import GRDB

struct SearchView: View {
    @Environment(PlayerEngine.self) private var player
    @Environment(LibraryRepository.self) private var library
    @Environment(DownloadManager.self) private var downloads
    @Environment(UIState.self) private var ui: UIState?
    @Environment(HermesService.self) private var hermes: HermesService?

    @State private var query = ""
    @FocusState private var searchFocused: Bool
    @State private var retry = 0
    @State private var suggestions: [String] = []
    @State private var suggestionError = false
    @State private var recentSearches: [String] = []
    @State private var fallbackSession = SearchSession()
    @AppStorage("search_source") private var source: SearchSource = .library

    private var session: SearchSession { ui?.searchSession ?? fallbackSession }
    private var scope: SearchScope {
        get { session.scope(for: source) }
        nonmutating set { session.setScope(newValue, for: source) }
    }
    private var request: SearchSession.Query {
        SearchSession.Query(source: source, text: query.trimmingCharacters(in: .whitespacesAndNewlines),
                            account: AppModel.shared?.accountActivation)
    }
    private var snapshot: SearchSession.Snapshot? {
        session.snapshot(for: source, account: request.account)
    }
    private var committedQuery: String { snapshot?.query.text ?? "" }
    private var searchResults: SearchResults? {
        guard case .library(let results)? = snapshot?.results else { return nil }
        return results
    }

    private struct SearchTaskID: Hashable {
        let query: SearchSession.Query
        let retry: Int
    }

    enum SearchSource: String, CaseIterable, Identifiable {
        case library = "Library"
        case youTube = "YouTube Music"
        var id: String { rawValue }
    }

    enum SearchScope: String, CaseIterable, Identifiable {
        case top = "Top Results"
        case artists = "Artists"
        case albums = "Albums"
        case songs = "Songs"
        case videos = "Videos"
        case playlists = "Playlists"
        var id: String { rawValue }
        var category: YTSearchCategory? { YTSearchCategory(rawValue: rawValue.lowercased()) }

        init(category: YTSearchCategory) {
            self = SearchScope(rawValue: category.rawValue.capitalized) ?? .top
        }
    }

    private struct SearchDwellID: Hashable {
        let query: SearchSession.Query
        let scope: SearchScope
        let hasResults: Bool
    }

    var body: some View {
        let playlistsQuery = library.playlists()
        let matchedPlaylists = matchingPlaylists(playlistsQuery.value)
        let request = self.request
        let snapshot = self.snapshot
        let error = session.error(for: request)
        let loading = !request.text.isEmpty && request != snapshot?.query && error == nil
        let scopeBinding = Binding(get: { scope }, set: { scope = $0 })
        ScrollView {
            SearchFilterBar(source: $source, scope: scopeBinding, showsScopes: !request.text.isEmpty || snapshot != nil)

            if request.text.isEmpty, let snapshot {
                retainedResultsHeader(snapshot.query.text)
            }
            if let error {
                EmptyStateView(title: "Search unavailable", systemImage: "exclamationmark.triangle",
                               message: error, actionTitle: "Try again") { retry &+= 1 }
                    .padding(.top, 32)
            }
            if let snapshot {
                let hasResults = self.hasResults(snapshot.results, playlists: matchedPlaylists)
                searchContent(snapshot, scope: scopeBinding, playlists: matchedPlaylists)
                    .opacity(loading ? 0.45 : 1)
                    .allowsHitTesting(!loading)
                    .accessibilityHidden(loading)
                    .overlay(alignment: .topTrailing) {
                        if loading {
                            ProgressView()
                                .accessibilityLabel("Searching")
                                .padding(.horizontal, Theme.margin)
                        }
                    }
                    .task(id: SearchDwellID(query: snapshot.query, scope: scope, hasResults: hasResults)) {
                        guard hasResults else { return }
                        do { try await Task.sleep(for: .milliseconds(1500)) } catch { return }
                        guard !Task.isCancelled else { return }
                        addRecentSearch(snapshot.query.text)
                    }
            } else if loading {
                ProgressView()
                    .accessibilityLabel("Searching")
                    .frame(maxWidth: .infinity)
                    .padding(.top, 48)
            } else if request.text.isEmpty {
                emptyQueryView
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .scrollContentBackground(.hidden)
        .background(Theme.background.ignoresSafeArea())
        .navigationTitle("Search")
        .navigationBarTitleDisplayMode(.large)
        .searchable(text: $query, prompt: source == .youTube ? "Search YouTube Music" : "Artists, Albums, Songs and More")
        .searchSuggestions {
            if source == .youTube && searchFocused {
                if suggestionError { Text("Couldn’t load suggestions").foregroundStyle(Theme.secondaryLabel) }
                ForEach(suggestions, id: \.self) { suggestion in
                    Text(suggestion).searchCompletion(suggestion)
                }
            }
        }
        .searchFocused($searchFocused)
        .sensoryFeedback(.selection, trigger: scope)
        .sensoryFeedback(.selection, trigger: source)
        .observing(playlistsQuery)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    Haptics.impact(.light)
                    ui?.startRecognition()
                } label: {
                    Image(systemName: "waveform.circle.fill")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Theme.accent)
                }
                .accessibilityLabel("Recognize Music")
            }
        }
        .onAppear { loadRecentSearches() }
        .onChange(of: source, initial: true) { _, source in session.sourceChanged(to: source) }
        .onChange(of: searchFocused) { _, focused in
            if focused, query.isEmpty, let snapshot { query = snapshot.query.text }
        }
        .task(id: searchFocused && source == .youTube ? request : nil) {
            suggestions = []
            suggestionError = false
            guard searchFocused, source == .youTube, !request.text.isEmpty else { return }
            do {
                try await Task.sleep(for: .milliseconds(150))
                let found = try await YouTubeMusic.shared.suggestions(request.text)
                guard !Task.isCancelled else { return }
                var seen = Set<String>()
                suggestions = found.filter { seen.insert($0).inserted }
            } catch {
                guard !Task.isCancelled else { return }
                Log.api.warning("YouTube suggestions failed: \(error.localizedDescription)")
                suggestionError = true
            }
        }
        .task(id: SearchTaskID(query: request, retry: retry)) {
            await session.search(request, library: library)
        }
    }

    private func retainedResultsHeader(_ text: String) -> some View {
        HStack {
            Text("Results for “\(text)”")
                .font(.kmSectionTitle)
                .foregroundStyle(Theme.label)
            Spacer()
            Button("Clear") { session.clear(source) }
                .buttonStyle(.glass)
                .controlSize(.small)
                .accessibilityLabel("Clear search results")
        }
        .padding(.horizontal, Theme.margin)
        .padding(.top, 16)
    }

    @ViewBuilder
    private func searchContent(_ snapshot: SearchSession.Snapshot, scope: Binding<SearchScope>,
                               playlists: [Playlist]) -> some View {
        switch snapshot.results {
        case .youTube:
            YouTubeSearchResultsView(session: session, account: snapshot.query.account, scope: scope,
                                     onSelectResult: { addRecentSearch(snapshot.query.text) },
                                     onCorrection: { query = $0 })
        case .library(let results):
            if isEmpty(results, playlists: playlists) {
                VStack(spacing: 24) {
                    EmptyStateView(title: "No Results", systemImage: "magnifyingglass",
                                   message: "No results found for “\(snapshot.query.text)”")
                    if hermes?.settings.isConfigured == true {
                        askKnightButton(query: snapshot.query.text)
                    }
                }
                .padding(.top, 80)
            } else {
                resultsView(results: results, playlists: playlists)
            }
        }
    }

    private func hasResults(_ results: SearchSession.Results, playlists: [Playlist]) -> Bool {
        switch results {
        case .library(let results): !isEmpty(results, playlists: playlists)
        case .youTube(let results, _):
            if let category = scope.category {
                !results.items(for: category).isEmpty
            } else {
                !results.isEmpty
            }
        }
    }

    // MARK: - Empty Query State

    @ViewBuilder
    private var emptyQueryView: some View {
        VStack(alignment: .leading, spacing: 28) {
            Button {
                Haptics.impact(.medium)
                ui?.startRecognition()
            } label: {
                HStack(spacing: 14) {
                    ZStack {
                        Circle()
                            .fill(Theme.accent)
                            .frame(width: 44, height: 44)
                        Image(systemName: "waveform.circle.fill")
                            .font(.system(size: 20, weight: .bold))
                            .foregroundStyle(.white)
                    }

                    VStack(alignment: .leading, spacing: 2) {
                        Text("Identify What’s Playing")
                            .font(.kmRowTitle.weight(.semibold))
                            .foregroundStyle(Theme.label)
                        Text("Tap to recognize songs around you")
                            .font(.kmRowSubtitle)
                            .foregroundStyle(Theme.secondaryLabel)
                    }

                    Spacer()

                    Image(systemName: "chevron.right")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.tertiaryLabel)
                }
                .padding(14)
                .background(Color(uiColor: .systemGray6).opacity(0.6))
                .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))
                .padding(.horizontal, Theme.margin)
            }
            .buttonStyle(.plain)

            if !recentSearches.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text("Recently Searched")
                            .font(.kmSectionTitle)
                            .foregroundStyle(Theme.label)
                        Spacer()
                        Button("Clear") {
                            clearRecentSearches()
                        }
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(Theme.accent)
                    }
                    .padding(.horizontal, Theme.margin)

                    VStack(spacing: 0) {
                        ForEach(recentSearches, id: \.self) { term in
                            Button {
                                Haptics.selection()
                                query = term
                            } label: {
                                HStack(spacing: 12) {
                                    Image(systemName: "clock.arrow.circlepath")
                                        .font(.system(size: 16))
                                        .foregroundStyle(Theme.secondaryLabel)
                                    Text(term)
                                        .font(.kmRowTitle)
                                        .foregroundStyle(Theme.label)
                                        .lineLimit(1)
                                    Spacer()
                                    Image(systemName: "arrow.up.left")
                                        .font(.system(size: 13, weight: .semibold))
                                        .foregroundStyle(Theme.tertiaryLabel)
                                }
                                .padding(.vertical, 10)
                                .padding(.horizontal, Theme.margin)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .contextMenu {
                                Button(role: .destructive) {
                                    removeRecentSearch(term)
                                } label: {
                                    Label("Remove", systemImage: "trash")
                                }
                            }

                            Divider().padding(.leading, Theme.margin + 28)
                        }
                    }
                }
            }

            if source == .youTube {
                YouTubeSearchBrowseView()
            } else {
                GenreBrowseGrid()
            }
        }
        .padding(.vertical, 16)
    }

    // MARK: - Results View

    private func isEmpty(_ results: SearchResults, playlists: [Playlist]) -> Bool {
        switch scope {
        case .top: results.isEmpty && playlists.isEmpty
        case .artists: results.artists.isEmpty
        case .albums: results.albums.isEmpty
        case .songs, .videos: results.songs.isEmpty
        case .playlists: playlists.isEmpty
        }
    }

    private func matchingPlaylists(_ all: [Playlist]) -> [Playlist] {
        let q = committedQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return [] }
        return all.filter { $0.name.localizedCaseInsensitiveContains(q) }
    }

    @ViewBuilder
    private func resultsView(results: SearchResults, playlists: [Playlist]) -> some View {
        LazyVStack(alignment: .leading, spacing: 28) {
            switch scope {
            case .top:
                if let hit = topHit {
                    topHitSection(hit)
                }
                if !displayArtists.isEmpty {
                    artistsSection(displayArtists)
                }
                if !displayAlbums.isEmpty {
                    albumsSection(displayAlbums)
                }
                if !results.songs.isEmpty {
                    songsSection(Array(results.songs.prefix(10)), title: "Songs", showsMore: results.songs.count > 10)
                }
                if !playlists.isEmpty {
                    playlistsList(Array(playlists.prefix(5)))
                }
            case .artists:
                artistsList(results.artists)
            case .albums:
                albumsGrid(results.albums)
            case .songs, .videos:
                songsSection(results.songs, title: nil, showsMore: false)
            case .playlists:
                playlistsList(playlists)
            }

            if hermes?.settings.isConfigured == true {
                let currentQuery = committedQuery.isEmpty ? query.trimmingCharacters(in: .whitespacesAndNewlines) : committedQuery
                askKnightButton(query: currentQuery)
            }
        }
        .padding(.vertical, 16)
        .animation(.smooth(duration: 0.2), value: scope)
    }

    // MARK: - Scoped Lists

    @ViewBuilder
    private func artistsList(_ artists: [Artist]) -> some View {
        VStack(spacing: 0) {
            ForEach(artists) { artist in
                NavigationLink(value: Route.artist(artist.id)) {
                    ArtistRow(artist: artist)
                        .padding(.horizontal, Theme.margin)
                        .padding(.vertical, 6)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .simultaneousGesture(TapGesture().onEnded { addRecentSearch(committedQuery) })
                Divider().padding(.leading, Theme.margin + 68)
            }
        }
    }

    @ViewBuilder
    private func albumsGrid(_ albums: [Album]) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 150, maximum: 210), spacing: 16)], spacing: 20) {
            ForEach(albums) { album in
                NavigationLink(value: Route.album(album.id)) {
                    AlbumTile(album: album)
                }
                .buttonStyle(.plain)
                .contextMenu { AlbumContextMenu(album: album) }
                .simultaneousGesture(TapGesture().onEnded { addRecentSearch(committedQuery) })
            }
        }
        .padding(.horizontal, Theme.margin)
    }

    @ViewBuilder
    private func playlistsList(_ playlists: [Playlist]) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if scope == .top {
                SectionHeader(title: "Playlists", action: { scope = .playlists })
                    .padding(.horizontal, Theme.margin)
                    .padding(.bottom, 6)
            }
            ForEach(playlists) { playlist in
                NavigationLink(value: Route.playlist(playlist.id)) {
                    PlaylistRow(
                        name: playlist.name,
                        coverArts: [playlist.coverArt],
                        songCount: playlist.songCount ?? 0,
                        duration: TimeInterval(playlist.duration ?? 0)
                    )
                    .padding(.horizontal, Theme.margin)
                    .padding(.vertical, 4)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .simultaneousGesture(TapGesture().onEnded { addRecentSearch(committedQuery) })
            }
        }
    }

    // MARK: - Top Hit Logic

    private enum TopHit {
        case artist(Artist)
        case album(Album)
    }

    private var topHit: TopHit? {
        guard let results = searchResults, !results.isEmpty else { return nil }
        let q = committedQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return nil }

        if let artist = results.artists.first(where: { $0.name.lowercased() == q }) {
            return .artist(artist)
        }
        if let album = results.albums.first(where: { $0.name.lowercased() == q }) {
            return .album(album)
        }

        let artistPrefix = results.artists.first(where: { $0.name.lowercased().hasPrefix(q) })
        let albumPrefix = results.albums.first(where: { $0.name.lowercased().hasPrefix(q) })

        if let artistPrefix, let albumPrefix {
            let artistDiff = artistPrefix.name.count - q.count
            let albumDiff = albumPrefix.name.count - q.count
            return artistDiff <= albumDiff ? .artist(artistPrefix) : .album(albumPrefix)
        } else if let artistPrefix {
            return .artist(artistPrefix)
        } else if let albumPrefix {
            return .album(albumPrefix)
        }

        if let artist = results.artists.first, results.albums.isEmpty {
            return .artist(artist)
        }
        if let album = results.albums.first, results.artists.isEmpty {
            return .album(album)
        }
        if let artist = results.artists.first, let album = results.albums.first {
            if artist.name.lowercased().contains(q) && !album.name.lowercased().contains(q) {
                return .artist(artist)
            } else if album.name.lowercased().contains(q) && !artist.name.lowercased().contains(q) {
                return .album(album)
            } else if artist.name.lowercased().contains(q) {
                return .artist(artist)
            }
        }

        return nil
    }

    private var displayArtists: [Artist] {
        guard let results = searchResults else { return [] }
        if case .artist(let topArtist) = topHit {
            return Array(results.artists.filter { $0.id != topArtist.id }.prefix(8))
        }
        return Array(results.artists.prefix(8))
    }

    private var displayAlbums: [Album] {
        guard let results = searchResults else { return [] }
        if case .album(let topAlbum) = topHit {
            return results.albums.filter { $0.id != topAlbum.id }
        }
        return results.albums
    }

    // MARK: - Top Hit Section

    @ViewBuilder
    private func topHitSection(_ hit: TopHit) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionHeader(title: "Top Result")
                .padding(.horizontal, Theme.margin)

            switch hit {
            case .artist(let artist):
                NavigationLink(value: Route.artist(artist.id)) {
                    HStack(spacing: 16) {
                        ArtworkView(coverArt: artist.coverArt, pointSize: 80, isCircle: true)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(artist.name)
                                .font(.system(size: 20, weight: .bold))
                                .foregroundStyle(Theme.label)
                                .lineLimit(2)
                            Text("Artist")
                                .font(.kmRowSubtitle)
                                .foregroundStyle(Theme.secondaryLabel)
                            if let count = artist.albumCount, count > 0 {
                                Text(KMFormat.albumCount(count))
                                    .font(.kmTileSubtitle)
                                    .foregroundStyle(Theme.tertiaryLabel)
                            }
                        }
                        Spacer()
                        Image(systemName: "chevron.right")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(Theme.tertiaryLabel)
                    }
                    .padding(14)
                    .background(Color(uiColor: .systemGray6).opacity(0.6))
                    .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))
                    .padding(.horizontal, Theme.margin)
                }
                .buttonStyle(.plain)
                .simultaneousGesture(TapGesture().onEnded {
                    addRecentSearch(committedQuery)
                })

            case .album(let album):
                NavigationLink(value: Route.album(album.id)) {
                    HStack(spacing: 16) {
                        ArtworkView(coverArt: album.coverArt, pointSize: 80, cornerRadius: Theme.Radius.tile)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(album.name)
                                .font(.system(size: 20, weight: .bold))
                                .foregroundStyle(Theme.label)
                                .lineLimit(2)
                            if let artist = album.artist {
                                Text(artist)
                                    .font(.kmRowSubtitle)
                                    .foregroundStyle(Theme.secondaryLabel)
                                    .lineLimit(1)
                            }
                            Text("Album" + (album.year.map { " • \($0)" } ?? ""))
                                .font(.kmTileSubtitle)
                                .foregroundStyle(Theme.tertiaryLabel)
                        }
                        Spacer()
                        Image(systemName: "chevron.right")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(Theme.tertiaryLabel)
                    }
                    .padding(14)
                    .background(Color(uiColor: .systemGray6).opacity(0.6))
                    .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))
                    .padding(.horizontal, Theme.margin)
                }
                .buttonStyle(.plain)
                .contextMenu {
                    AlbumContextMenu(album: album)
                }
                .simultaneousGesture(TapGesture().onEnded {
                    addRecentSearch(committedQuery)
                })
            }
        }
    }

    // MARK: - Artists Section

    @ViewBuilder
    private func artistsSection(_ artists: [Artist]) -> some View {
        ShelfSection(title: "Artists", items: artists) { artist in
            NavigationLink(value: Route.artist(artist.id)) {
                AlbumTile(coverArt: artist.coverArt, title: artist.name, subtitle: "Artist", isCircle: true)
            }
            .buttonStyle(.plain)
            .simultaneousGesture(TapGesture().onEnded {
                addRecentSearch(committedQuery)
            })
        }
        .scrollClipDisabled()
    }

    // MARK: - Albums Section

    @ViewBuilder
    private func albumsSection(_ albums: [Album]) -> some View {
        ShelfSection(title: "Albums", items: albums) { album in
            NavigationLink(value: Route.album(album.id)) {
                AlbumTile(album: album)
            }
            .buttonStyle(.plain)
            .contextMenu {
                AlbumContextMenu(album: album)
            }
            .simultaneousGesture(TapGesture().onEnded {
                addRecentSearch(committedQuery)
            })
        }
        .scrollClipDisabled()
    }

    // MARK: - Songs Section

    @ViewBuilder
    private func songsSection(_ songs: [Song], title: String?, showsMore: Bool) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if let title {
                SectionHeader(title: title, action: showsMore ? { scope = .songs } : nil)
                    .padding(.horizontal, Theme.margin)
                    .padding(.bottom, 6)
            }

            ForEach(Array(songs.enumerated()), id: \.element.id) { index, song in
                Button {
                    Haptics.impact(.medium)
                    player.play(songs, startAt: index, shuffle: false)
                    addRecentSearch(committedQuery)
                } label: {
                    SongRow(
                        song: song,
                        showsArtwork: true,
                        isPlaying: player.currentSong?.id == song.id,
                        isPaused: !player.isPlaying,
                        isDownloaded: downloads.isDownloaded(song.id)
                    ) {
                        SongActionsMenu(song: song)
                    }
                    .padding(.vertical, 6)
                    .padding(.horizontal, Theme.margin)
                }
                .buttonStyle(.plain)
                .contextMenu {
                    SongActionsMenu(song: song)
                }

                if index < songs.count - 1 {
                    Divider().padding(.leading, 76)
                }
            }
        }
    }

    // MARK: - Recent Searches Persistence

    private func loadRecentSearches() {
        recentSearches = UserDefaults.standard.stringArray(forKey: "recent_searches") ?? []
    }

    private func addRecentSearch(_ term: String) {
        let trimmed = term.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        var current = recentSearches.filter { $0.caseInsensitiveCompare(trimmed) != .orderedSame }
        current.insert(trimmed, at: 0)
        if current.count > 10 {
            current = Array(current.prefix(10))
        }
        recentSearches = current
        UserDefaults.standard.set(current, forKey: "recent_searches")
    }

    private func removeRecentSearch(_ term: String) {
        recentSearches.removeAll { $0 == term }
        UserDefaults.standard.set(recentSearches, forKey: "recent_searches")
    }

    private func clearRecentSearches() {
        recentSearches = []
        UserDefaults.standard.removeObject(forKey: "recent_searches")
    }

    // MARK: - Ask Knight

    @ViewBuilder
    private func askKnightButton(query: String) -> some View {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty {
            Button {
                Haptics.impact(.medium)
                addRecentSearch(trimmed)
                ui?.askKnight("Add \(trimmed) to my library")
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "sparkles")
                        .font(.system(size: 16, weight: .semibold))
                    Text("Ask Knight to add \u{201C}\(trimmed)\u{201D}")
                        .font(.system(size: 16, weight: .semibold))
                        .lineLimit(1)
                }
                .foregroundStyle(Theme.accent)
                .frame(maxWidth: .infinity)
                .frame(height: 50)
            }
            .buttonStyle(.glass)
            .tint(Theme.accent)
            .padding(.horizontal, Theme.margin)
        }
    }
}
