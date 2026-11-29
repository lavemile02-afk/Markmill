"""Unmapped glyphs (engines/sdk/markmill_engine/glyphs.py) and spaced headings. Invented examples only.

Run from the repository root: python -m unittest discover -s engines/tests -v
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "engines" / "sdk"))

from markmill_engine.glyphs import repair  # noqa: E402
from markmill_engine.textnorm import normalize  # noqa: E402


class GlyphTests(unittest.TestCase):
    def test_symbol_font_private_use_area(self):
        text, c = repair("20 C, 5 m, T  3,  0.2")
        self.assertEqual(text, "20 °C, 5 μm, ΔT ≈ 3, ± 0.2")
        self.assertEqual(c["symbol_font"], 5)

    def test_temperature_and_unit_exponents_from_context(self):
        text, c = repair("at 20 � C, rate (µmol g �1 s �1), 7.4�C")
        self.assertEqual(text, "at 20 °C, rate (µmol g −1 s −1), 7.4 °C")
        self.assertEqual(c["repaired"], 4)
        self.assertEqual(c["unreadable"], 0)

    def test_control_characters_never_kept_and_counted(self):
        text, c = repair("a\x00b 8.7 \x0e C and (\x1820 years)")
        self.assertNotIn("\x00", text)
        self.assertIn("8.7 °C", text)
        self.assertEqual(c["unreadable"], 2)  # NUL and 0x18: unknown symbols, shown as U+FFFD

    def test_tex_accent_codes_before_their_letter(self):
        # TeX (OT1) fonts without a ToUnicode map: 0x12 is the grave, 0x13 the acute, written before the letter.
        text, c = repair("Qu\x13ebec \x12a Montr\x13eal, Carri\x12ere, (CNRS), \x13 Ecole des Hautes \x13 Etudes")
        self.assertEqual(text, "Québec à Montréal, Carrière, (CNRS), École des Hautes Études")
        self.assertEqual((c["repaired"], c["unreadable"]), (6, 0))

    def test_tex_accent_code_without_a_composable_letter_stays_unreadable(self):
        text, c = repair("a\x13 b, \x13z, x \x13 y")
        self.assertEqual(text, "a� b, �z, x � y")
        self.assertEqual(c["unreadable"], 3)

    def test_tex_acute_on_c(self):
        text, c = repair("Naki\x13cenovi\x13c, a\x13c")
        self.assertEqual(text, "Nakićenović, ać")
        self.assertEqual(c["repaired"], 3)

    def test_tex_symbol_font_codes_in_safe_contexts(self):
        text, c = repair("at \x003.18 C, g cm\x002 yr\x001, (\x151 ha; \x1510 ha), r =\x000.15")
        self.assertEqual(text, "at −3.18 C, g cm−2 yr−1, (≥1 ha; ≥10 ha), r =−0.15")
        self.assertEqual((c["repaired"], c["unreadable"]), (6, 0))

    def test_tex_bullet_and_centred_dot(self):
        text, c = repair("- \x0f First point\n\x0f Second\nm 2 \x01 ha −1, trees \x01 m \x002, TreeComp\x00 \x01Eqn 2")
        self.assertEqual(text, "- First point\n• Second\nm 2·ha −1, trees·m −2, TreeComp� �Eqn 2")
        self.assertEqual(c["unreadable"], 2)

    def test_tex_symbol_codes_out_of_context_stay_unreadable(self):
        # 0x00 before a letter, 0x15 before a letter (a breve in text fonts), 0x0f mid-line, 0x01 beside plain words.
        text, c = repair("a\x00b, \x15a, word \x0f word, two \x01 words")
        self.assertEqual(c["unreadable"], 4)
        self.assertEqual(c["repaired"], 0)

    def test_c1_controls_are_unreadable(self):
        text, c = repair("a\x98b \x85 c")
        self.assertEqual(text, "a�b � c")
        self.assertEqual(c["unreadable"], 2)

    def test_ordinary_text_untouched(self):
        s = "Plain text, 20 °C, x − 1, Café, été."
        self.assertEqual(repair(s), (s, {"symbol_font": 0, "unreadable": 0, "repaired": 0}))


class HtmlWrapperTests(unittest.TestCase):
    def test_centred_caption_divs_become_text(self):
        src = '<div style="text-align: center;">Table 1. Mean change.</div>\n\n<table><tr><td>a</td></tr></table>'
        self.assertEqual(normalize(src)[0], "Table 1. Mean change.\n\n<table><tr><td>a</td></tr></table>")


class SoftHyphenTests(unittest.TestCase):
    def test_soft_hyphens_join_the_word(self):
        text, c = normalize("rewetted peat­ lands of sever­ ities, and ­carbon")
        self.assertEqual(text, "rewetted peatlands of severities, and carbon")
        self.assertEqual(c["soft_hyphens"], 3)


class SpacedHeadingTests(unittest.TestCase):
    def test_letter_spaced_headings(self):
        self.assertEqual(normalize("## A B S T R A C T\n\n## A R T I C L E I N F O\n")[0], "## ABSTRACT\n\n## ARTICLE INFO\n")

    def test_normal_headings_untouched(self):
        for h in ("## A B", "## Results", "## 2.1 A B C model", "A B S T R A C T"):
            self.assertEqual(normalize(h)[0], h)


if __name__ == "__main__":
    unittest.main()
