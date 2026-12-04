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
