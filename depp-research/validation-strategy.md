# Validation and performance strategy

Proposed engineering gates for the final implementation plan. No measurements or device results are claimed here. Read with individual report reproduction scenarios and the final finding disposition table.

## Fixtures and observability first

Use synthetic fixtures only in test targets: two accounts sharing song IDs but different bytes, duplicate queue entries with unique identities, library sizes 0/1k/10k/50k, known/unknown content lengths, raw/transcoded media, invalid payloads, and metadata with Unicode/long names. Keep production behavior on real data. Add injectable transport, clock, file store and audio-owner interfaces at existing service seams, not a rewrite of every service.

Events should carry operation UUID, account hash, queue/scene revision, phase, elapsed time, byte counts and error class. Omit passwords, auth-bearing URLs/query strings, tokens and personal titles. Add OS signposts around activation, sync stages, transfer preparation/finalization, stream resolution, AutoMix prepare/start/handoff and Duet switches. Diagnostics must be bounded and user-exported with redaction.

## Correctness gates

| Scenario | Required invariant | Evidence |
|---|---|---|
| Switch accounts during download/cache/sync | A callback never mutates B DB/state/files; same song ID resolves account-correct bytes | Deterministic fake callbacks plus device background run |
| Cancel/requeue at every callback boundary | Old generation cannot complete/fail/delete new generation; concurrency count matches actual tasks | Controlled callback ordering and task inventory |
| Kill/relaunch after file move but before DB save | Reconciliation gives one valid completed file/row or recoverable queued/error; no silent loss | Crash fault injection with temp filesystem and reopened DB |
| System termination vs user force quit | Recover supported OS tasks; explain unsupported force-quit behavior honestly | Device logs and byte accounting, separately reported |
| Disk full or corrupt response | Preserve prior valid offline copy; report actionable reason; never mark bad payload completed | Temp quota/failing file store and HTTP fixture |
| Movie/music rapid switch, source replacement, delayed events | One audible owner; current owner alone publishes remotes/Now Playing | State-machine tests and real VLC/WebKit device run |
| Phone call/Siri/headphone removal | Respect user intent and OS resume advice; no unexpected speaker playback | Device recordings/logs and audio-route matrix |
| Hidden web/native view and web process termination | Recover visible state and useful error; no stale HUD/player lease | UI automation and process termination test |
| Bridge malformed/untrusted calls | Reject foreign origins/schemes/nonfinite values; reply exactly once; no player side effect | Native message-policy unit tests and WKWebView fixture |
| Sync failure/cancel/deletion | Preserve last valid library; no partial destructive sweep; resume safely | Fault at each page/write stage and DB comparison |
| Queue duplicate tracks, shuffle/edit/undo | Explicitly defined ordering; current entry and user edits preserved as specified | Entry-level assertions, not song ID only |
| Server invalid body/slow client | Bounded body/time/workers/processes; predictable 4xx; no live library mutation | Isolated local service with fake dependencies |
| Backup/restore interrupted or invalid | Validate before replacement, rollback recoverably, protect credentials | Roundtrip and fault-injection tests on temp stores |
| Widgets/CarPlay/broadcast | Real entitlement/container restrictions; app routes exact intended operation safely | Generated project build plus supported-device flows |

## Performance experiment protocol

Record commit/build, device/OS, library count, track codec/size, server CPU, network path/latency/loss, thermal state and power mode. Compare before/after on the same device and workload; alternate order, repeat at least five runs for latency tasks, report medians/p95 and outliers. Battery/energy needs longer controlled sessions; do not infer energy savings from a single CPU sample. Re-run only affected workloads after each change.

| Workload | Metrics | Initial proposed acceptance |
|---|---|---|
| Cold/warm launch to usable cached library | time to visible and interactive content, main-thread stalls | No dependency on network for already cached content; establish latency baseline |
| Search and scroll 50k songs | query latency, UI hitches, allocations and memory | Cancel stale searches; no full-library main-thread transform on each keystroke |
| Album 20 / playlist 500 downloads | OS wait vs wire time, useful bytes/s, retries, retransmission, app wakes | No playback underruns; no duplicate bytes from app scheduling bugs; bounded work |
| Concurrency 1/2/3 and bounded pre-submit | throughput, server transcode CPU, RTT, energy/GB | Choose measured safe default; do not require maximum instantaneous speed |
| Playback plus AutoMix plus downloads/sync | start/seek latency, stalls, transition success/fallback reason | No simultaneous audible deck outside planned mix; explain fallback |
| AutoMix preview long timeline | frame CPU and allocation cost, scroll hitches | Expensive data preparation outside repeated drawing; stable view state |
| Player/Duet paused and hidden | CPU/GPU, decoded frames, timers, network, memory | Nonessential visual rendering stops; audio policy remains correct |
| 30-minute repeated switches (100 cycles) | memory plateau, observers/timers/players/windows, idle timer | No monotonic retained-player growth; all released owners removed |
| Cache eviction / storage page | disk bytes, stale rows, eviction latency | Downloaded user-owned media never evicted as disposable cache |

Numeric latency/memory budgets must be set from baseline on the oldest supported physical hardware before performance patches are accepted. 60/120 Hz frame budgets depend on device refresh; inspect hitches with Instruments, not guessed per-view FPS.

## UX and accessibility acceptance

Provide a visible accessible music/movie switch with current-world label while retaining configured gestures. Test no-motion/Reduce Motion paths, VoiceOver, Switch Control, Dynamic Type accessibility sizes, light/dark, high contrast and one-handed dismissal. Download states need queued reason, active progress (indeterminate when length unknown), pause/cancel semantics, retry reason and completion. Offline empty states must explain whether content is unavailable or simply not downloaded and provide a reachable next action.

## Delivery gates

Follow repository build requirements for actual app-code changes: generated XcodeGen project, macOS CI compiler, targeted screenshot artifacts and visual inspection for UI changes. Add meaningful pure/state tests and isolated server tests where behavior warrants them. Compile success alone does not validate real-device audio, background transfer, entitlements or accessibility. Stage risky migrations behind recoverable versioned storage; retain backups and rollback compatibility. No destructive migration or production deployment is part of this research run.
