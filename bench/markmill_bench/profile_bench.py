"""Measure the resource profiles on the app's PDF engine.

Usage: python -m markmill_bench.profile_bench PDF OUT_JSON [--profiles full,balanced,background]

For each profile, converts PDF with the app's Docling engine (stdio protocol,
job["resources"]) and the priority the app would set, while a probe at
normal priority stands in for the person using the computer:
  timer_p95_ms   p95 overshoot of a 10 ms sleep (scheduling delay)
  task_p95_ms    p95 duration of a fixed small CPU task (about 20 ms idle)
  gpu_util_mean  mean GPU utilisation (nvidia-smi, every 0.5 s)
plus the conversion time. A first pass with no conversion gives the idle
probe values. Criteria, fixed before any measurement:
  Background  task_p95 <= 1.5 x idle and timer_p95 <= 20 ms
  Balanced    task_p95 <= 2 x idle
  Full speed  reported only
The probe is a proxy: it sees CPU contention, not the stutter of a busy GPU
on the screens; the author's own impression during the usage week decides.
"""

from __future__ import annotations

import hashlib
import json
import os
import statistics
import subprocess
import sys
import threading
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "engines" / "sdk"))
from markmill_engine.resources import PROFILES, set_own_priority  # noqa: E402

from markmill_bench.engine_pages import APPDATA, engine_python  # noqa: E402

PROBE_TASK = b"x" * 200_000


class Probe:
    def __init__(self) -> None:
        self.timer: list[float] = []
        self.task: list[float] = []
        self.gpu: list[int] = []
        self._stop = threading.Event()

    def _cpu(self) -> None:
        while not self._stop.is_set():
            t = time.perf_counter()
            time.sleep(0.010)
            self.timer.append((time.perf_counter() - t - 0.010) * 1000)
            t = time.perf_counter()
            h = PROBE_TASK
            for _ in range(60):
                h = hashlib.sha256(h).digest() + PROBE_TASK
            self.task.append((time.perf_counter() - t) * 1000)
            time.sleep(0.2)

    def _gpu(self) -> None:
        while not self._stop.is_set():
            try:
                out = subprocess.run(["nvidia-smi", "--query-gpu=utilization.gpu", "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=5).stdout
                self.gpu.append(int(out.strip().splitlines()[0]))
            except Exception:  # noqa: BLE001 - no GPU: no samples
                pass
            time.sleep(0.5)

    def __enter__(self):
        self._threads = [threading.Thread(target=f, daemon=True) for f in (self._cpu, self._gpu)]
        for th in self._threads:
            th.start()
        return self

    def __exit__(self, *exc) -> None:
        self._stop.set()
        for th in self._threads:
            th.join()

    def summary(self) -> dict:
        def p95(v: list[float]) -> float | None:
            return round(statistics.quantiles(v, n=20)[18], 1) if len(v) >= 20 else None

        return {"timer_p95_ms": p95(self.timer), "task_p95_ms": p95(self.task), "task_median_ms": round(statistics.median(self.task), 1) if self.task else None, "gpu_util_mean": round(statistics.mean(self.gpu), 1) if self.gpu else None, "samples": len(self.task)}


def convert(pdf: Path, profile: str, out_dir: Path) -> dict:
    job = {"id": f"profile-{profile}", "action": "convert", "input": str(pdf), "output_dir": str(out_dir / profile), "work_dir": str(out_dir / f"_work-{profile}"), "models_dir": str(APPDATA / "models" / "pdf-docling"), "options": {"quality": "fast", "images": False, "frontmatter": False}, "resources": {"profile": profile}}
    proc = subprocess.Popen([str(engine_python()), "-u", str(REPO / "engines" / "pdf-docling" / "engine.py")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8", errors="replace")
    set_own_priority(PROFILES[profile].priority, proc.pid)  # as the app does (os.setPriority)
    t = time.time()
    proc.stdin.write(json.dumps({"type": "start", "job": job}) + "\n")
    proc.stdin.flush()
    status = "exited"
    while line := proc.stdout.readline():
        msg = json.loads(line)
        if msg["type"] in ("result", "error", "stopped"):
            status = msg["type"]
            break
    secs = time.time() - t
    proc.stdin.close()
    proc.wait(timeout=60)
    return {"status": status, "seconds": round(secs, 1)}


def main() -> None:
    pdf, out_json, *rest = sys.argv[1:]
    profiles = rest[rest.index("--profiles") + 1].split(",") if "--profiles" in rest else ["full", "balanced", "background"]
    out_dir = Path(out_json).parent / "profile_out"
    results = {}
    with Probe() as idle:
        time.sleep(20)
    results["idle"] = idle.summary()
    print("idle", results["idle"], flush=True)
    for name in profiles:
        with Probe() as probe:
            run = convert(Path(pdf), name, out_dir)
        results[name] = {**run, **probe.summary()}
        print(name, results[name], flush=True)
        Path(out_json).write_text(json.dumps(results, indent=1), encoding="utf-8")
    idle_task = results["idle"]["task_p95_ms"] or 1
    verdict = {}
    if "background" in results:
        b = results["background"]
        verdict["background"] = bool(b["task_p95_ms"] and b["task_p95_ms"] <= 1.5 * idle_task and b["timer_p95_ms"] is not None and b["timer_p95_ms"] <= 20)
    if "balanced" in results:
        verdict["balanced"] = bool(results["balanced"]["task_p95_ms"] and results["balanced"]["task_p95_ms"] <= 2 * idle_task)
    results["criteria_met"] = verdict
    Path(out_json).write_text(json.dumps(results, indent=1), encoding="utf-8")
    print(json.dumps(verdict))
    import shutil

    shutil.rmtree(out_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
