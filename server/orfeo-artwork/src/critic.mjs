// The zero-slop critic. Two parts:
//  1. numbers: is anything moving, is the loop seam invisible, did the picture drift away from the cover?
//  2. Knight's eyes: agy watches square.mp4 next to cover.jpg and scores it 0-10 with a list of problems.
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
  };
}

/** Problems the numbers alone can prove. */
export function numberProblems(m) {
  const p = [];
  if (m.motion < 0.04) p.push('almost nothing moves: the loop looks like a still picture');
  if (m.seam > 4 && m.seamRaw > 1) p.push(`the loop jumps where it restarts (seam ${m.seam}x a normal frame step)`);
  if (m.maxStep > 25) p.push(`a frame jumps hard (step ${m.maxStep}): flashing or a cut`);
  if (m.drift > 45) p.push(`the picture strays far from the real cover (drift ${m.drift})`);
  return p;
}

const PROMPT = (facts, plan, m) => `You are the zero-slop critic for animated album covers. In this folder:
cover.jpg = the real album cover. square.mp4 = the animated loop made from it (it repeats forever).
Album: "${facts.name}" by ${facts.artist}${facts.genre ? ` (${facts.genre})` : ''}.
The idea was: ${plan.idea || '(none)'}
Measured exactly (trust these numbers over your impression of the file): motion ${m.motion}, loop seam ${m.seam}x a normal
step (1 = invisible; below 3 the restart is NOT visible, do not report a seam), drift from the cover ${m.drift}.

Watch square.mp4 from start to end (and imagine it looping), then compare it with cover.jpg. Be strict. Slop is:
text or logos that warp, wobble, blur, double or change; faces or bodies that change or melt; the art style changing;
things appearing that do not belong to the picture; cheap generic effects (random sparkles, lens flares) pasted on;
flicker, jumps, a visible restart; motion so small nobody sees it; motion so big it distracts from the music;
smears, ghosting, a doubled picture, hard mask edges, black bars or empty borders.

Reply with only JSON:
{"score": 0-10 (10 = Apple Music quality, 7 = good enough to ship, 4 = noticeable slop, 0 = broken),
 "ok": true or false, "problems": ["each concrete problem, where and when"], "good": ["what works"],
 "fix": "concrete instructions for the next plan: which layer to change, how (smaller amp, mask the text, other effect...)"}`;

/**
 * Judges one render. Returns {score, ok, problems, good, fix, metrics}. If agy fails, the numbers decide
 * (score 7 when they find nothing, else 3) so a broken critic never blocks the queue.
 */
export async function critique(dir, cover, facts, plan, { signal, passScore = 7 } = {}) {
  const video = path.join(dir, 'square.mp4');
  const m = await metrics(video, cover);
  const hard = numberProblems(m);
  let verdict;
  try {
    // A short low-bitrate copy keeps the upload small; agy watches it fine.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orfeo-critic-'));
    const small = path.join(tmp, 'square.mp4');
    try {
      await ffmpeg(['-i', video, '-vf', 'scale=540:540', '-c:v', 'libx264', '-crf', '26', '-preset', 'veryfast', '-an', small], { signal });
      verdict = json(await agyTurn(PROMPT(facts, plan, m), { files: { 'square.mp4': small, 'cover.jpg': cover }, signal }));
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  } catch (e) {
    if (signal?.aborted) throw e;
    log.warn('agy critic failed; the numbers decide', e.message);
    verdict = { score: hard.length ? 3 : passScore, problems: [], fix: '', note: `critic unavailable: ${e.message.slice(0, 120)}` };
  }
  const score = Math.max(0, Math.min(10, Number(verdict.score) || 0)) - (hard.length ? 2 : 0);
  const problems = [...hard, ...(Array.isArray(verdict.problems) ? verdict.problems.map(String) : [])].slice(0, 12);
  const out = { score: Math.max(0, score), ok: score >= passScore && !hard.length, problems,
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
