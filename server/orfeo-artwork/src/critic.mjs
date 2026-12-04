// The zero-slop critic. Two parts:
//  1. numbers: is anything moving, is the loop seam invisible, did the picture drift away from the cover?
//  2. Knight's eyes: agy watches square.mp4 + tall.mp4 next to cover.jpg and the BAR loops and scores it 0-10.
// The numbers catch the obvious failures for free; the eyes catch slop (warped text, redrawn faces, cheap effects).
import { agyTurn, json } from './agy.mjs';
import { grayFrame, ffmpeg } from './media.mjs';
import { NICE } from './gentle.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { logger } from './log.mjs';

const run = promisify(execFile);
const log = logger('critic');
const N = 48;   // frames are compared as 48x48 greys: cheap and enough for motion and seams

/** All frames of a video as N x N grey buffers. */
async function frames(video) {
  const [cmd, ...pre] = NICE;
  const { stdout } = await run(cmd, [...pre, 'ffmpeg', '-v', 'error', '-i', video, '-vf', `scale=${N}:${N}:flags=area,format=gray`,
    '-f', 'rawvideo', '-'], { encoding: 'buffer', timeout: 120_000, maxBuffer: 64 << 20 });
  const out = [];
  for (let i = 0; i + N * N <= stdout.length; i += N * N) out.push(stdout.subarray(i, i + N * N));
  return out;
}

const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };

/**
 * motion: mean change between frames (0..255; ~0.05 is "frozen"), seam: change from the last frame to the first
 * relative to a normal step (1 = invisible, >3 = a visible jump), drift: mean distance of frames from the still
 * cover (high = the picture was redrawn or covered).
 */
export async function metrics(video, cover) {
  const f = await frames(video);
  if (f.length < 4) throw new Error('the video has too few frames');
  const steps = [];
  for (let i = 1; i < f.length; i++) steps.push(diff(f[i], f[i - 1]));
  const sorted = [...steps].sort((a, b) => a - b);
  // Compare the seam with a busy step (90th percentile), not the median: on near-still covers the encoder's
  // quality wobble makes single steps ~5x the median, and that noise must not read as a loop jump.
  const busy = sorted[Math.floor(sorted.length * 0.9)];
  const seam = diff(f[f.length - 1], f[0]);
  const c = await grayFrame(cover, N, N);
  let drift = 0, span = 0;
  for (let i = 0; i < f.length; i += Math.max(1, Math.floor(f.length / 12))) { drift += diff(f[i], c); span++; }
  return {
    frames: f.length,
    motion: +(steps.reduce((a, b) => a + b, 0) / steps.length).toFixed(3),
    seam: +(seam / Math.max(busy, 0.05)).toFixed(2),
    seamRaw: +seam.toFixed(2),
    maxStep: +sorted[sorted.length - 1].toFixed(2),
    drift: +(drift / span).toFixed(2),
    ...alive(f),
  };
}

/**
 * How much of the picture really lives. cover: share of cells whose brightness swings > 32 over the loop.
 * half: mean share of cells that changed > 10 against half a second earlier. minHalf: the same, for the
 * weakest second (every second must be alive). A global color breathe fools low thresholds; these do not.
 * Calibrated on the BAR loops: Billie Jean 0.60/0.30; Brad Sucks and netBloc ~0.05/0.04; Phase 4 static ~0.
 */
export function alive(f, fps = 30) {
  const n = f[0].length, lag = Math.round(fps / 2);
  let c32 = 0;
  for (let i = 0; i < n; i++) {
    let lo = 255, hi = 0;
    for (const x of f) { if (x[i] < lo) lo = x[i]; if (x[i] > hi) hi = x[i]; }
    if (hi - lo > 32) c32++;
  }
  const changed = j => { let c = 0; for (let i = 0; i < n; i++) if (Math.abs(f[j][i] - f[j - lag][i]) > 10) c++; return c / n; };
  let acc = 0, k = 0, min = 1;
  for (let j = lag; j < f.length; j += 5) { acc += changed(j); k++; }
  for (let j = lag; j + fps <= f.length; j += fps / 3) {
    let w = 0, m = 0;
    for (let q = j; q < j + fps; q += 5) { w += changed(q); m++; }
    if (m) min = Math.min(min, w / m);
  }
  return { cover: +(c32 / n).toFixed(3), half: +(k ? acc / k : 0).toFixed(3), minHalf: +min.toFixed(3) };
}

/** The bar: a big share of the frame must visibly change, all the time. Far above "the cover moving". */
export const ALIVE = { cover: 0.20, half: 0.10, minHalf: 0.03 };

/** Problems the numbers alone can prove. */
export function numberProblems(m) {
  const p = [];
  if (m.motion < 0.04) p.push('almost nothing moves: the loop looks like a still picture');
  if (m.cover != null && m.cover < ALIVE.cover)
    p.push(`only ${Math.round(m.cover * 100)}% of the frame really changes (need ${ALIVE.cover * 100}%): it is just the cover moving`);
  if (m.half != null && m.half < ALIVE.half)
    p.push(`too little visible motion each half second (${m.half}, need ${ALIVE.half}): add a big hero element that moves all the time`);
  if (m.minHalf != null && m.minHalf < ALIVE.minHalf)
    p.push(`some seconds are nearly frozen (weakest second ${m.minHalf}, need ${ALIVE.minHalf})`);
  if (m.seam > 4 && m.seamRaw > 1) p.push(`the loop jumps where it restarts (seam ${m.seam}x a normal frame step)`);
  if (m.maxStep > 25) p.push(`a frame jumps hard (step ${m.maxStep}): flashing or a cut`);
  if (m.drift > 45) p.push(`the picture strays far from the real cover (drift ${m.drift})`);
  return p;
}

const BAR = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'director', 'bar');

const PROMPT = (facts, plan, m, bars) => `You are the strictest critic of animated album covers in the world. In this folder:
cover.jpg = the real album cover. square.mp4 and tall.mp4 = the animated loops made from it (1:1 and 3:4, they repeat forever).
${bars.map((b) => `${b}`).join(', ')} = THE BAR: reference loops the owner likes. The new loop must be MORE alive and MORE
creative than them, not equal.
Album: "${facts.name}" by ${facts.artist}${facts.genre ? ` (${facts.genre})` : ''}.
The idea was: ${plan.idea || '(none)'}
Measured exactly (trust these numbers): ${Math.round((m.cover || 0) * 100)}% of the frame really changes over the loop,
${Math.round((m.half || 0) * 100)}% changes visibly every half second (the weakest second ${Math.round((m.minHalf || 0) * 100)}%);
loop seam ${m.seam}x a normal step (below 3 the restart is NOT visible, do not report a seam); drift from the cover ${m.drift}.

The owner's words about a failed loop: "all static, no creativity at all, it's just moving something from the image cover,
0/10000". He wants: a bold idea that ADDS something new and big (light, particles, weather, creatures or objects moving,
the scene coming alive), a hero element covering a large part of the frame, clearly moving EVERY second.

Watch square.mp4 and tall.mp4 to the end, then the BAR loops, then cover.jpg. Score harshly:
- 0-3: a viewer could say "it's just the cover moving": pan, zoom, parallax, breathing, color shifts, a small sway, a faint
  shimmer, tiny particles, or anything subtle or static. Also broken: flicker, a visible restart, warped text or faces.
- 4-6: something new is added, but it is small, weak, generic (random sparkles pasted on), or only alive part of the time.
- 7-8: a bold idea that fits the album, a big hero element alive every second, clean, at least as good as the BAR.
- 9-10: clearly better than the BAR: surprising, beautiful, the whole scene comes alive, a fan would screenshot it.
Also slop at any level: warped or doubled text or logos, faces that melt or change, smears, hard mask edges, black bars,
empty borders, the tall version looking like a stretched or cropped square with bands.

Reply with only JSON:
{"score": 0-10, "ok": true or false, "just_cover_moving": true or false,
 "problems": ["each concrete problem, where and when"], "good": ["what works"],
 "fix": "concrete instructions for the next plan: which BIG new element to add or change, where, how fast"}`;

/**
 * Judges one render (square and tall). Returns {score, ok, problems, good, fix, metrics}. The numbers are a hard gate:
 * a loop where too little of the frame lives scores 3 at most, whatever agy says. If agy fails, the numbers decide
 * (passScore when they find nothing, else 3) so a broken critic never blocks the queue.
 */
export async function critique(dir, cover, facts, plan, { signal, passScore = 7 } = {}) {
  const video = path.join(dir, 'square.mp4'), tallVideo = path.join(dir, 'tall.mp4');
  const m = await metrics(video, cover);
  const hard = numberProblems(m);
  if (fs.existsSync(tallVideo)) {
    const t = await metrics(tallVideo, cover).catch(() => null);
    if (t) { m.tall = { cover: t.cover, half: t.half, minHalf: t.minHalf, seam: t.seam };
      for (const p of numberProblems(t)) if (/frame|motion|second|seam/.test(p)) hard.push(`tall: ${p}`); }
  }
  const dead = hard.some((p) => /really changes|visible motion|nearly frozen|still picture/.test(p));
  let verdict;
  try {
    // Short low-bitrate copies keep the upload small; agy watches them fine.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orfeo-critic-'));
    try {
      const files = { 'cover.jpg': cover };
      const small = path.join(tmp, 'square.mp4');
      await ffmpeg(['-i', video, '-vf', 'scale=540:540', '-c:v', 'libx264', '-crf', '26', '-preset', 'veryfast', '-an', small], { signal });
      files['square.mp4'] = small;
      if (fs.existsSync(tallVideo)) {
        const st = path.join(tmp, 'tall.mp4');
        await ffmpeg(['-i', tallVideo, '-vf', 'scale=540:720', '-c:v', 'libx264', '-crf', '26', '-preset', 'veryfast', '-an', st], { signal });
        files['tall.mp4'] = st;
      }
      const bars = fs.existsSync(BAR) ? fs.readdirSync(BAR).filter((f) => f.endsWith('.mp4')) : [];
      for (const b of bars) files[`bar-${b}`] = path.join(BAR, b);
      verdict = json(await agyTurn(PROMPT(facts, plan, m, bars.map((b) => `bar-${b}`)), { files, signal }));
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  } catch (e) {
    if (signal?.aborted) throw e;
    log.warn('agy critic failed; the numbers decide', e.message);
    verdict = { score: hard.length ? 3 : passScore, problems: [], fix: '', note: `critic unavailable: ${e.message.slice(0, 120)}` };
  }
  let score = Math.max(0, Math.min(10, Number(verdict.score) || 0));
  if (verdict.just_cover_moving === true) score = Math.min(score, 3);
  if (hard.length) score -= 2;
  if (dead) score = Math.min(score, 3);
  score = Math.max(0, score);
  const problems = [...hard, ...(Array.isArray(verdict.problems) ? verdict.problems.map(String) : [])].slice(0, 12);
  const out = { score, ok: score >= passScore && !hard.length, problems,
    good: Array.isArray(verdict.good) ? verdict.good.map(String).slice(0, 6) : [], fix: String(verdict.fix || ''),
    metrics: m, ...(verdict.note ? { note: verdict.note } : {}) };
  log.info(`score ${out.score} ok=${out.ok}`, problems.slice(0, 3).join(' | '));
  return out;
}

/** The critique as plain text for the director's revision. */
export function critiqueText(c) {
  return [`Score ${c.score}/10.`, c.problems.length ? `Problems:\n- ${c.problems.join('\n- ')}` : '',
    c.good.length ? `What works: ${c.good.join('; ')}` : '', c.fix ? `Fix: ${c.fix}` : ''].filter(Boolean).join('\n');
}
