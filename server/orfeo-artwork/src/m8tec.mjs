// Same lookup the app does (HLSArtwork.swift), so the scan skips albums that already have Apple Music motion art.
const BASE = 'https://artwork.m8tec.top/api/v1/artwork/search';

export function cleanAlbumName(name) {
  const noisy = 'deluxe|remaster|edition|version|expanded|anniversary|bonus|explicit|clean|special|collector|mono|stereo|feat|ft\\.|with ';
  let s = name
    .replace(/\s*\[[^\]]*\]/g, '')
    .replace(new RegExp(`\\s*\\((?=[^)]*(?:${noisy}))[^)]*\\)`, 'gi'), '')
    .replace(/\s+[-–—]\s+(single|ep|deluxe.*|remaster.*|.*edition|.*version)$/i, '')
    .replace(/\s+(feat\.|ft\.|featuring)\s.*$/i, '')
    .trim();
  return s || name;
}

export function artistCandidates(artist) {
  const full = (artist || '').trim();
  const first = full.replace(/\s*(;|,|\sfeat\.?\s|\sft\.?\s|\sfeaturing\s|\s&\s|\sx\s|\swith\s).*$/i, '').trim();
  const out = [];
  if (first) out.push(first);
  if (full && full !== first) out.push(full);
  return out;
}

/** 'hit' | 'miss' | 'error' (network/5xx: try again later, don't decide). */
export async function m8tecLookup(artist, album) {
  const name = cleanAlbumName(album);
  let sawError = false;
  for (const a of artistCandidates(artist)) {
    try {
      const url = `${BASE}?artist=${encodeURIComponent(a)}&album=${encodeURIComponent(name)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (res.status >= 500) { sawError = true; continue; }
      if (!res.ok) continue;
      const body = await res.json().catch(() => ({}));
      if (body.url || body.url_tall) return 'hit';
    } catch { sawError = true; }
  }
  return sawError ? 'error' : 'miss';
}
