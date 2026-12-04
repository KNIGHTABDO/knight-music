// The concept log's brain: what a plan "looks like" as a set of signature techniques, how close two looks are,
// and when a new plan repeats something another album already got. Pure functions; the log lives in db.concepts.

// Effects that only finish a picture (grain, a soft glow, the cover breathing): never a signature on their own.
export const UTILITY = ['grain', 'vignette', 'glow', 'breathe', 'coverParallax', 'beatPulse', 'sway', 'ripple', 'lightSweep', 'flicker'];

/** The look of a plan: its signature effects, 'code'/'video' when used, plus the techniques it declares. */
export function lookOf(plan) {
  const out = new Set();
  for (const l of plan?.layers || []) {
    if (l.kind === 'shader' && l.effect && !UTILITY.includes(l.effect)) out.add(l.effect);
    if (l.kind === 'code') out.add('code');
    if (l.kind === 'video') out.add('video');
  }
  for (const t of plan?.techniques || []) out.add(String(t).toLowerCase().trim());
  return [...out].filter(Boolean).sort();
}

/** The main hero effect (the first hero shader), or 'code' when the hero is Knight's own drawing. */
export function heroOf(plan, heroes) {
  const l = (plan?.layers || []).find((x) => x.kind === 'code' || (x.kind === 'shader' && heroes.includes(x.effect)));
  return l ? (l.kind === 'code' ? 'code' : l.effect) : null;
}

export function similarity(a, b) {
  const A = new Set(a), B = new Set(b);
  if (!A.size && !B.size) return 0;
  let n = 0; for (const x of A) if (B.has(x)) n++;
  return n / (A.size + B.size - n);
}

const words = (s) => new Set(String(s || '').toLowerCase().match(/[a-z]{4,}/g) || []);

/** Does this plan repeat another album's recent concept? Returns { why, other } or null.
 * Same hero shader within the last `window` other albums, a look that is mostly the same, or the same idea words. */
export function repeatOf(plan, log, heroes, { window = 6, maxLook = 0.6 } = {}) {
  const others = (log || []).filter((c) => c.album_id !== plan.albumId && c.state !== 'rejected');
  const hero = heroOf(plan, heroes), look = lookOf(plan), idea = words(plan.concept || plan.idea);
  for (const [i, c] of others.entries()) {
    if (i < window && hero && hero !== 'code' && c.hero === hero) return { why: `same hero effect "${hero}" as ${c.album || c.album_id}`, other: c };
    const sim = similarity(look, c.look);
    if (sim >= maxLook && look.length >= 2) return { why: `look ${Math.round(sim * 100)}% the same as ${c.album || c.album_id} (${c.look.join(', ')})`, other: c };
    const w = words(c.concept), shared = [...idea].filter((x) => w.has(x));
    if (idea.size >= 4 && shared.length / Math.min(idea.size, w.size || 1) >= 0.7) return { why: `same idea as ${c.album || c.album_id}: "${c.concept}"`, other: c };
  }
  return null;
}

/** The ideas this album already tried and lost (rejected by the critic or repeats): Knight must not reuse them. */
export const rejectedFor = (albumId, log) => (log || []).filter((c) => c.album_id === albumId && c.state === 'rejected');

/** The heroes other albums used lately (fallbackPlan skips them). */
export const recentHeroes = (log, albumId, n = 6) =>
  (log || []).filter((c) => c.album_id !== albumId && c.hero && c.hero !== 'code').slice(0, n).map((c) => c.hero);

/** The log as text for Knight and the critic: recent ideas and the most used techniques (so they are avoided). */
export function logText(log, albumId, n = 30) {
  const others = (log || []).filter((c) => c.album_id !== albumId && c.state !== 'rejected').slice(0, n);
  const mine = rejectedFor(albumId, log);
  const count = {};
  for (const c of others) for (const t of c.look) count[t] = (count[t] || 0) + 1;
  const over = Object.entries(count).filter(([, k]) => k >= 2).sort((a, b) => b[1] - a[1]).slice(0, 12);
  const lines = [];
  if (others.length) {
    lines.push('Ideas other albums already got (never reuse one, never look like one):');
    for (const c of others) lines.push(`- ${c.album || c.album_id}: "${c.concept}" [${c.look.join(', ')}]`);
  } else lines.push('The concept log is empty: this is the first album.');
  if (over.length) lines.push(`Overused lately (prefer other techniques): ${over.map(([t, k]) => `${t} ×${k}`).join(', ')}`);
  if (mine.length) {
    lines.push('Ideas THIS album already tried and lost (think of something truly different, not a variation):');
    for (const c of mine) lines.push(`- "${c.concept}" [${c.look.join(', ')}]${c.score != null ? ` score ${c.score}/10` : ''}`);
  }
  return lines.join('\n');
}
