# Shared rules for every Codex round (Duet v1.9 fixes)

Repo: /home/knight/Desktop/projects/knight-music (branch fix/never-stop-v1.9). Native iOS 26 SwiftUI app "Duet".
Read `CLAUDE.md` first (hard rules). The full fix plan is `docs/PLAN-PERF-STREAMING-SEARCH-RECOGNITION.md`;
the original findings with file:line are in `notes/perf-audit/findings-{claude,gemini,gpt}.md`.

## Rules
- There is NO Mac and NO Swift compiler here. Do not try to build, run tests, or install anything.
  Write code that compiles in Swift 5 mode, iOS 26 SDK, Xcode 26. Be careful with Swift concurrency
  (`@MainActor` vs `nonisolated`, Sendable captures). Use only APIs that really exist.
- Do NOT commit, push, tag or touch git. Do NOT edit CLAUDE.md, HANDOFF.md, docs/, notes/perf-audit/, tasks/, desktop/.
- Only change files needed for this round. Keep cross-module contract names stable (list in docs/CLAUDE-full-reference.md).
- Keep every existing feature working (AutoMix, gapless, retempo twins, downloads, offline mode, radio, Streamora/DuetMedia
  bridge, lock screen, CarPlay-free). Never delete a feature to make something simpler.
- Small focused files, one primary type each. New Swift files under `KnightMusic/...` are picked up by XcodeGen automatically
  (check `project.yml` sources if unsure).
- No fake data, no placeholders, no "coming soon". Errors go to the user banner and `Log`/`PlaybackLog`, never swallowed.
- Liquid Glass: Apple APIs only, glass only on controls. Semantic colors.
- Keep your console output SHORT: don't print whole files, don't run big greps or loops of commands you don't need.
  Read files with targeted ranges.

## Final report (write it to the -o report file)
At most 40 lines: per plan item ID (A1, A2, ...) one line "done / partly / skipped + why", then the list of changed files,
then any risk or thing Claude must check. Nothing else.
