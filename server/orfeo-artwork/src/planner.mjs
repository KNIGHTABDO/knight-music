// The built-in planner: a safe, always-working ScenePlan from the cover, its palette and the album BPM.
// Phase 4 (Knight's brain) hands in richer plans through PUT /jobs/<id>/plan; this is the fallback and the
// answer to POST /plan until then.

/** A ScenePlan (contract shape). `facts` from navidrome.albumFacts, `colors` from media.palette. */
export function fallbackPlan(facts, colors = [], note = null) {
  const bpm = facts?.bpm && facts.bpm > 40 && facts.bpm < 220 ? Math.round(facts.bpm) : null;
  const calm = !bpm || bpm < 95;
  const motion = calm ? 'slow drift, gentle breathing light' : 'steady push with a soft pulse on the beat';
  const wish = note ? ` Wish: ${note}.` : '';
  return {
    albumId: facts?.id ?? null,
    idea: `The cover comes alive: ${motion}.${note ? ' ' + note : ''}`,
    layers: [
      { id: 'motion', kind: 'video', provider: 'gemini-app', blend: 'normal', timing: 'loop',
        prompt: 'Animate this exact album cover as a seamless, subtle cinemagraph loop. Keep the composition, colours, '
          + `framing and any text exactly as they are. ${calm ? 'Very slow, calm' : 'Gentle, rhythmic'} movement only: `
          + 'light, air, water, fabric or particles drift a little. No camera cuts, no new objects, no zoom out.' + wish },
      { id: 'light', kind: 'shader', provider: 'code', effect: 'lightSweep', blend: 'screen', timing: 'loop',
        params: { color: colors[2] || '#ffffff', strength: 0.18 } },
      ...(bpm && !calm ? [{ id: 'pulse', kind: 'shader', provider: 'code', effect: 'beatPulse', blend: 'normal', timing: 'beat',
        params: { bpm, strength: 0.012 } }] : []),
      { id: 'dust', kind: 'shader', provider: 'code', effect: 'particles', blend: 'screen', timing: 'loop',
        params: { color: colors[3] || colors[2] || '#ffffff', count: 40 } },
    ],
    motion: { camera: calm ? 'slow push' : 'push', beat: bpm ? `${bpm} BPM` : null },
    loop: 'crossfade 1s',
    keepExact: ['text', 'face', 'logo'],
    palette: colors,
  };
}

// The renderer's built-in effects (render/scene.html EFFECTS, documented in director/LAYERS.md).
export const EFFECTS = ['coverParallax', 'sway', 'ripple', 'caustics', 'rays', 'spotlight', 'lightSweep', 'glow', 'flicker',
  'breathe', 'particles', 'stars', 'rain', 'fog', 'bokeh', 'grain', 'vignette', 'beatPulse'];
export const KINDS = ['plate', 'cutout', 'video', 'still', 'shader', 'code'];
const BLENDS = ['normal', 'screen', 'multiply', 'overlay', 'lighter', 'soft-light', 'color-dodge', 'lighten', 'darken'];
// A code layer may only draw: no clocks, randomness, network or page access (the page also hides them).
const BANNED = /\b(Math\.random|Date|performance|setTimeout|setInterval|requestAnimationFrame|fetch|XMLHttpRequest|WebSocket|import|eval|Function|document|window|globalThis|self|navigator|location|while\s*\(\s*(true|1)\s*\))\b/;

const num = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);

/** A mask in cover fractions, clamped; null when there is none. */
export function normalizeMask(m, where) {
  if (!m || typeof m !== 'object') return null;
  const shape = ['rect', 'ellipse', 'poly'].includes(m.shape) ? m.shape : 'rect';
  const out = { shape, x: num(m.x, -0.5, 1.5, 0), y: num(m.y, -0.5, 1.5, 0), w: num(m.w, 0, 2, 1), h: num(m.h, 0, 2, 1),
    feather: num(m.feather, 0, 0.2, 0) };
  if (m.invert) out.invert = true;
  if (m.rot) out.rot = num(m.rot, -180, 180, 0);
  if (shape === 'poly') {
    if (!Array.isArray(m.points) || m.points.length < 3) throw new Error(`${where}: a poly mask needs 3+ points`);
    out.points = m.points.slice(0, 64).map((p) => [num(p?.[0], -0.5, 1.5, 0), num(p?.[1], -0.5, 1.5, 0)]);
  }
  return out;
}

/** Checks a code layer the way the renderer will compile it. Throws with a reason Knight can act on. */
export function checkCode(code, where) {
  const c = String(code || '');
  if (!c.trim()) throw new Error(`${where}: a code layer needs code`);
  if (c.length > 6000) throw new Error(`${where}: code is longer than 6000 characters`);
  const bad = BANNED.exec(c);
  if (bad) throw new Error(`${where}: code may not use ${bad[1]}`);
  try { new Function('ctx', 't', 'W', 'H', 'loop', 'P', 'rng', 'h', '"use strict";\n' + c); }    // compile only, never run here
  catch (e) { throw new Error(`${where}: code does not compile: ${e.message}`); }
  return c;
}

/** Accepts a plan from outside; fills ids and drops what the renderer can't use. Throws on nonsense. */
export function normalizePlan(plan, albumId) {
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.layers) || !plan.layers.length) {
    throw new Error('a plan needs an idea and at least one layer');
  }
  const seen = new Set();
  const layers = plan.layers.slice(0, 10).map((l, i) => {
    const where = `layer ${i + 1}`;
    if (!KINDS.includes(l?.kind)) throw new Error(`${where}: kind must be one of ${KINDS.join(', ')}`);
    let id = String(l.id || `L${i + 1}`).replace(/[^\w-]/g, '_').slice(0, 40);
    while (seen.has(id)) id += '_';
    seen.add(id);
    const out = { ...l, id, prompt: l.prompt ? String(l.prompt).slice(0, 2000) : '' };
    if (l.kind === 'shader') {
      out.effect = l.effect || 'lightSweep';
      if (!EFFECTS.includes(out.effect)) throw new Error(`${where}: effect must be one of ${EFFECTS.join(', ')}`);
      out.provider = 'code';
    }
    if (l.kind === 'code') { out.code = checkCode(l.code, where); out.provider = 'code'; }
    if (l.blend && !BLENDS.includes(l.blend)) out.blend = 'normal';
    if (l.opacity !== undefined) out.opacity = num(l.opacity, 0, 1, 1);
    if (l.params !== undefined && (typeof l.params !== 'object' || Array.isArray(l.params))) out.params = {};
    const mask = normalizeMask(l.mask, where);
    if (mask) out.mask = mask; else delete out.mask;
    return out;
  });
  const keep = (Array.isArray(plan.keep) ? plan.keep : []).slice(0, 12).map((m, i) => normalizeMask(m, `keep ${i + 1}`)).filter(Boolean)
    // A sharp keep edge shows as a box when the layers under it move; always soften it a little.
    .map((m) => ({ ...m, feather: Math.max(m.feather, 0.02) }));
  const out = { ...plan, albumId, idea: String(plan.idea || '').slice(0, 500), layers, keep };
  if (plan.seconds !== undefined) out.seconds = num(plan.seconds, 4, 12, 8);
  return out;
}
