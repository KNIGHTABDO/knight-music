# Primary-source comparison: mature music app engineering

Fetched2026-11-17. This is engineering context and our project-specific inference, not a claim those apps share Knight Music's exact implementation. No code copied, dependencies changed or benchmark comparisons performed.

## Finamp download rewrite: durable relationships and migration cost

[Finamp's own DOWNLOADS_PLAN.md](https://raw.githubusercontent.com/finamp-app/finamp/main/DOWNLOADS_PLAN.md) is a design/history document, not proof every item is implemented in the current release. It describes failures caused by manually synchronizing duplicated song/parent/task/image records, absolute paths changing across iOS updates, unreliable progress/completion reporting, and destructive upgrade implications. It motivates relational modeling and relative paths rather than a collection of mirrored key-value records.

**Application to Knight Music (our inference):** Model account-owned transfer attempts separately from user download intentions (song, album, playlist, favorites). Link multiple intentions to one validated local media object, so removing a playlist's download intent does not delete a song still explicitly saved elsewhere. Track OS task ID and immutable quality/format under that identity. Aggregate collection status from children, not another unsynchronized Boolean. Keep relative paths and migration mapping; do not wipe downloads to simplify a schema change. The Flutter package/database choices are not recommendations for this Swift/GRDB app.

## Amperfy: relevant native client regression surfaces

[Amperfy's project README](https://raw.githubusercontent.com/BLeeEZ/amperfy/master/README.md) identifies a Swift Ampache/Subsonic client supporting multiple accounts, offline playback, CarPlay, gapless playback and intents; it calls for running AmperfyKitTests and notes real-device entitlement constraints. [Its maintained release history](https://github.com/BLeeEZ/amperfy/releases) records fixes involving artwork-download loops, CarPlay play-vs-browse behavior, paused Now Playing metadata, queue/shuffle and memory while handling downloads.

**Application (our inference):** These are realistic long-lived regression classes for this project. Cover queue, audio state and account scope in tests and device flows before large UI refactors. A player button that appears functional in the foreground does not prove CarPlay/intents/headphones/cold launch behavior. Bounded file-backed transfer and image work should remain explicit. Verify source-level invariants and real-device behavior instead of claiming an app looks comparable because the feature list matches.

## Concrete product enhancements derived for this app

1. A downloads center with collection/item state: requested, resolving source, waiting for network/power/OS, transferring bytes, verifying, complete, partial failure. Device availability is distinct from server import completion.
2. Persistent user intent and cancel/pause/delete semantics. Cancel a transfer attempt, pause an intention, and delete local media are different operations. Offer useful batch retry without redoing completed items.
3. Store metadata, selected static artwork and required lyrics for explicitly offline content with a clear storage policy; streaming cache remains disposable. Avoid a downloaded song whose essential library identity vanished after sync or a server outage.
4. A reproducible regression fixture corpus: same song IDs on different accounts, duplicate queue entries, background transfer callbacks before restoration, missing/changed content length, poor network, old pending operation after settings/owner change, and one track referenced by several collections.
5. Preserve full-library Play/Shuffle and complete search result semantics while optimizing memory and queries. Improvements must not silently drop tracks, trim queues or change duplicate-detection normalization.
6. Provide per-account custom endpoint/routing/header configuration where deployment needs it; do not infer every auxiliary service's port/path from one Navidrome URL. Test exactly configured LAN and remote routes.

## Limits

No claim of current best-in-class ranking or objective speed advantage. Finamp's plan is historical design evidence; Amperfy's release notes are maintainers' reported changes. Implementation decisions for Knight Music still require its own measured baseline and the tested invariants in validation-strategy.md. These comparisons are additional inputs to Opus, not a substitute for reviewing this source.
