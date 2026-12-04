// Read-only view of Navidrome's own database: album facts, the cover file, play counts. We never write to it.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.mjs';

let db;
function open() {
  if (!db) db = new DatabaseSync(config.navidromeDb, { readOnly: true });
  return db;
}

const libraryRoot = (() => {
  let cache;
  return () => cache ??= Object.fromEntries(open().prepare('SELECT id, path FROM library').all().map((r) => [r.id, r.path]));
})();

function json(s, fallback) { try { return JSON.parse(s) ?? fallback; } catch { return fallback; } }

/** Every folder the album lives in, as absolute paths. */
function albumFolders(row) {
  const ids = json(row.folder_ids, []);
  if (!ids.length) return [];
  const q = open().prepare(`SELECT library_id, path, name, image_files FROM folder WHERE id IN (${ids.map(() => '?').join(',')})`);
  return q.all(...ids).map((f) => ({
    dir: path.join(libraryRoot()[f.library_id] || '/', f.path === '.' ? '' : f.path, f.name),
    images: json(f.image_files, []),
  }));
}

const COVER_NAMES = /^(cover|folder|front|album)\.(jpe?g|png|webp|gif|avif)$/i;

/** Best still cover on disk: cover.* in the folder, else any image, else the art embedded in a track. */
export function coverFile(row) {
  for (const f of albumFolders(row)) {
    const pick = f.images.find((n) => COVER_NAMES.test(n)) || f.images[0];
    if (pick && fs.existsSync(path.join(f.dir, pick))) return { path: path.join(f.dir, pick), embedded: false };
  }
  if (row.embed_art_path) {
    const root = libraryRoot()[row.library_id] || Object.values(libraryRoot())[0];
    const p = path.isAbsolute(row.embed_art_path) ? row.embed_art_path : path.join(root, row.embed_art_path);
    if (fs.existsSync(p)) return { path: p, embedded: true };
  }
  return null;
}

/** True when the album folder already carries an animated cover (Navidrome serves it, the app converts it). */
export function hasAnimatedCoverFile(row) {
  for (const f of albumFolders(row)) {
    for (const n of f.images) {
      if (!/\.(webp|gif)$/i.test(n)) continue;
      const p = path.join(f.dir, n);
      try {
        const head = Buffer.alloc(64 * 1024);
        const fd = fs.openSync(p, 'r'); const len = fs.readSync(fd, head, 0, head.length, 0); fs.closeSync(fd);
        const b = head.subarray(0, len);
        if (/\.gif$/i.test(n) ? b.indexOf('NETSCAPE2.0') >= 0 : b.indexOf('ANIM') >= 0) return true;
      } catch {}
    }
  }
  return false;
}

export function album(id) {
  const row = open().prepare(`SELECT * FROM album WHERE id=?`).get(id);
  return row ? row : null;
}

/** Album facts the brain needs to plan (no file contents). */
export function albumFacts(id) {
  const row = album(id);
  if (!row) return extraAlbum(id);
  const tracks = open().prepare(`SELECT title, artist, duration, bpm, genre, lyrics FROM media_file
      WHERE album_id=? AND missing=0 ORDER BY disc_number, track_number`).all(id);
  const bpms = tracks.map((t) => t.bpm).filter((b) => b > 0).sort((a, b) => a - b);
  const plays = open().prepare(`SELECT COALESCE(SUM(play_count),0) n FROM annotation WHERE item_type='album' AND item_id=?`).get(id).n;
  const cover = coverFile(row);
  return {
    id: row.id, name: row.name, artist: row.album_artist, genre: row.genre || null,
    year: row.max_year || row.min_year || null,
    bpm: bpms.length ? bpms[bpms.length >> 1] : null,
    plays, trackCount: tracks.length,
    tracks: tracks.slice(0, 40).map((t) => ({ title: t.title, artist: t.artist, seconds: Math.round(t.duration), bpm: t.bpm || null })),
    lyrics: lyricsExcerpt(tracks),
    cover: cover ? { path: cover.path, embedded: cover.embedded } : null,
    animatedCoverInFolder: hasAnimatedCoverFile(row),
  };
}

/** A short lyrics excerpt for the brain: a few lines from the first tracks that have lyrics (Navidrome stores
 *  embedded/sidecar lyrics as JSON [{lang, line:[{start,value}], synced}] or plain text). Null when there are none. */
export function lyricsExcerpt(tracks, { songs = 3, lines = 10, chars = 1500 } = {}) {
  const out = [];
  for (const t of tracks || []) {
    if (out.length >= songs) break;
    const raw = t.lyrics; if (!raw || raw.length < 20) continue;
    const j = json(raw, null);
    const text = Array.isArray(j) ? (j[0]?.line || []).map((x) => x.value) : String(raw).split('\n');
    const ls = text.map((x) => String(x || '').replace(/^\[[\d:.]+\]\s*/, '').trim()).filter((x) => x && x.length > 2);
    if (ls.length < 3) continue;
    out.push(`"${t.title}": ${[...new Set(ls)].slice(0, lines).join(' / ')}`);
  }
  return out.length ? out.join('\n').slice(0, chars) : null;
}

/** All present albums, most played first. */
export function albumsByPlays() {
  return open().prepare(`SELECT a.*, COALESCE((SELECT SUM(play_count) FROM annotation n
      WHERE n.item_type='album' AND n.item_id=a.id), 0) AS plays
      FROM album a WHERE a.missing=0 ORDER BY plays DESC, a.created_at DESC`).all();
}

/** Albums added since a time (ms). Navidrome stores text timestamps; imported_at changes on every rescan, so
 *  only created_at counts. Comparing as text can be off by the UTC offset; the scan cache makes that harmless. */
export function albumsSince(ms) {
  const iso = new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
  return open().prepare(`SELECT * FROM album WHERE missing=0 AND created_at >= ?
      ORDER BY created_at DESC`).all(iso);
}

/**
 * Albums that live outside the library (the showcase uses two from the Navidrome demo server):
 * <extraAlbumsDir>/<id>/album.json (a Subsonic getAlbum response, or its "album" object) + cover.jpg.
 * The user's library is never touched.
 */
export function extraAlbum(id) {
  const dir = path.join(config.extraAlbumsDir, String(id).replace(/[^\w-]/g, '_'));
  const file = path.join(dir, 'album.json');
  if (!fs.existsSync(file)) return null;
  const j = json(fs.readFileSync(file, 'utf8'), {});
  const a = j['subsonic-response']?.album || j.album || j;
  const songs = a.song || [];
  const bpms = songs.map((t) => t.bpm).filter((b) => b > 0).sort((x, y) => x - y);
  const cover = path.join(dir, 'cover.jpg');
  return {
    id, name: a.name, artist: a.artist || a.displayArtist, genre: a.genre || a.genres?.[0]?.name || null,
    year: a.year || null, bpm: bpms.length ? bpms[bpms.length >> 1] : null, plays: a.playCount || 0,
    trackCount: songs.length,
    tracks: songs.slice(0, 40).map((t) => ({ title: t.title, artist: t.artist, seconds: t.duration, bpm: t.bpm || null })),
    cover: fs.existsSync(cover) ? { path: cover, embedded: false } : null,
    animatedCoverInFolder: false, extra: true,
  };
}
