"""Equations as pictures, LaTeX or both (markmill_engine/formulas.py and the PDF engine's placement). Invented examples.

Run from the repository root: python -m unittest discover -s engines/tests -v
"""

from __future__ import annotations

import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engines" / "sdk"))

from markmill_engine import formulas as fx  # noqa: E402

spec = importlib.util.spec_from_file_location("pdf_engine_fx", ROOT / "engines" / "pdf-docling" / "engine.py")
pdf = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pdf)


class DamageTests(unittest.TestCase):
    def test_clean_latex(self):
        self.assertEqual(fx.damaged(r"E = m c^{2}"), [])
        self.assertEqual(fx.damaged(r"\begin{aligned} a &= b \\ c &= d \end{aligned}"), [])

    def test_damage_signs(self):
        self.assertIn("empty", fx.damaged("  "))
        self.assertIn("loop", fx.damaged(r"x = 1 \quad \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ \ "))
        self.assertIn("intertext", fx.damaged(r"a = b \intertext{and}"))
        self.assertIn("stray-&", fx.damaged(r"a = b & & (1)"))
        self.assertIn("braces", fx.damaged(r"\frac{a}{b"))


class NumberTests(unittest.TestCase):
    def test_numbers(self):
        for text, n in (("(3)", "3"), ("(A4)", "A4"), ("(2b)", "2b"), ("( 12 )", "12"), ("[7]", "7"), ("(3.1)", "3.1")):
            self.assertEqual(fx.number_of(text), n, text)
        for text in ("(see)", "3", "(1999)x", "Table 2"):
            self.assertIsNone(fx.number_of(text), text)

    def test_number_on_the_line_to_the_right(self):
        box = (100, 200, 300, 230)
        texts = [(0, (500, 205, 520, 225), "(4)"), (1, (500, 300, 520, 320), "(5)"), (2, (40, 205, 60, 225), "word")]
        self.assertEqual(fx.find_number(box, texts), (0, "4"))
        self.assertIsNone(fx.find_number(box, texts[1:]))


class CleanReaderTests(unittest.TestCase):
    """The reader's copy of the printed number goes (the engine adds \\tag{} from the PDF's text)."""

    def test_eqno_and_tag_removed(self):
        self.assertEqual(fx.clean_reader(r"Q^{*}=Q_{H}+Q_{E}\eqno(1)", "1"), r"Q^{*}=Q_{H}+Q_{E}")
        self.assertEqual(fx.clean_reader(r"a=b \tag{A4}", None), "a=b")
        self.assertEqual(fx.clean_reader(r"$$x=1$$", None), "x=1")

    def test_trailing_number_only_when_it_is_the_number(self):
        self.assertEqual(fx.clean_reader(r"\lambda E_{x}=\frac{a}{b},(A12)", "A12"), r"\lambda E_{x}=\frac{a}{b},")
        self.assertEqual(fx.clean_reader(r"y=f(1)", None), r"y=f(1)")
        self.assertEqual(fx.clean_reader(r"y=f(1)", "2"), r"y=f(1)")

    def test_trailing_spacing_dropped(self):
        self.assertEqual(fx.clean_reader(r"C=14.78\sqrt[4]{2.801\sigma^{\prime}},\,\!", None), r"C=14.78\sqrt[4]{2.801\sigma^{\prime}},")


class GroupTests(unittest.TestCase):
    def test_lines_of_one_equation_are_grouped(self):
        boxes = [(100, 100, 400, 120), (120, 124, 380, 144), (100, 300, 400, 320)]
        self.assertEqual(fx.group(boxes), [[0, 1], [2]])

    def test_side_by_side_columns_not_grouped(self):
        self.assertEqual(fx.group([(50, 100, 250, 120), (320, 122, 520, 142)]), [[0], [1]])

    def test_crop_box_has_a_margin_inside_the_page(self):
        self.assertEqual(fx.crop_box((2, 10, 598, 20), 600, 800), (0.0, 6.0, 600, 24.0))


class RenderTests(unittest.TestCase):
    def test_modes(self):
        pic = "![Equation (3), page 5](a%20assets/eq.png)"
        self.assertEqual(fx.render("image", "a%20assets/eq.png", "Equation (3), page 5", "x=1"), pic)
        both = fx.render("image+latex", "a%20assets/eq.png", "Equation (3), page 5", "x=1")
        self.assertTrue(both.startswith(pic + "\n\n> [!note]- LaTeX (auto-generated, verify)\n> $$x=1$$"))
        self.assertEqual(fx.render("latex", "a%20assets/eq.png", "e", "x=1"), "$$x=1$$\n\n> [!note]- Picture of the equation\n> ![e](a%20assets/eq.png)")
        self.assertEqual(fx.render("latex", "eq.png", "e", "x=1", inline=True), "$x=1$")

    def test_latex_mode_falls_back_to_the_picture_when_damaged(self):
        out = fx.render("latex", "eq.png", "e", r"a & & (1)")
        self.assertTrue(out.startswith("![e](eq.png)"))
        self.assertIn("looks damaged", out)

    def test_no_picture_keeps_the_latex(self):
        self.assertEqual(fx.render("image", None, "e", "x=1"), "$$x=1$$")

    def test_multiline_latex_folded_line_by_line(self):
        out = fx.render("image+latex", "eq.png", "e", "a \\\\\nb")
        self.assertIn("> $$a \\\\\n> b$$", out)


class EnginePlacementTests(unittest.TestCase):
    def test_placeholders_replaced(self):
        eqs = [{"token": "MMEQ00005001", "page": 5, "number": "3", "image": "eq-p0005-1.png", "cut": True, "latex": "x = 1", "inline": False},
               {"token": "MMEQ00005002", "page": 5, "number": None, "image": "eq-p0005-2.png", "cut": False, "latex": "MMEQ00005002", "inline": False}]
        md = "Text\n\n$$MMEQ00005001$$\n\nMore\n\n$$MMEQ00005002$$"
        out = pdf._place_equations(md, eqs, "image+latex", "My doc assets")
        self.assertIn("![Equation (3), page 5](My%20doc%20assets/eq-p0005-1.png)", out)
        self.assertIn(r"> $$x = 1 \tag{3}$$", out)
        self.assertIn("*[Equation: could not be cut from page 5; see the PDF]*", out)
        self.assertNotIn("MMEQ", out)


if __name__ == "__main__":
    unittest.main()


def _crop_module():
    spec = importlib.util.spec_from_file_location("mm_crop", ROOT / "engines" / "pdf-docling" / "crop.py")
    mod = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(mod)
    except ImportError:  # pypdfium2 missing in this environment
        return None
    return mod


class TrimTests(unittest.TestCase):
    """A sliver of the next text line touching the edge is cut; the equation is kept."""

    def setUp(self):
        self.crop = _crop_module()
        if self.crop is None:
            self.skipTest("pypdfium2 not installed")
        from PIL import Image, ImageDraw

        self.Image, self.Draw = Image, ImageDraw

    def picture(self, bands):
        img = self.Image.new("RGB", (200, 100), "white")
        d = self.Draw.Draw(img)
        for top, bottom in bands:
            d.rectangle([10, top, 190, bottom], fill="black")
        return img

    def test_bottom_sliver_is_cut(self):
        out = self.crop.trim_fragments(self.picture([(30, 60), (92, 99)]), 300 / 72)
        self.assertEqual(out.size, (200, 77))  # 8-row sliver + half of the 31-row blank band

    def test_equation_alone_untouched(self):
        img = self.picture([(20, 80)])
        self.assertEqual(self.crop.trim_fragments(img, 300 / 72).size, img.size)

    def test_tall_piece_touching_the_edge_is_kept(self):
        img = self.picture([(0, 50), (60, 90)])  # 50 px > 10 pt at 300 dpi: part of the equation
        self.assertEqual(self.crop.trim_fragments(img, 300 / 72).size, img.size)


class PageRangeTests(unittest.TestCase):
    def test_page_range(self):
        self.assertEqual(pdf.page_range(None, 40), (1, 40, False))
        self.assertEqual(pdf.page_range([5, 9], 40), (5, 9, True))
        self.assertEqual(pdf.page_range([30, 100000], 40), (30, 40, True))  # clamped to the document
        self.assertEqual(pdf.page_range([1, 100000], 40), (1, 40, False))  # all pages: a normal note
        with self.assertRaises(ValueError):
            pdf.page_range([41, 50], 40)
        with self.assertRaises(ValueError):
            pdf.page_range([9, 5], 40)


class FinalizePicturesTests(unittest.TestCase):
    def test_prefixed_deduplicated_and_links_rewritten(self):
        import tempfile

        with tempfile.TemporaryDirectory() as d:
            assets = Path(d)
            (assets / "page0001-1.png").write_bytes(b"logo")
            (assets / "page0002-1.png").write_bytes(b"logo")  # same picture on page 2
            (assets / "page0002-10.png").write_bytes(b"figure")
            (assets / "eq-p0002-1.png").write_bytes(b"equation")
            folder = "Zin%20et%20al.%2C%202026%20images"
            text = {1: f"![Image]({folder}/page0001-1.png)", 2: f"![Image]({folder}/page0002-1.png) ![Image]({folder}/page0002-10.png) ![Eq]({folder}/eq-p0002-1.png)"}
            renames = pdf.finalize_pictures(assets, text, folder, "Zin et al., 2026")
            self.assertEqual(sorted(p.name for p in assets.iterdir()), ["Zin et al., 2026 eq-p0002-1.png", "Zin et al., 2026 page0001-1.png", "Zin et al., 2026 page0002-10.png"])
            self.assertEqual(renames["page0002-1.png"], "Zin et al., 2026 page0001-1.png")
            logo = f"{folder}/Zin%20et%20al.%2C%202026%20page0001-1.png"
            self.assertEqual(text[1], f"![Image]({logo})")
            self.assertIn(f"![Image]({logo}) ![Image]({folder}/Zin%20et%20al.%2C%202026%20page0002-10.png)", text[2])
            # Written unencoded in the note: Obsidian does not decode %2C.
            # Name only, no folder in the link.
            plain = pdf.plain_picture_links(text[2], "Zin et al., 2026 images")
            self.assertTrue(plain.startswith("![Image](<Zin et al., 2026 page0001-1.png>) ![Image](<Zin et al., 2026 page0002-10.png>)"))
            self.assertNotIn("%", plain)
            self.assertNotIn("/", plain)

    def test_picture_link_formats(self):
        # One place writes every picture link,
        # equations' pictures (in a folded callout) included.
        from markmill_engine.output import LINK_FORMATS, link_template
        folder = "Zin et al., 2026 images"
        q = "Zin%20et%20al.%2C%202026%20images"
        eq = fx.render("latex", f"{q}/Zin%20et%20al.%2C%202026%20eq-p0002-1.png", fx.alt_text("3", 2), "x^2")
        text = f"![Image]({q}/Zin%20et%20al.%2C%202026%20page0002-10.png)\n\n{eq}"
        name, eq_name = "Zin et al., 2026 page0002-10.png", "Zin et al., 2026 eq-p0002-1.png"
        obsidian = pdf.plain_picture_links(text, folder, LINK_FORMATS["obsidian"], folder, 2)
        self.assertTrue(obsidian.startswith(f"![[{name}]]"))
        self.assertIn(f"> ![[{eq_name}]]", obsidian)
        rel = pdf.plain_picture_links(text, folder, LINK_FORMATS["markdown-path"], f"../Pictures/{folder}", 2)
        self.assertTrue(rel.startswith(f"![Image](<../Pictures/{folder}/{name}>)"))
        self.assertIn(f"![Equation (3), page 2](<../Pictures/{folder}/{eq_name}>)", rel)
        custom = pdf.plain_picture_links(text, folder, link_template("custom", "<img src=\"{folder}/{name}\" alt=\"{alt} p{page}\">"), folder, 2)
        self.assertTrue(custom.startswith(f'<img src="{folder}/{name}" alt="Image p2">'))
        # A bad custom template falls back to Obsidian's.
        self.assertEqual(link_template("custom", "{nom}"), LINK_FORMATS["obsidian"])
        self.assertEqual(link_template("weird"), LINK_FORMATS["obsidian"])

    def test_unique_target_never_reuses_a_pictures_folder(self):
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
            (Path(b) / "x images").mkdir()
            from markmill_engine.output import unique_target
            self.assertEqual(unique_target(Path(a), "x", also=Path(b)).name, "x (2).md")

    def test_long_names_are_cut(self):
        import tempfile

        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "page0001-1.png").write_bytes(b"x")
            pdf.finalize_pictures(Path(d), {}, "f", "A" * 100)
            self.assertEqual([p.name for p in Path(d).iterdir()], ["A" * 40 + " page0001-1.png"])


class NoteTitleTests(unittest.TestCase):
    def test_junk_titles_fall_back_to_the_file_name(self):
        for junk in ["feart-2020-579329 1..9", "13157_2020_1378_Article 1..13", "untitled", "PII: 0016-7061(77)90089-1", "10.1002/eco.2714", "Microsoft Word - report.docx", "", "ab"]:
            self.assertEqual(pdf.note_title(junk, "Kim et al., 2021"), "Kim et al., 2021", junk)

    def test_real_titles_are_kept(self):
        for real in ["Peat depth as a control on moss water availability during drought", "soiden ennallistamisen suoluonto-, vesistö- ja ilmastovaikutukset", "SARTRAM: SAR-based trapezoid model for water table depth monitoring in peatlands", "Pre and Post Restoration Hydrology of Big Meadow Bog"]:
            self.assertEqual(pdf.note_title(real, "x"), real)
        self.assertEqual(pdf.note_title("Microsoft Word - Rapport final 2019", "x"), "Rapport final 2019")
