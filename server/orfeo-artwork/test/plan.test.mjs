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
  assert.equal(p.layers.length, 10);
  assert.equal(p.layers[0].id, 'a_b_c');
  assert.equal(p.layers[1].id, 'L2');
  assert.throws(() => normalizePlan({ layers: [] }, 'X'));
  assert.throws(() => normalizePlan({ layers: [{ kind: 'hologram' }] }, 'X'));
});

test('normalizePlan: code layers, masks and keep regions', () => {
  const ok = normalizePlan({ idea: 'x', keep: [{ x: 0.1, y: 0.1, w: 0.5, h: 0.1 }, null],
    layers: [{ kind: 'code', code: 'const r = rng(1); ctx.fillRect(0, 0, W * r(), H);', mask: { shape: 'ellipse', x: 2, w: 0.3 } },
      { kind: 'shader', effect: 'ripple', blend: 'weird' }] }, 'X');
  assert.equal(ok.keep.length, 1);
  assert.equal(ok.layers[0].mask.x, 1.5);
  assert.equal(ok.layers[0].provider, 'code');
  assert.equal(ok.layers[1].blend, 'normal');
  assert.throws(() => normalizePlan({ layers: [{ kind: 'code', code: 'Math.random()' }] }, 'X'), /Math\.random/);
  assert.throws(() => normalizePlan({ layers: [{ kind: 'code', code: 'ctx.fill(' }] }, 'X'), /compile/);
  assert.throws(() => normalizePlan({ layers: [{ kind: 'shader', effect: 'hologram' }] }, 'X'), /effect/);
});
