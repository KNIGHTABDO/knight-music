# Round 2: fast start (Phase B) + YouTube streaming (Phase C)

Round 1 (never-stop watchdog, retries, search session) is already in the working tree: read it, build on it,
don't undo it. Implement from `docs/PLAN-PERF-STREAMING-SEARCH-RECOGNITION.md`:
- Phase B, all items B1–B11 (incl. N5 account change).
- Phase C, all items C1–C10. C8 has a server part: the Navidrome-side YouTube audio endpoint lives under `server/`
  (find the handler for `yt/audio/<id>` with grep). Make it answer HTTP Range requests (206 + Content-Range,
  Accept-Ranges) while the file is still being fetched if possible, else once cached; client side plays it as a stream.
  Keep the server code's existing style and dependencies (no new packages).

Key files: KnightMusic/Core/Playback/PlayerEngine*.swift, StreamCache.swift, PlaybackSupport.swift,
KnightMusic/Core/Downloads/DownloadManager.swift, KnightMusic/Core/API/SubsonicClient.swift, KnightMusic/App/AppModel.swift,
ServiceWiring.swift, NowPlayingCenter.swift, KnightMusic/Core/YouTube/YouTubeMusic.swift, YouTubeResourceLoader.swift,
YouTubeAudioDownloader (find it), server/ YouTube audio handler.

Pay special attention:
- AVAssetResourceLoaderDelegate: every `respond(with:)`, `finishLoading`, `finishLoading(with:)` on the delegate queue;
  handle `didCancel`. Fill `contentInformationRequest` correctly (contentType UTI for m4a = "public.mpeg-4-audio" or what
  the code already uses, contentLength, isByteRangeAccessSupported). Never buffer a whole song in memory; cap the shared
  read-ahead buffer (e.g. 8 MB per item) and free it when the item goes away.
- Parallel client race must cancel the losers and must keep `lastGoodClient` persistence working.
- Format/bitrate choice (B6) must respect any existing user setting for stream quality; only change the default.
