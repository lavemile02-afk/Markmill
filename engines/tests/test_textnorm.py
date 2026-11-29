"""Conservative text clean-up (engines/sdk/markmill_engine/textnorm.py): one case set per rule.

Run from the repository root: python -m unittest discover -s engines/tests -v
Only invented sentences: no published text.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "engines" / "sdk"))

from markmill_engine.textnorm import normalize  # noqa: E402


def norm(text: str) -> str:
    return normalize(text)[0]


class LigatureAndSpaceTests(unittest.TestCase):
    def test_ligatures(self):
        self.assertEqual(norm("eﬃcient ﬁeld ﬂow"), "efficient field flow")

    def test_no_break_spaces(self):
        self.assertEqual(norm("Note : oui ?"), "Note : oui ?")

    def test_french_spacing_untouched(self):
        for s in ("Il dit : oui ? Non !", "Il dit: oui? Non!", "À 12:30, voir http://a.b/c?d=1"):
            self.assertEqual(norm(s), s)


class SeparatedAccentTests(unittest.TestCase):
    def test_accents_recomposed(self):
        cases = {
            "Que\u00b4bec, Montre\u00b4al, ersite\u00b4": "Qu\u00e9bec, Montr\u00e9al, ersit\u00e9",
            "AURE\u00b4LIE, \u00b4Etat, E\u00b4cole": "AUR\u00c9LIE, \u00c9tat, \u00c9cole",
            "For\u02c6et, C\u02c6ote\u00b4": "For\u00eat, C\u00f4t\u00e9",
            "jusqu'a` midi, iniste`re, Pa\u00a8a\u00a8talo": "jusqu'\u00e0 midi, inist\u00e8re, P\u00e4\u00e4talo",
            "Que\u0301bec": "Qu\u00e9bec",
        }
        for src, want in cases.items():
            self.assertEqual(norm(src), want)

    def test_accent_before_or_after_its_letter(self):
        cases = {
            "Qu´ebec Que´bec": "Québec Québec",
            "Gonza´lez, Ha´jek, Syrova´tka": "González, Hájek, Syrovátka",
            "Bo¨stro¨m, Mu¨ller, Pa¨a¨talo": "Böström, Müller, Päätalo",
            "Cˆote´, E´tude, ´Etude": "Côté, Étude, Étude",
            "Gu´erin": "Guérin",
        }
        for src, want in cases.items():
            self.assertEqual(norm(src), want)

    def test_ambiguous_accent_is_left_alone_without_evidence(self):
        for s in ("Wojtu´n", "Zivkovi´c", "Słowi´nski", "Meˇzaka"):
            self.assertEqual(norm(s), s)
        self.assertEqual(norm("Qu´ ebec"), "Qu´ ebec")  # "qú" does not exist, and the next letter is across a space
        self.assertEqual(norm("l´homme, d´eau"), "l´homme, d´eau")  # apostrophes, not accents

    def test_only_the_next_letter_can_carry_it(self):
        self.assertEqual(norm("Guˆen´e, K¨oppen, Salath´e, Ni˜no"), "Guêné, Köppen, Salathé, Ni˜no")

    def test_document_words_settle_an_ambiguous_accent(self):
        self.assertEqual(norm("Wojtu´n and Wojtuń"), "Wojtuń and Wojtuń")
        self.assertEqual(norm("Meˇzaka and Mežaka"), "Mežaka and Mežaka")
        self.assertEqual(norm("Zivkovi´c and Zivković"), "Zivković and Zivković")
    def test_ambiguous_or_real_symbols_untouched(self):
        for s in ("x^2 and \u02c6y fit", "l\u00b4homme, d\u00b4eau", "a `quoted` word, a` b", "ou` 20\u02da", "ba`", "a`b` code"):
            self.assertEqual(norm(s), s)

    def test_code_and_math_untouched(self):
        self.assertEqual(norm("`Que\u00b4bec` and $e\u00b4$ but Que\u00b4bec"), "`Que\u00b4bec` and $e\u00b4$ but Qu\u00e9bec")

class EntityTests(unittest.TestCase):
    def test_entities_back_to_characters_where_safe(self):
        self.assertEqual(norm("Q &amp; A, P &lt; E, x &lt;= 2, a &gt; b"), "Q & A, P < E, x <= 2, a > b")

    def test_entities_kept_where_markdown_would_misread_them(self):
        self.assertEqual(norm("&lt;div&gt; and &lt;b"), "&lt;div> and &lt;b")  # never the start of a tag
        self.assertEqual(norm("&gt; not a quote\n  &gt; nor this"), "&gt; not a quote\n  &gt; nor this")
        self.assertEqual(norm("`a &amp; b` $x &lt; 1$"), "`a &amp; b` $x &lt; 1$")  # code and math untouched
        self.assertEqual(norm("&amp;lt; stays"), "&amp;lt; stays")


class HyphenTests(unittest.TestCase):
    def test_joined_when_the_document_has_the_word(self):
        text, c = normalize("The sample was decom- posed. Decomposed peat is dark.")
        self.assertEqual(text, "The sample was decomposed. Decomposed peat is dark.")
        self.assertEqual(c["joined"], 1)

    def test_compound_kept_with_its_hyphen(self):
        self.assertEqual(norm("un horizon ferro- humique ; le ferro-humique domine"), "un horizon ferro-humique ; le ferro-humique domine")

    def test_unknown_left_alone(self):
        self.assertEqual(norm("a long exam- ple here"), "a long exam- ple here")

    def test_suspended_hyphens_ions_and_ranges_left_alone(self):
        for s in ("pre- and post-war soils", "pré- et post-opératoire", "NO3- availability rose", "pages 331- 352", "Cl- were measured", "the e- mail"):
            self.assertEqual(norm(s + " and" + " availability measured mail email were"), s + " and availability measured mail email were")

    def test_capitalised_second_part_left_alone(self):
        self.assertEqual(norm("Dam- Geogenous and damgeogenous"), "Dam- Geogenous and damgeogenous")

    def test_code_math_and_urls_untouched(self):
        s = "`decom- posed` $a- b$ ```\nde- composed\n``` https://x.org/de- composed decomposed"
        self.assertEqual(norm(s), s.replace("https://x.org/de- composed", "https://x.org/de- composed"))
        self.assertIn("`decom- posed`", norm(s))
        self.assertIn("```\nde- composed\n```", norm(s))


if __name__ == "__main__":
    unittest.main()
