"""Repair unreadable symbols (U+FFFD) of a note from the PDF's own text layer.

Run as a child process (pdfium is not thread-safe, so never inside the engine):
    python layer_repair.py < {"pdf": path, "text": note text, "first": 1, "last": 9}
prints {"text": repaired text, "fixed": n, "left": n}.

First applied to the 2026-10-07 batch (1,067 symbols). docling-parse loses symbols that pdfium
reads in the same text layer (E9). For each run of U+FFFD, a few words of
context on each side are looked up in the layer (whitespace and line-end
hyphens ignored); only when every match gives the same 1 to 4 characters is
the run replaced (never a guess). Also: decimal points read as colons and
plus-minus read as hyphens, where the layer confirms them; ion charges some
fonts write as "þ". Engine option "layer_repair", on by default since E12
(2026-10-11).
"""

from __future__ import annotations

import json
import re
import sys

RUN = re.compile("�+")
CTX_WORDS = 3
DECIMAL_END = re.compile(r"\d\.\d+$")
DECIMAL_START = re.compile(r"\d+\.\d")
LIGATURES = ("ff", "fi", "fl", "ffi", "ffl")
# A single U+FFFD inside a word of letters (no digit or second U+FFFD in that word).
IN_WORD = re.compile(r"(?<![\w�])([^\W\d_]*)�([^\W\d_]*)(?![\w�])")


def layer_text(pdf: str, first: int = 1, last: int | None = None) -> str:
    import pypdfium2 as pdfium

    doc = pdfium.PdfDocument(pdf)
    try:
        last = min(last or len(doc), len(doc))
        text = "\n".join(doc[i].get_textpage().get_text_range() for i in range(first - 1, last))
    finally:
        doc.close()
    text = re.sub("[￾­]\\s*", "", text)  # pdfium's line-end hyphen marks
    return _dashes(text)


def _dashes(s: str) -> str:
    """One hyphen for every dash and minus, on both sides of the match."""
    return re.sub("[−–‐‑]", "-", s)


def ctx_pattern(s: str) -> str:
    """Regex for a context string: words in order, any whitespace between, '-' line breaks allowed."""
    parts = [re.escape(w) for w in _dashes(s).split()]
    return r"[\s\-]*".join(parts)


def context(note: str, start: int, end: int) -> tuple[str, str, bool, bool]:
    left = note[max(0, start - 80) : start]
    right = note[end : end + 80]
    # Stop at markup and other unreadable runs; keep the last/first few words.
    left = re.split("[�|*_#`\n]", left)[-1]
    right = re.split("[�|*_#`\n]", right)[0]
    lw = left.split()
    rw = right.split()
    # The words right next to the run may be glued to it ("20�C"): keep them whole.
    left_s = " ".join(lw[-CTX_WORDS:]) if lw else ""
    right_s = " ".join(rw[:CTX_WORDS]) if rw else ""
    glued_left = bool(left) and not left[-1].isspace()
    glued_right = bool(right) and not right[0].isspace()
    return left_s, right_s, glued_left, glued_right


def resolve(layer: str, left: str, right: str, glued_left: bool, glued_right: bool, n: int) -> str | None:
    # One word in all ("101.4 � 14.1" in a table cell): enough only between two decimals, for ± or ×.
    pair = len((left + right).split()) < 2
    if pair and not (DECIMAL_END.search(left) and DECIMAL_START.match(right)):
        return None  # too little context to be sure
    def candidates(gap_l: str, gap_r: str) -> set[str]:
        pat = ctx_pattern(left) + gap_l + r"([^\s\w]{1,%d}|[^\s]{1,%d}?)" % (max(n, 1) + 1, max(n, 1)) + gap_r + ctx_pattern(right)
        if pair:
            pat = r"(?<![\d.])" + pat + r"(?!\.?\d)"  # whole numbers, not the end or start of longer ones
        return {m.group(1) for m in re.finditer(pat, layer)}

    found = candidates("" if glued_left else r"\s*", "" if glued_right else r"\s*")
    # The note often glues a sign the layer spaces ("29�0.003" for "29 ± 0.003"):
    # when nothing matches as written, ignore spacing, but then for ± or × only.
    loose = not found
    if loose:
        found = candidates(r"\s*", r"\s*")
    if len(found) != 1:
        return None
    ch = found.pop()
    if (pair or loose) and ch not in ("±", "×"):
        return None
    if "�" in ch or not ch.strip() or any(ord(c) < 32 or 0xE000 <= ord(c) <= 0xF8FF for c in ch):
        return None  # pdfium could not read it either (control or private-use character)
    if ch == "-":
        # Read as a hyphen by pdfium: a minus sign (exponents, negative values).
        # A range "2000-1900" also becomes a minus; an en dash cannot be told
        # from a flattened exponent ("10 -8"), so no guess.
        return "−"
    if ch == "◦":  # pdfium's "◦" is the degree sign
        return "°"
    return ch


# Ion charges in some publishers' fonts: "Fe (2þ)" is Fe 2+, "Cl (�)" is Cl −.
CHARGE_PLUS = re.compile(r"\b([A-Z][a-z]?) ?\((\d?)þ\)")
CHARGE_MINUS = re.compile(r"\b([A-Z][a-z]?) ?\((\d?)�\)")
DECIMAL_COLON = re.compile(r"(?<![\d:])(\d+):(\d+)(?![\d:])")
PLUS_MINUS = re.compile(r"(?<![\d.])(\d+(?:\.\d+)?) ?- ?(\d+(?:\.\d+)?)(?![\d.])")


def fix_decimal_colons(text: str, layer: str) -> tuple[str, int]:
    """docling-parse read the decimal point of some fonts as a colon ("15:6" for 15.6).
    A number is fixed only where the layer has it with a point and never with a
    colon (times such as 10:30 stay), and only in notes with 3 such numbers or more."""

    def confirmed(m: re.Match) -> bool:
        a, b = m.group(1), m.group(2)
        return f"{a}.{b}" in layer and f"{a}:{b}" not in layer

    hits = [m for m in DECIMAL_COLON.finditer(text) if confirmed(m)]
    if len(hits) < 3:
        return text, 0
    return DECIMAL_COLON.sub(lambda m: f"{m.group(1)}.{m.group(2)}" if confirmed(m) else m.group(0), text), len(hits)


def fix_plus_minus(text: str, layer: str) -> tuple[str, int]:
    """A "±" read as a hyphen ("15.6-5.0"): fixed where the layer has these two
    numbers with "±" and never with a hyphen or a dash."""
    flat = re.sub(r"\s+", "", layer)

    def repl(m: re.Match) -> str:
        a, b = m.group(1), m.group(2)
        if f"{a}±{b}" in flat and f"{a}-{b}" not in flat:
            return m.group(0).replace("-", "±", 1)
        return m.group(0)

    new = PLUS_MINUS.sub(repl, text)
    return new, new.count("±") - text.count("±")


def fix_ligatures(text: str, layer: str) -> tuple[str, int]:
    """"di�erent": some TeX fonts give docling-parse no Unicode for ff, ffi..., which
    pdfium reads as 2 or 3 letters (so the one-character context match fails).
    Replaced only when exactly one ligature makes a whole word of the layer."""
    words = set(re.findall(r"[^\W\d_]+", layer))
    n = 0

    def repl(m: re.Match) -> str:
        nonlocal n
        a, b = m.group(1), m.group(2)
        if not (a and b) and len(a + b) < 3:  # "�ow" may be a symbol before "ow"
            return m.group(0)
        found = [a + lig + b for lig in LIGATURES if a + lig + b in words]
        if len(found) != 1:
            return m.group(0)
        n += 1
        return found[0]

    return IN_WORD.sub(repl, text), n


def repair(text: str, layer: str) -> tuple[str, int, int]:
    """(repaired text, symbols fixed, U+FFFD runs left as they were)."""
    text, n_lig = fix_ligatures(text, layer)
    text, n_colons = fix_decimal_colons(text, layer)
    text, n_pm = fix_plus_minus(text, layer)
    text, n_plus = CHARGE_PLUS.subn(lambda m: f"{m.group(1)} ({m.group(2)}+)", text)
    text, n_minus = CHARGE_MINUS.subn(lambda m: f"{m.group(1)} ({m.group(2)}−)", text)
    out, pos, fixed, left_alone = [], 0, n_lig + n_colons + n_pm + n_plus + n_minus, 0
    for m in RUN.finditer(text):
        lft, rgt, gl, gr = context(text, m.start(), m.end())
        ch = resolve(layer, lft, rgt, gl, gr, len(m.group(0)))
        if ch is None:
            left_alone += 1
            continue
        out.append(text[pos : m.start()])
        out.append(ch)
        pos = m.end()
        fixed += 1
    out.append(text[pos:])
    return "".join(out), fixed, left_alone


def main() -> None:
    job = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    text, fixed, left = repair(job["text"], layer_text(job["pdf"], int(job.get("first", 1)), job.get("last")))
    sys.stdout.buffer.write(json.dumps({"text": text, "fixed": fixed, "left": left}, ensure_ascii=False).encode("utf-8"))


if __name__ == "__main__":
    main()
