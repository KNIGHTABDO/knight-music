// The worker: takes one job at a time and walks it through new -> concept -> layers -> compositing -> review.
// Each step writes its result to disk (outputDir/<albumId>/v<variant>/) and to the queue, so a crash or a
// reboot restarts the job at its last unfinished step. A lease + heartbeat marks the job as ours while we run.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.mjs';
import { logger } from './log.mjs';
import { pauseReason } from './gentle.mjs';
import { albumFacts } from './navidrome.mjs';
import { referenceCover, palette, probe, meanLuma, alignVideo } from './media.mjs';
import { fallbackPlan, normalizePlan } from './planner.mjs';
import { makeLayer } from './providers/index.mjs';
import { render } from './render/render.mjs';
import { classify } from './classify.mjs';
import { planFor } from './director.mjs';
import { critique, critiqueText } from './critic.mjs';
import { recentHeroes } from './concepts.mjs';

const log = logger('pipeline');
const MAX_ATTEMPTS = 3;
const TRIES = 3;                  // renders per job: the first plus at most 2 revisions by the critic
const BACKOFF_MIN = [5, 30, 120];

export const albumDir = (albumId) => path.join(config.outputDir, albumId.replace(/[^\w-]/g, '_'));
export const variantDir = (job) => path.join(albumDir(job.album_id), `v${job.variant}`);

/** Thrown when a step must wait (no plan yet, paused) rather than fail. */
class Later extends Error {
  constructor(message, minutes, resume) { super(message); this.minutes = minutes; this.resume = resume; }
}

// The tall stage plate, added to every plan (see layers()).
export const STAGE_LAYER = { id: 'stage', kind: 'plate', stage: true, provider: 'aistudio-image', blend: 'normal',
  // The tall is its own scene (like Apple Music's tall artwork): the same photo recomposed for 3:4, subject bigger
  // and centred, no title text, the world extended above and below. The scene draws it as the whole tall picture.
  prompt: 'Recompose this exact album cover as a full-frame 3:4 portrait image (1080x1440). Same photo, same '
    + 'subject, same faces, lighting and colours: keep the main subject unchanged, a little bigger and centred in '
    + 'the middle of the frame. Remove ALL text, titles, names and logos (paint the background behind them). '
    + 'Extend the scene naturally above and below (sky, wall, floor, a reflection, the same world) so the whole '
    + 'frame is one picture. No borders, no frames, no bands, no letterboxing, no letters anywhere.' };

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
    const facts = albumFacts(job.album_id);
    const ref = path.join(albumDir(job.album_id), 'refs', 'cover.jpg');
    const colors = await palette(ref).catch(() => []);
    if (config.director) {
      // Knight looks at the cover and writes the scene himself; if agy is down the template plan follows.
      this.q.progress(job.id, 'Knight is planning the scene', 0.05);
      try {
        const plan = await planFor(facts, ref, colors, job.note, { log: this.q.concepts(), signal });
        this.q.setPlan(job.id, plan);
        this.q.event(job.id, 'info', `Knight's plan: ${plan.idea}`);
        return 'layers';
      } catch (e) {
        if (signal?.aborted) throw e;
        this.q.event(job.id, 'warn', `Knight could not plan (${String(e.message).slice(0, 160)}); using the built-in plan`);
      }
    }
    const waited = Date.now() - job.created_at;
    if (!config.director && job.source === 'knight' && waited < config.planWaitMinutes * 60_000) {
      this.q.progress(job.id, 'waiting for Knight\'s plan', 0.05);
      throw new Later('waiting for Knight\'s plan', 2, 'concept');
    }
    const plan = normalizePlan(fallbackPlan(facts, colors, job.note, recentHeroes(this.q.concepts(), job.album_id)), job.album_id);
    this.q.setPlan(job.id, plan);
    this.q.event(job.id, 'info', `built-in plan: ${plan.idea}`);
    return 'layers';
  }

  async layers(job, signal) {
    const plan = JSON.parse(job.plan);
    const ref = path.join(albumDir(job.album_id), 'refs', 'cover.jpg');
    const dir = path.join(variantDir(job), 'layers');
    // The tall frame is a real composition: a 3:4 plate that extends the cover's world up and down. Without
    // it the tall output falls back to a full-bleed crop of the square.
    if (config.tallStage !== false && !plan.layers.some((l) => l.stage) && this.q.layer(job.id, STAGE_LAYER.id)?.state !== 'failed') {
      plan.layers.push({ ...STAGE_LAYER });
      this.q.setPlan(job.id, plan);
    }
    const n = plan.layers.length;
    for (const [i, layer] of [...plan.layers].entries()) {
      const row = this.q.layer(job.id, layer.id);
      if (row?.state === 'done' && row.file && fs.existsSync(row.file)) continue;   // finished before a restart
      this.q.progress(job.id, `making layers (${i + 1}/${n})`, 0.1 + 0.6 * i / n);
      const ext = layer.kind === 'video' ? 'mp4' : ['shader', 'code'].includes(layer.kind) ? 'json' : 'png';
      const outFile = path.join(dir, `${layer.id}.${ext}`);
      this.q.setLayer(job.id, layer.id, { kind: layer.kind, state: 'working', tries: (row?.tries || 0) + 1 });
      let r;
      try {
        r = await makeLayer({ queue: this.q, health: this.health, jobId: job.id, layer, reference: ref,
          outFile, tall: !!layer.stage, signal, deadline: config.layerDeadlineMinutes * 60_000 });
      } catch (e) {
        if (!layer.stage || signal?.aborted) throw e;
        // The stage is a bonus: without it the tall output is a full-bleed crop, which still works.
        plan.layers = plan.layers.filter((l) => l.id !== layer.id);
        this.q.setPlan(job.id, plan);
        this.q.setLayer(job.id, layer.id, { state: 'failed', error: String(e.message).slice(0, 300) });
        this.q.event(job.id, 'warn', `tall stage plate failed, the tall output will be a crop: ${String(e.message).slice(0, 160)}`);
        continue;
      }
      this.q.setLayer(job.id, layer.id, { state: 'done', provider: r.provider, account: r.account, file: r.file, error: null });
    }
    return 'compositing';
  }

  async composite(job, signal) {
    const plan = JSON.parse(job.plan);
    const ref = path.join(albumDir(job.album_id), 'refs', 'cover.jpg');
    const scene = await this.scene(job, plan, ref);
    if (config.renderer !== 'local') {
      // Colab renders (src/remote.mjs). The job waits in rendering_remote; the task's 'done' moves it to review.
      // Never falls back to rendering here: only the user's renderer=local setting does that.
      const t = this.q.openRenderTask(job.id, scene);
      this.q.setState(job.id, 'rendering_remote', { step: 'waiting for Colab', progress: 0.72, retry_at: null });
      this.q.event(job.id, 'info', `render task ${t.id} queued for Colab`);
      return 'rendering_remote';
    }
    this.q.progress(job.id, 'rendering', 0.72);
    const dir = variantDir(job);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(config.renderDeadlineMinutes * 60_000)]);
    await render(scene, dir, {
      signal: deadline,
      onProgress: (f) => this.q.progress(job.id, 'rendering', 0.72 + 0.2 * f),
    });
    return 'review';
  }

  /** The renderer's scene from the plan and the finished layer files. */
  async scene(job, plan, ref) {
    const rows = Object.fromEntries(this.q.layers(job.id).map((r) => [r.layer_id, r]));
    const layers = [];
    let videoLen = 0;
    const bpms = [];
    for (const l of plan.layers) {
      const file = rows[l.id]?.file;
      if (!file || !fs.existsSync(file)) throw new Error(`layer ${l.id} is missing its file`);
      const common = { id: l.id, blend: l.blend || 'normal', opacity: l.opacity ?? 1, kind: l.kind };
      if (l.mask) common.mask = l.mask;
      if (l.params?.bpm) bpms.push(Number(l.params.bpm));
      if (l.stage && !/\.(png|jpe?g|webp)$/i.test(file)) {
        // An older stage made by the code fallback is an opaque cover: drawn last it hid every effect.
        this.q.event(job.id, 'warn', 'tall stage is not a picture: skipped, the tall output is a crop');
        continue;
      }
      if (file.endsWith('.code.json')) {
        const c = JSON.parse(fs.readFileSync(file, 'utf8'));
        const code = c.effect === 'custom' ? { code: l.code || c.code } : {};
        layers.push({ ...common, type: 'code', effect: c.effect, ...code, params: { ...(c.params || {}), ...(l.params || {}) } });
      } else if (/\.(mp4|webm|mov)$/i.test(file)) {
        const p = await probe(file);
        // Video models outpaint and zoom: find the cover inside the video so it lands exactly on the still.
        const a = await alignVideo(file, ref).catch((e) => ({ err: Infinity, why: e.message }));
        this.q.event(job.id, 'info', `layer ${l.id}: video aligned, error ${Math.round(a.err)}`);
        if (!(a.err < 60)) throw Object.assign(new Error(`layer ${l.id}: the video redrew the cover (match error ${Math.round(a.err)})`), { cls: 'quality' });
        videoLen = Math.max(videoLen, p.duration || 0);
        layers.push({ ...common, type: 'video', file, align: { x: a.x, y: a.y, w: a.w, h: a.h } });
      } else if (l.stage) {
        // The plate is a recomposed 3:4 picture (subject bigger, no text), not the cover plus margins: it fills
        // the whole tall frame. Aligning it on the cover would zoom it to the old framing.
        const align = { x: 0, y: 0.125, w: 1, h: 0.75 };
        layers.push({ ...common, type: 'image', file, stage: true, align });
      } else {
        layers.push({ ...common, type: 'image', file });
      }
    }
    // A generated video sets the loop length (minus the crossfade); code-only scenes use the plan's seconds.
    const fade = Number(String(plan.loop || '').match(/([\d.]+)\s*s/)?.[1]) || 1;
    let loop = videoLen > 2 ? Math.min(12, Math.max(3, videoLen - fade)) : plan.seconds || config.renderSeconds;
    // Beat effects only loop cleanly over whole beats.
    if (bpms.length && !videoLen) { const beat = 60 / bpms[0]; loop = Math.max(1, Math.round(loop / beat)) * beat; }
    return { cover: ref, loop, fade: videoLen > 2 ? Math.min(fade, loop / 3) : 0, layers, keep: plan.keep || [] };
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
    if (l.mean < 5 || l.range < 5) throw new Error('the poster is blank (all black or one flat colour)');
    if (config.critic) {
      const next = await this.criticPass(job, signal);
      if (next) return next;
    }
    if (!config.autoPublish) {
      this.q.progress(job.id, 'waiting for review', 0.97);
      this.q.setState(job.id, 'review', { retry_at: Date.now() + 365 * 86_400_000 });   // parked until POST /review
      return 'parked';
    }
    return this.publish(job);
  }

  /**
   * Knight watches the render. Every try is kept in v<n>/tries/<k>/ with its plan and critique. Below the pass
   * score he revises the plan (at most TRIES renders); in the end the best try is what gets published.
   * Returns 'layers' when a new try starts, else null (the best try is in place: go on to publish or park).
   */
  async criticPass(job, signal) {
    const dir = variantDir(job), triesDir = path.join(dir, 'tries');
    const ref = path.join(albumDir(job.album_id), 'refs', 'cover.jpg');
    const facts = albumFacts(job.album_id);
    const plan = JSON.parse(job.plan);
    this.q.progress(job.id, 'Knight is watching the render', 0.95);
    const c = await critique(dir, ref, facts, plan, { signal, passScore: config.criticPassScore, log: this.q.concepts() });
    const n = (fs.existsSync(triesDir) ? fs.readdirSync(triesDir).filter((d) => /^\d+$/.test(d)).length : 0) + 1;
    const tryDir = path.join(triesDir, String(n));
    fs.mkdirSync(tryDir, { recursive: true });
    for (const f of ['square.mp4', 'tall.mp4', 'poster.jpg']) fs.copyFileSync(path.join(dir, f), path.join(tryDir, f));
    fs.writeFileSync(path.join(tryDir, 'plan.json'), JSON.stringify(plan, null, 2));
    fs.writeFileSync(path.join(tryDir, 'critique.json'), JSON.stringify(c, null, 2));
    this.q.event(job.id, c.ok ? 'info' : 'warn', `critic, try ${n}: ${c.score}/10${c.problems.length ? ' - ' + c.problems.slice(0, 3).join('; ') : ''}`.slice(0, 600));
    this.q.setConcept(plan.conceptId, { score: c.score });
    if (!c.ok && n < TRIES) {
      // Self-healing. A near miss gets a revision (same concept, fixes). A weak score, a repeat or a second failure
      // means the idea itself is wrong: the concept is rejected (logged, banned for this album) and Knight
      // rethinks from the album up, with a different idea and a different hero technique.
      const rethink = c.score <= 4 || n >= 2 || (c.flags || []).some((f) => ['repeat', 'generic_effect', 'off_album'].includes(f));
      try {
        this.q.progress(job.id, rethink ? 'Knight is rethinking the idea' : 'Knight is revising the scene', 0.96);
        const colors = await palette(ref).catch(() => []);
        if (rethink) this.q.setConcept(plan.conceptId, { state: 'rejected' });
        const next = await planFor(facts, ref, colors, job.note, rethink
          ? { critique: critiqueText(c), rethink: plan, log: this.q.concepts(), signal }
          : { critique: critiqueText(c), previousPlan: stripPlan(plan), log: this.q.concepts(), signal });
        this.reuseLayers(job.id, plan, next);
        this.q.setPlan(job.id, next);
        this.q.event(job.id, 'info', `Knight's ${rethink ? 'new idea' : 'revision'} ${n}: ${next.concept || next.idea}`);
        this.q.setState(job.id, 'layers', { progress: 0.1, step: 'layers' });
        return 'layers';
      } catch (e) {
        if (signal?.aborted) throw e;
        this.q.event(job.id, 'warn', `${rethink ? 'rethink' : 'revision'} failed (${String(e.message).slice(0, 160)}); keeping the best try`);
      }
    }
    // Put the best try in place (ties go to the later one).
    let best = null;
    for (const d of fs.readdirSync(triesDir)) {
      try {
        const k = JSON.parse(fs.readFileSync(path.join(triesDir, d, 'critique.json'), 'utf8'));
        if (!best || k.score > best.score || (k.score === best.score && Number(d) > Number(best.d))) best = { ...k, d };
      } catch {}
    }
    if (best && best.d !== String(n)) {
      for (const f of ['square.mp4', 'tall.mp4', 'poster.jpg']) fs.copyFileSync(path.join(triesDir, best.d, f), path.join(dir, f));
      const p = JSON.parse(fs.readFileSync(path.join(triesDir, best.d, 'plan.json'), 'utf8'));
      this.q.setPlan(job.id, p);
    }
    if (best) {
      const p = JSON.parse(fs.readFileSync(path.join(triesDir, best.d, 'plan.json'), 'utf8'));
      this.q.setConcept(p.conceptId, { state: 'published', score: best.score });
      this.q.event(job.id, 'info', `best try: ${best.d} (${best.score}/10)`);
    }
    return null;
  }

  /** Layer files survive a revision when the layer is unchanged (same id and same definition). */
  reuseLayers(jobId, oldPlan, newPlan) {
    const key = (l) => JSON.stringify([l.kind, l.provider, l.prompt, l.effect, l.code]);
    const old = Object.fromEntries(oldPlan.layers.map((l) => [l.id, key(l)]));
    for (const l of this.q.layers(jobId)) {
      const nl = newPlan.layers.find((x) => x.id === l.layer_id);
      if (!nl || old[l.layer_id] !== key(nl)) this.q.q('DELETE FROM layers WHERE job_id=? AND layer_id=?').run(jobId, l.layer_id);
    }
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

const TERMINAL = ['published', 'failed', 'blocked', 'retry_later', 'parked', 'rendering_remote'];
// 'parked' ends the loop without a state change (the job stays in review, retry_at far away).
const ACTIVE_STEP = (s) => (['new', 'concept', 'layers', 'compositing', 'review'].includes(s) ? s : 'new');

/** The plan without bulky bits, for the revision prompt. */
function stripPlan(p) { const { albumId, by, conceptId, ...rest } = p; return rest; }

function exists(f, min = 1) { try { return fs.statSync(f).size >= min; } catch { return false; } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
