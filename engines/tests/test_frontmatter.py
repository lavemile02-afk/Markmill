"""Frontmatter profiles: rendering, validation and the fallback to the default properties.

The cases in frontmatter_vectors.json are shared with the app's tests
(app/scripts/test-frontmatter.ts): both renderers must give the same lines.
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engines" / "sdk"))

from markmill_engine.output import frontmatter, profile_error, render_frontmatter  # noqa: E402

VECTORS = json.loads((Path(__file__).parent / "frontmatter_vectors.json").read_text(encoding="utf-8"))


def props(pairs: list[list[str]]) -> list[dict]:
    return [{"key": k, "value": v} for k, v in pairs]


def fields_of(values: dict) -> dict:
    """The engines' own field names for the shared variable values."""
    out = {k: v for k, v in values.items() if k not in ("date", "tags")}
    out["converted"] = values["date"]
    return out


class ProfileTests(unittest.TestCase):
    def test_shared_vectors_render(self):
        for case in VECTORS["render"]:
            values = {**VECTORS["values"], **case.get("values", {})}
            with self.subTest(case["name"]):
                self.assertIsNone(profile_error(props(case["properties"])))
                note = render_frontmatter({"frontmatter_profile": {"properties": props(case["properties"])}}, fields_of(values), values["tags"], [])
                self.assertEqual(note, "\n".join(["---", *case["expected"], "---", ""]) + "\n")

    def test_shared_vectors_reject(self):
        for case in VECTORS["errors"]:
            with self.subTest(case["name"]):
                self.assertIsNotNone(profile_error(props(case["properties"])))

    def test_size_limits(self):
        self.assertIsNotNone(profile_error(props([[f"k{i}", ""] for i in range(41)])))
        self.assertIsNone(profile_error(props([[f"k{i}", ""] for i in range(40)])))
        self.assertIsNotNone(profile_error(props([["a", "x" * 501]])))
        self.assertIsNotNone(profile_error(props([["k" * 65, ""]])))

    def test_without_a_profile_the_default_properties_are_written_as_before(self):
        fields = {"title": "Brown, 2017", "source": "Brown.pdf", "pages": 12, "converted": "2026-11-28", "engine": "Markmill, Docling 2.137.0", "ocr_engine": None}
        expected = frontmatter(fields, ["pdf"])
        self.assertEqual(render_frontmatter({"frontmatter": True}, fields, ["pdf"], []), expected)
        self.assertEqual(expected, '---\ntitle: "Brown, 2017"\nsource: Brown.pdf\npages: 12\nconverted: 2026-11-28\nengine: "Markmill, Docling 2.137.0"\ntags: [pdf]\n---\n\n')

    def test_no_frontmatter(self):
        self.assertEqual(render_frontmatter({"frontmatter": False, "frontmatter_profile": {"properties": []}}, {}, [], []), "")

    def test_a_bad_profile_falls_back_with_one_warning(self):
        fields = {"title": "T", "source": "t.pdf"}
        warnings: list[str] = []
        bad = {"frontmatter_profile": {"properties": props([["a:b", "x"]])}}
        note = render_frontmatter(bad, fields, ["pdf"], warnings)
        render_frontmatter(bad, fields, ["pdf"], warnings)  # chapters: one note each
        self.assertEqual(note, frontmatter(fields, ["pdf"]))
        self.assertEqual(len(warnings), 1)
        self.assertIn("frontmatter profile", warnings[0])
        self.assertEqual(render_frontmatter({"frontmatter_profile": "oops"}, fields, ["pdf"], []), frontmatter(fields, ["pdf"]))


if __name__ == "__main__":
    unittest.main()
