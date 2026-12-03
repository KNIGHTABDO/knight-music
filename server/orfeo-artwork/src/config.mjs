// All settings in one place. Env vars win, then ~/.config/orfeo-artwork/config.json, then these defaults.
// The defaults are the decisions written down in README.md ("Defaults").
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();
export const CONFIG_DIR = process.env.ORFEO_ARTWORK_CONFIG_DIR || path.join(HOME, '.config/orfeo-artwork');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

const DEFAULTS = {
  port: 4535,
  host: '0.0.0.0',
  dataDir: path.join(HOME, '.local/share/orfeo-artwork'),       // queue DB, logs, renderer profile
  outputDir: path.join(HOME, 'Music/.orfeo-artwork'),           // <albumId>/ per album (Navidrome skips dot folders)
  navidromeDb: '/home/knight/Navidrome/data/navidrome.db',
  navidromeUrl: 'http://127.0.0.1:4533',
  kapi: path.join(HOME, 'Desktop/projects/knight-api/target/debug/kapi'),
  kapiAccounts: path.join(HOME, '.config/knight-api/accounts.toml'),
  cdpPort: 9333,                 // kapi's hidden Brave (Xvfb), signed in to the Google/ChatGPT accounts
  rendererPort: 9444,            // our own headless Brave for rendering only
  brave: '/opt/brave.com/brave/brave',

  autoscan: false,               // backlog scan + new-album watch. Off until the user OKs the showcase.
  watchMinutes: 5,
  maxTabs: 3,                    // browser tabs we may hold at once (1-4)
  browserIdleMinutes: 10,        // stop Brave after this long with an empty queue (only if we started it)
  layerDeadlineMinutes: 6,       // watchdog per layer
  renderDeadlineMinutes: 15,
  planWaitMinutes: 30,           // how long a job waits for Knight's plan before the fallback plan
  leaseSeconds: 120,

  pauseOnBattery: true,
  cpuPausePercent: 80,           // pause new steps when the CPU is above this for a minute
  nightPause: false,
  nightStart: '01:00',
  nightEnd: '07:00',

  flowMaxCreditsPerLayer: 10,
  flowDailyCreditCap: 0,         // 0 = no cap (the user said no daily cap)
  googleAccounts: ['abdo.knight7@gmail.com'],  // tried first; every other kapi account follows
  providerDownMinutes: 60,
  quotaCooldownMinutes: 360,
  uiErrorsBeforeDown: 3,
  chatgpt: false,                // experimental ChatGPT web image rung; off until it is proven
  autoPublish: true,             // publish after the built-in checks; false = wait for POST /jobs/<id>/review
  renderFps: 30,
  renderSeconds: 8,              // scene length when no video layer sets it
  // Where frames are rendered. 'colab' = a Google Colab runtime pulls render tasks over the Funnel (the laptop
  // never renders by itself); 'local' = our own headless Brave here, only if the user turns it on.
  renderer: 'colab',
  remoteRenderMinutes: 20,       // hard cap for one album on Colab before its task goes back to the queue
  remoteLeaseSeconds: 180,       // Colab must heartbeat a claimed task within this, else it is requeued
  remoteMaxAttempts: 3,           // Colab tries per render task before the job fails
  colabAuto: true,               // the factory starts/stops the Colab session itself (src/colab.mjs, colab CLI only)
  colabCli: path.join(HOME, '.local/bin/colab'),
  colabSession: 'orfeo-render',
  colabParallel: 3,              // albums rendered at once on one Colab VM
  colabIdleMinutes: 10,          // stop the session after this long with no render task waiting
  colabMaxHours: 3,              // hard cap on one session
  publicUrl: '',                 // factory URL Colab reaches; empty = this machine's Tailscale Funnel name

  // Phase 4: Knight directs. agy is free Gemini (Antigravity) that can look at images and watch videos.
  agy: path.join(HOME, '.local/bin/agy'),
  agyModel: 'gemini-4-hydrogen-medium',
  agyTimeoutMinutes: 10,
  director: true,                // Knight writes every plan himself (false = template plan / wait for the brain)
  critic: true,                  // Knight watches each render and sends it back if it is slop
  criticPassScore: 7,            // 0-10; below this the render is retried (at most MAX_ATTEMPTS tries)
  extraAlbumsDir: path.join(HOME, '.config/orfeo-artwork/albums'),  // <id>/album.json + cover.jpg, for albums not in Navidrome
};

function readFile() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { return {}; }
}

function fromEnv() {
  const out = {};
  for (const key of Object.keys(DEFAULTS)) {
    const env = 'ORFEO_ARTWORK_' + key.replace(/[A-Z]/g, (c) => '_' + c).toUpperCase();
    if (process.env[env] === undefined) continue;
    const def = DEFAULTS[key], raw = process.env[env];
    out[key] = typeof def === 'number' ? Number(raw) : typeof def === 'boolean' ? /^(1|true|yes)$/i.test(raw)
      : Array.isArray(def) ? raw.split(',').map((s) => s.trim()).filter(Boolean) : raw;
  }
  return out;
}

export const config = { ...DEFAULTS, ...readFile(), ...fromEnv() };
config.maxTabs = Math.min(4, Math.max(1, config.maxTabs | 0));

/** Settings the API may change at runtime; saved back to config.json. */
export const MUTABLE = ['autoscan', 'maxTabs', 'pauseOnBattery', 'cpuPausePercent', 'nightPause', 'nightStart',
  'nightEnd', 'flowMaxCreditsPerLayer', 'flowDailyCreditCap', 'planWaitMinutes', 'chatgpt', 'autoPublish', 'director', 'critic', 'criticPassScore', 'renderer', 'colabAuto', 'colabParallel', 'colabIdleMinutes'];

export function updateConfig(changes) {
  const saved = readFile();
  for (const [k, v] of Object.entries(changes)) {
    if (!MUTABLE.includes(k) || typeof v !== typeof DEFAULTS[k]) continue;
    config[k] = v; saved[k] = v;
  }
  config.maxTabs = Math.min(4, Math.max(1, config.maxTabs | 0));
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(saved, null, 2));
  return Object.fromEntries(MUTABLE.map((k) => [k, config[k]]));
}

/** Render-only token for the Colab worker: accepted on /render/* only. Delete the file to rotate it. */
export function renderToken() { return fileToken('render-token'); }

/** Token for local callers (Knight's brain, artworkctl). Created on first start, mode 600. */
export function localToken() { return fileToken('token'); }

function fileToken(name) {
  const file = path.join(CONFIG_DIR, name);
  try { return fs.readFileSync(file, 'utf8').trim(); } catch {}
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString('hex');
  fs.writeFileSync(file, token + '\n', { mode: 0o600 });
  return token;
}
