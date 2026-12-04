import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const { lookOf, heroOf, similarity, repeatOf, logText, recentHeroes } = await import('../src/concepts.mjs');
const { HEROES } = await import('../src/planner.mjs');

const plan = (albumId, effects, extra = {}) => ({ albumId, layers: effects.map((e) => (e === 'code' ? { kind: 'code' } : e === 'video' ? { kind: 'video' } : { kind: 'shader', effect: e })), ...extra });
const entry = (album_id, p, extra = {}) => ({ album_id, album: album_id, concept: p.concept || '', look: lookOf(p), hero: heroOf(p, HEROES), state: 'published', ...extra });

test('lookOf ignores utility effects and adds declared techniques', () => {
  assert.deepEqual(lookOf(plan('A', ['grain', 'vignette', 'aurora', 'video'], { techniques: ['Typography'] })), ['aurora', 'typography', 'video']);
  assert.equal(heroOf(plan('A', ['grain', 'code', 'aurora']), HEROES), 'code');
  assert.equal(similarity(['a', 'b'], ['a', 'b']), 1);
  assert.equal(similarity(['a'], ['b']), 0);
});

test('repeatOf flags the same hero, the same look and the same idea from other albums only', () => {
  const log = [entry('B', plan('B', ['neonTrails', 'video'], { concept: 'neon dancefloor at night' }))];
  assert.match(repeatOf(plan('A', ['neonTrails', 'rain']), log, HEROES).why, /same hero/);
  assert.equal(repeatOf(plan('B', ['neonTrails']), log, HEROES), null, 'its own old concepts are not repeats');
  assert.equal(repeatOf(plan('A', ['code', 'smoke', 'typography'], { concept: 'a paper city folding' }), log, HEROES), null);
  const log2 = [entry('B', plan('B', ['code', 'smoke', 'typography', 'video']))];
  assert.match(repeatOf(plan('A', ['code', 'smoke', 'typography']), log2, HEROES).why, /look/);
  const log3 = [entry('B', plan('B', ['code'], { concept: 'the moon swallows the burning city skyline' }))];
  assert.match(repeatOf(plan('A', ['code'], { concept: 'burning city skyline swallows moon' }), log3, HEROES).why, /same idea/);
  assert.equal(repeatOf(plan('A', ['code', 'neonTrails']), [entry('B', plan('B', ['code']), { state: 'rejected' })], HEROES), null);
});

test('logText lists other ideas, overused techniques and this album\'s rejected ideas', () => {
  const log = [entry('B', plan('B', ['aurora', 'video'], { concept: 'x' })), entry('C', plan('C', ['aurora', 'rain'], { concept: 'y' })),
    entry('A', plan('A', ['lasers'], { concept: 'z' }), { state: 'rejected', score: 3 })];
  const t = logText(log, 'A');
  assert.match(t, /aurora ×2/);
  assert.match(t, /"z".*score 3/);
  assert.doesNotMatch(t, /- A:/);
  assert.deepEqual(recentHeroes(log, 'A'), ['aurora', 'aurora']);
  assert.match(logText([], 'A'), /empty/);
});
