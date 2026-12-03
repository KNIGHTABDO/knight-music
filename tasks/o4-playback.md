Playback: cheaper queue persistence + optional "save next songs ahead"

Read first: KnightMusic/Core/Playback/PlayerEngine.swift, PlayerEngine+Persistence.swift, PlayerEngine+Playback.swift
(`syncCache()` ≈line 293), PlaybackSupport.swift (PlaybackSettings struct), StreamCache.swift, the QueueStore type
(grep `QueueStore`), KnightMusic/Core/Support/AppSettings.swift, KnightMusic/App/ServiceWiring.swift (maps AppSettings →
PlaybackSettings ≈line 83), KnightMusic/UI/Player/PlaybackSettingsSheet.swift and UI/Settings/StorageView.swift.

## Files you own
- KnightMusic/Core/Playback/PlayerEngine+Persistence.swift
- KnightMusic/Core/Playback/PlayerEngine+Playback.swift — ONLY `syncCache()`
- KnightMusic/Core/Playback/PlayerEngine.swift — only to add stored properties you need
- KnightMusic/Core/Playback/PlaybackSupport.swift (PlaybackSettings + QueueStore if it lives there)
- The file containing QueueStore if different
- KnightMusic/Core/Support/AppSettings.swift, KnightMusic/App/ServiceWiring.swift (the settings mapping only)
- KnightMusic/UI/Settings/StorageView.swift or PlaybackSettingsSheet.swift — whichever already hosts the stream-cache
  setting (add the new picker next to it)

## 1. Queue persistence only when the queue changes
`saveQueueNow()` JSON-encodes every Song of the queue on every song change (activate/promoteNext → saveQueueSoon), on
the main actor. After "shuffle all" on a large library that is thousands of songs each track.
- Keep a cheap signature of what was last saved (e.g. count + hash of entry ids + originalOrder ids + repeat + shuffle).
  `saveQueueNow()` writes the queue file only when the signature changed; position is still saved every time (it is a
  separate small record — keep that).
- Do the JSON encoding + file write off the main actor (capture plain Sendable values first, then a detached/utility
  task; serialize writes so an older write can't land after a newer one). Make sure `clearPlayback()`'s save and the
  app-background save path still complete reliably (check where saveQueueNow is called on background/terminate and keep
  those synchronous if needed).
- Restore format and `restoreSavedQueue()` must stay compatible with files saved by the current version.

## 2. Optional "Save next songs ahead" when AutoMix is off
Commit 5e526c7 deliberately stopped pre-saving queue songs when AutoMix is off; keep that as the DEFAULT. Add a user
setting so streaming users on weak connections can opt in:
- `AppSettings.saveAheadMode`: enum `off` (default), `wifiOnly`, `always`, persisted like the other settings; mapped into
  PlaybackSettings in ServiceWiring.
- In `syncCache()`: when AutoMix is OFF, if saveAheadMode allows it for the current network (`services.network`) and the
  stream cache is enabled and not offline and not radio, pre-save the next 2 songs after the current one (not the
  current one if it is already streaming) using the same `streamCache.cache(...)` call and `retainOnly` bookkeeping as
  the AutoMix path. When it does not allow it, keep today's behavior exactly (retainOnly(keep)).
  The AutoMix-on path must not change.
- UI: a Picker "Save Next Songs Ahead" (Off / On Wi-Fi / Always) in the same section as the stream cache setting, with a
  one-line footer: "Downloads the next songs in the background so playback doesn't stall on a weak connection."
  Use the existing row/section styles of that screen.

## Acceptance checklist
- [ ] Skipping tracks in a large queue does not re-encode the queue; reordering/adding/removing/shuffle/repeat does.
- [ ] Queue files from the old version restore fine.
- [ ] Writes are ordered; the last state always wins.
- [ ] Default behavior with AutoMix off is unchanged (nothing saved ahead).
- [ ] AutoMix-on behavior unchanged.
