import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const { fallbackPlan, normalizePlan } = await import('../src/planner.mjs');

test('fallback plan: calm albums get no beat pulse', () => {
  const p = fallbackPlan({ id: 'X', bpm: 80 }, ['#000', '#111', '#222', '#333']);
  assert.equal(p.albumId, 'X');
  assert.deepEqual(p.layers.map((l) => l.id), ['motion', 'light', 'dust']);
  assert.equal(p.layers[1].params.color, '#222');
});

test('fallback plan: fast albums pulse on the beat and carry the wish', () => {
  const p = fallbackPlan({ id: 'X', bpm: 128 }, [], 'neon rain');
  assert.ok(p.layers.find((l) => l.id === 'pulse'));
  assert.match(p.layers[0].prompt, /neon rain/);
  assert.match(p.idea, /neon rain/);
});

test('normalizePlan cleans ids, caps layers and rejects junk', () => {
  const layers = Array.from({ length: 12 }, (_, i) => ({ kind: 'shader', id: i === 0 ? 'a b/c' : undefined }));
  const p = normalizePlan({ idea: 'x', layers }, 'X');
  assert.equal(p.layers.length, 8);
  assert.equal(p.layers[0].id, 'a_b_c');
  assert.equal(p.layers[1].id, 'L2');
  assert.throws(() => normalizePlan({ layers: [] }, 'X'));
  assert.throws(() => normalizePlan({ layers: [{ kind: 'hologram' }] }, 'X'));
});
