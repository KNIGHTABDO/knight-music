# Lead reviewer evidence and corrections

Baseline `89f802b`, inspected 2026-11-17. This file records independent source checks and adjudication, not runtime reproductions.

## Confirmed architectural defects to prioritize

### LEAD-01 / P1: Account-scoped DB combined with global transfer state

`KnightMusic/App/ServiceWiring.swift:161–170` reconfigures the same manager on a new database. `KnightMusic/Core/Downloads/DownloadManager.swift:65–104` loads rows into existing dictionaries and pending work without clearing state, and `:22`, `:51`, `:222` use one global session/directory and song-only task descriptions. `:273–290` writes completion into whichever database is currently installed. `KnightMusic/App/AppModel.swift:458–470` closes the old database without a corresponding manager reset.

**Failure sequence:** A has completed/download-in-progress song ID X; switch to B with overlapping/different IDs; old states survive, callbacks carry no account or generation, and subsequent persistence uses B. Source confirms no ownership guard. Exact on-device timing and contents must be reproduced; do not assert a demonstrated data leak.

**Fix dependency:** Account/generation transfer identity and migration/reconciliation come before retry, concurrency or UX improvements. Old files require conservative migration; never erase all accounts' offline copies during cache reconciliation. Verify overlapping IDs, background completion, logout and closed DB writes.

### LEAD-02 / P1: Native bridge validates frame but not origin or media URL policy

`KnightMusic/Streamora/StreamoraBridge.swift:25–40` checks main frame and body shape, but no security origin. `:80–89`, `:140–146` accept arbitrary parsable URLs. `KnightMusic/Streamora/StreamoraStageController.swift:102–109` allows main-frame data/blob/about URLs and compares host without requiring HTTPS/expected port. Both facts must be considered together when testing a main-frame bridge escape. Direct iframe calls are already blocked.

**Fix:** Explicit trusted document origin plus narrow navigation policy; finite bounded payload fields; documented media scheme/provider policy. Avoid a blanket private-IP rejection if LAN streams are intentional. Test auth redirects and external providers before enabling App-Bound Domains.

### LEAD-03 / P1: Negative body length bypasses intended bounded server reads

`server/automix/automix/service.py:435–436`, `:467–468`, `:551–552` apply `min(int(Content-Length), limit)` without a lower bound. A negative length passes through to buffered `read`, which reads until EOF. Handler sockets have no locally visible request read timeout; `:577` uses ThreadingHTTPServer. Authenticated clients can therefore tie up handler threads and potentially accumulate excessive input; exposure depends on actual reverse proxy/firewall controls, not present evidence.

**Fix:** Reject negative/oversized/non-numeric lengths and unsupported framing before reading, bound actual bytes and socket time, return 400/413 consistently, limit concurrent expensive jobs. Audit all POST branches together. Validate with isolated socket fixtures; do not attack the live personal server.

## Corrections needed before final plan

- Shuffle restores original order by design in many players. Reorder semantics require a product decision; do not treat that alone as data loss.
- New UUIDs during queue undo are not automatically a bug. Demonstrate stale dependent state or categorize exact-identity restoration as an improvement.
- Background URLSession automatically resumes supported transfers. Missing explicit resume-data storage narrows to terminal-error retry, explicit pause or recreation paths; it does not prove suspension restarts all downloads.
- A missing interruption observer in VLC wrapper does not prove VLC has no internal handling. Treat OS/library behavior as device-validation risk; wrapper state coordination and swallowed activation errors remain source evidence.
- UIKit transition completion receives a finished flag and may still run on interruption. Missing explicit scene cancellation is a lifecycle test gap until stranded state is reproduced; do not call fallback branches broken when they invoke done().
- Multiple-scene failure priority depends on whether app configuration enables multiple windows. Check Info.plist/project generation before calling it a shipping iPad defect.
- Web Inspector requires eligible trusted environments. Release inspectability is a diagnostics/privacy decision; no remote exploitation demonstrated.
- Claims of missing storage refresh require checking view onAppear/task callers, not only the manager implementation.
- Performance hotspots are source-based cost hypotheses until profiled. No invented speedup percentages or battery measurements.

## Additional false-positive checks

- `server/automix/automix/songs.py:27–43` already requires Navidrome admin status and confines resolved file paths to the library root. Do not claim any authenticated user can retag/trash arbitrary music files.
- `server/automix/automix/playlists.py:32–46` already requires playlist ownership and validates synced playlist path/root. `:86–98` uses a temporary file plus os.replace. Review concurrency/metadata preservation separately from absent authorization or non-atomic write claims.
- `project.yml:96` enables multiple scenes; the related configuration also includes CarPlay. Evaluate filtering connectedScenes by expected scene role and owning window rather than assuming every scene is a normal music UI.

## Current limitations

No app edits, compile, simulator, device tests or live service mutations performed. Existing desktop source is absent. Full findings need consolidation after all agent reports are complete. This review is not yet the final plan.
