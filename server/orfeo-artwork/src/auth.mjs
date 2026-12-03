// Who may call us. Localhost (the brain, artworkctl) needs nothing. Anyone else (the app through Tailscale
// Funnel) sends Subsonic credentials, checked against Navidrome's own ping and cached for 30 minutes.
import { config } from './config.mjs';

const cache = new Map();
const TTL = 30 * 60_000;

/** Funnel forwards from 127.0.0.1 too, so a forwarded-for header means "remote" even on loopback. */
export function isLocal(req) {
  const a = req.socket.remoteAddress || '';
  const loop = a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
  return loop && !req.headers['x-forwarded-for'] && !req.headers['tailscale-user-login'];
}

export async function subsonicOk(params) {
  const u = params.get('u');
  if (!u || !(params.get('t') && params.get('s') || params.get('p'))) return false;
  const key = [u, params.get('t'), params.get('s'), params.get('p')].join('|');
  const hit = cache.get(key);
  if (hit && hit > Date.now()) return true;
  const q = new URLSearchParams({ u, v: '1.16.1', c: 'orfeo-artwork', f: 'json' });
  for (const k of ['t', 's', 'p']) if (params.get(k)) q.set(k, params.get(k));
  try {
    const res = await fetch(`${config.navidromeUrl}/rest/ping.view?${q}`, { signal: AbortSignal.timeout(8000) });
    const body = await res.json();
    if (body?.['subsonic-response']?.status === 'ok') {
      cache.set(key, Date.now() + TTL);
      if (cache.size > 200) cache.delete(cache.keys().next().value);
      return true;
    }
  } catch {}
  return false;
}
