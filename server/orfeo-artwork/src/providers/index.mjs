// The provider ladder. A layer climbs down: the plan's preferred provider first, then the others that can make
// its kind, with every usable account of each, and the code rung last (it always works). The failure class
// decides each next move (src/classify.mjs).
import { config } from '../config.mjs';
import { classify } from '../classify.mjs';
import { logger } from '../log.mjs';
import geminiApp from './gemini-app.mjs';
import aistudioVideo from './aistudio-video.mjs';
import flow from './flow.mjs';
import chatgpt from './chatgpt.mjs';
import aistudioImage from './aistudio-image.mjs';
import code from './code.mjs';

const log = logger('ladder');
export const PROVIDERS = [geminiApp, aistudioVideo, flow, aistudioImage, chatgpt, code];   // ladder order; chatgpt is experimental
export const PROVIDER_NAMES = PROVIDERS.map((p) => p.name);

// Plan names (contract) -> our providers.
const ALIASES = { 'gemini-app': ['gemini-app'], flow: ['flow'], chatgpt: ['chatgpt'],
  aistudio: ['aistudio-video', 'aistudio-image'], code: ['code'] };

export function ladderFor(kind, preferred) {
  const able = PROVIDERS.filter((p) => p.kinds.includes(kind) && (p.name !== 'chatgpt' || config.chatgpt));
  const first = (ALIASES[preferred] || []).map((n) => able.find((p) => p.name === n)).filter(Boolean);
  const rest = able.filter((p) => !first.includes(p) && p !== code);
  return [...first.filter((p) => p !== code), ...rest, code];
}

/** A policy refusal is never resent as is: drop the reference image, names and quoted text. */
export function safePrompt(prompt) {
  const cleaned = String(prompt).replace(/["“”'‘’][^"“”'‘’]{0,80}["“”'‘’]/g, '').replace(/\bby(\s+[A-Z][\w.&']*)+/g, '')
    .replace(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+\b/g, '').replace(/\s{2,}/g, ' ').trim();
  return `${cleaned}. Abstract and atmospheric, no people, no faces, no text, no logos.`;
}

/**
 * Makes one layer. Returns {file, provider, account, prompt}. `deadline` is the per-try watchdog in ms;
 * `signal` is the job's own abort (shutdown). Throws only when the job itself is aborted.
 */
export async function makeLayer({ queue, health, jobId, layer, reference, outFile, tall = false, signal, deadline }) {
  let blocked = false;   // a policy block moves on to the next provider with a safer prompt; never retries the same one
  for (const p of ladderFor(layer.kind, layer.provider)) {
    // The tall stage must be a real picture: a code stand-in is an opaque cover drawn over every effect.
    if (p === code && layer.stage) break;
    if (p !== code && !health.providerUp(p.name)) continue;
    let leaveProvider = false;
    for (const account of p.accounts()) {
      if (leaveProvider) break;
      if (account && !health.accountReady(p.name, account)) continue;
      let prompt = blocked ? safePrompt(layer.prompt || '') : layer.prompt || '', ref = blocked ? null : reference, tries = 0;
      for (;;) {
        if (signal?.aborted) throw signal.reason ?? new Error('aborted');
        const s = AbortSignal.any([AbortSignal.timeout(deadline), ...(signal ? [signal] : [])]);
        try {
          const r = await p.make({ prompt, reference: ref, account, outFile, signal: s, queue, layer, tall });
          health.success(p.name, account);
          if (p !== code) queue.event(jobId, 'info', `layer ${layer.id}: ${p.name}${account ? ' (' + account + ')' : ''} ok`);
          return { ...r, provider: p.name, account, prompt };
        } catch (e) {
          if (signal?.aborted) throw e;
          const cls = s.aborted ? 'timeout' : classify(e);
          const rule = health.failure(p.name, account, cls, e.message);
          queue.event(jobId, 'warn', `layer ${layer.id}: ${p.name}${account ? ' (' + account + ')' : ''} ${cls}: ${String(e.message).slice(0, 160)}`);
          log.warn(`${p.name} ${cls}`, String(e.message).slice(0, 200));
          if (rule.rewrite) { blocked = true; leaveProvider = true; break; }
          if (rule.retrySame && tries < 1 && p.retries !== 0) { tries++; continue; }
          if (!rule.nextAccount || rule.rewrite) leaveProvider = true;
          break;
        }
      }
    }
  }
  throw new Error('no rung could make the layer');   // only a stage gets here: it has no code rung
}
