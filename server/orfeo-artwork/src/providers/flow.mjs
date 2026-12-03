// Google Flow through kapi. Spends credits: we check the balance first, cap each layer with max_credits and
// a daily cap, and never retry a Flow job on our own ("blocked" marks Flow down for a month).
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.mjs';
import { kapi } from '../browser.mjs';
import { ProviderError } from '../classify.mjs';
import { kapiGen, googleAccounts } from './kapi.mjs';

const COST = 10;   // what we expect a 720p 8 s Omni clip to cost; max_credits stops anything dearer

export default {
  name: 'flow',
  kinds: ['video'],
  accounts: () => googleAccounts(),
  retries: 0,

  async make({ prompt, reference, account, outFile, signal, queue, tall }) {
    const cap = config.flowMaxCreditsPerLayer;
    if (cap <= 0) throw new ProviderError('credit_limit', 'Flow is off (flowMaxCreditsPerLayer = 0)');
    if (config.flowDailyCreditCap > 0 && queue.creditsToday() + cap > config.flowDailyCreditCap) {
      throw new ProviderError('credit_limit', 'daily Flow credit cap reached');
    }
    const bal = JSON.parse(await kapi(['flow', 'credits', '--account', account], { timeoutMs: 60_000, signal }));
    if (!(bal.credits >= cap)) throw new ProviderError('quota', `only ${bal.credits} Flow credits on this account`);

    const outDir = path.join(path.dirname(outFile), '.kapi');
    const params = { resolution: '720p', duration_s: 8, count: 1, aspect: tall ? '9:16' : '16:9', max_credits: Math.min(cap, COST) };
    let r;
    try {
      r = await kapiGen({ model: 'flow:omni-1.2-flash', prompt, account, files: reference ? [reference] : [],
        params, outDir, waitS: 400, signal });
    } catch (e) {
      if (e.credits) queue.spendCredits(e.credits);
      throw e;
    }
    queue.spendCredits(r.credits ?? params.max_credits);
    fs.copyFileSync(r.files.find((f) => /\.mp4$/i.test(f)) || r.files[0], outFile);
    return { file: outFile, credits: r.credits };
  },
};
