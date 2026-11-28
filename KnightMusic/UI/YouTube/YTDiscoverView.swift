import SwiftUI

/// Flagship YouTube Music discovery screen, inspired by BitChord's HomeScreen and ExploreScreen,
/// tailored to Knight Music's iOS 26 Liquid Glass design system.
struct YTDiscoverView: View {
    enum Scope: String, CaseIterable, Identifiable {
        case forYou = "For You"
        case explore = "Explore"
        case moods = "Moods & Genres"
        case newReleases = "New Releases"
        case charts = "Charts"
        var id: String { rawValue }
    }

    @Environment(PlayerEngine.self) private var player
    @Environment(UIState.self) private var ui: UIState?
    @Environment(\.horizontalSizeClass) private var sizeClass

    @State private var scope: Scope = .forYou
    private struct FeedKey: Hashable {
        let scope: Scope
        let chip: YTBrowseTarget?
    }

    private struct PageRequest: Hashable {
        let feed: FeedKey
        let generation: UUID
        let token: String
    }

    @State private var feeds: [FeedKey: YTDiscoverFeed] = [:]
    @State private var generation = UUID()
    @State private var activePage: PageRequest?
    @State private var pageError: String?
    private var feedKey: FeedKey { FeedKey(scope: scope, chip: selectedChip?.target) }
    private var feed: YTDiscoverFeed? { feeds[feedKey] }
    @State private var moodSections: [YTMoodGenreSection]?
    @State private var selectedChip: YTFeedChip?
    @State private var isLoading = false
    @State private var errorMessage: String?

    @Namespace private var scopeChipSpace

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                scopeBar

                if scope == .forYou, let chips = feeds[FeedKey(scope: .forYou, chip: nil)]?.chips ?? feed?.chips, !chips.isEmpty {
                    dynamicMoodChips(chips)
                }

                if isLoading && feed == nil && (scope != .moods || moodSections == nil) {
                    loadingSkeletons
                } else if let errorMessage, feed == nil && (scope != .moods || moodSections == nil) {
                    EmptyStateView(
                        title: "Couldn't Load",
                        systemImage: "exclamationmark.triangle",
                        message: errorMessage,
                        actionTitle: "Try Again"
                    ) {
                        Task { await load(force: true) }
                    }
                    .padding(.top, 60)
                } else if scope == .moods {
                    if let moodSections {
                        moodsContent(moodSections)
                    }
                } else if let feed {
                    shelvesContent(feed)
                }
            }
            .padding(.vertical, 14)
        }
        .scrollContentBackground(.hidden)
        .background(Theme.background.ignoresSafeArea())
        .navigationTitle("Discover")
        .navigationBarTitleDisplayMode(.large)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    UserDefaults.standard.set(SearchView.SearchSource.youTube.rawValue, forKey: "search_source")
                    ui?.selectedTab = .search
                } label: {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(Theme.label)
                }
            }
        }
        .refreshable {
            await load(force: true)
        }
        .task(id: feedKey) {
            await load(force: false)
        }
    }

    // MARK: - Scope Bar

    private var scopeBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(Scope.allCases) { item in
                    let selected = item == scope
                    Button {
                        Haptics.selection()
                        withAnimation(.snappy(duration: 0.25)) {
                            scope = item
                            selectedChip = nil
                        }
                    } label: {
                        Text(item.rawValue)
                            .font(.system(size: 15, weight: selected ? .semibold : .medium))
                            .foregroundStyle(selected ? Color.white : Theme.label)
                            .padding(.horizontal, 16)
                            .frame(height: 34)
                            .background {
                                if selected {
                                    Capsule()
                                        .fill(Theme.accent)
                                        .matchedGeometryEffect(id: "scope_selected", in: scopeChipSpace)
                                } else {
                                    Capsule()
                                        .fill(Color.white.opacity(0.1))
                                }
                            }
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, Theme.margin)
        }
    }

    // MARK: - Dynamic Mood Filter Chips (FEmusic_home)

    private func dynamicMoodChips(_ chips: [YTFeedChip]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(chips) { chip in
                    let selected = selectedChip?.id == chip.id
                    Button {
                        Haptics.selection()
                        withAnimation(.snappy(duration: 0.25)) {
                            if selected {
                                selectedChip = nil
                            } else {
                                selectedChip = chip
                            }
                        }
                    } label: {
                        Text(chip.title)
                            .font(.system(size: 13, weight: selected ? .semibold : .regular))
                            .foregroundStyle(selected ? Theme.accent : Theme.secondaryLabel)
                            .padding(.horizontal, 12)
                            .frame(height: 28)
                            .background {
                                Capsule()
                                    .fill(selected ? Theme.accent.opacity(0.18) : Color.white.opacity(0.06))
                            }
                            .overlay {
                                if selected {
                                    Capsule()
                                        .stroke(Theme.accent.opacity(0.4), lineWidth: 1)
                                }
                            }
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, Theme.margin)
        }
        .transition(.opacity.combined(with: .move(edge: .top)))
    }

    // MARK: - Shelves Content

    @ViewBuilder
    private func shelvesContent(_ feed: YTDiscoverFeed) -> some View {
        LazyVStack(alignment: .leading, spacing: 28) {
            ForEach(feed.shelves) { shelf in
                YTShelfItemDispatcher(shelf: shelf)
            }

            if let token = feed.continuation {
                let request = PageRequest(feed: feedKey, generation: generation, token: token)
                VStack(spacing: 8) {
                    if activePage == request {
                        ProgressView().accessibilityLabel("Loading more results")
                    } else if let pageError {
                        Text(pageError).font(.footnote).foregroundStyle(Theme.secondaryLabel)
                        Button("Retry") { Task { await loadMore(request) } }
                            .buttonStyle(.glass)
                    } else {
                        Button("Load more") { Task { await loadMore(request) } }
                            .buttonStyle(.glass)
                    }
                }
                .padding(.vertical, 16)
                .frame(maxWidth: .infinity)
                .task(id: request) {
                    guard pageError == nil else { return }
                    await loadMore(request)
                }
            }
        }
    }

    // MARK: - Moods & Genres Content

    @ViewBuilder
    private func moodsContent(_ sections: [YTMoodGenreSection]) -> some View {
        LazyVStack(alignment: .leading, spacing: 28) {
            ForEach(sections) { section in
                VStack(alignment: .leading, spacing: 12) {
                    SectionHeader(title: section.title)
                        .padding(.horizontal, Theme.margin)

                    LazyVGrid(
                        columns: [GridItem(.adaptive(minimum: sizeClass == .regular ? 180 : 150, maximum: 260), spacing: 12)],
                        spacing: 12
                    ) {
                        ForEach(section.items) { item in
                            YTMoodGenreCard(item: item)
                        }
                    }
                    .padding(.horizontal, Theme.margin)
                }
            }
        }
    }

    // MARK: - Skeletons

    private var loadingSkeletons: some View {
        VStack(alignment: .leading, spacing: 24) {
            SkeletonTileGrid(count: 6)
                .padding(.horizontal, Theme.margin)
            SkeletonRowList(count: 4)
                .padding(.horizontal, Theme.margin)
        }
        .padding(.top, 16)
    }

    // MARK: - Data Loading

    private func load(force: Bool) async {
        let key = feedKey
        let request = UUID()
        generation = request
        activePage = nil
        pageError = nil
        errorMessage = nil
        guard force || (key.scope == .moods ? moodSections == nil : feeds[key] == nil) else {
            isLoading = false
            return
        }
        isLoading = true
        defer { if generation == request { isLoading = false } }
        do {
            if key.scope == .moods {
                let result = try await YouTubeMusic.shared.moodsAndGenres(forceRefresh: force)
                guard !Task.isCancelled, generation == request, feedKey == key else { return }
                moodSections = result
                return
            }
            let result: YTDiscoverFeed
            switch key.scope {
            case .forYou:
                result = try await YouTubeMusic.shared.home(params: key.chip?.params, forceRefresh: force)
            case .explore:
                result = try await YouTubeMusic.shared.explore(forceRefresh: force)
            case .newReleases:
                result = try await YouTubeMusic.shared.newReleases(forceRefresh: force)
            case .charts:
                result = try await YouTubeMusic.shared.charts(forceRefresh: force)
            case .moods:
                return
            }
            guard !Task.isCancelled, generation == request, feedKey == key else { return }
            withAnimation(.smooth(duration: 0.2)) { feeds[key] = result }
        } catch {
            guard !Task.isCancelled, generation == request, feedKey == key else { return }
            Log.api.warning("YouTube Discover (\(key.scope.rawValue)) failed: \(error.localizedDescription)")
            if feeds[key] != nil || (key.scope == .moods && moodSections != nil) {
                player.report("Couldn’t refresh YouTube Music. \(error.localizedDescription)")
            } else {
                errorMessage = error.localizedDescription
            }
        }
    }

    private func loadMore(_ request: PageRequest) async {
        guard !Task.isCancelled, !isLoading, activePage == nil, owns(request) else { return }
        pageError = nil
        activePage = request
        defer { if activePage == request { activePage = nil } }
        do {
            let next = try await YouTubeMusic.shared.continueHome(token: request.token)
            guard !Task.isCancelled, owns(request), var current = feeds[request.feed] else { return }
            var seen = Set(current.shelves.map(\.id))
            current.shelves += next.shelves.filter { seen.insert($0.id).inserted }
            current.continuation = next.continuation == request.token ? nil : next.continuation
            withAnimation(.smooth(duration: 0.2)) { feeds[request.feed] = current }
        } catch {
            guard !Task.isCancelled, owns(request) else { return }
            Log.api.warning("YouTube Discover continuation failed: \(error.localizedDescription)")
            pageError = "Couldn’t load more results."
        }
    }

    private func owns(_ request: PageRequest) -> Bool {
        feedKey == request.feed && generation == request.generation
            && feeds[request.feed]?.continuation == request.token
    }
}
