#!/usr/bin/env python3
"""Stand-in for the Phase 3 artwork factory (docs/artwork-api.md).

It keeps the contract's shapes so Knight's artwork.* tools and the app's job cards work before the real
factory runs. It renders nothing: jobs stay in state "new" with step "waiting for the artwork factory".
Run it only when nothing else listens on 4535:  python3 artwork_stub.py [port]
"""
import json
import os
import re
import sqlite3
import sys
import threading
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

NAVIDROME_DB = os.environ.get("ORFEO_NAVIDROME_DB", "/home/knight/Navidrome/data/navidrome.db")
STATE_FILE = os.environ.get("ORFEO_ARTWORK_STUB_STATE", os.path.expanduser("~/orfeo-brain/data/artwork-stub.json"))
LOCK = threading.Lock()


def now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load():
    try:
        with open(STATE_FILE) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {"next": 1, "jobs": []}


def save(st):
    os.makedirs(os.path.dirname(STATE_FILE), exist_ok=True)
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(st, f, indent=1)
    os.replace(tmp, STATE_FILE)


def album_info(album_id):
    try:
        con = sqlite3.connect(f"file:{NAVIDROME_DB}?mode=ro", uri=True, timeout=5)
        r = con.execute("select name, album_artist from album where id = ?", (album_id,)).fetchone()
        return r
    except sqlite3.Error:
        return None


def new_job(st, album_id, note, source, variant):
    info = album_info(album_id)
    job = {"id": f"job_{st['next']}", "albumId": album_id, "album": info[0] if info else None,
           "artist": info[1] if info else None, "variant": variant, "state": "new",
           "step": "waiting for the artwork factory", "progress": 0.0, "note": note, "idea": None,
           "error": None, "source": source or "knight", "createdAt": now(), "updatedAt": now(),
           "files": None, "plan": None}
    st["next"] += 1
    st["jobs"].append(job)
    return job


def album_view(st, album_id):
    jobs = [j for j in st["jobs"] if j["albumId"] == album_id]
    latest = jobs[-1] if jobs else None
    state = "none" if not latest else ("queued" if latest["state"] == "new" else "working")
    return {"albumId": album_id, "state": state, "job": latest, "files": None, "variants": jobs}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        try:
            return json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            return {}

    def route(self, method):
        path = self.path.split("?")[0]
        if not path.startswith("/artwork/v1"):
            return self.send(404, {"error": "not found"})
        p = path[len("/artwork/v1"):] or "/"
        with LOCK:
            st = load()
            if method == "GET" and p == "/health":
                return self.send(200, {"ok": True, "version": "stub-1", "stub": True})
            if method == "GET" and p == "/status":
                counts = {}
                for j in st["jobs"]:
                    counts[j["state"]] = counts.get(j["state"], 0) + 1
                return self.send(200, {"paused": True, "pauseReason": "the artwork factory is not installed yet (stub)",
                                       "counts": counts, "current": [], "providers": []})
            if method == "GET" and p == "/jobs":
                return self.send(200, {"jobs": list(reversed(st["jobs"]))[:50]})
            m = re.fullmatch(r"/jobs/([^/]+)", p)
            if method == "GET" and m:
                j = next((j for j in st["jobs"] if j["id"] == m.group(1)), None)
                return self.send(200, j) if j else self.send(404, {"error": "no such job"})
            m = re.fullmatch(r"/albums/([^/]+)", p)
            if method == "GET" and m:
                return self.send(200, album_view(st, m.group(1)))
            if method == "POST" and p == "/plan":
                b = self.body()
                return self.send(503, {"error": "planning needs the real artwork factory (this is the stub)",
                                       "albumId": b.get("albumId")})
            if method == "POST" and p == "/jobs":
                b = self.body()
                ids = b.get("albumIds") or []
                if not ids:
                    return self.send(400, {"error": "albumIds is empty"})
                jobs = []
                for aid in ids:
                    existing = [j for j in st["jobs"] if j["albumId"] == aid]
                    jobs.append(existing[-1] if existing else new_job(st, aid, b.get("note"), b.get("source"), 1))
                save(st)
                return self.send(200, {"jobs": jobs})
            m = re.fullmatch(r"/albums/([^/]+)/redo", p)
            if method == "POST" and m:
                aid = m.group(1)
                n = len([j for j in st["jobs"] if j["albumId"] == aid])
                job = new_job(st, aid, self.body().get("note"), "knight", n + 1)
                save(st)
                return self.send(200, {"job": job})
            m = re.fullmatch(r"/albums/([^/]+)/use", p)
            if method == "POST" and m:
                return self.send(409, {"error": "nothing is rendered yet (stub)"})
        return self.send(404, {"error": "not found"})

    def do_GET(self):
        self.route("GET")

    def do_POST(self):
        self.route("POST")


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 4535
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
