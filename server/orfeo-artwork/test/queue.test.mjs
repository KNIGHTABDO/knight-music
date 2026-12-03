import { TMP } from './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
const { Queue } = await import('../src/db.mjs');

const q = new Queue(path.join(TMP, 'q.db'));

test('enqueue is idempotent and raises priority', () => {
  const a = q.enqueue({ albumId: 'A', album: 'One', priority: 0, source: 'scan' });
  const b = q.enqueue({ albumId: 'A', priority: 5 });
  assert.equal(a.id, b.id);
  assert.equal(b.priority, 5);
  assert.equal(b.variant, 1);
});

test('claim leases the highest priority job once', () => {
  q.enqueue({ albumId: 'B', priority: 1 });
  const j = q.claim(60_000);
  assert.equal(j.album_id, 'A');
  const k = q.claim(60_000);
  assert.equal(k.album_id, 'B');
  assert.equal(q.claim(60_000), null);           // both leased
  q.releaseAll();
  assert.ok(q.claim(60_000));
  q.releaseAll();
});

test('retry_later resumes at the saved state, only when due', () => {
  const j = q.latest('B');
  q.setState(j.id, 'retry_later', { detail: 'resume:layers', retry_at: Date.now() + 60_000 });
  q.setState(q.latest('A').id, 'published', { published_at: Date.now() });
  assert.equal(q.claim(60_000), null);           // not due yet
  q.setState(j.id, 'retry_later', { retry_at: Date.now() - 1 });
  const c = q.claim(60_000);
  assert.equal(c.id, j.id);
  assert.equal(c.state, 'layers');
  q.release(c.id);
});

test('failed jobs wake up on a user enqueue but not on a scan', () => {
  const j = q.latest('B');
  q.setState(j.id, 'failed', { attempts: 3, error: 'x' });
  assert.equal(q.enqueue({ albumId: 'B', source: 'scan' }).state, 'failed');
  const w = q.enqueue({ albumId: 'B', source: 'app', note: 'rain' });
  assert.equal(w.state, 'new');
  assert.equal(w.attempts, 0);
  assert.equal(w.note, 'rain');
});

test('redo makes a new variant; use picks which one the app gets', () => {
  const v2 = q.redo({ albumId: 'A', note: 'snow' });
  assert.equal(v2.variant, 2);
  assert.equal(q.publishedJob('A').variant, 1);
  q.setState(v2.id, 'published', { published_at: Date.now() + 1 });
  assert.equal(q.publishedJob('A').variant, 2);   // newest published wins
  q.usePublished('A', q.job('A', 1).id);
  assert.equal(q.publishedJob('A').variant, 1);   // until the user chooses
});

test('counts covers every state', () => {
  const c = q.counts();
  assert.equal(c.published, 2);
  assert.equal(c.new, 1);
  assert.equal(c.blocked, 0);
});

test('render tasks: one open task per job, claim once, lapsed claims requeue then fail', () => {
  const j = q.enqueue({ albumId: 'R', album: 'Remote' });
  const a = q.openRenderTask(j.id, { loop: 8, layers: [] });
  assert.equal(q.openRenderTask(j.id, { loop: 9, layers: [] }).id, a.id);   // reused, not duplicated
  const c = q.claimRenderTask('w1', 60_000);
  assert.equal(c.id, a.id);
  assert.equal(q.claimRenderTask('w2', 60_000), null);
  assert.ok(q.renderTaskHeld(a.id, 'w1', 60_000));
  assert.ok(!q.renderTaskHeld(a.id, 'w2', 60_000));                        // other workers are refused
  q.q('UPDATE render_tasks SET lease_until=? WHERE id=?').run(Date.now() - 1, a.id);
  assert.deepEqual(q.expireRenderTasks(20 * 60_000, 2), []);
  assert.equal(q.renderTask(a.id).state, 'queued');
  assert.equal(q.renderTask(a.id).attempts, 1);
  q.claimRenderTask('w2', 60_000);
  q.q('UPDATE render_tasks SET claimed_at=? WHERE id=?').run(Date.now() - 21 * 60_000, a.id);   // over the cap
  const failed = q.expireRenderTasks(20 * 60_000, 2);
  assert.equal(failed.length, 1);
  assert.equal(q.renderTask(a.id).state, 'failed');
  assert.notEqual(q.openRenderTask(j.id, { loop: 8, layers: [] }).id, a.id); // a new try gets a new task
});
