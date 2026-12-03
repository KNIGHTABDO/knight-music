# Phase 4 change from the user (2026-12-03): render on Colab, not on the laptop

The user said: rendering on the laptop is bad. Use Google Colab instead, with high RAM and a T4 GPU (or CPU).
Knight must also be able to render many albums at a time on the same Colab instance, so no time is wasted.

## What to build
1. **Stop rendering locally.** Let the Billie Jean try that's running now finish, or kill it. Then make local
   rendering off by default (a setting such as `renderer: "colab"`). Local is used only if the user turns it on.
2. **Colab renderer** under `server/orfeo-artwork/colab/`:
   - A notebook, or one Python cell script, that installs ffmpeg plus headless Chromium (or Playwright) and runs the same
     `render/scene.html` frame-by-frame virtual-time renderer, with ffmpeg encoding (h264_nvenc on T4 if it works,
     else libx264).
   - It runs a small worker that pulls jobs from the factory. Pulling is simplest: the factory is reachable through the
     Tailscale Funnel / a cloudflared tunnel. Or the factory pushes a batch zip and the worker returns the MP4s.
     Pick the most robust option and write down why.
   - **Batching:** one Colab session renders a whole queue of albums (several in parallel if RAM/GPU allow, e.g. 2–4
     at once), then stays alive while jobs remain. Upload each album's inputs (cover, layers, plan) once; download
     square.mp4, tall.mp4 and poster.
3. **Starting Colab: use the `colab` CLI ONLY** (`~/.local/bin/colab`). NEVER open the Colab website, Brave,
   claude-in-chrome or colab-mcp for Colab. The user stopped the session once for doing that.
   - Read `colab skill` / `colab readme` first.
   - `colab new -s orfeo-render --gpu T4 --high-mem` (if T4 is not offered: `--gpu T4` alone, else a CPU session with `--high-mem`).
   - `colab upload`, `colab install`, `colab exec`, `colab download`, `colab status`, `colab sessions`, `colab usage`.
   - `colab stop -s orfeo-render` when the queue is empty. The factory's Colab driver should call these CLI commands.
4. **Hard to break:** the factory keeps jobs in `rendering_remote` with a deadline (say 20 min per album). If Colab
   disconnects, the jobs go back to the queue, and Colab starts again later. Never fall back to rendering on the
   laptop by itself.
5. **Track the GPU session yourself:** every stage gets a deadline, so check it if it's late. Shut the runtime down when
   the queue is empty, so no Colab time is wasted.
6. Then run the 3-album SHOWCASE (Billie Jean, netBloc, Brad Sucks) as **one batch on one Colab session**.
7. Write all of this in docs/handoff-phase4.md. The other rules (branch, no iOS changes, done marker) stay the same.
