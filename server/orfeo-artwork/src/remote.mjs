// Remote rendering: a Google Colab runtime (colab/worker.py) pulls render tasks from this factory over the
// Tailscale Funnel, renders render/scene.html there and uploads square.mp4, tall.mp4 and poster.jpg back.
// Pull (not push) because Colab can reach the Funnel but nothing can reach Colab; a pull worker also survives
// a Colab disconnect for free: its claim lapses and the task goes back to the queue.
//
// Endpoints under /artwork/v1/render/ (render token, the local token, or a local caller):
//   GET  worker.py | scene.html              the current worker and scene page
//   GET  next?worker=<name>                  claim one task -> {task|null, pending}
//   GET  tasks/<id>/files/<name>             the task's cover and layer files
//   POST tasks/<id>/heartbeat?worker=        keep the claim (else it lapses after remoteLeaseSeconds)
//   PUT  tasks/<id>/out/<file>?worker=       raw upload of square.mp4 | tall.mp4 | poster.jpg
//   POST tasks/<id>/done?worker=             {ok, error}: ok moves the files in and the job on to review
// Pairing, so the render token is never typed or pasted anywhere (open, no token):
//   POST pair?worker=      -> {code, id}: the worker prints the code
//   GET  pair/<id>         -> {state: pending} | {state: approved, token} (once)
// Owner only (local or the local token): GET pair (pending codes), POST pair/approve?code=
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, renderToken } from './config.mjs';
import { logger } from './log.mjs';
import { variantDir } from './pipeline.mjs';
import { SIZES } from './render/render.mjs';

const log = logger('remote');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATIC = { 'worker.py': path.join(ROOT, 'colab/worker.py'), 'scene.html': path.join(ROOT, 'render/scene.html') };
const OUTS = { 'square.mp4': 200 << 20, 'tall.mp4': 200 << 20, 'poster.jpg': 10 << 20 };
const PENDING = ['new', 'concept', 'layers', 'compositing', 'rendering_remote', 'review', 'retry_later'];

const OPEN = [/^GET \/render\/(worker\.py|scene\.html)$/, /^POST \/render\/pair$/, /^GET \/render\/pair\/[0-9a-f]{32}$/];
const PAIR_MS = 15 * 60_000, PAIR_MAX = 5;

class RemoteError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

/** Files of a task by the plain names the worker sees (cover.jpg, layer-<id>.<ext>). */
export function taskFiles(scene) {
  const files = { 'cover.jpg': scene.cover };
  for (const l of scene.layers) if (l.file) files[`layer-${l.id.replace(/[^\w-]/g, '_')}${path.extname(l.file)}`] = l.file;
  return files;
}

/** What the worker needs: the scene with file names instead of paths, frame rate and sizes. */
export function taskJson(task, job) {
  const scene = JSON.parse(task.scene);
  const byPath = Object.fromEntries(Object.entries(taskFiles(scene)).map(([n, f]) => [f, n]));
  return {
    id: task.id, jobId: task.job_id, albumId: job?.album_id, album: job?.album, artist: job?.artist,
    fps: config.renderFps, sizes: SIZES, files: Object.values(byPath),
    scene: { loop: scene.loop, fade: scene.fade, keep: scene.keep || [], cover: 'cover.jpg',
      layers: scene.layers.map(({ file, ...l }) => ({ ...l, ...(file ? { src: byPath[file] } : {}) })) },
  };
}

export function createRemote({ queue }) {
  const pairs = new Map();   // id -> {code, worker, approved, until}; in memory: a restart just asks for a new code
  const prune = () => { for (const [id, p] of pairs) if (p.until < Date.now()) pairs.delete(id); };
  const isOpen = (method, sub) => OPEN.some((re) => re.test(`${method} ${sub}`));

  const leaseMs = () => config.remoteLeaseSeconds * 1000;

  /** Lapsed claims go back to the queue; a task out of attempts fails its job. Runs on every poll and every 30 s. */
  function sweep() {
    for (const t of queue.expireRenderTasks(config.remoteRenderMinutes * 60_000, config.remoteMaxAttempts)) {
      const job = queue.jobById(t.job_id);
      queue.event(t.job_id, 'error', `Colab render failed ${t.attempts} times (${t.error})`);
      if (job?.state === 'rendering_remote') queue.setState(t.job_id, 'failed', { error: `Colab render: ${t.error}`, error_class: 'render' });
    }
  }
  const timer = setInterval(() => { try { sweep(); } catch (e) { log.error('sweep', e.message); } }, 30_000);
  timer.unref();

  function pending() {
    const c = queue.counts();
    return PENDING.reduce((n, s) => n + (c[s] || 0), 0);
  }

  function held(id, worker) {
    const task = queue.renderTask(id);
    if (!task) throw new RemoteError(404, 'no such task');
    if (!worker || !queue.renderTaskHeld(id, worker, leaseMs())) throw new RemoteError(409, 'this worker no longer holds the task');
    return task;
  }

  const tmp = (job, name) => path.join(variantDir(job), `.remote-${name}`);

  async function upload(req, task, name) {
    const max = OUTS[name];
    if (!max) throw new RemoteError(400, 'unknown output file');
    const job = queue.jobById(task.job_id);
    fs.mkdirSync(variantDir(job), { recursive: true });
    const file = tmp(job, name), out = fs.createWriteStream(file);
    let size = 0;
    try {
      for await (const c of req) {
        size += c.length;
        if (size > max) throw new RemoteError(413, 'file too large');
        if (!out.write(c)) await new Promise((r) => out.once('drain', r));
      }
    } finally { await new Promise((r) => out.end(r)); }
    if (size < 1000) throw new RemoteError(400, 'file too small');
    return { ok: true, bytes: size };
  }

  function done(task, body) {
    const job = queue.jobById(task.job_id);
    if (!body.ok) {
      const attempts = task.attempts + 1, err = String(body.error || 'unknown error').slice(0, 300);
      queue.event(task.job_id, 'warn', `Colab render try ${attempts} failed: ${err}`);
      if (attempts >= config.remoteMaxAttempts) {
        queue.finishRenderTask(task.id, 'failed', err);
        if (job?.state === 'rendering_remote') queue.setState(job.id, 'failed', { error: `Colab render: ${err}`, error_class: 'render' });
      } else {
        queue.q(`UPDATE render_tasks SET state='queued', attempts=?, error=?, worker=NULL, claimed_at=NULL, lease_until=NULL,
                 updated_at=? WHERE id=?`).run(attempts, err, Date.now(), task.id);
      }
      return { ok: true, requeued: attempts < config.remoteMaxAttempts };
    }
    for (const n of Object.keys(OUTS)) if (!fs.existsSync(tmp(job, n))) throw new RemoteError(400, `${n} was not uploaded`);
    for (const n of Object.keys(OUTS)) fs.renameSync(tmp(job, n), path.join(variantDir(job), n));
    queue.finishRenderTask(task.id, 'done');
    if (job.state === 'rendering_remote') {
      // The local worker picks it up at review (light checks + Knight's critic; no rendering).
      queue.setState(job.id, 'review', { step: 'rendered on Colab', progress: 0.92, retry_at: null, lease_until: null });
      queue.event(job.id, 'info', `render task ${task.id} done on ${task.worker}`);
    } else {
      queue.event(job.id, 'warn', `render task ${task.id} finished but the job is ${job.state}; result kept, job untouched`);
    }
    return { ok: true };
  }

  /** Handles /render/* (sub = path after /artwork/v1). Returns true when it answered. */
  async function handle(req, res, sub, url, send, sendFile, admin = false) {
    const worker = (url.searchParams.get('worker') || '').slice(0, 80);
    let m;
    if (req.method === 'POST' && sub === '/render/pair') {
      prune();
      if (pairs.size >= PAIR_MAX) throw new RemoteError(429, 'too many pairing codes waiting');
      const id = crypto.randomBytes(16).toString('hex');
      const code = crypto.randomInt(0, 36 ** 6).toString(36).toUpperCase().padStart(6, '0');
      pairs.set(id, { code, worker: worker || 'unnamed', approved: false, until: Date.now() + PAIR_MS });
      log.info(`pairing code ${code} for ${worker}: approve with artworkctl pair ${code}`);
      return send(res, 200, { id, code, expiresIn: PAIR_MS / 1000 });
    }
    if (req.method === 'GET' && (m = /^\/render\/pair\/([0-9a-f]{32})$/.exec(sub))) {
      prune();
      const p = pairs.get(m[1]);
      if (!p) throw new RemoteError(404, 'no such pairing (expired?)');
      if (!p.approved) return send(res, 200, { state: 'pending' });
      pairs.delete(m[1]);
      return send(res, 200, { state: 'approved', token: renderToken() });
    }
    if (sub === '/render/pair' || sub === '/render/pair/approve') {
      if (!admin) throw new RemoteError(403, 'owner only');
      prune();
      if (req.method === 'GET') return send(res, 200, { pending: [...pairs.values()].filter((p) => !p.approved).map(({ code, worker }) => ({ code, worker })) });
      const code = String(url.searchParams.get('code') || '').toUpperCase();
      const p = [...pairs.values()].find((x) => x.code === code && !x.approved);
      if (!p) throw new RemoteError(404, 'no such code');
      p.approved = true;
      log.info(`pairing ${code} (${p.worker}) approved`);
      return send(res, 200, { ok: true, worker: p.worker });
    }
    if (req.method === 'GET' && (m = /^\/render\/(worker\.py|scene\.html)$/.exec(sub))) {
      sendFile(STATIC[m[1]], m[1].endsWith('.py') ? 'text/x-python' : 'text/html; charset=utf-8'); return;
    }
    if (req.method === 'GET' && sub === '/render/next') {
      if (!worker) throw new RemoteError(400, 'worker is required');
      sweep();
      // Stale tasks of jobs that moved on (cancelled, redone) are closed instead of rendered.
      let task;
      while ((task = queue.claimRenderTask(worker, leaseMs()))) {
        const job = queue.jobById(task.job_id);
        if (job?.state === 'rendering_remote') break;
        queue.finishRenderTask(task.id, 'failed', `job is ${job?.state || 'gone'}`);
      }
      if (task) log.info(`task ${task.id} (job ${task.job_id}) claimed by ${worker}`);
      return send(res, 200, { task: task ? taskJson(task, queue.jobById(task.job_id)) : null, pending: pending(),
        queued: queue.renderTasks(['queued']).length });
    }
    if (req.method === 'GET' && (m = /^\/render\/tasks\/(\d+)\/files\/([^/]+)$/.exec(sub))) {
      const task = queue.renderTask(Number(m[1]));
      const file = task && taskFiles(JSON.parse(task.scene))[decodeURIComponent(m[2])];
      if (!file || !fs.existsSync(file)) throw new RemoteError(404, 'no such file');
      return sendFile(file, 'application/octet-stream');
    }
    if (req.method === 'POST' && (m = /^\/render\/tasks\/(\d+)\/heartbeat$/.exec(sub))) {
      const task = held(Number(m[1]), worker);
      const p = Number(url.searchParams.get('progress'));
      if (p >= 0 && p <= 1) queue.progress(task.job_id, 'rendering on Colab', 0.72 + 0.2 * p);
      return send(res, 200, { ok: true });
    }
    if (req.method === 'PUT' && (m = /^\/render\/tasks\/(\d+)\/out\/([^/]+)$/.exec(sub))) {
      const task = held(Number(m[1]), worker);
      return send(res, 200, await upload(req, task, decodeURIComponent(m[2])));
    }
    if (req.method === 'POST' && (m = /^\/render\/tasks\/(\d+)\/done$/.exec(sub))) {
      const task = held(Number(m[1]), worker);
      let body = {};
      const chunks = [];
      for await (const c of req) { chunks.push(c); if (chunks.length > 64) throw new RemoteError(413, 'body too large'); }
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw new RemoteError(400, 'body is not JSON'); }
      return send(res, 200, done(task, body));
    }
    if (req.method === 'GET' && sub === '/render/tasks') {
      return send(res, 200, { tasks: queue.renderTasks(['queued', 'claimed', 'done', 'failed']).slice(-50)
        .map(({ scene, ...t }) => t) });
    }
    throw new RemoteError(404, `no such endpoint: ${req.method} ${sub}`);
  }

  return { handle, isOpen, sweep, pending, stop: () => clearInterval(timer) };
}
