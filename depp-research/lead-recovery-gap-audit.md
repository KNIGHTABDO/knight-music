# Lead recovery audit: backup, Discord and updates

Static source inspection 2026-11-17 at baseline89f802b. No personal backup/credential values were read; only implementation source. No remote action or app build.

## OPS-01 / P1 — Backup operations lack active-session revision guards

AccountBackupService.performSync (AccountBackupService.swift:142–176) captures client/account, awaits fetch, then captures current app.downloads/global settings and may apply remote global settings or upload with the old client/account. sessionDidChange (:81–83) only refreshes displayed sync time; it does not cancel or invalidate runningSync. restoreNow (:178–197) also applies after an await without checking session ownership. apply (:254–270) changes global defaults, credentials and conversations.

**Trigger:** Start slow backup read/restore on A, switch/log out or activate B, then release A response. Source confirms no revision check; wrong-account global settings/backup contents are a concrete allowed interleaving, not a reproduced incident.

**Fix:** Capture account/session generation and immutable content snapshot before suspension; revalidate generation after every await and before side effects. Decide global versus account-specific backup settings, scope otherDevicesDownloads and pendingDownloads accordingly. Cancel old work cooperatively, but keep generation guards since cancellation does not undo completed network writes. Restore should stage/validate, then apply only to intended account with rollback.

**Validate:** Fake delayed fetch/upload across A→B and logout, same song IDs, concurrent auto/user restore, background expiry; assert no A apply to B or B download inventory sent to A, no stale notice/status.

## OPS-02 / P1 — Duplicate cleanup precedes successful backup replacement; corrupt vs absent conflated

AccountBackupService.upload (:294–304) deletes duplicate remote backup playlists before updating chosen target. If update fails, those copies are already removed. readRemote (:312–317) silently compactMaps BackupCodec.decode failures to nil. BackupCodec.decode (AccountBackup.swift) returns nil for corruption/unsupported future format. performSync sees remote nil and may upload local content over an unreadable/future backup. This narrows the comment’s promise that successful read always protects prior backup: a successful HTTP read can still have an unusable payload.

**Fix:** Preserve unreadable/future backups, distinguish absent/invalid/unsupported/valid; upload a new verified version first, then clean older copies under a retention policy. Bound compressed/decompressed input and validate content keys, conversations and schema. Add conflict/version checks for concurrent devices; no automatic destructive cleanup before durable replacement.

**Validate:** Corrupt and newer-format remote comments, update failure after duplicate list, simultaneous device writes, interrupted restore; old usable copies survive and user gets recoverable error.

## OPS-03 / P2 — Discord old socket callbacks and delayed tasks lack connection-generation checks

DiscordGatewayClient.swift:133–146 captures a socket for receive, then handles callbacks through mutable self without checking task===current socket. startWebSocket/stopWebSocket replace task and cancel receive; a late failure from old task can schedule reconnect for the new task. :219–229 invalid-session delayed identify also runs against current mutable state after one second. Heartbeat :284–289 ignores cancelled sleep error before checking socket, so a cancelled old loop can emit another heartbeat to replacement socket. ACK (:210–211) is ignored, so the wrapper has no visible missed-heartbeat detection.

**Fix:** Per-connection generation captured in every receive/send/timer/reconnect callback; after cancelled sleeps check cancellation before touching current state. Track heartbeat ACK/liveness and bounded jittered reconnect consistent with supported Gateway contract. Do not invent exact policy or library behavior; verify current official protocol docs before implementation.

**Validate:** Deterministic old receive error after successful replacement, invalid-session delay then token change/disconnect, heartbeat cancellation/ACK loss, foreground/network changes. Current connection should remain healthy and no stale callback may reconnect it.

## OPS-04 / P3 — Update failure throttles future automatic checks for six hours

UpdateChecker.swift:52–67 sets lastCheck before a network attempt; checkIfDue (:46–49) uses a six-hour throttle even after failure. A one-time offline launch can suppress automatic discovery for six hours in the same process. Manual Check remains available, so this is a resilience enhancement, not total updater failure. LastCheck is in memory, so restarting removes throttle.

**Fix:** Separate lastAttempt/lastSuccess, short bounded failure backoff and retry on meaningful reconnect, preserve success throttle. Display last attempted outcome. Version parser treats nonnumeric suffix as0 (:136–144); define release-channel/semver policy before expanding prerelease support.

**Validate:** Fake offline/429/5xx then recovery clock, manual retry, foreground bursts; dedup one request, no hammering, eventual update discovery.

## Backup secret policy decision

BackupContent includes Hermes/Discord secrets by explicit design; codec compresses/base64-encodes but does not encrypt before storing private playlist comments. This is not an accidental local Keychain bypass to be silently removed: require explicit product decision about account-server trust, optional secret inclusion and encryption/recovery UX. Private playlist is access control, not encryption. Never export live values in research/diagnostics. Implementation requires official security/API guidance and roundtrip/rollback tests.

## Coverage

Read complete UpdateChecker; AccountBackupService and codec plus snapshot secret-application declarations; Discord receive/reconnect/message/heartbeat paths. Full artwork/lyrics and extension flow coverage still belongs to delivery reviewer. Findings may overlap its final report and must be deduplicated.


## Official Gateway reference

[Discord Gateway documentation](https://docs.discord.com/developers/events/gateway), accessed2026-11-17, describes connection heartbeats, acknowledgements and session resumption. Apply those lifecycle requirements to a supported integration; the app currently uses a user-token style implementation, so developer-app protocol docs alone do not prove that authentication mode is supported. Keep transport correctness and supported-product authentication decisions explicit.
