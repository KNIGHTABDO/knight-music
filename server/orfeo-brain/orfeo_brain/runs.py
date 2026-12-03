"""Durable runs: each chat turn is a run with a replayable event list, kept in sqlite.

Same idea as Hermes's /v1/runs: the app can drop the stream and reattach later, and see the whole run again.
"""
import json
import os
import sqlite3
import threading
import time
import uuid

from . import agy

TERMINAL = ("completed", "failed", "cancelled")
MAX_PARALLEL = int(os.environ.get("ORFEO_BRAIN_MAX_PARALLEL", "3"))


class Run:
    def __init__(self, run_id, session_id, prompt):
        self.id = run_id
        self.session_id = session_id
        self.prompt = prompt
        self.status = "queued"
        self.output = ""
        self.error = None
        self.events = []
        self.created = time.time()
        self.cond = threading.Condition()
        self.turn = None
        self.stop_requested = False

    def emit(self, ev):
        with self.cond:
            ev.setdefault("run_id", self.id)
            self.events.append(ev)
            self.cond.notify_all()

    def finish(self, status, output="", error=None):
        with self.cond:
            self.status = status
            self.output = output
            self.error = error
            self.cond.notify_all()

    def view(self):
        return {"run_id": self.id, "id": self.id, "session_id": self.session_id, "status": self.status,
                "completed": self.status in TERMINAL, "output": self.output, "error": self.error,
                "created_at": self.created}


class Store:
    def __init__(self, data_dir, workspace, tools_dir):
        os.makedirs(data_dir, exist_ok=True)
        self.workspace = workspace
        self.tools_dir = tools_dir
        self.db_path = os.path.join(data_dir, "brain.db")
        self.runs = {}
        self.lock = threading.Lock()
        self.session_locks = {}
        self.slots = threading.Semaphore(MAX_PARALLEL)
        with self._db() as db:
            db.execute("create table if not exists sessions(session_id text primary key, conversation_id text,"
                       " updated real)")
            db.execute("create table if not exists runs(id text primary key, session_id text, status text,"
                       " output text, error text, created real, events text)")
            # A run that was live when the service stopped can't finish any more.
            db.execute("update runs set status='failed', error='the brain restarted during this run'"
                       " where status not in ('completed','failed','cancelled')")

    def _db(self):
        return sqlite3.connect(self.db_path, timeout=10)

    # sessions: the app's session_id -> agy conversation id
    def conversation(self, session_id):
        with self._db() as db:
            r = db.execute("select conversation_id from sessions where session_id=?", (session_id,)).fetchone()
        return r[0] if r else None

    def set_conversation(self, session_id, conv):
        with self._db() as db:
            db.execute("insert into sessions values(?,?,?) on conflict(session_id) do update set"
                       " conversation_id=excluded.conversation_id, updated=excluded.updated",
                       (session_id, conv, time.time()))

    def save(self, run):
        with self._db() as db:
            db.execute("insert or replace into runs values(?,?,?,?,?,?,?)",
                       (run.id, run.session_id, run.status, run.output, run.error, run.created,
                        json.dumps(run.events)))

    def get(self, run_id):
        with self.lock:
            run = self.runs.get(run_id)
        if run:
            return run
        with self._db() as db:
            r = db.execute("select id, session_id, status, output, error, created, events from runs where id=?",
                           (run_id,)).fetchone()
        if not r:
            return None
        run = Run(r[0], r[1], "")
        run.status, run.output, run.error, run.created = r[2], r[3] or "", r[4], r[5]
        run.events = json.loads(r[6] or "[]")
        return run

    def start(self, session_id, prompt):
        run = Run("run_" + uuid.uuid4().hex[:16], session_id or "default", prompt)
        with self.lock:
            self.runs[run.id] = run
            lock = self.session_locks.setdefault(run.session_id, threading.Lock())
        self.save(run)
        threading.Thread(target=self._work, args=(run, lock), daemon=True).start()
        return run

    def stop(self, run):
        run.stop_requested = True
        if run.turn:
            run.turn.cancel()
        elif run.status == "queued":
            self._end(run, "cancelled", error="stopped")

    def _work(self, run, session_lock):
        with session_lock, self.slots:
            if run.stop_requested:
                return self._end(run, "cancelled", error="stopped")
            run.status = "running"
            run.emit({"event": "run.started"})
            conv = self.conversation(run.session_id)
            res = self._turn(run, conv)
            # A stale conversation id (agy lost it) fails fast with no text: retry once as a new conversation.
            if conv and not res["ok"] and not res["output"] and not res["saw_result"] and not run.stop_requested:
                res = self._turn(run, None)
            if res.get("conversation_id"):
                self.set_conversation(run.session_id, res["conversation_id"])
            if run.stop_requested:
                return self._end(run, "cancelled", res["output"], "stopped")
            if res["ok"]:
                return self._end(run, "completed", res["output"])
            self._end(run, "failed", res["output"], res["error"])

    def _turn(self, run, conv):
        run.turn = agy.Turn(run.prompt, self.workspace, conv, run.emit, self.tools_dir)
        try:
            return run.turn.run()
        except OSError as e:
            return {"ok": False, "conversation_id": conv, "output": "", "error": f"could not start agy: {e}",
                    "saw_result": False}
        finally:
            run.turn = None

    def _end(self, run, status, output="", error=None):
        if status == "completed":
            run.emit({"event": "run.completed", "output": output})
        elif status == "cancelled":
            run.emit({"event": "run.cancelled", "output": output})
        else:
            run.emit({"event": "run.failed", "error": {"message": error or "Knight failed"}})
        run.finish(status, output, error)
        self.save(run)
        with self.lock:
            self.runs.pop(run.id, None)
        self._prune()

    def _prune(self):
        with self._db() as db:
            db.execute("delete from runs where created < ?", (time.time() - 7 * 86400,))
