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
  try {
    await ffmpeg(['-i', source, '-map', '0:v:0', '-frames:v', '1', '-vf', "scale='min(1024,iw)':-2", '-q:v', '3', outFile], { signal });
  } catch (e) {
    // ffmpeg can't decode animated WebP (VP8X + ANIM); Pillow can. Take the first frame.
    if (signal?.aborted || !/\.webp$/i.test(String(source))) throw e;
    await run('python3', ['-c', 'import sys;from PIL import Image;im=Image.open(sys.argv[1]);im.seek(0);im=im.convert("RGB");' +
      'im.thumbnail((1024,1024));im.save(sys.argv[2],"JPEG",quality=92)', source, outFile], { timeout: 60_000 });
  }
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

/** Grayscale raw pixels of one frame (image or video at `at` seconds), scaled to w x h. */
export async function grayFrame(file, w, h, at = 0) {
  const [cmd, ...pre] = NICE;
  const seek = at > 0 ? ['-ss', String(at)] : [];
  const { stdout } = await run(cmd, [...pre, 'ffmpeg', '-v', 'error', ...seek, '-i', file, '-frames:v', '1',
    '-vf', `scale=${w}:${h}:flags=area,format=gray`, '-f', 'rawvideo', '-'], { encoding: 'buffer', timeout: 60_000 });
  if (stdout.length < w * h) throw new Error(`could not read a frame of ${path.basename(file)}`);
  return stdout;
}

/**
 * Where the cover sits inside a generated video (video models outpaint 16:9 and zoom a little).
 * Brute-force match of a small grey cover against the first frame: every square size and offset.
 * Returns {x, y, w, h} as fractions of the video, plus err = mean abs difference 0..255 (high = redrawn picture).
 */
export async function alignVideo(video, cover) {
  const p = await probe(video);
  const VW = 160, VH = Math.max(16, Math.round(160 * (p.height || 720) / (p.width || 1280)));
  const v = await grayFrame(video, VW, VH, 0.1);
  const CS = 128, c = await grayFrame(cover, CS, CS);
  let best = { err: Infinity };
  const minS = Math.round(Math.min(VW, VH) * 0.6), maxS = Math.round(Math.max(VW, VH) * 1.0);
  for (let s = minS; s <= maxS; s += 2) {
    // Box-sample the cover to s x s once per size.
    const cs = new Float32Array(s * s);
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) cs[j * s + i] = c[Math.floor(j * CS / s) * CS + Math.floor(i * CS / s)];
    for (let oy = Math.min(0, VH - s); oy <= Math.max(0, VH - s); oy += 2) {
      for (let ox = Math.min(0, VW - s); ox <= Math.max(0, VW - s); ox += 2) {
        let sum = 0, n = 0;
        for (let j = 0; j < s; j += 2) {
          const y = oy + j; if (y < 0 || y >= VH) continue;
          for (let i = 0; i < s; i += 2) {
            const x = ox + i; if (x < 0 || x >= VW) continue;
            sum += Math.abs(cs[j * s + i] - v[y * VW + x]); n++;
          }
        }
        // Need most of the cover visible to trust the match.
        if (n < (s / 2) * (s / 2) * 0.6) continue;
        const err = sum / n;
        if (err < best.err) best = { err, x: ox / VW, y: oy / VH, w: s / VW, h: s / VH };
      }
    }
  }
  return best;
}
