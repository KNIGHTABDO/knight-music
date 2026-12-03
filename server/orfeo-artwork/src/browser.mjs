// The signed-in browser: kapi's hidden Brave on Xvfb (port 9333). We share it with kapi, so we never kill it
// unless we started it ourselves and kapi has nothing running. A semaphore caps how many tabs we hold.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from './config.mjs';
import { cdpAlive, openTab, closeTab } from './cdp.mjs';
import { logger } from './log.mjs';

const run = promisify(execFile);
const log = logger('browser');

class Semaphore {
  constructor() { this.held = 0; this.waiters = []; }
  async acquire(signal) {
    while (this.held >= config.maxTabs) {
      await new Promise((resolve, reject) => {
        const w = { resolve };
        this.waiters.push(w);
        signal?.addEventListener('abort', () => {
          this.waiters = this.waiters.filter((x) => x !== w);
          reject(signal.reason ?? new Error('aborted'));
        }, { once: true });
      });
    }
    this.held++;
  }
  release() { this.held = Math.max(0, this.held - 1); this.waiters.shift()?.resolve(); }
}

export const tabs = new Semaphore();
let startedByUs = false;
let lastUse = Date.now();

export async function kapi(args, { timeoutMs = 120_000, signal } = {}) {
  const { stdout } = await run(config.kapi, args, { timeout: timeoutMs, signal, maxBuffer: 8 << 20 });
  return stdout;
}

export async function ensureBrowser() {
  lastUse = Date.now();
  if (await cdpAlive(config.cdpPort)) return;
  log.info('signed-in Brave is down; starting it through kapi');
  await kapi(['brave', 'start'], { timeoutMs: 60_000 });
  for (let i = 0; i < 30 && !(await cdpAlive(config.cdpPort)); i++) await new Promise((r) => setTimeout(r, 1000));
  if (!(await cdpAlive(config.cdpPort))) throw new Error('Brave did not come up on CDP port ' + config.cdpPort);
  startedByUs = true;
}

/** Runs fn(tab) inside one tab, holding a semaphore slot; always closes the tab. */
export async function withTab(url, fn, signal) {
  await tabs.acquire(signal);
  let tab;
  try {
    await ensureBrowser();
    tab = await openTab(config.cdpPort, url);
    const onAbort = () => tab.session.close();
    signal?.addEventListener('abort', onAbort, { once: true });
    try { return await fn(tab.session); } finally { signal?.removeEventListener('abort', onAbort); }
  } finally {
    await closeTab(config.cdpPort, tab);
    tabs.release();
    lastUse = Date.now();
  }
}

/** Called by the idle timer: stops Brave only when we started it, nothing is open and kapi is idle. */
export async function maybeStopIdle(queueBusy) {
  if (!startedByUs || queueBusy || tabs.held > 0) return;
  if (Date.now() - lastUse < config.browserIdleMinutes * 60_000) return;
  try {
    const jobs = JSON.parse(await kapi(['jobs'], { timeoutMs: 15_000 }));
    if (jobs.some((j) => j.status === 'running' || j.status === 'queued')) return;
  } catch { return; }
  log.info('stopping idle Brave');
  await kapi(['brave', 'stop'], { timeoutMs: 30_000 }).catch((e) => log.warn('brave stop failed', e.message));
  startedByUs = false;
}
