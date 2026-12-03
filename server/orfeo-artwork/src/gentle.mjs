// Keeps the laptop usable: no new steps on battery, under heavy CPU load, or at night (if asked).
// A running step is never killed by this; we only wait before starting the next one.
import fs from 'node:fs';
import { config } from './config.mjs';

function onBattery() {
  try {
    const dir = '/sys/class/power_supply';
    const mains = fs.readdirSync(dir).filter((d) => fs.readFileSync(`${dir}/${d}/type`, 'utf8').trim() === 'Mains');
    if (!mains.length) return false;
    return mains.every((d) => fs.readFileSync(`${dir}/${d}/online`, 'utf8').trim() === '0');
  } catch { return false; }
}

let last = null;
const samples = [];
function cpuBusy() {
  const f = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0].trim().split(/\s+/).slice(1).map(Number);
  const idle = f[3] + f[4], total = f.reduce((a, b) => a + b, 0);
  if (last) {
    const dt = total - last.total;
    if (dt > 0) samples.push(100 * (1 - (idle - last.idle) / dt));
    if (samples.length > 6) samples.shift();           // sampled every 10 s -> the last minute
  }
  last = { idle, total };
  return samples.length >= 3 ? samples.reduce((a, b) => a + b, 0) / samples.length : 0;
}
setInterval(cpuBusy, 10_000).unref();
cpuBusy();

function minutes(hhmm) { const [h, m] = hhmm.split(':').map(Number); return h * 60 + (m || 0); }
function inNight(d = new Date()) {
  const n = d.getHours() * 60 + d.getMinutes(), a = minutes(config.nightStart), b = minutes(config.nightEnd);
  return a <= b ? n >= a && n < b : n >= a || n < b;
}

let manual = null;
export function setManualPause(reason) { manual = reason || null; }

/** null when we may start work, else a short reason. */
export function pauseReason() {
  if (manual) return manual;
  if (config.pauseOnBattery && onBattery()) return 'on battery';
  const cpu = samples.length >= 3 ? samples.reduce((a, b) => a + b, 0) / samples.length : 0;
  if (config.cpuPausePercent > 0 && cpu > config.cpuPausePercent) return `CPU busy (${Math.round(cpu)}%)`;
  if (config.nightPause && inNight()) return `night pause (${config.nightStart}-${config.nightEnd})`;
  return null;
}

/** nice + ionice prefix for heavy child processes (ffmpeg). */
export const NICE = ['nice', '-n', '19', 'ionice', '-c', '3'];
