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

/** Accepts a plan from outside; fills ids and drops what the renderer can't use. Throws on nonsense. */
export function normalizePlan(plan, albumId) {
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.layers) || !plan.layers.length) {
    throw new Error('a plan needs an idea and at least one layer');
  }
  const KINDS = ['plate', 'cutout', 'video', 'still', 'shader'];
  const layers = plan.layers.slice(0, 8).map((l, i) => {
    if (!KINDS.includes(l?.kind)) throw new Error(`layer ${i + 1}: kind must be one of ${KINDS.join(', ')}`);
    return { ...l, id: String(l.id || `L${i + 1}`).replace(/[^\w-]/g, '_'), prompt: l.prompt ? String(l.prompt).slice(0, 2000) : '' };
  });
  return { ...plan, albumId, idea: String(plan.idea || '').slice(0, 500), layers };
}
