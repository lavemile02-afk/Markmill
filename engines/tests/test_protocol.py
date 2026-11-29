"""The engine protocol over a real pipe: a stop sent while the engine starts is kept."""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path

SDK = Path(__file__).resolve().parents[1] / "sdk"

ENGINE = textwrap.dedent(
    f"""
    import sys
    sys.path.insert(0, {str(SDK)!r})
    from markmill_engine import Engine

    def handle(engine, job):
        for i in range(3):
            engine.checkpoint({{"i": i}})
        engine.send({{"type": "result", "job_id": engine.job_id, "outputs": [], "report": {{}}}})

    Engine(handle).run()
    """
)


def run_engine(lines: list[dict]) -> list[dict]:
    with tempfile.TemporaryDirectory() as d:
        script = Path(d) / "engine.py"
        script.write_text(ENGINE, encoding="utf-8")
        proc = subprocess.Popen([sys.executable, "-u", str(script)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding="utf-8")
        try:
            assert json.loads(proc.stdout.readline())["type"] == "ready"
            for line in lines:
                proc.stdin.write(json.dumps(line) + "\n")
            proc.stdin.flush()
            out = []
            while line := proc.stdout.readline():
                msg = json.loads(line)
                out.append(msg)
                if msg["type"] in ("result", "stopped", "error"):
                    if len([m for m in out if m["type"] in ("result", "stopped", "error")]) == sum(1 for x in lines if x["type"] == "start"):
                        break
            return out
        finally:
            proc.stdin.close()
            proc.wait(timeout=10)
            proc.stdout.close()


class StopBeforeStartTests(unittest.TestCase):
    def test_stop_sent_before_start_stops_the_job(self):
        out = run_engine([{"type": "stop", "mode": "after_unit"}, {"type": "start", "job": {"id": "a"}}])
        self.assertEqual(out[-1]["type"], "stopped")

    def test_next_job_is_not_stopped_by_an_old_stop(self):
        out = run_engine([{"type": "stop", "mode": "after_unit"}, {"type": "start", "job": {"id": "a"}}, {"type": "start", "job": {"id": "b"}}])
        ends = [(m["job_id"], m["type"]) for m in out if m["type"] in ("result", "stopped")]
        self.assertEqual(ends, [("a", "stopped"), ("b", "result")])


if __name__ == "__main__":
    unittest.main()
