# Handoff: full-app bug hunt (2026-11-18)

Branch `audit/full-debug`. Goal: detailed bug hunt across the whole app, iPhone + iPad, portrait + landscape:
UI/UX, Duet, Knight Music, Streamora, Knight (Hermes) messages and replies, notifications (live download
notifications included). Fix until everything is good. Don't use Gemini. Code it yourself (no parallel subagents).
Verify every change in CI. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Done (pushed)
- Merged fix branches F (browse UI), G (player/settings UI), H (cross-cutting) into this branch.
- `c2f47dc` (BUILD OK): landscape detail headers (Album/Artist/Playlist use the side-by-side header when
  `verticalSizeClass == .compact`, smaller art), no black bars beside the notch (`AlbumBackdrop`
  ignoresSafeArea top+horizontal, artist hero `.backgroundExtensionEffect()`). Hermes streaming: `streamGeneration`
  bump on stop/send, failed runs saved as failed (not completed), `isStreamLive`, strict-weak-order sort fix,
  first message titles a "New Chat".
- `ccdc54c`: Knight chat Try Again on failed replies, "Knight is answering another chat…" composer prompt,
  VoiceOver labels. CI run 44338745957 was still in progress at handoff; check it first.
- Reviewed, fine as is: `TransferActivityController` (download Live Activity + completion/failure alerts),
  `NavidromeImportCenter` waits for Hermes idle.

## Next
1. Confirm CI for `ccdc54c` is BUILD OK (`gh run view 44338745957`).
2. Run the UI audit: `gh workflow run ui-audit.yml --ref audit/full-debug` (it only auto-runs when the commit
   message contains `[audit`; the last dispatch, 44338576682, was cancelled by a push). Download the `audit-*`
   artifacts, review iPhone + iPad portrait/landscape shots against `ref/`, fix what's wrong. Check the landscape
   fixes above actually look right.
3. Review `NavidromeImportCenter`, `ArrivalWatcher`, and the YouTube views + parser for bugs.
4. Streamora (Duet) pass: `Duet/`, `Streamora/` bridge and VLC player, shake switch, shared lock screen.

Old desktop-port handoff moved to `notes/HANDOFF-desktop-2026-10-16.md`.
