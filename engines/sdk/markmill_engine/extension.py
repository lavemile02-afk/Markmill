"""Run an extension engine (its own environment, same protocol) as a child process.

Used by an engine that hands part of a job to an optional extension once it
has released its own model (never two models on the GPU at once): the PDF
engine for PaddleOCR-VL, the audio engine for the second-opinion
transcription. Progress is relayed; a stop asked by the app stops the child
at its next finished unit; the child is always killed on the way out.
"""

from __future__ import annotations

import json
import subprocess

from markmill_engine.protocol import Engine


def run_extension(engine: Engine, state: dict, ext: dict, job: dict) -> dict:
    """Start ext["script"] with ext["python"], send it `job`, return its report.

    An extension may recycle (exit to give its memory back, after a
    "recycle" message): it is started again with the same job, which resumes
    from the units it already saved."""
    while True:
        report = _run_once(engine, state, ext, job)
        if report is not _RECYCLE:
            return report


_RECYCLE = object()


def _run_once(engine: Engine, state: dict, ext: dict, job: dict):
    proc = subprocess.Popen([ext["python"], "-u", ext["script"]], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8", errors="replace")
    try:
        proc.stdin.write(json.dumps({"type": "start", "job": {"id": engine.job_id, "models_dir": ext["models_dir"], "resources": {**engine.policy.resources, "profile": engine.policy.profile.name}, **job}}) + "\n")
        proc.stdin.flush()
        done = 0
        while line := proc.stdout.readline():
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                continue
            if msg.get("type") == "progress":
                engine.progress(msg.get("stage", "extension"), msg.get("done", 0), msg.get("total", 0), msg.get("message", ""))
                if msg.get("done", 0) > done:  # a unit has just been saved: a safe point to stop
                    done = msg.get("done", 0)
                    engine.checkpoint(state, rest=False)  # raises StopRequested; the child rests by itself
            elif msg.get("type") == "log":
                engine.log(msg.get("message", ""), msg.get("level", "info"))
            elif msg.get("type") == "recycle":
                proc.wait(timeout=120)
                return _RECYCLE
            elif msg.get("type") == "result":
                return msg.get("report") or {}
            elif msg.get("type") == "error":
                raise RuntimeError(f"The extension failed: {msg.get('message')}")
        raise RuntimeError(f"The extension stopped unexpectedly (exit code {proc.poll()}).")
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=30)
        for pipe in (proc.stdin, proc.stdout):
            try:
                pipe.close()
            except OSError:
                pass  # broken pipe of a killed child
