"""orfeo-brain: Knight's brain on Gemini (agy), speaking the same HTTP run API as Hermes.

The app (HermesClient.swift) can't tell the difference: /health, /v1/models, /v1/runs, /v1/runs/<id>,
/v1/runs/<id>/events (SSE), /v1/runs/<id>/stop. All but /health need `Authorization: Bearer <API_SERVER_KEY>`.
"""
import hmac
import json
import os
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .runs import TERMINAL, Store

VERSION = "2.0.0"
HOME = os.environ.get("ORFEO_BRAIN_HOME", os.path.expanduser("~/orfeo-brain"))
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_env(path):
    try:
        with open(path) as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    except OSError:
        pass


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    store = None
    key = ""

    def log_message(self, fmt, *a):
        sys.stderr.write("%s %s\n" % (self.address_string(), fmt % a))

    def send(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def authed(self):
        got = self.headers.get("Authorization", "")
        ok = bool(self.key) and hmac.compare_digest(got.encode(), f"Bearer {self.key}".encode())
        if not ok:
            self.send(401, {"error": {"message": "invalid API key", "type": "auth"}})
        return ok

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        try:
            return json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            return None

    def do_GET(self):
        path = self.path.split("?")[0].rstrip("/")
        if path == "/health":
            return self.send(200, {"status": "ok", "platform": "orfeo-brain", "version": VERSION})
        if not self.authed():
            return
        if path == "/v1/models":
            return self.send(200, {"object": "list", "data": [
                {"id": "hermes-knight", "object": "model", "owned_by": "orfeo-brain"}]})
        m = re.fullmatch(r"/v1/runs/([\w-]+)(/events)?", path)
        if not m:
            return self.send(404, {"error": {"message": "not found"}})
        run = self.store.get(m.group(1))
        if not run:
            return self.send(404, {"error": {"message": "no such run"}})
        if m.group(2):
            return self.stream(run)
        return self.send(200, run.view())

    def do_POST(self):
        path = self.path.split("?")[0].rstrip("/")
        if not self.authed():
            return
        if path == "/v1/runs":
            b = self.body()
            if not isinstance(b, dict) or not str(b.get("input") or "").strip():
                return self.send(400, {"error": {"message": "input is required"}})
            text = b["input"] if isinstance(b["input"], str) else json.dumps(b["input"])
            run = self.store.start(str(b.get("session_id") or "default"), text)
            return self.send(202, {"run_id": run.id, "status": run.status})
        m = re.fullmatch(r"/v1/runs/([\w-]+)/stop", path)
        if m:
            run = self.store.get(m.group(1))
            if not run:
                return self.send(404, {"error": {"message": "no such run"}})
            self.store.stop(run)
            return self.send(200, {"run_id": run.id, "status": "stopping"})
        return self.send(404, {"error": {"message": "not found"}})

    def stream(self, run):
        """SSE: replay every event from the start, then follow live; ping every 15 s; end with [DONE]."""
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        sent = 0
        try:
            while True:
                with run.cond:
                    if sent >= len(run.events) and run.status not in TERMINAL:
                        run.cond.wait(timeout=15)
                    batch = run.events[sent:]
                    done = run.status in TERMINAL
                if batch:
                    for ev in batch:
                        self.wfile.write(f"event: {ev.get('event', 'message')}\ndata: {json.dumps(ev)}\n\n".encode())
                    sent += len(batch)
                elif not done:
                    self.wfile.write(b": ping\n\n")
                self.wfile.flush()
                if done and sent >= len(run.events):
                    self.wfile.write(b"data: [DONE]\n\n")
                    self.wfile.flush()
                    return
        except (BrokenPipeError, ConnectionResetError):
            return


def main():
    load_env(os.path.join(HOME, ".env"))
    host = os.environ.get("ORFEO_BRAIN_HOST", "127.0.0.1")
    port = int(os.environ.get("ORFEO_BRAIN_PORT", "8650"))
    Handler.key = os.environ.get("API_SERVER_KEY", "")
    if not Handler.key:
        sys.exit("API_SERVER_KEY is missing (put it in %s/.env)" % HOME)
    workspace = os.environ.get("ORFEO_BRAIN_WORKSPACE", os.path.join(HERE, "workspace"))
    tools_dir = os.environ.get("ORFEO_BRAIN_TOOLS", os.path.join(HOME, "bin"))
    Handler.store = Store(os.path.join(HOME, "data"), workspace, tools_dir)
    srv = ThreadingHTTPServer((host, port), Handler)
    srv.daemon_threads = True
    print(f"orfeo-brain {VERSION} on http://{host}:{port} (workspace {workspace})", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
