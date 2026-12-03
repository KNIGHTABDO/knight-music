import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const { ladderFor, safePrompt } = await import('../src/providers/index.mjs');
const { classify, policyFor, ProviderError } = await import('../src/classify.mjs');
const { config } = await import('../src/config.mjs');

const names = (l) => l.map((p) => p.name);

test('video ladder: gemini app first, code last, chatgpt only when on', () => {
  const l = names(ladderFor('video', 'gemini-app'));
  assert.equal(l[0], 'gemini-app');
  assert.equal(l.at(-1), 'code');
  assert.ok(l.includes('flow'));
  assert.ok(!l.includes('chatgpt'));
});

test('a preferred provider moves to the front', () => {
  assert.equal(names(ladderFor('video', 'flow'))[0], 'flow');
});

test('still ladder ends with code; chatgpt joins when enabled', () => {
  assert.equal(names(ladderFor('still')).at(-1), 'code');
  config.chatgpt = true;
  try { assert.deepEqual(names(ladderFor('still')), ['aistudio-image', 'chatgpt', 'code']); } finally { config.chatgpt = false; }
});

test('safePrompt drops quotes and names', () => {
  const s = safePrompt('Animate "Roma" by Cairokee with Amr Diab smiling');
  assert.doesNotMatch(s, /Roma|Cairokee|Amr Diab/);
  assert.match(s, /no text, no logos/);
});

test('classify sorts errors into classes', () => {
  assert.equal(classify(new Error('This violates our safety guidelines')), 'policy');
  assert.equal(classify(new Error("You've reached your daily limit")), 'quota');
  assert.equal(classify(new Error('Rate limit hit')), 'quota');
  assert.equal(classify(new Error('Please sign in')), 'signed_out');
  assert.equal(classify(new Error('timed out after 300 s')), 'timeout');
  assert.equal(classify(new Error('selector #run not found')), 'ui_changed');
  assert.equal(classify(new ProviderError('blocked', 'x')), 'blocked');
  // Words that only contain "rate"/"ui" are not quota or UI trouble.
  assert.equal(classify(new Error('failed to generate the video')), 'unknown');
  assert.equal(classify(new Error('a file is required')), 'unknown');
});

test('policy refusals are never resent as is; blocked takes the provider down', () => {
  assert.equal(policyFor('policy').retrySame, false);
  assert.equal(policyFor('policy').rewrite, true);
  assert.equal(policyFor('blocked').providerDown, true);
  assert.equal(policyFor('quota').cooldown, true);
});
