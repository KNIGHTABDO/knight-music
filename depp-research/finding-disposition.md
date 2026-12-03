# Finding disposition — working review

Lead adjudication as of 2026-11-17. IDs here refer to ordered findings in original reports, whose raw text is preserved. This table supersedes overstated severities/confidence in those raw notes. P0 is reserved for immediate catastrophic impact with sufficient evidence; account isolation fixes are release-blocking P1 without claiming a demonstrated credential/audio leak. Entries marked hypothesis or product decision are not confirmed defects. All saved reports now have lead dispositions; final phase approval still awaits the actual requested Opus consultation.

| ID | Original location | Lead decision | Constraint / correction |
|---|---|---|---|
| LD-01 | Downloads row 1 | Accept static ownership defect; P1 critical path | Device reproduction pending; consolidate LEAD-01 |
| LD-02 | Downloads row 2 | Accept static account/cache ownership defect; P1 | Reconfigure may also delete other-account files as orphans; test migration |
| LD-03 | Downloads row 3 | Accept stale-generation race risk; P1 | Deterministic interleaving test required |
| LD-04 | Downloads row 4 | Accept reconciliation gap; write-order claim hypothesis; P1 | Prove ordering before redesigning GRDB scheduling |
| LD-05 | Downloads row 5 | Accept reliability enhancement; P2 | Bound retries by error class after ownership fix |
| LD-06 | Downloads row 6 | Narrow scope; P2 enhancement | Background URLSession resumes automatically; terminal error/recreated-task recovery only |
| LD-07 | Downloads row 7 | Accept UX/network-policy enhancement; P2 | Offline/cellular blocking already exists |
| LD-08 | Downloads row 8 | Accept unknown-length UX enhancement; P2 | Never fabricate ETA or percentage |
| LD-09 | Downloads row 9 | Narrow to live storage refresh enhancement; P2 | StorageView already initializes and refreshes on entry; improve live totals/external change reconciliation, not missing opening refresh |
| DU-01 | Duet finding 1 | Accept missing origin/scheme enforcement; P1 | Consolidate LEAD-02; LAN/provider compatibility matters |
| DU-02 | Duet finding 2 | Accept coordination risk; P1 runtime hypothesis | VLC may handle some OS interruptions internally |
| DU-03 | Duet finding 3 | Rewrite misleading heading; P2 hypothesis | Set guard prevents release while tracked sources remain; multiple HTML element accounting is separate risk |
| DU-04 | Duet finding 4 | Accept explicit navigation-policy enhancement; P2 | Expected external schemes need product-defined policy |
| DU-05 | Duet finding 5 | Accept release diagnostics hardening; P3 | Trusted inspector access is not remote exploit proof |
| DU-06 | Duet finding 6 | Accept shared idle/audio ownership risk; P1 | Need overlap trace and lease-based state tests |
| DU-07 | Duet finding 7 | Downgrade to lifecycle test gap; P2 hypothesis | Both fallback paths invoke done; UIKit interrupted completion may still execute |
| DU-08 | Duet finding 8 | Accept scene ownership risk; P1 | project.yml enables multiple scenes; test role filtering incl. CarPlay |
| DU-09 | Duet finding 9 | Accept durable final progress enhancement; P2 | Local frontend periodic persistence exists; add final native snapshot/local fallback, without claiming all progress is currently lost |
| DU-10 | Duet finding 10 | Accept finite numeric validation defect; P1 | Swift checked conversions can trap; test large/NaN values at bridge boundary |
| DU-11 | Duet finding 11 | Product/contract decision; P2 | Close/pause no-op may intentionally be idempotent |
| DU-12 | Duet finding 12 | Accept bounded poster fetch/downsample enhancement; P2 | Combine cancellation and stale metadata identity checks |
| LP-01 | Playback finding 1 | Product decision; P2 | Restoring original order on shuffle-off can be intentional |
| LP-02 | Playback finding 2 | Enhancement unless dependent break proven; P2 | Fresh undo UUID alone is not user-facing correctness evidence |
| LP-03 | Playback finding 3 | Accept readiness/prefetch improvement; P2 | Preserve local-only incoming deck timing guarantee |
| LP-04 | Playback finding 4 | Accept stale/error UI hypothesis; P2 | Reproduce queue/plan changes while sheet visible |
| LP-05 | Playback finding 5 | Accept source cost hotspot; P2 unmeasured | Precompute waveform/gain data; measure allocations/hitches |
| LP-06 | Playback finding 6 | Accept adaptive contrast improvement; P2 | Player backdrop may intentionally be dark; verify actual light screenshot |
| LP-07 | Playback finding 7 | Accept swallowed activation failure; P1 | Unify with audio ownership and actionable recovery |
| LP-08 | Playback finding 8 | Accept accessibility enhancement; P2 | Existing adjustable action already exists; test real assistive tooling |
| LEAD-01 | lead-review | Accept static ownership defect; P1 | Duplicate LD-01 |
| LEAD-02 | lead-review | Accept origin/media policy defect; P1 | Duplicate DU-01 |
| LEAD-03 | lead-review | Accept negative-length bounded-read defect; P1 | Exposure constrained by actual network/proxy; isolated test required |
| INT-01 | lead-integrations-gap-audit | Accept failed/EOF terminal-state defect; P1 | Separate transport EOF and durable terminal status |
| INT-02 | lead-integrations-gap-audit | Accept work-amplification risk; P2 | Verify force semantics and measure before tuning |
| INT-03 | lead-integrations-gap-audit | Accept cross-owner recognition hypothesis; P1 | Device reachability and VLC session behavior unverified |
| INT-04 | lead-integrations-gap-audit | Accept operation-history UX enhancement; P2 | Bounded account-owned durable history |

## Cross-cutting recommendations retained

- Account/generation identity, migrations, stale callback rejection, task/file/DB reconciliation.
- Retry classification, optional explicit pause/resume, bounded shared transfer scheduling, free-space reserve, progress/queued reason, storage accounting.
- Shared audio/idle owner policy including recognition; explicit desired versus actual playback; route/interruption/reset handling.
- Duet loading/error recovery, visible accessible switch, current-world/focus status, reduced motion, scene lifecycle and memory pressure.
- Bridge contract fixtures/pinned upstream version, argument validation, navigation/origin policy, safe external links and diagnostic controls.
- AutoMix readiness and fallback reason, stale-preview state, prepared timeline data, cancellation and urgent prefetch priority.
- Server body/time/concurrency/subprocess/disk bounds while preserving existing owner/admin/path checks.
- Measurement, accessibility, recovery tests and CI/device acceptance from validation-strategy.md.

Additional reports and architectural sections are dispositioned in the linked reviews below. The traceability ledger maps them to the draft work packages; neither ledger nor draft is evidence of implementation.


## Gemini server findings

All sixteen IDs and architecture/enhancement sections are dispositioned with rationale in [Gemini server corrections](gemini-server-review-corrections.md). These corrections override raw confidence, example patches and unmeasured performance numbers.


## Gemini product/library findings

All eighteen IDs and architecture/state/benchmark sections are dispositioned in [product corrections](gemini-product-review-corrections.md). Raw P0-LIB-02 is rejected by an isolated Foundation probe; existing global error reporting and current HIG sizes also narrow claims.


## Haiku bridge and deep scenario review

All22 BR findings, AE/UX/PF recommendations, fourteenYT scenarios, sixBG hazards and expandedDEEP evidence are dispositioned in [bridge/deep review](haiku-bridge-and-deep-review.md).


## Associated frontend/native Duet contract

All12 final web-contract headings and cross-module recommendations are dispositioned in [two-sided contract decisions](duet-web-review-disposition.md). WEB-04 has actual JS module probe evidence; pause ownership remains an explicit product contract rather than automatic music resume.


## Delivery, extensions and recovery

Saved complete HDX report reviewed, including all remaining backup, Keychain, updater, Discord, artwork/config and observability findings. Decisions are in [delivery corrections](haiku-delivery-review-corrections.md); actual final CLI run failed on weekly quota after report write, so no terminal success is claimed. Both final full-source artwork/lyrics and widget/CarPlay reports are saved and dispositioned in final-depth-lead-review.md.


## Final artwork, lyrics, widgets and CarPlay depth pass

Fourteen ART/LYR/CFG findings and eleven WCP findings are dispositioned in [final depth lead review](final-depth-lead-review.md). LYR-04 now has actual extracted-parser crash evidence. Device-dependent scenarios remain explicit gates.
