"""layer_repair.py: U+FFFD put back from the text layer only when the context is unambiguous."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pdf-docling"))

import layer_repair as lr  # noqa: E402

FFFD = chr(0xFFFD)


class RepairTests(unittest.TestCase):
    def test_unambiguous_context_is_repaired(self):
        layer = "the water content (θ) of the peat was measured at 20 ◦C every day"
        text = f"the water content ({FFFD}) of the peat was measured at 20 {FFFD}C every day"
        new, fixed, left = lr.repair(text, layer)
        self.assertEqual(new, "the water content (θ) of the peat was measured at 20 °C every day")
        self.assertEqual((fixed, left), (2, 0))

    def test_ambiguous_context_is_left_alone(self):
        layer = "a value of α here and a value of β here"
        text = f"a value of {FFFD} here"
        self.assertEqual(lr.repair(text, layer), (text, 0, 1))

    def test_hyphen_read_by_pdfium_becomes_a_minus(self):
        layer = "flux of 0.5 g m-2 d-1 at the site"
        text = f"flux of 0.5 g m{FFFD}2 d{FFFD}1 at the site"
        self.assertIn("m−2", lr.repair(text, layer)[0])

    def test_ligature_unread_inside_a_word(self):
        layer = "two different offers of an efficient affix, not affect nor effect"
        text = f"two di{FFFD}erent o{FFFD}ers of an e{FFFD}cient one"
        self.assertEqual(lr.repair(text, layer)[0], "two different offers of an efficient one")

    def test_ligature_left_when_unsure(self):
        layer = "the flow of an affect and an effect, https example"
        for text in (f"{FFFD}ow", f"an {FFFD}ect", f"Dur{FFFD}x", f"a{FFFD}{FFFD}ect", f"e{FFFD}ect2"):
            self.assertEqual(lr.repair(text, layer)[0], text)

    def test_sign_between_two_decimals_in_a_table_cell(self):
        layer = "x 101.4 ± 14.1 y 5.9 − 2.0 z 17.5 ± 3.25 w"
        self.assertEqual(lr.repair(f"| 101.4 {FFFD} 14.1 |", layer)[0], "| 101.4 ± 14.1 |")
        for text in (f"| 5.9 {FFFD} 2.0 |", f"| 7.5 {FFFD} 3.2 |", f"| 101 {FFFD} 14 |"):
            self.assertEqual(lr.repair(text, layer)[0], text)

    def test_glued_sign_spaced_in_the_layer(self):
        layer = "the mean ± standard deviation of 5.92 × 10 units and 3.1 − 2.0 left"
        text = f"the mean{FFFD}standard deviation of 5.92{FFFD}10 units"
        self.assertEqual(lr.repair(text, layer)[0], "the mean±standard deviation of 5.92×10 units")
        other = f"and 3.1{FFFD}2.0 left"  # spacing may be ignored for ± and × only
        self.assertEqual(lr.repair(other, layer)[0], other)


if __name__ == "__main__":
    unittest.main()
