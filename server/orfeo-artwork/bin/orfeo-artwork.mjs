#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
// The service: HTTP API + one worker + the watcher + the idle-Brave timer. systemd runs it (deploy/).
import path from 'node:path';
import { config } from '../src/config.mjs';
import { logger } from '../src/log.mjs';
import { Queue } from '../src/db.mjs';
import { Health } from '../src/health.mjs';
import { Worker } from '../src/pipeline.mjs';
import { Watcher } from '../src/watcher.mjs';
import { createServer } from '../src/http.mjs';
import { maybeStopIdle } from '../src/browser.mjs';
import { ColabDriver } from '../src/colab.mjs';

const log = logger('main');
const queue = new Queue(path.join(config.dataDir, 'queue.db'));
queue.releaseAll();                      // leases from a crashed run are void; those jobs resume at their step
const health = new Health(queue);
const worker = new Worker(queue, health);
const watcher = new Watcher(queue);
const colab = new ColabDriver(queue);
const server = createServer({ queue, worker, colab });

server.listen(config.port, config.host, () => log.info(`listening on ${config.host}:${config.port}`, {
  outputDir: config.outputDir, autoscan: config.autoscan, maxTabs: config.maxTabs }));
watcher.start();
colab.start();
const idle = setInterval(() => maybeStopIdle(worker.busy).catch(() => {}), 60_000);
const loop = worker.run();

let quitting = false;
async function quit(sig) {
  if (quitting) return;
  quitting = true;
  log.info(`${sig}: stopping`);
  clearInterval(idle); watcher.stop(); colab.stop(); server.close();
  await worker.stop();
  await Promise.race([loop, new Promise((r) => setTimeout(r, 10_000))]);
  process.exit(0);
}
process.on('SIGTERM', () => quit('SIGTERM'));
process.on('SIGINT', () => quit('SIGINT'));
process.on('unhandledRejection', (e) => log.error('unhandled rejection', e?.stack || String(e)));
