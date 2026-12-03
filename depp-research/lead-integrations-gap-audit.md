# Lead review: Hermes, imports and recognition gaps

Static inspection 2026-11-17 against `89f802b`. These supplement the assigned reviewers; no runtime reproduction, app edit or live service call. File:line anchors refer to current source.

## INT-01 — P1 confirmed: run.failed events can become completed messages

**Evidence:** `KnightMusic/Core/Hermes/HermesClient.swift:229–236` emits `.failed` then continues reading; `:322–324` emits `.completed(accumulatedText)` at stream EOF if no completion event occurred. `KnightMusic/Core/Hermes/HermesService.swift:339–346` only appends failure text to streaming text, and `:350–362` calls handleRunCompleted after stream termination. `:408–415` persists status completed. If finalFullText came from client fallback, it may omit the appended error text as well.

**Trigger/impact:** Server sends run.failed/error and closes normally. The UI can save a completed message with partial text, lose error context, and clear the running state. A graceful network/proxy EOF without a run-completed event also synthesizes completion rather than verifying durable run status. Exact wire event shapes depend on external Hermes service, absent here.

**Fix:** Represent terminal outcome explicitly; failure is terminal failed, graceful EOF without terminal confirmation is recoverable/disconnected. Query durable run status and reconnect with deduplication where appropriate. Do not retry startRun as a substitute for following an accepted run. Preserve partial text and error details independently. Keep existing stream-generation guard.

**Validation:** Fixtures for delta→run.failed→EOF, empty error→EOF, delta→EOF while status running, terminal completed, [DONE], cancellation and late replaced stream. Assert stored status/error/text, one completion transition and no duplicate server side effects.

## INT-02 — P2 confirmed work amplification; latency impact unmeasured

**Evidence:** `KnightMusic/Core/YouTube/NavidromeImportCenter.swift:365–391` starts a scan and polls arrival every five seconds, asking for a forced refresh when attempt % 6 == 0, including the first attempt. Import jobs run serially in `:214–220`, so a batch can repeat library-wide refresh work per song. Existing app/sync deduplication may coalesce overlapping requests but does not eliminate sequential forced requests.

**Trigger/impact:** Large YouTube playlist imported into a large library, especially across a remote link. Repeated scan/forced-sync cycles consume server CPU/network and prolong import queue drain. No speed measurement or claim of a guaranteed full fetch on every poll is made until SyncEngine force semantics are inspected.

**Fix:** Confirm exact force behavior; consolidate scan and arrival observation for a batch, use targeted expected-path/video identity lookup where API permits, back off polling and share one observation/sync stream. Keep a periodic conservative fallback for servers with unreliable scan tokens. Show accepted, downloading, indexing and confirmed states separately.

**Validation:** Record scan/sync/API call count and bytes for 1/20/500 imports in 1k/50k libraries. Require same correct arrivals with fewer repeated forced passes and no duplicate downloads after suspension/relaunch.

## INT-03 — P1 hypothesis: recognition cleanup can deactivate movie audio

**Evidence:** `KnightMusic/Core/Recognition/ShazamService.swift:182–194` samples only music player userWantsPlaying and changes shared AVAudioSession to recording. `:246–261` restores music if playerWasPlaying; otherwise deactivates the shared session. There is no Duet movie ownership check in this path. `DuetMedia` controls focus for movies separately; a widget/intent may invoke recognition while a movie owns audio.

**Trigger/impact:** Recognition initiated during VLC/web movie playback, or movie takes focus while recognition is capturing. Cleanup may deactivate the movie session or restore/resume music using stale pre-capture intent. VLC/OS behavior and entrypoint reachability require device validation, so this is not called a reproduced playback failure.

**Fix:** Make recognition an audio-owner lease in the same coordinator as music/video. Restore the current owner’s intended policy after capture, not a Boolean sampled earlier. On owner/user-intent change, drop stale resume intent. Surface permission and capture errors without leaving ownership half-switched.

**Validation:** Start recognition via app/intent/widget while music/movie/other app audio plays; switch worlds and pause manually during capture; cancel and simulate microphone failure. Verify owner, audio mode, speaker privacy and no unexpected music resume.

## INT-04 — P2 enhancement: import status lifecycle is too brief for recovery UX

**Evidence:** `KnightMusic/Core/YouTube/NavidromeImportCenter.swift:218–222` dismisses all finished jobs six seconds after queue drains. `:159–165` persists only unfinished jobs. UI toasts and conversation state retain some context, but non-Hermes fallback job history is not durable here.

**Trigger/impact:** User backgrounds app or misses a failure toast after an import batch. Completed/failed jobs can disappear before a useful retry/review action is taken. This is a product improvement rather than data corruption.

**Fix:** Keep a bounded recent-operation history with account ownership, outcome/time and explicit Retry/View in Library/Dismiss actions. Preserve durable job identity and distinguish unknown outcome from definitive failure to avoid duplicate imports. Redact sensitive server paths from export.

**Validation:** Foreground/background batch completion, failure and unknown outcomes; relaunch, account switch and retry. Confirm outcomes remain discoverable and retries check for existing import before creating new work.

## Inspected and remaining gaps

Read HermesClient streaming/status requests and HermesService stream result persistence; import queue/session/arrival/poll paths; YouTubeImporter HTTP contract; recognition capture/session cleanup. Did not validate external Hermes API/SSE schemas, YouTube provider runtime, speech dictation or all parser variants. Those remain explicit integration gates in the plan, not presumed compatibility.
