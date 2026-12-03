// The Colab driver: keeps one Google Colab session ("orfeo-render") alive while render tasks wait, through the
// `colab` CLI only (never the Colab website). It starts the session, uploads colab/worker.py and the render token
// as a file (the token never goes through a browser or a command line), starts the worker in the background on
// the VM, restarts it if it dies while tasks wait, and stops the session once nothing has waited for a while, so
// no compute units are wasted. The worker pulls tasks over the Funnel (src/remote.mjs).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, renderToken } from './config.mjs';
import { logger } from './log.mjs';

const log = logger('colab');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKER = path.join(ROOT, 'colab/worker.py');
const REMOTE_TOKEN = '/content/.orfeo-render-token';

/** Runs the colab CLI. Resolves {code, out}; never throws on a non-zero exit. */
export function colab(args, timeoutMs = 120_000) {
  return new Promise((resolve) => {
    execFile(config.colabCli, args, { timeout: timeoutMs, maxBuffer: 8 << 20, env: { ...process.env, NO_COLOR: '1' } },
      (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: `${stdout}${stderr}`.trim() }));
  });
}

/** Python run in the Colab kernel: is the worker process alive? Prints ALIVE or DEAD. */
const PROBE = `import subprocess
r = subprocess.run(['pgrep', '-f', 'orfeo-worker.py'], capture_output=True)
print('ALIVE' if r.returncode == 0 else 'DEAD')
`;

/** Python run in the Colab kernel: start the worker detached, logging to /content/orfeo-worker.log. */
const launch = (factory) => `import os, subprocess
env = dict(os.environ, ORFEO_FACTORY=${JSON.stringify(factory)}, ORFEO_RENDER_TOKEN_FILE=${JSON.stringify(REMOTE_TOKEN)},
           ORFEO_PARALLEL=${JSON.stringify(String(config.colabParallel))}, PYTHONUNBUFFERED='1')
log = open('/content/orfeo-worker.log', 'ab')
subprocess.Popen(['python3', '/content/orfeo-worker.py'], env=env, stdout=log, stderr=subprocess.STDOUT,
                 stdin=subprocess.DEVNULL, start_new_session=True, cwd='/content')
print('STARTED')
`;

/** The public factory URL Colab reaches: config.publicUrl, else this machine's Tailscale Funnel name. */
export async function factoryUrl() {
  if (config.publicUrl) return config.publicUrl.replace(/\/$/, '');
  const r = await new Promise((resolve) => execFile('tailscale', ['status', '--json'], { timeout: 10_000, maxBuffer: 8 << 20 },
    (err, stdout) => resolve(err ? null : stdout)));
  const name = r && JSON.parse(r).Self?.DNSName?.replace(/\.$/, '');
  if (!name) throw new Error('no public URL: set publicUrl or enable Tailscale Funnel');
  return `https://${name}/artwork/v1`;
}

async function execPy(session, code, timeoutS = 60) {
  const file = path.join(os.tmpdir(), `orfeo-colab-${process.pid}-${Date.now()}.py`);
  fs.writeFileSync(file, code);
  try { return await colab(['exec', '-s', session, '-f', file, '--timeout', String(timeoutS)], (timeoutS + 60) * 1000); }
  finally { fs.rmSync(file, { force: true }); }
}

export class ColabDriver {
  constructor(queue) {
    this.queue = queue;
    this.session = config.colabSession;
    this.state = 'off';          // off | starting | up | stopping
    this.since = Date.now();     // when the state began
    this.emptySince = null;      // when the render queue went empty while the session was up
    this.restarts = 0;
    this.busy = false;
  }

  start() {
    this.timer = setInterval(() => this.tick().catch((e) => log.error('tick', e.message)), 60_000);
    this.timer.unref();
    setTimeout(() => this.tick().catch((e) => log.error('tick', e.message)), 5_000).unref();
  }

  stop() { clearInterval(this.timer); }

  status() {
    return { state: this.state, session: this.session, since: new Date(this.since).toISOString(), restarts: this.restarts,
      emptySince: this.emptySince && new Date(this.emptySince).toISOString() };
  }

  set(state) { this.state = state; this.since = Date.now(); log.info(`session ${this.session}: ${state}`); }

  async tick() {
    if (this.busy || config.renderer !== 'colab' || !config.colabAuto) return;
    this.busy = true;
    try { await this.step(); } finally { this.busy = false; }
  }

  async step() {
    const tasks = this.queue.renderTasks();             // queued or claimed
    const waiting = tasks.length;
    // A claimed task with a live lease means the worker is heartbeating: no need to probe the VM.
    const leased = tasks.some((t) => t.state === 'claimed' && t.lease_until > Date.now());
    const alive = await this.sessionAlive();
    if (!alive) {
      if (this.state !== 'off') { log.warn('the Colab session is gone'); this.set('off'); }
      if (waiting) await this.bringUp();
      return;
    }
    if (this.state === 'off') this.set('up');           // a session from before a factory restart
    // Hard cap on one session, so a stuck loop never eats the week's compute units.
    if (Date.now() - this.since > config.colabMaxHours * 3_600_000) {
      log.warn(`session over ${config.colabMaxHours} h: stopping`);
      return this.shutDown();
    }
    if (waiting) {
      this.emptySince = null;
      if (!leased && !(await this.workerAlive())) {
        if (this.restarts >= 3) { log.error('worker died 3 times: stopping the session'); return this.shutDown(); }
        this.restarts++;
        log.warn(`worker is not running with ${waiting} task(s) waiting: restart ${this.restarts}`);
        await this.startWorker();
      }
      return;
    }
    this.emptySince ??= Date.now();
    if (Date.now() - this.emptySince > config.colabIdleMinutes * 60_000) {
      log.info(`no render task for ${config.colabIdleMinutes} min: stopping the session`);
      await this.shutDown();
    }
  }

  async sessionAlive() {
    const r = await colab(['status', '-s', this.session], 60_000);
    return r.code === 0 && !/not found|no active|no session/i.test(r.out);
  }

  async workerAlive() {
    // Dead only on a clear DEAD: a slow or dropped exec on a busy VM must not start a second worker.
    const r = await execPy(this.session, PROBE, 60);
    if (!/\bDEAD\b/.test(r.out) && !/ALIVE/.test(r.out)) log.warn('worker probe gave no answer', r.out.slice(-200));
    return !/\bDEAD\b/.test(r.out);
  }

  /** New session (T4 + High-RAM, else T4, else CPU High-RAM), then the worker. */
  async bringUp() {
    this.set('starting');
    this.restarts = 0;
    const tries = [['--gpu', 'T4', '--high-mem'], ['--gpu', 'T4'], ['--high-mem']];
    let made = null;
    for (const t of tries) {
      const r = await colab(['new', '-s', this.session, ...t], 10 * 60_000);
      if (r.code === 0) { made = t; break; }
      log.warn(`colab new ${t.join(' ')} failed`, r.out.slice(-300));
    }
    if (!made) { this.set('off'); throw new Error('could not get a Colab session'); }
    log.info(`session up with ${made.join(' ')}`);
    await this.startWorker();
    this.set('up');
  }

  async startWorker() {
    const factory = await factoryUrl();
    const tok = path.join(os.tmpdir(), `orfeo-render-token-${process.pid}`);
    fs.writeFileSync(tok, renderToken(), { mode: 0o600 });
    try {
      for (const [from, to] of [[WORKER, '/content/orfeo-worker.py'], [tok, REMOTE_TOKEN]]) {
        const r = await colab(['upload', '-s', this.session, from, to], 5 * 60_000);
        if (r.code !== 0) throw new Error(`colab upload ${path.basename(from)}: ${r.out.slice(-300)}`);
      }
    } finally { fs.rmSync(tok, { force: true }); }
    const r = await execPy(this.session, launch(factory), 60);
    if (!/STARTED/.test(r.out)) throw new Error(`worker did not start: ${r.out.slice(-300)}`);
    log.info('worker started on Colab');
  }

  async shutDown() {
    this.set('stopping');
    const r = await colab(['stop', '-s', this.session], 5 * 60_000);
    if (r.code !== 0) log.error('colab stop failed', r.out.slice(-300));
    this.emptySince = null;
    this.set('off');
  }

  /** The worker's log on the VM (last lines), for artworkctl. */
  async workerLog(lines = 40) {
    const r = await execPy(this.session, `print(open('/content/orfeo-worker.log').read()[-${lines * 200}:])`, 60);
    return r.out.split('\n').slice(-lines).join('\n');
  }
}
