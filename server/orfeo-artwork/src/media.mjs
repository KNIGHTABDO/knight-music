// ffmpeg/ffprobe helpers. Every call is niced (nice 19 + idle IO) and capped to 2 threads: the laptop comes first.
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { NICE } from './gentle.mjs';

const run = promisify(execFile);

export async function ffmpeg(args, { signal, timeoutMs = 600_000 } = {}) {
  const [cmd, ...pre] = NICE;
  const { stderr } = await run(cmd, [...pre, 'ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-threads', '2', ...args],
    { signal, timeout: timeoutMs, maxBuffer: 4 << 20 });
  return stderr;
}

/** Starts ffmpeg reading from stdin (the renderer pipes frames into it). */
export function ffmpegPipe(args) {
  const [cmd, ...pre] = NICE;
  const p = spawn(cmd, [...pre, 'ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-threads', '2', ...args],
    { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
  p.done = new Promise((resolve, reject) => p.on('close', (c) => (c === 0 ? resolve() : reject(new Error(`ffmpeg exit ${c}: ${err.trim()}`)))));
  return p;
}

export async function probe(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height',
    '-of', 'json', file], { timeout: 30_000 });
  const j = JSON.parse(stdout);
  const v = j.streams?.find((s) => s.codec_type === 'video') || {};
  return { duration: Number(j.format?.duration) || 0, width: v.width || 0, height: v.height || 0 };
}

/** The reference cover as a 1024 px JPEG. Works for image files and for art embedded in a track. */
export async function referenceCover(source, outFile, signal) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await ffmpeg(['-i', source, '-map', '0:v:0', '-frames:v', '1', '-vf', "scale='min(1024,iw)':-2", '-q:v', '3', outFile], { signal });
  if (!fs.existsSync(outFile) || fs.statSync(outFile).size < 1000) throw new Error('could not read the cover image');
  return outFile;
}

/** Five colours of the cover (a 3x3 thumbnail, sorted dark to light, as #rrggbb). */
export async function palette(image) {
  const [cmd, ...pre] = NICE;
  const { stdout } = await run(cmd, [...pre, 'ffmpeg', '-v', 'error', '-i', image, '-vf', 'scale=3:3:flags=area', '-f', 'rawvideo',
    '-pix_fmt', 'rgb24', '-'], { encoding: 'buffer', timeout: 30_000 });
  const cols = [];
  for (let i = 0; i + 2 < stdout.length; i += 3) cols.push([stdout[i], stdout[i + 1], stdout[i + 2]]);
  const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const sat = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b);
  cols.sort((a, b) => lum(a) - lum(b));
  const pick = [cols[0], cols[Math.floor(cols.length / 2)], cols[cols.length - 1],
    [...cols].sort((a, b) => sat(b) - sat(a))[0], cols[1] || cols[0]];
  return pick.map((c) => '#' + c.map((x) => x.toString(16).padStart(2, '0')).join(''));
}

/** Mean brightness 0..255 of a picture (the review rejects black or blank renders). */
export async function meanLuma(image) {
  const [cmd, ...pre] = NICE;
  const { stdout } = await run(cmd, [...pre, 'ffmpeg', '-v', 'error', '-i', image, '-vf', 'scale=16:16,format=gray', '-f', 'rawvideo', '-'],
    { encoding: 'buffer', timeout: 30_000 });
  let sum = 0, min = 255, max = 0;
  for (const b of stdout) { sum += b; min = Math.min(min, b); max = Math.max(max, b); }
  return { mean: sum / (stdout.length || 1), range: max - min };
}
