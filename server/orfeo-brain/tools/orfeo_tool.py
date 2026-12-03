#!/usr/bin/env python3
"""orfeo-tool: Knight's window into the library and the artwork factory.

Usage: orfeo-tool <command> [args]   (prints JSON)

  library.stats                      counts, total time, newest album
  library.recent [days=14] [limit=30] albums added lately
  library.albums [query] [limit=50]  find albums by name or artist
  library.album <albumId|name>       one album with its tracks, BPM, key, energy
  library.genres                     genres and how many tracks
  library.top [limit=20]             most played tracks
  artwork.plan <albumId> [note]      ask the factory for a scene plan (renders nothing)
  artwork.queue <albumId>...         queue animated artwork jobs (high priority)
  artwork.status [albumId]           factory status, or one album's artwork
  artwork.redo <albumId> <note>      make a new variant with a note
  artwork.batch <albumId>...         Knight plans many albums in one look, then queues them

Reads Navidrome's DB read-only and AutoMix's analysis DB. Never writes to either.
"""
import json
import os
import sqlite3
import sys
import urllib.error
import urllib.request

NAVIDROME_DB = os.environ.get("ORFEO_NAVIDROME_DB", "/home/knight/Navidrome/data/navidrome.db")
AUTOMIX_DB = os.environ.get("ORFEO_AUTOMIX_DB", os.path.expanduser("~/automix/data/analysis.db"))
ARTWORK_URL = os.environ.get("ORFEO_ARTWORK_URL", "http://127.0.0.1:4535/artwork/v1").rstrip("/")


def out(obj):
    print(json.dumps(obj, ensure_ascii=False, indent=1))


def fail(msg, code=1):
    out({"error": msg})
    sys.exit(code)


def nav():
    con = sqlite3.connect(f"file:{NAVIDROME_DB}?mode=ro", uri=True, timeout=5)
    con.row_factory = sqlite3.Row
    return con


def rows(cur):
    return [dict(r) for r in cur.fetchall()]


def mins(sec):
    return round((sec or 0) / 60, 1)


ALBUM_COLS = ("select id, name, album_artist as artist, genre, min_year as year, song_count as songs, "
              "round(duration/60.0,1) as minutes, substr(created_at,1,19) as added from album")


def library_stats(_args):
    con = nav()
    a = con.execute("select count(*), sum(duration) from album").fetchone()
    t = con.execute("select count(*) from media_file where missing=0").fetchone()[0]
    ar = con.execute("select count(distinct album_artist) from album").fetchone()[0]
    newest = rows(con.execute(ALBUM_COLS + " order by created_at desc limit 3"))
    out({"albums": a[0], "tracks": t, "artists": ar, "hours": round((a[1] or 0) / 3600, 1), "newest": newest})


def library_recent(args):
    days = int(args[0]) if args else 14
    limit = int(args[1]) if len(args) > 1 else 30
    con = nav()
    r = rows(con.execute(ALBUM_COLS + " where created_at >= datetime('now', ?) order by created_at desc limit ?",
                         (f"-{days} days", limit)))
    out({"days": days, "count": len(r), "albums": r})


def library_albums(args):
    q = args[0] if args else ""
    limit = int(args[1]) if len(args) > 1 else 50
    con = nav()
    like = f"%{q}%"
    r = rows(con.execute(ALBUM_COLS + " where name like ? or album_artist like ? order by album_artist, name limit ?",
                         (like, like, limit)))
    out({"query": q, "count": len(r), "albums": r})


def automix_info(track_ids):
    """BPM, key and a simple 0-10 energy per track from AutoMix's analysis."""
    if not track_ids or not os.path.exists(AUTOMIX_DB):
        return {}
    con = sqlite3.connect(f"file:{AUTOMIX_DB}?mode=ro", uri=True, timeout=5)
    q = "select id, data from analysis where status='ok' and id in (%s)" % ",".join("?" * len(track_ids))
    info = {}
    for tid, data in con.execute(q, track_ids):
        try:
            d = json.loads(data)
        except (TypeError, ValueError):
            continue
        bars = d.get("bars") or []
        perc = sum(b.get("perc", 0) for b in bars) / len(bars) if bars else 0
        lufs = d.get("lufs")
        # Energy blends loudness (-20..-5 LUFS) with how percussive the bars are. Rough, but stable.
        loud = min(max(((lufs or -20) + 20) / 15, 0), 1)
        energy = round(10 * (0.6 * loud + 0.4 * min(max(perc, 0), 1)), 1)
        key = d.get("key") or {}
        info[tid] = {"bpm": round(d["bpm"]) if d.get("bpm") else None, "key": key.get("name"),
                     "camelot": key.get("camelot"), "energy": energy}
    return info


def library_album(args):
    if not args:
        fail("give an album id or name")
    con = nav()
    a = con.execute(ALBUM_COLS + " where id = ?", (args[0],)).fetchone()
    if a is None:
        a = con.execute(ALBUM_COLS + " where name like ? order by created_at desc limit 1", (f"%{args[0]}%",)).fetchone()
    if a is None:
        fail(f"no album matches {args[0]!r}")
    a = dict(a)
    tracks = rows(con.execute(
        "select id, title, artist, track_number as n, round(duration) as seconds, path from media_file "
        "where album_id = ? and missing = 0 order by disc_number, track_number", (a["id"],)))
    mix = automix_info([t["id"] for t in tracks])
    for t in tracks:
        t.update(mix.get(t["id"], {}))
    a["tracks"] = tracks
    lib = con.execute("select l.path from library l join media_file m on m.library_id = l.id where m.album_id = ? limit 1",
                      (a["id"],)).fetchone()
    a["folder"] = os.path.join(lib[0] if lib else "", os.path.dirname(tracks[0]["path"])) if tracks else None
    out(a)


def library_genres(_args):
    con = nav()
    r = rows(con.execute("select coalesce(nullif(genre,''),'(no genre tag)') as genre, count(*) as tracks "
                         "from media_file where missing=0 group by 1 order by 2 desc"))
    out({"genres": r})


def library_top(args):
    limit = int(args[0]) if args else 20
    con = nav()
    r = rows(con.execute(
        "select m.title, m.artist, m.album, a.play_count as plays, substr(a.play_date,1,19) as last_played "
        "from annotation a join media_file m on m.id = a.item_id "
        "where a.item_type='media_file' and a.play_count > 0 order by a.play_count desc limit ?", (limit,)))
    out({"tracks": r})


def http(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(ARTWORK_URL + path, data=data, method=method,
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read()).get("error")
        except ValueError:
            msg = None
        fail(f"artwork factory said {e.code}: {msg or e.reason}")
    except (urllib.error.URLError, OSError) as e:
        fail(f"artwork factory is not reachable at {ARTWORK_URL} ({e})")


def artwork_plan(args):
    if not args:
        fail("give an album id")
    out(http("POST", "/plan", {"albumId": args[0], "note": " ".join(args[1:]) or None}))


def artwork_queue(args):
    if not args:
        fail("give one or more album ids")
    out(http("POST", "/jobs", {"albumIds": args, "priority": "high", "source": "knight"}))


def artwork_batch(args):
    if not args:
        fail("give one or more album ids")
    out(http("POST", "/director/batch", {"albumIds": args, "source": "knight"}))


def artwork_status(args):
    out(http("GET", f"/albums/{args[0]}") if args else http("GET", "/status"))


def artwork_redo(args):
    if len(args) < 2:
        fail("give an album id and a note")
    out(http("POST", f"/albums/{args[0]}/redo", {"note": " ".join(args[1:])}))


COMMANDS = {
    "library.stats": library_stats, "library.recent": library_recent, "library.albums": library_albums,
    "library.album": library_album, "library.genres": library_genres, "library.top": library_top,
    "artwork.plan": artwork_plan, "artwork.queue": artwork_queue, "artwork.status": artwork_status,
    "artwork.redo": artwork_redo, "artwork.batch": artwork_batch,
}


def main(argv):
    if len(argv) < 2 or argv[1] not in COMMANDS:
        print(__doc__)
        sys.exit(0 if len(argv) < 2 else 2)
    try:
        COMMANDS[argv[1]](argv[2:])
    except sqlite3.Error as e:
        fail(f"database error: {e}")


if __name__ == "__main__":
    main(sys.argv)
