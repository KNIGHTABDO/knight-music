# Plan: never-stop playback, fast streaming, better YouTube search, fast recognition

Status: PLAN ONLY (nothing fixed yet). Written 2026-11-28 on branch `perf/instant-streaming`.
Source reports: `notes/perf-audit/findings-{claude,gemini,gpt}.md` (IDs below = line number of the `###` title).
Implementer: Codex (GPT 6.1 Sol) per phase, Claude reviews the diff, CI is the compiler (`.github/workflows/ios.yml`).

---

## 0. Verification summary

Legend: **C** = confirmed in code, **P** = partly true (real issue, but smaller or different than claimed),
**L** = plausible / likely (code shape matches, not traced end to end, low risk), **F** = false.

| Model  | Findings | C  | P | L  | F |
|--------|---------:|---:|--:|---:|--:|
| Claude | 21       | 18 | 1 | 2  | 0 |
| Gemini | 26       | 16 | 6 | 2  | 2 |
| GPT    | 50       | 27 | 2 | 21 | 0 |

**False / corrected claims**
- Gemini 137 "setRate(atHostTime:) throws": false. Every call site sets `automaticallyWaitsToMinimizeStalling = false` first
  (AutoMix.swift:472, :651; Retempo.swift:89). BUT a real bug is next to it (see N1 below).
- Gemini 144 "MixTap allocates on the real-time thread": mostly false. Arrays are made in `prepare`, `process` uses
  `withLockIfAvailable` snapshots. Only `item.audioMix = mix` mid-playback is a small risk.
- Gemini 115 "adoptTwin crash": no crash (`canInsert` guards it, Retempo.swift:97-118), but the preloaded next song is
  **silently dropped**. So: gapless/next-song is lost after a tempo change.
- Gemini 130 "task dictionary race": the dict is NSLock-protected (false), but `respond`/`finishLoading` from a detached
  Task off the loader queue is a real (smaller) risk.
- Gemini 85 "n-throttle / signatureCipher": cipher formats are not broken, they are **skipped** (only direct-URL itag 140/139).
- GPT 231 "failures become No Results": only when ONE category fails, that category silently disappears.
- AnimatedArtworkView does NOT stop music (own muted player). Sleep timer pause is user-chosen.

**New findings (found during verification)**
- **N1** After a retempo (Retempo.swift:106) or AutoMix resync (AutoMix.swift:649-650) the main deck keeps
  `automaticallyWaitsToMinimizeStalling = false`. On a stream it then plays until the buffer is empty and stutters/stalls.
- **N2** Restoring the server play queue (PlayerEngine+Persistence.swift:145-163) sets `userWantsPlaying = false` and
  loads with `autoplay: false`: if it lands while music plays, it replaces the song and pauses.
- **N3** Recognition decides how to restore audio from a flag saved at start (ShazamService.swift:182-262). If the user
  starts music during recognition, `stopCapture` calls `setActive(false)` and kills that music.
- **N4** The X button bug (below).
- **N5** Account change (`AppModel.teardownSession`, AppModel.swift:477) never stops the player or clears its queue / stream cache
  (confirms GPT 371).

---

## 1. The X button bug (CONFIRMED)

`UI/Search/SearchView.swift`:
- `.searchable(text: $query)` (:73). Body: `if trimmed.isEmpty { emptyQueryView } else if source == .youTube { YouTubeSearchResultsView(query: debouncedQuery) }`.
- `.task(id: source:query)`: empty query → `debouncedQuery = ""; searchResults = nil`; else 200 ms debounce, and
  `scope = .top` whenever the text changes.
- Tapping X (or Cancel) sets `query = ""` → the YouTube results view is destroyed together with its `@State results`.
  Coming back = new network search, skeleton, scope reset to Top. Recents are only saved on submit / pick.

**Fix (Phase 4, item S1)**
1. New `@Observable @MainActor final class SearchSession` (in `UI/Search/SearchSession.swift`), owned by `UIState`
   so it survives tab switches. Holds: `committedQuery`, `scope` per source, and an LRU cache
   `[SearchKey(source, query, scope): Results]` (30 entries, 10 min TTL).
2. Clearing the field (X) shows the **last results** under a header "Results for "x"" with a small **Clear** chip
   (removes them) instead of the empty screen. Cancel keeps them too; focusing the field again restores the text.
3. `YouTubeSearchResultsView` reads results from `SearchSession` (cache hit = instant, no skeleton) instead of local `@State`.
4. Save the query to Recents when results are shown for >1.5 s or a result is opened (not only on submit).
5. Do not reset `scope` when the query changes; reset only when the source changes.
CI check: `[shots:search]` with a scripted demo query, then cleared; compare with `ref/`.

---

## 2. Every way music stops without you asking

| # | Path | Where | Plan |
|---|------|-------|------|
| 1 | Stall never recovers (recovery is dead code) | PlayerEngine+Playback.swift:538-572 | A1 watchdog |
| 2 | YouTube network blip → song skipped | YouTubeResourceLoader + handleFailure :692-731 | A2 + C5 |
| 3 | Navidrome error → no retry (only on network change) | handleFailure | A2 |
| 4 | Preloaded next song blacklisted after 1 transient error | handleFailure | A3 |
| 5 | 5 failures → player gives up and stops | finishFailedItem | A4 |
| 6 | Nothing playable at load → `userWantsPlaying=false` + stop | load() | A4 |
| 7 | Interruption ends without `shouldResume` → stays paused | wireAudioSession :500 | A5 |
| 8 | Headphones/Bluetooth removed → pause (Apple rule) | :505-508 | A6 (setting) |
| 9 | Recognition deactivates the audio session | ShazamService.stopCapture | A7 |
| 10 | Server queue restore replaces + pauses | Persistence :145-163 | A8 |
| 11 | Streamora movie takes focus → pause | DuetMedia.swift:40-56 | A9 |
| 12 | Intro film `setActive(false)` | IntroFilmController.swift:128 | A7 |
| 13 | Audio session activation fails silently | AudioSessionController | A10 |
| 14 | Stalling flag left off after tempo change → stutter | Retempo/AutoMix (N1) | A11 |
| 15 | Overlapping failure handoffs | handleFailure :720 | A12 |
| 16 | Broken downloaded file always wins over the stream | resolve() | B8 |
| 17 | End of queue (normal) / sleep timer (chosen) | — | keep; optional "keep playing similar" exists via radio |

---

## Phase A — Never-stop policy (do first; biggest user pain)

Rule: **if `userWantsPlaying == true`, only the user (or sleep timer / end of queue) may make it false.**
Every automatic path must retry or move on, never just stop.

- **A1 Real stall watchdog.** New `PlaybackWatchdog.swift` (MainActor, `Task` loop every 1 s, not the periodic observer).
  Inputs: `userWantsPlaying`, `player.timeControlStatus`, `currentTime` progress, `AVPlayerItemPlaybackStalled`
  and `AVPlayerItemFailedToPlayToEndTime` notifications, `isPlaybackLikelyToKeepUp`.
  Ladder when no progress while user wants play: 3 s → `play()` kick; 8 s → reload same song at same position
  (renewed URL for YouTube); 20 s → reload with fallback (server `yt/audio` / transcoded mp3 for Navidrome);
  45 s → skip to next and show a banner. Reset the ladder only after 5 s of real progress.
  Findings: Gemini 22, GPT 9, Claude 14. Remove the dead check in `timeTick`.
- **A2 Retry on error at the same position.** In `handleFailure`: classify error (network/timeout/403/410/decode).
  Transient → rebuild the item at `currentTime`, backoff 0.5/1/2/4 s, up to 4 tries, YouTube with
  `YouTubeMusic.invalidate` + re-resolve. Only "decode/unsupported" skips at once. Claude 14/51, Gemini 60/92, GPT 123/157.
- **A3 No blacklist on transient errors** of the prepared next item: drop it and rebuild later. Claude 28.
- **A4 Failure budget**: reset only after 5 s of progress (not on `readyToPlay`); when the budget runs out, wait for
  network (`NWPathMonitor`) and resume instead of `userWantsPlaying=false`. GPT 25.
- **A5 Interruptions**: on `.ended` without `shouldResume`, resume anyway if `userWantsPlaying` and the interruption
  was short (<30 s) and not a phone call (`AVAudioSession.InterruptionReason`). Keep user intent.
- **A6 Route lost**: keep Apple's pause by default, add setting "Keep playing on speaker when headphones disconnect" (off).
- **A7 Recognition / intro film audio session**: `stopCapture` decides from the **current** `player.userWantsPlaying`,
  never deactivates if the player wants play; restores `.playback` category first. Same check in IntroFilmController.
  GPT 313, N3.
- **A8 Server queue restore**: if something is playing (or was started in the last 30 s), don't replace it; offer a
  small "Continue from other device" banner instead. N2.
- **A9 Streamora movie**: keep the pause (two audio sources at once is worse), but always resume when the movie loses
  focus if music was playing, even if the intermission setting is off — or make it a clear setting. Ask user preference in review.
- **A10 Session activation failure**: retry activation 3× (0.3 s apart); if still failing show banner, keep intent. GPT 65.
- **A11 Stalling flag**: after retempo/resync, restore `automaticallyWaitsToMinimizeStalling = true` once the
  synced start has happened (or right after `setRate(atHostTime:)` returns). Gapless twin adopt: re-insert the dropped
  next item via a fresh `AVPlayerItem` (items can't move between players). N1, Gemini 115.
- **A12 One handoff at a time**: `isRetryingHandoff` guard + generation token on all failure Tasks. GPT 33.

Files: PlayerEngine+Playback.swift, PlayerEngine.swift, new PlaybackWatchdog.swift, AudioSessionController.swift,
PlayerEngine+Persistence.swift, ShazamService.swift, IntroFilmController.swift, Retempo.swift, AutoMix.swift, SettingsStore.
Test (CI + device): airplane mode for 10 s mid-song (Navidrome and YouTube) → resumes same spot; Recognize while playing
and while paused; start music during recognition; tempo change then wait for next song (gapless kept).
Risk: medium (core playback). Split into 2 Codex tasks: A1-A4+A12, then A5-A11.

## Phase B — Fast start (Navidrome + general)

- **B1 Start first, everything else later**: in `activate`, run `prepareNext`, `planAutoMix`, `syncCache`, offline
  downloads only after the first `readyToPlay` + 3 s (or first 10 s buffered). Extend the existing `holdUntil` in
  StreamCache to DownloadManager. Claude 7, Gemini 29/230, GPT 83.
- **B2 No double download** of the current song (stream + cache job at the same time): cache it from the stream later
  or skip the cache job for the playing song while it streams. PlayerEngine+Playback.swift:397-399.
- **B3 Lock-screen artwork off the tap path**: set title/time first, artwork in a detached task. GPT 387.
- **B4 Address**: `play()` waits up to 1.5 s for `isResolvingAddress` (like `resume()`), and `servicesDidChange`
  reloads the current item at the same position when base URL changes. Gemini 39, GPT 91.
- **B5 Fix offline check** in `prefetchUpcomingYouTube` (use "has internet", not `!services.isOffline`). Gemini 104.
- **B6 Format**: default to a transcoded format on cellular (e.g. opus/aac 256) and raw on Wi-Fi/LAN; add
  `estimateContentLength=true` when transcoding. Claude 21, Gemini 53, GPT 99/107.
- **B7 Buffer**: set `preferredForwardBufferDuration` (e.g. 20 s streaming, 0 local); keep
  `automaticallyWaitsToMinimizeStalling = true` for streams. Make `kickStartIfBuffered` work when duration == 0 and
  reset its 3 kicks per song. Gemini 46.
- **B8 Downloaded files**: check them off the main actor (no sync FileManager in `resolve`), and if a local file fails
  once, mark it bad, fall back to the stream, re-download in background. Claude 35, GPT 17.
- **B9 Cold launch**: move `StreamCache.configure` (DB read + file scan + orphan delete) and queue restore off the
  main actor. Gemini 151, GPT 379.
- **B10 Account change**: `teardownSession` stops the player, clears queue, cancels cache jobs. GPT 371, N5.
- **B11 Cache**: generation token so a cancelled job can't store into a cleared cache; trim under the lock after store;
  cache key includes quality. GPT 41/115/197.

Test: time-to-first-audio log (`PlaybackLog` "startup") on device; target < 1.0 s LAN, < 2.5 s Tailscale/cellular.

## Phase C — YouTube streaming

- **C1 Race clients**: resolve with 2–3 clients in parallel (`withTaskGroup`), first good wins, 6 s timeout each,
  instead of serial 20 s waits. Keep `lastGoodClient` first. Claude 58, GPT 141.
- **C2 Don't block on the head**: return the URL right away; verify with a tiny 64 KB range (`bytes=0-65535`, must be
  206 + right Content-Range) in parallel; mark `lastGoodClient` only after it passes. GPT 133/165.
- **C3 Copy in big blocks**: replace `for try await byte in bytes` (resolver head + loader) with a
  `URLSessionDataDelegate` that receives `Data` chunks and calls `dataRequest.respond(with:)` per chunk. Claude 72, Gemini 78.
- **C4 Read-ahead**: one shared per-item buffer (ring of chunks), fetch next 2 chunks while the current one plays,
  bigger chunks after start (512 KB → 2 MB), all requests for the same item share it. Claude 65, GPT 173.
- **C5 Retry inside the loader**: timeouts / connection lost → retry the same range 3× with backoff before failing
  the request; 403/410 → renew URL and continue at the same offset (any number of times, not once). Gemini 92, GPT 157.
- **C6 Thread safety**: all `respond`/`finishLoading` on the loader's delegate queue. Gemini 130 (partly).
- **C7 Accept 200**: if the CDN ignores Range and returns 200, slice the body instead of failing. Claude 79.
- **C8 Server fallback streams**: `yt/audio/<id>` served with Range support on the server, client plays it as a
  normal stream instead of downloading the whole file first. GPT 149/205.
- **C9 More formats**: also accept opus/webm direct URLs as a fallback (AVPlayer can't play webm → only for download
  path via server transcode); keep cipher formats skipped unless a JS solver exists. Gemini 85, GPT 189.
- **C10 Housekeeping**: trim the `streams` dict (expired entries, max 200); prefetch the real successor and redo it
  when the queue changes. GPT 181/213.

Test: YouTube song start time log, 10 s airplane blip mid-song, 3-hour-old queue (expired URL) resume.

## Phase D — YouTube Music search

- **S1** X/Cancel keeps results (section 1).
- **S2 One fast call first**: unfiltered InnerTube search first → show Top result + mixed shelves at once; the 5
  filtered category calls load in parallel and **fill in as each one arrives** (no waiting for the slowest).
  A failed category shows "Couldn't load songs · Retry" instead of vanishing. Claude 88, Gemini 162/169, GPT 223/231/239.
- **S3 Debounce 350 ms + cancel** the previous search Task; keep old results visible (dimmed) while the new ones load,
  no skeleton flash; clear old errors when the query changes. Gemini 176, GPT 247.
- **S4 Suggestions**: wire `YouTubeMusic.suggestions()` (:163) into `.searchSuggestions` while typing (cheap, 150 ms
  debounce). Claude 95, GPT 279.
- **S5 Paging**: continuation token per category, "load more" at the end of the list. Claude 102, Gemini 187.
- **S6 "Did you mean"** from the unfiltered response; **Videos** scope; locale from device (`hl`/`gl`). Gemini 169/187, GPT 287.
- **S7 Cache**: results in `SearchSession` LRU (S1). Claude 109.
- **S8 Tap a song** = play that song + YouTube radio after it (not the unrelated search list). Gemini 187.
- **S9** Library matching must never block or skip a playable YouTube result. GPT 255.
CI: `[shots:search]` + device test on typing speed.

## Phase E — Music recognition

- **E1 First try at 3 s** (not 5): `attemptOffsets = [3, 6, 10, 15, 22, 30]`. Claude 139, Gemini 198, GPT 297.
- **E2 Overlap tries**: start the next clip upload without waiting for the previous answer (max 2 in flight), first
  match wins, cancel the rest. GPT 305.
- **E3 Endpoint**: use the address the app already resolved (AddressResolver) first; others only if it fails, with a
  2 s connect timeout. No 12 s dead-address waits. Claude 125, Gemini 205.
- **E4 Timeouts aligned**: client 22 s total per try, server 20 s; or server returns "no match yet" fast. Claude 132.
- **E5 Server**: remove `Nice=10`, `CPUWeight=20`, `IOSchedulingClass=idle` for the recognize path (or a separate
  service); HTTP/1.1 keep-alive (`protocol_version = "HTTP/1.1"`); reuse one `Shazam()` and one event loop;
  auth cache keyed by user (stable salt per session from the app). Gemini 67/212.
- **E6 Smaller upload**: 12 s mono 16 kHz is ~384 KB; send 8 s for the first try, or FLAC/AAC encode. Claude 118, Gemini 219.
- **E7 Session safety**: A7; restart failure → stop the run with an error, not stale audio (GPT 321); run token so a
  cancelled run can't overwrite a newer one (GPT 329).
- **E8 After match**: show result first, library check + YouTube lookup in background, indexed query instead of
  `LIKE '%title%'`. Claude 146/153, GPT 337/345.
Test: time from tap to result (log), target < 6 s for clear music.

## Phase F — Stability leftovers (low)

- Guard `Int(x * 1000)` on non-finite times (LyricsView.swift:94/289/561/585, parser durations). GPT 49.
- Remote command focus read on main actor only; seek loop handle fix. GPT 57/73.
- YouTube playlist import off the UI actor, batch searches. GPT 395.
- Discover continuation token per feed. GPT 271. Long playlist pages lazy. GPT 263.
- Library matching index built lazily in background. GPT 411. Startup timer covers all phases. GPT 403.
- Redundant YouTube warm-up on address change. Gemini 237. Broadcast permission prompt only when needed. GPT 353.

---

## Order and how it ships

1. **Phase A** (never stop) — 2 Codex tasks, one CI build each, device test by you.
2. **Phase D S1 + S3** (X button, no flashing) — small, quick win, `[shots:search]`.
3. **Phase C** (YouTube speed) — 2 Codex tasks (resolver C1/C2/C10, loader C3-C7), server C8 separately.
4. **Phase B** (start speed) — 1-2 tasks.
5. **Phase E** (recognition) — app task + server task (server deploy needs your OK).
6. **Phase D rest**, then **Phase F**.

Each task: Codex brief in `tasks/`, `codex exec ... </dev/null` in background, Claude reviews diff, pushes, CI BUILD OK,
then a TestFlight-style IPA for you to test the listed scenario. No `[shots]` on release tags.
