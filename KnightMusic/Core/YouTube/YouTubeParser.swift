import Foundation

/// Turns YouTube Music (WEB_REMIX) InnerTube JSON into models. Everything is optional: YouTube reshapes
/// these payloads often, so a missing field drops one value or one row, never the whole page.
enum YouTubeParser {
    typealias JSON = [String: Any]

    // MARK: Helpers

    static func dig(_ object: Any?, _ path: Any...) -> Any? {
        var current = object
        for key in path {
            if let index = key as? Int {
                guard let array = current as? [Any], index >= 0, index < array.count else { return nil }
                current = array[index]
            } else if let name = key as? String {
                guard let dict = current as? JSON else { return nil }
                current = dict[name]
            }
        }
        return current
    }

    static func runs(_ text: Any?) -> [JSON] { (text as? JSON)?["runs"] as? [JSON] ?? [] }

    static func text(_ value: Any?) -> String? {
        let joined = runs(value).compactMap { $0["text"] as? String }.joined()
        if !joined.isEmpty { return joined }
        return (value as? JSON)?["simpleText"] as? String
    }

    /// Every value stored under `key` anywhere below `object` (depth first, in document order).
    static func findAll(_ key: String, in object: Any?) -> [Any] {
        var out: [Any] = []
        // Dictionaries are unordered; walk arrays in order and keys sorted so results are stable.
        func walk(_ node: Any?) {
            if let dict = node as? JSON {
                for k in dict.keys.sorted() {
                    if k == key, let v = dict[k] { out.append(v) } else { walk(dict[k]) }
                }
            } else if let array = node as? [Any] {
                array.forEach(walk)
            }
        }
        walk(object)
        return out
    }

    static func thumbnail(_ object: Any?) -> String? {
        let candidates: [Any?] = [
            dig(object, "thumbnail", "musicThumbnailRenderer", "thumbnail", "thumbnails"),
            dig(object, "thumbnailRenderer", "musicThumbnailRenderer", "thumbnail", "thumbnails"),
            dig(object, "thumbnail", "croppedSquareThumbnailRenderer", "thumbnail", "thumbnails"),
            dig(object, "thumbnail", "thumbnails"),
            dig(object, "foregroundThumbnail", "musicThumbnailRenderer", "thumbnail", "thumbnails"),
        ]
        for case let list as [JSON] in candidates {
            if let url = list.last?["url"] as? String { return url.hasPrefix("//") ? "https:" + url : url }
        }
        return nil
    }

    static func pageType(_ run: Any?) -> String? {
        dig(run, "navigationEndpoint", "browseEndpoint", "browseEndpointContextSupportedConfigs",
            "browseEndpointContextMusicConfig", "pageType") as? String
    }

    static func browseId(_ run: Any?) -> String? {
        dig(run, "navigationEndpoint", "browseEndpoint", "browseId") as? String
    }

    static func seconds(_ string: String?) -> Int? {
        guard let string, string.range(of: #"^\d+(:\d\d)+$"#, options: .regularExpression) != nil else { return nil }
        var total = 0
        for part in string.split(separator: ":") {
            guard let component = Int(part) else { return nil }
            let (minutes, multipliedOverflow) = total.multipliedReportingOverflow(by: 60)
            let (next, addedOverflow) = minutes.addingReportingOverflow(component)
            guard !multipliedOverflow, !addedOverflow else { return nil }
            total = next
        }
        return total
    }

    static func year(_ string: String) -> Int? {
        guard string.range(of: #"^(19|20)\d\d$"#, options: .regularExpression) != nil else { return nil }
        return Int(string)
    }

    private static let separators: Set<String> = ["•", "&", ",", "", "·"]

    private struct Byline {
        var artists: [YTArtistRef] = []
        var album: (String, String)?
        var duration: Int?
        var year: Int?
        var extras: [String] = []
    }

    private static func byline(_ runList: [JSON]) -> Byline {
        var b = Byline()
        for run in runList {
            let value = (run["text"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            switch pageType(run) {
            case "MUSIC_PAGE_TYPE_ARTIST", "MUSIC_PAGE_TYPE_USER_CHANNEL":
                b.artists.append(YTArtistRef(name: value, browseId: browseId(run)))
            case "MUSIC_PAGE_TYPE_ALBUM":
                if let id = browseId(run) { b.album = (value, id) }
            default:
                if separators.contains(value) { continue }
                if let d = seconds(value) { b.duration = d } else if let y = year(value) { b.year = y } else { b.extras.append(value) }
            }
        }
        return b
    }

    private static let kindWords: Set<String> = ["Song", "Video", "Album", "Single", "EP", "Artist", "Playlist",
                                                 "Episode", "Podcast", "Profile", "Station"]

    // MARK: Items

    /// A row (search result, album/playlist track, artist top song).
    static func listItem(_ r: JSON) -> YTItem? {
        let columns = (r["flexColumns"] as? [Any] ?? []).map { dig($0, "musicResponsiveListItemFlexColumnRenderer", "text") }
        guard let title = columns.first.flatMap({ text($0) }), !title.isEmpty else { return nil }
        let rest = columns.dropFirst().flatMap { runs($0) }
        var b = byline(rest)
        for fixed in r["fixedColumns"] as? [Any] ?? [] {
            if let d = seconds(text(dig(fixed, "musicResponsiveListItemFixedColumnRenderer", "text"))) { b.duration = d }
        }
        // Plain-text artists ("Daft Punk" without a link) show up as the first extra on some rows.
        let extras = b.extras.filter { !kindWords.contains($0) && !$0.hasSuffix(" plays") && !$0.hasSuffix(" views") }

        let watch = dig(r, "overlay", "musicItemThumbnailOverlayRenderer", "content", "musicPlayButtonRenderer",
                        "playNavigationEndpoint", "watchEndpoint")
            ?? dig(r, "navigationEndpoint", "watchEndpoint")
            ?? dig(columns.first ?? nil, "runs", 0, "navigationEndpoint", "watchEndpoint")
        if let videoId = (dig(r, "playlistItemData", "videoId") as? String) ?? (dig(watch, "videoId") as? String) {
            let videoType = dig(watch, "watchEndpointMusicSupportedConfigs", "watchEndpointMusicConfig", "musicVideoType") as? String
            let artists = b.artists.isEmpty ? extras.prefix(1).map { YTArtistRef(name: $0, browseId: nil) } : b.artists
            let track = Int(text(r["index"]) ?? "")
            return .song(YTSong(videoId: videoId, title: title, artists: artists, album: b.album?.0, albumId: b.album?.1,
                                duration: b.duration, thumbnail: thumbnail(r),
                                isVideo: videoType.map { $0 != "MUSIC_VIDEO_TYPE_ATV" } ?? false,
                                year: b.year, track: track))
        }
        guard let id = dig(r, "navigationEndpoint", "browseEndpoint", "browseId") as? String else { return nil }
        let type = pageType(r) ?? ""
        let subtitle = rest.compactMap { $0["text"] as? String }.joined()
        switch type {
        case "MUSIC_PAGE_TYPE_ALBUM", "MUSIC_PAGE_TYPE_AUDIOBOOK":
            return .album(YTAlbumItem(browseId: id, title: title, subtitle: subtitle, artists: b.artists, year: b.year, thumbnail: thumbnail(r)))
        case "MUSIC_PAGE_TYPE_ARTIST", "MUSIC_PAGE_TYPE_USER_CHANNEL":
            return .artist(YTArtistItem(browseId: id, name: title, subtitle: extras.last, thumbnail: thumbnail(r)))
        case "MUSIC_PAGE_TYPE_PLAYLIST":
            return .playlist(YTPlaylistItem(browseId: id, title: title, subtitle: subtitle, thumbnail: thumbnail(r)))
        default:
            return nil
        }
    }

    /// A carousel/grid tile.
    static func twoRowItem(_ r: JSON) -> YTItem? {
        guard let titleRun = runs(r["title"]).first, let title = titleRun["text"] as? String else { return nil }
        let subtitleRuns = runs(r["subtitle"])
        let subtitle = text(r["subtitle"])
        let b = byline(subtitleRuns)
        let navigation = r["navigationEndpoint"] ?? titleRun["navigationEndpoint"]
        if let watch = dig(navigation, "watchEndpoint"),
           let videoId = dig(watch, "videoId") as? String {
            let type = dig(watch, "watchEndpointMusicSupportedConfigs", "watchEndpointMusicConfig", "musicVideoType") as? String
            let artists = b.artists.isEmpty
                ? b.extras.filter { !kindWords.contains($0) }.prefix(1).map { YTArtistRef(name: $0, browseId: nil) }
                : b.artists
            return .song(YTSong(videoId: videoId, title: title, artists: artists, album: b.album?.0, albumId: b.album?.1,
                                duration: b.duration, thumbnail: thumbnail(r),
                                isVideo: type.map { $0 != "MUSIC_VIDEO_TYPE_ATV" } ?? true, year: b.year, track: nil))
        }
        let endpoint = dig(navigation, "browseEndpoint") as? JSON
        guard let id = endpoint?["browseId"] as? String else { return nil }
        let type = pageType(r) ?? pageType(titleRun) ?? ""
        switch type {
        case "MUSIC_PAGE_TYPE_ALBUM", "MUSIC_PAGE_TYPE_AUDIOBOOK":
            return .album(YTAlbumItem(browseId: id, title: title, subtitle: subtitle, artists: b.artists, year: b.year, thumbnail: thumbnail(r)))
        case "MUSIC_PAGE_TYPE_ARTIST", "MUSIC_PAGE_TYPE_USER_CHANNEL":
            return .artist(YTArtistItem(browseId: id, name: title, subtitle: subtitle, thumbnail: thumbnail(r)))
        case "MUSIC_PAGE_TYPE_PLAYLIST":
            return .playlist(YTPlaylistItem(browseId: id, title: title, subtitle: subtitle, thumbnail: thumbnail(r)))
        default:
            return nil
        }
    }

    static func items(in object: Any?) -> [YTItem] {
        var out: [YTItem] = []
        collectItems(object, into: &out)
        return out
    }

    /// Rows and tiles in document order.
    private static func collectItems(_ node: Any?, into out: inout [YTItem]) {
        if let dict = node as? JSON {
            if let r = dict["musicResponsiveListItemRenderer"] as? JSON {
                if let item = listItem(r) { out.append(item) }
                return
            }
            if let r = dict["musicTwoRowItemRenderer"] as? JSON {
                if let item = twoRowItem(r) { out.append(item) }
                return
            }
            for key in dict.keys.sorted() { collectItems(dict[key], into: &out) }
        } else if let array = node as? [Any] {
            for element in array { collectItems(element, into: &out) }
        }
    }

    static func continuation(in object: Any?) -> String? {
        if let token = findAll("nextContinuationData", in: object).compactMap({ dig($0, "continuation") as? String }).first {
            return token
        }
        return findAll("continuationCommand", in: object).compactMap { dig($0, "token") as? String }.first
    }

    // MARK: Pages

    static func mixedSearch(_ root: JSON) -> YTSearchResults {
        var result = YTSearchResults()
        if let card = findAll("musicCardShelfRenderer", in: root["contents"]).first as? JSON {
            result.topResult = searchCard(card)
        }
        let corrections = findAll("didYouMeanRenderer", in: root) + findAll("showingResultsForRenderer", in: root)
        result.correction = corrections.lazy.compactMap {
            (dig($0, "correctedQueryEndpoint", "searchEndpoint", "query") as? String)
                ?? text(dig($0, "correctedQuery"))
        }.first

        var seen: [YTSearchCategory: Set<String>] = [:]
        for item in items(in: root["contents"]) {
            let category = YTSearchCategory(item: item)
            guard seen[category, default: []].insert(item.id).inserted else { continue }
            if !result.order.contains(category) { result.order.append(category) }
            result.mixedItems[category, default: []].append(item)
        }
        return result
    }

    private static func searchCard(_ card: JSON) -> YTItem? {
        let title = runs(card["title"]).first
        var tile = card
        if browseId(title) != nil {
            tile["navigationEndpoint"] = title?["navigationEndpoint"]
        } else {
            tile["navigationEndpoint"] = card["onTap"] ?? card["navigationEndpoint"]
                ?? dig(card, "thumbnailOverlay", "musicItemThumbnailOverlayRenderer", "content",
                       "musicPlayButtonRenderer", "playNavigationEndpoint")
        }
        if let item = twoRowItem(tile) { return item }

        // Some playlist cards expose their ID only in the menu's watch-playlist endpoint.
        guard let title = text(card["title"]),
              let id = findAll("watchPlaylistEndpoint", in: card["menu"]).lazy
                .compactMap({ dig($0, "playlistId") as? String }).first else { return nil }
        return .playlist(YTPlaylistItem(browseId: id, title: title, subtitle: text(card["subtitle"]),
                                         thumbnail: thumbnail(card)))
    }

    static func searchPage(_ root: JSON, continuing: Bool) -> YTSearchPage {
        if continuing {
            let body = dig(root, "continuationContents", "musicShelfContinuation")
                ?? root["onResponseReceivedActions"] ?? root["onResponseReceivedCommands"]
            return YTSearchPage(items: items(in: body), continuation: continuation(in: body))
        }
        let shelves = findAll("musicShelfRenderer", in: root["contents"])
        return YTSearchPage(items: items(in: shelves), continuation: continuation(in: shelves))
    }

    static func suggestions(_ root: JSON) -> [String] {
        findAll("searchSuggestionRenderer", in: root).compactMap { text(dig($0, "suggestion")) }
    }

    static func album(_ root: JSON, browseId: String) -> YTAlbumPage? {
        guard let header = findAll("musicResponsiveHeaderRenderer", in: root).first as? JSON,
              let title = text(header["title"]) else { return nil }
        let artistRuns = runs(header["straplineTextOne"])
        var artists = byline(artistRuns).artists
        if artists.isEmpty, let name = text(header["straplineTextOne"]) { artists = [YTArtistRef(name: name, browseId: nil)] }
        let sub = byline(runs(header["subtitle"]))
        let cover = thumbnail(header)
        let description = findAll("musicDescriptionShelfRenderer", in: root).first.flatMap { text(dig($0, "description")) }
            ?? text(dig(header, "description", "musicDescriptionShelfRenderer", "description"))
        let shelves = findAll("musicShelfRenderer", in: root)
        let songs: [YTSong] = items(in: shelves).compactMap {
            guard case .song(var s) = $0 else { return nil }
            if s.artists.isEmpty { s.artists = artists }
            s.album = title
            s.albumId = browseId
            if s.thumbnail == nil { s.thumbnail = cover }
            s.year = s.year ?? sub.year
            s.isVideo = false
            return s
        }
        let others: [YTAlbumItem] = items(in: findAll("musicCarouselShelfRenderer", in: root)).compactMap {
            if case .album(let a) = $0, a.browseId != browseId { return a }
            return nil
        }
        return YTAlbumPage(browseId: browseId, title: title, subtitle: text(header["subtitle"]), artists: artists,
                           year: sub.year, thumbnail: cover, description: description, songs: songs, otherVersions: others)
    }

    static func artist(_ root: JSON, browseId: String) -> YTArtistPage? {
        let header = (findAll("musicImmersiveHeaderRenderer", in: root).first ?? findAll("musicVisualHeaderRenderer", in: root).first) as? JSON
        guard let header, let name = text(header["title"]) else { return nil }
        let subscribers = text(dig(header, "subscriptionButton", "subscribeButtonRenderer", "subscriberCountText"))
            ?? text(header["monthlyListenerCount"])
        var topSongs: [YTSong] = []
        var topMore: YTBrowseTarget?
        if let shelf = findAll("musicShelfRenderer", in: root).first as? JSON {
            topSongs = items(in: shelf["contents"]).compactMap { if case .song(let s) = $0 { return s } else { return nil } }
            if let run = runs(shelf["title"]).first, let id = Self.browseId(run) {
                topMore = YTBrowseTarget(browseId: id, params: dig(run, "navigationEndpoint", "browseEndpoint", "params") as? String)
            }
        }
        let shelves: [YTShelf] = findAllInOrder("musicCarouselShelfRenderer", in: root).compactMap { value in
            guard let carousel = value as? JSON else { return nil }
            let headerRuns = runs(dig(carousel, "header", "musicCarouselShelfBasicHeaderRenderer", "title"))
            guard let title = headerRuns.compactMap({ $0["text"] as? String }).first else { return nil }
            let list = items(in: carousel["contents"])
            guard !list.isEmpty else { return nil }
            var more: YTBrowseTarget?
            if let run = headerRuns.first, let id = Self.browseId(run) {
                more = YTBrowseTarget(browseId: id, params: dig(run, "navigationEndpoint", "browseEndpoint", "params") as? String)
            }
            return YTShelf(title: title, items: list, more: more)
        }
        return YTArtistPage(browseId: browseId, name: name, thumbnail: thumbnail(header), subscribers: subscribers,
                            description: text(header["description"]), topSongs: topSongs, topSongsMore: topMore, shelves: shelves)
    }

    static func playlist(_ root: JSON, browseId: String) -> YTPlaylistPage? {
        let header = (findAll("musicResponsiveHeaderRenderer", in: root).first
            ?? findAll("musicDetailHeaderRenderer", in: root).first) as? JSON
        let title = text(header?["title"]) ?? text(dig(root, "header", "musicEditablePlaylistDetailHeaderRenderer", "header", "musicResponsiveHeaderRenderer", "title"))
        guard let title else { return nil }
        // Playlists keep their tracks in the playlist shelf; a plain shelf beside it holds suggestions,
        // which must not be mixed into the tracks or drive paging.
        let playlistShelves = findAll("musicPlaylistShelfRenderer", in: root)
        let shelves = playlistShelves.isEmpty ? findAll("musicShelfRenderer", in: root) : playlistShelves
        let songs: [YTSong] = items(in: shelves).compactMap { if case .song(let s) = $0 { return s } else { return nil } }
        return YTPlaylistPage(browseId: browseId, title: title, subtitle: text(header?["subtitle"]),
                              detail: text(header?["secondSubtitle"]), thumbnail: thumbnail(header),
                              songs: songs, continuation: continuation(in: shelves))
    }

    static func continuationSongs(_ root: JSON) -> (songs: [YTSong], continuation: String?) {
        let body = root["continuationContents"] ?? root["onResponseReceivedActions"]
        let songs: [YTSong] = items(in: body).compactMap { if case .song(let s) = $0 { return s } else { return nil } }
        return (songs, continuation(in: body))
    }

    static func grid(_ root: JSON) -> YTBrowseGrid {
        let title = text(dig(root, "header", "musicHeaderRenderer", "title"))
            ?? (findAll("musicResponsiveHeaderRenderer", in: root).first.flatMap { text(dig($0, "title")) })
            ?? ""
        return YTBrowseGrid(title: title, items: items(in: root["contents"]))
    }

    /// `next` with a radio playlist: the "Up next" queue.
    static func radio(_ root: JSON) -> [YTSong] {
        findAllInOrder("playlistPanelVideoRenderer", in: root).compactMap { value in
            guard let r = value as? JSON, let videoId = r["videoId"] as? String, let title = text(r["title"]) else { return nil }
            let b = byline(runs(r["longBylineText"]))
            let artists = b.artists.isEmpty ? b.extras.prefix(1).map { YTArtistRef(name: $0, browseId: nil) } : b.artists
            let videoType = dig(r, "navigationEndpoint", "watchEndpoint", "watchEndpointMusicSupportedConfigs", "watchEndpointMusicConfig", "musicVideoType") as? String
            return YTSong(videoId: videoId, title: title, artists: artists, album: b.album?.0, albumId: b.album?.1,
                          duration: b.duration ?? seconds(text(r["lengthText"])), thumbnail: thumbnail(r),
                          isVideo: videoType.map { $0 != "MUSIC_VIDEO_TYPE_ATV" } ?? false, year: b.year, track: nil)
        }
    }

    /// The browse id of the "Lyrics" tab in a `next` response.
    static func lyricsBrowseId(_ root: JSON) -> String? {
        for tab in findAll("tabRenderer", in: root) {
            if let id = dig(tab, "endpoint", "browseEndpoint", "browseId") as? String, id.hasPrefix("MPLY") { return id }
        }
        return nil
    }

    static func lyricsText(_ root: JSON) -> String? {
        findAll("musicDescriptionShelfRenderer", in: root).first.flatMap { text(dig($0, "description")) }
    }

    /// Like `findAll` but keeps array order and the natural nesting order for a key that appears in siblings.
    static func findAllInOrder(_ key: String, in object: Any?) -> [Any] {
        var out: [Any] = []
        func walk(_ node: Any?) {
            if let dict = node as? JSON {
                if let hit = dict[key] { out.append(hit); return }
                for k in dict.keys.sorted() { walk(dict[k]) }
            } else if let array = node as? [Any] {
                array.forEach(walk)
            }
        }
        walk(object)
        return out
    }

    // MARK: Discovery & Browse (BitChord-aligned)

    static func browseTarget(_ endpoint: Any?) -> YTBrowseTarget? {
        guard let endpoint = endpoint as? JSON else { return nil }
        let browseEndpoint = (endpoint["browseEndpoint"] as? JSON) ?? endpoint
        guard let id = browseEndpoint["browseId"] as? String else { return nil }
        return YTBrowseTarget(browseId: id, params: browseEndpoint["params"] as? String)
    }

    static func carouselMoreTarget(_ header: JSON) -> YTBrowseTarget? {
        if let target = browseTarget(dig(header, "moreContentButton", "buttonRenderer", "navigationEndpoint")) {
            return target
        }
        if let target = browseTarget(dig(header, "title", "runs", 0, "navigationEndpoint")) {
            return target
        }
        if let target = browseTarget(dig(header, "endIcons", 0, "iconButtonRenderer", "navigationEndpoint")) {
            return target
        }
        if let run = runs(header["title"]).first, let id = Self.browseId(run) {
            return YTBrowseTarget(browseId: id, params: dig(run, "navigationEndpoint", "browseEndpoint", "params") as? String)
        }
        return nil
    }

    static func discoverFeed(_ root: JSON) -> YTDiscoverFeed {
        // 1. Mood filter chips (FEmusic_home header)
        var chips: [YTFeedChip] = []
        for chipNode in findAll("chipCloudChipRenderer", in: root) {
            guard let chip = chipNode as? JSON,
                  let title = text(chip["text"]), !title.isEmpty,
                  let target = browseTarget(chip["navigationEndpoint"]) else { continue }
            chips.append(YTFeedChip(title: title, target: target))
        }

        // 2. Shelves from musicCarouselShelfRenderer and musicShelfRenderer
        var shelves: [YTShelf] = []

        // Music Carousel Shelves
        for value in findAllInOrder("musicCarouselShelfRenderer", in: root) {
            guard let carousel = value as? JSON else { continue }
            let header = (carousel["header"] as? JSON)?["musicCarouselShelfBasicHeaderRenderer"] as? JSON
            let title = header.flatMap { text($0["title"]) ?? text($0["straplineTextOne"]) }
            guard let title, !title.isEmpty else { continue }
            let strapline = header.flatMap { text($0["strapline"]) }
            let list = items(in: carousel["contents"])
            guard !list.isEmpty else { continue }
            let more = header.flatMap(carouselMoreTarget)

            let isSongColumns = (carousel["numItemsPerColumn"] as? Int ?? 1) > 1
                || list.allSatisfy { if case .song = $0 { return true } else { return false } }

            shelves.append(YTShelf(
                title: title,
                strapline: strapline,
                items: list,
                more: more,
                style: isSongColumns ? .songColumns : .carousel
            ))
        }

        // Music Shelves (e.g. track list shelves / charts)
        for value in findAllInOrder("musicShelfRenderer", in: root) {
            guard let shelf = value as? JSON else { continue }
            guard let title = text(shelf["title"]), !title.isEmpty else { continue }
            let strapline = text(shelf["strapline"])
            let list = items(in: shelf["contents"])
            guard !list.isEmpty else { continue }
            let more = browseTarget(shelf["bottomEndpoint"])
                ?? browseTarget(dig(shelf, "title", "runs", 0, "navigationEndpoint"))
                ?? browseTarget(dig(shelf, "moreContentButton", "buttonRenderer", "navigationEndpoint"))
            let isSongColumns = list.allSatisfy { if case .song = $0 { return true } else { return false } }

            shelves.append(YTShelf(
                title: title,
                strapline: strapline,
                items: list,
                more: more,
                style: isSongColumns ? .songColumns : .carousel
            ))
        }

        let section = findAll("sectionListRenderer", in: root["contents"]).first
        let token = section.flatMap(discoverToken)
        return YTDiscoverFeed(chips: chips, shelves: shelves, continuation: token)
    }

    private static func discoverToken(_ section: Any) -> String? {
        if let token = continuation(in: dig(section, "continuations")) { return token }
        let children = dig(section, "contents") as? [Any] ?? []
        return children.reversed().lazy.compactMap { item in
            dig(item, "continuationItemRenderer").flatMap { continuation(in: $0) }
        }.first
    }

    static func discoverContinuation(_ root: JSON) -> (shelves: [YTShelf], continuation: String?) {
        let section = dig(root, "continuationContents", "sectionListContinuation")
        let actions = root["onResponseReceivedActions"] ?? root["onResponseReceivedCommands"]
        let body = section ?? actions
        var shelves: [YTShelf] = []

        for value in findAllInOrder("musicCarouselShelfRenderer", in: body) {
            guard let carousel = value as? JSON else { continue }
            let header = (carousel["header"] as? JSON)?["musicCarouselShelfBasicHeaderRenderer"] as? JSON
            let title = header.flatMap { text($0["title"]) ?? text($0["straplineTextOne"]) }
            guard let title, !title.isEmpty else { continue }
            let strapline = header.flatMap { text($0["strapline"]) }
            let list = items(in: carousel["contents"])
            guard !list.isEmpty else { continue }
            let more = header.flatMap(carouselMoreTarget)
            let isSongColumns = (carousel["numItemsPerColumn"] as? Int ?? 1) > 1
                || list.allSatisfy { if case .song = $0 { return true } else { return false } }
            shelves.append(YTShelf(title: title, strapline: strapline, items: list, more: more, style: isSongColumns ? .songColumns : .carousel))
        }

        for value in findAllInOrder("musicShelfRenderer", in: body) {
            guard let shelf = value as? JSON else { continue }
            guard let title = text(shelf["title"]), !title.isEmpty else { continue }
            let strapline = text(shelf["strapline"])
            let list = items(in: shelf["contents"])
            guard !list.isEmpty else { continue }
            let more = browseTarget(shelf["bottomEndpoint"]) ?? browseTarget(dig(shelf, "title", "runs", 0, "navigationEndpoint"))
            let isSongColumns = list.allSatisfy { if case .song = $0 { return true } else { return false } }
            shelves.append(YTShelf(title: title, strapline: strapline, items: list, more: more, style: isSongColumns ? .songColumns : .carousel))
        }

        let actionItems = findAll("continuationItems", in: actions)
        let token = section.flatMap(discoverToken) ?? actionItems.lazy.compactMap { batch in
            (batch as? [Any])?.last.flatMap { item in
                dig(item, "continuationItemRenderer").flatMap { continuation(in: $0) }
            }
        }.first
        return (shelves, token)
    }

    static func moodAndGenres(_ root: JSON) -> [YTMoodGenreSection] {
        var sections: [YTMoodGenreSection] = []
        for gridNode in findAll("gridRenderer", in: root) {
            guard let grid = gridNode as? JSON else { continue }
            let title = text(dig(grid, "header", "gridHeaderRenderer", "title")) ?? "Browse"
            var items: [YTMoodGenreItem] = []
            for btnNode in findAll("musicNavigationButtonRenderer", in: grid["items"]) {
                guard let btn = btnNode as? JSON else { continue }
                guard let buttonText = text(btn["buttonText"]), !buttonText.isEmpty else { continue }
                let endpoint = dig(btn, "clickCommand", "browseEndpoint") ?? dig(btn, "navigationEndpoint", "browseEndpoint")
                guard let browseId = dig(endpoint, "browseId") as? String else { continue }
                let params = dig(endpoint, "params") as? String
                let stripeNum = (dig(btn, "solid", "leftStripeColor") as? NSNumber)?.uint32Value
                    ?? (dig(btn, "solid", "leftStripeColor") as? UInt32)
                    ?? (dig(btn, "solid", "leftStripeColor") as? Int).map { UInt32(bitPattern: Int32($0)) }
                items.append(YTMoodGenreItem(title: buttonText, target: YTBrowseTarget(browseId: browseId, params: params), stripeColor: stripeNum))
            }
            if !items.isEmpty {
                sections.append(YTMoodGenreSection(title: title, items: items))
            }
        }
        return sections
    }
}

