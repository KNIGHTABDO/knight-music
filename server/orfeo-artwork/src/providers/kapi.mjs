// Runs one kapi job and returns its files, or throws a ProviderError with kapi's own error class.
import fs from 'node:fs';
import { config } from '../config.mjs';
import { kapi } from '../browser.mjs';
import { ProviderError } from '../classify.mjs';

export function kapiAccounts() {
  try {
    return [...fs.readFileSync(config.kapiAccounts, 'utf8').matchAll(/^\s*email\s*=\s*"([^"]+)"/gm)].map((m) => m[1]);
  } catch { return []; }
}

/** Google accounts in the order we use them: the configured ones first, then every other kapi account. */
export function googleAccounts() {
  const all = kapiAccounts();
  return [...new Set([...config.googleAccounts, ...all])];
}

function parse(stdout) {
  const i = stdout.indexOf('{');
  try { return JSON.parse(stdout.slice(i)); } catch { throw new ProviderError('indeterminate', 'kapi printed no JSON'); }
}

export async function kapiGen({ model, prompt, account, files = [], params = {}, outDir, waitS = 300, requestId, signal }) {
  const args = ['gen', '--model', model, '--out', outDir, '--wait-s', String(waitS)];
  if (account) args.push('--account', account);
  if (requestId) args.push('--request-id', requestId);
  for (const f of files) args.push('--file', f);
  for (const [k, v] of Object.entries(params)) args.push('--param', `${k}=${v}`);
  args.push(prompt);
  let res;
  try {
    res = parse(await kapi(args, { timeoutMs: (waitS + 60) * 1000, signal }));
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    const out = e.stdout ? (() => { try { return parse(e.stdout); } catch { return null; } })() : null;
    if (!out) throw new ProviderError(signal?.aborted ? 'timeout' : 'indeterminate', e.message.slice(0, 300));
    res = out;
  }
  // A job still running after the wait: give it one more wait through `kapi job`.
  if (res.status === 'running' && res.id) {
    res = parse(await kapi(['job', res.id, '--wait-s', String(waitS)], { timeoutMs: (waitS + 60) * 1000, signal }));
  }
  if (res.status !== 'done' || !res.files?.length) {
    const cls = res.error?.class || (res.status === 'running' ? 'timeout' : 'unknown');
    throw new ProviderError(cls, res.error?.message || `kapi status ${res.status}`, { credits: res.credits });
  }
  return { files: res.files.map((f) => f.path), credits: res.credits ?? null, kapiJob: res.id };
}
