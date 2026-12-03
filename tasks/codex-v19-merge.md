# Resolve the merge of origin/main into fix/never-stop-v1.9

A `git merge --no-commit origin/main` is in progress in /home/knight/Desktop/projects/knight-music.
Branch side (HEAD) = the v1.9 work: watchdog/never-stop (round 1), fast start + YouTube range loader (round 2),
YouTube search/recognition/stability (round 3). Main side = 30 commits shipped as Duet 1.1.0–1.1.2
(per-account queue/stream cache, handoff retry, RemoteCommands seek generation guard, StreamCache locking/purge,
YouTube index perf, Autoplay ∞, station dedupe, Streamora VLC session, etc.).

Conflicted files (35 hunks): AppModel.swift, PlayQueueStore.swift, PlayerEngine+Playback.swift, PlayerEngine+Station.swift,
PlayerEngine.swift, RemoteCommands.swift, StreamCache.swift, YouTubeLibraryIndex.swift, YouTubeMusic.swift,
YouTubeResourceLoader.swift, YouTubeLibraryMatching.swift (find them with `git diff --name-only --diff-filter=U`).

## Do
- Resolve every conflict so BOTH sides' behavior survives. Never drop a feature or fix from either side.
  Understand each side first: `git log --oneline 5b520a6..origin/main -- <file>`, `git show <sha> -- <file>`,
  and `git diff 5b520a6 HEAD -- <file>` (read-only git only).
- Where both sides fixed the same problem differently, keep the more complete one and fold in the other's extra cases.
- Also check NON-conflicted auto-merged code for semantic clashes: duplicate declarations, renamed/removed symbols one side
  still calls, a property both sides added under different names, two retry mechanisms fighting each other
  (main's handoff retry vs the branch's PlaybackWatchdog: make them cooperate, e.g. one generation/one owner per item,
  so a failed item is never retried twice in parallel nor finished twice). `grep -rn` targeted symbols to verify.
- Remove all conflict markers. Only edit files under KnightMusic/, KnightMusicWidgets/, server/ as needed.
- Swift 5 mode, iOS 26 SDK; no compiler here, so be careful (isolation, Sendable, exhaustiveness, unused vars are fine).

## Don't
- No git add/commit/merge --abort/checkout/reset/stash. No builds. Keep console output short.
- Don't edit CLAUDE.md, HANDOFF.md, docs/, notes/perf-audit/, tasks/, desktop/.

## Report (-o file, ≤30 lines)
Per file: how each hunk was resolved in one line. Then any semantic clash found and fixed. Then risks Claude must check.
