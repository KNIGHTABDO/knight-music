#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
// Small CLI over the local API. artworkctl status | album <id> | queue <id>… [--note "…"] | redo <id> "<note>"
//   | use <albumId> <jobId> | jobs [state] | job <id> | plan <albumId> | events [jobId] | settings [key=value…]
//   | review <jobId> ok|no ["reason"]
import { config } from '../src/config.mjs';

const BASE = process.env.ORFEO_ARTWORK_URL || `http://127.0.0.1:${config.port}/artwork/v1`;
const [cmd = 'status', ...args] = process.argv.slice(2);

async function call(method, p, body) {
  const res = await fetch(BASE + p, { method, headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) { console.error(`error ${res.status}: ${out.error || res.statusText}`); process.exit(1); }
  return out;
}

function flag(name) {
  const i = args.indexOf(name);
  if (i < 0) return null;
  const v = args[i + 1]; args.splice(i, 2); return v;
}

const enc = encodeURIComponent;
let out;
switch (cmd) {
  case 'status': out = await call('GET', '/status'); break;
  case 'album': out = await call('GET', `/albums/${enc(args[0])}`); break;
  case 'queue': { const note = flag('--note'); out = await call('POST', '/jobs', { albumIds: args, note, priority: 'high', source: 'cli' }); break; }
  case 'redo': out = await call('POST', `/albums/${enc(args[0])}/redo`, { note: args[1] || null, source: 'cli' }); break;
  case 'use': out = await call('POST', `/albums/${enc(args[0])}/use`, { jobId: args[1] }); break;
  case 'jobs': out = await call('GET', `/jobs${args[0] ? '?state=' + enc(args[0]) : ''}`); break;
  case 'job': out = await call('GET', `/jobs/${enc(args[0])}`); break;
  case 'plan': out = await call('POST', '/plan', { albumId: args[0], note: args[1] || null }); break;
  case 'events': out = await call('GET', `/events${args[0] ? '?jobId=' + enc(args[0]) : ''}`); break;
  case 'pair': out = args[0] ? await call('POST', `/render/pair/approve?code=${enc(args[0])}`) : await call('GET', '/render/pair'); break;
  case 'render': out = await call('GET', '/render/tasks'); break;
  case 'colab': out = await call('GET', `/render/colab${args[0] ? `?log=${enc(args[0])}` : ''}`); break;
  case 'batch': { const note = flag('--note'); out = await call('POST', '/director/batch', { albumIds: args, note, source: 'cli' }); break; }
  case 'review': out = await call('POST', `/jobs/${enc(args[0])}/review`, { ok: args[1] === 'ok', reason: args[2] || null }); break;
  case 'settings':
    if (!args.length) { out = await call('GET', '/settings'); break; }
    out = await call('PUT', '/settings', Object.fromEntries(args.map((kv) => {
      const [k, v] = kv.split('=');
      return [k, v === 'true' ? true : v === 'false' ? false : isNaN(Number(v)) ? v : Number(v)];
    })));
    break;
  default: console.error('commands: status album queue batch redo use jobs job plan events review settings pair render colab [loglines]'); process.exit(2);
}
console.log(JSON.stringify(out, null, 2));
