// Knight as creative director: he looks at the cover (agy can see images), reads the album, and writes a
// scene plan with the layers in director/LAYERS.md. The plan goes through normalizePlan like any other; a
// plan that is refused (bad code, bad effect) goes back to him once with the reason.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { agyTurn, json } from './agy.mjs';
import { normalizePlan, HEROES } from './planner.mjs';
import { logText, repeatOf, lookOf, heroOf } from './concepts.mjs';
import { logger } from './log.mjs';

const dlog = logger('director');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(HERE, '..', 'director');
const DOCS = { 'STYLE.md': path.join(DIR, 'STYLE.md'), 'LAYERS.md': path.join(DIR, 'LAYERS.md') };

function factsText(facts, colors) {
  const f = { title: facts.name, artist: facts.artist, genre: facts.genre, year: facts.year, bpm: facts.bpm,
    tracks: (facts.tracks || []).slice(0, 15).map((t) => t.title), palette: colors };
  return JSON.stringify(f, null, 1) + (facts.lyrics ? `\nLyrics (excerpt):\n${facts.lyrics}` : '\nLyrics: none available.');
}

/**
 * One plan for one album. Modes:
 * - first plan: study the album, invent an original concept (the concept log says what is taken);
 * - revision (critique + previousPlan): keep the idea, fix what the critic saw;
 * - rethink (critique + rejected, no previousPlan): the idea itself failed; a NEW idea, the old one banned.
 * `log` = queue.concepts(): a plan that repeats another album is refused and he tries again with the reason.
 * Returns a normalized plan (with `by: 'knight'`). Throws when agy fails twice.
 */
export async function planFor(facts, coverRef, colors = [], note = null,
  { critique = null, previousPlan = null, rethink = null, log = [], signal } = {}) {
  const parts = [
    'Read STYLE.md and LAYERS.md in this folder, then look closely at cover.jpg (open the image and study it).',
    `Album facts:\n${factsText(facts, colors)}`,
    `Concept log:\n${logText(log, facts.id)}`,
  ];
  if (note) parts.push(`A note from the listener: ${note}`);
  if (previousPlan) {
    parts.push(`Your previous plan:\n${JSON.stringify(previousPlan)}`);
    parts.push(`The critic watched the render and said:\n${critique}\nWrite a better plan that fixes every problem. ` +
      'Keep the concept and what worked (same layer ids for unchanged layers), change or drop what did not.');
  } else if (rethink) {
    parts.push(`RETHINK. Your idea "${rethink.concept || rethink.idea}" failed. The critic said:\n${critique}\n` +
      'Do not tweak it. Throw the idea away and go back to the album: find a different detail, story or feeling to build on, ' +
      'and use a different technique family for the hero. A new concept, not a variation.');
  }
  parts.push('Write the scene plan now. Reply with only the JSON object described in STYLE.md.');
  let prompt = parts.join('\n\n'), lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const reply = await agyTurn(prompt, { files: { 'cover.jpg': coverRef, ...DOCS }, signal });
      const raw = json(reply);
      const plan = normalizePlan({ ...raw, by: 'knight' }, facts.id);
      if (!plan.layers.length) throw new Error('the plan has no layers');
      const rep = repeatOf(plan, log, HEROES);
      if (rep) throw new Error(`this repeats another album: ${rep.why}. Invent something of your own for THIS album`);
      if (rethink && (plan.concept || plan.idea) === (rethink.concept || rethink.idea)) throw new Error('that is the same concept that failed');
      dlog.info(`plan for ${facts.name}: ${plan.concept || plan.idea}`);
      return plan;
    } catch (e) {
      if (signal?.aborted) throw e;
      lastErr = e;
      dlog.warn(`plan refused (${attempt + 1}/2)`, e.message);
      prompt = `${parts.join('\n\n')}\n\nYour last answer was refused: ${String(e.message).slice(0, 400)}\nFix it and reply with only the JSON.`;
    }
  }
  throw lastErr;
}

/**
 * Batch planning (4e): several albums in one agy turn, one cover file each. Returns {albumId: plan}.
 * Albums whose part is missing or refused are left out; the caller plans those one by one later.
 */
export async function planMany(items, { signal, log = [] } = {}) {
  if (!items.length) return {};
  const files = { ...DOCS }, lines = [];
  items.forEach((it, i) => {
    const name = `cover-${i + 1}.jpg`;
    files[name] = it.coverRef;
    lines.push(`Album ${i + 1} (id "${it.facts.id}", cover ${name}):\n${factsText(it.facts, it.colors || [])}`);
  });
  const prompt = ['Read STYLE.md and LAYERS.md in this folder. You will plan several albums at once; give each its',
    'own original concept (no two scenes alike: different ideas AND different hero techniques). Open and study every',
    'cover image before writing.', '', `Concept log:\n${logText(log, null)}`, '', lines.join('\n\n'), '',
    'Reply with only one JSON object: {"plans": {"<album id>": <plan object as in STYLE.md>, ...}}.'].join('\n');
  const reply = await agyTurn(prompt, { files, signal, timeoutMs: Math.min(30, 6 + 3 * items.length) * 60_000 });
  const raw = json(reply);
  const out = {}, taken = [];
  for (const it of items) {
    const p = raw?.plans?.[it.facts.id];
    if (!p) continue;
    try {
      const plan = normalizePlan({ ...p, by: 'knight' }, it.facts.id);
      // Repeats of the log or of an album earlier in this batch are left out: that album is planned alone later.
      const rep = repeatOf(plan, [...taken, ...log], HEROES);
      if (rep) throw new Error(rep.why);
      taken.unshift({ album_id: it.facts.id, album: it.facts.name, concept: plan.concept || plan.idea, look: lookOf(plan), hero: heroOf(plan, HEROES), state: 'planned' });
      out[it.facts.id] = plan;
    } catch (e) {
      dlog.warn(`batch plan for ${it.facts.id} refused`, e.message);
    }
  }
  return out;
}

export const directorDocs = () => Object.fromEntries(Object.entries(DOCS).map(([k, f]) => [k, fs.readFileSync(f, 'utf8')]));
