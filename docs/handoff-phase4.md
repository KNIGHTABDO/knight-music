# Phase 4 handoff: Knight director + Colab renderer + showcase (DONE)

Branch `phase4/director` (worktree `~/Desktop/projects/orfeo-phase4`). Not merged, not tagged.
Tests: `cd server/orfeo-artwork && node --test test/*.test.mjs` (17 pass). Note: `node --test test/` fails on Node 22.

## What was built
- **4a director**: `src/director.mjs` `planFor`. agy (free Gemini) looks at cover.jpg + `director/STYLE.md` +
  `director/LAYERS.md` and writes a JSON plan (one retry if it refuses).
- **4b layers**: shader effects, `code` layers Knight writes (checked by `checkCode`, must loop in whole cycles),
  masks, `keep` masks (soft edges), video layers aligned with `alignVideo`. Catalog: `director/LAYERS.md`.
- **4c renderer**: `render/scene.html` (virtual time, 30 fps, square 1080x1080 + tall 1080x1440, end crossfade).
  Runs on Colab (`colab/worker.py`, Chrome + h264_nvenc). Local render (`src/render/render.mjs`) is opt-in only.
- **4d critic**: `src/critic.mjs`. Numbers (motion, seam, maxStep, drift) + agy watches a small copy, score 0-10,
  pass 7. Up to 3 tries, the best try is published. Tries kept in `v<n>/tries/<k>/`.
- **4e batch**: `POST /artwork/v1/director/batch {albumIds, note}`, `artworkctl batch`, brain tool `artwork.batch`.

## Colab renderer (colab CLI only, never the website/browser)
- `src/colab.mjs` ColabDriver runs inside the service, every 60 s:
  - render tasks waiting and no session: `colab new -s orfeo-render --gpu T4 --high-mem`
    (fallbacks: T4 only, then CPU High-RAM). High-RAM T4 worked this time.
  - uploads `colab/worker.py` and the render token **as a file** (`/content/.orfeo-render-token`, never on a
    command line), starts the worker detached (`/content/orfeo-worker.log`).
  - restarts a dead worker (max 3). It only checks when no claimed task has a live lease, and only a clear
    `DEAD` counts (a dropped `colab exec` once caused a false restart attempt; fixed).
  - stops the session after 10 min with no task (`colab stop`), hard cap 3 h.
- Worker pulls tasks over the Funnel (`src/remote.mjs`: `/render/next`, files, heartbeat, upload, done).
  Without a token it can pair (`artworkctl pair <code>`).
- Config keys (`~/.config/orfeo-artwork/config.json`): `renderer` (`colab` default, `local` opt-in), `colabAuto`,
  `colabCli`, `colabSession`, `colabParallel` (3), `colabIdleMinutes` (10), `colabMaxHours` (3), `publicUrl`
  (empty = Tailscale Funnel name), `remoteRenderMinutes`, `remoteLeaseSeconds`, `remoteMaxAttempts`.
- `artworkctl colab [lines]` shows driver state + the worker log. `GET /artwork/v1/render/colab`.
- Speed: about 150-200 s per album on a T4 with nvenc, 3 albums at once.
- Docs: `docs/phase4-colab-render.md`, notebook `colab/orfeo-render.ipynb` (manual fallback).

## Showcase (rendered on Colab, one session, one batch)
| Album | Score | Files |
|---|---|---|
| Thriller / Billie Jean | 8 (v2) | `art/showcase/billie-jean-{square,tall}.mp4`, `billie-jean-poster.jpg` |
| Brad Sucks | 8 (try 2; try 1 = 6 "almost nothing moves") | `art/showcase/brad-sucks-{square,tall}.mp4`, `brad-sucks-poster.jpg` |
| netBloc | 7 (try 3) | `art/showcase/netbloc-{square,tall}.mp4`, `netbloc-poster.jpg` |

All files are under 10 MB (largest 7.1 MB). Full outputs: `~/Music/.orfeo-artwork/<albumId>/v<n>/`.

## Findings
- **netBloc seam false alarm**: tries 1-2 scored 2 for "the loop jumps (seam 16x)". The code layers are periodic.
  The cover is almost still, so a normal frame step is tiny (median 0.09 of 255) and nvenc quality wobble makes
  single steps ~5x larger. The seam (0.9-1.6) was about the size of the biggest normal step. Fix: the seam is now
  measured against the 90th-percentile step, not the median (`src/critic.mjs`). Try 3 then passed with 7.
  Only one keyframe per file, so it is not a GOP issue.
- **CPU guard**: the factory pauses at 85% average CPU (`gentle.mjs`). Busy-wait shell loops stall it. Wait with
  `read -t N <> <(:)`, never `until ...; do :; done`.
- kapi text/video understanding is broken (AI Studio upgrade dialog / empty output); agy is used instead.
- Gemini app video outpaints and redraws flat covers (netBloc), so code layers on the exact cover are preferred.

## State left behind
- Factory installed with `deploy/install.sh --funnel` **from this worktree**. After merge, the master should re-run
  `server/orfeo-artwork/deploy/install.sh --funnel` from the main checkout (the unit points at the install folder).
- `autoscan` is OFF in `~/.config/orfeo-artwork/config.json`.
- Colab session stopped by the driver itself at 23:22, 10 min after the queue emptied (`colab sessions`: none).
- An empty `Untitled1.ipynb` was made in Google Drive by an early browser attempt (before the CLI-only rule).
  It can be deleted.
- Extra albums (not in Navidrome yet): `~/.config/orfeo-artwork/albums/<id>/{album.json,cover.jpg}`.
- The orfeo-brain service showed inactive earlier (port 8650 held by a manual python3).
- The render token is in `~/.config/orfeo-artwork/render-token` and is not committed.
