The user explicitly requests a Claude Opus 5.5 consultation at MEDIUM effort after multi-model engineering research of Knight Music / Duet. You are the independent senior reviewer. Read CLAUDE.md; work ONLY on research notes. Do not edit app/server/config, run commands, commit, push, deploy, read credentials or claim tests/benchmarks ran. Do not spawn extra agents.

Read ALL of the following in full (not just summaries):
- depp-research/deep-scenario-review.md
- depp-research/luna-youtube-streaming-deep.md
- depp-research/luna-background-transfers-deep.md
- depp-research/experiments/youtube-downloader-results.json
- depp-research/experiments/youtube-loader-results.json
- depp-research/experiments/handoff-race-results.json
- depp-research/luna-duet-web-contract-deep.md
- depp-research/experiments/duet-web-disposal-results.json
- depp-research/luna-duet.md
- depp-research/luna-downloads-offline.md
- depp-research/luna-playback-ux.md
- depp-research/gemini-server-integrations.md
- depp-research/gemini-product-library.md
- depp-research/haiku-duet-contracts.md
- depp-research/haiku-delivery-extensions.md
- depp-research/duet-web-review-disposition.md
- depp-research/haiku-delivery-review-corrections.md
- depp-research/haiku-bridge-and-deep-review.md
- depp-research/lead-review.md
- depp-research/lead-integrations-gap-audit.md
- depp-research/lead-recovery-gap-audit.md
- depp-research/finding-disposition.md
- depp-research/resources-and-engineering-practices.md
- depp-research/music-app-engineering-comparison.md
- depp-research/validation-strategy.md
- depp-research/coverage-inventory.md
- depp-research/implementation-plan.draft.md (unfinished lead sequence; challenge ordering and scope, do not merely endorse; lead final plan will be rewritten using your response)
- depp-research/gemini-server-review-corrections.md if present
- depp-research/gemini-product-review-corrections.md if present
- depp-research/runs/foundation-url-probe.md
- depp-research/luna-artwork-lyrics-final-depth.md
- depp-research/luna-widgets-carplay-final-depth.md
- depp-research/final-depth-lead-review.md
- depp-research/traceability-ledger.md (and JSON for mechanical cross-check)
- depp-research/experiments/lyrics-parser-results.json
- Any additional completed reviewer notes referenced in README or STATUS; ignore run logs/briefs as findings.

Raw agent confidence/severity is NOT authoritative. Validate against actual current source especially P1 risks, caller/callee guards, ownership and intended contracts. Some raw reports overclaim measured speedups and deterministic runtime behavior; reject unsupported claims. Source at baseline 89f802b is authoritative. Linux has no iOS compiler/device/simulator. Desktop editable source is absent, but associated Streamora frontend source IS available at /home/knight/Desktop/projects/streamora revision b5e5b102614912b620b54d0d092d4121d1c2169c; exact deployed revision is unverified. Distinguish source gaps from bugs. User asks for research and best detailed fix/improvement plan, not implementation in this run.

Write ONLY depp-research/opus-review.md. Include:
1. Files actually read, sources spot-checked, coverage gaps and confidence limits.
2. An explicit per-finding disposition for EVERY report finding (including additions/enhancement sections), preserving IDs or unambiguous original heading/row references; accept, narrow, duplicate, hypothesis, reject with reason. Link duplicates to canonical risk. No orphan recommendations.
3. Highest-priority architectural invariants and product decisions; dependency ordering, especially account-scoped durable transfer generations/migration before retry/concurrency, and unified music/movie/recognition audio intent/leases before lifecycle changes.
4. Detailed implementation work packages covering ALL accepted findings and improvements: priority, exact file/function scope, behavior, dependencies, meaningful regression tests, device/CI validation, migration and rollback. Include Duet discoverability, accessibility, slow/error/offline UX, downloads speed/recovery and app/server resource use. Do not delete features to simplify.
5. Challenge conflicting/false claims: serial NavidromeImportCenter drain is not 50 parallel imports from one Add All; server itself still needs concurrency bounds for multiple clients. Standard Subsonic query auth isn't automatically observed leaked logs. Relative AutoMix sibling path may be intentional; explicit service routing config is safer than blindly appending Navidrome path. Keep LUFS EBU R128 semantics, no RMS replacement. Framework rewrite, 15-minute duration limit and UUID undo behavior are design choices not proven mandatory fixes.
6. Baseline measurement plan without fabricated numbers. Separate must-pass correctness invariants from proposed numeric performance budgets that need hardware baseline.
7. Risks, open questions, practical staged rollout and completion criteria.

Be rigorous and detailed. Where evidence conflicts, explain why and inspect current code; don't merely average reviewer opinions. Final response <=15 lines naming output and top decisions. This is a consultation used by the lead to create the final plan; do not mark the overall goal complete yourself.

LATEST USER STEERING: The initial audit was too surface-level. They explicitly demand deeper end-to-end bug/fix/enhancement analysis, using YouTube streaming and downloads while outside app as examples, and going beyond those. Deep reports/actual extracted-code probes above are now required inputs. The final plan must provide scenario-level failure and fix contracts, async ownership, durable background pipeline, source-specific retry semantics and user-facing acceptance. Do not answer with only generic refactors/security hardening.

Associated Streamora source is now readable at /home/knight/Desktop/projects/streamora revision b5e5b10. Read depp-research/luna-duet-web-contract-deep.md if present and depp-research/experiments/duet-web-disposal-results.json. Root actual JS module test proves VlcVideo.close during first listener registration can be followed by engineOpen after disposal (calls engineClose then engineOpen; closed=true/opened=true). This is local source evidence, not proof that exact source is deployed. Native BR-17 claimed engine closed-event mismatch is narrowed: web VlcVideo subscribes engine/remote/tracks, while classic NativePlayer subscribes closed/progress/metadata/next. Empty native capabilities.version intentionally suppresses duplicate Streamora updater. Preserve external CDN media links; do not restrict movie bytes to frontend hostname.

Read-only GitHub metadata now verifies KNIGHTABDO/knight-music is PRIVATE; runs/github-visibility.json is evidence. Reject Haiku draft inference that a public-looking install URL proves public IPA distribution. Embedded Kick secret remains an architectural issue for distributed binary holders; no public breach established. Lead normalized completed Gemini file links only; no findings or source code changed.


## Final gap closure and additional executable evidence

Read both complete final-depth reports, final-depth-lead-review.md, traceability-ledger.md/JSON when available, and experiments/lyrics-parser-results.json. The actual extracted production LRC parser traps on huge finite/infinite minute values; ordinary timestamps pass. Root narrowed ActivityKit dismissal claim because startListening already cancels the current task, corrected source path to KnightMusic/Intents/AppPlaybackHandler.swift, and preserved final CarPlay offline guard. WP-17/18 now include the concrete fourteen ART/LYR/CFG and eleven WCP findings. Challenge them individually. All model quota probes are availability tests, not consultation results.

Reading strategy: this is a large packet. Use the ledger to maintain a durable checked/unchecked checklist, read raw reports and authoritative corrections by workstream, and write checkpoint sections into opus-review.md while preserving uncertainty. Do not silently skip files because of context limits. Final synthesis must cover all workstreams and every finding ID, including rejected claims and named enhancements. State actual gaps if access/context prevents completion.
