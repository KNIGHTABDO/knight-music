// Knight as creative director: he looks at the cover (agy can see images), reads the album, and writes a
// scene plan with the layers in director/LAYERS.md. The plan goes through normalizePlan like any other; a
// plan that is refused (bad code, bad effect) goes back to him once with the reason.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { agyTurn, json } from './agy.mjs';
import { normalizePlan } from './planner.mjs';
import { logger } from './log.mjs';

const log = logger('director');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(HERE, '..', 'director');
const DOCS = { 'STYLE.md': path.join(DIR, 'STYLE.md'), 'LAYERS.md': path.join(DIR, 'LAYERS.md') };

function factsText(facts, colors) {
  const f = { title: facts.name, artist: facts.artist, genre: facts.genre, year: facts.year, bpm: facts.bpm,
    tracks: (facts.tracks || []).slice(0, 15).map((t) => t.title), palette: colors };
  return JSON.stringify(f, null, 1);
}

/**
 * One plan for one album. critique + previousPlan = the critic's notes on the last render (a revision).
 * Returns a normalized plan (with `by: 'knight'`). Throws when agy fails twice.
 */
export async function planFor(facts, coverRef, colors = [], note = null, { critique = null, previousPlan = null, signal } = {}) {
  const parts = [
    'Read STYLE.md and LAYERS.md in this folder, then look closely at cover.jpg (open the image and study it).',
    `Album facts:\n${factsText(facts, colors)}`,
  ];
  if (note) parts.push(`A note from the listener: ${note}`);
  if (previousPlan) {
    parts.push(`Your previous plan:\n${JSON.stringify(previousPlan)}`);
    parts.push(`The critic watched the render and said:\n${critique}\nWrite a better plan that fixes every problem. ` +
      'Keep what worked (same layer ids for unchanged layers), change or drop what did not.');
  }
  parts.push('Write the scene plan now. Reply with only the JSON object described in STYLE.md.');
  let prompt = parts.join('\n\n'), lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const reply = await agyTurn(prompt, { files: { 'cover.jpg': coverRef, ...DOCS }, signal });
      const raw = json(reply);
      const plan = normalizePlan({ ...raw, by: 'knight' }, facts.id);
      if (!plan.layers.length) throw new Error('the plan has no layers');
      log.info(`plan for ${facts.name}: ${plan.idea}`);
      return plan;
    } catch (e) {
      if (signal?.aborted) throw e;
      lastErr = e;
      log.warn(`plan refused (${attempt + 1}/2)`, e.message);
      prompt = `${parts.join('\n\n')}\n\nYour last answer was refused: ${String(e.message).slice(0, 400)}\nFix it and reply with only the JSON.`;
    }
  }
  throw lastErr;
}

/**
 * Batch planning (4e): several albums in one agy turn, one cover file each. Returns {albumId: plan}.
 * Albums whose part is missing or refused are left out; the caller plans those one by one later.
 */
export async function planMany(items, { signal } = {}) {
  if (!items.length) return {};
  const files = { ...DOCS }, lines = [];
  items.forEach((it, i) => {
    const name = `cover-${i + 1}.jpg`;
    files[name] = it.coverRef;
    lines.push(`Album ${i + 1} (id "${it.facts.id}", cover ${name}):\n${factsText(it.facts, it.colors || [])}`);
  });
  const prompt = ['Read STYLE.md and LAYERS.md in this folder. You will plan several albums at once; give each its',
    'own idea (no two scenes alike). Open and study every cover image before writing.', '', lines.join('\n\n'), '',
    'Reply with only one JSON object: {"plans": {"<album id>": <plan object as in STYLE.md>, ...}}.'].join('\n');
  const reply = await agyTurn(prompt, { files, signal, timeoutMs: Math.min(30, 6 + 3 * items.length) * 60_000 });
  const raw = json(reply);
  const out = {};
  for (const it of items) {
    const p = raw?.plans?.[it.facts.id];
    if (!p) continue;
    try { out[it.facts.id] = normalizePlan({ ...p, by: 'knight' }, it.facts.id); } catch (e) {
      log.warn(`batch plan for ${it.facts.id} refused`, e.message);
    }
  }
  return out;
}

export const directorDocs = () => Object.fromEntries(Object.entries(DOCS).map(([k, f]) => [k, fs.readFileSync(f, 'utf8')]));
