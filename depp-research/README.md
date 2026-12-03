# Knight Music / Duet engineering research

**Ready for your review.** Start with the [final implementation plan](implementation-plan.md). It incorporates one user-authorized [GPT-6 Astra high review](astra-review.md), replacing the unavailable Opus consultation. This delivery is research and planning; application fixes, builds and device validation have not been performed.

## Review navigation

| Artifact | What it provides |
|---|---|
| [Final plan](implementation-plan.md) | Proposed product defaults; end-to-end playback/background/import/Duet contracts; release cuts; 21 detailed work packages; dependencies, implementation slices, migration/rollback and acceptance gates. |
| [Senior review](astra-review.md) | One bounded independent challenge, actual reading scope, nine required plan changes and uncertainty. All nine changes have a lead resolution in the final plan. |
| [Finding ledger](traceability-ledger.md) / [JSON](traceability-ledger.json) | 245 namespaced review entries with dispositions, priorities, owners, evidence, work packages, targets and gates. Includes duplicates, enhancements, hypotheses and rejected/cleared claims, not 245 confirmed bugs. |
| [Structured work packages](execution-work-packages.json) | Implementation slices, priorities, dependencies and migration/fallback contracts for the 21 stable IDs. |
| [Completion audit](completion-audit.md) | Evidence against the research/planning objective, the authorized reviewer substitution and explicit implementation limits. |
| [Validation strategy](validation-strategy.md) | Correctness, device, performance and accessibility implementation gates; no fabricated measurements. |
| [Current checkpoint and history](STATUS.md) | Current handoff followed by dated progress, quota failures and completed work. |

## Original reviewer workstreams

| Reviewer | Report | Scope / terminal provenance |
|---|---|---|
| Luna | [Duet](luna-duet.md) | Native/web bridge, windows, focus and playback. |
| Luna | [Downloads/offline](luna-downloads-offline.md) | Transfers, cache, account isolation and storage. |
| Luna | [Playback/UX](luna-playback-ux.md) | Queue, AutoMix, remotes, audio and player. |
| Gemini | [Server/integrations](gemini-server-integrations.md) | Python service, imports, planner and operations; CLI SUCCESS. |
| Gemini | [Product/library](gemini-product-library.md) | Library/search/settings/accessibility/scale; CLI SUCCESS. |
| Claude Code Haiku | [Bridge contracts](haiku-duet-contracts.md) | Method/event boundaries; CLI success. |
| Claude Code Haiku | [Delivery/extensions](haiku-delivery-extensions.md) | CI, widgets, recognition, backup, artwork, Discord; report saved before terminal weekly-limit error. Useful research, not a terminal-success claim. |

Requested Gemini model was `gemini-3.8-flash-high`. Claude Code records identify `claude-haiku-5-5` and auxiliary `claude-fable-5-2`; raw run metadata records limitations/denials. The initial Opus identity probe succeeded, but later availability checks returned quota errors and no engineering consultation occurred. The user subsequently authorized one `gpt-6-astra` high review; [provenance](runs/astra-review-provenance.json) records its bounded scope. No additional Astra rounds or silent fallback were used. Billing/remaining Codex usage is not exposed by the collaboration tool.

## Deeper end-to-end investigations

- [YouTube streaming](luna-youtube-streaming-deep.md) and [background transfers](luna-background-transfers-deep.md).
- [Two-sided native/frontend Duet contract](luna-duet-web-contract-deep.md).
- [Artwork, lyrics and dynamic config](luna-artwork-lyrics-final-depth.md).
- [Widgets, recognition and CarPlay](luna-widgets-carplay-final-depth.md).
- [Executable scenario evidence](deep-scenario-review.md), [backup/Discord/updater recovery](lead-recovery-gap-audit.md), and [Hermes/import/recognition gaps](lead-integrations-gap-audit.md).

Five probe families under `experiments/` execute actual extracted production functions or the imported frontend module with declared service/framework seams: YouTube loader, latent downloader, recovery handoff, frontend disposal and lyrics parser. They establish algorithm behavior on Linux, not iPhone decoding/scheduling/energy or deployed provider behavior. [Hashes/environment](runs/evidence-manifest.json) identify the source tested. The separate [Foundation URL probe](runs/foundation-url-probe.md) rejects an earlier unconditional slash-encoding claim.

## Authoritative lead corrections

Raw agent severity/confidence and sample patches are research input. Read these corrections and the final plan before implementing:

- [Initial finding decisions](finding-disposition.md), [lead source traces](lead-review.md).
- [Gemini server corrections](gemini-server-review-corrections.md), [Gemini library/product corrections](gemini-product-review-corrections.md).
- [Bridge/deep scenario decisions](haiku-bridge-and-deep-review.md), [two-sided Duet decisions](duet-web-review-disposition.md).
- [Delivery/extensions corrections](haiku-delivery-review-corrections.md), [final-depth decisions](final-depth-lead-review.md).

The ledger and final plan are the current planning state. Earlier references to pending Opus review, unavailable frontend source or unfinished reports in historical drafts/checkpoints are superseded, not current blockers.

## Sources, coverage and limits

[Primary-source practices](resources-and-engineering-practices.md) link Apple, WebKit, OpenSubsonic and Python guidance; [music-app comparison](music-app-engineering-comparison.md) applies Finamp/Amperfy design and regression lessons with explicit inference limits. No copied architecture or measured performance advantage is claimed.

The [coverage inventory](coverage-inventory.md) assigns333 source/config files across 36 areas; it is not proof every line was read or all possible bugs found. Native baseline is `89f802b1e5ba1c20240043ebd8c090067ee6a629`. Associated Streamora source is available at `../streamora`, revision `b5e5b102614912b620b54d0d092d4121d1c2169c`; deployed bytes remain unverified. `desktop/` contains build artifacts/dependencies but lacks editable source/manifest in this checkout. Pre-existing untracked work is preserved.

No tracked app/frontend code changed, secrets were read, live services mutated, dependencies installed, commits pushed or releases deployed for this research. Signed-device tests, macOS CI, supported provider/auth contracts, server capacity and numerical performance budgets are implementation gates. [Structural validation](runs/consolidation-validation.json) checks the documents and references; it does not prove product correctness.
