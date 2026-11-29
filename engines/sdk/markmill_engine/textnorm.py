"""Conservative clean-up of the final Markdown text.

Measured on 130 Docling outputs of the benchmark (2026-10-06): Docling already
removes ligatures, non-breaking spaces and curly apostrophes, and joins most
words split at line ends. What is left is 88 "word- word" pairs, and most of
them are NOT split words: ions ("NO3- availability"), page ranges
("331- 352"), suspended hyphens ("pre- and post-"), compounds split at a line
end ("ferro- humique"). Joining them blindly would do more harm than good.

Rules, each safe without a dictionary:
  ligatures   U+FB00-FB06 become their letters (other engines may emit them)
  spaces      no-break spaces become plain spaces (Obsidian search)
  hyphens     "left- right" (both lowercase letters, left >= 2 letters, right
              not a conjunction) is joined to "leftright" only if that word
              appears elsewhere in the same document, and becomes
              "left-right" only if that form does; otherwise left as it is.
Code blocks, inline code and math ($...$) are never touched. French spacing
before ":" and "?" is not changed: the source's typography is kept (a taste,
and a risk with times, URLs and ratios).
"""

from __future__ import annotations

import re
import unicodedata

from markmill_engine.glyphs import repair as repair_glyphs

LIGATURES = {"ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st"}
CONJUNCTIONS = {"and", "or", "to", "et", "ou", "à", "und", "oder", "y", "o"}
_WORD = r"[^\W\d_]"
_SPLIT = re.compile(rf"\b({_WORD}{{2,}})- ({_WORD}+)\b")
_SOFT_HYPHEN = re.compile("­[ \t]*")
# Letter-spaced headings of some publishers: "## A B S T R A C T".
_SPACED_HEADING = re.compile(r"^(#{1,6} )((?:[A-Z] ){3,}[A-Z])$", re.M)
_KNOWN_SPACED = {"ARTICLEINFO": "ARTICLE INFO", "ARTICLEHISTORY": "ARTICLE HISTORY", "KEYWORDS": "KEYWORDS"}


def _unspace_heading(m: re.Match) -> str:
    joined = m.group(2).replace(" ", "")
    return m.group(1) + _KNOWN_SPACED.get(joined, joined)


_CENTER_DIV = re.compile(r'<div style="text-align: center;">((?:(?!<div).)*?)</div>', re.S)
_ENTITY = re.compile(r"&amp;(?!(?:lt|gt|amp|quot|#\d+);)|&lt;(?=[\s\d=~.,;:)\-+]|$)|&gt;", re.M)
_PROTECTED = re.compile(r"```.*?```|`[^`\n]*`|\$\$.*?\$\$|\$[^$\n]+\$|https?://\S+", re.S)


# Accents some fonts write as a separate character ("Que´bec", "Forˆet", "a`").
# Spacing accent -> combining accent, and the letters that normally carry it:
# the composed letter must exist AND the base must be a usual one (no "Ĉ" in "Cˆote").
_ACCENT = {"\u00b4": "\u0301", "`": "\u0300", "\u00a8": "\u0308", "\u02dc": "\u0303", "\u00b8": "\u0327", "\u02c7": "\u030c", "\u02da": "\u030a", "\u02c6": "\u0302"}
_ACCENT_BASES = {"´": "aeiouyAEIOUY", "`": "aeiouAEIOU", "¨": "aeiouyAEIOUY", "˜": "nNaAoO", "¸": "cC", "ˇ": "cCsSzZrReEnN", "˚": "aA", "ˆ": "aeiouAEIOU"}
_ACC_AFTER = re.compile("([A-Za-z])([´¨˜¸ˇ˚])")  # a spacing accent after a letter: "e´" is é, or "´n" is ń
_ACC_NEXT_CONSONANTS = {"´": "cnsz", "ˇ": "cnrsz"}  # consonants that carry the accent written before them
_ACC_BEFORE = re.compile("(?<![^\\W\\d_])([´¨])([AEIOUaeiou])")  # "´E" at a word start is É
_ACC_CIRC = re.compile("(?<=[A-Za-zÀ-ÿ])ˆ([aeiouAEIOU])")  # "Forˆet": the hat comes first, never after a space (statistical hat)
_ACC_COMBINING = re.compile("([A-Za-z])([\u0300-\u036f])")


def _compose(base: str, accent: str) -> str | None:
    if base not in _ACCENT_BASES[accent]:
        return None
    r = unicodedata.normalize("NFC", base + _ACCENT[accent])
    return r if len(r) == 1 else None


def _pick_accent_reading(text: str, m: re.Match, vocab: set[str] | None) -> tuple[str, bool] | None:
    """Letter that the spacing accent at m belongs to: (composed letter, True if it is the NEXT letter).

    Fonts write the accent after its letter ("Que´bec") or before it ("Qu´ebec", "Wojtu´n"). A wrong
    letter is worse than a loose accent, so None (leave it) unless one reading is clearly right:
    the previous letter wins when the next one cannot carry the accent; the next letter is a candidate
    only after "qu"/"gu" + e/i, or as n/c/s/z (r for the caron) after a vowel other than e, not
    before a vowel; two valid readings are settled by the document's words, otherwise left alone."""
    s, i, acc = m.string, m.end(), m.group(2)
    prev, nxt = m.group(1), s[i : i + 1]
    p = _compose(prev, acc)
    q = None
    silent_u = acc == "´" and prev in "uU" and i >= 3 and s[i - 3] in "qgQG"  # "qú" and "gú" do not exist: "Qu´ebec"
    if silent_u:
        p = None
    if nxt.isascii() and nxt.isalpha() and not (s[i + 1 : i + 2] in _ACCENT):  # a letter with its own accent: ours is the previous
        if p is None and nxt in "aeiouAEIOU" and (acc == "¨" or silent_u or (acc == "´" and i >= 3 and s[i - 3].isalpha())):
            return (r, True) if (r := _compose(nxt, acc)) else None  # only the next letter can carry it ("K¨oppen", "Salath´e")
        if nxt.lower() in _ACC_NEXT_CONSONANTS.get(acc, "") and not (acc == "´" and (prev in "eE" or s[i + 1 : i + 2] and s[i + 1] in "aeiouAEIOU")):
            r = unicodedata.normalize("NFC", nxt + _ACCENT[acc])
            q = r if len(r) == 1 else None
    if p and not q:
        return p, False
    if q and not p:
        return q, True
    if p and q and vocab:
        ws, we = i - 2, i + 1
        while ws > 0 and s[ws - 1].isalpha():
            ws -= 1
        while we < len(s) and s[we].isalpha():
            we += 1
        in_p = (s[ws : i - 2] + p + s[i:we]).lower() in vocab
        in_q = (s[ws : i - 1] + q + s[i + 1 : we]).lower() in vocab
        if in_p != in_q:
            return (q, True) if in_q else (p, False)
    return None


def _recompose_spacing(text: str, vocab: set[str] | None) -> tuple[str, int]:
    out, pos, n = [], 0, 0
    for m in _ACC_AFTER.finditer(text):
        if m.start() < pos:
            continue
        r = _pick_accent_reading(text, m, vocab)
        if r is None:
            continue
        letter, is_next = r
        out.append(text[pos : m.start()] + (m.group(1) + letter if is_next else letter))
        pos = m.end() + (1 if is_next else 0)
        n += 1
    out.append(text[pos:])
    return "".join(out), n


def recompose_accents(text: str, vocab: set[str] | None = None) -> tuple[str, int]:
    n = 0

    def sub(compose):
        def f(m: re.Match) -> str:
            nonlocal n
            r = compose(m)
            if r is None:
                return m.group(0)
            n += 1
            return r
        return f

    text = _ACC_CIRC.sub(sub(lambda m: _compose(m.group(1), "ˆ")), text)
    text, k = _recompose_spacing(text, vocab)
    n += k
    text = _ACC_BEFORE.sub(sub(lambda m: _compose(m.group(2), m.group(1))), text)
    text = _ACC_COMBINING.sub(sub(lambda m: (r if len(r := unicodedata.normalize("NFC", m.group(0))) == 1 else None)), text)
    return text, n


# "à" written "a`" (alone) and "è" written "e`" (inside a word). A backtick is also Markdown code, so a
# line is fixed only when EVERY backtick on it is such an accent (never inside a fenced block).
_GRAVE = re.compile("(?<![\\w`])([aA])`(?![\\w`])|([aeiouAEIOU])`(?=[A-Za-z])")


def _recompose_graves(text: str) -> tuple[str, int]:
    out, n, fenced = [], 0, False
    for line in text.split("\n"):
        if line.lstrip().startswith("```"):
            fenced = not fenced
        elif not fenced and "`" in line:
            found = list(_GRAVE.finditer(line))
            if len(found) == line.count("`"):
                line = _GRAVE.sub(lambda m: _compose(m.group(1) or m.group(2), "`"), line)
                n += len(found)
        out.append(line)
    return "\n".join(out), n


def _vocabulary(text: str) -> set[str]:
    return {w.lower() for w in re.findall(rf"{_WORD}+(?:-{_WORD}+)*", text)}


def normalize(text: str) -> tuple[str, dict[str, int]]:
    """Return the cleaned text and how many changes of each kind were made."""
    counts = {"ligatures": 0, "spaces": 0, "entities": 0, "joined": 0, "hyphenated": 0, "kept": 0, "soft_hyphens": 0, "spaced_headings": 0, "html_wrappers": 0, "accents": 0}
    # Characters the fonts did not map to Unicode first (glyphs.py).
    text, glyph_counts = repair_glyphs(text)
    counts.update(glyph_counts)
    # A soft hyphen (U+00AD) only marks where a word may break: "peat\xad lands"
    # is "peatlands" (4,841 in 42 notes of the overnight batch).
    text, counts["soft_hyphens"] = _SOFT_HYPHEN.subn("", text)
    text, counts["spaced_headings"] = _SPACED_HEADING.subn(_unspace_heading, text)
    # PaddleOCR-VL wraps captions in centring <div>s: plain Markdown text instead.
    text, counts["html_wrappers"] = _CENTER_DIV.subn(lambda m: m.group(1).strip(), text)
    text, counts["accents"] = _recompose_graves(text)  # before the code spans are set aside
    vocab = _vocabulary(text)

    def fix(chunk: str) -> str:
        chunk, n = recompose_accents(chunk, vocab)
        counts["accents"] += n
        for lig, letters in LIGATURES.items():
            n = chunk.count(lig)
            if n:
                counts["ligatures"] += n
                chunk = chunk.replace(lig, letters)
        n = chunk.count(" ") + chunk.count(" ")
        if n:
            counts["spaces"] += n
            chunk = chunk.replace(" ", " ").replace(" ", " ")

        # Docling escapes &, < and > as HTML entities: "P &lt; E", "Q &amp; A".
        # Back to plain characters where Markdown cannot misread them: "<"
        # only before a space, digit or sign (never the start of a tag), ">"
        # never at the start of a line (it would make a quotation).
        def entity(m: re.Match) -> str:
            if m.group(0) == "&gt;":
                line_start = m.string.rfind("\n", 0, m.start()) + 1
                if not m.string[line_start : m.start()].strip():
                    return m.group(0)  # "> " at the start of a line is a quotation
            counts["entities"] += 1
            return {"&amp;": "&", "&lt;": "<", "&gt;": ">"}[m.group(0)]

        chunk = _ENTITY.sub(entity, chunk)

        def split(m: re.Match) -> str:
            left, right = m.group(1), m.group(2)
            if not right[0].islower() or right.lower() in CONJUNCTIONS:
                counts["kept"] += 1
                return m.group(0)
            if (left + right).lower() in vocab:
                counts["joined"] += 1
                return left + right
            if f"{left}-{right}".lower() in vocab:
                counts["hyphenated"] += 1
                return f"{left}-{right}"
            counts["kept"] += 1
            return m.group(0)

        return _SPLIT.sub(split, chunk)

    out, pos = [], 0
    for m in _PROTECTED.finditer(text):
        out.append(fix(text[pos : m.start()]))
        out.append(m.group(0))
        pos = m.end()
    out.append(fix(text[pos:]))
    return "".join(out), counts
