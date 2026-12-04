// The zero-slop critic. Two parts:
//  1. numbers: is anything moving, is the loop seam invisible, did the picture drift away from the cover?
//  2. Knight's eyes: agy watches square.mp4 + tall.mp4 next to cover.jpg and scores it 0-10 on the critic's OWN rules
//     (alive every second, original, fits this album, a fan would love it, no static, no generic effect).
//     He never compares with reference videos: the goal is art made for this album, not a copy of an old loop.
// The numbers catch the obvious failures for free; the eyes catch slop, generic effects and ideas that miss the album.
// The concept log adds a third check: a plan that repeats another album's idea or look is capped.
import { agyTurn, json } from './agy.mjs';
import { grayFrame, ffmpeg } from './media.mjs';
import { NICE } from './gentle.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { logger } from './log.mjs';
import { repeatOf, logText } from './concepts.mjs';
import { HEROES } from './planner.mjs';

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
 * Calibrated on the old Flow loops (only as the motion minimum): Billie Jean 0.60/0.30; Brad Sucks and netBloc
 * ~0.05/0.04; Phase 4 static ~0.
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

/**
 * Tall framing, proved by numbers. `tall` = a w x h grey frame of tall.mp4, `crop` = the same moment of square.mp4
 * centre-cropped to 3:4 at the same size. Pure (tested). The tall must be its own scene: no flat bands above or
 * below, no hard edge where a square was pasted in, and not just the square cropped down the middle.
 */
export function framingProblems(tall, crop, w, h) {
  const p = [], row = (y) => { let s = 0; for (let x = 0; x < w; x++) s += tall[y * w + x]; return s / w; };
  const flat = (y0, y1) => { let s = 0, s2 = 0, n = 0;
    for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) { const v = tall[y * w + x]; s += v; s2 += v * v; n++; }
    return s / n < 16 && Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2)) < 4; };   // a black bar (a plain white sky is fine)
  const band = Math.max(2, Math.round(h * 0.1));
  if (flat(0, band) || flat(h - band, h)) p.push('tall: a black band above or below the picture: extend the scene into the whole 3:4 frame');
  // A square pasted into the tall frame leaves a horizontal step at 1/8 and 7/8 of the height.
  const steps = []; for (let y = 1; y < h; y++) steps.push(Math.abs(row(y) - row(y - 1)));
  const med = [...steps].sort((a, b) => a - b)[steps.length >> 1] || 0;
  const edge = [Math.round(h / 8), Math.round(h * 7 / 8)].some((y) => [y - 1, y, y + 1].some((k) => steps[k - 1] > Math.max(14, med * 5)));
  if (edge) p.push('tall: a hard horizontal edge where the square meets the added space: the tall is a square plus bands');
  if (crop) { let d = 0; for (let i = 0; i < w * h; i++) d += Math.abs(tall[i] - crop[i]);
    if (d / (w * h) < 6) p.push('tall: it is only the square cropped in the middle (title and edges cut): compose a real 3:4 scene'); }
  return p;
}

/** framingProblems() on the first frame of the two videos. */
export async function tallFraming(tallVideo, squareVideo) {
  const w = 54, h = 72, tall = await grayFrame(tallVideo, w, h, 0.5);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orfeo-crop-')), c = path.join(dir, 'crop.png');
  try {
    await ffmpeg(['-ss', '0.5', '-i', squareVideo, '-frames:v', '1', '-vf', 'crop=ih*3/4:ih', c]);
    return framingProblems(tall, await grayFrame(c, w, h), w, h);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const PROMPT = (facts, plan, m, logTxt) => `You are the critic of a fully automated artwork factory. Nobody checks what you pass:
it goes straight onto the listener's lock screen and Now Playing. You protect them from slop and from boring.
In this folder: cover.jpg = the real album cover. square.mp4 and tall.mp4 = the animated loops made from it (1:1 and 3:4,
they repeat forever).
Album: "${facts.name}" by ${facts.artist}${facts.genre ? ` (${facts.genre})` : ''}${facts.year ? `, ${facts.year}` : ''}.
${facts.lyrics ? `Lyrics (excerpt):\n${facts.lyrics}\n` : ''}The concept was: ${plan.concept || plan.idea || '(none)'}
${plan.why ? `Why it fits (the planner's words): ${plan.why}\n` : ''}Measured exactly (trust these numbers): ${Math.round((m.cover || 0) * 100)}% of the frame really changes over the loop,
${Math.round((m.half || 0) * 100)}% changes visibly every half second (the weakest second ${Math.round((m.minHalf || 0) * 100)}%);
loop seam ${m.seam}x a normal step (below 3 the restart is NOT visible, do not report a seam); drift from the cover ${m.drift}.

What other albums already got (the concept log):
${logTxt}

Watch square.mp4 and tall.mp4 to the end, then cover.jpg. Judge on these rules, each one on its own:
1. ALIVE EVERY SECOND: something big clearly moves in every second of the loop. No still stretches, no slow drifting only.
2. NOT JUST THE COVER MOVING: pan, zoom, parallax, breathing, colour shifts, a sway or a faint shimmer alone = fail.
3. ORIGINAL: an idea of its own, not a stock effect pasted on (random sparkles, generic neon lines, a lens flare, the
   same look as an album in the log). A repeat of the log is a fail even if it looks good.
4. FITS THIS ALBUM: the idea grows from something real in this album (a detail of the cover, the title, a lyric, the
   genre, the era, the mood). Swap test: if the same animation would fit any random album equally well, it is generic.
5. A FAN WOULD LOVE IT: beautiful, surprising, they would screenshot it or show it to a friend.
6. CLEAN: no warped or doubled text or logos, faces that melt or change, smears, hard mask edges, black bars, empty
   borders.
7. THE TALL IS ITS OWN SCENE (look at tall.mp4 alone): a full-frame 3:4 composition with the subject big and centred
   and the world extended above and below (sky, floor, reflection), with the hero motion using that space. Fail it
   (tall_framing true) for: bands above or below, a square pasted in the middle, a plain centre crop of the square,
   or text or a logo cut off at an edge.
Score: 0-3 dead or broken or just the cover moving; 4-5 alive but generic, off-album or a repeat; 6 good but safe;
7-8 alive every second, original, clearly about this album, clean; 9-10 a fan would screenshot it.

Reply with only JSON:
{"score": 0-10, "ok": true or false, "just_cover_moving": true or false, "generic_effect": true or false,
 "off_album": true or false, "repeat": true or false, "tall_framing": true or false,
 "problems": ["each concrete problem, where and when"], "good": ["what works"],
 "fix": "concrete instructions for the next plan; if the idea itself is weak, say so and say why"}`;

/** Score caps from the verdict flags, the numbers and the concept log. Pure (tested). */
export function judge(verdict, { hard = [], dead = false, repeat = null, passScore = 7 } = {}) {
  let score = Math.max(0, Math.min(10, Number(verdict.score) || 0));
  const flags = ['just_cover_moving', 'generic_effect', 'off_album', 'repeat', 'tall_framing'].filter((f) => verdict[f] === true);
  if (repeat && !flags.includes('repeat')) flags.push('repeat');
  if (dead) flags.push('dead');
  if (flags.includes('just_cover_moving')) score = Math.min(score, 3);
  if (flags.some((f) => ['generic_effect', 'off_album', 'repeat'].includes(f))) score = Math.min(score, 5);
  if (flags.includes('tall_framing')) score = Math.min(score, 6);
  if (hard.length) score -= 2;
  if (dead) score = Math.min(score, 3);
  score = Math.max(0, score);
  const problems = [...(repeat ? [`repeats another album: ${repeat.why}`] : []), ...hard,
    ...(Array.isArray(verdict.problems) ? verdict.problems.map(String) : [])].slice(0, 12);
  return { score, ok: score >= passScore && !hard.length && !repeat, flags, problems };
}

/**
 * Judges one render (square and tall). Returns {score, ok, flags, problems, good, fix, metrics}. The numbers are a
 * hard gate: a loop where too little of the frame lives scores 3 at most, whatever agy says. If agy fails, the numbers
 * decide (passScore when they find nothing, else 3) so a broken critic never blocks the queue. `log` = queue.concepts().
 */
export async function critique(dir, cover, facts, plan, { signal, passScore = 7, log: conceptLog = [] } = {}) {
  const video = path.join(dir, 'square.mp4'), tallVideo = path.join(dir, 'tall.mp4');
  const m = await metrics(video, cover);
  const hard = numberProblems(m);
  if (fs.existsSync(tallVideo)) {
    const t = await metrics(tallVideo, cover).catch(() => null);
    if (t) { m.tall = { cover: t.cover, half: t.half, minHalf: t.minHalf, seam: t.seam };
      for (const p of numberProblems(t)) if (/frame|motion|second|seam/.test(p)) hard.push(`tall: ${p}`); }
    hard.push(...await tallFraming(tallVideo, video).catch((e) => { log.warn('tall framing check failed', e.message); return []; }));
  }
  const dead = hard.some((p) => /really changes|visible motion|nearly frozen|still picture/.test(p));
  const repeat = repeatOf({ ...plan, albumId: plan.albumId ?? facts.id }, conceptLog.filter((c) => c.id !== plan.conceptId), HEROES);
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
      verdict = json(await agyTurn(PROMPT(facts, plan, m, logText(conceptLog, facts.id, 20)), { files, signal }));
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  } catch (e) {
    if (signal?.aborted) throw e;
    log.warn('agy critic failed; the numbers decide', e.message);
    verdict = { score: hard.length ? 3 : passScore, problems: [], fix: '', note: `critic unavailable: ${e.message.slice(0, 120)}` };
  }
  const j = judge(verdict, { hard, dead, repeat, passScore });
  const out = { ...j, good: Array.isArray(verdict.good) ? verdict.good.map(String).slice(0, 6) : [], fix: String(verdict.fix || ''),
    metrics: m, ...(verdict.note ? { note: verdict.note } : {}) };
  log.info(`score ${out.score} ok=${out.ok} ${out.flags.join(',')}`, out.problems.slice(0, 3).join(' | '));
  return out;
}

/** The critique as plain text for the director's revision. */
export function critiqueText(c) {
  return [`Score ${c.score}/10.`, c.flags?.length ? `Flags: ${c.flags.join(', ')}` : '', c.problems.length ? `Problems:\n- ${c.problems.join('\n- ')}` : '',
    c.good.length ? `What works: ${c.good.join('; ')}` : '', c.fix ? `Fix: ${c.fix}` : ''].filter(Boolean).join('\n');
}
