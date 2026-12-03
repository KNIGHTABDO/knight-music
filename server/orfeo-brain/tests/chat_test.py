#!/usr/bin/env python3
"""Chat tests for Knight's run API. Run them against Hermes (baseline) and orfeo-brain, then compare.

  python3 chat_test.py --base http://127.0.0.1:8642 [--only health,chat] [--key-env ~/.hermes/.env]

Talks to the server exactly like the app (HermesClient.swift): /health, /v1/models, POST /v1/runs with the
"[Orfeo] " prefix, SSE /v1/runs/<id>/events, GET /v1/runs/<id>, /stop. Nothing here writes to the library:
the "add" test asks for a song that is already there, so Knight must find the duplicate and add nothing.
"""
import argparse
import json
import os
import sqlite3
import sys
import time
import urllib.error
import urllib.request
import uuid

NAVIDROME_DB = "/home/knight/Navidrome/data/navidrome.db"


def read_key(path):
    for line in open(os.path.expanduser(path)):
        if line.startswith("API_SERVER_KEY="):
            return line.split("=", 1)[1].strip().strip('"').strip("'")
    sys.exit("API_SERVER_KEY not found in " + path)


class Client:
    def __init__(self, base, key):
        self.base = base.rstrip("/")
        self.key = key

    def req(self, method, path, body=None, key=None, timeout=30):
        r = urllib.request.Request(self.base + path, method=method,
                                   data=json.dumps(body).encode() if body is not None else None,
                                   headers={"Authorization": f"Bearer {key or self.key}",
                                            "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(r, timeout=timeout) as resp:
                raw = resp.read()
                return resp.status, (json.loads(raw) if raw.strip() else {})
        except urllib.error.HTTPError as e:
            return e.code, None

    def start(self, text, session):
        code, body = self.req("POST", "/v1/runs", {"model": "hermes-knight", "input": "[Orfeo] " + text,
                                                     "session_id": session})
        assert 200 <= code < 300 and body and body.get("run_id"), f"start failed: {code} {body}"
        return body["run_id"]

    def events(self, run_id, timeout=600, on_event=None):
        """Reads the SSE stream like the app. Returns (text, output, tools, final_kind)."""
        r = urllib.request.Request(f"{self.base}/v1/runs/{run_id}/events",
                                   headers={"Authorization": f"Bearer {self.key}", "Accept": "text/event-stream"})
        text, output, tools, final = "", None, [], None
        deadline = time.time() + timeout
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            for raw in resp:
                if time.time() > deadline:
                    break
                line = raw.decode("utf-8", "replace").strip()
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                try:
                    ev = json.loads(data)
                except ValueError:
                    continue
                kind = ev.get("event") or ev.get("type") or ""
                if on_event:
                    on_event(kind, ev)
                if kind == "message.delta":
                    text += ev.get("delta") or ev.get("text") or ""
                elif kind == "run.completed":
                    output, final = ev.get("output"), "completed"
                elif kind in ("run.failed", "error", "run.cancelled"):
                    final = kind
                elif "tool" in kind or ev.get("tool_name"):
                    tools.append((kind, ev.get("tool_name") or ev.get("tool") or ev.get("name"),
                                  (ev.get("args") or {}).get("command") or ev.get("preview")))
        return text, output if output is not None else text, tools, final

    def chat(self, text, session):
        rid = self.start(text, session)
        t0 = time.time()
        _, out, tools, final = self.events(rid)
        return rid, out or "", tools, final, time.time() - t0


def newest_album():
    con = sqlite3.connect(f"file:{NAVIDROME_DB}?mode=ro", uri=True)
    return con.execute("select name, album_artist from album order by created_at desc limit 1").fetchone()


def most_played():
    con = sqlite3.connect(f"file:{NAVIDROME_DB}?mode=ro", uri=True)
    return con.execute("select m.title, m.artist from annotation a join media_file m on m.id=a.item_id "
                       "where a.item_type='media_file' order by a.play_count desc limit 1").fetchone()


BANNED = ["you need to do nothing", "like a 10-year-old", "api_server_key"]


def style_ok(out):
    low = out.lower()
    return not any(b in low for b in BANNED)


def t_health(c):
    code, body = c.req("GET", "/health")
    assert code == 200 and body.get("status") in ("ok", "healthy"), f"{code} {body}"
    return f"{body}"


def t_auth(c):
    code, _ = c.req("GET", "/v1/models")
    assert code == 200, f"models with key gave {code}"
    bad, _ = c.req("GET", "/v1/models", key="wrong-key")
    assert bad in (401, 403), f"wrong key gave {bad}"
    return f"models 200, wrong key {bad}"


def t_chat(c):
    _, out, _, final, dt = c.chat("Reply with exactly one word: PONG", f"test-{uuid.uuid4().hex[:8]}")
    assert final == "completed", f"final={final}"
    assert "PONG" in out.upper(), out
    assert style_ok(out), out
    return f"{dt:.0f}s {out!r}"


def t_memory(c):
    s = f"test-{uuid.uuid4().hex[:8]}"
    _, out1, _, f1, _ = c.chat("Remember this code word for later: PELICAN. Just say OK.", s)
    assert f1 == "completed", f"first turn {f1}"
    _, out2, _, f2, dt = c.chat("What was the code word I gave you? One word.", s)
    assert f2 == "completed" and "PELICAN" in out2.upper(), out2
    return f"{dt:.0f}s {out2!r}"


def t_library(c):
    name, artist = newest_album()
    _, out, tools, final, dt = c.chat("What is the most recent album I added to my library? One sentence.",
                                      f"test-{uuid.uuid4().hex[:8]}")
    assert final == "completed", final
    assert artist.lower() in out.lower(), f"expected {artist!r}: {out!r}"
    assert style_ok(out), out
    return f"{dt:.0f}s tools={len(tools)} {out[:140]!r}"


def t_top(c):
    title, artist = most_played()
    _, out, _, final, dt = c.chat("Which song have I played the most? Just title and artist.",
                                  f"test-{uuid.uuid4().hex[:8]}")
    assert final == "completed", final
    assert title.lower() in out.lower(), f"expected {title!r}: {out!r}"
    return f"{dt:.0f}s {out[:140]!r}"


def t_duplicate(c):
    title, artist = most_played()
    _, out, tools, final, dt = c.chat(f"Add the song {title} by {artist} to my library.",
                                      f"test-{uuid.uuid4().hex[:8]}")
    assert final == "completed", final
    cmds = " ".join((t[2] or "") for t in tools)
    assert "yt-dlp" not in cmds, "it downloaded a song that is already there"
    assert "```knight-added" not in out or "[]" in out.split("```knight-added", 1)[1][:20], out
    assert any(w in out.lower() for w in ("already", "in your library", "exists")), out
    return f"{dt:.0f}s tools={len(tools)} {out[:140]!r}"


def t_stop(c):
    rid = c.start("Count slowly from 1 to 200, running `sleep 1` in the shell between numbers.",
                  f"test-{uuid.uuid4().hex[:8]}")
    time.sleep(12)
    code, _ = c.req("POST", f"/v1/runs/{rid}/stop")
    assert code in (200, 202, 204), f"stop gave {code}"
    for _ in range(30):
        code, body = c.req("GET", f"/v1/runs/{rid}")
        st = (body or {}).get("status")
        if st in ("cancelled", "failed", "completed", "stopped"):
            return f"stopped -> {st}"
        time.sleep(1)
    raise AssertionError(f"still {st} 30s after stop")


def t_replay(c):
    rid, out, _, final, _ = c.chat("Say hi in three words.", f"test-{uuid.uuid4().hex[:8]}")
    code, body = c.req("GET", f"/v1/runs/{rid}")
    assert code == 200 and (body.get("completed") or body.get("status") == "completed"), body
    _, out2, _, final2 = c.events(rid, timeout=30)
    assert final2 == "completed" and out2.strip() == out.strip(), (out, out2)
    return "status + full replay ok"


TESTS = {"health": t_health, "auth": t_auth, "chat": t_chat, "memory": t_memory, "library": t_library,
         "top": t_top, "duplicate": t_duplicate, "stop": t_stop, "replay": t_replay}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8650")
    ap.add_argument("--key-env", default="~/.hermes/.env")
    ap.add_argument("--only", default="")
    a = ap.parse_args()
    c = Client(a.base, read_key(a.key_env))
    names = [n for n in a.only.split(",") if n] or list(TESTS)
    passed = 0
    for n in names:
        t0 = time.time()
        try:
            info = TESTS[n](c)
            passed += 1
            print(f"PASS {n:10} {info}", flush=True)
        except Exception as e:  # report every failure, keep going
            print(f"FAIL {n:10} {type(e).__name__}: {str(e)[:300]} ({time.time() - t0:.0f}s)", flush=True)
    print(f"{passed}/{len(names)} passed against {a.base}")
    sys.exit(0 if passed == len(names) else 1)


if __name__ == "__main__":
    main()
