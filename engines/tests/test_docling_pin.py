"""The Docling version written in each note's frontmatter is the one locked.

Run from the repository root: python -m unittest discover -s engines/tests -v
"""

from __future__ import annotations

import re
import tomllib
import unittest
from pathlib import Path

ENGINE = Path(__file__).resolve().parents[1] / "pdf-docling"


class DoclingPinTests(unittest.TestCase):
    def test_engine_constant_matches_lock(self):
        source = (ENGINE / "engine.py").read_text(encoding="utf-8")
        constant = re.search(r'^DOCLING_VERSION = "([^"]+)"', source, re.M).group(1)
        with (ENGINE / "uv.lock").open("rb") as f:
            locked = {p["name"]: p.get("version") for p in tomllib.load(f)["package"]}
        self.assertEqual(constant, locked["docling"])
        self.assertIn(f'"docling=={constant}"', (ENGINE / "pyproject.toml").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
