import SwiftUI

struct YouTubeSearchResultsView: View {
    let session: SearchSession
    let account: Int?
    @Binding var scope: SearchView.SearchScope
    var onSelectResult: (() -> Void)? = nil
    let onCorrection: (String) -> Void

    var body: some View {
        if let snapshot = session.snapshot(for: .youTube, account: account),
           case .youTube(let results, let notice) = snapshot.results {
            LazyVStack(alignment: .leading, spacing: 24) {
                if let notice {
                    Label(notice, systemImage: "info.circle")
                        .font(.footnote)
                        .foregroundStyle(Theme.secondaryLabel)
                        .padding(.horizontal, Theme.margin)
                }
                if let correction = results.correction, correction != snapshot.query.text {
                    Button("Did you mean “\(correction)”") { onCorrection(correction) }
                        .buttonStyle(.plain)
                        .foregroundStyle(Theme.accent)
                        .padding(.horizontal, Theme.margin)
                }
                if let category = scope.category {
                    scopedResults(category, results: results, query: snapshot.query)
                } else {
                    topResults(results, query: snapshot.query)
                }
            }
            .padding(.vertical, 16)
        }
    }

    @ViewBuilder
    private func topResults(_ results: YTSearchResults, query: SearchSession.Query) -> some View {
        if let item = results.topResult {
            SectionHeader(title: "Top result").padding(.horizontal, Theme.margin)
            if case .song(let song) = item {
                songRows([song.song])
            } else {
                AdaptiveAlbumGrid(items: [item]) { item in
                    YTItemTile(item: item)
                        .simultaneousGesture(TapGesture().onEnded { onSelectResult?() })
                }
            }
        }
        ForEach(results.order, id: \.self) { category in
            let items = results.topItems(for: category)
            let destination = SearchView.SearchScope(category: category)
            if !items.isEmpty {
                if category == .songs {
                    SectionHeader(title: destination.rawValue, action: { scope = destination })
                        .padding(.horizontal, Theme.margin)
                    songRows(items.prefix(6).compactMap(\.playableSong))
                } else {
                    YTShelfView(shelf: YTShelf(title: destination.rawValue, items: items),
                                onHeaderTap: { scope = destination }, onSelectItem: onSelectResult,
                                songRadio: true)
                }
            }
        }
        ForEach(YTSearchCategory.allCases, id: \.self) { category in
            if results.errors[category] != nil
                || (results.isEmpty && results.pending.isEmpty && !results.completed.contains(category)) {
                categoryControl(category, results: results, query: query)
            }
        }
        if results.isEmpty && results.errors.isEmpty && results.completed.count == YTSearchCategory.allCases.count {
            emptyResults(query.text)
        } else if results.isEmpty && !results.pending.isEmpty {
            ProgressView().padding(.horizontal, Theme.margin).accessibilityLabel("Searching YouTube Music")
        }
    }

    @ViewBuilder
    private func scopedResults(_ category: YTSearchCategory, results: YTSearchResults,
                               query: SearchSession.Query) -> some View {
        let items = results.items(for: category)
        if !items.isEmpty {
            switch category {
            case .songs, .videos:
                songRows(items.compactMap(\.playableSong))
            case .artists:
                LazyVStack(spacing: 0) {
                    ForEach(items) { item in
                        if case .artist(let artist) = item {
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
                }
            case .albums, .playlists:
                AdaptiveAlbumGrid(items: items) { item in
                    YTItemTile(item: item)
                        .simultaneousGesture(TapGesture().onEnded { onSelectResult?() })
                }
            }
        } else if results.completed.contains(category) && results.errors[category] == nil {
            emptyResults(query.text)
        }
        categoryControl(category, results: results, query: query)
    }

    @ViewBuilder
    private func categoryControl(_ category: YTSearchCategory, results: YTSearchResults,
                                 query: SearchSession.Query) -> some View {
        if results.pending.contains(category) {
            ProgressView().padding(.horizontal, Theme.margin).accessibilityLabel("Loading \(category.rawValue)")
        } else if let error = results.errors[category] {
            VStack(alignment: .leading, spacing: 4) {
                Button("Couldn’t load \(category.rawValue) · Retry") {
                    Task { await session.loadCategory(category, query: query) }
                }
                .buttonStyle(.glass)
                Text(error).font(.footnote).foregroundStyle(Theme.secondaryLabel)
            }
            .padding(.horizontal, Theme.margin)
        } else if results.pages[category]?.continuation != nil || !results.completed.contains(category) {
            let title = results.completed.contains(category) ? "Load more \(category.rawValue)" : "Load \(category.rawValue)"
            Button(title) {
                Task { await session.loadCategory(category, query: query) }
            }
            .buttonStyle(.glass)
            .padding(.horizontal, Theme.margin)
        }
    }

    private func emptyResults(_ query: String) -> some View {
        EmptyStateView(title: "No " + (scope == .top ? "Results" : scope.rawValue),
                       systemImage: "magnifyingglass", message: "YouTube Music has no matches for “\(query)”")
            .padding(.top, 60)
    }

    private func songRows(_ songs: [Song]) -> some View {
        YTSongList(songs: songs, songRadio: true, onSelectSong: onSelectResult)
    }
}

private extension YTItem {
    var playableSong: Song? {
        if case .song(let song) = self { return song.song }
        return nil
    }
}
