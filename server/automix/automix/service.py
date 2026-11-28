"""AutoMix service: keeps an analysis of every Navidrome track and serves transition plans to Knight Music.

- Watches Navidrome's database; new or changed tracks are analysed within seconds of Navidrome indexing them,
  newest first, and any track the app asks about jumps the queue.
- HTTP API under /automix/v1, authenticated with the same Subsonic credentials the app already sends
  (validated against the local Navidrome).
"""
from __future__ import annotations

import json
import logging
import os
import re
import sqlite3
import threading
import time
import traceback
import urllib.parse
import urllib.request
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import planner, playlists, recognize, showcase, songs
from .youtube import VIDEO_ID, YouTube
from .analyze import ANALYSIS_VERSION

log = logging.getLogger("automix")

NAVIDROME_DB = os.environ.get("AUTOMIX_NAVIDROME_DB", "/home/knight/Navidrome/data/navidrome.db")
NAVIDROME_URL = os.environ.get("AUTOMIX_NAVIDROME_URL", "http://127.0.0.1:4533")
DATA_DIR = os.environ.get("AUTOMIX_DATA", os.path.expanduser("~/automix/data"))
PORT = int(os.environ.get("AUTOMIX_PORT", "4534"))
# Songs the Duet website may stream without signing in, and the pages allowed to read them through Web Audio.
LANDING_SONGS = set(filter(None, os.environ.get("AUTOMIX_LANDING_SONGS", "24dHjf0C6IutaPctukQJjN").split(",")))
LANDING_ORIGIN = re.compile(r"^https://([a-z0-9-]+\.)?streamora-5w5\.pages\.dev$|^http://(localhost|127\.0\.0\.1)(:\d+)?$")
AUDIO_TYPES = {".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".flac": "audio/flac", ".ogg": "audio/ogg", ".opus": "audio/ogg"}
SCAN_INTERVAL = float(os.environ.get("AUTOMIX_SCAN_INTERVAL", "10"))


class Store:
    def __init__(self, path: str):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        self.path = path
        self.local = threading.local()
        with self.db() as c:
            c.execute("""create table if not exists analysis (
                id text primary key, path text, size integer, updated text, version integer,
                status text, error text, data text, analyzed_at real)""")

    def db(self) -> sqlite3.Connection:
        conn = getattr(self.local, "conn", None)
        if conn is None:
            conn = sqlite3.connect(self.path, timeout=30)
            conn.execute("pragma journal_mode=wal")
            self.local.conn = conn
        return conn

    def get(self, track_id: str) -> dict | None:
        row = self.db().execute("select data from analysis where id=? and status='ok'", (track_id,)).fetchone()
        return json.loads(row[0]) if row else None

    def fresh(self, track: dict) -> bool:
        row = self.db().execute("select path, size, updated, version from analysis where id=? and status='ok'",
                               (track["id"],)).fetchone()
        return bool(row) and tuple(row) == (track["path"], track["size"], track["updated"], ANALYSIS_VERSION)

    def known(self) -> dict[str, tuple]:
        return {r[0]: (r[1], r[2], r[3], r[4], r[5]) for r in
                self.db().execute("select id, path, size, updated, version, status from analysis")}

    def put(self, track_id: str, path: str, size: int, updated: str, data: dict | None, error: str | None):
        with self.db() as c:
            c.execute("insert or replace into analysis values (?,?,?,?,?,?,?,?,?)",
                      (track_id, path, size, updated, ANALYSIS_VERSION, "ok" if data else "error", error,
                       json.dumps(data, separators=(",", ":")) if data else None, time.time()))

    def counts(self) -> dict:
        rows = self.db().execute("select status, count(*) from analysis where version=? group by status",
                                 (ANALYSIS_VERSION,)).fetchall()
        return {status: n for status, n in rows}


def navidrome_tracks() -> list[dict]:
    conn = sqlite3.connect(f"file:{NAVIDROME_DB}?mode=ro", uri=True, timeout=30)
    try:
        libs = dict(conn.execute("select id, path from library"))
        rows = conn.execute("""select id, path, size, updated_at, library_id, album_id, track_number, disc_number,
                                      duration, created_at from media_file where missing = 0""").fetchall()
    finally:
        conn.close()
    out = []
    for r in rows:
        root = libs.get(r[4], "")
        out.append({"id": r[0], "path": os.path.join(root, r[1]), "size": r[2], "updated": r[3],
                    "album_id": r[5], "track_number": r[6], "disc_number": r[7], "duration": r[8], "created": r[9]})
    return out


class Worker(threading.Thread):
    def __init__(self, store: Store):
        super().__init__(daemon=True, name="automix-worker")
        self.store = store
        self.meta: dict[str, dict] = {}
        self.pending: list[str] = []
        self.urgent: list[str] = []
        self.lock = threading.Condition()
        self.current: str | None = None
        self.failures: dict[str, int] = {}

    def bump(self, ids: list[str]):
        with self.lock:
            for track_id in ids:
                if track_id in self.pending and track_id not in self.urgent:
                    self.urgent.append(track_id)
            self.lock.notify_all()

    def rescan(self):
        tracks = navidrome_tracks()
        known = self.store.known()
        meta = {t["id"]: t for t in tracks}
        todo = []
        for t in tracks:
            k = known.get(t["id"])
            stale = k is None or k[0] != t["path"] or k[1] != t["size"] or k[2] != t["updated"] or k[3] != ANALYSIS_VERSION \
                or k[4] != "ok"     # failed before: retry (a few times per run, see failures)
            if stale and t["id"] != self.current and self.failures.get(t["id"], 0) < 3:
                todo.append(t)
        todo.sort(key=lambda t: t["created"] or "", reverse=True)     # newest additions first
        with self.lock:
            self.meta = meta
            ids = [t["id"] for t in todo]
            if ids != self.pending:
                self.pending = ids
                self.urgent = [i for i in self.urgent if i in ids]
                self.lock.notify_all()

    def next_job(self) -> str | None:
        with self.lock:
            while not self.pending:
                self.lock.wait(timeout=SCAN_INTERVAL)
                if not self.pending:
                    return None
            # With an external (Colab) worker taking the queue front to back, work from the back: no overlap.
            track_id = self.urgent.pop(0) if self.urgent else (self.pending[-1] if batch_token() else self.pending[0])
            if track_id in self.pending:
                self.pending.remove(track_id)
            return track_id

    def run(self):
        try:
            os.nice(10)
        except (AttributeError, OSError) as error:
            log.warning("could not lower analysis worker priority: %s", error)
        try:
            import torch

            torch.set_num_threads(int(os.environ.get("AUTOMIX_THREADS", "3")))
        except ImportError:
            pass
        from .analyze import analyze
        while True:
            track_id = self.next_job()
            if track_id is None:
                continue
            t = self.meta.get(track_id)
            if not t or self.store.fresh(t):   # queued twice by a rescan that raced the previous job
                continue
            self.current = track_id
            started = time.time()
            try:
                data = analyze(t["path"])
                self.store.put(track_id, t["path"], t["size"], t["updated"], data, None)
                log.info("analysed %s (%.1f BPM) in %.1fs: %s", track_id, data.get("bpm") or 0,
                         time.time() - started, os.path.basename(t["path"]))
            except Exception as exc:  # keep going; a broken file must not stop the library
                self.failures[track_id] = self.failures.get(track_id, 0) + 1
                self.store.put(track_id, t["path"], t["size"], t["updated"], None, str(exc))
                log.error("analysis failed for %s: %s\n%s", t["path"], exc, traceback.format_exc(limit=3))
            finally:
                self.current = None


class Scanner(threading.Thread):
    def __init__(self, worker: Worker):
        super().__init__(daemon=True, name="automix-scanner")
        self.worker = worker

    def run(self):
        last_mtime = None
        while True:
            try:
                mtimes = [os.path.getmtime(p) for p in (NAVIDROME_DB, NAVIDROME_DB + "-wal") if os.path.exists(p)]
                stamp = max(mtimes) if mtimes else None
                if stamp != last_mtime:
                    last_mtime = stamp
                    self.worker.rescan()
            except Exception as exc:
                log.error("rescan failed: %s", exc)
            time.sleep(SCAN_INTERVAL)


class Auth:
    """Accepts exactly the credentials Navidrome accepts (token or password), cached for 30 minutes."""

    def __init__(self):
        self.ok: OrderedDict[str, OrderedDict[tuple, float]] = OrderedDict()
        self.lock = threading.Lock()

    def check(self, query: dict[str, str], timeout: float = 10, raise_unavailable: bool = False) -> bool:
        user = query.get("u")
        if not user:
            return False
        key = (query.get("t"), query.get("s"), query.get("p"))
        with self.lock:
            credentials = self.ok.get(user)
            if credentials is not None and credentials.get(key, 0) > time.monotonic():
                credentials.move_to_end(key)
                self.ok.move_to_end(user)
                return True
        params = {k: v for k, v in query.items() if k in ("u", "t", "s", "p")}
        params.update({"v": "1.16.1", "c": "automix", "f": "json"})
        try:
            with urllib.request.urlopen(f"{NAVIDROME_URL}/rest/ping.view?{urllib.parse.urlencode(params)}",
                                        timeout=timeout) as resp:
                body = json.load(resp)
            good = body.get("subsonic-response", {}).get("status") == "ok"
        except Exception as error:
            log.warning("Navidrome authentication check failed: %s", type(error).__name__)
            if raise_unavailable:
                raise
            good = False
        if good:
            with self.lock:
                credentials = self.ok.setdefault(user, OrderedDict())
                credentials[key] = time.monotonic() + 1800
                credentials.move_to_end(key)
                if len(credentials) > 16:
                    credentials.popitem(last=False)
                self.ok.move_to_end(user)
                if len(self.ok) > 256:
                    self.ok.popitem(last=False)
        return good


def query_int(query: dict[str, str], name: str, default: int) -> int:
    try:
        return int(query.get(name) or default)
    except ValueError:
        return default


def batch_token() -> str | None:
    """Secret for an external analysis worker (e.g. a Colab GPU), from ~/automix/data/batch_token. None = off."""
    path = os.path.join(DATA_DIR, "batch_token")
    try:
        with open(path) as f:
            token = f.read().strip()
        return token if len(token) >= 32 else None
    except OSError:
        return None


def make_handler(store: Store, worker: Worker, auth: Auth, yt: YouTube):
    class Handler(BaseHTTPRequestHandler):
        server_version = "KnightAutoMix/1"
        protocol_version = "HTTP/1.1"
        timeout = 30

        def log_message(self, fmt, *args):
            # BaseHTTPRequestHandler includes the raw credential-bearing request line in logs.
            path = (getattr(self, "path", "") or "").partition("?")[0]
            if path.startswith("/automix/v1/batch/"):
                path = "/automix/v1/batch"
            log.debug("%s %s %s", self.address_string(), getattr(self, "command", None), path)

        def _send(self, code: int, payload: dict):
            body = json.dumps(payload, separators=(",", ":")).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            if self.close_connection:
                self.send_header("Connection", "close")
            self.end_headers()
            if self.command != "HEAD":
                try:
                    self.wfile.write(body)
                except (BrokenPipeError, ConnectionResetError):
                    self.close_connection = True

        def _plan(self, a_id: str, b_id: str) -> dict:
            a, b = store.get(a_id), store.get(b_id)
            missing = [i for i, x in ((a_id, a), (b_id, b)) if x is None]
            if missing:
                worker.bump(missing)
            meta_a, meta_b = worker.meta.get(a_id, {}), worker.meta.get(b_id, {})
            result = planner.plan(a, b, meta_a, meta_b)
            result.update({"from": a_id, "to": b_id, "final": not missing})
            return result

        def _batch(self, path: str) -> tuple[str, str] | None:
            """('manifest'|'file'|'result', id) for /automix/v1/batch/<token>/..., when the token matches."""
            parts = path.split("/")
            token = batch_token()
            if len(parts) < 6 or parts[3] != "batch" or not token or parts[4] != token:
                return None
            return parts[5], (parts[6] if len(parts) > 6 else "")

        def _yt_audio(self, video_id: str):
            if not VIDEO_ID.match(video_id):
                return self._send(400, {"error": "bad video id"})
            try:
                file_path = yt.audio_path(video_id)
            except Exception as exc:
                return self._send(502, {"error": str(exc)[-300:]})
            self._send_file(file_path, "audio/mp4")

        def _landing_song(self, song_id: str):
            """The website's soundtrack: only the allowlisted songs, readable cross-origin so Web Audio can fade it."""
            meta = worker.meta.get(song_id) if song_id in LANDING_SONGS else None
            if not meta:
                return self._send(404, {"error": "not found"})
            kind = AUDIO_TYPES.get(os.path.splitext(meta["path"])[1].lower(), "application/octet-stream")
            origin = self.headers.get("Origin", "")
            allow = origin if LANDING_ORIGIN.match(origin) else ""
            self._send_file(meta["path"], kind, {"Cache-Control": "public, max-age=86400",
                                                  **({"Access-Control-Allow-Origin": allow, "Vary": "Origin"} if allow else {})})

        def _send_file(self, file_path: str, kind: str, extra: dict[str, str] | None = None):
            try:
                f = open(file_path, "rb")
            except OSError:
                return self._send(404, {"error": "not found"})
            with f:
                size = os.fstat(f.fileno()).st_size
                start, end = 0, size - 1
                value = self.headers.get("Range", "")
                ranged = False
                if value.startswith("bytes=") and "," not in value:
                    first, dash, last = value[6:].strip().partition("-")
                    valid_first = not first or (first.isascii() and first.isdigit())
                    valid_last = not last or (last.isascii() and last.isdigit())
                    ranged = bool(dash and (first or last) and valid_first and valid_last)
                    if ranged:
                        try:
                            if first:
                                start = int(first)
                                end = min(int(last), size - 1) if last else size - 1
                            else:
                                start = max(0, size - int(last))
                        except ValueError:
                            start = size
                        if start > end or start >= size:
                            self.send_response(416)
                            self.send_header("Accept-Ranges", "bytes")
                            self.send_header("Content-Range", f"bytes */{size}")
                            self.send_header("Content-Length", "0")
                            self.end_headers()
                            return
                self.send_response(206 if ranged else 200)
                self.send_header("Content-Type", kind)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", str(end - start + 1))
                if ranged:
                    self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
                for key, value in (extra or {}).items():
                    self.send_header(key, value)
                self.end_headers()
                f.seek(start)
                left = end - start + 1
                try:
                    while left > 0 and (chunk := f.read(min(1 << 20, left))):
                        self.wfile.write(chunk)
                        left -= len(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    self.close_connection = True

        def do_GET(self):
            url = urllib.parse.urlparse(self.path)
            query = dict(urllib.parse.parse_qsl(url.query))
            path = url.path.rstrip("/")
            if path.startswith("/automix/v1/batch/"):
                job = self._batch(path)
                if not job:
                    return self._send(404, {"error": "not found"})
                kind, track_id = job
                if kind == "manifest":
                    with worker.lock:
                        pending = [i for i in worker.pending if i != worker.current]
                    items = [{"id": i, "suffix": os.path.splitext(worker.meta[i]["path"])[1],
                              "size": worker.meta[i]["size"]} for i in pending if i in worker.meta]
                    return self._send(200, {"version": ANALYSIS_VERSION, "tracks": items})
                if kind == "file" and track_id in worker.meta:
                    file_path = worker.meta[track_id]["path"]
                    try:
                        size = os.path.getsize(file_path)
                        self.send_response(200)
                        self.send_header("Content-Type", "application/octet-stream")
                        self.send_header("Content-Length", str(size))
                        self.end_headers()
                        with open(file_path, "rb") as f:
                            while chunk := f.read(1 << 20):
                                self.wfile.write(chunk)
                    except OSError as exc:
                        return self._send(500, {"error": str(exc)})
                    return
                return self._send(404, {"error": "not found"})
            if path.startswith("/automix/v1/landing/song/"):
                return self._landing_song(path.rsplit("/", 1)[1])
            if path == "/automix/v1/health":
                return self._send(200, {"ok": True, "features": ["playlistEdit", "songEdit"]})
            if not path.startswith("/automix/v1/"):
                return self._send(404, {"error": "not found"})
            if not auth.check(query):
                return self._send(401, {"error": "invalid credentials"})
            if path == "/automix/v1/status":
                counts = store.counts()
                return self._send(200, {"analysisVersion": ANALYSIS_VERSION, "planVersion": planner.PLAN_VERSION,
                                        "tracks": len(worker.meta), "analysed": counts.get("ok", 0),
                                        "failed": counts.get("error", 0), "queued": len(worker.pending),
                                        "working": worker.current})
            if path == "/automix/v1/plan":
                a_id, b_id = query.get("from"), query.get("to")
                if not a_id or not b_id:
                    return self._send(400, {"error": "from and to are required"})
                return self._send(200, self._plan(a_id, b_id))
            if path == "/automix/v1/showcase":
                limit = min(query_int(query, "limit", 50), 100)
                return self._send(200, {"ids": showcase.cached(store, worker, limit)})
            if path == "/automix/v1/matches":
                a_id = query.get("from")
                a = store.get(a_id) if a_id else None
                if not a:
                    return self._send(200, {"matches": []})
                limit = min(query_int(query, "limit", 12), 30)
                found = []
                for b_id, meta_b in list(worker.meta.items()):
                    if b_id == a_id:
                        continue
                    b = store.get(b_id)
                    if not b:
                        continue
                    result = planner.plan(a, b, worker.meta.get(a_id, {}), meta_b)
                    if result["mode"] == "beatmatch":
                        stretch = abs(result["a"].get("rate", 1) - 1) + abs(result["b"].get("rate", 1) - 1)
                        found.append((stretch, b_id, result["reason"]))
                found.sort()
                return self._send(200, {"matches": [{"id": i, "reason": r} for _, i, r in found[:limit]]})
            if path == "/automix/v1/yt/clients":
                try:
                    return self._send(200, yt.client_table())
                except Exception as exc:
                    return self._send(503, {"error": str(exc)[-300:]})
            if path.startswith("/automix/v1/yt/audio/"):
                return self._yt_audio(path.rsplit("/", 1)[-1])
            if path.startswith("/automix/v1/yt/import/"):
                job = yt.import_status(path.rsplit("/", 1)[-1])
                return self._send(200, job) if job else self._send(404, {"error": "no such import"})
            if path.startswith("/automix/v1/analysis/"):
                data = store.get(path.rsplit("/", 1)[-1])
                return self._send(200, data) if data else self._send(404, {"error": "not analysed"})
            return self._send(404, {"error": "not found"})

        def _playlist_post(self, path: str, query: dict[str, str]):
            """POST /automix/v1/playlists/<id>/edit (JSON body, see playlists.edit) or /<id>/trash."""
            parts = path.split("/")
            if len(parts) != 6 or parts[5] not in ("edit", "trash"):
                return self._send(404, {"error": "not found"})
            if not auth.check(query):
                return self._send(401, {"error": "invalid credentials"})
            playlist_id, action, user = parts[4], parts[5], query["u"]
            try:
                if action == "trash":
                    result = playlists.delete(NAVIDROME_DB, playlist_id, user)
                    log.info("playlist %s trashed to %s", playlist_id, result["trashedTo"])
                    return self._send(200, result)
                length = min(int(self.headers.get("Content-Length", "0")), 1 << 20)
                body = json.loads(self.rfile.read(length) or b"{}")
                if not isinstance(body, dict):
                    raise ValueError("body must be an object")
                result = playlists.edit(NAVIDROME_DB, playlist_id, user, body)
            except playlists.EditError as error:
                return self._send(error.code, {"error": str(error)})
            except (ValueError, TypeError) as error:
                return self._send(400, {"error": f"bad body: {error}"})
            except OSError as error:
                log.warning("playlist %s edit failed: %s", playlist_id, error)
                return self._send(500, {"error": str(error)})
            synced = playlists.wait_for_import(NAVIDROME_DB, playlist_id, result["expected"], 15)
            if not synced:
                playlists.trigger_scan(NAVIDROME_URL, query)
                synced = playlists.wait_for_import(NAVIDROME_DB, playlist_id, result["expected"], 30)
            log.info("playlist %s rewritten: %d songs, imported=%s", playlist_id, result["songCount"], synced)
            return self._send(200, {"ok": True, "songCount": result["songCount"], "imported": synced})

        def _song_post(self, path: str, query: dict[str, str]):
            """POST /automix/v1/songs/<id>/tags (JSON {field: value}, see songs.FIELDS) or /<id>/trash."""
            parts = path.split("/")
            if len(parts) != 6 or parts[5] not in ("tags", "trash"):
                return self._send(404, {"error": "not found"})
            if not auth.check(query):
                return self._send(401, {"error": "invalid credentials"})
            song_id, action, user = parts[4], parts[5], query["u"]
            try:
                if action == "trash":
                    result = songs.trash(NAVIDROME_DB, song_id, user)
                    log.info("song %s trashed to %s", song_id, result["trashedTo"])
                    return self._send(200, result)
                length = min(int(self.headers.get("Content-Length", "0")), 1 << 16)
                body = json.loads(self.rfile.read(length) or b"{}")
                if not isinstance(body, dict):
                    raise ValueError("body must be an object")
                result = songs.retag(NAVIDROME_DB, song_id, user, body)
            except songs.SongError as error:
                return self._send(error.code, {"error": str(error)})
            except (ValueError, TypeError) as error:
                return self._send(400, {"error": f"bad body: {error}"})
            except Exception as error:
                log.warning("song %s %s failed: %s", song_id, action, error)
                return self._send(500, {"error": str(error)})
            rescanned = songs.wait_for_rescan(NAVIDROME_DB, song_id, result["updated"], 15)
            if not rescanned:
                playlists.trigger_scan(NAVIDROME_URL, query)
                rescanned = songs.wait_for_rescan(NAVIDROME_DB, song_id, result["updated"], 30)
            log.info("song %s retagged %s, rescanned=%s", song_id, sorted(body), rescanned)
            return self._send(200, {"ok": True, "rescanned": rescanned})

        def do_HEAD(self):
            if urllib.parse.urlparse(self.path).path.rstrip("/") == "/automix/v1/recognize":
                return self._send(200, {"ok": True})
            return self._send(404, {"error": "not found"})

        def _recognize(self, query: dict[str, str]):
            deadline = time.monotonic() + recognize.TIMEOUT_SECONDS
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = 0
            if not 0 < length <= recognize.MAX_CLIP_BYTES:
                self.close_connection = True
                return self._send(413, {"error": "clip must be 1 byte to 2 MB"})
            try:
                authorized = auth.check(query, timeout=1.5, raise_unavailable=True)
            except Exception:
                self.close_connection = True
                return self._send(503, {"error": "could not reach Navidrome to check credentials"})
            if not authorized:
                self.close_connection = True
                return self._send(401, {"error": "invalid credentials"})
            clip = bytearray()
            upload_deadline = min(deadline, time.monotonic() + 3)
            try:
                while len(clip) < length:
                    remaining = upload_deadline - time.monotonic()
                    if remaining <= 0:
                        raise TimeoutError
                    self.connection.settimeout(remaining)
                    chunk = self.rfile.read1(length - len(clip))
                    if not chunk:
                        break
                    clip.extend(chunk)
            except (TimeoutError, ConnectionError):
                self.close_connection = True
                return self._send(408, {"error": "audio upload timed out"})
            finally:
                self.connection.settimeout(self.timeout)
            if len(clip) != length or clip[:4] != b"RIFF":
                self.close_connection = True
                return self._send(400, {"error": "clip must be a complete WAV file"})
            try:
                return self._send(200, recognize.recognize(bytes(clip), deadline))
            except recognize.RecognitionFailed as error:
                log.warning("recognition failed: %s", error)
                return self._send(502, {"error": str(error)})

        def do_POST(self):
            url = urllib.parse.urlparse(self.path)
            query = dict(urllib.parse.parse_qsl(url.query))
            if url.path.rstrip("/") == "/automix/v1/recognize":
                return self._recognize(query)
            # Legacy POST handlers can reject requests before consuming the body.
            self.close_connection = True
            if url.path.startswith("/automix/v1/batch/"):
                job = self._batch(url.path.rstrip("/"))
                if not job or job[0] != "result" or job[1] not in worker.meta:
                    return self._send(404, {"error": "not found"})
                try:
                    length = min(int(self.headers.get("Content-Length", "0")), 16 << 20)
                    data = json.loads(self.rfile.read(length))
                except (ValueError, TypeError):
                    return self._send(400, {"error": "bad body"})
                if not isinstance(data, dict):
                    return self._send(400, {"error": "bad body"})
                if data.get("version") != ANALYSIS_VERSION or not isinstance(data.get("beats"), list):
                    return self._send(409, {"error": f"analysis version must be {ANALYSIS_VERSION}"})
                t = worker.meta[job[1]]
                store.put(job[1], t["path"], t["size"], t["updated"], data, None)
                with worker.lock:
                    if job[1] in worker.pending:
                        worker.pending.remove(job[1])
                log.info("imported external analysis %s (%.1f BPM): %s", job[1], data.get("bpm") or 0,
                         os.path.basename(t["path"]))
                return self._send(200, {"ok": True})
            if url.path.rstrip("/") == "/automix/v1/yt/import":
                if not auth.check(query):
                    return self._send(401, {"error": "invalid credentials"})
                if not songs.is_admin(NAVIDROME_DB, query["u"]):
                    return self._send(403, {"error": "only an admin can add songs to the library"})
                try:
                    length = min(int(self.headers.get("Content-Length", "0")), 1 << 16)
                    body = json.loads(self.rfile.read(length) or b"{}")
                except ValueError:
                    return self._send(400, {"error": "bad body"})
                if not isinstance(body, dict):
                    return self._send(400, {"error": "bad body"})
                video_id = str(body.get("videoId", ""))
                if not VIDEO_ID.match(video_id):
                    return self._send(400, {"error": "bad video id"})
                meta = {k: str(body[k]) for k in ("title", "artist", "album", "year") if body.get(k)}
                return self._send(200, yt.start_import(video_id, meta, query))
            if url.path.startswith("/automix/v1/songs/"):
                return self._song_post(url.path.rstrip("/"), query)
            if url.path.startswith("/automix/v1/playlists/"):
                return self._playlist_post(url.path.rstrip("/"), query)
            if url.path.rstrip("/") != "/automix/v1/plans":
                return self._send(404, {"error": "not found"})
            if not auth.check(query):
                return self._send(401, {"error": "invalid credentials"})
            try:
                length = min(int(self.headers.get("Content-Length", "0")), 1 << 20)
                pairs = json.loads(self.rfile.read(length) or b"{}").get("pairs", [])[:50]
            except (ValueError, AttributeError, TypeError):
                return self._send(400, {"error": "bad body"})
            if not isinstance(pairs, list) or not all(
                    isinstance(p, (list, tuple)) and len(p) == 2 and all(isinstance(x, str) for x in p) for p in pairs):
                return self._send(400, {"error": "pairs must be a list of [from, to] strings"})
            return self._send(200, {"plans": [self._plan(str(a), str(b)) for a, b in pairs]})

    return Handler


def main():
    logging.basicConfig(level=os.environ.get("AUTOMIX_LOG", "INFO"), format="%(asctime)s %(levelname)s %(message)s")
    store = Store(os.path.join(DATA_DIR, "analysis.db"))
    worker = Worker(store)
    worker.rescan()
    worker.start()
    Scanner(worker).start()
    yt = YouTube()
    yt.start()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), make_handler(store, worker, Auth(), yt))
    log.info("AutoMix listening on :%d, %d tracks, %d queued", PORT, len(worker.meta), len(worker.pending))
    server.serve_forever()


if __name__ == "__main__":
    main()
