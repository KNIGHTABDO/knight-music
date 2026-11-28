import SwiftUI

/// Search results from YouTube Music for the Search tab's "YouTube Music" source.
struct YouTubeSearchResultsView: View {
    let session: SearchSession
    let account: Int?
    @Binding var scope: SearchView.SearchScope
    var onSelectResult: (() -> Void)? = nil

    var body: some View {
        if let snapshot = session.snapshot(for: .youTube, account: account),
           case .youTube(let results, let notice) = snapshot.results {
            LazyVStack(alignment: .leading, spacing: 28) {
                if let notice {
                    Label(notice, systemImage: "info.circle")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.secondaryLabel)
                        .padding(.horizontal, Theme.margin)
                }
                if isScopeEmpty(results) {
                    EmptyStateView(title: emptyStateTitle, systemImage: "magnifyingglass",
                                   message: emptyStateMessage(snapshot.query.text))
                        .padding(.top, 60)
                } else {
                    sections(results)
                }
            }
            .padding(.vertical, 16)
            .animation(.smooth(duration: 0.2), value: scope)
        }
    }

    private var emptyStateTitle: String {
        "No " + (scope == .top ? "Results" : scope.rawValue)
    }

    private func emptyStateMessage(_ query: String) -> String {
        let name = scope == .top ? "results" : scope.rawValue.lowercased()
        return "YouTube Music has no " + name + " for “" + query + "”"
    }

    private func isScopeEmpty(_ results: YTSearchResults) -> Bool {
        switch scope {
        case .top: results.isEmpty
        case .songs: results.songs.isEmpty && results.videos.isEmpty
        case .artists: results.artists.isEmpty
        case .albums: results.albums.isEmpty
        case .playlists: results.playlists.isEmpty
        }
    }

    @ViewBuilder
    private func sections(_ results: YTSearchResults) -> some View {
        switch scope {
        case .top:
            if !results.songs.isEmpty {
                songs(Array(results.songs.prefix(6)), title: "Songs", showsMore: results.songs.count > 6)
            }
            if !results.artists.isEmpty {
                YTShelfView(shelf: YTShelf(title: "Artists", items: results.artists.map(YTItem.artist)), onHeaderTap: {
                    withAnimation(.snappy(duration: 0.25)) { scope = .artists }
                }, onSelectItem: onSelectResult)
            }
            if !results.albums.isEmpty {
                YTShelfView(shelf: YTShelf(title: "Albums", items: results.albums.map(YTItem.album)), onHeaderTap: {
                    withAnimation(.snappy(duration: 0.25)) { scope = .albums }
                }, onSelectItem: onSelectResult)
            }
            if !results.videos.isEmpty {
                YTShelfView(shelf: YTShelf(title: "Videos", items: results.videos.map(YTItem.song)), onHeaderTap: {
                    withAnimation(.snappy(duration: 0.25)) { scope = .songs }
                }, onSelectItem: onSelectResult)
            }
            if !results.playlists.isEmpty {
                YTShelfView(shelf: YTShelf(title: "Playlists", items: results.playlists.map(YTItem.playlist)), onHeaderTap: {
                    withAnimation(.snappy(duration: 0.25)) { scope = .playlists }
                }, onSelectItem: onSelectResult)
            }
        case .songs:
            songs(results.songs + results.videos, title: nil, showsMore: false)
        case .artists:
            VStack(spacing: 0) {
                ForEach(results.artists) { artist in
                    NavigationLink(value: Route.artist(Song.youTubePrefix + artist.browseId)) {
                        ArtistRow(name: artist.name, coverArt: artist.thumbnail, subtitle: artist.subtitle)
                            .padding(.horizontal, Theme.margin)
                            .padding(.vertical, 6)
                    }
                    .buttonStyle(.plain)
                    .simultaneousGesture(TapGesture().onEnded { onSelectResult?() })
                    Divider().padding(.leading, Theme.margin + 68)
                }
            }
        case .albums:
            AdaptiveAlbumGrid(items: results.albums.map(YTItem.album)) { item in
                YTItemTile(item: item)
                    .simultaneousGesture(TapGesture().onEnded { onSelectResult?() })
            }
        case .playlists:
            AdaptiveAlbumGrid(items: results.playlists.map(YTItem.playlist)) { item in
                YTItemTile(item: item)
                    .simultaneousGesture(TapGesture().onEnded { onSelectResult?() })
            }
        }
    }

    private func songs(_ songs: [YTSong], title: String?, showsMore: Bool) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if let title {
                SectionHeader(title: title, action: showsMore ? { scope = .songs } : nil)
                    .padding(.horizontal, Theme.margin)
                    .padding(.bottom, 6)
            }
            YTSongList(songs: songs.map(\.song))
                .simultaneousGesture(TapGesture().onEnded { onSelectResult?() })
        }
    }

}
