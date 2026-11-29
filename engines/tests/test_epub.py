"""EPUB books (engines/pdf-docling/epub.py and convert_epub), on a small book
written for the tests (epub_fixture.py). The conversion itself needs Docling:
skipped where it is not installed (run it with the engine's environment)."""

from __future__ import annotations

import importlib.util
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(ROOT / "engines" / "pdf-docling"))
import epub  # noqa: E402
from epub_fixture import make_epub  # noqa: E402

HAS_DOCLING = importlib.util.find_spec("docling") is not None


class BookInfoTests(unittest.TestCase):
    def test_title_author_and_chapters_in_reading_order(self):
        with tempfile.TemporaryDirectory() as d:
            info = epub.book_info(make_epub(Path(d) / "b.epub"))
        self.assertEqual(info, {"title": "A Small Book About Bogs", "creator": "Markmill Tests", "language": "en", "chapters": 2, "missing": 0})

    def test_not_an_epub(self):
        with tempfile.TemporaryDirectory() as d:
            bad = Path(d) / "bad.epub"
            bad.write_bytes(b"%PDF-1.7 not a zip")
            with self.assertRaises(ValueError):
                epub.book_info(bad)
            with zipfile.ZipFile(Path(d) / "empty.epub", "w") as z:
                z.writestr("mimetype", "application/epub+zip")
            with self.assertRaises(ValueError):
                epub.book_info(Path(d) / "empty.epub")

    def test_alt_texts(self):
        with tempfile.TemporaryDirectory() as d:
            alts = epub.alt_texts(make_epub(Path(d) / "b.epub"))
        self.assertEqual(alts, {"A blue square standing for a bog", "[merged small][ocr errors]"})

    def test_size_limits(self):
        with tempfile.TemporaryDirectory() as d:
            size = epub.archive_size(make_epub(Path(d) / "b.epub"))
        self.assertTrue(epub.within_limits(size))
        self.assertEqual(size["members"], 7)
        self.assertFalse(epub.within_limits({**size, "members": epub.MAX_MEMBERS + 1}))
        self.assertFalse(epub.within_limits({**size, "total": epub.MAX_TOTAL_BYTES + 1}))


class FakeEngine:
    job_id = "t"

    def __init__(self):
        self.sent = []

    def progress(self, *args):
        pass

    def checkpoint(self, *args, **kwargs):
        pass

    def log(self, *args, **kwargs):
        pass

    def send(self, msg):
        self.sent.append(msg)


@unittest.skipUnless(HAS_DOCLING, "Docling is not installed here (engine environment only)")
class ConvertEpubTests(unittest.TestCase):
    def convert(self, d: Path, **options) -> tuple[Path, dict]:
        spec = importlib.util.spec_from_file_location("pdf_engine_epub", ROOT / "engines" / "pdf-docling" / "engine.py")
        engine = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(engine)
        book = make_epub(d / "A Small Book.epub")
        fake = FakeEngine()
        engine.convert(fake, {"input": str(book), "output_dir": str(d / "notes"), "work_dir": str(d / "work"), "options": options})
        result = fake.sent[-1]
        self.assertEqual(result["type"], "result", json.dumps(result)[:500])
        return Path(result["outputs"][0]), result["report"]

    def test_one_note_with_pictures_in_the_obsidian_format(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            note, report = self.convert(d)
            text = note.read_text(encoding="utf-8")
            self.assertEqual(note.name, "A Small Book.md")
            self.assertIn("title: \"A Small Book About Bogs\"", text)
            self.assertIn("author: \"Markmill Tests\"", text)
            self.assertIn("tags: [epub]", text)
            self.assertLess(text.index("# Chapter 1. Water"), text.index("# Chapter 2. Moss"))
            self.assertIn("- rain falling on it,", text)
            self.assertIn("| North", text)
            self.assertIn("![[A Small Book image0001.png]]", text)
            self.assertTrue((d / "notes" / "A Small Book images" / "A Small Book image0001.png").exists())
            self.assertEqual((report["format"], report["chapters_in"], report["pictures"], report["image_links"]), ("epub", 2, 2, "obsidian"))
            # Alt texts are not the book's text (Google Books: "[merged small]…"); real captions are.
            self.assertNotIn("A blue square standing for a bog", text)
            self.assertNotIn("merged small", text)
            self.assertIn("Figure 1. A bog in spring.", text)
            self.assertFalse((d / "work").exists())

    def test_second_conversion_takes_the_next_name_and_other_settings(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            self.convert(d)
            note, report = self.convert(d, image_links="markdown-path", images_dir=str(d / "Pictures"), frontmatter=False, pages=[2, 5])
            text = note.read_text(encoding="utf-8")
            self.assertEqual(note.name, "A Small Book (2).md")
            self.assertIn("![Image](<../Pictures/A Small Book (2) images/A Small Book (2) image0001.png>)", text)
            self.assertTrue(text.startswith("# Chapter 1"))
            self.assertTrue(any("page range" in w for w in report["warnings"]))

    def test_without_pictures(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            note, report = self.convert(d, images=False)
            text = note.read_text(encoding="utf-8")
            self.assertNotIn("<!-- image -->", text)
            self.assertNotIn("![", text)
            self.assertEqual(report["pictures"], 0)
            self.assertFalse((d / "notes" / "A Small Book images").exists())


if __name__ == "__main__":
    unittest.main()
