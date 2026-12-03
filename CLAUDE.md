# Knight Music (app name "Duet"): native iOS/iPadOS Navidrome client

SwiftUI player for a personal Navidrome server (OpenSubsonic), styled like Arpeggi / Apple Music on iOS 26:
real Liquid Glass, dark, red accent `#FA2D48`. Visual reference = the latest CI `screens` artifact (real app). **Everything works end to end
against the real server: no mockups, fake data, placeholders or "coming soon".**

Read `docs/CLAUDE-full-reference.md` when you need: the full module map, cross-module API contracts,
Duet/Streamora bridge details, AutoMix, the visual spec, or the animated artwork pipeline.

## Hard constraints
- **No Mac.** Linux only; GitHub Actions (`.github/workflows/ios.yml`, macos-26) is the compiler. iOS 26.0+, iPhone + iPad, Swift 5 mode.
- XcodeGen (`project.yml`); never commit `*.xcodeproj`. SPM deps: GRDB 7, Nuke 12 / NukeUI only.
- Unsigned IPA via SideStore: no iCloud, App Groups, push or other paid entitlements.
- MobileVLCKit is fetched in CI (`scripts/fetch-vlckit.sh`); never download it on the laptop.

## Verify every change through CI
1. Commit, `git push -u origin HEAD`.
2. `gh run watch $(gh run list --branch "$(git branch --show-current)" --limit 1 --json databaseId -q '.[0].databaseId') --exit-status`; on failure `gh run view <id> --log-failed | grep -E "error:" | head -60`.
3. Never hand back code that hasn't compiled (BUILD OK).
4. UI work: `[shots:screen1,screen2]` in the commit message (iPhone only, fast), then `gh run download <id> -n screens -D /tmp/<branch>-screens` and check them against the visual spec. Never tag a `[shots]` commit.

## Architecture essentials
- Offline-first: every screen reads the local GRDB mirror; the network only feeds it (SyncEngine) or performs actions (write to server, then DB optimistically).
- `@Observable` + `@MainActor` for UI-facing types. `AppModel` is injected via `.environment`, as are its children (`player`, `library`, `downloads`, `artwork`, `settings`).
- Keep cross-module contract names stable (`SubsonicClient` URL builders, `PlayerEngine.play/next/seek…`, `DownloadManager.localFileURL`, etc.; list in the reference doc).

## Liquid Glass: Apple's real iOS 26 APIs only
- Never fake glass (`.ultraThinMaterial` + borders/blur). Glass goes on navigation/controls only, never on content (rows, cards, artwork).
- `TabView` + `.tabViewStyle(.sidebarAdaptable)`, `Tab(role: .search)`, `.tabViewBottomAccessory` mini player, zoom transition to the full player.
- `.glassEffect(.regular.interactive(), in:)`, `GlassEffectContainer`, `.buttonStyle(.glass / .glassProminent)`. Toolbars, sheets and menus are already glass; don't restyle them.
- Semantic colors only (a light appearance exists).

## Code style
- Small focused files, one primary type each; comment only the non-obvious why.
- async/await; no force unwraps on network data; errors reach the user (banner) and `Log`, never swallowed.
