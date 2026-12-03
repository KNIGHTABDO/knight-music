# Round 3: YouTube search (Phase D rest) + recognition (Phase E) + stability (Phase F)

Rounds 1–2 are already in the working tree: read them, build on them, don't undo them.
Implement from `docs/PLAN-PERF-STREAMING-SEARCH-RECOGNITION.md`:
- Phase D: S2, S4, S5, S6, S7, S8, S9 (S1/S3 are done; reuse the SearchSession from round 1).
  Use the real InnerTube responses the existing parser already handles; for the unfiltered search, top result card,
  "Did you mean" and continuations, read `YouTubeParser.swift` and extend it carefully (optional chaining, no force unwraps).
  Locale: derive `hl`/`gl` from `Locale.current` with "en"/"US" fallback.
- Phase E: E1–E8. App side: `KnightMusicWidgets/Shared/RecognitionClient.swift` (RecognitionLoop), ShazamService.swift,
  MusicRecognitionSheet.swift, YouTubeTrackMatcher.swift. Server side: `server/automix/` (recognize.py, service.py, auth,
  `deploy/knight-automix.service`). For E5 keep the AutoMix analysis jobs low priority: only the HTTP service/recognize path
  gets normal priority (e.g. lower the priority inside the analysis worker with os.nice instead of the whole unit).
  Server must stay compatible with the current app version (old clients keep working).
- Phase F: every item.

Pay special attention:
- Recognition overlapping tries: max 2 uploads in flight, first match wins, cancel the rest, respect the 30 s total cap.
- The recognition widget/extension target also compiles `KnightMusicWidgets/Shared/`: keep that code free of app-only types.
- Python: keep it runnable with the existing venv/requirements (no new packages). Check syntax with
  `python3 -m py_compile <file>` (that is the only check you may run).
