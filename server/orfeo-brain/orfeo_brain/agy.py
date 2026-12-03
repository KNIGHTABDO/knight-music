"""Runs one agy turn and turns its stream-json lines into Hermes-style run events."""
import collections
import json
import os
import queue
import signal
import subprocess
import threading
import time

AGY = os.environ.get("ORFEO_AGY_BIN", os.path.expanduser("~/.local/bin/agy"))
MODEL = os.environ.get("ORFEO_AGY_MODEL", "gemini-4-hydrogen-medium")
IDLE_LIMIT = int(os.environ.get("ORFEO_AGY_IDLE_SECONDS", "300"))
HARD_LIMIT = int(os.environ.get("ORFEO_AGY_HARD_SECONDS", "1200"))


class Turn:
    """One agy process. `emit(event_dict)` gets every mapped event; `run()` returns the final dict."""

    def __init__(self, prompt, workspace, conversation_id, emit, tools_dir):
        self.prompt = prompt
        self.workspace = workspace
        self.conversation_id = conversation_id
        self.emit = emit
        self.tools_dir = tools_dir
        self.proc = None
        self.cancelled = False
        self.text = ""
        self._last_kind = None
        self._tools = {}  # step_index -> started?

    def cmd(self):
        c = [AGY, "-p", self.prompt, "--model", MODEL, "--output-format", "stream-json",
             "--dangerously-skip-permissions", "--print-timeout", f"{HARD_LIMIT}s"]
        if self.conversation_id:
            c += ["--conversation", self.conversation_id]
        return c

    def cancel(self):
        self.cancelled = True
        self._kill()

    def _kill(self):
        if self.proc and self.proc.poll() is None:
            try:
                os.killpg(self.proc.pid, signal.SIGTERM)
                time.sleep(1)
                if self.proc.poll() is None:
                    os.killpg(self.proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass

    def run(self):
        """Returns {"ok", "conversation_id", "output", "error", "saw_result"}."""
        env = dict(os.environ)
        env["PATH"] = self.tools_dir + os.pathsep + env.get("PATH", "")
        self.proc = subprocess.Popen(self.cmd(), cwd=self.workspace, env=env, stdin=subprocess.DEVNULL,
                                     stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                     start_new_session=True)
        lines = queue.Queue()
        err_tail = collections.deque(maxlen=40)

        def pump_out():
            for line in self.proc.stdout:
                lines.put(line)
            lines.put(None)

        def pump_err():
            for line in self.proc.stderr:
                err_tail.append(line)

        threading.Thread(target=pump_out, daemon=True).start()
        threading.Thread(target=pump_err, daemon=True).start()
        started = last = time.monotonic()
        result = None
        conv = self.conversation_id
        while True:
            try:
                line = lines.get(timeout=5)
            except queue.Empty:
                t = time.monotonic()
                if t - last > IDLE_LIMIT or t - started > HARD_LIMIT:
                    self._kill()
                    return self._done(False, conv, "Knight took too long and was stopped.", err_tail)
                continue
            if line is None:
                break
            last = time.monotonic()
            try:
                ev = json.loads(line)
            except ValueError:
                continue
            kind = ev.get("event")
            if kind == "init":
                conv = ev.get("conversation_id") or conv
            elif kind == "step_update":
                self._step(ev.get("step_update") or {})
            elif kind == "result":
                result = ev.get("result") or {}
                conv = result.get("conversation_id") or conv
        self.proc.wait()
        if self.cancelled:
            return self._done(False, conv, "cancelled", err_tail)
        if result and str(result.get("status", "")).upper() == "SUCCESS":
            out = self.text.strip() or (result.get("response") or "").strip()
            return {"ok": True, "conversation_id": conv, "output": out, "error": None, "saw_result": True}
        msg = (result or {}).get("error") or (result or {}).get("response") or "".join(list(err_tail)[-5:]).strip()
        return self._done(False, conv, msg or f"agy exited with code {self.proc.returncode}", err_tail,
                          saw_result=bool(result))

    def _done(self, ok, conv, error, err_tail, saw_result=False):
        return {"ok": ok, "conversation_id": conv, "output": self.text.strip(), "error": error,
                "saw_result": saw_result}

    def _step(self, s):
        stype = s.get("step_type")
        idx = s.get("step_index")
        if stype == "agent_response":
            delta = s.get("text_delta") or ""
            if delta:
                if self._last_kind != ("resp", idx) and self.text and not self.text.endswith("\n\n"):
                    self._text("\n\n")
                self._last_kind = ("resp", idx)
                self._text(delta)
        elif stype == "tool":
            self._last_kind = ("tool", idx)
            info = s.get("tool_info") or {}
            name, args, preview = tool_view(s.get("tool_name") or info.get("name") or "tool",
                                            info.get("parameters") or {})
            tid = f"{s.get('conversation_id', 'c')}-{idx}"
            base = {"id": tid, "tool_call_id": tid, "tool_name": name, "args": args, "preview": preview}
            if not self._tools.get(idx):
                self._tools[idx] = True
                self.emit(dict(base, event="tool.started"))
            if s.get("state") == "DONE":
                outp = info.get("output")
                self.emit(dict(base, event="tool.completed", status="completed",
                               output=(outp[:2000] if isinstance(outp, str) else outp)))

    def _text(self, t):
        self.text += t
        self.emit({"event": "message.delta", "delta": t})


def tool_view(name, params):
    """Names and args the app's ToolStepLabel understands: shell commands look like Hermes's terminal tool."""
    cmd = params.get("CommandLine") or params.get("command")
    if cmd:
        first = cmd.strip().split()
        if len(first) >= 2 and first[0].endswith("orfeo-tool"):
            return first[1], {"command": cmd}, cmd
        return "terminal", {"command": cmd}, cmd
    args = {k: v for k, v in params.items() if isinstance(v, (str, int, float, bool))}
    preview = next((str(v) for v in args.values() if isinstance(v, str)), "")
    return name, args, preview[:200]
