# Final depth review: artwork, lyrics, and YouTube configuration

**Review type:** Read-only source trace against the current workspace, 2026-11-17. No runtime reproduction, device inspection, network-account access, or live credential use. Severity and confidence are source-based judgments, not observed incidents.

## Files inspected

- KnightMusic/Core/Artwork/AnimatedArtworkService.swift
- KnightMusic/Core/Artwork/AnimatedArtworkStore.swift
- KnightMusic/Core/Artwork/HLSArtwork.swift
- KnightMusic/Core/Artwork/AnimatedImageConverter.swift
- KnightMusic/Core/Artwork/LockScreenClip.swift
- KnightMusic/Core/Artwork/NowPlayingAnimatedArtwork.swift
- KnightMusic/Core/Artwork/ArtworkLoader.swift
- KnightMusic/Core/Artwork/ArtworkPalette.swift
- KnightMusic/UI/DesignSystem/AnimatedArtworkView.swift
- KnightMusic/UI/Player/PlayerBackgroundView.swift
- KnightMusic/UI/Player/FullPlayerView.swift (artwork/lyrics task callers)
- KnightMusic/Core/Playback/NowPlayingCenter.swift
- KnightMusic/UI/Player/LyricsView.swift
- KnightMusic/UI/Player/LyricsTimeline.swift
- KnightMusic/UI/Player/LyricsOffsetStore.swift
- KnightMusic/Core/Library/LibraryRepository.swift (lyrics persistence path)
- KnightMusic/Core/YouTube/YouTubeLyrics.swift
- KnightMusic/Core/YouTube/YouTubeConfig.swift
- KnightMusic/Core/YouTube/YouTubeConfigStore.swift, including parser from line 78 onward
- KnightMusic/Core/YouTube/YouTubeMusic.swift (configuration consumers)
- KnightMusic/App/ServiceWiring.swift and KnightMusic/App/AppModel.swift (account/service rebinding)

## End-to-end trace

### Artwork acquisition and display

1. AnimatedArtworkService requires the preference flag and a non-empty album ID; it builds a request from album ID, artist, album, and cover-art ID. Network is allowed only when the path monitor reports unmetered (AnimatedArtworkService.swift:24-30, :67-70). The monitor starts with value=true and only updates asynchronously on its first NWPathMonitor callback (:77-99), so an early request can pass the Wi-Fi-only gate before the first path result. This is a startup race, not evidence of routine cellular fetching.
2. AnimatedArtworkStore checks files in the shared Caches directory, consults a negative-result entry, then deduplicates active work by album ID (AnimatedArtworkStore.swift:25-39, :44-52, :81-91). It searches m8tec using artist candidates, downloads square/tall variants concurrently, and records whichever succeeded. If m8tec misses, it downloads Navidrome cover art and converts animated WebP/GIF; a non-animated cover produces a seven-day negative result (:96-162, :165-197).
3. HLSArtwork fetches search JSON, selects an AVC variant nearest 1080 px, finds the EXT-X-MAP or first media URI, downloads the entire media response into memory, writes a temporary MP4, verifies a playable video track, then moves it into the album cache (HLSArtwork.swift:20-38, :42-67, :78-103). The app assumes one fragmented MP4 resource per playlist variant; it does not assemble segments.
4. AnimatedArtworkView plays a muted local AVPlayer loop only when on-screen, active scene, and Reduce Motion off; it pauses on disappear/background and is torn down on replacement (AnimatedArtworkView.swift:4-20, :51-119). PlayerBackgroundView tasks are keyed by song ID and check cancellation after palette/art awaits (PlayerBackgroundView.swift:57-74); FullPlayerView similarly checks after its animated-art await (FullPlayerView.swift:97-113).
5. Lock-screen generation may create 3:4 and 1:1 crops with AVAssetExportSession, then constructs MPMediaItemAnimatedArtwork handlers that capture a preview and local file URL (AnimatedArtworkService.swift:45-64; LockScreenClip.swift:10-64; NowPlayingAnimatedArtwork.swift:7-49). NowPlayingCenter cancels prior artwork tasks and checks current song ID after awaited image/art requests; ready notifications also check album and current song IDs (NowPlayingCenter.swift:33-82, :140-154).
6. Palette extraction loads a 120-pixel image, downsamples to 40x40, performs six-center k-means for eight rounds, and stores results in an actor dictionary and main-actor recent dictionary (ArtworkPalette.swift:23-43, :45-103, :131-153). ArtworkLoader uses a 200 MB/800-entry image memory cache and 600 MB disk cache, and swaps its provider when session changes (ArtworkLoader.swift:28-67). Server artwork cache keys are coverArt ID plus size rather than the salted URL (:14-16, :96-102).

### Lyrics fetch, selection, timing, and sync

1. LyricsView starts .task(id: song.id), fetches per-account library lyrics for Navidrome or YouTubeLyrics for YouTube, prefers the first non-empty synced set, otherwise the first non-empty set, then writes rows and timeline into view state (LyricsView.swift:70-99, :123-135).
2. LibraryRepository.lyrics captures the configured DB, decodes cached JSON, keeps positive results indefinitely, retries cached empty results after seven days unless offline, then fetches from the current client and writes to the captured DB (LibraryRepository.swift:250-292). DB storage is account-specific, but the async method does not capture/recheck a session generation after the network await.
3. YouTubeLyrics uses a process-lifetime in-memory cache keyed by song ID; it tries LRCLIB, then YouTube Music plain lyrics. It also caches an empty result after transient failures (YouTubeLyrics.swift:5-28). LRCLIB timestamps are parsed in response order without sorting, monotonicity, timestamp-range, or line-count checks (:30-59, :61-71).
4. LyricsTimeline carries forward prior start for untimed lines, subtracts effective server+user offset, then binary-searches start times (LyricsTimeline.swift:29-69). The binary search assumes sorted starts, while input order is preserved. Enhanced-LRC words are parsed separately (:71-107).
5. User offsets persist in standard UserDefaults as one global songId-to-Int map; effective time is server offset plus user offset (LyricsOffsetStore.swift:11-20, :49-85). The view supports seek, tap-to-sync, ± adjustments, and a three-second user-scroll lock (LyricsView.swift:280-315, :345-467, :511-523). One LyricsTimeTracker observes playback time and updates only on active-line changes (:527-563); KaraokeLineText interpolates at up to 30 Hz while playing and reanchors on player time updates (:565-595).

### YouTube configuration fetch/parser/consumer

YouTubeConfigStore reads one global Application Support JSON cache, merges newer bundled profiles, and refreshes from active-server yt/clients, BitChord Kotlin source, and repository override JSON (YouTubeConfigStore.swift:3-39, :78-115). Normal/forced refresh intervals are six hours/ten minutes; refreshes coalesce into one task (:13-14, :47-75). Fetchers use full-body URLSession.data calls without byte caps. Override JSON decodes optional fields but does not validate schema version or field bounds (:119-149; YouTubeConfig.swift:115-124). BitChord text is scanned by multiple regex passes that collect constants and PlayerClient/copy blocks (:217-261).

YouTubeMusic uses configured music.host in an HTTPS URL, profile User-Agent/version/client ID as request headers, playerOrder to select profiles, and searchParams in request JSON (YouTubeMusic.swift:254-291, :374 onward; YouTubeConfig.swift:17-28, :68-72). Invalid or oversized values can cause request failures, provider incompatibility, excess parsing/body work, or bad fallback selection. No arbitrary code execution is evident: the URL scheme is hardcoded HTTPS and BitChord client names map through a finite key map. Domain/header validation is still absent.

## Findings and exact sequences

### ART-01 — Shared art caches can return another account’s artwork; offsets can carry across accounts

**Severity/confidence:** P2; high confidence in key-scope mismatch, medium confidence in collision occurrence because IDs vary by server.

**Sequence:** A and B both use album ID 42 and/or coverArt ID 42 for different payloads. AnimatedArtworkStore maps both to the same Caches/AnimatedArtwork/42-square.mp4 (:201-213) and coalesces work by album ID (:81-91). ArtworkLoader keys requests as cover-42-size while ServiceWiring changes the provider (:56-67, :96-102; ServiceWiring.swift:152-167). Palette dictionaries also key only by coverArt ID (ArtworkPalette.swift:26-43, :149-153). A’s result can therefore satisfy B’s lookup. Lyrics offsets have the same shape: an adjustment for song ID 17 applies to B’s different song ID 17 because the persistent map is global (LyricsOffsetStore.swift:11-16, :39-85).

**Existing protection:** Library lyrics rows live in per-account SQLite, so do not claim all lyrics are globally mixed. YouTube artwork uses a separate normalized remote URL cache key (ArtworkLoader.swift:87-94). Server artwork keys and offsets have no account owner.

**Fix:** Include provider/account namespace in server artwork cache identity and account namespace in animated file/inflight keys. Migrate unverified legacy art as refetchable, not as belonging to the active account. Namespace lyric offsets by account UUID + song ID and define conservative migration. Test same IDs with different bytes/lyrics across A/B.

### ART-02 — Incomplete post-await identity guards permit stale view state

**Severity/confidence:** P2; medium-high confidence in missing guard; exact SwiftUI scheduling must be reproduced.

**Sequence:** PlayerBackgroundView and FullPlayerView use song-ID tasks and test cancellation after awaits (PlayerBackgroundView.swift:57-74; FullPlayerView.swift:97-113), which are good protections. However, ArtworkPalette.palette performs shared image/cache/detached work and can finish/populate its cache after its caller is canceled (ArtworkPalette.swift:26-33). HeroArtworkView resets and awaits animatedArtwork but has no cancellation or current-song check before assigning the result (AnimatedArtworkView.swift:23-49). LyricsView similarly assigns lyricsList and rebuilds after its await without cancellation/generation validation (LyricsView.swift:123-132). A late A response may therefore write to view state reused for B; equal song IDs on different accounts also defeat a song-ID-only task key. NowPlayingCenter has stronger cancellation/current-ID checks (NowPlayingCenter.swift:70-80).

**Fix:** Add account/session generation plus request token to view task identity; check after each await before any view-state write. Add the missing check to HeroArtworkView. Preserve safe cache fills only under the original scoped key. Test delayed A completion after B replacement, account change with same ID, disappearance, and reopen.

### ART-03 — Sanitizing album IDs into filenames is many-to-one

**Severity/confidence:** P3; high confidence in the collision mechanism, likely uncommon with numeric server IDs.

**Sequence:** Every character outside letters, digits, hyphen, underscore is replaced with underscore (AnimatedArtworkStore.swift:201-213). IDs a/b and a?b both map to a_b; different original-ID index entries share media/crop paths. One fetch can overwrite/delete the other’s file, and cached lookup for either ID sees the shared path.

**Protection:** This prevents path traversal. The index keys use original IDs, but filenames do not preserve identity.

**Fix:** Use a collision-resistant digest or reversible safe encoding over full account-scoped identity; verify the stored original identity. Do not auto-overwrite ambiguous legacy paths. Test punctuation and Unicode-normalization collisions.

### ART-04 — Some transient lookup responses can suppress artwork for seven days

**Severity/confidence:** P2; high confidence for malformed successful response and non-5xx classification.

**Sequence:** HLSArtwork classifies every HTTP status except 5xx and 200 as miss, and invalid JSON as miss (HLSArtwork.swift:24-38). If cover fallback is judged nonanimated, AnimatedArtworkStore records a negative result for seven days (:143-159). Thus a transient 404/429, proxy HTML, or malformed 200 can suppress a valid image. Network exceptions and 5xx are correctly transient; media download failures do not record a miss (:109-112, :137-138).

**Protection:** Negative entries have retryAfter; transient outcomes and failed downloads do not become a negative cache (:14-23, :81-85).

**Fix:** Distinguish explicit valid no-result from retryable status and malformed payload. Only cache a negative after successful, valid lookup plus valid nonanimated fallback. Add fixtures for 404, 429, 500, HTML 200, malformed JSON, valid empty JSON, timeout, and nonanimated cover.

### ART-05 — Remote art and conversion have no byte/frame/duration budget or cancellation checks

**Severity/confidence:** P2 resource risk; high confidence caps are absent, impact unmeasured.

**Sequence:** HLS media and playlist data are loaded whole into memory (HLSArtwork.swift:43-60, :69-73); animated cover fallback loads full bytes before ImageIO inspection (AnimatedArtworkStore.swift:179-195). AnimatedImageConverter iterates and decodes every frame, with no input-byte, frame-count, aggregate-duration, input-dimension, or output-size cap; output side is limited to 1080 px, but source frames are created before resize (AnimatedImageConverter.swift:11-25, :53-75). No Task cancellation check exists in the frame loop. Store work is an unstructured deduplicated task awaited by callers, not canceled when a view disappears (AnimatedArtworkStore.swift:81-91). LockScreenClip exports a high-quality crop with no duration/resolution cap or cancellation check (LockScreenClip.swift:13-64). Oversized authenticated cover art or mirror media could consume substantial memory/CPU; no OOM was reproduced.

**Protection:** Requests have timeouts; HLS validates HTTP status and playable video track, uses a temporary file and cleans invalid media (HLSArtwork.swift:42-73). Converter caps encoded output dimensions and uses a pixel-buffer pool (AnimatedImageConverter.swift:22-47, :60-75). Nuke caches are bounded. None limits source data or work.

**Fix:** Stream to bounded temporary files; cap body size, dimensions, frame count, total duration, and output size before conversion; use static-cover fallback on limit breach. Check cancellation between frames and cancel writer/export; clean temporary files in defer. Bound conversion concurrency. Validate memory/CPU on older devices.

### ART-06 — Lock-screen file handlers have no file lease

**Severity/confidence:** P2 reliability; medium confidence (no in-app general MP4 purge caller found).

**Sequence:** MPMediaItemAnimatedArtwork handlers capture file URLs (NowPlayingAnimatedArtwork.swift:31-49), but no lease protects those paths. Store delete removes source/crop files (AnimatedArtworkStore.swift:71-79); partial variant failure/fallback may also remove them (:120-126, :143-147, :188-191). If an OS cache purge or replacement occurs while MediaPlayer/AVPlayer retains a handler, a later request can reference a missing path. The app’s next lookup checks file existence and can refetch (:44-52), but that cannot repair a handler already retained by the system.

**Protection:** NowPlaying artwork ID includes size and modification time to avoid reusing a failed system cache identity after re-encode (NowPlayingAnimatedArtwork.swift:25-37). NowPlayingCenter verifies track/album before merging (NowPlayingCenter.swift:140-154). Caches are refetchable; no app-level general purge was found.

**Fix:** Write immutable generation-specific files; atomically update a manifest/current pointer; retain prior generations while Now Playing or players may reference them, then reap safely. Handle missing-file requests with static preview/republication where supported. Test delayed lock-screen reads after replacement, purge, and track switch.

### ART-07 — Palette dictionaries are unbounded for the process lifetime

**Severity/confidence:** P3; high confidence in no eviction, user impact unmeasured.

**Sequence:** PaletteCache.entries and main-actor recent retain each palette by cover ID and never evict (ArtworkPalette.swift:23-43, :149-153). Broad library browsing can accumulate entries. Each value is small; this is not decoded-image memory.

**Protection:** Extraction work is bounded at 40x40, six clusters/eight rounds; Nuke cache is capped (ArtworkPalette.swift:45-71, :131-146; ArtworkLoader.swift:28-38). No palette LRU/count or memory-warning clearing exists.

**Fix:** Add a modest LRU/count bound shared by both lookup caches or clear recent on memory warning. Measure before setting a cap or claiming impact.

### LYR-01 — Late lyrics result can replace lyrics for a newly selected track

**Severity/confidence:** P2; medium-high confidence from absent post-await guard; reproduce SwiftUI scheduling.

**Sequence:** LyricsView’s task is keyed only by song ID and writes lyricsList, rebuilds the timeline, and clears loading after await without checking Task cancellation or current account/song (LyricsView.swift:123-132). If view state is reused and A completes after B begins, A can write stale state. Account switch with same song ID is not a new task ID. LibraryRepository captures a DB but does not revalidate generation after remote await; a stale result may be returned from the previous session (LibraryRepository.swift:252-292).

**Protection:** .task(id:) cancels old work; repository retains the DB it started with rather than deliberately querying a different DB. DB rows are account-scoped. Cancellation is cooperative, not a guard around state assignment.

**Fix:** Key by account/session generation and song ID; check cancellation/token/current player song before all state writes. Recheck generation before caching remote results. Test delayed A success/error after B load, same ID across accounts, dismissal/reopen, and account teardown during fetch.

### LYR-02 — Lyrics offsets bleed across accounts with reused IDs

**Severity/confidence:** P2; high confidence in global storage semantics, collision occurrence is data-dependent.

**Sequence:** A sync offset for ID 17 is stored in one global map and read for B’s different song with ID 17 (LyricsOffsetStore.swift:11-16, :49-85). It changes active line, tap seek, and karaoke timing, not just the badge (LyricsView.swift:86-98, :169-174, :280-314; LyricsTimeline.swift:56-63).

**Protection:** Keyed by song ID rather than title/artist; account UUID is absent. AppModel reloads the shared store after backup restore (AppModel.swift:487).

**Fix:** Namespace by account UUID and song ID; define conservative migration and removal policy. Test matching IDs with different lyrics on two servers and backup restore during edit.

### LYR-03 — Binary search assumes ordered lyrics timestamps

**Severity/confidence:** P2 correctness; high confidence in precondition gap, provider violation is not established.

**Sequence:** LRCLIB lines retain source order and no monotonicity check is applied (YouTubeLyrics.swift:61-70). Navidrome lyrics likewise enter LyricsTimeline without normalization (LyricsView.swift:86-98). Timeline carries forward untimed starts and binary-searches the resulting array (LyricsTimeline.swift:31-69). Decreasing remote timestamps can therefore select the wrong active line. Enhanced word tags are also not checked for monotonic times (:71-107).

**Protection:** Empty, before-first, and after-last times are handled safely (LyricsTimeline.swift:33-38); plain lines without tags remain readable. No sort/validation exists.

**Fix:** Validate remote timeline; reject impossible times and either stable-sort a separate timing index or preserve a provider-defined line ordering with explicit mapping. Define duplicate timestamps; validate enhanced words. Test out-of-order, duplicate, untimed, invalid, and backward-seek cases; ensure active line, highlight, and tap seek agree.

### LYR-04 — LRC parser accepts unbounded timestamp digits without checked conversion

**Severity/confidence:** P2 robustness; high confidence bounds absent. Confirm exact out-of-range Int conversion behavior in test environment before assigning crash likelihood.

**Sequence:** Regex accepts arbitrary digits for minutes and seconds; values convert through Double, then to integer milliseconds without finite/range checks (YouTubeLyrics.swift:61-70). Seconds are not restricted below 60. Extreme/malformed upstream text can create invalid times or a nonrepresentable conversion rather than a controlled rejected line. No response-byte or line-count bound is visible in the lookup path (:37-43).

**Protection:** Non-numeric timestamps are rejected; request timeout is 12 seconds (:37-43). No magnitude validation.

**Fix:** Parse checked integer arithmetic, enforce timestamp range and seconds rules, cap response bytes/line count, and drop invalid lines while retaining valid text where possible. Test huge digits, seconds >=60, malformed fractions, and valid fractions. Ensure controlled failure, not process crash.

### LYR-05 — YouTubeLyrics caches transient empty results indefinitely per process

**Severity/confidence:** P2 usability; high confidence.

**Sequence:** LRCLIB timeout/non-200/invalid JSON returns nil; YouTube fallback may also fail or be empty; the actor caches [] by song ID permanently until process restart (YouTubeLyrics.swift:10-28, :40-59). A short outage can remain “No lyrics available” after connectivity returns.

**Protection:** LRCLIB synced results are preferred, plain results and YouTube plain lyrics are fallbacks; timeout/logging exist (:13-27, :37-57). Empty legitimate result and transient error share one cache representation.

**Fix:** Distinguish definitive no-match from transient error; retain positive results with bounded TTL and retry failures after connectivity recovery or short backoff. Test timeout then success within the same process.

### CFG-01 — Remote YouTube config is decoded but not bounded or semantically validated

**Severity/confidence:** P2 reliability/resource boundary; high confidence on absent checks, low-to-medium likelihood of harmful public-source data. No exploit or code execution is claimed.

**Sequence:** fetchText/fetchServerTable load complete bodies with no byte cap (YouTubeConfigStore.swift:119-140). Override decoding accepts optional schema and arbitrary field counts/string lengths (YouTubeConfigStore.swift:142-149; YouTubeConfig.swift:115-124). Server entries get type checks but host, name, version, User-Agent, IDs and associated strings have no domain/range/length validation (:167-183). BitChord regexes scan the entire input (:217-261). YouTubeMusic interpolates host into an HTTPS URL, emits profile fields as request headers, iterates player order, and submits search params (:254-291, :374 onward). Bad values can break requests, induce excess parsing/body work, or select unsuitable fallback profiles.

**Protection:** Bundled defaults remain available; refreshes coalesce and write atomically. Calls have timeouts (YouTubeConfigStore.swift:3-7, :70-75, :108-139). Scheme is hardcoded HTTPS (YouTubeMusic.swift:272-285); BitChord profile names pass a finite map (YouTubeConfigStore.swift:186-196); config is data-only. No arbitrary execution is shown.

**Fix:** Cap response bytes, clients/order/search keys/string lengths; validate schema, allowed keys/hosts, header-safe strings, and numeric ranges. Bound parser work and reject malformed data without advancing freshness. Test oversized JSON/Kotlin, unknown schema, control chars, invalid hosts, excessive arrays, and unknown music client while preserving bundled fallback.

### CFG-02 — A stale active-server config response may merge after rebinding

**Severity/confidence:** P3 consistency; medium confidence in timing window; no library/media-account leak demonstrated.

**Sequence:** ServiceWiring updates YouTubeConfigStore’s server URL on session change (ServiceWiring.swift:152-155). performRefresh awaits server and public sources, then merges the returned server table into global stored config without checking source generation (YouTubeConfigStore.swift:78-105). Actor suspension permits a server rebind during that interval. The server table is client/protocol metadata, not user library content; B may temporarily use A’s table, but this is not a demonstrated disclosure.

**Protection:** Structurally valid versioned entries only are merged (:167-183); refresh is coalesced and saved atomically (:70-75, :108-115).

**Fix:** Capture active server identity/generation when refresh starts and discard/isolate its table after a rebind; keep public source merges independent. Test delayed A response after switching to B.

## Cases checked and cleared

- Artwork looping is muted, offscreen/background/Reduce Motion aware, and does not own audio (`AnimatedArtworkView.swift:4-20, :81-118`). Player background TimelineViews pause when not playing or Reduce Motion is enabled (`PlayerBackgroundView.swift:114-201`). Do not claim these timers run indefinitely in background.
- FullPlayerView and PlayerBackgroundView have song-ID tasks and cancellation guards; NowPlayingCenter has cancellation and current-ID checks. The gap is incomplete generation protection plus missing guards in HeroArtworkView/LyricsView, not absence of cancellation everywhere.
- Palette extraction is 40x40; Nuke caches have limits. Remaining palette concern is dictionary count, not image decoding alone.
- Negative artwork caching is intentional and bounded to seven days; exceptions/5xx and failed media download are transient. The concern is classifying malformed 200 and non-5xx responses as definitive misses.
- Now Playing artwork IDs incorporate file size/modification time; this avoids stale OS cache identity but does not lease the file.
- Library lyric rows are per-account; shared offsets/art caches are the explicit shared-ID risks. No claim that every lyric result is stored globally.
- Config is data-only; HTTPS scheme and BitChord name mapping are real controls. Finding is missing bounds/semantic validation, not executable code injection.
- No in-app general animated-art purge action was found. OS Caches eviction and explicit file replacement are distinct concerns.

## Regression and device gates

These are proposed validations, not tests already run.

1. **Artwork identity/replacement:** A/B with same albumId/coverArtId but distinct bytes; IDs that sanitize to same path; switch account while m8tec lookup, cover conversion, palette extraction, and lock-screen generation are delayed; same song ID in FullPlayer, PlayerBackgroundView, HeroArtworkView, and NowPlayingCenter. Ensure old completion only fills its own scoped cache.
2. **Negative result/cache purge:** Valid miss; 404/429/500; malformed JSON and HTML 200; timeout; invalid media; nonanimated fallback; retry after seven days/short transient backoff. Remove/purge base/crop files while view, AVPlayer, or lock-screen handler holds the URL, then request again.
3. **Resource limits:** Huge playlist, media body with absent/false Content-Length, enormous cover dimensions, high frame count/duration, bad frame metadata, cancellation during conversion/export, low storage, memory warning, simultaneous square/tall work. Measure memory/CPU on an older supported device and assert cleanup/caps.
4. **Lyrics lifecycle/identity:** Delay A until B selected; same ID after account switch; view dismissal, rapid queue replacement, teardown during repository fetch, offset edit during replacement, backup reload during adjustment. Verify no stale lyrics/offset/seek or old-generation cache write.
5. **Lyrics parsing/timeline:** Out-of-order/duplicate timestamps, untimed lines, invalid seconds, huge minute fields, empty/huge line counts, enhanced tags with nonmonotonic times, extreme offsets, backward/forward seek, pause/resume. Verify active line, karaoke, tap seek, and badge use consistent validated timing.
6. **YouTube lyrics/config:** LRCLIB timeout then success; legitimate no-match; malformed JSON; YouTube fallback unavailable then available; same-process retry. Race active server A response with B rebind. Test oversized bodies, malformed/unknown schemas, giant Kotlin text, regex stress inputs, header controls, unknown client/order, missing fields; confirm bounded work and safe bundled fallback.

## Priority summary

- **P2 before broad release:** account-aware art/offset identity (ART-01, LYR-02); stale state guards (ART-02, LYR-01); timeline/LRC validation (LYR-03/04); retryable YouTube lyric errors (LYR-05); resource bounds for artwork/config inputs (ART-05, CFG-01).
- **P2/P3 targeted reliability:** negative-cache classification (ART-04); lock-screen file-generation lifetime (ART-06); active-server config generation (CFG-02); filename collision resistance (ART-03).
- **P3 measured maintenance:** palette eviction (ART-07); profile before setting limits or claiming user impact.

No application edits, compile, simulator, device run, network fetch, or live-service action was performed for this report.
