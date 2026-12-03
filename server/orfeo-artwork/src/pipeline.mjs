// The worker: takes one job at a time and walks it through new -> concept -> layers -> compositing -> review.
// Each step writes its result to disk (outputDir/<albumId>/v<variant>/) and to the queue, so a crash or a
// reboot restarts the job at its last unfinished step. A lease + heartbeat marks the job as ours while we run.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.mjs';
import { logger } from './log.mjs';
import { pauseReason } from './gentle.mjs';
import { albumFacts } from './navidrome.mjs';
import { referenceCover, palette, probe, meanLuma } from './media.mjs';
import { fallbackPlan, normalizePlan } from './planner.mjs';
import { makeLayer } from './providers/index.mjs';
import { render } from './render/render.mjs';
import { classify } from './classify.mjs';

const log = logger('pipeline');
const MAX_ATTEMPTS = 3;
const BACKOFF_MIN = [5, 30, 120];

export const albumDir = (albumId) => path.join(config.outputDir, albumId.replace(/[^\w-]/g, '_'));
export const variantDir = (job) => path.join(albumDir(job.album_id), `v${job.variant}`);

/** Thrown when a step must wait (no plan yet, paused) rather than fail. */
class Later extends Error {
  constructor(message, minutes, resume) { super(message); this.minutes = minutes; this.resume = resume; }
}

export class Worker {
  constructor(queue, health) {
    this.q = queue; this.health = health;
    this.current = null;          // { job, abort }
    this.stopping = false;
  }

  get busy() { return !!this.current; }

  /** Main loop: claim, run, sleep a little when idle. */
  async run() {
    while (!this.stopping) {
      let job = null;
      try {
        if (!pauseReason()) job = this.q.claim(config.leaseSeconds * 1000);
      } catch (e) { log.error('claim failed', e.message); }
      if (!job) { await sleep(5000); continue; }
      await this.runJob(job);
    }
  }

  async stop() {
    this.stopping = true;
    this.current?.abort.abort(new Error('shutting down'));
  }

  /** Cancels the job's current step (used by redo/use when the album changes under us). */
  cancel(jobId) {
    if (this.current?.job.id === jobId) this.current.abort.abort(new Error('cancelled'));
  }

  async runJob(job) {
    const abort = new AbortController();
    this.current = { job, abort };
    const beat = setInterval(() => this.q.heartbeat(job.id, config.leaseSeconds * 1000),
      Math.max(5000, config.leaseSeconds * 1000 / 3));
    log.info(`job ${job.id} (${job.album_id} v${job.variant}) at ${job.state}`);
    try {
      let state = job.state;
      while (!TERMINAL.includes(state)) {
        if (abort.signal.aborted) throw abort.signal.reason;
        job = this.q.jobById(job.id);
        state = await this.step(job, state, abort.signal);
        if (['concept', 'layers', 'compositing', 'review'].includes(state)) this.q.setState(job.id, state);
        // A step boundary is a good place to stop for battery/CPU; the job resumes here later.
        const why = pauseReason();
        if (why && !TERMINAL.includes(state)) {
          throw new Later(why, 5, state);
        }
      }
    } catch (e) {
      this.fail(job, e, abort.signal);
    } finally {
      clearInterval(beat);
      this.q.release(job.id);
      this.current = null;
    }
  }

  fail(job, e, signal) {
    const cur = this.q.jobById(job.id);
    if (e instanceof Later) {
      this.q.setState(job.id, 'retry_later', { detail: `resume:${e.resume}`, retry_at: Date.now() + e.minutes * 60_000 });
      this.q.progress(job.id, e.message, cur.progress);
      return;
    }
    if (this.stopping) { log.info(`job ${job.id} paused for shutdown at ${cur.state}`); return; }  // lease release = resume later
    if (signal.aborted && String(signal.reason?.message) === 'cancelled') {
      this.q.event(job.id, 'info', 'cancelled'); return;
    }
    const cls = classify(e), attempts = cur.attempts + 1;
    const msg = String(e?.message || e).slice(0, 300);
    log.warn(`job ${job.id} ${cur.state} failed (${cls}, try ${attempts})`, msg);
    this.q.event(job.id, 'error', `${cur.state}: ${cls}: ${msg}`);
    if (attempts >= MAX_ATTEMPTS) {
      this.q.setState(job.id, 'failed', { attempts, error: msg, error_class: cls, detail: null, retry_at: null });
    } else {
      this.q.setState(job.id, 'retry_later', { attempts, error: msg, error_class: cls,
        detail: `resume:${ACTIVE_STEP(cur.state)}`, retry_at: Date.now() + BACKOFF_MIN[attempts - 1] * 60_000 });
    }
  }

  /** Runs one state and returns the next. */
  async step(job, state, signal) {
    switch (state) {
      case 'new': return this.prepare(job, signal);
      case 'concept': return this.concept(job, signal);
      case 'layers': return this.layers(job, signal);
      case 'compositing': return this.composite(job, signal);
      case 'review': return this.review(job, signal);
      default: throw new Error(`unknown state ${state}`);
    }
  }

  // ---- steps

  async prepare(job, signal) {
    this.q.progress(job.id, 'reading the cover', 0.02);
    const facts = albumFacts(job.album_id);
    if (!facts) throw Object.assign(new Error('album not found in Navidrome'), { cls: 'invalid_params' });
    if (!facts.cover) throw Object.assign(new Error('the album has no cover image'), { cls: 'invalid_params' });
    if (!job.album) this.q.setState(job.id, 'new', { album: facts.name, artist: facts.artist });
    const ref = path.join(albumDir(job.album_id), 'refs', 'cover.jpg');
    if (!exists(ref, 10_000)) await referenceCover(facts.cover.path, ref, signal);
    return 'concept';
  }

  async concept(job, signal) {
    if (job.plan) return 'layers';
    const waited = Date.now() - job.created_at;
    if (job.source === 'knight' && waited < config.planWaitMinutes * 60_000) {
      this.q.progress(job.id, 'waiting for Knight\'s plan', 0.05);
      throw new Later('waiting for Knight\'s plan', 2, 'concept');
    }
    const facts = albumFacts(job.album_id);
    const ref = path.join(albumDir(job.album_id), 'refs', 'cover.jpg');
    const colors = await palette(ref).catch(() => []);
    const plan = normalizePlan(fallbackPlan(facts, colors, job.note), job.album_id);
    this.q.setPlan(job.id, plan);
    this.q.event(job.id, 'info', `built-in plan: ${plan.idea}`);
    return 'layers';
  }

  async layers(job, signal) {
    const plan = JSON.parse(job.plan);
    const ref = path.join(albumDir(job.album_id), 'refs', 'cover.jpg');
    const dir = path.join(variantDir(job), 'layers');
    const n = plan.layers.length;
    for (const [i, layer] of plan.layers.entries()) {
      const row = this.q.layer(job.id, layer.id);
      if (row?.state === 'done' && row.file && fs.existsSync(row.file)) continue;   // finished before a restart
      this.q.progress(job.id, `making layers (${i + 1}/${n})`, 0.1 + 0.6 * i / n);
      const ext = layer.kind === 'video' ? 'mp4' : layer.kind === 'shader' ? 'json' : 'png';
      const outFile = path.join(dir, `${layer.id}.${ext}`);
      this.q.setLayer(job.id, layer.id, { kind: layer.kind, state: 'working', tries: (row?.tries || 0) + 1 });
      const r = await makeLayer({ queue: this.q, health: this.health, jobId: job.id, layer, reference: ref,
        outFile, tall: false, signal, deadline: config.layerDeadlineMinutes * 60_000 });
      this.q.setLayer(job.id, layer.id, { state: 'done', provider: r.provider, account: r.account, file: r.file, error: null });
    }
    return 'compositing';
  }

  async composite(job, signal) {
    const plan = JSON.parse(job.plan);
    const ref = path.join(albumDir(job.album_id), 'refs', 'cover.jpg');
    const rows = Object.fromEntries(this.q.layers(job.id).map((r) => [r.layer_id, r]));
    const layers = [];
    let videoLen = 0;
    for (const l of plan.layers) {
      const file = rows[l.id]?.file;
      if (!file || !fs.existsSync(file)) throw new Error(`layer ${l.id} is missing its file`);
      const common = { id: l.id, blend: l.blend || 'normal', opacity: l.opacity ?? 1, kind: l.kind };
      if (file.endsWith('.code.json')) {
        const c = JSON.parse(fs.readFileSync(file, 'utf8'));
        layers.push({ ...common, type: 'code', effect: c.effect, params: { ...(c.params || {}), ...(l.params || {}) } });
      } else if (/\.(mp4|webm|mov)$/i.test(file)) {
        const p = await probe(file);
        videoLen = Math.max(videoLen, p.duration || 0);
        layers.push({ ...common, type: 'video', file });
      } else {
        layers.push({ ...common, type: 'image', file });
      }
    }
    // A generated video sets the loop length (minus the crossfade); code-only scenes use renderSeconds.
    const fade = Number(String(plan.loop || '').match(/([\d.]+)\s*s/)?.[1]) || 1;
    const loop = videoLen > 2 ? Math.min(12, Math.max(3, videoLen - fade)) : config.renderSeconds;
    this.q.progress(job.id, 'rendering', 0.72);
    const dir = variantDir(job);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(config.renderDeadlineMinutes * 60_000)]);
    await render({ cover: ref, loop, fade: Math.min(fade, loop / 3), layers }, dir, {
      signal: deadline,
      onProgress: (f) => this.q.progress(job.id, 'rendering', 0.72 + 0.2 * f),
    });
    return 'review';
  }

  async review(job, signal) {
    const dir = variantDir(job);
    this.q.progress(job.id, 'checking the result', 0.94);
    for (const [f, min] of [['square.mp4', 50_000], ['tall.mp4', 50_000], ['poster.jpg', 10_000]]) {
      if (!exists(path.join(dir, f), min)) throw new Error(`${f} is missing or too small`);
    }
    for (const f of ['square.mp4', 'tall.mp4']) {
      const p = await probe(path.join(dir, f));
      if (!(p.duration >= 2)) throw new Error(`${f} is too short (${p.duration}s)`);
    }
    const l = await meanLuma(path.join(dir, 'poster.jpg'));
    if (l.mean < 0.02 || l.range < 0.02) throw new Error('the poster is blank (all black or one flat colour)');
    if (!config.autoPublish) {
      this.q.progress(job.id, 'waiting for review', 0.97);
      this.q.setState(job.id, 'review', { retry_at: Date.now() + 365 * 86_400_000 });   // parked until POST /review
      return 'parked';
    }
    return this.publish(job);
  }

  /** POST /jobs/<id>/review: the critic's answer. ok publishes; not ok remakes the layers with the reason. */
  reviewed(jobId, ok, reason) {
    const job = this.q.jobById(jobId);
    if (!job) return null;
    if (ok) {
      if (job.state !== 'review') throw Object.assign(new Error(`job is ${job.state}, not in review`), { status: 409 });
      this.publish(job);
    } else {
      this.cancel(jobId);
      const attempts = job.attempts + 1;
      this.q.event(jobId, 'warn', `review said no: ${reason || 'no reason'}`);
      if (attempts >= MAX_ATTEMPTS) this.q.setState(jobId, 'failed', { attempts, error: `rejected: ${reason || ''}`.trim() });
      else {
        this.q.q('DELETE FROM layers WHERE job_id=?').run(jobId);
        const note = [job.note, reason].filter(Boolean).join('; ');
        // The plan stays, the layer prompts get the reviewer's words through the note.
        const plan = job.plan ? JSON.parse(job.plan) : null;
        if (plan && reason) plan.layers = plan.layers.map((l) => (l.prompt ? { ...l, prompt: `${l.prompt} Fix: ${reason}.` } : l));
        if (plan) this.q.setPlan(jobId, plan);
        this.q.setState(jobId, 'layers', { attempts, note, retry_at: null, error: null, progress: 0.1 });
      }
    }
    return this.q.jobById(jobId);
  }

  publish(job) {
    this.q.setState(job.id, 'published', { published_at: Date.now(), progress: 1, step: 'done', error: null,
      error_class: null, detail: null, retry_at: null });
    this.q.usePublished(job.album_id, job.id);
    this.q.event(job.id, 'info', `published v${job.variant}`);
    log.info(`job ${job.id} published`);
    return 'published';
  }
}

const TERMINAL = ['published', 'failed', 'blocked', 'retry_later', 'parked'];
// 'parked' ends the loop without a state change (the job stays in review, retry_at far away).
const ACTIVE_STEP = (s) => (['new', 'concept', 'layers', 'compositing', 'review'].includes(s) ? s : 'new');

function exists(f, min = 1) { try { return fs.statSync(f).size >= min; } catch { return false; } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
