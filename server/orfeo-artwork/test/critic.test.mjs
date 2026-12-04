import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const { alive, ALIVE } = await import('../src/critic.mjs');

// Synthetic 48x48 luma frames (the critic's cell grid): `paint(f, i)` draws frame i.
function frames(n, paint, W = 48, H = 48) {
  return Array.from({ length: n }, (_, i) => { const f = new Uint8Array(W * H).fill(60); paint(f, i, W, H); return f; });
}

test('alive: a still or barely-moving frame is dead', () => {
  const still = alive(frames(90, () => {}));
  assert.ok(still.cover < ALIVE.cover && still.half < ALIVE.half);
});

test('alive: a big object crossing the frame every second is alive', () => {
  const m = alive(frames(90, (f, i, W, H) => {
    const x0 = Math.floor(((i % 30) / 30) * W);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.abs(x - x0) < 10) f[y * W + x] = 230;
  }));
  assert.ok(m.cover >= ALIVE.cover, `cover ${m.cover}`);
  assert.ok(m.half >= ALIVE.half, `half ${m.half}`);
  assert.ok(m.minHalf >= ALIVE.minHalf, `minHalf ${m.minHalf}`);
});

test('judge: generic, off-album and repeat cap the score; just the cover moving caps it at 3', async () => {
  const { judge } = await import('../src/critic.mjs');
  assert.equal(judge({ score: 9 }).score, 9);
  assert.equal(judge({ score: 9 }).ok, true);
  assert.equal(judge({ score: 9, generic_effect: true }).score, 5);
  assert.equal(judge({ score: 9, off_album: true }).ok, false);
  const r = judge({ score: 9 }, { repeat: { why: 'same hero' } });
  assert.equal(r.score, 5); assert.ok(r.flags.includes('repeat')); assert.match(r.problems[0], /same hero/);
  assert.equal(judge({ score: 9, just_cover_moving: true }).score, 3);
  assert.equal(judge({ score: 9 }, { dead: true, hard: ['x'] }).score, 3);
});

test('framingProblems: bands, pasted square and plain crop fail; a real 3:4 scene passes', async () => {
  const { framingProblems } = await import('../src/critic.mjs');
  const w = 54, h = 72;
  const scene = (f) => { const b = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b[y * w + x] = f(x, y); return b; };
  const real = scene((x, y) => 60 + ((x * 7 + y * 5) % 40) + y);                          // textured all the way, smooth rows
  assert.deepEqual(framingProblems(real, null, w, h), []);
  const bands = scene((x, y) => (y < 9 || y >= 63 ? 0 : 60 + ((x * 7 + y * 5) % 40)));
  const p = framingProblems(bands, null, w, h);
  assert.ok(p.some((s) => /black band/.test(s)) && p.some((s) => /hard horizontal edge/.test(s)));
  assert.ok(framingProblems(real, real, w, h).some((s) => /cropped in the middle/.test(s)));
});
