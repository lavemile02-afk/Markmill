"""One note per chapter (engines/pdf-docling/chapters.py) and the page markers of the final assembly.

Run from the repository root: python -m unittest discover -s engines/tests -v
"""

from __future__ import annotations

import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engines" / "sdk"))
sys.path.insert(0, str(ROOT / "engines" / "pdf-docling"))

from chapters import FRONT, chapters, index_note, note_name  # noqa: E402
from markmill_engine.textnorm import normalize  # noqa: E402


def load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


pdf = load("pdf_engine_chapters", ROOT / "engines" / "pdf-docling" / "engine.py")


def o(level, title, page):
    return {"level": level, "title": title, "page": page}


class ChapterTests(unittest.TestCase):
    def test_top_level_chapters_cover_every_page(self):
        outline = [o(0, "Intro", 3), o(1, "Detail", 4), o(0, "Methods", 10), o(0, "Results", 20)]
        parts = chapters(outline, 30)
        self.assertEqual([p["title"] for p in parts], [FRONT, "Intro", "Methods", "Results"])
        self.assertEqual([(p["first"], p["last"]) for p in parts], [(1, 2), (3, 9), (10, 19), (20, 30)])

    def test_volumes_only_at_the_top_go_down_one_level(self):
        outline = [o(0, "Volume 1", 1), o(1, "Mosses", 1), o(1, "Liverworts", 40), o(0, "Volume 2", 100), o(1, "Ecology", 100), o(1, "Uses", 150)]
        parts = chapters(outline, 200)
        self.assertEqual([(p["title"], p["first"], p["last"]) for p in parts], [("Volume 1", 1, 39), ("Liverworts", 40, 99), ("Volume 2", 100, 149), ("Uses", 150, 200)])

    def test_no_split_without_two_chapters(self):
        self.assertEqual(chapters([], 10), [])
        self.assertEqual(chapters([o(0, "Only", 1)], 10), [])
        self.assertEqual(chapters([o(0, "Bad", None), o(0, "Out", 99)], 10), [])

    def test_same_first_page_keeps_first_title_and_sorts(self):
        parts = chapters([o(0, "B", 5), o(0, "A", 1), o(0, "A2", 1)], 8)
        self.assertEqual([(p["title"], p["first"], p["last"]) for p in parts], [("A", 1, 4), ("B", 5, 8)])

    def test_names_sort_and_index_links(self):
        self.assertEqual(note_name("Book", 3, 12, "Soils"), "Book - 03 Soils")
        self.assertTrue(note_name("Book", 1, 2, "x" * 100).endswith("…"))
        idx = index_note("Book", ["Book - 01 A", "Book - 02 B"], ["A", "B"], [(1, 1), (2, 9)])
        self.assertIn("- [[Book - 01 A|A]] (p. 1)", idx)
        self.assertIn("(p. 2-9)", idx)


class WriteNotesTests(unittest.TestCase):
    def test_one_note_per_chapter_plus_index(self):
        import tempfile
        from types import SimpleNamespace

        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            run = SimpleNamespace(options={"split_chapters": True, "frontmatter": False}, src=Path("Book.pdf"), out_dir=out, first=1, end=4, total=4, ranged=False)
            info = {"title": "", "outline": [o(0, "A", 1), o(0, "B", 3)]}
            outputs, count = pdf._write_notes(run, info, {}, out / "Book.md", {1: "one", 2: "two", 3: "three", 4: "four"}, "all\n", [])
            self.assertEqual(count, 2)
            self.assertEqual([Path(f).name for f in outputs], ["Book.md", "Book - 01 A.md", "Book - 02 B.md"])
            self.assertEqual((out / "Book - 02 B.md").read_text(encoding="utf-8"), "three\n\nfour\n")
            self.assertIn("[[Book - 01 A|A]]", (out / "Book.md").read_text(encoding="utf-8"))
            run.options = {"frontmatter": False}
            self.assertEqual(pdf._write_notes(run, info, {}, out / "Whole.md", {}, "all\n", []), ([str(out / "Whole.md")], 0))


class PageMarkerTests(unittest.TestCase):
    def test_markers_survive_normalisation_and_split_back(self):
        pages = {1: "decom- posed here", 2: "", 3: "it was decomposed\n\nsecond paragraph"}
        marked = "".join(f"{pdf._PAGE_MARK.format(p)}\n{t}\n" for p, t in pages.items())
        marked, _ = normalize(marked)
        back = {int(m.group(1)): m.group(2).strip("\n") for m in pdf._PAGE_SPLIT.finditer(marked)}
        self.assertEqual(back, {1: "decomposed here", 2: "", 3: "it was decomposed\n\nsecond paragraph"})


if __name__ == "__main__":
    unittest.main()


class ClipTests(unittest.TestCase):
    def test_parts_cut_to_the_range(self):
        from chapters import clip

        parts = [{"title": "A", "first": 1, "last": 10}, {"title": "B", "first": 11, "last": 20}, {"title": "C", "first": 21, "last": 30}]
        self.assertEqual(clip(parts, 5, 25), [{"title": "A", "first": 5, "last": 10}, {"title": "B", "first": 11, "last": 20}, {"title": "C", "first": 21, "last": 25}])
        self.assertEqual(clip(parts, 12, 18), [])  # one chapter only: one note, no split
