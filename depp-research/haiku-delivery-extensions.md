# Knight Music — Delivery, Extensions & Recovery Audit (haiku-delivery)

- Date (access/audit): 2026-11-17
- Branch/HEAD at audit start: `main` @ `89f802b` (Duet 1.0.1). Working tree had untracked notes/docs; no tracked source edited.
- Mode: read-only static audit. No app code edited, no commits, no deploys, no credentials read, no runtime. Xcode/simulator unavailable (Linux), so every runtime claim is marked as a hypothesis.
- Scope (from brief): `project.yml`, CI workflows, fetch scripts, entitlements, widgets / broadcast / CarPlay / Intents, backup-restore, update checker, Discord gateway, artwork/lyrics, observability, testing gaps.
- Out of scope (other reviewers): server/automix + always-on (gemini-server-integrations), library/search/settings UX (gemini-product-library), Duet↔Streamora bridge contracts (haiku-duet-contracts). The sibling brief `haiku-bridge` was not read for this audit.
- Status: **static audit complete (2026-11-17).** Sections 0–8 are written. Files not read in full are listed in §7. Nothing was run; every runtime claim is a hypothesis.

Sections: 0 Summary · 1 Method & evidence rules · 2 Findings (by area) · 3 Policy questions (not defects) · 4 Architecture, UX and performance enhancements · 5 Testing & validation plan · 6 Stale-claims register · 7 Coverage limitations · 8 Online references

---

## 0. Summary

Counts: 4 × P1 (one is a candidate hypothesis), about 20 × P2, and the rest P3 or policy. Full register in §2. Nothing was executed, so each P1/P2 entry that depends on iOS or network behaviour is marked as a hypothesis.

| ID | Sev | Confidence | Area | One line |
|---|---|---|---|---|
| HDX-SIG-03 | P1 | confirmed static (flow) | Kick | The Kick client secret is written into the widget by CI and sent from the device. Treat it as published; rotation is an owner action. |
| HDX-DSC-04 | P1 | confirmed static (flow) | Discord | Subsonic cover URLs carrying `u`, `t`, `s` (a replayable token and salt) are sent to Discord's external-assets API, including for LAN hosts. |
| HDX-EXT-02 | P1 | confirmed static | Recognition | Token, salt and server addresses stay in plaintext App Group defaults after logout; nothing clears them. |
| HDX-OBS-01 | P1 | **candidate, hypothesis (runtime)** | Logs | `Log.*("…\(error)")` on a transport error may print the failing URL with `t=`/`s=`. Those messages are `privacy: .public`, kept in memory, and exported by Diagnostics. |
| HDX-SIG-02 | P2 | confirmed static (config) | Signing | ATS arbitrary loads are global (app `:104-106`, broadcast `:143-145`). Token and salt travel over plain HTTP when an `http://` address is used. |
| HDX-BKP-02 | P2 | confirmed static | Backup | The Discord user token and Hermes key are in the backup comment (zlib + base64, not encrypted). The UI says the opposite. |
| HDX-BKP-07 | P2 | confirmed static | Backup | A backup this build cannot decode (newer format) is overwritten by the next upload, and the other backup playlists are deleted. |
| HDX-DSC-01 | P2 | hypothesis (runtime) | Discord | Reconnect after a fatal 4004 close is driven by `updatePresence`, with no terminal state. |
| HDX-DSC-05 | P2 | hypothesis (runtime) | Discord | Each partial token typed in Settings can open a gateway session. |
| HDX-ART-01 | P2 | confirmed static | Artwork | m8tec reply and playlist URLs are followed with no scheme/host allowlist and no size cap. |
| HDX-EXT-01 | P2 | confirmed static | Widgets | The widget snapshot keeps the previous account's albums, favourites and artwork after logout. |
| HDX-EXT-03 | P2 | confirmed static | Recognition | A HTTP error on one endpoint ends the loop, so the other configured addresses are never tried. |
| HDX-EXT-04 | P2 | confirmed static | Recognition | Recognition credentials are sent in the URL query string. |
| HDX-EXT-06 | P2 | confirmed static (call) | Broadcast | A successful match ends the broadcast through `finishBroadcastWithError`. |
| HDX-CP-01 | P2 | confirmed static | CarPlay | `showTabBar` replaces the tabs without stopping them, so their observation tasks keep running. |
| HDX-CI-01 | P2 | confirmed static | CI | Workflow-level `contents: write` applies to every branch build. |
| HDX-CI-02 | P2 | confirmed static | CI | Actions and XcodeGen are pinned by tag or left floating. |
| HDX-CI-03 | P2 | confirmed static | Fetch | `fetch-intro.sh` ships a release asset with no checksum. |
| HDX-CI-05 | P2 | confirmed static | Release | `gh release create` is not idempotent. |
| HDX-CI-06 | P2 | confirmed static | Testing | There is no test target. CI proves compilation only. |
| HDX-INT-01 | P2 | confirmed static (policy) | Intents | Library playback intents use `.alwaysAllowed`. |
| HDX-EXT-05 | P2 | hypothesis (runtime) | Intents | The recognition intent returns success when its handler is nil. |
| HDX-BKP-03 | P2 | confirmed static (no cap); server limit hypothesis | Backup | Backup size is unbounded. The server's comment limit is unverified. |
| HDX-SEC-KEYCHAIN-FALLBACK | P2 | hypothesis (runtime) | Keychain | If a signed install ever hits `errSecMissingEntitlement`, secrets go to a plaintext JSON file, and reads fall back silently. |

Policy decisions that gate several findings: App Groups vs the "no App Groups" rule (Q-1), arbitrary HTTP loads (Q-2), Kick auth model (Q-3), unauthenticated intents (Q-5), Discord user-token automation (Q-8), and server-visible secrets in backup (Q-9). See §3.

## 1. Method & evidence rules

- **confirmed static defect**: the defect site was read, and at least one caller or trigger was traced in source. Runtime is not needed to state the defect itself. The impact may still need a device check.
- **hypothesis (runtime)**: depends on how iOS, ReplayKit, SideStore, URLSession or the network behaves on a device. Each one lists a device or CI validation.
- **policy**: a product, legal or security decision, not a failure. Listed in §3 and tagged "Policy" where it appears in §2.
- **stale claim**: a doc or note that the current source contradicts, or that could not be verified. Listed in §6.
- Line numbers were read or grep-checked in this session. Items that depend on an earlier read are marked as such, and §7 lists the files not re-read.
- Apple documentation could not be used as evidence. The fetches returned title-only pages or a 404 (see §8). Every claim about iOS behaviour is therefore a hypothesis.
- No secret values were read or printed. The Kick secret is described by code path only. Any validation must check presence or absence without printing values. The built-in server defaults are described by line only.
- Finding IDs use the prefix `HDX-`. Groups: SIG (signing, project.yml, entitlements), CI (workflows and fetch scripts), EXT (widgets, Live Activity, broadcast, recognition), INT (App Intents), CP (CarPlay), BKP (backup), DSC (Discord), ART (artwork and lyrics), UPD (update checker), OBS (observability), SEC (Keychain).

---

## 2. Findings

### 2.1 Signing, project.yml, entitlements

**HDX-SIG-01 — P3 — App Groups conflict with the documented "no App Groups" rule, and several features depend on the shared container.**
- Evidence: `KnightMusic/Resources/KnightMusic.entitlements`, `KnightMusic/Resources/KnightMusic-CarPlay.entitlements`, `KnightMusicBroadcast/KnightMusicBroadcast.entitlements` and `KnightMusicWidgets/KnightMusicWidgets.entitlements` all declare `application-groups` with the same group. `CLAUDE.md` says "no iCloud/CloudKit, App Groups, push, or other paid-account entitlements". Code that depends on the container: `KnightMusic/Core/Support/WidgetBridge.swift` (snapshot), `KnightMusicWidgets/Shared/RecognitionClient.swift:23-36` (credentials and shared defaults), `KnightMusicWidgets/Shared/RecognizedTrack.swift:45` (results), `KnightMusicWidgets/Shared/RecognitionActivityManager.swift:173` (posters).
- Trigger: any device build installed through SideStore. Whether the signing tool provisions the group cannot be checked on Linux.
- Impact: if the group is not provisioned, the widget, broadcast recognition and the shared store degrade. `RecognitionClient.isSharedStorageAvailable` returns false, and `WidgetBridge` logs once. The conflict with the written policy is invisible to anyone reading only `CLAUDE.md`.
- Confidence: confirmed static (conflict). Provisioning is a hypothesis (runtime). `notes/carplay/r2-entitlement.md:64-67` asserts that App Groups install under SideStore. That claim is unverified (see §6). Severity is P3 for that reason; if the group fails on device, raise it to P2.
- Fix: resolve Q-1 first. If the group is kept, amend `CLAUDE.md` and add a Diagnostics row that reports whether the container resolves. If it is dropped, remove the four entitlements and make the widget and broadcast features explicitly unavailable.
- Dependencies: Q-1; HDX-EXT-02 (the same store); `UI/Settings/DiagnosticsView.swift` (read in §2.8).
- Validation: device procedure. Install the IPA through SideStore, add the widget and check that it shows data. Check the `Log` subsystem for the "container not available" line. CI: a `plutil -p` check that each entitlements file matches the chosen policy.

**HDX-SIG-02 — P2 (security) — App Transport Security is disabled globally.**
- Evidence: `project.yml:104-106` sets `NSAllowsArbitraryLoads` to true for the app. `project.yml:143-145` does the same for the broadcast extension. The Subsonic token scheme (`u`, `t`, `s` on every request, `SubsonicClient.swift:385-395`) sends the token and salt with each request. `CLAUDE.md` says the address resolver tries LAN addresses first, and those are usually plain HTTP.
- Trigger: a user configures an `http://` server address. Nothing in the source limits that to the local network. Backup merging can add such an address (BKP-09).
- Impact: on an untrusted network, token and salt can be read and replayed. A Subsonic token and salt pair is enough to call the API as that user until the password changes, so a passive observer gains account access.
- Confidence: confirmed static (configuration). Exposure depends on whether `http://` addresses are used.
- Fix: decide Q-2. Options: `NSAllowsLocalNetworking` plus runtime enforcement that non-local addresses must be HTTPS (in `AddressResolver`), or keep arbitrary loads and document the risk.
- Validation: `plutil -extract NSAppTransportSecurity` in CI. Device test: add a non-local `http://` address and check the chosen behaviour.

**HDX-SIG-03 — P1 (security) — The Kick client secret is compiled into the widget binary and sent from the device.**
- Evidence: `.github/workflows/ios.yml:39-45` writes `KickLiveWidget/KickSecrets.swift` from repository secrets on every run, including branch runs. `project.yml:152-175` compiles the `KickLiveWidget` folder into the widget target. `KickLiveWidget/KickAPI.swift:106-117` builds a client-credentials token request that includes the client ID and the client secret, and sends it from the device to the Kick token endpoint. `.github/workflows/ios.yml:129` attaches the unsigned `Duet.ipa` to a GitHub release. `ios.yml:128` gives an anonymous `releases/latest/download/apps.json` install URL, which only works for public releases.
- Trigger: anyone downloads the IPA (or the widget bundle inside it) and reads the strings. This needs no special access if the release is public, and the install URL suggests it is.
- Impact: the Kick client credentials are extractable. Anyone holding them can impersonate the app's Kick client, consume its quota, or get it rate-limited or revoked. The secret must be treated as published.
- Confidence: confirmed static (flow). Exposure is inferred from the public install URL. Repository and release visibility were not checked (Q-7).
- Fix: (1) Rotate the Kick secret now. This is an owner action. (2) Move the token exchange off the device. The always-on host that already holds server secrets can fetch the Kick data and expose it to the widget through the authenticated server, so the widget never holds Kick credentials. Or, if Kick supports a public-client flow, use it (Q-3). (3) Remove `KickSecrets.swift` from the widget target.
- Dependencies: Q-3, Q-7. Server-side work belongs to the gemini-server-integrations reviewer.
- Validation: CI assertion after the build. Check that the build inputs contain no `KickSecrets.swift` and that the shipped binaries do not contain the credential fields, using a presence check (`grep -c`) that never prints the value. The owner confirms the rotation in the Kick developer dashboard.

**HDX-SIG-04 — P3 — CarPlay entitlement exists only in the simulator build.**
- Evidence: `project.yml:74-75` maps `CODE_SIGN_ENTITLEMENTS[sdk=iphonesimulator*]` to `KnightMusic-CarPlay.entitlements`, which adds `com.apple.developer.carplay-audio`. Device builds use `KnightMusic.entitlements`, which does not have it. The CarPlay scene manifest in `project.yml:98-101` is in the Info.plist for every build.
- Impact: CarPlay cannot connect on any device build. CarPlay is therefore only verified in the simulator. The CI CarPlay screenshots prove the templates, not the head-unit path.
- Confidence: confirmed static.
- Fix: none needed if the block is intentional (a free Apple ID cannot get the entitlement). Document it, or leave the scene manifest out of device builds so the manifest and entitlement stay consistent.
- Validation: device check (manual). Confirm the app does not appear in CarPlay on a head unit.

**HDX-SIG-05 — P3 — Dependencies are not pinned.**
- Evidence: `project.yml` uses `from: 7.0.0` for GRDB and `from: 12.8.0` for Nuke. No `Package.resolved` is committed. `*.xcodeproj/` is gitignored, so the resolved file has no committed location.
- Impact: two CI runs of the same commit can resolve different GRDB or Nuke versions.
- Confidence: confirmed static.
- Fix: pin with `exactVersion` or `revision` in `project.yml`, or commit the resolved file from a non-ignored path.
- Validation: have CI print the resolved versions from `xcodebuild -resolvePackageDependencies` and fail if they change without a `project.yml` change.

**HDX-SIG-06 — P3 — Concurrency checking is minimal and user-script sandboxing is off.**
- Evidence: `project.yml` sets `SWIFT_STRICT_CONCURRENCY: minimal` and `ENABLE_USER_SCRIPT_SANDBOXING: NO`.
- Impact: data-race warnings for the `@unchecked Sendable` types in the extensions (for example `PCMClipCollector`) are not surfaced. Build scripts run with full access.
- Confidence: confirmed static (settings). Impact is architectural.
- Fix: raise to `targeted`, then `complete` per module, and count warnings in CI. Turn on script sandboxing if no build phase needs unsandboxed access.

**HDX-SIG-07 — P3 — The bundle version is a placeholder on branch builds, and the update checker compares against it.**
- Evidence: `project.yml:13` sets `MARKETING_VERSION: "0.1.0"`. Tag builds override it with the tag value (`ios.yml:113`). `KnightMusic/Core/Support/UpdateChecker.swift:31` reads the bundle string, and `:58` compares it with the release tag.
- Impact: a branch or test build reports `0.1.0`, so it is offered every release as an update (see UPD-02).
- Confidence: confirmed static.
- Fix: skip the update check, or hide the banner, on builds whose bundle version is not a release (branch and CI builds). Or embed the release tag at build time and compare that tag. Do not compare the bundle string.

**HDX-SIG-08 — P3 — Broadcast extension Info.plist key placement may be wrong (hypothesis).**
- Evidence: `project.yml:147-150` places `RPBroadcastProcessMode` directly under `NSExtension`. The community examples I found put it under `NSExtensionAttributes`. The Apple reference page could not be read (§8).
- Impact: if the key is in the wrong dictionary, the extension may not receive sample buffers, and the broadcast would start but recognise nothing.
- Confidence: hypothesis (runtime). I could not confirm Apple's layout.
- Fix: if the device test shows no audio samples, move the key under `NSExtensionAttributes`.
- Validation: device. Start a broadcast from Control Center and check that `SampleHandler` receives audio buffers (count them in the log).

### 2.2 CI workflows and fetch scripts

**HDX-CI-01 — P2 — Every job and every branch build has a write-scoped token.**
- Evidence: `.github/workflows/ios.yml:19-20` sets `permissions: contents: write` at workflow level. `on.push.branches` is `'**'` (`:9`), so any branch push runs the full workflow, including third-party actions and the Kick secret step (`:39-45`). The single `build` job also publishes the release (`:128-130`).
- Impact: any step, including a compromised third-party action, can push to the repository or alter releases. The token is not needed for the build or screenshot steps.
- Confidence: confirmed static.
- Fix: set `permissions: contents: read` at workflow level. The single `build` job also creates the release, so it cannot be given a write token alone. Split it into a read-only build job that uploads the IPA as an artifact, and a tag-only publish job (`if: startsWith(github.ref, 'refs/tags/')`, `needs: build`) with `contents: write` that downloads the artifact and creates the release.
- Validation: CI check. `grep -c 'contents: write'` on the workflow returns 1, and that line sits inside the publish job. A branch run never reaches `gh release create`.

**HDX-CI-02 — P2 — Actions and tooling are pinned by tag or left floating.**
- Evidence: `actions/checkout@v4`, `actions/cache@v4` and `actions/upload-artifact@v4` are referenced by tag (`ios.yml:31`, `:47-50`). `brew install xcodegen` has no version. The runner is `macos-26`, which is a floating image.
- Impact: a re-tagged or compromised action runs with the write token from HDX-CI-01. A new XcodeGen release can change the generated project between runs.
- Confidence: confirmed static.
- Fix: pin each action to a commit SHA, pin the XcodeGen version, and enable Dependabot for `github-actions`.
- Validation: `grep -E 'uses: .*@v[0-9]'` returns no lines. The CI log prints the XcodeGen version.

**HDX-CI-03 — P2 — `fetch-intro.sh` puts an unverified binary into the app bundle.**
- Evidence: `scripts/fetch-intro.sh` downloads `intro-assets/duet-intro.mp4` from a GitHub release with `curl -fsSL --retry 3`. It has no checksum and no `--max-time`. On tag refs a missing file fails the build. On branch builds it warns and deletes the file.
- Impact: a replaced or truncated release asset is shipped in release builds without any check. `scripts/fetch-vlckit.sh` already does this correctly (SHA-256 pinned), so the pattern exists.
- Confidence: confirmed static.
- Fix: add a SHA-256 pin and `shasum -c`, and add `--max-time`, matching `fetch-vlckit.sh`.
- Validation: CI job on a throwaway branch with a deliberately wrong checksum. It must fail.

**HDX-CI-04 — P3 — The VLCKit cache hit path skips verification.**
- Evidence: `scripts/fetch-vlckit.sh` checks only `if [ -d "$DEST" ]` on the cache-hit path. The actions cache key is `hashFiles('scripts/fetch-vlckit.sh')` (`ios.yml:47-50`), so it does not change if the framework content changes.
- Impact: a partial or corrupt extraction in the cache is reused. The SHA check runs only on fresh downloads.
- Confidence: confirmed static.
- Fix: write a marker file after a verified extract, and treat a cache hit as valid only when the marker is present.
- Validation: CI test that removes the marker and expects a re-download.

**HDX-CI-05 — P2 — The release step is not idempotent.**
- Evidence: `ios.yml:129` runs `gh release create "$GITHUB_REF_NAME" ...`.
- Impact: if the tag job fails after the release exists, a re-run fails with "already exists" and cannot recover without manual deletion.
- Confidence: confirmed static.
- Fix: check for the release first. If it exists, upload with `gh release upload --clobber`. Otherwise create it.
- Validation: re-run the tag workflow on a test tag and confirm it completes.

**HDX-CI-06 — P2 — No automated tests run in CI.**
- Evidence: `project.yml` has no test target. The compile step runs `xcodebuild build` with `CODE_SIGNING_ALLOWED=NO` and echoes "BUILD OK". Pure logic in scope has no tests: `WidgetSnapshot` (tolerant decoder), the endpoint rewrite and error mapping in `RecognitionClient`, `RecognizedTracksStore` de-duplication and cap, `RecognitionCredentials`, `KickFormat` and `KickCache`, the Subsonic MD5 token, the WAV header writer, and the backup codec and sync decisions (BKP-01, BKP-07).
- Impact: regressions in the behaviours above are found on device, if at all. The CI "BUILD OK" proves compilation only.
- Confidence: confirmed static.
- Fix: add an XCTest target to `project.yml` and a `xcodebuild test` step on the macOS runner. For Foundation-only modules, add a separate `swift test` job on an Ubuntu runner. Keep the Darwin-only code (`FileManager.containerURL`, ActivityKit) out of that package. Backup sync needs a protocol seam around `SubsonicClient` so a fake client can be injected.
- Validation: the new test job is green on a known-good commit and red when a deliberate bug is introduced.

**HDX-CI-07 — P3 — The Kick secret step runs on every build (cross-reference).**
- Evidence: `ios.yml:39-45`. See HDX-SIG-03 for the exposure.
- Fix: covered by HDX-SIG-03. As a partial measure, do not write the file on branch builds that do not produce an IPA.

**HDX-CI-08 — Checked, not a defect (positive).**
- The commit message reaches the screenshot step through an environment variable, not by interpolation into the script, so commit text cannot inject shell.
- `.gitignore:12` excludes `KickLiveWidget/KickSecrets.swift`, so the secret file is not committed.
- Both fetch scripts use `set -euo pipefail`.

**HDX-CI-09 — P3 — `apps.json` has no digest, and the entitlements fallback declares only two files.**
- Evidence: `scripts/make-source.py:42-50` writes `downloadURL` and `size` for each version, but no `sha256`. `:51-71` publishes `sourceURL` as `releases/latest/download/apps.json`. `:35-38` reads entitlements from only two repo files in the fallback path.
- Impact: the SideStore source cannot be checked against the IPA digest, so a replaced asset is not detectable from the source. The entitlements fallback under-declares the app's permissions if the fallback is used.
- Confidence: confirmed static (absence of `sha256`). The source-format key name for digests was not verified (§8).
- Fix: compute `sha256` of `Duet.ipa` in `ios.yml` and have `make-source.py` emit it, with the key name checked against the SideStore/AltStore source format. Read every entitlements file in the fallback path.
- Validation: CI step `jq -e '.apps[0].versions[0].sha256'` on the generated `apps.json`, and a comparison with `shasum -a 256 Duet.ipa`.

**HDX-CI-10 — P3 — Screenshot scripts run without `-e`.**
- Evidence: `scripts/screens.sh:6` and `scripts/carplay-screens.sh:5` use `set -uo pipefail`, so a failed command in the middle of a script does not stop the run. A grep for password literals in both scripts found none.
- Impact: a broken screenshot step may upload partial artifacts and still report success.
- Confidence: confirmed static. Some steps may rely on ignored failures, so check each one before adding `-e`.
- Fix: `set -euo pipefail`, and mark the steps that may fail with `|| true` and a comment.
- Validation: run a copy of the script with a failing first command; it must stop.

### 2.3 Extension data paths (widgets, Live Activity, broadcast, Intents, CarPlay)

#### Widgets and shared container

**HDX-EXT-01 — P2 — The widget keeps the previous account's data and artwork after logout.**
- Evidence: `KnightMusic/Core/Support/WidgetBridge.swift:55-59`. `setupLibraryQueries` cancels the old query tasks (lines 56-57) and then returns on a nil database (line 59) without clearing `recentQuery`, `newestQuery` or `favoritesQuery`. `fetchRecentAlbums` (`:276-282`) and `fetchNewestAlbums` (`:291-297`) return the stale `value` when it is non-empty. `favoritesQuery?.value` is read at `:214`. `KnightMusic/Core/Library/LiveQuery.swift:31-34`: `load()` returns the stale value when `database?.pool` is nil. `performUpdate` (`:100-272`) rewrites the snapshot, and artwork files named `cover_<id>.jpg` and `album_<id>.jpg` are only deleted when unreferenced (`:253-259`). Once written, they are never refreshed.
- Trigger: sign out or switch accounts while a widget is on the Home Screen. Any later observed player or library change calls `scheduleUpdate` (debounce 1 s), which calls `performUpdate`.
- Impact: album titles, favourites and artwork from the previous account stay in the shared container and on the widget. On a shared device this leaks one account's library into another account's session.
- Confidence: confirmed static (data path). Runtime needed to confirm that `performUpdate` fires after logout and that the widget reads the stored file.
- Fix: when `database` is nil, set the three queries to nil and call `performUpdate` with `.empty`. Add `LiveQuery.reset()`, called on teardown, so the stale `value` is cleared. Delete cover and album artwork files on account removal.
- Dependencies: HDX-EXT-02 (same teardown hook).
- Validation: pure-logic test. Put the snapshot writer behind a protocol with a fake container. Assert an empty snapshot after teardown. Device: sign in as A, add the widget, sign out, and check that the widget no longer shows A's albums.

**HDX-EXT-02 — P1 (security) — Recognition credentials stay in plaintext App Group defaults after logout.**
- Evidence: `KnightMusicWidgets/Shared/RecognitionClient.swift:7-36`. `RecognitionCredentials` saves and loads from the group's `UserDefaults` under a fixed key. There is no clear function. `KnightMusic/Core/Recognition/ShazamService.swift:267-280`: `makeCredentials` sets `token = md5(password + salt)`. `ShazamService.swift:282-284`: `publishCredentials` is `makeCredentials()?.save()`, called from the session observer. `KnightMusic/App/AppModel.swift:375-399`: `removeAccount` does not clear recognition credentials.
- Trigger: logout or account removal, on a device where recognition credentials were ever published.
- Impact: the password-derived Subsonic token and its salt, the username and the server addresses stay in a plaintext property list in the shared container. Token and salt are enough to call the API as the user until the password changes. Recognition and the broadcast extension keep working after the account is removed from the app. The values are not in the Keychain, so no data-protection class applies.
- Confidence: confirmed static (no clearing path). Runtime is needed only to confirm where the file ends up.
- Fix: clear `RecognitionCredentials` in `removeAccount` and whenever the active account changes. Store credentials in the Keychain with an access group, if Q-1 permits it. Otherwise keep a short-lived token that the server can revoke. The broadcast extension still needs a copy, so the design must keep one there.
- Dependencies: Q-1, HDX-SIG-02 (credentials travel over HTTP).
- Validation: pure-logic test with a fake defaults suite. `removeAccount` must clear the key. Device: log out, then check that `RecognitionCredentials.load()` returns nil through a debug log. Server: after a password change, the old token must be rejected (manual).

**HDX-EXT-03 — P2 — `RecognitionClient.identify` stops at the first HTTP error and never tries the other addresses.**
- Evidence: `RecognitionClient.swift:80-112` (from the earlier read). Endpoints are built at `:39-51`. The `catch` at `:104-105` rethrows `RecognitionClientError.server` for any non-200 status, so the loop over endpoints ends on the first 5xx or 404. Only 401 is handled as a deliberate stop.
- Trigger: the first candidate (usually LAN) returns an HTTP error, for example during a server restart or behind a reverse proxy, while another configured address would succeed.
- Impact: recognition fails when a working address exists. The user sees a generic error, not an address problem.
- Confidence: confirmed static (control flow, from the earlier read). A unit test would confirm it.
- Fix: on `.server` and on network errors, move to the next endpoint. Stop only on 401.
- Validation: XCTest with a stub `URLProtocol`. Endpoint 1 returns 502 and endpoint 2 returns 200. The result must be success.

**HDX-EXT-04 — P2 — Recognition puts credentials in the URL query string.**
- Evidence: `RecognitionClient.swift:39-51` appends `u`, `t` and `s` as query parameters.
- Impact: credentials are written to server access logs, proxy logs and any URL-based telemetry. Over HTTP (HDX-SIG-02) they are also visible on the wire.
- Confidence: confirmed static.
- Fix: send the credentials in a header or a POST body. This needs the automix server (other reviewer's scope) to accept the new form.
- Validation: unit test asserts the request URL has no query string. Server contract check is coordinated with the server reviewer.

**HDX-EXT-05 — P2 (hypothesis, runtime) — The recognition intent may report success without doing anything.**
- Evidence: `KnightMusicWidgets/Shared/PlaybackIntents.swift:131`: `guard let handler = IntentRecognitionBridge.handler else { return .result() }`. The handler is set only by `WidgetBridge.start` (`WidgetBridge.swift:25-26`), which runs in the app process. The `Shared` folder is compiled into the widget target too.
- Trigger: `RecognizeMusicIntent` runs in the widget extension process, for example from a Control Center control, with the app not running. The handler is nil, so the intent returns success.
- Impact: the Shortcut or Control reports success and nothing is recognised.
- Confidence: hypothesis (runtime). I could not confirm from Apple's documentation which process `perform()` runs in (§8).
- Fix: throw an error when the handler is nil, or set `openAppWhenRun` so the app process runs the intent.
- Validation: device. Kill the app, then trigger "Recognize Song" from the Action button or a control. Check whether a Live Activity appears and what the Log subsystem records.

**HDX-EXT-06 — P2 (UX) — A successful broadcast match ends through the error path.**
- Evidence: `KnightMusicBroadcast/SampleHandler.swift:30-46`: on `.matched` the handler adds the track to `RecognizedTracksStore`, posts to `BroadcastResultMailbox`, sends a notification and then calls `stop(...)`. `SampleHandler.swift:69-75` builds the stop error with the `com.knightabdo.knightmusic.broadcast` error domain and passes it to `finishBroadcastWithError`.
- Impact: ReplayKit treats the successful match as an error ending. The user may see a failure message after a success.
- Confidence: confirmed static (call). The on-screen result is a hypothesis that needs a device check.
- Fix: decide how the broadcast should end on success. Options: keep recognising until the user stops it, and deliver the match by notification only. Do not rely on an undocumented graceful-finish method (§8).
- Validation: device. Start a broadcast, play a known track, and note the system message.

**HDX-EXT-07 — P3 (hypothesis) — Poster downloads have no size cap, and the Live Activity download has no short timeout.**
- Evidence: `KnightMusicBroadcast/SampleHandler.swift:58-66` (`posterAttachment`) downloads the server-provided artwork with `timeoutInterval = 5` and `URLSession.shared.data`, with no size cap. `KnightMusicWidgets/Shared/RecognitionActivityManager.swift:76-78` downloads the Live Activity poster with `URLSession.shared.data(from:)`, at the default timeout and with no size cap. (Correction: the broadcast path does have a timeout. An earlier draft said it did not.)
- Impact: broadcast extensions run under tight memory and time limits (Apple's limits are not verified here). A large image held whole in memory could fail the extension.
- Confidence: hypothesis (runtime).
- Fix: add a size cap (stream to a file, and downsample). Or skip the poster inside the extension.
- Validation: device profiling of the extension with a large artwork URL.

**HDX-EXT-08 — P3 — Results can be lost between processes.**
- Evidence: `KnightMusicWidgets/Shared/RecognizedTrack.swift:45` falls back to `.standard` when the App Group suite is missing. `add()` loads, then saves. `clear()` does not load first. There is no lock, so the store is last-writer-wins across processes.
- Impact: a broadcast match written during an app write can be lost. A missing group sends matches into the extension's own defaults, where the app never reads them.
- Confidence: confirmed static.
- Fix: make the app the only writer. The extension appends to a file, and the app merges it. Or use a file lock.
- Validation: pure-logic test with two store instances on the same suite.

**HDX-EXT-09 — P3 — Live Activity poster files accumulate.**
- Evidence: `KnightMusicWidgets/Shared/RecognitionActivityManager.swift:69-109` writes `shazam_art_*.jpg` into the group. `endActivity` (`:168-182`) deletes a file only when a `cleanupFileName` is passed. `removeOldPosters` (`:121-129`) runs only when no activities remain.
- Impact: each update that replaces the poster leaves the old file behind. The files are small, but they accumulate.
- Confidence: confirmed static.
- Fix: delete the previous poster on each update, and sweep stale files on launch.
- Validation: pure-logic test with a temp directory.

**HDX-EXT-10 — P3 (hypothesis) — A dismissal task may be stored after it is needed.**
- Evidence: `RecognitionActivityManager.swift` assigns `dismissTask` after an `await` in `updateMatched` (`:69-109`).
- Impact: a dismissal scheduled before the assignment cannot be cancelled. A stale dismissal could then end a newer activity.
- Confidence: hypothesis (race). Needs a runtime check.
- Fix: assign the task before the await, or use a generation token.

**HDX-EXT-11 — P3 — Local title matching does not escape LIKE wildcards.**
- Evidence: `KnightMusic/Core/Recognition/ShazamService.swift:289-303` builds `Column("title").like("%\(wanted)%")` from the raw title. `%` and `_` are not escaped. It then calls `fetchAll` and takes the first row.
- Impact: a title with `%` or `_` matches unrelated songs. The query loads every match to use one row.
- Confidence: confirmed static.
- Fix: escape the wildcards, use `LIMIT 1`, and order by best match. Or use the FTS index.
- Validation: GRDB in-memory test with titles containing `%` and `_`.

**HDX-EXT-12 — P3 (hypothesis) — Recognition changes the audio session during playback.**
- Evidence: `ShazamService.swift:182-200` switches to `.playAndRecord` with `mixWithOthers`, `defaultToSpeaker` and `allowBluetoothA2DP`. It does not restore the previous category.
- Impact: the main player may duck, stop or change route while recognition runs.
- Confidence: hypothesis (runtime).
- Fix: save the category before the switch and restore it afterwards.
- Validation: device. Play music, start recognition, and check whether playback continues and the route stays correct.

#### App Intents

**HDX-INT-01 — P2 (policy and privacy) — Library playback intents run without authentication.**
- Evidence: `KnightMusic/Intents/PlayIntents.swift` sets `authenticationPolicy = .alwaysAllowed` on `PlayAlbumIntent` (`:61`), `PlayArtistIntent` (`:101`), `PlayPlaylistIntent` (`:132`), `PlaySongIntent` (`:163`), `ResumeIntent` (`:202`), `PauseIntent` (`:237`) and `PlayDownloadsIntent` (`:258`). The extension at `:278-292` adds the same policy for `ShuffleLibraryIntent`, `PlayFavoritesIntent`, `NextTrackIntent` and `PreviousTrackIntent`. The entity queries in `KnightMusic/Intents/Entities.swift` (`suggestedEntities`, `entities(matching:)`) return album, artist, playlist and song names.
- Trigger: a Siri or Shortcuts request on a locked device.
- Impact: a locked phone can list and play library content. The Shortcuts picker shows names without unlock.
- Confidence: confirmed static (declarations). Locked-device behaviour is a hypothesis until tested.
- Fix: decide Q-5. If the policy stays, document it. If not, change those intents to `.requiresLocalDeviceAuthentication`, and keep `PauseIntent` open.
- Secondary (hypothesis): `KnightMusicWidgets/Shared/PlaybackIntents.swift` declares four of these intents. That file compiles into the widget, but the `.alwaysAllowed` extension lives only in `KnightMusic/Intents/PlayIntents.swift`, which the widget does not compile. The widget binary may therefore use a different default. Check on device.
- Validation: locked-device test with Siri and a Shortcut.

**HDX-INT-02 — P3 (UX) — Intents do not apply the offline playable filter that CarPlay uses.**
- Evidence: `KnightMusic/Intents/AppPlaybackHandler.swift:55-102` and `PlayIntents.swift:81, 121, 152, 183, 216, 271` pass songs straight to `player.play`. CarPlay filters first (`CarPlayCoordinator.swift:191-198` and `:251-256`). `KnightMusic/Core/Playback/PlayerEngine+Playback.swift:132` reports "None of the songs in the queue are available offline." after the intent has already said "Playing …".
- Impact: offline, the dialog can claim playback that cannot happen. The error appears later, in app.
- Confidence: confirmed static.
- Fix: move the playable filter into a shared helper used by intents and CarPlay.
- Validation: unit test on the filter. Device offline test with mixed downloaded and streamed songs.

**HDX-INT-03 — P3 — Empty results are silent in one path and errors in another.**
- Evidence: `AppPlaybackHandler.swift:64, 80, 96` return without feedback. `PlayIntents.swift:213-215` and `:268-270` throw `IntentError`.
- Impact: the same empty result gives different feedback depending on the entry point. `CLAUDE.md` requires errors to surface.
- Confidence: confirmed static.
- Fix: throw in `AppPlaybackHandler` too.

**HDX-INT-04 — P3 — `PauseIntent` reports success when there is no app model.**
- Evidence: `PlayIntents.swift:243-245` returns "Paused" when `AppModel.shared` is nil.
- Impact: a false success. In practice `AppModel.shared` is created at app launch, so this is unlikely to be reached.
- Confidence: confirmed static.
- Fix: throw `IntentError.notSignedIn`.

**HDX-INT-05 — P3 (performance) — Random selection sorts the whole table.**
- Evidence: `PlayIntents.swift:211` and `AppPlaybackHandler.swift:62` use `ORDER BY RANDOM() LIMIT 200`, which sorts every row. `CarPlayCoordinator.swift:245-247` loads the full library (`limit: nil`) to shuffle.
- Impact: cost grows with library size. The CarPlay path loads every song into memory.
- Confidence: confirmed static. The cost at scale is a hypothesis until measured.
- Fix: pick a random rowid range, or sample with a bounded query.
- Validation: GRDB test that times the query on a synthetic 50,000-row database.

**HDX-INT-06 — P3 (correctness) — Entity search only looks at the first 200 rows of its fallback.**
- Evidence: `Entities.swift:66` (albums), `:139` (artists) and `:274` (songs) run `ORDER BY name LIMIT 200` and then filter by substring in Swift. The fallback runs only when the full-text search returns fewer than 50 hits.
- Impact: a substring match beyond the first 200 alphabetical rows is never returned.
- Confidence: confirmed static.
- Fix: move the substring filter into SQL (`LIKE` with `ESCAPE` and `COLLATE NOCASE`) with `LIMIT 50`.
- Validation: GRDB test with 300 albums, where a match sits past row 200.

**HDX-INT-07 — Checked, not a defect.** The entity helper `EntityDatabaseHelper.database()` (`Entities.swift:7-13`) calls `startIfNeeded` and reads the database at once. I suspected a cold-start race, but `AppModel.init` calls `restoreSession` (`AppModel.swift:77`), which calls `activate` (`:403-406`, `:413-426`) and sets `database` synchronously. There is no race.

**HDX-INT-08 — Checked, not a defect.** `AddCurrentSongToNavidromeIntent` (`KnightMusic/Intents/AddCurrentSongToNavidromeIntent.swift`) guards on `song.isYouTube` before submitting the import action.

#### CarPlay

**HDX-CP-01 — P2 — Tabs are replaced without being stopped, so their observation tasks keep running.**
- Evidence: `KnightMusic/CarPlay/CarPlayCoordinator.swift:130-133` (`showTabBar`) creates and starts four new tab objects, with no `stop()` on the previous ones. Existing tabs are stopped only on the other paths (`:70-74`, `:104-107`). `KnightMusic/CarPlay/CarPlayListenNowTab.swift:28-52`: `start()` returns early only when `isObserving` is already set on the same instance. `stop()` cancels the tasks. The same pattern applies to the other tabs.
- Trigger: any `sessionRevision` change while the tab bar is showing, such as an account switch or an address change (`KnightMusic/App/AppModel.swift:105-108`).
- Impact: the old tab objects keep their `LiveQuery` tasks alive, which duplicates database observation on every account switch. Their templates are no longer shown, but the work continues.
- Confidence: confirmed static (leak). Runtime measurement of live observations is needed to size it.
- Fix: add a `tearDownTabs()` helper that stops and clears the four tabs. Call it from `showTabBar` before reassigning, from `showSignInPrompt`, and from `disconnect`.
- Validation: a debug counter of live `LiveQuery` tasks. Switch accounts and check the counter returns to the baseline. The CarPlay screenshot script can be extended to switch accounts in the simulator.
- Checked, not a defect: `CarPlayDetailTemplates.swift:127-134` cancels its `queryTask` when the template disappears.

**HDX-CP-02 — P3 (performance) — Shuffle in CarPlay loads the whole library.** `CarPlayCoordinator.swift:241-259` loads every song when the database is present (`limit: nil`, `:246`), then shuffles the full array. The intents path caps this at 200 (`AppPlaybackHandler.swift:62`). See HDX-INT-05.

**HDX-CP-03 — Policy — The CarPlay debug routing ships in release builds.** `KnightMusic/CarPlay/CarPlayDebugRouting.swift:8-25` is inert unless `DebugLaunch.isDemo` is true, which comes from a `UserDefaults` key (`DebugLaunch.swift:8`) that only launch arguments can set. Checked: no effect in normal use. Still a policy item (Q-6).

### 2.4 Backup and restore

Model: the backup is one Navidrome playlist named "Knight Music Backup", owned by the account, with the envelope in its comment (`KMBACKUP1:` prefix, JSON → zlib → base64). Sync runs from the debounced change observer (`AccountBackupService.swift:85-100`, 4 s), on background, and on sign-in. The first sync on a device takes the server copy. After that, a newer server copy is applied only when the device has no unsynced changes. Otherwise the device uploads.

**HDX-BKP-07 — P2 — A backup this build cannot read is overwritten, and the other copies are deleted.**
- Evidence: `AccountBackup.swift:58-61` returns nil for `format > currentFormat`. `AccountBackupService.swift:312-318` (`readRemote`) returns all owned playlists, but decodes only the newest readable envelope (`:315-316`). `upload` (`:295-303`) chooses `ordered.first` from the full `playlists` list, which includes unreadable ones. It overwrites that comment (`:303`) and deletes every other playlist (`:299`). `performSync` reaches the upload through `remote == nil` or a changed fingerprint (`:163`).
- Trigger: a newer app build (or a corrupt comment) wrote the most recently changed backup playlist, and this build syncs.
- Impact: an older build destroys the newer backup. On a sideload downgrade or a mixed-version pair, the newer build's data is lost, and other devices' backups are deleted.
- Confidence: confirmed static. Runtime is needed only to confirm the Navidrome `changed` ordering.
- Fix: in `upload`, treat an unreadable newest playlist as a blocker. Do not write; post a notice ("Backup was made by a newer version of Knight Music") and stop. Delete duplicates only after a successful write, and only duplicates this build can read.
- Dependencies: BKP-06, BKP-02 (format change), HDX-CI-06 (test seam).
- Validation: pure-logic XCTest with a fake client (protocol seam). Playlist list with one comment at `format: 2`: assert no `updatePlaylist` and no `deletePlaylist` call.

**HDX-BKP-02 — P2 — The Discord user token and the Hermes key go into the backup, and the UI says they don't.**
- Evidence: `BackupSnapshot.swift:8` lists `discord_user_token` and `hermes_api_key`. `:39-41` captures them from the Keychain. `AccountBackup.swift:46-49` encodes JSON → zlib → base64 with no encryption. `AccountBackupService.swift:293-303` writes the result into a Navidrome playlist comment. UI: `DiscordSettingsView.swift:118` says the token is "saved exclusively to your device's encrypted Keychain" (true locally, false once backed up). `BackupSection.swift:45` says "saved privately to your Navidrome account".
- Trigger: backup sync is on (default `isEnabled` true, `AccountBackupService.swift:57`) and a secret is set.
- Impact: anyone who can read the playlist comment obtains the Discord user token and the Hermes key. That includes the server operator and any admin, and any API client with the account's credentials. A Discord user token grants full access to the Discord account, so this is a credential disclosure.
- Confidence: confirmed static. Exposure depends on who can read the server's data; the server is owner-controlled (Q-9).
- Fix: exclude both secrets from the envelope by default, or encrypt the envelope with a key derived from a user passphrase (a random salt, a KDF, AES-GCM via CryptoKit) before upload. Correct the two UI strings in the same change.
- Dependencies: Q-9; BKP-07 (format change).
- Validation: round-trip XCTest: encode a `BackupContent` that holds a fake test value (never a real credential) and assert the comment contains no plaintext of it.

**HDX-BKP-01 — P3 — Restore deletes synced keys the backup lacks, so mixed app versions erase newer settings.**
- Evidence: `BackupSnapshot.swift:56-58` removes every synced local key that the envelope lacks. Capture (`:35-36`) includes only keys the current build's domain holds. A build restoring a backup written by a newer build deletes the keys it does not know. The next local change then uploads the result (`AccountBackupService.swift:163-164`).
- Trigger: two devices running different builds (or a sideloaded downgrade). The older one applies the newer backup, removes keys it does not use, and the next local change overwrites the backup.
- Impact: the newer build's settings are erased for good. Narrow: it needs mixed versions. Restore is designed to make the device exactly match the server copy, so the deletion is intentional, but it also deletes keys that were never in the envelope.
- Confidence: confirmed static (code path). The scenario is plausible but unverified on device.
- Fix: use tombstones. Delete only keys this device or another device recorded as removed, and keep keys absent from the envelope when the envelope's writer does not know them.
- Validation: pure-logic XCTest with a fake defaults suite. The envelope lacks key K that the local suite holds: assert K survives under the chosen fix, and that a recorded deletion still applies.

**HDX-BKP-03 — P2 — Backup size is unbounded.**
- Evidence: `AccountBackup.swift:46-49` (zlib + base64 comment). `BackupSnapshot.swift:43-45` includes every Knight chat JSON file (`readConversations`, `:82-92`) and the download list for every device (`:44-45`). `AccountBackupService.swift:305` logs the size in KB, with no cap.
- Trigger: many or large conversations, or a large offline library (thousands of song IDs per device).
- Impact: the upload fails, or the server truncates the comment. Truncation would make the envelope undecodable, which runs into BKP-07 behaviour. The server's comment limit was not verified (hypothesis).
- Confidence: confirmed static (no cap). Server limit: hypothesis (runtime). Check the Navidrome playlist schema for the comment column length.
- Fix: measure the envelope before upload and refuse with a visible error above a cap. Move chats and download lists to separate playlists or chunks. Read back after write and compare the length.
- Validation: owner-run test on a throwaway account: upload a 100 KB comment and read it back.

**HDX-BKP-04 — P3 — When both sides changed, this device silently overwrites the server copy.**
- Evidence: `AccountBackupService.swift:152-161`: the remote is newer and the local fingerprint has changed, so the code logs at info level (`:160`) and falls through to upload (`:163-164`). The upload replaces the newest backup (`:303`).
- Trigger: two devices change settings between syncs.
- Impact: the other device's changes are lost, with only an info log line and no user notice.
- Confidence: confirmed static.
- Fix: post a notice ("Backup conflict: kept this device's settings"), and keep the server copy in an archived playlist, or merge per key by `updatedAt`.
- Validation: pure-logic test with two fingerprints; assert a user-visible notice.

**HDX-BKP-05 — P3 (latent) — The excluded prefixes are short and case-sensitive.**
- Evidence: `BackupSnapshot.swift:11-19` excludes any key starting with `NS`, `UI`, `IN`, `AK`, `PK`, `_`, `Apple` and similar. Checked: no current `forKey:` in the app uses those prefixes. The only `KM` keys are `KMDemo`, `KMScreen` and `KMCarPlayScreen` (`DebugLaunch.swift:8-9`, `CarPlayDebugRouting.swift:16`).
- Impact: a future key such as `INTRO_seen` or `UIHint` would never sync, silently. No current impact.
- Confidence: confirmed static (rule); latent.
- Fix: exclude by exact key or by one explicit namespace (for example `km.device.`), and add a unit test that lists the synced keys.
- Validation: test that asserts `isSynced` on a list of real keys.

**HDX-BKP-06 — P3 — Duplicate-playlist cleanup swallows errors.**
- Evidence: `AccountBackupService.swift:299` `try? await client.deletePlaylist(id:)`. `CLAUDE.md` says errors must surface.
- Impact: duplicates can survive silently, and a failing server is hidden. A stale duplicate from another device can later appear as the newest, since the sort is by `changed`.
- Confidence: confirmed static.
- Fix: collect failures, log them with `Log.sync.warning`, and retry on the next sync.
- Validation: a fake client that throws on delete; assert a log entry.

**HDX-BKP-08 — P3 (policy-leaning) — Applying a server copy replaces this device's settings and secrets without a prompt.**
- Evidence: `applyAtLogin` (`AccountBackupService.swift:221-225`) and the first-sync branch (`:152-157`) apply the remote without confirmation. `apply` (`:254-272`) overwrites local defaults. `BackupSnapshot.apply` (`:63-70`) deletes a local secret when the envelope lacks it.
- Trigger: sign into an account whose backup lacks the Discord token, or whose settings differ from this device's.
- Impact: this device's Discord token and Hermes key are deleted on sign-in, and settings are replaced silently (a notice is shown only after the fact).
- Confidence: confirmed static. The sign-in replacement is by design. The secret deletion may be unintended.
- Fix: ask before applying when this device holds settings or secrets the envelope lacks ("Replace this device's settings with the backup from X?"). Keep a local secret when the envelope has none.
- Validation: pure-logic test of `apply` with a secret absent from the envelope (expected: kept under the fix).

**HDX-BKP-09 — P3 (trust boundary) — A backup can add server addresses, including plain HTTP.**
- Evidence: `AccountBackupService.swift:274-282` (`mergeAddresses`) appends any address whose scheme starts with `http` (which also matches `https`) and saves the account without asking.
- Trigger: a backup that lists an address the user did not configure, for example an old or attacker-chosen host.
- Impact: the app sends its token and salt (`u`, `t`, `s`) to that host, which can be plain HTTP given HDX-SIG-02. Writing the playlist comment needs the account owner's or an admin's access, so the risk is low.
- Confidence: confirmed static.
- Fix: accept `https` only, and show the added address to the user before saving.
- Validation: unit test with `http://` and `https://` entries; assert only the expected ones are appended.

**HDX-SEC-KEYCHAIN-FALLBACK — P2 (hypothesis) — Secrets fall back to a plaintext JSON file, and reads fall back silently.**
- Evidence: `KnightMusic/Core/API/Keychain.swift:32-35` writes to `credentials.json` when the status is `errSecMissingEntitlement`. `:69-71` gives the fallback path in Application Support. `:41-52` returns the file value on any failure, not only "not found" (`:51`). `:84-93` writes plain JSON, protected only by the file's protection class (`completeFileProtectionUntilFirstUserAuthentication`). The file is in Application Support, so it is included in device backups as an ordinary file.
- Trigger: the app runs without a keychain entitlement. The header comment (`:7-9`) says this happens only in unsigned builds (CI and simulator). The CI compile step disables signing (HDX-CI-06). Whether SideStore's re-signing supplies the keychain entitlement was not verified.
- Impact: if it happens on a device, the Subsonic passwords, Hermes key and Discord token sit in a plaintext file, outside the Keychain. They are also in unencrypted device backups.
- Confidence: hypothesis (runtime). Check on device whether the "Keychain unavailable (unsigned build)" warning appears in Diagnostics.
- Fix: fail closed in release builds (refuse to store secrets when the fallback would be used), or confirm SideStore keeps the keychain entitlement and drop the fallback from release builds.
- Validation: device check (Diagnostics after a SideStore install). CI: a build-type check that release builds do not compile the fallback path.

**HDX-SEC-KEYCHAIN-02 — P3 — `Keychain.set` deletes the old value before the new one is added.**
- Evidence: `Keychain.swift:23` runs `SecItemDelete(base)` before `SecItemAdd` (`:27`). On any add failure other than the entitlement case, `set` throws at `:38` after the old item is already gone. `BackupSnapshot.apply` (`BackupSnapshot.swift:63-67`) logs and continues after a `set` failure, so a failed restore can delete the device's existing Discord or Hermes secret.
- Trigger: `SecItemAdd` fails (for example `errSecInteractionNotAllowed` during a background restore).
- Impact: a secret is lost after a failed write.
- Confidence: confirmed static (ordering). How often the add fails is a hypothesis.
- Fix: update in place with `SecItemUpdate` when the item exists, and delete only after a successful add.
- Validation: the Keychain needs entitlements, so test through an injected store protocol.

**Checked, not a defect (Keychain transient nil):** `Keychain.get` returns nil on any failure (`:41-52`), so a transient failure looks like "no secret". The backup then omits the secret (`BackupSnapshot.swift:40`). Items use `AfterFirstUnlock` (`:26`), and background sync cannot run before the first unlock, so this is unlikely. Recorded, not filed.

### 2.5 Update checker

`UpdateChecker` (`KnightMusic/Core/Support/UpdateChecker.swift`) reads the latest GitHub release, compares it with the bundle version, and hands the IPA URL to SideStore (`sidestore://install?url=…`). The check runs on launch and foreground, throttled to six hours (`:27`, `:46-49`). Manual checks ignore the throttle (`UpdatesSection.swift`, `check()`). A failed install falls back to the release page (`UpdatesSection.swift:14-18`).

**HDX-UPD-01 — P3 — A failed check blocks automatic retries for six hours.**
- Evidence: `UpdateChecker.swift:46-49` (`checkIfDue` returns while `lastCheck` is within six hours). `:55` sets `lastCheck` before the request. `:66-69` only logs and sets `.failed`.
- Trigger: launch while offline, or a GitHub 5xx.
- Impact: no banner until six hours later. A manual check still works.
- Confidence: confirmed static.
- Fix: set `lastCheck` only on success, or retry after a shorter interval (about 15 minutes) following a failure.
- Validation: pure-logic test with an injected clock and a failing fetch (needs a seam).

**HDX-UPD-02 — P3 — The version comparison treats non-numeric parts as zero, so branch builds are always "behind".**
- Evidence: `UpdateChecker.swift:136-144` parses each part with `Int($0) ?? 0`. `:31` reads the bundle string, which is `0.1.0` on branch builds (`project.yml:13`).
- Trigger: a pre-release tag such as `1.2.0-beta` compares as `1.2.0`, so it is not offered to a `1.2.0` build. Any branch build (`0.1.0`) is offered every release.
- Impact: a wrong banner on branch builds, and no offer for a pre-release that is newer than the running build's numeric part.
- Confidence: confirmed static.
- Fix: parse dotted numbers with an explicit pre-release rule, and compare against an embedded tag (SIG-07).
- Validation: table test on `isVersion`: `("1.2.0", "1.2.0-beta")` false; `("0.4.10", "0.4.9")` true; `("1.0.0", "0.1.0")` true.

**HDX-UPD-03 — P3 (policy, supply chain) — The install hands an unverified IPA URL to SideStore.**
- Evidence: `UpdateChecker.swift:129` picks the first asset whose name ends in `.ipa`. `:73-74` passes its URL to SideStore. The app does not check a digest or signature, and `apps.json` has no digest either (HDX-CI-09).
- Trigger: the release asset is replaced (for example through the write token in HDX-CI-01 or HDX-CI-02).
- Impact: a replaced IPA is offered to every user who checks for updates.
- Confidence: confirmed static (absence of a check).
- Fix: publish the SHA-256 in the release notes and in `apps.json`, and verify it in the source metadata where SideStore supports it (Q-10).
- Validation: CI prints and publishes the digest; manual check against the release.

**HDX-UPD-04 — P3 — `dismissedUpdateVersion` is device state, but it is backed up.**
- Evidence: `UpdateChecker.swift:28`, `:37`, `:42` store the key in `UserDefaults.standard`. `BackupSnapshot.swift:11-19` does not exclude it, so it syncs to the server backup and to other devices.
- Impact: dismissing the banner on one device hides it on the others.
- Confidence: confirmed static.
- Fix: add `dismissedUpdateVersion` to the excluded list, or move device state under an excluded prefix.
- Validation: `isSynced("dismissedUpdateVersion") == false`.

**Checked, not a defect:** the decoded `draft` and `prerelease` fields (`:106-107`) are unused. GitHub's documented behaviour is that `/releases/latest` excludes drafts and prereleases. That documentation was not fetched in this audit (§8), so this is recorded, not verified.

### 2.6 Discord

Rich presence uses the user's Discord token against the Gateway (`wss://gateway.discord.gg/?v=9&encoding=json`, `DiscordGatewayClient.swift`) and the external-assets API (`https://discord.com/api/v10/applications/<id>/external-assets`, `DiscordAssetResolver.swift:97-130`). The default application ID is `DiscordSettings.swift:15`.

**HDX-DSC-04 — P1 (security) — Subsonic cover URLs with `u`, `t`, `s` are sent to Discord.**
- Evidence: `DiscordPresenceService.swift:173-188` (`resolveArtworkURL`) returns the Subsonic cover URL as `directURL`. It is built by `SubsonicClient.coverArtURL` (`SubsonicClient.swift:89-93`), then `makeURL` (`:411-415`), which appends `authItems()` (`:385-395`: `u`, `t`, `s`, `v`, `c`, `f`). `DiscordAssetResolver.swift:58-62` sends `directURL` as step 1 for public hosts. `:72-76` sends it as step 3 when iTunes finds nothing, for any host including LAN. `registerWithDiscord` (`:97-130`) posts `{"urls": [imageURL]}` (`:110`) with the user token in `Authorization` (`:106`).
- Trigger: presence and artwork are on (`DiscordSettings.swift:77`, default true), and a song has cover art and no iTunes match, or the host is public.
- Impact: the token-and-salt pair (replayable until the password changes, see HDX-SIG-02) goes to Discord's servers. Discord keeps the URL to proxy the image (retention: hypothesis). For LAN hosts, the credentialed URL leaves the device even though Discord cannot fetch it.
- Confidence: confirmed static (flow). What Discord stores is a hypothesis.
- Fix: never hand a Subsonic-authenticated URL to a third party. Use iTunes artwork only, or a credential-free artwork URL served by the always-on host (server reviewer). Remove step 1 and step 3 for any URL that carries credentials.
- Dependencies: DSC-03 (user token), Q-8, and the server reviewer for a credential-free artwork URL.
- Validation: unit test with a `URLProtocol` stub that captures the body of `registerWithDiscord`. Assert the body contains no `t=`, `s=` or `u=`. Never print the test's token values. Run in the XCTest job (HDX-CI-06).

**HDX-DSC-03 — Policy — User-token automation may breach Discord's rules.** The gateway identifies with the user token (`DiscordGatewayClient.swift:306`, `:316`), and the external-assets call uses it too (`DiscordAssetResolver.swift:106`). Discord's Community Guidelines prohibit self-bot and user-bot automation (fetched 2026-11-17, §8). The risk is action against the owner's Discord account. This is not a code defect; see Q-8.

**HDX-DSC-01 — P2 (hypothesis) — A fatal close is treated as an ordinary failure, and playback events reconnect.**
- Evidence: `DiscordGatewayClient.swift:150-163` (`handleWebSocketFailure`) recognises 4004 only from the `NSError` code or from the text "4004" (`:154-155`). The WebSocket close code is not read. `:165-177` (`scheduleReconnect`) backs off. `:87-95` (`updatePresence`) calls `connect(token:)` whenever the socket is down and the user did not disconnect (`:94`), and `connect` cancels the pending reconnect and resets state (`:64-66`). `DiscordPresenceService.swift:64-100` (`update()`) runs on every playback change and connects when disconnected (`:75-77`).
- Trigger: an invalid or revoked token (close 4004, authentication failed). Discord's documented status-code page lists 4004 and 4010–4014 as non-reconnectable (§8).
- Impact: every playback event opens a new session with the same invalid token, which bypasses backoff. That is repeated authentication attempts on the user's account, and it may add to the risk in DSC-03.
- Confidence: hypothesis (runtime). Whether URLSession reports the close code as an `NSError` code is not verified.
- Fix: read `URLSessionWebSocketTask.closeCode`. On 4004 and 4010–4014, set a terminal state, show "Token rejected" in Settings, and do not reconnect until the token changes or the user taps Test. `updatePresence` must not call `connect` in that state.
- Validation: fake WebSocket seam. Deliver close code 4004. Assert no reconnect, and no `connect` on the next `updatePresence`.

**HDX-DSC-05 — P2 (hypothesis) — Each partial token typed in Settings can open a gateway session.**
- Evidence: `DiscordSettingsView.swift:202-203` sets `settings.token` on every keystroke. `DiscordSettings.swift:42-57`: the `didSet` writes the Keychain each time and posts `.knightBackupContentChanged`. `DiscordPresenceService.swift:75-77` connects with the current token whenever the socket is down, presence is enabled and the token is configured (`DiscordSettings.swift:60-61`).
- Trigger: presence is enabled with no active socket, and the user types a token.
- Impact: partial tokens are sent in IDENTIFY, and each one fails. That feeds the loop in DSC-01. The backup sync also picks up the partial token if typing pauses longer than the 4 s debounce (`AccountBackupService.swift:86-87`), so a partial secret can reach the server backup until the next change syncs over it.
- Confidence: hypothesis (runtime).
- Fix: commit the token on submit, or after a one-second debounce. Connect only from the Test button. Validate the token's shape before saving.
- Validation: UI test that types a 10-character fake token. Assert zero gateway connects on a fake socket.

**HDX-DSC-06 — P3 (performance, rate) — Failed artwork lookups repeat on every update.**
- Evidence: `DiscordAssetResolver.swift:28-47` caches only non-nil results. `DiscordPresenceService.swift:141-145` (`resolveArtworkInBackground`) returns early only when `cachedArtwork[songId] != nil` (`:144`) or a lookup for the same song is in flight. Each `update()` (`:64-100`) that runs without a cached asset repeats up to three requests: Discord, iTunes, and Discord again.
- Impact: repeated POSTs to Discord and GETs to iTunes for songs that fail. iTunes rate limits are a hypothesis (not verified).
- Confidence: confirmed static.
- Fix: an in-memory negative cache per song ID (or artist and album), with a TTL of about 24 hours.
- Validation: a counting stub. Five updates for the same song with a failing lookup should produce one set of requests.

**HDX-DSC-07 — P3 — A token change while connected keeps the old identity.**
- Evidence: `DiscordGatewayClient.swift:49-68` (`connect`) updates `self.token` and resets session fields when the token changes (`:56-62`). It returns early at `:68` when `webSocketTask != nil`, so the existing socket keeps the previous account's identity. `DiscordPresenceService.swift:48` (`testConnection`) disconnects first. A plain token change does not.
- Trigger: change the token in Settings while connected.
- Impact: presence stays under the old account until the next disconnect, and the new token is saved but not used.
- Confidence: confirmed static (control flow).
- Fix: in `connect`, when the token differs from the token the active socket uses, disconnect first.
- Validation: fake socket. Change the token and assert the socket is replaced.

**Q-8 cross-reference:** see §3 (Discord user token).

### 2.7 Artwork and lyrics

**HDX-ART-01 — P2 (security) — Animated-artwork URLs from the m8tec reply are followed with no allowlist and no size cap.**
- Evidence: `KnightMusic/Core/Artwork/HLSArtwork.swift:29-32` takes `url` and `url_tall` from the reply and turns them into URLs with no scheme or host check. `:43-49` follows the master (`:44`), then the variant (`:46`), then the media file (`:49`), with `URLSession.shared.data(for:)` (the whole body in memory, 90 s). The variant and media URLs come from the playlist text (`pickVariant`, `mediaFileURL`). `AnimatedArtworkStore.swift:165-168` passes the same URLs through. `:183-187` (the cover fallback) reads the album cover with no size cap.
- Trigger: m8tec returns, or a playlist contains, an `http://` URL, a different host, or a very large body.
- Impact: a hostile or broken mirror can make the app download arbitrary content. Content is checked only by `AVURLAsset` playability after the full download (`:62-67`). A large body can spike memory. No credentials are sent to m8tec with these requests. The results are cached and played.
- Confidence: confirmed static.
- Fix: require `https` and a host allowlist. Verify the real media host against one sample reply first. Reject off-allowlist redirects. Stream with a byte cap (for example 200 MB) using `URLSession.bytes(for:)`, and verify before moving the file into the cache.
- Validation: `URLProtocol` stub. A reply with an `http://` URL, and a response with an oversized length, must both be rejected before anything is written. One sample-reply check by the owner.

**HDX-ART-02 — Policy — Lookups send song metadata to third parties.** m8tec receives artist and album on every lookup (`HLSArtwork.swift:20-22`), and results are cached per album. LRCLIB (`YouTubeLyrics.swift:30-32`, `https://lrclib.net/api/get`) receives the song metadata in the query items (`:32-40`, not fully read). See Q-11 and Q-13.

**HDX-ART-03 — P3 (performance) — Animated-artwork and cover downloads are held whole in memory.**
- Evidence: `HLSArtwork.swift:49-53` (`data(for:)`, then `data.write`), and `AnimatedArtworkStore.swift:183-187` (cover loaded into memory, then converted).
- Trigger: a large animated file or album cover.
- Impact: a memory spike on a background or low-memory device.
- Confidence: confirmed static. Peak memory is a hypothesis until measured.
- Fix: stream to disk with `URLSession.download(for:)`, which returns a temporary file.
- Validation: Instruments on a large sample, on device.

**HDX-ART-04 — P3 — The external YouTube client config is fetched from a third-party repository's `HEAD`.**
- Evidence: `KnightMusic/Core/YouTube/YouTubeConfigStore.swift:11` fetches an unpinned file from a third-party repository's `HEAD` (client versions and agent strings, per the doc comment at `:3-6`). `:12` fetches this repository's `main`, `config/youtube.json` (kill switch and overrides, applied last).
- Trigger: the third-party repository changes its file, or this repository's `main` changes its config.
- Impact: YouTube client identity metadata can change at run time without an app release. Whether any parsed field becomes a host or a URL was not verified, since the parser (`:80` onward) was not read.
- Confidence: confirmed static (source). Impact is unverified.
- Fix: pin the third-party file to a commit SHA, or copy the parsed table into this repository with a refresh script. Validate parsed values against an allowlist (version format, agent string length).
- Validation: parser unit test with a malformed file and an unexpected host.

**Checked, not a defect (lyrics):**
- `LyricsView.swift:169`: the karaoke timeline (`KaraokeLineText`, `:567`) is created only for the active line (`isActive && !item.words.isEmpty`).
- `LyricsView.swift:579`: the 30 fps `TimelineView` pauses when playback stops (`paused: !player.isPlaying`), and it runs for one line at a time, so the cost is small.
- `LyricsView.swift:271` and `:514-516`: the sleeps are cancellable and guarded (`userScrollTask` is cancelled on each user scroll, and the body checks `Task.isCancelled`).
- `LyricsView.swift:52`: the share-card rendering runs in a `Task` that inherits the main actor, so `ImageRenderer` is called on the main actor.

**Not read:** `LyricsTimeline.swift`, `LyricsOffsetStore.swift`, most of `LyricsView.swift`, `AnimatedArtworkService.swift`, `LockScreenClip.swift`, `NowPlayingAnimatedArtwork.swift`, `AnimatedImageConverter.swift`, `ArtworkPalette.swift` (§7).

### 2.8 Observability

Logging: `Log` (`KnightMusic/Core/Support/Log.swift`) writes each message to `os.Logger` with `privacy: .public` (`:40-43`) and keeps the last 1,500 lines in memory (`:20`, `LogBuffer`). `DiagnosticsView` shows and exports those lines.

**HDX-OBS-01 — P1 (candidate; hypothesis) — Error interpolation may write credentialed URLs to the logs.**
- Evidence: about 60 call sites interpolate a raw error with `\(error)` in `Log.*` calls. The grep output was cut at 60, so the total is higher. Examples: `KnightMusic/Core/Backup/AccountBackupService.swift:172`, `:193`, `:215`; `KnightMusic/Core/Library/SyncEngine.swift:106`; the sink in `KnightMusic/Core/Support/Log.swift:37-47`. `SubsonicError.transport(Error)` wraps the underlying error (`KnightMusic/Core/API/APITypes.swift:5-11`). Its `errorDescription` (`:13-24`) is sanitised, but `"\(error)"` uses the enum's debug form, not `errorDescription`. The wrapped `URLError` (an `NSError` underneath) can include `NSErrorFailingURLStringKey`, which holds the full request URL, including `u`, `t` and `s` (`SubsonicClient.swift:411-415`). This was not verified on iOS 26.
- Trigger: a failed request (timeout, offline, or a server error that wraps a transport error) during sync or sign-in, followed by one of those log lines.
- Impact: the token and salt reach (a) the in-memory buffer, which Diagnostics shows and exports (`Log.swift:46`, `DiagnosticsView.swift:73-82`), and (b) the unified log with `privacy: .public` (`Log.swift:40-43`). That log is readable by any tool attached to the device and is included in sysdiagnose archives. The token and salt are replayable until the password changes.
- Confidence: hypothesis (runtime). Verify how `"\(error)"` renders a `SubsonicError.transport(URLError)`, and whether the URL carries `t=`. This is the highest-priority runtime check in this audit.
- Fix: one helper, `Log.describe(_ error: Error) -> String`, that returns the error's type and `errorDescription`, and strips URL query strings. Replace raw `\(error)` in `Log` calls. Use `privacy: .private` for dynamic text (OBS-03).
- Validation: XCTest with a `URLProtocol` stub that fails with a URL containing `t=` and `s=`. Write `Log.app.error("x: \(error)")` through the helper, and assert that `Log.recentLines` has no `t=`, `s=` or `u=`. CI: a grep count of `\(error)` inside `Log` calls, recorded as a baseline before the fix and required to reach zero after it.

**HDX-OBS-02 — P3 — Logs are copied to the general pasteboard with no expiry or local-only flag.**
- Evidence: `DiagnosticsView.swift:80-82` writes `Log.exportText()` to `UIPasteboard.general.string`.
- Impact: the text (server address, track data, and any leaked credential from OBS-01) is shared through Universal Clipboard and clipboard history.
- Confidence: confirmed static. The UIKit option names are from API knowledge and were not fetched (§8).
- Fix: `UIPasteboard.general.setItems(_:options:)` with `.localOnly: true` and an `.expirationDate` about five minutes out.
- Validation: manual check with Universal Clipboard on another device.

**HDX-OBS-03 — P3 (policy) — Every message is logged `privacy: .public`.**
- Evidence: `Log.swift:40-43` marks the whole message public, and `:41` maps `.info` to `notice`. Many messages include server addresses, IDs or file names, for example `AccountBackupService.swift:236` and `:241`, and `AnimatedArtworkStore.swift:111`.
- Impact: any local tool attached to the device (Console, sysdiagnose) can read these values.
- Confidence: confirmed static. Policy: Q-11.
- Fix: default to `.private` for interpolated values, and use `.public` only for constant text.

**HDX-OBS-04 — P3 (policy) — Diagnostics shows and exports the server address.**
- Evidence: `DiagnosticsView.swift:16-21` (`activeAddressString`) and `:50` show the address. `Log.exportText` (`Log.swift:55-64`) puts the app version, OS version and export time in the header.
- Impact: sharing the export shares the server address, which may be a personal hostname.
- Confidence: confirmed static. Policy: Q-11.
- Fix: mask the host in the export (keep the first label only), and show the full value on screen only.

**HDX-OBS-05 — P3 — The Diagnostics log is an in-memory snapshot.**
- Evidence: `Log.swift:20` (1,500 lines, lost on relaunch). `DiagnosticsView.swift:141-146` loads `logLines` only on appear and on refresh, so new lines do not appear until the user refreshes.
- Impact: logs from a crash or an earlier session are lost, and live debugging is harder.
- Confidence: confirmed static.
- Fix: a file-backed, redacted ring buffer (see OBS-01), plus live updates from a notification posted by `Log.write`.
- Validation: write 1,600 lines; assert the count is 1,500 and the view updates without a refresh.

**HDX-OBS-06 — P3 (performance) — The export text is rebuilt on every body evaluation.**
- Evidence: `DiagnosticsView.swift:73` (`ShareLink(item: Log.exportText())`) and `:81` run inside `body`. `Log.exportText` (`Log.swift:55-64`) joins up to 1,500 lines and formats the date on each call. The two-second reset of `copied` (`:84-87`) also ends early if the user copies again.
- Impact: CPU on each re-render (for example each `copied` toggle). Cost not measured (hypothesis).
- Confidence: confirmed static.
- Fix: build the export on demand, in the button action or with a `Transferable` file. Cancel the reset task when a new copy starts.
- Validation: Instruments on a full buffer, on device.

---

## 3. Policy questions (not defects)

- **Q-1 — App Groups.** The entitlements declare App Groups. `CLAUDE.md` forbids them. The widget, broadcast and recognition features need them. Which should win? (HDX-SIG-01, HDX-EXT-02)
- **Q-2 — Arbitrary HTTP loads.** `NSAllowsArbitraryLoads` is global in the app and in the broadcast extension. Is plain-HTTP LAN access the intended contract, or should non-local addresses require HTTPS? (HDX-SIG-02)
- **Q-3 — Kick auth model.** Should the client secret stay on the device (client-credentials flow), or should a server hold it and proxy the data? (HDX-SIG-03)
- **Q-4 — CarPlay on device.** A free Apple ID cannot get the CarPlay entitlement, so the device build will not connect to CarPlay. Is that accepted? (HDX-SIG-04)
- **Q-5 — Unauthenticated intents.** Should library playback and entity lists run from a locked phone? (HDX-INT-01)
- **Q-6 — Demo harness.** The `KMDemo` and `KMCarPlayScreen` routing ships in release. Keep it, or move it behind a debug configuration? (HDX-CP-03)
- **Q-7 — Repository and release visibility.** Is the repository, or only its releases, public? The install URL implies it is, and that changes the severity of HDX-SIG-03.
- **Q-8 — Discord user token.** Presence and external assets use the owner's user token. Discord's Community Guidelines prohibit self-bot and user-bot automation (§8). Options: keep the feature and disclose the account risk in Settings, or remove it. The leak in HDX-DSC-04 is a separate fix either way. (HDX-DSC-03, HDX-DSC-01, HDX-DSC-04)
- **Q-9 — Secrets and chats in the backup.** Should the Discord and Hermes secrets, and the chat history, be on the Navidrome server at all? If yes, encrypt with a passphrase. If no, exclude them. (HDX-BKP-02, HDX-BKP-03)
- **Q-10 — Release integrity and remote config.** Release installs trust GitHub release assets with no digest (HDX-UPD-03, HDX-CI-09). YouTube client config is fetched from a third-party `HEAD` and this repository's `main` (HDX-ART-04). Pin, verify, or accept?
- **Q-11 — Log privacy and third-party disclosures.** Logs are public (OBS-03) and exportable (OBS-02, OBS-04). LRCLIB receives song metadata (ART-02). Decide retention and redaction.
- **Q-12 — iTunes Search disclosure.** The Discord artwork fallback sends artist, title and album to Apple's iTunes Search (`DiscordAssetResolver.swift:132-144`). Is that acceptable, and should the privacy text say so?
- **Q-13 — m8tec disclosure.** Artist and album go to a third-party mirror on each lookup (`HLSArtwork.swift:20-22`), with results cached per album. Acceptable?
- **Q-14 — Built-in server defaults in a public IPA.** `KnightDefaults.swift:8-12` ships a public tunnel hostname, a LAN address and an agent endpoint in every build. The values are deliberately not reproduced in this note. Since the release is public (Q-7), they identify the owner's infrastructure. Keep them as defaults, or move them to first-run setup?

## 4. Architecture, UX and performance enhancements

- One **playable-songs filter** shared by CarPlay, intents and the player (fixes HDX-INT-02 and reduces duplication).
- One **credential store** with explicit `save`, `clear` and an access-scope decision. It must be cleared by the same teardown that clears the database (fixes HDX-EXT-02, HDX-EXT-01).
- A **single writer** for the shared container. The app writes; extensions append to a queue file (fixes HDX-EXT-08).
- Replace `ORDER BY RANDOM()` with a bounded sample everywhere (HDX-INT-05, HDX-CP-02).
- Give CarPlay tabs a single `tearDownTabs()` path (HDX-CP-01).
- Broadcast UX: state in the broadcast UI what a match does and how to stop (HDX-EXT-06).
- Diagnostics: show whether the shared container resolves and whether recognition credentials are present, so SideStore installs can be checked without a debugger (HDX-SIG-01).
- **Backup encryption** with a passphrase-derived key, or exclusion of the secrets (HDX-BKP-02, HDX-BKP-03).
- **Backup tombstones** instead of delete-all-absent restore (HDX-BKP-01, HDX-BKP-08), and a protocol seam around `SubsonicClient` so sync decisions can be tested (HDX-CI-06).
- **Diagnostics redaction**: one `Log.describe` helper for errors (HDX-OBS-01), and a file-backed ring with redaction (HDX-OBS-05).
- **Persistent logs versus privacy**: `.private` for dynamic values (HDX-OBS-03), with `.public` only for constant text.
- **Discord connection state**: a terminal state for fatal close codes (HDX-DSC-01), and one owner for the token that disconnects before a change (HDX-DSC-05, HDX-DSC-07).

## 5. Testing & validation plan

Runnable without Xcode on this machine: nothing. Everything below runs in GitHub Actions. Every XCTest item depends on HDX-CI-06 (the test target) being added first.

1. **XCTest target** on the macOS runner. Cover HDX-EXT-01 (snapshot after teardown), HDX-EXT-02 (credentials cleared on removal), HDX-EXT-03 (endpoint fallback with a stub `URLProtocol`), HDX-EXT-08 (two stores, one suite), HDX-EXT-09 (poster sweep), HDX-EXT-11 (LIKE escaping on an in-memory GRDB database), HDX-INT-06 (entity search past row 200), HDX-INT-05 (query timing on a synthetic library).
2. **Foundation-only `swift test` job** on an Ubuntu runner for any module that does not import Darwin frameworks.
3. **Static CI checks** (no runtime): `plutil` assertions on entitlements and ATS; `grep` for `contents: write` placement (HDX-CI-01); `grep` for unpinned `uses:` (HDX-CI-02); a presence check that the shipped binaries contain no Kick credential field, without printing values (HDX-SIG-03); a count of `\(error)` inside `Log` calls (HDX-OBS-01).
4. **Checksum tests** for `fetch-intro.sh` with a deliberately wrong checksum (HDX-CI-03), and a marker-file test for the VLCKit cache (HDX-CI-04).
5. **Release re-run test** on a throwaway tag (HDX-CI-05).
6. **Device procedures** (manual, owner): widget after logout (HDX-EXT-01); recognition after logout (HDX-EXT-02); Control Center and Action button with the app killed (HDX-EXT-05); broadcast start, match and stop (HDX-EXT-06, HDX-SIG-08); locked-device Siri (HDX-INT-01); offline intents (HDX-INT-02); CarPlay in simulator with an account switch (HDX-CP-01); the "Keychain unavailable" warning after a SideStore install (HDX-SEC-KEYCHAIN-FALLBACK).
7. **Backup sync decisions** (HDX-BKP-07): a fake playlist list whose newest comment is `format: 2`. Assert no `updatePlaylist` and no `deletePlaylist` call.
8. **Backup restore keys** (HDX-BKP-01, HDX-BKP-08): a fake defaults suite. An envelope that lacks key K keeps K under the fix; a secret absent from the envelope is kept.
9. **Backup encoding** (HDX-BKP-02): round-trip a fake secret value and assert the comment has no plaintext of it.
10. **Log redaction** (HDX-OBS-01): a `URLProtocol` stub that fails with a URL containing `t=` and `s=`. Assert `Log.recentLines` has none of `t=`, `s=`, `u=`.
11. **Discord close codes** (HDX-DSC-01): a fake WebSocket that delivers close code 4004. Assert no reconnect and no `connect` on the next `updatePresence`.
12. **Discord body** (HDX-DSC-04): a `URLProtocol` stub that captures the `registerWithDiscord` body. Assert no `t=`, `s=` or `u=`. Never print a token.
13. **Artwork reply** (HDX-ART-01): a `URLProtocol` stub returns an `http://` URL and an oversized body. Both must be rejected before anything is written.

## 6. Stale-claims register

| Claim | Where | Status |
|---|---|---|
| "no App Groups" | `CLAUDE.md` (project constraints) | **Contradicted** by four entitlements files. See HDX-SIG-01 and Q-1. |
| "no paid-account entitlements" | `CLAUDE.md` | **Consistent** with CarPlay being simulator-only (HDX-SIG-04). The App Group entitlement is the exception above. |
| "errors are never silently swallowed" | `CLAUDE.md` | **Contradicted** by `AccountBackupService.swift:299` (`try?` on delete, HDX-BKP-06). |
| `MARKETING_VERSION: "0.1.0"` | `project.yml:13` | **Stale placeholder.** Tag builds override it (`ios.yml:113`). See HDX-SIG-07 and UPD-02. The UI fallback at `DiagnosticsView.swift:11` has the same value. |
| "Duet 1.0.1" as current | git HEAD commit message | Consistent with tag builds. Not verified against the tag list. |
| `KnightDefaults.swift:8-12` built-in server defaults | repo | Present. Values deliberately not reproduced here. Policy Q-14. |
| "saved exclusively to your device's encrypted Keychain" | `DiscordSettingsView.swift:118` | **Contradicted** once backed up (HDX-BKP-02). The Keychain statement is true only on the device. |
| "saved privately to your Navidrome account" | `BackupSection.swift:45` | **Inaccurate.** The backup is unencrypted and readable by server operators and admins (HDX-BKP-02). |
| Microphone entitlement item unchecked | `docs/PLAN-SHAZAM-AND-PLAYLIST-FREEDOM.md:123` | **Stale.** The key is already present in `project.yml:108`. |
| App Groups install under SideStore | `notes/carplay/r2-entitlement.md:64-67` | **Unverified.** Neither the code nor a device test supports it. HDX-SIG-01 is P3 for that reason. |
| Desktop port status ("not pushed or merged to main") | `HANDOFF.md` (dated 2026-10-16) | **Stale and out of scope for iOS.** The local branch `desktop/foundation` exists (`git branch --list 'desktop/*'`), and `desktop/` is untracked in git status. |

## 7. Coverage limitations

**Read in full or in relevant part for this audit:**
- Signing and CI: `project.yml` (relevant lines), `.github/workflows/ios.yml`, `scripts/make-source.py` (full), `scripts/fetch-intro.sh` (as cited), `scripts/screens.sh` and `scripts/carplay-screens.sh` (flags and secret grep only).
- Broadcast: `KnightMusicBroadcast/SampleHandler.swift` (full).
- Backup: `AccountBackup.swift` (full, lines 46-61 cited), `AccountBackupService.swift` (full), `BackupSnapshot.swift` (full), `DefaultsValue.swift` (plist init and fallback case only), `KnightDefaults.swift` (full; values not reproduced), `BackupSection.swift` (full).
- Keychain: `KnightMusic/Core/API/Keychain.swift` (full). `APITypes.swift:1-26` (full). `SubsonicClient.swift` (URL builders and error mapping only).
- Discord: `DiscordPresenceService.swift` (full), `DiscordAssetResolver.swift` (full), `DiscordGatewayClient.swift` (the lines cited), `DiscordSettings.swift` (the lines cited), `DiscordSettingsView.swift` (the lines cited).
- Kick: `KickLiveWidget/KickAPI.swift`, `KickCache.swift`, `KickFormat.swift`, `KickLiveProvider.swift`, `KickLiveStore.swift`, `KickLiveWidget.swift`, `KickModels.swift`, `RefreshKickLiveIntent.swift`, `StreamerList.swift`. `KickLiveWidget/KickSecrets.swift` was never read, by design.
- Widgets: `WidgetSnapshot.swift` (full); `RecognitionClient.swift` and `RecognitionActivityManager.swift` (the lines cited); `PlaybackIntents.swift` (the lines cited).
- CarPlay: `CarPlayCoordinator.swift` (the lines cited), `CarPlayListenNowTab.swift` (the lines cited), `CarPlayDetailTemplates.swift` (the cancel lines).
- Artwork and lyrics: `HLSArtwork.swift` (lines 1-80), `AnimatedArtworkStore.swift` (lines 111-193 and the grep), `LyricsView.swift` (grep and the cited lines), `YouTubeConfigStore.swift` (lines 1-80 and the grep), `YouTubeLyrics.swift` (the grep only).
- Update checker: `UpdateChecker.swift` (full), `UpdatesSection.swift` (lines 8-50), `UpdateBanner` (grep only).
- Observability: `Log.swift` (full), `DiagnosticsView.swift` (full), `Log` call-site grep (output cut at 60 lines).

**Not read, so no findings are recorded for them:**
- Widgets: `NowPlayingWidget.swift`, `FavoritesWidget.swift`, `RecentlyPlayedWidget.swift`, `ControlCenterWidgets.swift`, `LockScreenWidgets.swift`, `WidgetViews.swift`, `KnightMusicWidgetsBundle.swift`, `MusicRecognitionLiveActivity.swift` (233 lines), `Shared/MusicRecognitionAttributes.swift`.
- CarPlay: `CarPlayLibraryTab.swift`, `CarPlayPlaylistsTab.swift`, `CarPlayDownloadsTab.swift`, `CarPlayNowPlaying.swift`, `CarPlayArtwork.swift`, `CarPlayItemFactory.swift` (grep only for lifecycle and offline calls).
- Artwork: `AnimatedArtworkService.swift` (full), `LockScreenClip.swift`, `NowPlayingAnimatedArtwork.swift`, `AnimatedImageConverter.swift`, `ArtworkPalette.swift`, and the rest of `AnimatedArtworkStore.swift` and `HLSArtwork.swift`.
- Lyrics: `LyricsTimeline.swift`, `LyricsOffsetStore.swift`, most of `LyricsView.swift`, and the `YouTubeConfigStore.swift` parser (line 80 onward).
- Discord: `DiscordModels.swift`, most of `DiscordSettingsView.swift`.
- Update checker: the rest of `UpdatesSection.swift`.
- Stale notes: `notes/carplay/r2-entitlement.md` (grep only), `docs/PLAN-SHAZAM-AND-PLAYLIST-FIX.md` (not read), `docs/PLAN-SHAZAM-AND-PLAYLIST-FREEDOM.md` (only the cited line, from an earlier read).
- Sibling briefs (`haiku-bridge`, `gemini-product`, `gemini-server`) were read as briefs only and are out of scope.
- **Runtime:** nothing run. Xcode and the simulator are unavailable on Linux.
- **Apple and vendor documentation:** mostly not readable (§8). Every iOS-behaviour claim is a hypothesis.

## 8. Online references

Access date for all entries: 2026-11-17.

| URL | Result | Used for |
|---|---|---|
| https://developer.apple.com/documentation/replaykit/rpbroadcastsamplehandler/finishbroadcastgracefully(_:) | HTTP 404 | Not usable. |
| https://developer.apple.com/documentation/bundleresources/information_property_list/nsextension/nsextensionattributes | Title only, no body | Not usable for HDX-SIG-08. |
| https://developer.apple.com/documentation/appintents/intentauthenticationpolicy | Title only, no body | Not usable for HDX-INT-01. Default not verified. |
| https://developer.apple.com/documentation/replaykit/rpbroadcastsamplehandler | Title only, no body | Not usable for HDX-EXT-06. |
| https://developer.apple.com/tutorials/data/documentation/replaykit/rpbroadcastsamplehandler.md | Listed by search, not fetched | Not used. |
| Web search, 2026-11-17: "RPBroadcastSampleHandler finishBroadcastGracefully finishBroadcastWithError" | The search summary says Apple's reference does not list `finishBroadcastGracefully`. The method name comes from third-party code. | HDX-EXT-06: do not rely on the undocumented method. |
| https://kaweah.freedombox.rocks/kiwix/stackoverflow.com_en_all_2023-11/questions/53669991/is-there-a-way-to-finish-broadcast-gracefully-from-within-rpbroadcastsamplehan | Third-party mirror of a Stack Overflow question. Not authoritative. | Background only. |
| https://mehmetbaykar.com/posts/how-to-gracefully-stop-a-broadcast-upload-extension/ | Third-party blog post. Not authoritative. | Background only. |
| https://discord.com/terms/guidelines-march-2022 | Fetched. | Prohibition of self-bot and user-bot automation (HDX-DSC-03, Q-8). |
| https://docs.discord.com/developers/topics/opcodes-and-status-codes | Fetched. | Close codes 4004 and 4010–4014 are non-reconnectable (HDX-DSC-01). |
| https://docs.discord.com/developers/reference | Fetched. | API versions v9 and v10 are available (gateway v9, external-assets v10). |

Notes:
- An earlier attempt on a Discord developer page returned HTTP 403. The successful fetches above supersede it.
- Only the search result text was used for the `finishBroadcastGracefully` point. The two community pages were not fetched in full.
- Not fetched, so the statements are from API knowledge and are labelled as such: the `UIPasteboard` options (HDX-OBS-02), `URLSession.download(for:)` and `bytes(for:)` (HDX-ART-01, HDX-ART-03), the SideStore/AltStore source digest key (HDX-CI-09), and GitHub's `/releases/latest` behaviour (§2.5).
