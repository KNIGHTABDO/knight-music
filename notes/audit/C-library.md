# Audit C: library, sync, database, API, accounts, backup

Scope read line by line: Core/API/**, Core/Library/**, Core/Backup/**, App/AppModel.swift, ServiceWiring.swift, KnightMusicApp.swift, Core/Support/NetworkMonitor.swift, UpdateChecker.swift, AppSettings.swift (plus LoginView and the Spotlight entry points). Read-only; nothing was compiled or run.

Summary: the data layer is in good shape (migrations, FTS triggers, diff-writes, guarded sweeps, optimistic rollbacks, backup safety rules are all careful). The real problems are at the seams: a LiveQuery coalescing bug that can show a rolled-back optimistic write as if it succeeded, a SyncStatus object shared across accounts, a few races between sync and optimistic writes, playlist edits that trust the local mirror, and NetworkMonitor not noticing a Wi-Fi to Wi-Fi change. 1 P1, 9 P2, 10 P3.

---

## P1

### [P1] LiveQuery applies a stale pending value after the database reverted to the current one
Where: KnightMusic/Core/Library/LiveQuery.swift:63-76
What happens: `guard newValue != value else { continue }` at line 63 runs before `pendingValue = newValue`. Sequence: value = A (starred=false). DB changes to B (optimistic star): pendingValue = B, 300 ms coalesce task starts. Within 300 ms the server rejects the star and `setStarred` rolls the row back (LibraryRepository.swift:424-430), so the observation delivers A. `A != value` is false (value is still A), so `continue`: pendingValue stays B. At line 70 the task applies B (`pending != self.value`). The heart now shows "starred" while the DB and server say not starred, and nothing corrects it until the next unrelated change to that query. Same for any quick toggle-and-toggle-back (star/unstar twice within 300 ms), playlist remove then rollback, rating rollback, etc. Rollbacks after a fast server failure (offline, 401) are exactly the sub-300 ms case.
Also: every update after the first is delayed 300 ms, including the user's own taps (heart flip, playlist edit), so optimistic UI is not instant.
Fix: when the new value equals `value`, clear the pending one: `if newValue == value { pendingValue = nil; continue }` (leave the timer to expire harmlessly). For user-initiated writes, bypass the delay: apply immediately when the previous delivery was more than 300 ms ago (leading-edge throttle: apply at once, then coalesce the rest), which removes the lag without losing burst coalescing.
Confidence: High (logic is local and self-contained).

---

## P2

### [P2] The shared SyncStatus is written by the previous account's sync run after switch, logout or removal
Where: KnightMusic/Core/Library/SyncEngine.swift:100-108 (and :54-62), AppModel.swift:466-483 (`teardownSession` calls `syncStatus.reset()`), SyncStatus.swift (single instance injected app-wide).
What happens: `teardownSession` cancels the old engine and `database?.close()` then `syncStatus.reset()`, but the old run is still alive. Its catch paths call `status.finish(...)` unconditionally: the cancel path `finish(error: nil, completedAt: nil)` and the generic path `finish(error: message, ...)`. A GRDB write/read on the just-closed pool throws a non-cancellation error ("database is closed"), so the old run publishes an error for the new account, or clears the new run's "syncing" flag that `begin` just set (the new account's sync starts right after in `switchAccount`/`activate`). Result: the UI shows "Sync failed: ..." or no progress while the new account is actually syncing; the status bar/banners lie. The old run also keeps calling `status.update` until its next checkCancellation.
Fix: give each SyncEngine a token (the account id or an incrementing generation) and make SyncStatus ignore calls from a token that is not current: `status.begin(token:...)` sets `currentToken`, every `update/finish` passes the token and returns if it differs; `reset()` clears the token. Also treat "database is closed" as cancellation in `run`'s catch (check `Task.isCancelled` or the engine's `isCancelled` flag before publishing an error).
Confidence: Medium-high (the shared object and unconditional finish are verified; the exact error the closed pool throws depends on GRDB, but either error path is wrong).

### [P2] getArtists result is swept without any safety ratio
Where: KnightMusic/Core/Library/SyncEngine.swift:128 (full pass) and :177 (incremental pass)
What happens: `let removedArtists = try await sweep("artist", keeping: Set(artists.map(\.id)))` runs unconditionally, while albums and songs go through `guardSweep` (:146, :163, :202). If Navidrome answers `getArtists` with a valid but short or empty index (library folder unmounted, scan in progress, a transient permission/library-filter change, a proxy returning a cached 200), every artist row not in the answer is deleted, with the FTS triggers and starred state. Songs and albums survive, but Artists tab, artist pages, artist search and the A-Z index are empty or partial until the next pass, and starred artists lose their star locally. `guardSweep` with `expected == 0` returns seen > 0, so albums are protected but artists are not.
Fix: guard like the others: `let expectedArtists = await countRows("artist")` then only sweep when `artists.count >= max(1, Int(Double(expected) * 0.9))` (or when the song/album sweep for the same pass was also allowed). Log and skip otherwise.
Confidence: High (code path), Medium for how often the server answers short.

### [P2] syncStarred can undo a star the user just set (race with optimistic writes)
Where: KnightMusic/Core/Library/SyncEngine.swift:381-391 vs LibraryRepository.swift:411
What happens: the cheap pass fetches `getStarred2` (network, up to seconds), then in one write transaction does `writeChanged(items.songs...)` and `clearStaleStars`. If the user taps the heart after the fetch started but before that transaction, the local row is updated (`starred = now`) and the star request goes out; the sync snapshot (taken before) does not contain the song, so `clearStaleStars` clears the star the user just set. The heart flips off by itself a moment later; the server still has it starred, so it reappears at the next sync. The reverse (unstar overwritten by `writeChanged` re-adding the star) also happens. The same snapshot problem applies to ratings if they are synced from lists.
Fix: keep a mutation counter or pending set in LibraryRepository (`pendingStarIds`, or a monotonically increasing `starEpoch` stored on the database object). In `syncStarred` record the epoch before the fetch; if it changed by the time of the write, skip `clearStaleStars` and skip rows in the pending set. Simple version: a short-lived set of ids touched in the last 30 s that both the clear and the upsert skip.
Confidence: Medium-high.

### [P2] addToPlaylist reports failure (and can duplicate songs) when the add succeeded but the follow-up refresh failed
Where: KnightMusic/Core/Library/LibraryRepository.swift:570-590
What happens: `try await client.updatePlaylist(id:songIdsToAdd:)` and `try await refreshPlaylist(id:)` share one `do`. If the server accepted the add and the refresh then fails (network blip, address switch, timeout), the `catch` treats the whole operation as failed: it runs `editSyncedFile` (which may append the songs a second time through the AutoMix file editor), shows "Could not add to playlist", and rethrows. The user retries and gets the songs twice (Subsonic `songIdToAdd` does not dedupe).
Fix: separate the two steps: `do { try await client.updatePlaylist(...) } catch { ...existing failure path... }` then `do { try await refreshPlaylist(id: id) } catch { Log + schedule a background refresh; do not throw }`, updating the local entries optimistically (append `songIds` to the mirror) so the UI is right meanwhile.
Confidence: High.

### [P2] removeFromPlaylist sends indexes computed from the local mirror, which can be stale
Where: KnightMusic/Core/Library/LibraryRepository.swift:594-602 (same assumption in movePlaylistEntries 625-636)
What happens: Subsonic removes by position. `indexes` come from the displayed (local) order. If the playlist was edited elsewhere (another device, another client, the AutoMix file editor, Navidrome re-importing an .m3u8) and the mirror has not been refreshed since, positions differ on the server and the wrong tracks are removed with no error. `movePlaylistEntries` is safer (it sends the whole list via `createPlaylist`) but then overwrites remote additions silently.
Fix: before a destructive index edit, re-fetch the playlist (`client.getPlaylist(id:)`) when the mirror is older than a few seconds and compare the song ids at the requested indexes; if they differ, refresh the mirror and throw a "Playlist changed, try again" error. Cheap: one request per edit.
Confidence: High for the mechanism, Medium for frequency.

### [P2] switchAccount persists the new active id before activation can fail, leaving a half state that survives relaunch
Where: KnightMusic/App/AppModel.swift:371-380, :422-447
What happens: `accounts.setActive(id)` is written first; `activate` can then throw before `teardownSession()` (missing Keychain password, `LibraryDatabase(accountId:)` failing to open or migrate, no address). The catch sets `session = .failed` while the old account's client/database are still live (teardown never ran, `activeAccount` is still the old one), so the UI is the old account with a failed session; on the next launch `restoreSession` picks the persisted (broken) account and shows the failure screen with no way back except account removal. A corrupt GRDB file has no recovery at all (`LibraryDatabase.init` throws; there is no "delete and rebuild the mirror" path), although the mirror is fully reproducible from the server.
Fix: call `accounts.setActive(id)` only after `activate` succeeded (swap order, keep the old active on failure and surface the error as a banner, keep `session` as it was). In `LibraryDatabase.init`/`activate`, on open or migration failure move the file aside (`deleteFiles(for:)`) and recreate it, then force a full sync.
Confidence: High for the ordering; Medium for how often the DB fails to open.

### [P2] topSongs(artistId:) is never retried after the first attempt returns early while offline or before the client exists
Where: KnightMusic/Core/Library/LibraryRepository.swift:177-182, :333-352
What happens: `requestedTopSongs.insert(artistId)` happens first (line 178); `loadTopSongs` then returns at line 334 (`guard ... !isOfflineProvider() else { return }`) without removing the id. Opening an artist page offline (or in the first moments before the client is configured) marks it as requested for the whole session, so when the network returns the Top Songs shelf stays empty until the app is relaunched. Only the network-failure branch (:350) removes the id. The set is also never cleared when the account changes.
Fix: remove the id on every early return (`defer { if !succeeded { requestedTopSongs.remove(artistId) } }`), clear `requestedTopSongs` in `configure(database:client:syncEngine:)`, and re-trigger from the reachability recovery.
Confidence: High.

### [P2] NetworkMonitor does not report a change between two Wi-Fi networks or a VPN/Tailscale toggle, so AddressResolver is not re-run
Where: KnightMusic/Core/Support/NetworkMonitor.swift:34-36
What happens: the change signature is `connected|wifi|cellular|wired|isExpensive`. Moving from the home Wi-Fi to another Wi-Fi (or office, hotspot) with no unsatisfied report in between, or switching Tailscale on while on cellular (it adds an `.other` interface), leaves the signature identical, so `onChange` never fires and AppModel keeps the old LAN address (preferred first in the list). Recovery then depends on a request failing first (`transportErrorSeen`), so the first tap or the next stream stalls for the request timeout before re-resolution; playback buffering across the switch is the visible symptom.
Fix: extend the signature with `path.availableInterfaces.map(\.name)`, `path.gateways.map { "\($0)" }` (iOS 13+), `path.isConstrained` and `path.supportsDNS`, and keep the existing debounce in `networkChanged`.
Confidence: Medium (the signature gap is certain; how often NWPathMonitor delivers a Wi-Fi swap without an intermediate unsatisfied path varies).

### [P2] Backup freshness uses device clocks, so clock skew can make one device ignore the other's backup forever
Where: KnightMusic/Core/Backup/AccountBackupService.swift:152 and :285-304
What happens: `upload` stamps `updatedAt = Date()` (device clock) and saves the same value as `remoteUpdatedAt`. A device applies a remote copy only if `remote.updatedAt - state.remoteUpdatedAt > 0.001`. If device B's clock is behind device A's (manual time, a few minutes off, travel), B's newer settings carry a smaller `updatedAt` than A's last upload. A reads the remote, sees it "not newer", and since its own fingerprint is unchanged it does nothing, so A never picks up B's changes until A changes something and overwrites B's. The "both changed" branch (:160) also silently discards the other device's edits (last uploader wins) with only a log line.
Fix: use the server's playlist `changed` date (server clock) as the freshness marker for the remote (compare it to the `changed` saved after our own upload, which you get from the `updatePlaylist` follow-up read), or add a monotonically increasing `revision` counter inside the envelope (`max(local, remote)+1`). For the both-changed case, merge per key (newer per-key wins) or at least show a notice instead of a silent overwrite.
Confidence: Medium-high.

---

## P3

### [P3] SyncEngine.sync(force:) drops the force flag when it joins an in-flight run, and can join a run that is being cancelled
Where: KnightMusic/Core/Library/SyncEngine.swift:29-36, :24
What happens: `if let inflight { return await inflight.value }` ignores `force`. A user pressing "Force full sync" while a quiet incremental pass is running silently gets that pass (no full re-read). After `cancel()` (`inflight?.cancel()`) the task stays in `inflight` until it finishes, so a sync requested in that window joins the cancelled task and returns false immediately-ish: pull-to-refresh right after a network change can report failure.
Fix: remember a `pendingForce` flag and re-run after the in-flight task ends when force was requested; in `sync`, if `inflight.isCancelled` wait for it and start a new one.
Confidence: High.

### [P3] The backup playlist's large comment is downloaded on every playlist sync
Where: KnightMusic/Core/API/SubsonicClient.swift:270-275 (`getAllPlaylists` then filtered) used by SyncEngine.syncPlaylists
What happens: the backup lives in a playlist comment (settings, Knight chats, downloaded song ids). `getPlaylists` returns every playlist's comment, so each cheap pass downloads the whole backup blob (potentially hundreds of KB to MB) only to filter it out.
Fix: store the blob elsewhere (an AutoMix server endpoint, or a Subsonic bookmark/`savePlayQueue`-style small store), or at minimum split chats into per-conversation playlists read only by the backup service, and skip the full read when the `changed` timestamp equals the saved one.
Confidence: Medium (depends on blob size).

### [P3] Spotlight: other accounts' items stay searchable, reindex rebuilds everything on any change, and a late reindex can resurrect a removed account
Where: KnightMusic/Core/Library/SpotlightIndexer.swift:11-29, :32-40; AppModel.swift:204 and :395
What happens: (1) `switchAccount` only reindexes the new account; the old account's domain remains, and tapping one of its results opens a route with an id that does not exist in the active database. (2) The signature hashes every entry's title and detail (song counts), so one playlist gaining a song deletes the whole domain and reindexes all items (thousands) on a utility task after every sync. (3) `Task.detached { reindex }` is fire-and-forget: if the account is removed meanwhile, `removeAll` can finish first and the reindex then re-adds items and re-sets the signature for a deleted account.
Fix: use per-account domains but call `removeAll` for non-active accounts on switch (or put the account id into the identifier and ignore foreign ids in `route(for:)`); index incrementally (only changed ids, `deleteSearchableItems(withIdentifiers:)`) or exclude `songCount` from the signature; make the reindex task cancellable via the activation token and check it before writing the signature.
Confidence: Medium-high.

### [P3] syncStatusIndicatesTransportFailure matches human-readable error strings
Where: KnightMusic/App/AppModel.swift:266-269
What happens: `message.contains("Could not reach") || "did not respond" || "not connected"` keys reachability logic on localized description text. A wording change in SubsonicError, or a localized system message (`URLError` descriptions are localized), makes a transport failure count as a "server" failure and flips `serverReachable` wrongly (first branch of `self.serverReachable = ok || ...` at :192).
Fix: store a typed reason in SyncStatus (`lastErrorIsTransport: Bool` taken from `SubsonicError.isTransport`) and read that.
Confidence: High (fragility), Low impact today.

### [P3] UpdateChecker: failed check suppresses retries for six hours; prerelease/suffix tags compare wrongly
Where: KnightMusic/Core/Support/UpdateChecker.swift:48-55, :136-144
What happens: `lastCheck = Date()` is set before the request, so a transient failure (offline launch) blocks the next automatic check for 6 h. `isVersion` maps non-numeric parts to 0 (`Int("7-beta") ?? 0`), so "0.4.7-beta" vs "0.4.7" or a "0.5.0-rc1" tag compare as equal or lower. If desktop builds are ever released in the same repo, `releases/latest` may return a release without an IPA and the banner silently never shows (`noIPA`).
Fix: set `lastCheck` only on success; strip any `-suffix` before parsing and treat a suffix as older than the plain release; list releases and pick the newest that has an .ipa asset.
Confidence: Medium.

### [P3] Backup apply deletes every synced local key that the remote copy lacks, so restoring from an older build erases newer settings
Where: KnightMusic/Core/Backup/BackupSnapshot.swift:52-62
What happens: `apply` removes each local synced key absent from `content.defaults`. A backup written by an older app version (or a device that never touched a feature) lacks the newer keys, so restoring it resets those features to defaults. Also device-local keys not in the exclusion list (`dismissedUpdateVersion`, `icon.secretFound`, `recent_searches`, `search_source`) travel between devices (dismissing the update banner on one device hides it on the other).
Fix: only overwrite keys present in the remote and delete only keys that the previous snapshot (same device, stored in the sync state) had and the remote no longer has; add the per-device keys to `excludedPrefixes`.
Confidence: Medium.

### [P3] Backup signs in to a second account and silently overwrites the device's current settings with that account's copy
Where: KnightMusic/App/AppModel.swift:352-354, AccountBackupService.swift:221-225 and :153-156
What happens: every login (and first switch to an account with no `SyncState`) takes the server copy as "fresh install" and rewrites global UserDefaults, Keychain secrets (Hermes key, Discord token) and Knight chats, deleting local chat files not in the remote (`writeConversations` removes them). Settings changed in the last 4 s debounce window on the previous account are lost, and chats created locally that were never uploaded are deleted from disk. Rule "fresh install takes server" is right for a reinstall but wrong when other local state exists.
Fix: treat as fresh install only when the device has no `backup.state.*` for any account; otherwise apply as "both changed" (keep local, upload), or merge chats by id instead of deleting.
Confidence: Medium.

### [P3] Backup capture reads and encodes all Knight chat files on every UserDefaults write
Where: AccountBackupService.swift:102-106 (`hasUnsyncedChanges`) → `captureLocal` → BackupSnapshot.swift:82-91
What happens: `UserDefaults.didChangeNotification` fires for every write in the app; after the 4 s debounce each burst computes a full fingerprint, reading every chat JSON from disk on the main actor. With a large chat history this is main-thread I/O on every settings change and every playback bookkeeping write.
Fix: fingerprint cheaply (chat file count + modification dates, only synced keys), do the capture off the main actor, and filter the notification to synced keys.
Confidence: Medium.

### [P3] Replay and "On This Day" lose plays of songs removed from the library
Where: KnightMusic/Core/Library/ReplayStats.swift:128 (`FROM playEvent JOIN song`), LibraryRepository+Discover.swift:135-137
What happens: inner joins on `song` drop play events whose song was swept (re-tagged files get a new id in Navidrome, so edited tracks vanish from history); totals shrink after a cleanup or a duplicate trash.
Fix: store title/artist/duration on `playEvent` at write time and LEFT JOIN, or at least show counts from `playEvent` alone for the totals.
Confidence: Medium.

### [P3] Login: pressing Return does not connect
Where: KnightMusic/UI/Onboarding/LoginView.swift:98-136 and :191
What happens: no `.submitLabel`/`.onSubmit` on the fields, so the keyboard's Return only dismisses; the user must hit Connect.
Fix: `.submitLabel(.next)` on name/address/username, `.submitLabel(.go)` with `.onSubmit { if isValid && !isBusy { connect() } }` on the password field, and a `@FocusState` chain.
Confidence: High.

---

## Missing / should exist

- A mirror recovery path: if the GRDB file fails to open or migrate, quarantine it and rebuild from the server (the mirror is reproducible) instead of a permanent .failed state.
- A mutation epoch or pending-write set shared by LibraryRepository and SyncEngine so snapshot syncs (starred, playlists, home lists) never overwrite newer optimistic writes.
- A generation token on SyncStatus so only the active account's engine can publish progress or errors.
- Typed failure reason on SyncStatus (transport vs auth vs server) instead of string matching, plus an "auth failed, sign in again" state when Navidrome answers 40/41 during sync (today it surfaces as a generic sync error).
- Retry of deferred lazy loads (topSongs, similar artists) when reachability returns.
- Per-account (not global) backup scope, or an explicit "restore settings from this server?" prompt when adding a second account.
- Server-clock based backup versioning.
- Spotlight index scoped to the active account with incremental updates.
- BGAppRefresh result feedback (last background sync time shown in Settings) so a silently failing background task is diagnosable.

## Checked and fine

- LibraryDatabase schema v1-v4, FTS5 external-content tables and their insert/update/delete triggers are consistent with the tables they mirror.
- RowDiff `writeChanged` diff-writes and `populateKeepIds` temp-table mark-and-sweep are correct and avoid needless FTS churn.
- Album and song sweeps are protected by `guardSweep` ratios (0.9 / 0.98) and skip when fewer rows than advertised were seen.
- Incremental pass: only content-changed albums are re-fetched; full pass forced when initial, forced, or older than 24 h.
- SubsonicClient: retries only idempotent calls, POST above 1800 bytes, cancellation mapped to CancellationError, transport-error callback fires only for transport failures.
- AddressResolver: concurrent probes honour preference order (earliest address wins once all earlier ones failed), a `.server` error counts as reachable, activation counter discards stale resolutions, second slow 8 s probe before declaring unreachable.
- AppModel `reresolveAddress` and the recovery loop check `accountActivation` after every await and use exponential backoff capped at 10 s.
- AccountStore keeps the password in the Keychain with a file fallback for unsigned builds; Keychain set is delete-then-add inside one call.
- AppModel `teardownSession` bumps the activation counter, cancels sync/recovery/network tasks, closes the database and clears the library repository before the next account is installed.
- BGTask registration happens in `KnightMusicApp.init` before launch finishes; the work closure goes through `performBackgroundSync` with a cancel hook.
- AccountBackupService never uploads unless the server copy was read successfully; fingerprint comparison prevents apply/upload feedback loops after `UserDefaults.didChangeNotification`; background task token ends exactly once.
- Backup restore sanitises chat file names to plain `<id>.json` inside the Knight folder.
- DefaultsValue round-trips Bool/Int/Double distinctly; fingerprints are deterministic.
- SpotlightIndexer uses a stable FNV-1a signature (not `hashValue`) and batches index writes at 500.
- ReplayStats and Discover queries use valid SQLite date comparisons against GRDB's stored date strings and a stable per-day ordering (FNV, not random()).
- SyncedPlaylistEditor / SongFileEditor map 404/409 to "not applicable" and surface server messages; DuplicateSongFinder keeps the lossless/higher-bitrate copy and splits by duration.
- LoginView normalises addresses through `AddressResolver.normalize`, validates every extra address, and shows both local and session errors.
- NetworkMonitor ignores the initial path report and hops to the main actor before publishing.
- AppSettings values are persisted per property and `reload()` after a restore re-reads every key.
