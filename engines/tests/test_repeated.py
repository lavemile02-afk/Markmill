"""Lines repeated on many pages (markmill_engine/repeated.py), on synthetic pages."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sdk"))
from markmill_engine.repeated import remove_repeated  # noqa: E402

FOOTER = "Downloaded from https://agupubs.onlinelibrary.wiley.com/doi/10.1029/2021JG00{n} by Example University, Wiley Online Library on [{d}/10/2026]. See the Terms and Conditions (https://onlinelibrary.wiley.com/terms-and-conditions) on Wiley Online Library for rules of use."


WORDS = "peat carbon methane water table flux moss sedge root ditch bog fen litter oxygen nitrogen sulphur".split()


def body(p: int) -> str:
    # Pages of real text: their words differ from page to page.
    a, b = WORDS[p % len(WORDS)], WORDS[(p * 3 + 1) % len(WORDS)]
    return f"The {a} samples taken near the {b} were dried and weighed before the analysis of page {p}.\n\nThe second paragraph discusses {b} and {a} in more detail for this site."


class RepeatedTests(unittest.TestCase):
    def test_wiley_footer_removed_with_variable_numbers(self):
        pages = {p: f"{body(p)}\n\n{FOOTER.format(n=p, d=10 + p)}" for p in range(1, 9)}
        out, info = remove_repeated(pages)
        # Its numbers differ: the first stays, in case it was real text.
        self.assertEqual(info["removed"], 7)
        self.assertEqual(len(info["lines"]), 1)
        self.assertTrue(info["lines"][0].startswith("Downloaded from"))
        self.assertIn("Downloaded from", out[1])
        for p in range(2, 9):
            self.assertNotIn("Downloaded from", out[p])
            self.assertEqual(out[p].strip(), body(p))

    def test_identical_footer_removed_everywhere(self):
        pages = {p: f"{body(p)}\n\n{FOOTER.format(n=7, d=12)}" for p in range(1, 10)}
        out, info = remove_repeated(pages)
        self.assertEqual(info["removed"], 9)
        self.assertTrue(all("Downloaded" not in t for t in out.values()))

    def test_continued_table_caption_kept_once(self):
        caption = "Table {n}. Soil properties of the twelve sampling sites, continued from the previous page"
        pages = {p: f"{caption.format(n=p)}\n\n{body(p)}" for p in range(1, 7)}
        out, info = remove_repeated(pages)
        self.assertTrue(out[1].startswith("Table 1. Soil properties"))
        self.assertEqual(info["removed"], 5)

    def test_sideways_footer_in_the_middle_of_a_page(self):
        # The reading order may put a vertical footer anywhere.
        pages = {p: f"{body(p)}\n\n{FOOTER.format(n=1, d=12)}\n\nMore text about {WORDS[p]} and ecosystem respiration.\n\nLast words of page {p}." for p in range(1, 7)}
        out, info = remove_repeated(pages)
        self.assertEqual(info["removed"], 6)
        self.assertTrue(all("Downloaded" not in t and "ecosystem respiration" in t for t in out.values()))

    def test_page_numbers_and_running_titles_kept(self):
        pages = {p: f"Journal of Geophysical Research: Biogeosciences\n\nMOORE ET AL.\n\n{body(p)}\n\n{p}" for p in range(1, 11)}
        out, info = remove_repeated(pages)
        self.assertEqual(info["removed"], 0)
        self.assertEqual(out, pages)

    def test_short_sections_and_headings_repeated_in_the_body_kept(self):
        pages = {p: f"## Methods and results of the field campaign in the peatland\n\n{body(p)}\n\nSee Table 1.\n\n| a | b |\n|---|---|\n| {p} | 2 |" for p in range(1, 7)}
        out, info = remove_repeated(pages)
        self.assertEqual(info["removed"], 0)
        self.assertEqual(out, pages)

    def test_a_long_sentence_on_few_pages_kept(self):
        # Quoted twice in a 10-page text (a definition, a hypothesis): real text.
        sentence = "We hypothesised that the water table controls the methane flux through the oxidation of methane in the upper peat."
        pages = {p: body(p) for p in range(1, 11)}
        pages[2] += "\n\n" + sentence
        pages[7] = sentence + "\n\n" + pages[7]
        out, info = remove_repeated(pages)
        self.assertEqual(info["removed"], 0)
        self.assertEqual(out, pages)

    def test_data_lines_whose_numbers_change_kept(self):
        # A log filled on each page: same words, numbers changing in many places.
        pages = {p: f"{body(p)}\n\nStation {p}: temperature {p + 3} degrees, humidity {40 + p} percent, wind {p * 2} km per hour" for p in range(1, 9)}
        out, info = remove_repeated(pages)
        self.assertEqual(info["removed"], 0)
        self.assertEqual(out, pages)

    def test_too_few_pages(self):
        pages = {1: f"{body(1)}\n\n{FOOTER.format(n=1, d=1)}", 2: f"{body(2)}\n\n{FOOTER.format(n=1, d=1)}"}
        self.assertEqual(remove_repeated(pages)[1]["removed"], 0)

    def test_code_blocks_and_quotes_untouched(self):
        line = "this exact long line of code is repeated in a block on every page of it"
        pages = {p: f"{body(p)}\n\n```\n{line}\n```\n\n> {line}" for p in range(1, 6)}
        out, info = remove_repeated(pages)
        self.assertEqual(info["removed"], 0)
        self.assertEqual(out, pages)


NOTICE = "10991085, 2022, 11, Downloaded from https://onlinelibrary.wiley.com/doi/10.1002/hyp.14719 by Office Of Scientific And Technical Information, Wiley Online Library on [19/08/2024]. See the Terms and Conditions (https://onlinelibrary.wiley.com/terms-and-conditions) on Wiley Online Library for rules of use; OA articles are governed by the applicable Creative Commons License"


class EchoTests(unittest.TestCase):
    """Docling labels the notice a page header on most pages and glues it to
    a paragraph on the others (Moore et al., 2022; Evans et Warburton, 2007)."""

    furniture = {p: [NOTICE, str(p)] for p in range(3, 20)}

    def test_notice_glued_to_a_paragraph_cut_out(self):
        pages = {1: body(1), 2: f"{body(2)}\n\n{NOTICE} For moderate persistent changes in WT, vegetation succession is minimal."}
        out, info = remove_repeated(pages, self.furniture)
        self.assertEqual(out[2], f"{body(2)}\n\nFor moderate persistent changes in WT, vegetation succession is minimal.")
        self.assertEqual(info["removed"], 1)
        self.assertTrue(info["lines"][0].startswith("10991085, 2022, 11, Downloaded"))

    def test_notice_in_the_middle_of_a_sentence(self):
        pages = {40: f"first modern accounts by Pearsall (1950, {NOTICE} 1971) and others."}
        out, _ = remove_repeated(pages, self.furniture)
        self.assertEqual(out[40], "first modern accounts by Pearsall (1950, 1971) and others.")

    def test_lost_ligatures_still_match(self):
        broken = NOTICE.replace("https://", "ht ps:/ ").replace("Office", "Of ice")
        out, info = remove_repeated({56: f"{broken} Frequency distribution"}, self.furniture)
        self.assertEqual(out[56], "Frequency distribution")
        self.assertEqual(info["removed"], 1)

    def test_the_word_before_the_notice_is_whole(self):
        # "and" + "Downloaded": letters doubled across two words are not squeezed.
        notice = NOTICE[NOTICE.index("Downloaded"):]
        furniture = {p: [notice] for p in range(3, 6)}
        out, _ = remove_repeated({2: f"peat and {notice} moss-"}, furniture)
        self.assertEqual(out[2], "peat and moss-")

    def test_a_notice_ending_with_a_number(self):
        notice = "Mires and Peat, Volume 26 (2020), Article 24, 18 pp., http://www.mires-and-peat.net/, ISSN 1819-754X International Mire Conservation Group and International Peatland Society, DOI: 10.19189/MaP.2019.OMB.StA.1790"
        out, info = remove_repeated({3: f"{notice} The bog was sampled in 2019."}, {p: [notice] for p in (1, 2)})
        self.assertEqual(out[3], "The bog was sampled in 2019.")

    def test_a_line_that_was_only_the_notice_disappears(self):
        out, _ = remove_repeated({2: f"{body(2)}\n\n{NOTICE}\n\nNext paragraph."}, self.furniture)
        self.assertEqual(out[2], f"{body(2)}\n\nNext paragraph.")

    def test_short_or_single_furniture_never_cuts_the_body(self):
        # A journal name or running title (short), or a long text labelled on one page only.
        title = "Hydrological Processes and the long title of this article on peatland water tables in the boreal zone"
        furniture = {p: ["Hydrological Processes", "MOORE ET AL."] for p in range(1, 10)}
        furniture[4] = [title]
        pages = {2: f"As shown in Hydrological Processes (MOORE ET AL.) and in {title}, the water table rose."}
        out, info = remove_repeated(pages, furniture)
        self.assertEqual(out, pages)
        self.assertEqual(info["removed"], 0)

    def test_headings_and_tables_untouched(self):
        pages = {2: f"## {NOTICE}\n\n| {NOTICE} |\n|---|"}
        out, _ = remove_repeated(pages, self.furniture)
        self.assertEqual(out, pages)


if __name__ == "__main__":
    unittest.main()
