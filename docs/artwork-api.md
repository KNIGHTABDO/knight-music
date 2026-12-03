# Orfeo artwork factory API (contract between Knight's brain and `orfeo-artwork`)

Written by the Phase 2 worker (branch `phase2/brain`) on 2026-12-03. Phase 3 (`server/orfeo-artwork`) implements it.
Phase 2 ships a **stub** of this API (`server/orfeo-brain/artwork_stub.py`) so Knight's tools work before the factory
exists. When the real factory runs on the same port, the stub is simply not started.

Keep it simple: plain JSON over HTTP, no auth on localhost. If Phase 3 needs a change, change this file and keep
old fields working (add, don't rename).

## Where
- Base: `http://127.0.0.1:4535/artwork/v1` (env `ORFEO_ARTWORK_URL` overrides it in the brain).
- Files: `http://127.0.0.1:4535/artwork/<albumId>/square.mp4`, `/tall.mp4`, `/poster.jpg`.
- Public (for the app): the same paths behind Tailscale Funnel `/artwork`, with Subsonic auth params (`u`,`t`,`s`)
  like AutoMix. Localhost calls need no auth.
- Ids are Navidrome album ids (strings).
- Times are ISO-8601 UTC strings. Errors: HTTP 4xx/5xx with `{"error": "<plain words>"}`.

## Objects

**Job**
```json
{
  "id": "job_8f3a…",
  "albumId": "3fa2…",
  "album": "Thriller",
  "artist": "Michael Jackson",
  "variant": 1,
  "state": "new | concept | layers | compositing | review | published | retry_later | blocked | failed",
  "step": "making layers (2/4)",
  "progress": 0.45,
  "note": "make it rainy",
  "idea": "the city in the cover wakes up, windows light up on the beat",
  "error": null,
  "source": "knight | scan | watcher | app",
  "createdAt": "2026-12-03T18:00:00Z",
  "updatedAt": "2026-12-03T18:04:10Z",
  "files": {"square": "/artwork/3fa2…/square.mp4", "tall": "/artwork/3fa2…/tall.mp4", "poster": "/artwork/3fa2…/poster.jpg"}
}
```
`files` is `null` until the job is `published` (or has a `review` render). `progress` is 0…1.

**AlbumArtwork**
```json
{"albumId": "3fa2…", "state": "none | queued | working | published | failed | apple",
 "job": {Job} , "files": {"square": "…", "tall": "…", "poster": "…"}, "variants": [{Job}, …]}
```
`apple` = the album already has real Apple motion art (m8tec) or an animated `cover.webp`; the factory skips it.

**ScenePlan** (Phase 4 fills it in; only `idea` and `layers` are required)
```json
{"albumId": "3fa2…", "idea": "one sentence", "layers": [{"kind": "plate | cutout | video | still | shader",
 "provider": "gemini-app | flow | chatgpt | aistudio | code", "prompt": "…", "blend": "normal", "timing": "loop"}],
 "motion": {"camera": "slow push", "beat": "windows flash on downbeats"}, "loop": "crossfade 1s", "keepExact": ["text", "face"]}
```

## Endpoints

| Method + path | Body | Answer |
|---|---|---|
| `GET /health` | | `{"ok": true, "version": "…", "stub": false}` |
| `GET /status` | | `{"paused": false, "pauseReason": null, "counts": {"new":0,"working":1,"review":0,"published":12,"failed":0,"blocked":0,"retry_later":0}, "current": [Job], "providers": [{"name":"gemini-app","state":"up | down | cooldown","until":null}]}` |
| `GET /albums/<albumId>` | | AlbumArtwork |
| `POST /plan` | `{"albumId": "…", "note": "optional"}` | `{"albumId": "…", "plan": ScenePlan}` (plans only, renders nothing) |
| `POST /jobs` | `{"albumIds": ["…"], "note": "optional", "priority": "high | normal", "source": "knight"}` | `{"jobs": [Job]}` (albums already done or queued return their existing job) |
| `GET /jobs?state=<state>&limit=50` | | `{"jobs": [Job]}` newest first |
| `GET /jobs/<jobId>` | | Job |
| `POST /albums/<albumId>/redo` | `{"note": "make it rainy"}` | `{"job": Job}` (a new variant, high priority) |
| `POST /albums/<albumId>/use` | `{"jobId": "…"}` | AlbumArtwork (that variant becomes the published one) |

## Who calls what
- Knight's brain tools (`server/orfeo-brain/tools/orfeo_tool.py`):
  - `artwork.plan <albumId>` → `POST /plan`
  - `artwork.queue <albumId>…` → `POST /jobs` (source `knight`, priority `high`)
  - `artwork.status [albumId]` → `GET /status` or `GET /albums/<id>`
  - `artwork.redo <albumId> "<note>"` → `POST /albums/<id>/redo`
- The app's chat job cards: read `GET /albums/<id>` (through Funnel) to show generating → done, the looping
  `square.mp4` preview, and the Use / Redo buttons (`POST …/use`, `POST …/redo`).
- Knight tells the app about a job with a fenced block at the end of its reply (same idea as `knight-added`):
  ````
  ```knight-artwork
  [{"albumId": "3fa2…", "jobId": "job_8f3a…", "album": "Thriller", "artist": "Michael Jackson", "state": "new"}]
  ```
  ````

## Additions by Phase 3 (the real factory, `server/orfeo-artwork`)
Nothing above was renamed. These are extras:

| Method + path | Body | Answer |
|---|---|---|
| `PUT /jobs/<jobId>/plan` | `{"plan": ScenePlan}` | Job. The brain can hand in its own plan while the job is `new`, `concept` or waiting to resume one of them (else 409). Only jobs with `source: "knight"` wait for it: up to `planWaitMinutes` (30) in `concept`, then they use the built-in plan. Other jobs use the built-in plan at once. |
| `POST /jobs/<jobId>/review` | `{"ok": true, "reason": "…"}` | Job. A hook for the Phase 4 critic: `ok:false` sends the job back to `layers` with the reason as its note, or to `failed` after 3 tries. |
| `GET /settings` | | `{"autoscan": false, "maxTabs": 3, …}` |
| `PUT /settings` | any subset of the fields | the new settings (saved to `~/.config/orfeo-artwork/config.json`) |
| `GET /events?jobId=&limit=` | | `{"events": [{"ts","jobId","level","message"}]}` (a short audit trail) |

- Job ids look like `job_<n>`. Every `/jobs/<jobId>` path also takes the bare number.
- A Job also carries `plan` (ScenePlan or null), `attempts`, `publishedAt` and `retryAt` (both ISO or null).
  `retryAt` is when a `retry_later` job runs again (backoff 5, 30, 120 min; `failed` after 3 tries).
- `files` uses the plain `/artwork/<albumId>/…` paths for the variant the app gets, and `/artwork/<albumId>/v<n>/…`
  for any other variant (so the Use/Redo cards can preview them).
- With `autoPublish: false` in settings, a finished job stops in `review` until `POST /jobs/<id>/review` or `/use`.
- `priority` takes `"high"`/`"normal"` or a number (high = 10, normal = 0). `source` is free text.
- `POST /plan` answers from the factory's built-in planner: one `gemini-app` video layer (animate the cover itself)
  plus `code` shader layers (light sweep, dust, a beat pulse for fast albums), coloured from the cover's palette.
  Phase 4 makes it smarter without changing the shape.
- Layer providers fall down a ladder when one fails: video `gemini-app → aistudio → flow → code`,
  stills `aistudio → (chatgpt, if on) → code`. `code` never fails, so a job always ends with something.
- The app (through Funnel, with Subsonic auth `u`+`t`+`s` or `u`+`p`) may call `GET /health`, `GET /status`,
  `GET /albums/<id>`, `POST /albums/<id>/redo`, `POST /albums/<id>/use` and the files. Every other endpoint needs
  localhost, or `Authorization: Bearer <token>` from `~/.config/orfeo-artwork/token` (made on first start).
  Wrong or missing auth answers 401.
- Funnel (run once, `deploy/install.sh --funnel` does it):
  `tailscale funnel --bg --https=443 --set-path /artwork http://127.0.0.1:4535/artwork`.
  On the LAN the app may use port 4535 directly.
- `/artwork/<albumId>/square.mp4` returns 404 until a variant is published. It supports HTTP Range requests (AVPlayer needs them), `ETag`/`If-None-Match` and `HEAD`.
