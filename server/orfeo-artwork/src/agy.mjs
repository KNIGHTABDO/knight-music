// Knight's eyes and pen: one agy turn (Gemini, the same model as the brain) in a scratch folder holding the
// files he must look at (cover, rendered video). Returns the reply text; json() pulls the JSON out of it.
// agy is free (Antigravity), so the director and the critic never touch the paid Gemini API.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from './config.mjs';
import { NICE } from './gentle.mjs';
import { logger } from './log.mjs';

const log = logger('agy');

/** files: {name: absolutePath} copied into the scratch folder. Throws on timeout or an empty reply. */
export async function agyTurn(prompt, { files = {}, timeoutMs = config.agyTimeoutMinutes * 60_000, signal } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orfeo-agy-'));
  try {
    for (const [name, src] of Object.entries(files)) fs.copyFileSync(src, path.join(dir, name));
    const [cmd, ...pre] = NICE;
    const args = [...pre, config.agy, '-p', prompt, '--model', config.agyModel, '--dangerously-skip-permissions',
      '--print-timeout', `${Math.round(timeoutMs / 1000) - 10}s`];
    const t0 = Date.now();
    const text = await new Promise((resolve, reject) => {
      const p = spawn(cmd, args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', err = '';
      p.stdout.on('data', (d) => { out += d; });
      p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
      const kill = () => p.kill('SIGTERM');
      const timer = setTimeout(kill, timeoutMs);
      signal?.addEventListener('abort', kill, { once: true });
      p.on('close', (code) => {
        clearTimeout(timer); signal?.removeEventListener('abort', kill);
        if (code === 0 && out.trim()) resolve(out.trim());
        else reject(new Error(`agy exit ${code}: ${(err || out).trim().slice(-300)}`));
      });
    });
    log.info(`turn ok in ${Math.round((Date.now() - t0) / 1000)} s`);
    return text;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The largest JSON object or array in a reply (models wrap it in prose or ``` fences). */
export function json(text) {
  const s = String(text).replace(/```(?:json)?/g, '');
  let best = null, bestLen = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '{' && s[i] !== '[') continue;
    let depth = 0, inStr = false, esc = false;
    for (let j = i; j < s.length; j++) {
      const c = s[j];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{' || c === '[') depth++;
      else if ((c === '}' || c === ']') && --depth === 0) {
        if (j + 1 - i > bestLen) { try { best = JSON.parse(s.slice(i, j + 1)); bestLen = j + 1 - i; } catch {} }
        break;
      }
    }
  }
  if (best === null) throw new Error('the reply had no JSON');
  return best;
}
