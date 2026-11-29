"""Unit tests of the engines' pure functions (no model, no GPU, stdlib only).

Run from the repository root with any Python 3.12+:
    python -m unittest discover -s engines/tests -v
"""

from __future__ import annotations

import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engines" / "sdk"))

from markmill_engine import speech  # noqa: E402
from markmill_engine.output import frontmatter, picture_link, safe_stem, template_error, unique_target, yaml_value  # noqa: E402


def load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


pdf = load("pdf_engine", ROOT / "engines" / "pdf-docling" / "engine.py")
audio = load("audio_engine", ROOT / "engines" / "audio-parakeet" / "engine.py")
uocr = load("uocr_engine", ROOT / "engines" / "pdf-unlimited-ocr" / "engine.py")


class OutputTests(unittest.TestCase):
    def test_safe_stem_replaces_link_breakers(self):
        self.assertEqual(safe_stem("Notes #3 [draft] | v2"), "Notes -3 -draft- - v2")
        self.assertEqual(safe_stem("..."), "note")

    def test_reserved_windows_names(self):
        self.assertEqual(safe_stem("CON"), "CON-")
        self.assertEqual(safe_stem("nul"), "nul-")
        self.assertEqual(safe_stem("console"), "console")

    def test_long_names_fit_windows_paths(self):
        out = Path("C:\\" + "d" * 150)
        target = unique_target(out, "x" * 200 + " d'été")
        longest = str(target.with_name(target.stem + " (99) images")) + "\\" + "p" * 40
        self.assertLessEqual(len(longest), 259)
        self.assertTrue(target.stem.startswith("x"))

    def test_accents_apostrophes_spaces_kept(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(unique_target(Path(d), "Cours d'été – séance 1").name, "Cours d'été – séance 1.md")

    def test_unique_target_never_overwrites(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            self.assertEqual(unique_target(d, "a").name, "a.md")
            (d / "a.md").write_text("x")
            self.assertEqual(unique_target(d, "a").name, "a (2).md")
            (d / "b images").mkdir()
            self.assertEqual(unique_target(d, "b").name, "b (2).md")

    def test_unique_target_any_file_or_folder_of_the_name(self):
        # A folder named like the note, a pictures
        # folder, subtitles, whatever the case: the next "(n)" for all.
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            (d / "a").mkdir()
            self.assertEqual(unique_target(d, "a").name, "a (2).md")
            (d / "B IMAGES").mkdir()
            self.assertEqual(unique_target(d, "b").name, "b (2).md")
            (d / "c.SRT").write_text("x")
            self.assertEqual(unique_target(d, "c").name, "c (2).md")
            (d / "e.md").mkdir()  # a folder, not a file
            (d / "e (2) images").mkdir()
            self.assertEqual(unique_target(d, "e").name, "e (3).md")

    def test_unique_target_ignores_other_file_types(self):
        # The source itself is often in the output folder: "x.pdf" does not count.
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            (d / "x.pdf").write_text("x")
            (d / "x.m4a").write_text("x")
            self.assertEqual(unique_target(d, "x").name, "x.md")

    def test_unique_target_checks_the_pictures_folder_too(self):
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
            (Path(b) / "y").mkdir()
            self.assertEqual(unique_target(Path(a), "y", also=Path(b)).name, "y (2).md")
            self.assertEqual(unique_target(Path(a), "z", also=Path(b) / "missing").name, "z.md")

    def test_link_templates_are_checked(self):
        self.assertIsNone(template_error("![{alt}]({folder}/{name})"))
        self.assertIsNone(template_error("![[{path}]]"))
        self.assertIn("{name}", template_error("![{alt}]()"))
        self.assertIn("Unknown", template_error("![[{nom}]]"))
        self.assertIn("one line", template_error("![[{name}]]\n"))
        self.assertIsNotNone(template_error(""))
        self.assertIsNotNone(template_error("{name}" * 40))

    def test_picture_link_keeps_the_alt_text_inside_its_brackets(self):
        self.assertEqual(picture_link("![{alt}](<{name}>)", "a b.png", alt="Fig [1]"), "![Fig 1](<a b.png>)")
        self.assertEqual(picture_link("{path}|{page}|{folder}", "a.png"), "a.png||")

    def test_yaml_values(self):
        self.assertEqual(yaml_value(8), "8")
        self.assertEqual(yaml_value("pdf"), "pdf")
        self.assertEqual(yaml_value("yes"), '"yes"')
        self.assertEqual(yaml_value('Price: "bog"'), '"Price: \\"bog\\""')

    def test_frontmatter_skips_empty(self):
        fm = frontmatter({"title": "T", "empty": "", "none": None}, ["pdf"])
        self.assertEqual(fm, "---\ntitle: T\ntags: [pdf]\n---\n\n")


class PdfRuleTests(unittest.TestCase):
    def test_bag_error_ignores_order(self):
        self.assertEqual(pdf._bag_error(["b", "a"], ["a", "b"]), 0.0)
        self.assertAlmostEqual(pdf._bag_error(["a"], ["a", "b"]), 0.5)
        self.assertEqual(pdf._bag_error([], []), 0.0)

    def test_wer_is_order_sensitive(self):
        self.assertEqual(pdf._wer(["a", "b"], ["a", "b"]), 0.0)
        self.assertEqual(pdf._wer(["b", "a"], ["a", "b"]), 1.0)

    def test_runs(self):
        self.assertEqual(pdf._runs([1, 2, 3, 5, 7, 8]), [(1, 3), (5, 5), (7, 8)])
        self.assertEqual(pdf._runs([]), [])

    def test_words(self):
        self.assertEqual(pdf._words("Écoulement de l'eau, 2 fois!"), ["écoulement", "de", "l", "eau", "2", "fois"])

    @unittest.skipUnless(importlib.util.find_spec("pypdfium2"), "pypdfium2 not installed")
    def test_classify_in_a_child_process_and_cached(self):
        src = ROOT / "docs" / "testing" / "fixtures" / "markmill-test-short.pdf"
        with tempfile.TemporaryDirectory() as d:
            info = pdf._classify(src, Path(d))
            self.assertEqual(len(info["pages"]), 2)
            self.assertTrue((Path(d) / "pages.json").exists())
            self.assertEqual(pdf._classify(src, Path(d)), info)  # from the cache

    def test_html_images_become_markdown(self):
        text = 'a <div style="text-align: center;"><img src="assets/x.png" alt="Image" width="32%" /></div> b <img src="assets/y.png" />'
        out = pdf._HTML_IMG.sub(lambda m: f"![Image]({m.group(1) or m.group(2)})", text)
        self.assertEqual(out, "a ![Image](assets/x.png) b ![Image](assets/y.png)")

    def test_report_flags_unchecked_layers_once(self):
        kinds = [{"page": i, "kind": "ocr-layer"} for i in range(1, 4)]
        decisions = [{"page": i, "kept": True, "gap": 1.0, "wer": 1.0, "layer_words": 500, "ocr_words": 0} for i in range(1, 4)]
        state = {"seconds": 1.0, "layer_decisions": decisions, "counts": {"pictures": 0}}
        report = pdf._report(state, kinds, 1500, True)
        unchecked = [w for w in report["warnings"] if "could not read" in w]
        self.assertEqual(len(unchecked), 1)
        self.assertIn("3 page(s)", unchecked[0])

    def test_report_empty_output_is_an_error(self):
        kinds = [{"page": 1, "kind": "native"}]
        report = pdf._report({"seconds": 1.0, "counts": {}}, kinds, 0, False)
        self.assertTrue(any("empty" in w for w in report["warnings"]))


class UnlimitedOcrTests(unittest.TestCase):
    def test_clean_removes_layout_tags(self):
        raw = "<|det|>title [135, 108, 777, 141]<|/det|>Results\n<|det|>text [1, 2, 3, 4]<|/det|>Peat stores carbon.<｜end▁of▁sentence｜>"
        text, pictures = uocr.clean(raw)
        self.assertEqual(text, "## Results\n\nPeat stores carbon.")
        self.assertEqual(pictures, 0)

    def test_clean_drops_headers_footers_and_margins(self):
        raw = ("<|det|>header [1, 1, 9, 9]<|/det|>J. Ecol. 335\n<|det|>text [1, 2, 3, 4]<|/det|>Peat stores carbon.\n"
               "<|det|>aside_text [1, 2, 3, 4]<|/det|>Downloaded from example.org\n<|det|>page_footnote [1, 2, 3, 4]<|/det|>* A note.\n"
               "<|det|>page_number [1, 2, 3, 4]<|/det|>12")
        text, _ = uocr.clean(raw)
        self.assertEqual(text, "Peat stores carbon.\n\n* A note.")

    def test_clean_crops_pictures(self):
        from PIL import Image

        with tempfile.TemporaryDirectory() as d:
            text, pictures = uocr.clean("<|det|>image [0, 0, 499, 499]<|/det|>", Image.new("RGB", (1000, 1000)), Path(d), 3)
            self.assertEqual(pictures, 1)
            self.assertEqual(text, "![Image](assets/page0003-hq-1.png)")
            self.assertEqual(Image.open(Path(d) / "page0003-hq-1.png").size, (499, 499))  # 0-999 scale, as the model's own code


class AudioTests(unittest.TestCase):
    def test_clock(self):
        self.assertEqual(speech.clock(65.4), "01:05")
        self.assertEqual(speech.clock(3725), "1:02:05")
        self.assertEqual(speech.clock(3.21, srt=True), "00:00:03,210")

    def test_guard_flags_other_language_and_script(self):
        self.assertIsNone(audio._guard("Les tourbières stockent beaucoup de carbone dans le sol.", "fr"))
        self.assertEqual(audio._guard("This is the end of the test and we are done with it.", "fr"), "looks like en")
        self.assertEqual(audio._guard("Діфіллайка квебека.", "fr"), "non-Latin script")
        self.assertIsNone(audio._guard("Merci.", "fr"))  # too short to judge

    def test_dominant_language(self):
        segs = [[0, 1, "le la les et est que qui dans pour pas sur au aux ce cette il elle nous vous"]] * 2
        self.assertEqual(audio._dominant(segs), "fr")
        self.assertIsNone(audio._dominant([[0, 1, "hello"]]))

    def test_paragraphs_split_on_gaps(self):
        segs = [[0, 2, "a"], [2.5, 4, "b"], [10, 12, "c"], [12.1, 13, ""]]
        self.assertEqual([(s, t) for s, _, t, _ in speech.paragraph_turns(segs)], [(0, "a b"), (10, "c")])

    def test_second_opinion_shown_after_its_paragraph_original_kept(self):
        segs = [[0, 2, "Bonjour à tous."], [10, 12, "Hello everyone and welcome to the course today."]]
        op = {"start": 10, "end": 12, "language": "en", "probability": 0.97, "text": "Hello everyone, welcome to the course today.", "original": segs[1][2], "why": "looks like en"}
        md = audio._markdown(Path("cours.wav"), segs, 12, "fr", True, False, [op])
        self.assertIn("`00:10` Hello everyone and welcome to the course today.", md)  # original kept
        self.assertLess(md.index("`00:10`"), md.index("[!note] Passage to check at 00:10"))
        self.assertIn("Whisper, language detected: English (97 %)", md)

    def test_srt(self):
        self.assertEqual(speech.srt([[0, 1.5, "Hi"], [2, 3, ""]]), "1\n00:00:00,000 --> 00:00:01,500\nHi\n")


if __name__ == "__main__":
    unittest.main()
