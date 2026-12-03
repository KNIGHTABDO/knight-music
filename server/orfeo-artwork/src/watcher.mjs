// Finds work on its own, only when `autoscan` is on: first the backlog (most played albums first), then
// every few minutes the albums Navidrome added since the last look. Albums that already have real motion art
// (Apple Music via m8tec, or an animated cover in the folder) are marked 'apple' and skipped for good.
import { config } from './config.mjs';
import { logger } from './log.mjs';
import { albumsByPlays, albumsSince, hasAnimatedCoverFile } from './navidrome.mjs';
import { m8tecLookup } from './m8tec.mjs';

const log = logger('watcher');
const RECHECK_MS = 30 * 86_400_000;   // m8tec gains albums over time; look again after a month

export class Watcher {
  constructor(queue) { this.q = queue; this.timer = null; this.since = Date.now() - 86_400_000; this.running = false; }

  start() {
    this.timer = setInterval(() => this.tick().catch((e) => log.warn('scan failed', e.message)),
      config.watchMinutes * 60_000);
    this.timer.unref();
    setTimeout(() => this.tick().catch((e) => log.warn('scan failed', e.message)), 15_000).unref();
  }

  stop() { clearInterval(this.timer); }

  async tick() {
    if (!config.autoscan || this.running) return;
    this.running = true;
    try {
      const fresh = albumsSince(this.since);
      this.since = Date.now();
      for (const a of fresh) await this.consider(a, 'watcher', 5);
      // Backlog: keep at most a few scan jobs waiting so new albums and Knight's asks stay in front.
      const waiting = this.q.list({ state: 'new', limit: 100 }).filter((j) => j.source === 'scan').length;
      if (waiting >= 3) return;
      let added = 0;
      for (const a of albumsByPlays()) {
        if (added >= 3 - waiting) break;
        if (await this.consider(a, 'scan', 0)) added++;
      }
    } finally { this.running = false; }
  }

  /** Queues the album unless it has motion art or a job already. Returns true when a job was added. */
  async consider(row, source, priority) {
    if (this.q.latest(row.id)) return false;
    const seen = this.q.album(row.id);
    if (seen?.has_motion && Date.now() - seen.checked_at < RECHECK_MS) return false;
    if (hasAnimatedCoverFile(row)) { this.q.setAlbum(row.id, true, 'animated cover in folder'); return false; }
    const m = await m8tecLookup(row.album_artist || row.artist, row.name);
    if (m === 'error') return false;                     // decide later, don't guess
    if (m === 'hit') { this.q.setAlbum(row.id, true, 'apple motion art (m8tec)'); return false; }
    this.q.setAlbum(row.id, false, 'no motion art');
    this.q.enqueue({ albumId: row.id, album: row.name, artist: row.album_artist, priority, source });
    log.info(`queued ${row.name} (${source})`);
    return true;
  }
}

/** For GET /albums/<id> when there is no job: is this album 'apple'? Uses the cache only (no network). */
export function knownApple(queue, albumId) {
  return !!queue.album(albumId)?.has_motion;
}
