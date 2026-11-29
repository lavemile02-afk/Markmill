"""Line-delimited JSON over stdin/stdout.

The app sends one JSON object per line on stdin; the engine answers with one
JSON object per line on stdout. Logs go to stderr. Every message carries
"v" (protocol version).

App -> engine:
  {"type": "start", "job": {...}}        start a job (see each engine)
  {"type": "stop", "mode": "after_unit"} stop at the next checkpoint
  {"type": "stop", "mode": "now"}        stop as soon as possible
  {"type": "policy", "resources": {...}} change the resource profile of the
                                         running job (resources.py)

Engine -> app:
  {"type": "ready"}
  {"type": "progress", "job_id", "stage", "done", "total", "message"}
  {"type": "checkpoint", "job_id", "state"}
  {"type": "preview", "job_id", "text"}
  {"type": "log", "level", "message"}
  {"type": "result", "job_id", "outputs", "report"}
  {"type": "error", "job_id", "code", "message", "detail"}
  {"type": "stopped", "job_id", "reason"}
  {"type": "recycle", "job_id"}          the engine exits to give its memory
                                         back; the app starts a new engine,
                                         which resumes from the checkpoint

If stdin closes (the app quit or crashed), the engine exits: no orphan
process can survive the app.

stdout belongs to the protocol only. run() keeps a private UTF-8 copy of it
and points the process's stdout (Python, C runtime and Windows handle) at
stderr, so a library that prints (progress bars, model loaders) cannot break
the JSON stream; non-ASCII text cannot hit the Windows code page either.
"""

from __future__ import annotations

import json
import os
import queue
import sys
import threading
import traceback
from collections.abc import Callable
from typing import Any

from markmill_engine.resources import Policy

PROTOCOL_VERSION = 1


class StopRequested(Exception):
    """Raised by Engine.checkpoint() when the app asked to stop."""


class Engine:
    def __init__(self, handler: Callable[["Engine", dict[str, Any]], None]) -> None:
        self._handler = handler
        self._inbox: queue.Queue[dict[str, Any] | None] = queue.Queue()
        self._stop_mode: str | None = None
        self._lock = threading.Lock()
        self.job_id: str | None = None
        self.policy = Policy()
        self._out = sys.stdout

    # ---- output -------------------------------------------------------
    def send(self, message: dict[str, Any]) -> None:
        message = {"v": PROTOCOL_VERSION, **message}
        line = json.dumps(message, ensure_ascii=False)
        with self._lock:
            self._out.write(line + "\n")
            self._out.flush()

    def progress(self, stage: str, done: int, total: int, message: str = "") -> None:
        self.send({"type": "progress", "job_id": self.job_id, "stage": stage, "done": done, "total": total, "message": message})

    def log(self, message: str, level: str = "info") -> None:
        self.send({"type": "log", "level": level, "message": message})

    def recycle(self) -> None:
        """Exit now so that a fresh process resumes the job from its last
        checkpoint (native memory that grows on long jobs is given back)."""
        self.send({"type": "recycle", "job_id": self.job_id})
        self._out.flush()
        os._exit(0)

    def checkpoint(self, state: dict[str, Any] | None = None, rest: bool = True) -> None:
        """Report a checkpoint; raise StopRequested if a stop was asked.

        With a resource profile that rests the GPU, the engine pauses here
        (the stop request still answers within 0.2 s). rest=False when the
        unit ran in a child engine, which rests by itself."""
        if state is not None:
            self.send({"type": "checkpoint", "job_id": self.job_id, "state": state})
        if self._stop_mode:
            raise StopRequested(self._stop_mode)
        self.policy.apply_torch()
        if rest:
            self.policy.rest(lambda: self._stop_mode is not None)
        else:
            self.policy.start_unit()
        if self._stop_mode:
            raise StopRequested(self._stop_mode)

    def memory_recycle_due(self) -> bool:
        """The job's memory budget is exceeded: the engine should recycle at
        its next saved checkpoint (call recycle() there)."""
        return self.policy.over_memory_budget()

    # ---- input --------------------------------------------------------
    def _read_stdin(self, fd: int) -> None:
        buffer = b""
        for chunk in _read_chunks(fd):
            buffer += chunk
            while b"\n" in buffer:
                raw, buffer = buffer.split(b"\n", 1)
                self._handle_line(raw.decode("utf-8", "replace").strip())
        # stdin closed: the app is gone. Leave immediately (reason on stderr).
        os._exit(0)

    def _handle_line(self, raw: str) -> None:
        if not raw:
            return
        try:
            message = json.loads(raw)
        except json.JSONDecodeError:
            return
        if message.get("type") == "policy":
            self.policy.update(message.get("resources"))
        elif message.get("type") == "stop":
            self._stop_mode = message.get("mode", "after_unit")
            if self._stop_mode == "now" and self.job_id is None:
                os._exit(0)
        else:
            self._inbox.put(message)

    def run(self) -> None:
        self._out = _private_stdout()
        stdin_fd = sys.stdin.fileno()
        sys.stdin = open(os.devnull, encoding="utf-8")  # noqa: SIM115 - nobody else may read our pipe
        threading.Thread(target=self._read_stdin, args=(stdin_fd,), daemon=True).start()
        self.send({"type": "ready"})
        while True:
            message = self._inbox.get()
            if message is None or message.get("type") != "start":
                continue
            job = message.get("job", {})
            self.job_id = job.get("id")
            # A stop that arrived while the engine was starting (before this
            # "start") is kept: it is cleared when a job ends, not when one begins.
            self.policy = Policy(job.get("resources"))
            self.policy.apply_env()
            self.policy.apply_torch()
            try:
                self._handler(self, job)
            except StopRequested as stop:
                self.send({"type": "stopped", "job_id": self.job_id, "reason": str(stop)})
            except Exception as exc:  # noqa: BLE001 - report every failure to the app
                self.send({
                    "type": "error", "job_id": self.job_id, "code": type(exc).__name__,
                    "message": str(exc) or type(exc).__name__, "detail": traceback.format_exc(),
                })
            finally:
                self.job_id = None
                self._stop_mode = None


def _private_stdout():
    """Return a private UTF-8 writer on the protocol pipe; send stdout to stderr."""
    sys.stdout.flush()
    out = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n")
    os.dup2(2, 1)
    if os.name == "nt":
        import ctypes
        import msvcrt

        STD_OUTPUT_HANDLE = -11
        ctypes.windll.kernel32.SetStdHandle(STD_OUTPUT_HANDLE, msvcrt.get_osfhandle(2))
    try:
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        pass
    sys.stdout = sys.stderr
    return out


def _read_chunks(fd: int):
    """Yield the bytes arriving on fd until it closes.

    On Windows, never block inside a read on the pipe: synchronous I/O on one
    file object is serialized, so a thread blocked in ReadFile makes any other
    thread that touches the same handle wait, which happens while some DLLs
    load (numpy hung on import). PeekNamedPipe tells how many bytes are
    available without blocking; only those are read.
    """
    if os.name != "nt":
        while chunk := os.read(fd, 65536):
            yield chunk
        return
    import ctypes
    import msvcrt
    import time
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.PeekNamedPipe.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD, ctypes.c_void_p, ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p]
    kernel32.PeekNamedPipe.restype = wintypes.BOOL
    handle = msvcrt.get_osfhandle(fd)
    available = wintypes.DWORD()
    failing_since = None
    while True:
        if not kernel32.PeekNamedPipe(handle, None, 0, None, ctypes.byref(available), None):
            err = ctypes.get_last_error()
            # 109 broken pipe, 232 pipe closing, 233 not connected: the app is gone.
            if err in (109, 232, 233):
                os.write(2, f"[markmill-engine] stdin closed (error {err}): exiting\n".encode())
                return
            # Anything else may be transient: retry for a while before leaving
            # (two long jobs ended silently on 2026-10-06; the cause is logged).
            now = time.monotonic()
            if failing_since is None:
                failing_since = now
                os.write(2, f"[markmill-engine] PeekNamedPipe failed (error {err}); retrying\n".encode())
            elif now - failing_since > 10:
                os.write(2, f"[markmill-engine] stdin unreadable for 10 s (error {err}): exiting\n".encode())
                return
            time.sleep(0.5)
            continue
        failing_since = None
        if available.value:
            chunk = os.read(fd, available.value)
            if not chunk:
                return
            yield chunk
        else:
            time.sleep(0.05)
