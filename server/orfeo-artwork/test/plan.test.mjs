import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const { fallbackPlan, normalizePlan } = await import('../src/planner.mjs');

test('fallback plan: calm albums get no beat pulse, the hero varies and skips recent ones', () => {
  const p = fallbackPlan({ id: 'X', bpm: 80, title: 'T' }, ['#000', '#111', '#222', '#333']);
  assert.equal(p.albumId, 'X');
  assert.deepEqual(p.layers.map((l) => l.id), ['motion', 'hero', 'light', 'words']);
  assert.equal(p.layers[2].params.color, '#222');
  assert.ok(normalizePlan(p, 'X'));     // the fallback itself must pass the hero rule
  const q = fallbackPlan({ id: 'X', bpm: 80 }, [], null, [p.layers[1].effect]);
  assert.notEqual(q.layers[1].effect, p.layers[1].effect);
  const heroes = new Set(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => fallbackPlan({ id }, []).layers[1].effect));
  assert.ok(heroes.size >= 3, 'different albums get different fallback heroes');
});

test('fallback plan: fast albums pulse on the beat and carry the wish', () => {
  const p = fallbackPlan({ id: 'X', bpm: 128 }, [], 'neon rain');
  assert.ok(p.layers.find((l) => l.id === 'pulse'));
  assert.match(p.layers[0].prompt, /neon rain/);
  assert.match(p.idea, /neon rain/);
});

test('normalizePlan cleans ids, caps layers and rejects junk', () => {
  const layers = Array.from({ length: 12 }, (_, i) => ({ kind: 'shader', effect: i === 1 ? 'lasers' : undefined, id: i === 0 ? 'a b/c' : undefined }));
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

test('normalizePlan: a plan that only moves the cover is refused', () => {
  const still = [{ kind: 'video' }, { kind: 'shader', effect: 'coverParallax' }, { kind: 'shader', effect: 'breathe' },
    { kind: 'shader', effect: 'glow' }];
  assert.throws(() => normalizePlan({ idea: 'x', layers: still }, 'X'), /no hero/);
  for (const effect of ['neonTrails', 'flock', 'warpStars', 'floorTiles']) {
    assert.ok(normalizePlan({ idea: 'x', layers: [...still, { kind: 'shader', effect }] }, 'X'));
  }
  assert.ok(normalizePlan({ idea: 'x', layers: [{ kind: 'code', code: 'ctx.fillRect(0, 0, W, H);' }] }, 'X'));
});
