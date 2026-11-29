"""Display equations as pictures, LaTeX, or both (pure functions, no Docling).

Three modes (option "equations"):
  image         the equation is cut from the page at the source resolution;
                the formula model does not run (fast, and exact)
  image+latex   the picture, then the model's LaTeX in a folded Obsidian
                callout marked "auto-generated, verify"
  latex         the LaTeX, with the picture folded under it; if the LaTeX
                looks damaged: the picture, with the LaTeX folded under it

Why: in the 2026-10-07 batch the formula model looped or mixed in text of the
next column in 148 of 361 equation blocks; a picture
is never wrong, a transcription sometimes is. Before this module, "Equations
off" wrote an HTML comment Obsidian does not show: the equation was lost.

Boxes are (left, top, right, bottom) in PDF points, top-left origin.
"""

from __future__ import annotations

import re

LOOP = re.compile(r"(.{12,}?)\1{3,}", re.S)
_ENV = re.compile(r"\\begin\s*\{\s*(?:array|matrix|[bpvV]matrix|cases|aligned|align\*?|split|gathered|smallmatrix)")
NUMBER = re.compile(r"^\(\s*([A-Z]{0,2}\s?\d{1,3}(?:\.\d{1,2})?\s?[a-z]?)\s*\)$|^\[\s*(\d{1,3}[a-z]?)\s*\]$")
MARGIN_PT = 4.0  # around the cut picture
MAX_LINE_GAP = 0.8  # successive zones closer than this many line heights are one equation


def damaged(latex: str) -> list[str]:
    """Signs that the model's LaTeX is wrong (each seen in the 2026-10-07 batch). Empty list: looks fine."""
    s = latex.strip()
    if not s:
        return ["empty"]
    signs = []
    if LOOP.search(s.replace(" ", "")):
        signs.append("loop")
    if "\\intertext" in s:
        signs.append("intertext")
    if "&" in s and not _ENV.search(s):
        signs.append("stray-&")
    if s.count("{") != s.count("}"):
        signs.append("braces")
    if len(s) > 1500:
        signs.append("too-long")
    return signs


_EQNO = re.compile(r"\s*\\(?:eqno|tag\*?)\s*(?:\{[^{}]*\}|\(\s*[^()]{1,8}\s*\)|[^\s]{1,8})\s*$")
_TRAILING_NUMBER = re.compile(r"\s*(?:\\[,;!]\s*|~\s*)*\(\s*([A-Z]{0,2}\s?\d{1,3}(?:\.\d{1,2})?[a-z]?)\s*\)\s*$")
_TRAILING_SPACING = re.compile(r"(?:\s*(?:\\[,;!: ]|\\q?quad|~))+\s*$")


def clean_reader(latex: str, number: str | None) -> str:
    """LaTeX from the equation reader (PP-FormulaNet+), ready for the note.

    The reader copies the printed number as "\\eqno(3)" or a trailing "(3)":
    removed, since the engine adds \\tag{} from the PDF's own text (never
    from a model). A trailing "(n)" is removed only when it is that number,
    so "f(1)" stays. Trailing spacing commands are dropped."""
    s = (latex or "").strip().strip("$").strip()
    s = _EQNO.sub("", s)
    m = _TRAILING_NUMBER.search(s)
    if m and number and m.group(1).replace(" ", "") == number:
        s = s[: m.start()]
    return _TRAILING_SPACING.sub("", s).strip()


def number_of(text: str) -> str | None:
    """'(3)', '(A4)', '(2b)', '[12]' -> '3', 'A4', '2b', '12'; anything else -> None."""
    m = NUMBER.match(text.strip())
    if not m:
        return None
    return (m.group(1) or m.group(2)).replace(" ", "")


def _height(b: tuple) -> float:
    return max(b[3] - b[1], 1.0)


def _h_overlap(a: tuple, b: tuple) -> float:
    return min(a[2], b[2]) - max(a[0], b[0])


def group(boxes: list[tuple]) -> list[list[int]]:
    """Group successive display formula zones of one page that belong to one
    equation (the layout model often cuts a multi-line equation in pieces):
    the next zone starts less than MAX_LINE_GAP line heights below the
    previous one and overlaps it horizontally. boxes are in reading order."""
    groups: list[list[int]] = []
    for i, b in enumerate(boxes):
        if groups:
            prev = boxes[groups[-1][-1]]
            gap = b[1] - prev[3]
            line = min(_height(prev), _height(b), 40.0)
            if -line <= gap <= MAX_LINE_GAP * line and _h_overlap(prev, b) > 0:
                groups[-1].append(i)
                continue
        groups.append([i])
    return groups


def union(boxes: list[tuple]) -> tuple:
    return (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))


def find_number(box: tuple, texts: list[tuple[int, tuple, str]]) -> tuple[int, str] | None:
    """The equation number printed on the formula's line, to its right (or left):
    a short text item such as '(3)' whose vertical centre lies inside the box.
    texts: (index, box, text). Returns (index, number) or None."""
    best = None
    for idx, b, t in texts:
        n = number_of(t)
        if n is None:
            continue
        cy = (b[1] + b[3]) / 2
        if not (box[1] - 2 <= cy <= box[3] + 2):
            continue
        dist = b[0] - box[2] if b[0] >= box[2] else box[0] - b[2] if b[2] <= box[0] else 0.0
        if dist > 300:
            continue
        if best is None or dist < best[0]:
            best = (dist, idx, n)
    return (best[1], best[2]) if best else None


def crop_box(box: tuple, page_w: float, page_h: float, margin: float = MARGIN_PT) -> tuple:
    return (max(0.0, box[0] - margin), max(0.0, box[1] - margin), min(page_w, box[2] + margin), min(page_h, box[3] + margin))


def alt_text(number: str | None, page: int) -> str:
    return f"Equation ({number}), page {page}" if number else f"Equation, page {page}"


def render(mode: str, image: str | None, alt: str, latex: str, inline: bool = False) -> str:
    """Markdown for one equation. image: the picture's link (URL-encoded), or None if it could not be cut."""
    latex = latex.strip()
    bad = damaged(latex)
    math = f"${latex}$" if inline else f"$${latex}$$"
    if image is None:  # no picture: the LaTeX, whatever it is, rather than nothing
        return math if latex else ""
    pic = f"![{alt}]({image})"
    if inline:
        return pic if (mode != "latex" or bad) else math
    if mode == "image" or not latex:
        return pic
    if mode == "latex" and not bad:
        # The LaTeX shown (searchable, editable), the picture folded under it to check in one click
        # (author's choice, 2026-10-11, once the equation reader made the LaTeX reliable).
        return f"{math}\n\n> [!note]- Picture of the equation\n> {pic}"
    label = "LaTeX (auto-generated, looks damaged)" if bad else "LaTeX (auto-generated, verify)"
    folded = "\n".join(f"> {line}" if line else ">" for line in f"$${latex}$$".splitlines())
    return f"{pic}\n\n> [!note]- {label}\n{folded}"
