# Research: How the best open-source / third-party music apps implement CarPlay (copy the good patterns)
Write to notes/carplay/r3-opensource.md. Study real source code on GitHub (read the actual files, quote small snippets with links):
- Amperfy (github.com/BLeeEZ/amperfy) — Subsonic/Ampache client with CarPlay; find its CarPlay scene delegate and templates.
- Any other open-source Swift Subsonic/Navidrome/Jellyfin clients with CarPlay (e.g. Jellyfin "Finamp"? (Flutter), "Manet", "Narjo",
  "SwiftFin" no; search GitHub for "CPTemplateApplicationSceneDelegate" + music/subsonic/jellyfin/plex).
- Note how commercial apps structure CarPlay (Apple Music, Spotify, play:Sub, Substreamer, Plexamp, Arpeggi if known): tab layout,
  what's on each tab, Now Playing buttons, "Up Next", offline handling.
For each: tab structure, list contents, how they load images async, paging/limits handling, how they react to playback state changes
(updating isPlaying indicators), offline / downloaded-only mode, error handling when server unreachable, Siri/INPlayMediaIntent,
threading model, and bugs/issues reported in their issue trackers about CarPlay (search issues for "CarPlay") — list concrete pitfalls.
End with "Recommended design for Knight Music CarPlay" (tabs, list contents, Now Playing buttons) synthesized from the best of them,
respecting Apple's tab/item limits.
