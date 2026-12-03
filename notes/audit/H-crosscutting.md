# H. Cross-cutting audit (concurrency, lifecycle, widgets, intents, Discord, feedback)

Scope: `KnightMusic/` (App, Core/Discord, Core/Backup, Core/Support/WidgetBridge, Core/Recognition, Core/Hermes/ArrivalWatcher, Core/Artwork/LockScreenClip, Intents, UI/Shell feedback), `KnightMusicWidgets/`, `KickLiveWidget/`. Read-only audit, nothing compiled or run. Paths are relative to the repo root.

Summary: 28 findings (P0 1, P1 2, P2 8, P3 17). The strongest cluster is the Discord presence path, which sends Subsonic credentials to Discord, flaps its websocket, and rides on a spoofed user-token self-bot, plus the backup that ships Discord and Hermes secrets in clear text. The second cluster is "session ends but satellite state does not": widget snapshot and recognition credentials survive logout. The third is feedback: one single-slot toast, no offline write queue, and widget / Control Center intents that fail silently. Concurrency hygiene is otherwise good: observers use tokens, timers are invalidated, detached tasks are epoch-guarded, and the BG task is registered in `App.init`. Areas not fully read: `VlcEngine` and `StreamoraPlayerViewController` timers, `DuetCoordinator` / `DuetMedia`, `LiveQuery`, `NavidromeImportCenter`, the lower half of the widget views, `MusicRecognitionLiveActivity` view code.

## P0

### [P0] Discord artwork registration sends the Subsonic u/t/s credentials to Discord
- Where: `KnightMusic/Core/Discord/DiscordPresenceService.swift:173-188` (`resolveArtworkURL` calls `ArtworkLoader.shared.coverArtURL(id:size:)`), `KnightMusic/Core/API/SubsonicClient.swift:89` and `:403-416` (`coverArtURL` / `makeURL` prepend `authItems()`, i.e. `u`, `t`, `s`), `KnightMusic/Core/Discord/DiscordAssetResolver.swift:58-76` and `:97-130` (`registerWithDiscord` POSTs the image URL to `https://discord.com/api/v10/applications/<id>/external-assets`).
- What happens: the directly resolved artwork URL is the authenticated Subsonic cover URL. Step 1 (line 58) registers it when `isPublicURL` is true (a Funnel / public HTTPS host). Step 3 (lines 72-76) registers it even when `isPublicURL` is false. Discord then fetches the URL from its servers and keeps it as the external asset behind the presence image (`mp:external/...`), so the URL, including `u`, `t = md5(password + salt)` and `s`, is stored by Discord and visible to anyone who inspects your activity. The token is a replayable credential for every Subsonic endpoint (stream, download, star, playlist edits) because the salt is shipped alongside it. For LAN or Tailscale hosts, Discord cannot fetch it, so there the leak is only the credential-bearing URL string, but it is still sent.
- Fix: never register a Subsonic URL. Build the Discord image only from public sources (iTunes / MusicBrainz lookup by artist + album, which the resolver already has at step 2), or upload nothing. If a self-hosted image is wanted, add a server endpoint on the automix service that serves a cover by an unguessable per-album HMAC path with no account credentials, and register that. Drop step 3 entirely. Rotate the Navidrome password once, since existing registered URLs may already hold a valid token (the password is the real secret).
- Confidence: high on the code path (URL builder includes auth); medium on how long Discord retains the URL.

## P1

### [P1] Discord and Hermes secrets are uploaded in clear text in the Navidrome backup playlist
- Where: `KnightMusic/Core/Backup/BackupSnapshot.swift:8` (`secretAccounts = ["hermes_api_key", "discord_user_token"]`), `:39-41` (capture into `content.secrets`), `KnightMusic/Core/Backup/AccountBackup.swift` (`BackupCodec` is zlib + base64 only, no encryption), stored in the comment of the "Knight Music Backup" playlist (`KMBACKUP1:` prefix).
- What happens: a Discord user token (full account takeover) and the Hermes API key are readable by anyone who can read that playlist comment: the Navidrome admin, other Navidrome users if the playlist is ever public, the reverse proxy / Funnel access logs, and any server backup. `KMBACKUP1:` plus base64 plus zlib is trivially reversible.
- Fix: exclude the two secrets from the backup, or encrypt the whole payload with a key derived from something that never leaves the device (CryptoKit `AES.GCM` with a key kept in a Keychain item, `kSecAttrSynchronizable` off) and ask the user to re-enter the secrets after a restore on a fresh device. Cheapest correct step: remove `discord_user_token` from `secretAccounts` first (it is the high-risk one).
- Confidence: high.

### [P1] Discord gateway reconnect storm and flapping from stale socket callbacks
- Where: `KnightMusic/Core/Discord/DiscordGatewayClient.swift:133-148` (`listenForMessages`), `:150-163` (`handleWebSocketFailure`), `:165-177` (`scheduleReconnect`, `try? await Task.sleep` at line 172), `:280-291` (`startHeartbeat`, `try? await Task.sleep` at line 286). `DiscordPresenceService.update()` calls `client.connect` on every player change.
- What happens: the receive loop's completion handler is not tied to the socket it was started for. When a socket is cancelled on purpose (reconnect, disconnect, new connect from `update()`), its pending `receive` fails and calls `handleWebSocketFailure`, which schedules another reconnect for a socket that is already replaced. Each reconnect creates a socket whose old one then fails the same way, so one track change can multiply into several IDENTIFYs. Heartbeat and reconnect sleeps swallow `CancellationError` with `try?`, so cancelled tasks continue to run and send on a closed or new socket. There is also no HEARTBEAT_ACK tracking, so a zombie connection is never detected. Repeated IDENTIFYs within seconds trip Discord's gateway rate limit and are the pattern that gets a user token flagged.
- Fix: give each connection a generation counter (or capture `let socket = webSocketTask` in `listenForMessages` and return early when `socket !== webSocketTask`); make `scheduleReconnect` and the heartbeat loops `do { try await Task.sleep } catch { return }`; track the last HEARTBEAT_ACK and reconnect with opcode 7 / RESUME semantics when two beats go unacknowledged; debounce `connect` in `DiscordPresenceService.update()` to connect only when not already connected or connecting.
- Confidence: high on the missing stale-socket check; medium on the exact multiplication factor.

## P2

### [P2] Discord presence rides on a user-token self-bot that spoofs the desktop client
- Where: `KnightMusic/Core/Discord/DiscordGatewayClient.swift:313-351` (IDENTIFY claims a Windows Discord client), `KnightMusic/Core/Discord/DiscordSettings.swift` (user token in Keychain item `discord_user_token`), `DiscordAssetResolver.swift:97-130` (user-token call to the external-assets API).
- What happens: using a personal token for gateway and REST calls with a spoofed client identity violates Discord's terms, and accounts can be disabled. Combined with the flapping above and the backup upload, the user account is at real risk.
- Fix: gate the feature behind an explicit warning screen (risk of account termination, token stored only in the Keychain, not backed up), keep the identity honest (do not claim a desktop client), cap presence updates to the documented rate, and prefer an OAuth route (Discord Social SDK / RPC through a desktop companion) if the feature must stay.
- Confidence: high (policy), medium (enforcement behaviour).

### [P2] Recognition credentials survive logout and account removal
- Where: `KnightMusicWidgets/Shared/RecognitionClient.swift:28-36` (credentials in App Group `UserDefaults`, key `knightmusic.recognition_credentials`), `KnightMusic/Core/Recognition/ShazamService.swift:282-284` (`publishCredentials` does `makeCredentials()?.save()` so a nil client is a no-op), `KnightMusic/App/AppModel.swift:389-407` (`removeAccount` / `logout` never clear it), `KnightMusicBroadcast/SampleHandler.swift:12` (extension loads them).
- What happens: after logging out or removing the account, the old username, salted token and addresses stay in the shared container, and `ShazamService.perform` still takes `RecognitionCredentials.load() ?? makeCredentials()` (line 87), so recognition keeps working and keeps sending audio with the previous account. The broadcast extension does the same. After switching to another account the old credentials are also used until `publishCredentials` runs for the new session (which it does via `addSessionObserver`, so only the logout / no-account case is affected).
- Fix: add `RecognitionCredentials.clear()` (remove the defaults key) and call it from `publishCredentials()` when `makeCredentials()` returns nil and from `removeAccount` for the active account; in `perform`, use `makeCredentials()` first and fall back to `load()` only when the app is signed in.
- Confidence: high.

### [P2] Widgets keep showing the previous account's data after logout or account switch
- Where: `KnightMusic/Core/Support/WidgetBridge.swift:29-32` and `:55-72` (`setupLibraryQueries` is re-run from the session observer, but the old `LiveQuery` objects are replaced only when a new database exists), `:100-275` (`performUpdate`), `KnightMusicWidgets/Shared/WidgetSnapshot.swift` (`read()` of the App Group JSON).
- What happens: on `.loggedOut` there is no new database, so the queries are not cleared and no empty snapshot is written. The widgets (Now Playing, Recently Played, Favorites, lock screen) keep rendering the last account's titles and artwork, and the artwork files in the App Group stay on disk. Switching accounts shows the old library until the new queries first emit.
- Fix: when the session is not `.ready`, cancel the live queries, write `WidgetSnapshot()` (empty) and delete the artwork directory, then `WidgetCenter.shared.reloadAllTimelines()`. Widgets already have empty-state views.
- Confidence: high.

### [P2] WidgetBridge does file IO and JPEG encoding on the main actor
- Where: `KnightMusic/Core/Support/WidgetBridge.swift:100-275` (`performUpdate`; `jpegData` at lines 128, 173, 197, 223; `removeItem` at 257; snapshot write and `reloadAllTimelines` at 267).
- What happens: the bridge is `@MainActor`, and each update decodes/encodes up to four artwork batches (now playing, recent, favorites, and a fourth) and writes the files inline. On a large recent / favorites set this is a visible main-thread hitch on every track change, and the same code runs at launch while the UI is still settling. The four artwork-saving blocks are near copies, which is also where bugs diverge.
- Fix: collect plain value inputs (ids, URLs, titles) on the main actor, then do image loading, resizing (`UIGraphicsImageRenderer` or `CGImageSource` thumbnails), JPEG encoding and writes in one `Task.detached` / actor helper; hop back only to call `WidgetCenter`. Factor the four copies into one `saveArtwork(for:key:)` function.
- Confidence: high.

### [P2] The toast channel has one slot, so back-to-back messages replace each other
- Where: `KnightMusic/UI/Shell/UIState.swift:16-20` and `:68-82` (`toast`, `toastID`, `toastActionTitle`, `toastAction`; `showToast` overwrites all four), `KnightMusic/UI/Shell/RootView.swift:109-113` (auto-dismiss: 2.5 s plain, 8 s with action), `:85-91`, `:119`, `:142` (several writers), `KnightMusic/Core/Hermes/ArrivalWatcher.swift:342`.
- What happens: any later toast overwrites an earlier one, including action toasts (the "Resume from your other device" toast, "Undo"-style actions), so an error that follows a success within a few seconds hides the success, and an error can erase the only action the user had. Importing several tracks fires `Added <title> to your library` once per track and only the last remains visible. The 2.5 s duration is also shorter than the recommended minimum for errors.
- Fix: replace the four fields with a queue of `Notice { id, kind(.info/.success/.error), text, action, duration }` in `UIState`; show one at a time, coalesce identical consecutive messages, give errors at least 4 s and action toasts 8 s, and let a higher severity preempt a lower one without discarding it silently.
- Confidence: high.

### [P2] Toast visibility and accessibility gaps
- Where: `KnightMusic/UI/Shell/ShellBannersPresenter.swift:15-45` and `:79` (`ToastCapsule`), `KnightMusic/UI/Shell/RootView.swift:45` (`UpdateBanner`), Duet windows (`Duet/DuetCoordinator`, Streamora window at `.normal+1`).
- What happens: the toast is an overlay on the shell; sheets and full-screen covers (full player, settings sheets) are separate presentation layers, so errors raised while a sheet is up are not visible unless the modifier is applied inside that sheet (the file says it is applied to the shell "and to" other roots, but not to every sheet), and while Streamora is on screen the whole Knight Music window, including its toasts, is hidden under the Streamora window. The toast can stack with `UpdateBanner` at the same edge. There is no `UIAccessibility.post(.announcement)`, so VoiceOver users never hear a toast, and the capsule uses fixed point sizes, so it does not scale with Dynamic Type.
- Fix: host toasts in `DuetHUDWindow` (`.normal+2`, touch-through, already above both windows) so they show over sheets and over Streamora; post `AccessibilityNotification.Announcement` when a toast is shown; use `.font(.subheadline)` text styles and allow two lines; offset against `UpdateBanner` or fold it into the same notice queue.
- Confidence: medium-high (layering is by design inspection; sheet coverage not enumerated per screen).

### [P2] Starring and rating are rejected offline, with no queue
- Where: `KnightMusic/Core/Library/LibraryRepository.swift:385` (`requireClient`), `:403-450` (`setStarred`: optimistic DB write, then network call, rollback on failure), `:450` (`setRating`), `:830` (`report`).
- What happens: offline, tapping the heart updates the row, the request fails, the row is rolled back and a generic error toast appears. The app is described as offline-first, but writes are online-only, so the user loses the action. Widgets, Siri "love this song" and the Control Center Love button all go through the same path and fail the same way.
- Fix: a GRDB `pendingWrite` table (id, kind, songId, value, createdAt) written in the same transaction as the optimistic change; a drain task on `NetworkMonitor` reconnect and on foreground that replays in order and removes rows on success; surface a small "Will sync when online" toast instead of an error, and a `Needs sync` count in Settings.
- Confidence: high.

### [P2] Widget playback intents and Control Center buttons give no feedback when they cannot act
- Where: `KnightMusicWidgets/Shared/PlaybackIntents.swift:26-27`, `:40-41`, `:54-55`, `:68-69`, `:82-83`, `:104-105` (`IntentPlaybackBridge.handler?.…` with optional chaining, always returns `.result()`), `:130-134` (`RecognizeMusicIntent`), `KnightMusicWidgets/ControlCenterWidgets.swift:10-53`.
- What happens: if the handler is nil (the host process did not finish wiring `ServiceWiring` before the intent ran), the library is empty, or the user is signed out, the intent returns success and nothing happens, with no dialog, no haptic and no Siri response. From a Control Center tile or the Lock Screen this reads as a dead button. `PlayPause` with no restored queue likewise does nothing.
- Fix: return `.result(dialog: "Open Knight Music and sign in first")` (or throw an `AppIntentError` with a localized description) when `handler == nil`, when the session is logged out, or when the library is empty; have the handler report a result enum (`.done`, `.noLibrary`, `.signedOut`) so the intent can speak it; for `PlayPause` with an empty queue, start the last played queue or shuffle the library.
- Confidence: medium-high (handler wiring timing is plausible but not proven on device).

## P3

### [P3] Now Playing widget shows a stale "playing" state when the app is killed
- Where: `KnightMusicWidgets/NowPlayingWidget.swift:34-39` (timeline `policy: .never`, one entry), `:111-120` (`ProgressView(timerInterval:)` while `isPlaying`).
- What happens: if the app is force-quit or crashes mid-song, the snapshot still says `isPlaying = true`; the pause glyph and the running progress bar stay until the app next writes a snapshot, and the bar fills to the end and stops.
- Fix: add a second entry at `timestamp + (duration - elapsed)` with `isPlaying = false`, and a `.after` reload policy of a few minutes; clear `isPlaying` on `willTerminate` / background where possible.
- Confidence: high.

### [P3] Control Center controls are stateless buttons
- Where: `KnightMusicWidgets/ControlCenterWidgets.swift:5-60`.
- What happens: `ControlWidgetButton` with a fixed label means the Play/Pause tile never shows play vs pause and the Love tile never shows filled vs empty.
- Fix: switch to `ControlWidgetToggle` with a `ControlValueProvider` reading `WidgetSnapshot`, and call `ControlCenter.shared.reloadControls(ofKind:)` from `WidgetBridge`.
- Confidence: high.

### [P3] ArrivalWatcher keeps running across logout and account switch
- Where: `KnightMusic/Core/Hermes/ArrivalWatcher.swift:18-19`, `:180-227`, `:229-366`, `:149-176` (pending watches in `UserDefaults` under `knight_pending_arrival_watches`, not scoped to an account), `:416-445`.
- What happens: `activeTasks` are never cancelled when the session ends, so for up to 3 minutes a watch polls `app.refresh(force: true)` (full sync work) against whichever account is now active, and `resumePendingWatches` (on every foreground) resumes watches that belong to an account that was removed. Matches then toast "Added X to your library" for the wrong library.
- Fix: store `accountId` in `PendingArrivalWatch`, cancel all `activeTasks` and clear the key from `AppModel.teardownSession`, and skip pending watches whose account is not active. Polling loops already check `Task.isCancelled`.
- Confidence: medium-high.

### [P3] LockScreenClip crop export is not cancellation-aware
- Where: `KnightMusic/Core/Artwork/LockScreenClip.swift:48-50` (`withCheckedContinuation` around `exportAsynchronously`).
- What happens: the continuation is resumed exactly once (fine), but cancelling the calling task does not cancel the export, so a rapid skip through songs queues several full-quality exports at `AVAssetExportPresetHighestQuality` that run to completion. Two concurrent callers for the same `cropURL` both export to separate `.part.mp4` files and race on the final move (second one replaces the first; harmless but wasteful).
- Fix: wrap in `withTaskCancellationHandler { … } onCancel: { export.cancelExport() }`, use a lower preset (`AVAssetExportPresetMediumQuality` or `...1920x1080`), and de-duplicate by `cropURL` with an in-flight dictionary.
- Confidence: medium.

### [P3] RecognitionActivityManager leaves poster files and has a handle race
- Where: `KnightMusicWidgets/Shared/RecognitionActivityManager.swift:69-109` (poster written to the App Group as `shazam_art_<uuid>.jpg`), `:121-129` (`removeOldPosters`, runs only when no activities exist), `:168-182`, `KnightMusic/Core/Recognition/ShazamService.swift:81-124` and `:132-134` (`conclude` sets `run = nil`).
- What happens: the poster of each matched song stays until the next `startListening` with no live activities, so files accumulate if the user dismisses the activity and never recognises again; the whole match state (`artworkURL` string) is stored in the activity content (this holds a public URL, not credentials, so low impact). In `ShazamService`, a cancelled run that hits an early `return conclude(...)` (lines 88 and 98) clears `run`, which can orphan a newer run's handle.
- Fix: delete `shazam_art_*` when the activity ends (`endActivity` with no file name should sweep), and in `conclude` only nil `run` when the task is the current one (compare a generation id).
- Confidence: medium.

### [P3] `resolveLocalMatch` builds a LIKE pattern without escaping wildcards
- Where: `KnightMusic/Core/Recognition/ShazamService.swift:289-302` (`Column("title").like("%\(wanted)%")`).
- What happens: a recognised title containing `%` or `_` (for example "100%" or "Mr_Brightside") acts as a wildcard and matches unrelated songs, which are then filtered by artist only. The rest of the code base uses `LibraryQueries.likePattern` with `ESCAPE '\'`.
- Fix: use `LibraryQueries.likePattern(wanted)` with raw SQL and `ESCAPE`.
- Confidence: high.

### [P3] `PlaylistsView` swallows playlist load errors
- Where: `KnightMusic/UI/Library/PlaylistsView.swift:61` and `:71` (`(try? await library.playlistSongs(id: playlist.id).value) ?? []`).
- What happens: if the read fails, the play / shuffle action silently plays nothing (an empty list), with no toast.
- Fix: `do { … } catch { library.report(error, "Couldn't load playlist") }` and toast when the list is empty ("This playlist is empty").
- Confidence: high.

### [P3] `setStarred` rollback can clobber a newer value
- Where: `KnightMusic/Core/Library/LibraryRepository.swift:403-448`.
- What happens: rapid toggles (tap on, tap off) run two overlapping tasks; if the first request fails after the second has already written, its rollback restores the stale "before" value over the user's latest choice.
- Fix: serialise per `id` (a small actor or dictionary of in-flight tasks, with the rollback checking that the current value still equals the optimistic value it wrote).
- Confidence: medium (concurrent timing not executed).

### [P3] `lastError` coalesces errors into a single string
- Where: `KnightMusic/Core/Library/LibraryRepository.swift:23` and `:830-857` (`report`), observed in `KnightMusic/UI/Shell/RootView.swift:119` and `:142`.
- What happens: two errors in the same runloop turn collapse into one toast, and the same error text twice in a row does not re-trigger the observation (the value is unchanged).
- Fix: feed errors into the queue proposed under "Missing" instead of a single optional property.
- Confidence: medium.

### [P3] The AppShortcuts provider is capped at 10 and leaves useful Siri phrases out
- Where: `KnightMusic/Intents/ShortcutsProvider.swift` (10 `AppShortcut(` entries, which is the system maximum), `KnightMusic/Intents/DuetIntents.swift`, `PlayIntents.swift`.
- What happens: PlayPause, Pause, PlayDownloads and the Duet intents exist but cannot be spoken by phrase; they appear only in Shortcuts, so "Hey Siri, pause Knight Music" is not available as an explicit phrase.
- Fix: keep the 10 most-used (play, pause, next, previous, love, recognise, shuffle, play favorites, play artist, play album), and let the others be donated or added by the user from the Shortcuts app.
- Confidence: medium (the exact current set was not enumerated against Apple's guidance on phrases).

### [P3] "Loved" is toasted even when the song was already loved
- Where: `KnightMusic/App/AppActionRouter.swift:68` (`ui.showToast("Loved")`).
- What happens: the Love quick action and shortcut set the star (idempotent) and always show "Loved", including when it was already starred, and also when the network call failed and the optimistic write rolled back.
- Fix: read the previous state, show "Already in Loved Songs" when unchanged, and show "Loved" only after `setStarred` returns without throwing.
- Confidence: medium.

### [P3] Overlapping refreshes overwrite `syncTask`
- Where: `KnightMusic/App/AppModel.swift` (`syncTask = Task { await self.refresh() }` in `switchAccount` and `removeAccount`, lines near 376 and 399, and reachability / foreground recovery).
- What happens: assigning a new task does not cancel the previous one, so two sync passes can run at once after a quick account switch or a flaky network recovery, and `syncTask` points only at the latest.
- Fix: `syncTask?.cancel()` before each assignment and make `SyncEngine` check `Task.isCancelled` between pages.
- Confidence: medium.

### [P3] `WidgetCenter.reloadAllTimelines()` is called on every play / pause
- Where: `KnightMusic/Core/Support/WidgetBridge.swift:267`.
- What happens: the system budgets reloads; calling it for every state change spends the budget, so later reloads (for example after a track change) can be throttled and the widget updates late.
- Fix: reload only the affected kinds (`reloadTimelines(ofKind:)`), debounce to once per second, and skip when `WidgetSnapshot.isContentEqual` says nothing changed (the helper already exists).
- Confidence: medium.

### [P3] The backup service computes a fingerprint on the main actor for every `UserDefaults` change
- Where: `KnightMusic/Core/Backup/AccountBackupService.swift:76-77` (observers for `UserDefaults.didChangeNotification` and `.knightBackupContentChanged` with `queue: .main`).
- What happens: `didChangeNotification` fires for every defaults write (including the player writing position and settings and `ArrivalWatcher`), and each firing reads the persistent domain and hashes it on the main thread. It is debounced afterwards, but the cheap part runs every time.
- Fix: coalesce with a single pending flag and compute the fingerprint inside the debounced task, off the main actor.
- Confidence: medium.

### [P3] Kick widget fallback can burst 50 parallel requests and drops all results on one error
- Where: `KickLiveWidget/KickAPI.swift:21-54` (`fetchLive`), `:63-85` (`fetchChannels` with a task group per slug on 400/404), `KickLiveWidget/KickLiveProvider.swift:21-39`.
- What happens: one bad slug in a batch of 50 triggers 50 concurrent single requests, which can hit Kick's rate limit; a thrown error in any batch discards the whole result (`try await fetchChannels` inside the loop), so the widget goes "offline" even though other batches succeeded.
- Fix: limit concurrency (for example 4), keep partial results per batch, and cache the known-bad slugs.
- Confidence: medium.

### [P3] Widget artwork cleanup deletes files before the new snapshot is written
- Where: `KnightMusic/Core/Support/WidgetBridge.swift:257` (cleanup of unreferenced artwork) before `:267` (snapshot write and reload).
- What happens: a widget timeline running between the delete and the snapshot write loads the old snapshot whose artwork files are gone, so one render shows blank artwork.
- Fix: write the new snapshot atomically first, then delete files that neither the old nor the new snapshot references.
- Confidence: medium.

### [P3] Recognition credentials are a replayable token in plain App Group defaults and in a URL query
- Where: `KnightMusicWidgets/Shared/RecognitionClient.swift:39-51` (`u`, `t`, `s` in the query string of `/automix/v1/recognize`), `:28-36`.
- What happens: acceptable for a personal server over HTTPS, but over a plain LAN address (ATS allows arbitrary loads) the token is sent in clear in the URL and appears in server access logs. The token is deterministic for the fixed salt.
- Fix: send the token and salt in an `Authorization` header (the server needs to accept it), and store the credentials in a shared Keychain access group instead of defaults if the entitlement is available for a SideStore build (otherwise keep defaults).
- Confidence: medium.

## Missing / should exist

### A unified feedback and notification layer
Today feedback is a single toast (`UIState`) plus a few feature-specific banners (`UpdateBanner`, import progress, "already in your library" question) and the recognition Live Activity. Proposal, using only iOS 26 APIs and no new dependencies:

1. **One `FeedbackCenter` (@MainActor @Observable) in `Core/Support`**, owned by `AppModel`, replacing `UIState.toast*` and `LibraryRepository.lastError`.
   - `struct Notice { id, kind: .info/.success/.warning/.error, title, detail?, action: (title, handler)?, duration, source (e.g. "star", "sync", "download"), dedupeKey? }`.
   - Methods: `post(_ notice)`, `report(_ error: Error, doing: String)` (maps `SubsonicError`, URL errors and GRDB errors to friendly text and to `Log`), `dismiss(id)`. A queue with severity ordering, coalescing by `dedupeKey`, and a bounded history of the last 50 for a "Recent activity" screen in Settings.
   - Every `try?` that hides a user-visible failure (for example `PlaylistsView`) becomes `feedback.report(...)`.
2. **In-app banner host in the top-most layer.** Render the notice in `DuetHUDWindow` (`.normal+2`, already touch-through) as a real Liquid Glass capsule (`.glassEffect(.regular.interactive(), in: .capsule)` inside a `GlassEffectContainer`), so it appears over sheets, the full player and Streamora. Post `AccessibilityNotification.Announcement`, use text styles for Dynamic Type, swipe to dismiss, and stack the update banner and import progress as ordinary notices with a persistent kind instead of separate views.
3. **Local notifications for events the user cares about while the app is not visible** (using `UNUserNotificationCenter`, no push entitlement needed): download queue finished or failed (the background session already wakes the app), "Added to your library" when `ArrivalWatcher` finishes in the background, backup restore needing attention, and Navidrome unreachable for more than N minutes during playback. Provide a Settings > Notifications screen with one switch per category, and request permission lazily at the first relevant event, not at launch. Local notifications need no entitlement a free Apple ID cannot have.
4. **Live Activities for long-running work**, following the existing `RecognitionActivityManager` pattern: downloads (progress, count, pause / resume `LiveActivityIntent`), library sync on first login, and Navidrome import ("Add to Navidrome" via server/automix). One shared `ActivityKind` enum and a manager that serialises `Activity.request`, handles the 1-activity-per-purpose limit, ends activities on logout, and falls back to the in-app notice if `areActivitiesEnabled` is false.
5. **Intent feedback path.** Intents return dialogs from the same `FeedbackCenter` result enum, so Siri, Shortcuts, widgets and Control Center speak errors ("Sign in first", "Library is empty", "Offline: saved for later") rather than returning success silently.
6. **Offline write queue (see the P2 finding)** whose status feeds the center: "Saved offline, will sync" instead of an error.
7. **Session-end sweep.** One `SessionScopedState` protocol (`func reset(for accountId:)`) implemented by WidgetBridge, `RecognitionCredentials`, `ArrivalWatcher`, Discord, Hermes and the feedback history, and invoked from `AppModel.teardownSession`, so nothing from the old account survives logout (this would have prevented three of the findings above).

## Checked and fine

- BGTaskScheduler: `com.knightabdo.knightmusic.sync` is registered in `KnightMusicApp.init` (before launch finishes) and is listed in `BGTaskSchedulerPermittedIdentifiers` in `project.yml:113`, with `fetch`, `processing` and `audio` in `UIBackgroundModes` (`project.yml:105`); `BackgroundSync.swift` reschedules at the start of the handler and sets an expiration handler.
- `AccountBackupService.flushInBackground` ends its `beginBackgroundTask` on every path.
- `DiscordPresenceService` re-arms its `withObservationTracking` correctly and `ServiceWiring.observeSettings` uses the same safe pattern.
- Notification observers in `AccountBackupService`, `AudioSessionController`, `PlayerEngine`, `HermesService`, `IntroFilmController` and the Shazam engine observer keep their tokens and are removed (the Shazam one in `tearDownEngine`); `AppModel` (memory warning) and `ArrivalWatcher` (foreground) are process-lifetime singletons, so leaving them registered is fine.
- Timers: the AutoMix clock (`PlayerEngine+AutoMix.swift:261`, invalidated at `:267`) and the volume automation timer (`:655`, invalidated by `stopVolumeAutomation` at `:670`) use `[weak self]`, run on the main run loop in `.common` mode, and are invalidated when no longer needed.
- `Task.detached` uses in `DownloadManager.finalize` (`:638`) and `StreamCache` (`:238`) capture values or `[weak self]` and re-check epoch / owner after the await; the download finalisation is idempotent and guarded against account switches.
- `LockScreenClip`: the checked continuation is resumed exactly once on every path.
- FTS queries: `LibraryQueries.ftsPattern` splits on non-alphanumerics and quotes each term, so Siri entity searches and the search screen cannot produce an FTS syntax error; `likePattern` escapes `\`, `%` and `_`.
- Shazam audio session: one owner for the `AVAudioSession`, category / activate errors are mapped to user-readable messages, route changes restart the engine, and the player is resumed only if it was playing before.
- Intents bridging (`IntentPlaybackBridge`, `IntentRecognitionBridge`): handlers are `@MainActor`, and recognition from Control Center falls back to foreground when background start fails.
- `RecognitionActivityManager`: reuses an active activity instead of starting a second, ignores ended-but-lingering activities, and ends on all paths with a timer that is cancelled on re-entry.
- `BackupSnapshot.apply` writes Knight chats with sanitised file names (`lastPathComponent`, `.json` only, no hidden files) and atomic writes.
- `KickAPI`: ephemeral session with 15 s timeouts; the token is refreshed once on 401; the secret never leaves the extension container.
- Widgets read only the App Group snapshot and artwork files and never touch the network or database, so they cannot block on the app.
