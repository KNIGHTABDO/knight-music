// The queue: one SQLite file that survives reboots. Every step also writes its files to disk, so a crashed job
// restarts from its last finished step (see pipeline.mjs).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { lookOf, heroOf } from './concepts.mjs';
import { HEROES } from './planner.mjs';

export const ACTIVE = ['new', 'concept', 'layers', 'compositing', 'review'];
export const STATES = [...ACTIVE, 'rendering_remote', 'published', 'retry_later', 'blocked', 'failed'];

const now = () => Date.now();
const today = () => new Date().toISOString().slice(0, 10);

export class Queue {
  constructor(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS jobs (
        id INTEGER PRIMARY KEY, album_id TEXT NOT NULL, variant INTEGER NOT NULL DEFAULT 1,
        album TEXT, artist TEXT, note TEXT, idea TEXT, plan TEXT, step TEXT, progress REAL NOT NULL DEFAULT 0,
        state TEXT NOT NULL DEFAULT 'new', priority INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL DEFAULT 'api',
        attempts INTEGER NOT NULL DEFAULT 0, detail TEXT, error TEXT, error_class TEXT,
        lease_until INTEGER, heartbeat_at INTEGER, retry_at INTEGER,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, published_at INTEGER,
        UNIQUE(album_id, variant));
      CREATE INDEX IF NOT EXISTS jobs_state ON jobs(state, priority);
      CREATE TABLE IF NOT EXISTS layers (
        job_id INTEGER NOT NULL, layer_id TEXT NOT NULL, kind TEXT, state TEXT NOT NULL DEFAULT 'pending',
        provider TEXT, account TEXT, file TEXT, error TEXT, tries INTEGER NOT NULL DEFAULT 0, updated_at INTEGER,
        PRIMARY KEY(job_id, layer_id));
      CREATE TABLE IF NOT EXISTS accounts (
        provider TEXT NOT NULL, account TEXT NOT NULL, last_success INTEGER, used_day TEXT, used_today INTEGER DEFAULT 0,
        cooldown_until INTEGER, blocks INTEGER DEFAULT 0, last_error TEXT, PRIMARY KEY(provider, account));
      CREATE TABLE IF NOT EXISTS providers (
        name TEXT PRIMARY KEY, down_until INTEGER, ui_errors INTEGER DEFAULT 0, reason TEXT, updated_at INTEGER);
      CREATE TABLE IF NOT EXISTS credits (day TEXT PRIMARY KEY, spent INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS albums (
        album_id TEXT PRIMARY KEY, checked_at INTEGER, has_motion INTEGER, reason TEXT, published_job INTEGER);
      CREATE TABLE IF NOT EXISTS render_tasks (
        id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'queued', scene TEXT NOT NULL,
        worker TEXT, attempts INTEGER NOT NULL DEFAULT 0, error TEXT, claimed_at INTEGER, lease_until INTEGER,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS render_tasks_state ON render_tasks(state, id);
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, job_id INTEGER, level TEXT, message TEXT);
      CREATE TABLE IF NOT EXISTS concepts (
        id INTEGER PRIMARY KEY, album_id TEXT NOT NULL, job_id INTEGER, album TEXT, concept TEXT, look TEXT NOT NULL,
        hero TEXT, state TEXT NOT NULL DEFAULT 'planned', score INTEGER, created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS concepts_album ON concepts(album_id, id);
    `);
  }

  q(sql) { return this.db.prepare(sql); }

  // ---- jobs

  /** Adds the album's job, or returns the existing one (a failed/blocked one is woken up unless the scan asks). */
  enqueue({ albumId, album = null, artist = null, note = null, priority = 0, source = 'api' }) {
    const t = now();
    const old = this.latest(albumId);
    if (!old) {
      this.q(`INSERT INTO jobs(album_id, variant, album, artist, note, priority, source, created_at, updated_at)
              VALUES(?,1,?,?,?,?,?,?,?)`).run(albumId, album, artist, note, priority, source, t, t);
      return this.latest(albumId);
    }
    if (['failed', 'blocked'].includes(old.state) && source !== 'scan') {
      this.q(`UPDATE jobs SET state='new', attempts=0, error=NULL, error_class=NULL, detail=NULL, retry_at=NULL,
              lease_until=NULL, progress=0, step=NULL, note=COALESCE(?, note), priority=MAX(priority, ?), source=?,
              updated_at=? WHERE id=?`).run(note, priority, source, t, old.id);
      this.q('DELETE FROM layers WHERE job_id=?').run(old.id);
    } else if (priority > old.priority) {
      this.q('UPDATE jobs SET priority=?, updated_at=? WHERE id=?').run(priority, t, old.id);
    }
    return this.jobById(old.id);
  }

  /** A redo is always a new variant; the published one stays until the new one is published or chosen. */
  redo({ albumId, album = null, artist = null, note = null, priority = 10, source = 'api' }) {
    const t = now();
    const v = (this.q('SELECT MAX(variant) v FROM jobs WHERE album_id=?').get(albumId)?.v || 0) + 1;
    this.q(`INSERT INTO jobs(album_id, variant, album, artist, note, priority, source, created_at, updated_at)
            VALUES(?,?,?,?,?,?,?,?,?)`).run(albumId, v, album, artist, note, priority, source, t, t);
    return this.job(albumId, v);
  }

  latest(albumId) { return this.q('SELECT * FROM jobs WHERE album_id=? ORDER BY variant DESC LIMIT 1').get(albumId); }

  job(albumId, variant = 1) { return this.q('SELECT * FROM jobs WHERE album_id=? AND variant=?').get(albumId, variant); }
  jobById(id) { return this.q('SELECT * FROM jobs WHERE id=?').get(id); }
  jobsForAlbum(albumId) { return this.q('SELECT * FROM jobs WHERE album_id=? ORDER BY variant').all(albumId); }

  list({ state, limit = 50 } = {}) {
    return state
      ? this.q('SELECT * FROM jobs WHERE state=? ORDER BY id DESC LIMIT ?').all(state, limit)
      : this.q('SELECT * FROM jobs ORDER BY id DESC LIMIT ?').all(limit);
  }

  active() { return this.q(`SELECT * FROM jobs WHERE lease_until > ? ORDER BY id`).all(now()); }

  /** Every new plan also goes into the concept log (once: it carries its conceptId from then on). */
  setPlan(id, plan) {
    if (plan && plan.conceptId === undefined) {
      const job = this.q('SELECT album_id, album FROM jobs WHERE id=?').get(id);
      if (job) plan = { ...plan, conceptId: this.logConcept({ albumId: job.album_id, jobId: id, album: job.album,
        concept: plan.concept || plan.idea, look: lookOf(plan), hero: heroOf(plan, HEROES) }) };
    }
    this.q('UPDATE jobs SET plan=?, idea=?, updated_at=? WHERE id=?').run(JSON.stringify(plan), plan.idea || null, now(), id);
  }

  /** Which variant the app gets for this album. */
  publishedJob(albumId) {
    const chosen = this.q('SELECT published_job FROM albums WHERE album_id=?').get(albumId)?.published_job;
    if (chosen) { const j = this.jobById(chosen); if (j?.state === 'published') return j; }
    return this.q(`SELECT * FROM jobs WHERE album_id=? AND state='published' ORDER BY published_at DESC LIMIT 1`).get(albumId);
  }
  usePublished(albumId, jobId) {
    this.q(`INSERT INTO albums(album_id, published_job) VALUES(?,?)
            ON CONFLICT(album_id) DO UPDATE SET published_job=excluded.published_job`).run(albumId, jobId);
  }

  counts() {
    const out = Object.fromEntries(STATES.map((s) => [s, 0]));
    for (const r of this.q('SELECT state, COUNT(*) n FROM jobs GROUP BY state').all()) out[r.state] = r.n;
    return out;
  }

  /** Takes the next runnable job and leases it. Returns null when nothing is due. */
  claim(leaseMs) {
    const t = now();
    const row = this.q(`SELECT * FROM jobs WHERE
        ((state IN ('new','concept','layers','compositing','review')) OR (state='retry_later'))
        AND (retry_at IS NULL OR retry_at <= ?) AND (lease_until IS NULL OR lease_until < ?)
        ORDER BY priority DESC, id LIMIT 1`).get(t, t);
    if (!row) return null;
    const state = row.state === 'retry_later' ? (row.detail?.startsWith('resume:') ? row.detail.slice(7) : 'new') : row.state;
    const res = this.q(`UPDATE jobs SET lease_until=?, heartbeat_at=?, state=?, updated_at=? WHERE id=? AND
        (lease_until IS NULL OR lease_until < ?)`).run(t + leaseMs, t, state, t, row.id, t);
    return res.changes ? this.jobById(row.id) : null;
  }

  heartbeat(id, leaseMs) {
    const t = now();
    this.q('UPDATE jobs SET lease_until=?, heartbeat_at=? WHERE id=?').run(t + leaseMs, t, id);
  }

  progress(id, step, progress) {
    this.q('UPDATE jobs SET step=?, progress=?, updated_at=? WHERE id=?').run(step, progress, now(), id);
  }

  setState(id, state, fields = {}) {
    const cols = ['state=?', 'updated_at=?'], vals = [state, now()];
    for (const [k, v] of Object.entries(fields)) { cols.push(`${k}=?`); vals.push(v); }
    this.q(`UPDATE jobs SET ${cols.join(', ')} WHERE id=?`).run(...vals, id);
  }

  release(id) { this.q('UPDATE jobs SET lease_until=NULL WHERE id=?').run(id); }

  /** After a crash: leases that were held by a dead process are void. */
  releaseAll() { this.q('UPDATE jobs SET lease_until=NULL WHERE lease_until IS NOT NULL').run(); }

  // ---- remote render tasks (Colab pulls them; see src/remote.mjs)

  /** The job's open task (queued or claimed), or a new queued one with this scene. */
  openRenderTask(jobId, scene) {
    const open = this.q(`SELECT * FROM render_tasks WHERE job_id=? AND state IN ('queued','claimed') ORDER BY id DESC LIMIT 1`).get(jobId);
    if (open) return open;
    const t = now();
    const { lastInsertRowid } = this.q(`INSERT INTO render_tasks(job_id, scene, created_at, updated_at) VALUES(?,?,?,?)`)
      .run(jobId, JSON.stringify(scene), t, t);
    return this.renderTask(Number(lastInsertRowid));
  }
  renderTask(id) { return this.q('SELECT * FROM render_tasks WHERE id=?').get(id); }
  renderTasks(states = ['queued', 'claimed']) {
    return this.q(`SELECT * FROM render_tasks WHERE state IN (${states.map(() => '?').join(',')}) ORDER BY id`).all(...states);
  }

  /**
   * Claimed tasks whose worker went quiet (lease) or ran past the hard cap go back to the queue, or fail after
   * maxAttempts. Returns the tasks that failed for good (their jobs must fail too).
   */
  expireRenderTasks(capMs, maxAttempts) {
    const t = now(), failed = [];
    for (const r of this.q(`SELECT * FROM render_tasks WHERE state='claimed' AND (lease_until < ? OR claimed_at < ?)`).all(t, t - capMs)) {
      const attempts = r.attempts + 1, why = r.lease_until < t ? 'the Colab worker went quiet' : 'over the time cap';
      const state = attempts >= maxAttempts ? 'failed' : 'queued';
      this.q(`UPDATE render_tasks SET state=?, attempts=?, error=?, worker=NULL, claimed_at=NULL, lease_until=NULL, updated_at=?
              WHERE id=?`).run(state, attempts, why, t, r.id);
      if (state === 'failed') failed.push({ ...r, attempts, error: why });
    }
    return failed;
  }

  claimRenderTask(worker, leaseMs) {
    const t = now();
    const row = this.q(`SELECT * FROM render_tasks WHERE state='queued' ORDER BY id LIMIT 1`).get();
    if (!row) return null;
    const res = this.q(`UPDATE render_tasks SET state='claimed', worker=?, claimed_at=?, lease_until=?, updated_at=?
        WHERE id=? AND state='queued'`).run(worker, t, t + leaseMs, t, row.id);
    return res.changes ? this.renderTask(row.id) : null;
  }

  /** True when the worker still holds the task (a requeued task's late heartbeat or upload is refused). */
  renderTaskHeld(id, worker, leaseMs) {
    const t = now();
    return this.q(`UPDATE render_tasks SET lease_until=?, updated_at=? WHERE id=? AND state='claimed' AND worker=?`)
      .run(t + leaseMs, t, id, worker).changes > 0;
  }

  finishRenderTask(id, state, error = null) {
    this.q(`UPDATE render_tasks SET state=?, error=?, lease_until=NULL, updated_at=? WHERE id=?`).run(state, error, now(), id);
  }

  // ---- layers

  layer(jobId, layerId) { return this.q('SELECT * FROM layers WHERE job_id=? AND layer_id=?').get(jobId, layerId); }
  layers(jobId) { return this.q('SELECT * FROM layers WHERE job_id=?').all(jobId); }
  setLayer(jobId, layerId, fields) {
    this.q(`INSERT INTO layers(job_id, layer_id, updated_at) VALUES(?,?,?) ON CONFLICT DO NOTHING`).run(jobId, layerId, now());
    const cols = ['updated_at=?'], vals = [now()];
    for (const [k, v] of Object.entries(fields)) { cols.push(`${k}=?`); vals.push(v); }
    this.q(`UPDATE layers SET ${cols.join(', ')} WHERE job_id=? AND layer_id=?`).run(...vals, jobId, layerId);
  }

  // ---- provider + account health

  provider(name) { return this.q('SELECT * FROM providers WHERE name=?').get(name) || { name, ui_errors: 0 }; }
  providers() { return this.q('SELECT * FROM providers').all(); }
  setProvider(name, fields) {
    this.q('INSERT INTO providers(name, updated_at) VALUES(?,?) ON CONFLICT DO NOTHING').run(name, now());
    const cols = ['updated_at=?'], vals = [now()];
    for (const [k, v] of Object.entries(fields)) { cols.push(`${k}=?`); vals.push(v); }
    this.q(`UPDATE providers SET ${cols.join(', ')} WHERE name=?`).run(...vals, name);
  }

  account(provider, account) {
    const row = this.q('SELECT * FROM accounts WHERE provider=? AND account=?').get(provider, account);
    if (!row) return { provider, account, used_today: 0, blocks: 0 };
    if (row.used_day !== today()) row.used_today = 0;
    return row;
  }
  accounts() { return this.q('SELECT * FROM accounts ORDER BY provider, account').all(); }
  setAccount(provider, account, fields) {
    this.q('INSERT INTO accounts(provider, account, used_day) VALUES(?,?,?) ON CONFLICT DO NOTHING').run(provider, account, today());
    const cols = [], vals = [];
    for (const [k, v] of Object.entries(fields)) { cols.push(`${k}=?`); vals.push(v); }
    if (cols.length) this.q(`UPDATE accounts SET ${cols.join(', ')} WHERE provider=? AND account=?`).run(...vals, provider, account);
  }
  countUse(provider, account) {
    const a = this.account(provider, account);
    this.setAccount(provider, account, { used_day: today(), used_today: a.used_today + 1, last_success: now() });
  }

  // ---- credits (Flow)

  creditsToday() { return this.q('SELECT spent FROM credits WHERE day=?').get(today())?.spent || 0; }
  spendCredits(n) {
    this.q('INSERT INTO credits(day, spent) VALUES(?, ?) ON CONFLICT(day) DO UPDATE SET spent=spent+excluded.spent').run(today(), n);
  }

  // ---- album scan cache

  album(id) { return this.q('SELECT * FROM albums WHERE album_id=?').get(id); }
  setAlbum(id, hasMotion, reason) {
    this.q(`INSERT INTO albums(album_id, checked_at, has_motion, reason) VALUES(?,?,?,?)
            ON CONFLICT(album_id) DO UPDATE SET checked_at=excluded.checked_at, has_motion=excluded.has_motion,
            reason=excluded.reason`).run(id, now(), hasMotion ? 1 : 0, reason);
  }

  // ---- events (short audit trail for /status)

  event(jobId, level, message) {
    this.q('INSERT INTO events(ts, job_id, level, message) VALUES(?,?,?,?)').run(now(), jobId ?? null, level, String(message).slice(0, 500));
    if (Math.random() < 0.02) this.q('DELETE FROM events WHERE id < (SELECT MAX(id) - 5000 FROM events)').run();
  }
  events({ jobId, limit = 50 } = {}) {
    return jobId
      ? this.q('SELECT * FROM events WHERE job_id=? ORDER BY id DESC LIMIT ?').all(jobId, limit)
      : this.q('SELECT * FROM events ORDER BY id DESC LIMIT ?').all(limit);
  }

  // ---- the concept log: every idea Knight planned, so no two albums get the same idea or look (concepts.mjs)

  logConcept({ albumId, jobId = null, album = null, concept, look, hero = null, state = 'planned', score = null }) {
    return Number(this.q(`INSERT INTO concepts(album_id, job_id, album, concept, look, hero, state, score, created_at)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(albumId, jobId, album, String(concept || '').slice(0, 600), JSON.stringify(look || []),
      hero, state, score, now()).lastInsertRowid);
  }
  setConcept(id, fields) {
    if (!id) return;
    const keys = Object.keys(fields).filter((k) => ['state', 'score'].includes(k));
    if (keys.length) this.q(`UPDATE concepts SET ${keys.map((k) => `${k}=?`).join(', ')} WHERE id=?`).run(...keys.map((k) => fields[k]), id);
  }
  concepts({ limit = 200 } = {}) {
    return this.q('SELECT * FROM concepts ORDER BY id DESC LIMIT ?').all(limit)
      .map((r) => ({ ...r, look: (() => { try { return JSON.parse(r.look); } catch { return []; } })() }));
  }
}
