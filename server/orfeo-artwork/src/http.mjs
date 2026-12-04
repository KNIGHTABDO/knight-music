// The HTTP API (docs/artwork-api.md) and the file server. Plain node:http, no framework.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config, updateConfig, MUTABLE, localToken, renderToken } from './config.mjs';
import { createRemote } from './remote.mjs';
import { logger } from './log.mjs';
import { isLocal, subsonicOk } from './auth.mjs';
import { pauseReason } from './gentle.mjs';
import { album as ndAlbum, albumFacts, extraAlbum } from './navidrome.mjs';
import { planMany } from './director.mjs';
import { referenceCover, palette } from './media.mjs';
import { fallbackPlan, normalizePlan } from './planner.mjs';
import { PROVIDER_NAMES } from './providers/index.mjs';
import { albumDir, variantDir } from './pipeline.mjs';
import { knownApple } from './watcher.mjs';

const log = logger('http');
const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const API = '/artwork/v1';
const FILES = ['square.mp4', 'tall.mp4', 'poster.jpg'];
const WORKING = ['concept', 'layers', 'compositing', 'rendering_remote', 'review'];

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const parseId = (s) => Number(String(s).replace(/^job_/, '')) || 0;

export function createServer({ queue, worker, colab }) {
  const token = localToken(), rtoken = renderToken();
  const remote = createRemote({ queue });

  // ---- JSON shapes

  function filesFor(job) {
    const pub = queue.publishedJob(job.album_id);
    const enc = encodeURIComponent(job.album_id);
    const base = pub?.id === job.id ? `/artwork/${enc}` : `/artwork/${enc}/v${job.variant}`;
    if (!fs.existsSync(path.join(variantDir(job), 'square.mp4'))) return null;
    if (job.state !== 'published' && job.state !== 'review') return null;
    return { square: `${base}/square.mp4`, tall: `${base}/tall.mp4`, poster: `${base}/poster.jpg` };
  }

  function jobJson(j) {
    if (!j) return null;
    let plan = null;
    try { plan = j.plan ? JSON.parse(j.plan) : null; } catch {}
    return {
      id: `job_${j.id}`, albumId: j.album_id, album: j.album, artist: j.artist, variant: j.variant,
      state: j.state, step: j.step, progress: Math.round(j.progress * 100) / 100, note: j.note, idea: j.idea,
      error: j.error, source: j.source, attempts: j.attempts, plan,
      createdAt: iso(j.created_at), updatedAt: iso(j.updated_at), publishedAt: iso(j.published_at),
      retryAt: j.state === 'retry_later' ? iso(j.retry_at) : null,
      files: filesFor(j),
    };
  }

  function albumJson(albumId) {
    const jobs = queue.jobsForAlbum(albumId);
    const latest = jobs[jobs.length - 1];
    const pub = queue.publishedJob(albumId);
    let state = 'none';
    if (pub) state = 'published';
    else if (latest) {
      if (['failed', 'blocked'].includes(latest.state)) state = 'failed';
      else if (WORKING.includes(latest.state) || latest.lease_until > Date.now()) state = 'working';
      else state = 'queued';
    } else if (knownApple(queue, albumId)) state = 'apple';
    const enc = encodeURIComponent(albumId);
    return {
      albumId, state, job: jobJson(latest),
      files: pub ? { square: `/artwork/${enc}/square.mp4`, tall: `/artwork/${enc}/tall.mp4`, poster: `/artwork/${enc}/poster.jpg` } : null,
      variants: jobs.map(jobJson),
    };
  }

  function needAlbum(id) {
    let row = ndAlbum(id);
    if (!row) { const x = extraAlbum(id); if (x) row = { id, name: x.name, album_artist: x.artist }; }
    if (!row) throw new HttpError(404, `no album with id ${id}`);
    return row;
  }

  function needJob(id) {
    const j = queue.jobById(parseId(id));
    if (!j) throw new HttpError(404, `no job ${id}`);
    return j;
  }

  const priorityOf = (p) => (p === 'high' ? 10 : p === 'normal' || p == null ? 0 : Number(p) || 0);

  // ---- routes: [method, regex, handler(match, body, ctx), remoteAllowed]

  const routes = [
    ['GET', /^\/health$/, () => ({ ok: true, version: VERSION, stub: false }), true],

    ['GET', /^\/status$/, () => {
      const c = queue.counts();
      return {
        paused: !!pauseReason(), pauseReason: pauseReason(),
        counts: { ...c, working: WORKING.reduce((n, s) => n + (c[s] || 0), 0) },
        current: worker.current ? [jobJson(queue.jobById(worker.current.job.id))] : [],
        providers: PROVIDER_NAMES.filter((n) => n !== 'chatgpt' || config.chatgpt).map((n) => worker.health.summary([n])[0]),
        flowCreditsToday: queue.creditsToday(),
        autoscan: config.autoscan,
        renderer: config.renderer,
        remote: { queued: queue.renderTasks(['queued']).length,
          claimed: queue.renderTasks(['claimed']).map((t) => ({ id: t.id, jobId: `job_${t.job_id}`, worker: t.worker })) },
      };
    }, true],

    ['GET', /^\/albums\/([^/]+)$/, (m) => albumJson(m[1]), true],

    ['POST', /^\/plan$/, async (m, b) => {
      if (!b.albumId) throw new HttpError(400, 'albumId is required');
      const facts = albumFacts(b.albumId);
      if (!facts) throw new HttpError(404, `no album with id ${b.albumId}`);
      if (!facts.cover) throw new HttpError(422, 'the album has no cover image');
      const ref = path.join(albumDir(b.albumId), 'refs', 'cover.jpg');
      if (!fs.existsSync(ref)) await referenceCover(facts.cover.path, ref);
      const colors = await palette(ref).catch(() => []);
      return { albumId: b.albumId, plan: normalizePlan(fallbackPlan(facts, colors, b.note || null), b.albumId) };
    }],

    ['POST', /^\/jobs$/, (m, b) => {
      const ids = Array.isArray(b.albumIds) ? b.albumIds : b.albumId ? [b.albumId] : [];
      if (!ids.length) throw new HttpError(400, 'albumIds is required');
      if (ids.length > 200) throw new HttpError(400, 'at most 200 albums per call');
      const rows = ids.map((id) => [id, needAlbum(String(id))]);
      return { jobs: rows.map(([id, row]) => jobJson(queue.enqueue({ albumId: String(id), album: row.name,
        artist: row.album_artist, note: b.note || null, priority: priorityOf(b.priority), source: String(b.source || 'api') }))) };
    }],

    // 4e: Knight plans several albums in one look (agy turn), then each gets a job with its plan already in.
    // Answers at once; the plans arrive in the background (watch /events). Albums he skipped get a plain job.
    ['POST', /^\/director\/batch$/, (m, b) => {
      const ids = (Array.isArray(b.albumIds) ? b.albumIds : []).map(String);
      if (!ids.length) throw new HttpError(400, 'albumIds is required');
      if (ids.length > 40) throw new HttpError(400, 'at most 40 albums per batch');
      const rows = ids.map((id) => [id, needAlbum(id)]);
      batchPlan(rows, b).catch((e) => { queue.event(null, 'error', `batch planning failed: ${e.message}`); log.error('batch', e.message); });
      return { started: true, albums: ids.length, note: 'plans arrive in the background; jobs appear as they are planned' };
    }],

    ['GET', /^\/jobs$/, (m, b, { url }) => ({
      jobs: queue.list({ state: url.searchParams.get('state') || undefined,
        limit: Math.min(500, Number(url.searchParams.get('limit')) || 50) }).map(jobJson),
    })],

    ['GET', /^\/jobs\/([^/]+)$/, (m) => jobJson(needJob(m[1]))],

    ['PUT', /^\/jobs\/([^/]+)\/plan$/, (m, b) => {
      const j = needJob(m[1]);
      const resumable = ['new', 'concept'].includes(j.state)
        || (j.state === 'retry_later' && /^resume:(new|concept)$/.test(j.detail || ''));
      if (!resumable) throw new HttpError(409, `job is ${j.state}; plans are taken before the layers start (use redo)`);
      let plan;
      try { plan = normalizePlan(b.plan, j.album_id); } catch (e) { throw new HttpError(400, e.message); }
      queue.setPlan(j.id, plan);
      if (j.state === 'retry_later') queue.setState(j.id, 'retry_later', { retry_at: null });   // wake it now
      queue.event(j.id, 'info', `plan from ${b.source || 'brain'}: ${plan.idea}`);
      return jobJson(queue.jobById(j.id));
    }],

    ['POST', /^\/jobs\/([^/]+)\/review$/, (m, b) => {
      const j = needJob(m[1]);
      if (typeof b.ok !== 'boolean') throw new HttpError(400, 'ok (true/false) is required');
      try { return jobJson(worker.reviewed(j.id, b.ok, b.reason ? String(b.reason).slice(0, 300) : null)); }
      catch (e) { throw new HttpError(e.status || 500, e.message); }
    }],

    ['POST', /^\/albums\/([^/]+)\/redo$/, (m, b) => {
      const row = needAlbum(m[1]);
      const latest = queue.latest(m[1]);
      // A redo while the last one is still waiting just updates its note instead of piling up variants.
      if (latest && ['new', 'retry_later'].includes(latest.state) && !latest.plan) {
        queue.setState(latest.id, latest.state, { note: b.note || latest.note, priority: 10, retry_at: null });
        return { job: jobJson(queue.jobById(latest.id)) };
      }
      return { job: jobJson(queue.redo({ albumId: m[1], album: row.name, artist: row.album_artist,
        note: b.note || null, source: String(b.source || 'app') })) };
    }, true],

    ['POST', /^\/albums\/([^/]+)\/use$/, (m, b) => {
      const j = needJob(b.jobId);
      if (j.album_id !== m[1]) throw new HttpError(400, 'that job belongs to another album');
      if (j.state === 'review') worker.reviewed(j.id, true);
      else if (j.state !== 'published') throw new HttpError(409, `job is ${j.state}, not finished`);
      queue.usePublished(m[1], j.id);
      return albumJson(m[1]);
    }, true],

    ['GET', /^\/settings$/, () => Object.fromEntries(MUTABLE.map((k) => [k, config[k]]))],
    ['PUT', /^\/settings$/, (m, b) => updateConfig(b || {})],

    ['GET', /^\/events$/, (m, b, { url }) => ({
      events: queue.events({ jobId: parseId(url.searchParams.get('jobId') || '') || undefined,
        limit: Math.min(500, Number(url.searchParams.get('limit')) || 50) })
        .map((e) => ({ ts: iso(e.ts), jobId: e.job_id ? `job_${e.job_id}` : null, level: e.level, message: e.message })),
    })],
  ];

  async function batchPlan(rows, b) {
    const CHUNK = 6;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const part = rows.slice(i, i + CHUNK);
      const items = [];
      for (const [id] of part) {
        const facts = albumFacts(id);
        if (!facts?.cover) continue;
        const ref = path.join(albumDir(id), 'refs', 'cover.jpg');
        if (!fs.existsSync(ref)) await referenceCover(facts.cover.path, ref);
        items.push({ facts, coverRef: ref, colors: await palette(ref).catch(() => []) });
      }
      let plans = {};
      try { plans = await planMany(items, { log: queue.concepts() }); } catch (e) { queue.event(null, 'warn', `batch: Knight could not plan ${part.length} albums: ${e.message}`); }
      for (const [id, row] of part) {
        const job = queue.enqueue({ albumId: id, album: row.name, artist: row.album_artist, note: b.note || null,
          priority: priorityOf(b.priority), source: String(b.source || 'knight') });
        if (plans[id] && ['new', 'concept'].includes(job.state) && !job.plan) { queue.setPlan(job.id, plans[id]); queue.event(job.id, 'info', `Knight's plan (batch): ${plans[id].idea}`); }
      }
    }
  }

  // ---- files

  function fileFor(parts) {
    // /artwork/<albumId>/<file>  or  /artwork/<albumId>/v<n>/<file>
    const [albumId, a, b] = parts;
    let job, name;
    if (b !== undefined) { job = queue.job(albumId, Number(a.replace(/^v/, ''))); name = b; }
    else { job = queue.publishedJob(albumId); name = a; }
    if (!job || !FILES.includes(name)) return null;
    if (!['published', 'review'].includes(job.state)) return null;
    const f = path.join(variantDir(job), name);
    return fs.existsSync(f) ? { file: f, job } : null;
  }

  function sendFile(req, res, { file, job }) {
    const st = fs.statSync(file);
    const type = file.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg';
    const etag = `"${job.id}-${st.size}-${Math.floor(st.mtimeMs)}"`;
    const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', ETag: etag,
      'Cache-Control': 'public, max-age=300', 'Last-Modified': st.mtime.toUTCString() };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : st.size - Number(range[2]);
      let end = range[1] && range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
      if (start < 0) start = 0;
      if (start > end || start >= st.size) {
        res.writeHead(416, { ...headers, 'Content-Range': `bytes */${st.size}` }); return res.end();
      }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...headers, 'Content-Length': st.size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  }

  // ---- dispatch

  async function allowed(req, url, remoteOk) {
    if (isLocal(req)) return true;
    const auth = req.headers.authorization || '';
    if (auth === `Bearer ${token}`) return true;
    if (!remoteOk) return false;
    return subsonicOk(url.searchParams);
  }

  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req) { size += c.length; if (size > 1 << 20) throw new HttpError(413, 'body too large'); chunks.push(c); }
    if (!size) return {};
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'body is not JSON'); }
  }

  function send(res, status, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store' });
    res.end(body);
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname.replace(/\/+$/, '') || '/';
    try {
      if (p.startsWith(API + '/') || p === API) {
        const sub = p.slice(API.length) || '/';
        if (sub.startsWith('/render/')) {
          // The Colab worker's own token works here and nowhere else.
          // Open: the worker code, the scene page and the pairing calls (a new worker shows a code; the owner
          // approves it on the laptop with `artworkctl pair <code>` and the worker then receives the token).
          const auth = req.headers.authorization || '';
          const admin = isLocal(req) || auth === `Bearer ${token}`;
          if (!admin && auth !== `Bearer ${rtoken}` && !remote.isOpen(req.method, sub)) throw new HttpError(401, 'not allowed');
          if (sub === '/render/colab' && req.method === 'GET') {
            if (!admin) throw new HttpError(401, 'not allowed');
            const out = { driver: colab?.status() ?? null };
            if (url.searchParams.get('log') && colab?.state === 'up') out.workerLog = await colab.workerLog(Number(url.searchParams.get('log')) || 40);
            return send(res, 200, out);
          }
          return await remote.handle(req, res, sub, url, send, (file, type) => {
            res.writeHead(200, { 'Content-Type': type, 'Content-Length': fs.statSync(file).size, 'Cache-Control': 'no-store' });
            fs.createReadStream(file).pipe(res);
          }, admin);
        }
        for (const [method, re, fn, remoteOk] of routes) {
          const m = re.exec(sub);
          if (!m) continue;
          if (req.method !== method && !(method === 'GET' && req.method === 'HEAD')) continue;
          if (!(await allowed(req, url, !!remoteOk))) throw new HttpError(isLocal(req) ? 403 : 401, 'not allowed');
          const body = ['POST', 'PUT'].includes(req.method) ? await readBody(req) : {};
          const decoded = m.map((x, i) => (i ? decodeURIComponent(x) : x));
          return send(res, 200, await fn(decoded, body, { url, req }));
        }
        throw new HttpError(404, `no such endpoint: ${req.method} ${sub}`);
      }
      if (p.startsWith('/artwork/') && ['GET', 'HEAD'].includes(req.method)) {
        if (!(await allowed(req, url, true))) throw new HttpError(401, 'not allowed');
        const parts = p.slice('/artwork/'.length).split('/').map(decodeURIComponent);
        const hit = parts.length >= 2 && parts.length <= 3 ? fileFor(parts) : null;
        if (!hit) throw new HttpError(404, 'no published artwork here');
        return sendFile(req, res, hit);
      }
      throw new HttpError(404, 'not found');
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) log.error(`${req.method} ${p}`, e.stack || e.message);
      if (!res.headersSent) send(res, status, { error: e.message || 'server error' });
      else res.destroy();
    }
  });
}
