# Phase 4 handoff (PARTIAL: stopped at the usage limit)

## Done (code in server/, tests pass: `cd server/orfeo-artwork && node --test test/*.test.mjs`, 16 pass)
- 4a director: `src/director.mjs` `planFor` (agy looks at cover.jpg + `director/STYLE.md` + `director/LAYERS.md`, writes a JSON plan, one retry if refused). Live test on netBloc OK (37 s, one code layer "ocean currents and bubbles", text and dolphin in `keep`).
- 4b layers: shader effects, `code` layers Knight writes (checked by `checkCode`), masks, `keep` masks, video layers aligned with `alignVideo` (rejected if err >= 60). Catalog: `director/LAYERS.md`.
- 4c renderer: `render/scene.html` + `src/render/render.mjs` (virtual time, 30 fps, square + tall, loop rounded to whole beats).
- 4d critic: `src/critic.mjs` (numbers: motion/seam/maxStep/drift + agy watches a 540 px copy, score 0-10, pass 7). Pipeline tries up to 3 times, publishes the best try. Tries kept in `v<n>/tries/<k>/`.
- 4e batch: `POST /artwork/v1/director/batch {albumIds, note}`, `artworkctl batch`, brain tool `artwork.batch`.
- Extra albums (not in Navidrome yet): `~/.config/orfeo-artwork/albums/<id>/{album.json,cover.jpg}` (netBloc, Brad Sucks).

## Findings
- kapi text/video understanding is broken (AI Studio upgrade dialog / empty output); agy is used instead (free).
- Gemini app video outpaints 16:9 and redraws flat covers (netBloc): so code layers on the exact cover are preferred.

## NOT done
- Factory NOT installed (service inactive, no config.json yet). Install from the MAIN checkout after merge
  (the unit points at the folder it was installed from): `server/orfeo-artwork/deploy/install.sh --funnel`.
  Then set `"autoscan": false` in `~/.config/orfeo-artwork/config.json` and restart.
- Showcase NOT run. No videos in art/showcase/ yet. To run, one album at a time:
  `node bin/artworkctl.mjs queue <albumId>` for 55GGa9mwMB6pXPPx0HLC6S (Thriller/Billie Jean),
  6dGMsiesuYw9lti9yGIGWY (netBloc), 0JnRLI5lo4eNU1pOePqfcG (Brad Sucks). About 5 min per render, up to 3 tries.
  Copy the published square.mp4/tall.mp4 to art/showcase/<album>-{square,tall}.mp4 (gitignore files > 10 MB).
- Note: the orfeo-brain service also showed inactive at the end (port 8650 held by a manual python3).
