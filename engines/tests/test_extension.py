"""run_extension (engines/sdk/markmill_engine/extension.py) with a fake extension process.

Run from the repository root: python -m unittest discover -s engines/tests -v
"""

from __future__ import annotations

import io
import json
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engines" / "sdk"))

from markmill_engine.extension import run_extension  # noqa: E402
from markmill_engine.protocol import Engine  # noqa: E402

FAKE = textwrap.dedent(
    """
    import json, sys
    from pathlib import Path
    job = json.loads(sys.stdin.readline())["job"]
    work = Path(job["work_dir"])
    runs = work / "runs"
    n = int(runs.read_text()) + 1 if runs.exists() else 1
    runs.write_text(str(n))
    def send(m):
        sys.stdout.write(json.dumps(m) + "\\n"); sys.stdout.flush()
    if job.get("mode") == "fail":
        send({"type": "error", "message": "boom"}); sys.exit(0)
    if n < 3:
        send({"type": "progress", "done": n, "total": 3})
        send({"type": "recycle"}); sys.exit(0)
    send({"type": "progress", "done": 3, "total": 3})
    send({"type": "result", "report": {"runs": n}})
    """
)


class RunExtensionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        (self.dir / "fake.py").write_text(FAKE, encoding="utf-8")
        self.ext = {"python": sys.executable, "script": str(self.dir / "fake.py"), "models_dir": str(self.dir)}
        self.engine = Engine(lambda e, j: None)
        self.engine._out = io.StringIO()
        self.engine.job_id = "t"

    def tearDown(self):
        self.tmp.cleanup()

    def test_recycling_extension_is_restarted_until_its_result(self):
        report = run_extension(self.engine, {}, self.ext, {"action": "pages", "work_dir": str(self.dir)})
        self.assertEqual(report, {"runs": 3})
        sent = [json.loads(line) for line in self.engine._out.getvalue().splitlines()]
        self.assertEqual([m["done"] for m in sent if m["type"] == "progress"], [1, 2, 3])

    def test_extension_error_is_raised(self):
        with self.assertRaises(RuntimeError):
            run_extension(self.engine, {}, self.ext, {"action": "pages", "work_dir": str(self.dir), "mode": "fail"})


if __name__ == "__main__":
    unittest.main()
