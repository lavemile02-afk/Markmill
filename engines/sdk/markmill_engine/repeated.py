"""Lines repeated on many pages: page furniture that
Docling read as text, such as Wiley's "Downloaded from https://… by … on
[12/10/2026]. See the Terms and Conditions…" left up to 9 times in one note.

Run on the whole document, page by page. A line is removed only when it is
long (short lines are page numbers, running titles or headings of the text,
which are kept) and the same, once numbers are replaced by a joker, on many
pages:
  edge    among the first or last EDGE_LINES lines of a page, at least
          MIN_WORDS words, on at least MIN_PAGES pages and EDGE_SHARE of them;
  any     anywhere in the page, at least LONG_WORDS words, on at least
          MIN_PAGES pages and ANY_SHARE of them (a sideways footer that the
          reading order puts in the middle of a page).
Numbers may differ (a page number, a date in a footer) in at most
MAX_VARYING places: lines whose numbers change in more places are data (a
log, a form filled on each page), kept. When numbers differ at all, the
first occurrence stays (it may be a caption or a title continued on the next
pages); a line identical on every page (a download notice, a copyright) goes
everywhere.
Headings, tables, pictures, quotes, math, HTML comments and code blocks are
never touched. Better to leave a line than to remove real text.

Furniture echoes (measured 2026-10-21 on 125 of the author's PDFs): Docling
labels Wiley's download notice as a page header on most pages, but on the
others merges it into a paragraph, at its start, end or even mid-sentence
("…by Pearsall (1950, Downloaded from … Creative Commons License"). A line
rule cannot catch it without deleting the paragraph. So the texts Docling
labelled page header or footer, when long (ECHO_CHARS) and on at least
ECHO_PAGES pages, are cut out of the body wherever they appear again, the
rest of the line kept. Compared on letters and digits only, digits as a
joker, doubled letters squeezed: lost ligatures ("ht ps:/", "Of ice") match.
Repetition alone was not enough: on the same PDFs, long passages repeated on
3+ pages were mostly real text (similar figure captions, table notes, a book
cited in several references).
"""

from __future__ import annotations

import math
import re

EDGE_LINES = 3
MIN_WORDS = 8
LONG_WORDS = 12
MIN_PAGES = 3
EDGE_SHARE = 0.3
ANY_SHARE = 0.5
MAX_VARYING = 2
ECHO_CHARS = 100  # normalized characters: about 18 words (a running title is shorter)
ECHO_PAGES = 2
_NUMBER = re.compile(r"\d+")
_SKIP = re.compile(r"^\s*(?:#|\||!\[|\$\$|>|<!--|```|~~~|\[\^)")
_FENCE = re.compile(r"^\s*(```|~~~)")


def _key(line: str) -> str:
    """The line compared across pages: numbers (pages, dates, IPs) as '#',
    emphasis and case ignored."""
    text = re.sub(r"[*_`]", "", line).casefold()
    return " ".join(_NUMBER.sub("#", text).split())


def _usable(lines: list[str]) -> list[int]:
    """Indexes of the lines that may hold furniture (not headings, tables…)."""
    fenced = False
    usable: list[int] = []
    for i, line in enumerate(lines):
        if _FENCE.match(line):
            fenced = not fenced
            continue
        if fenced or not line.strip() or _SKIP.match(line):
            continue
        usable.append(i)
    return usable


def _candidates(text: str) -> list[tuple[int, str, bool]]:
    """(line index, key, at an edge) of the lines that may be furniture."""
    lines = text.split("\n")
    content = [i for i, line in enumerate(lines) if line.strip()]
    edges = set(content[:EDGE_LINES] + content[-EDGE_LINES:])
    return [(i, _key(lines[i]), i in edges) for i in _usable(lines) if len(lines[i].split()) >= MIN_WORDS]


def _letters(text: str) -> tuple[str, list[int], list[int]]:
    """Letters and digits only, lower case, each digit run as '#', doubled
    characters squeezed (lost ligatures: "ht ps", "Of ice"); with where each
    kept character starts and ends in the text (a number spans its digits)."""
    out: list[str] = []
    pos: list[int] = []
    ends: list[int] = []
    for i, ch in enumerate(text):
        c = ch.lower()
        if c.isdigit():
            if i and text[i - 1].isdigit():
                ends[-1] = i  # the same number
                continue
            c = "#"
        elif len(c) != 1 or not c.isalnum():
            continue
        elif out and out[-1] == c and text[i - 1].lower() == c:
            continue  # a doubled letter within a word ("https" = "ht ps")
        out.append(c)
        pos.append(i)
        ends.append(i)
    return "".join(out), pos, ends


def remove_echoes(page_text: dict[int, str], furniture: dict[int, list[str]]) -> tuple[dict[int, str], list[str]]:
    """The pages without the passages that repeat a long page header or
    footer (Docling's labels, `furniture`: page -> texts), and the passages cut."""
    seen: dict[str, set[int]] = {}
    for p, texts in furniture.items():
        for t in texts:
            key = _letters(t)[0]
            if len(key) >= ECHO_CHARS:
                seen.setdefault(key, set()).add(p)
    echoes = [k for k, ps in seen.items() if len(ps) >= ECHO_PAGES]
    if not echoes:
        return page_text, []
    out = dict(page_text)
    cut: list[str] = []
    for p, text in page_text.items():
        lines = text.split("\n")
        changed = False
        for i in _usable(lines):
            norm, pos, ends = _letters(lines[i])
            spans = []
            for key in echoes:
                at = norm.find(key)
                while at >= 0:
                    a, b = pos[at], ends[at + len(key) - 1] + 1
                    # whole words only: never the end of "and" before "Downloaded"
                    if (a == 0 or not lines[i][a - 1].isalnum()) and (b == len(lines[i]) or not lines[i][b].isalnum()):
                        spans.append((a, b))
                    at = norm.find(key, at + 1)
            if not spans:
                continue
            merged: list[list[int]] = []
            for a, b in sorted(spans):  # two labelled texts may overlap
                if merged and a <= merged[-1][1]:
                    merged[-1][1] = max(merged[-1][1], b)
                else:
                    merged.append([a, b])
            line = lines[i]
            lead = line[: len(line) - len(line.lstrip())]  # a list item's indent
            for a, b in reversed(merged):
                while b < len(line) and line[b] in ".;,)]":  # the notice's own end
                    b += 1
                cut.append(line[a:b].strip())
                line = line[:a] + " " + line[b:]
            line = lead + " ".join(line.split())
            lines[i] = line if re.search(r"\w", line) else ""
            changed = True
        if changed:
            out[p] = re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip("\n")
    return out, cut


def remove_repeated(page_text: dict[int, str], furniture: dict[int, list[str]] | None = None) -> tuple[dict[int, str], dict]:
    """The pages without their repeated lines and furniture echoes, and what
    was removed: {"removed": lines or passages removed, "lines": [one example
    of each]}."""
    page_text, cut = remove_echoes(page_text, furniture or {})
    out, info = _remove_lines(page_text)
    examples = list(dict.fromkeys(c[:300] for c in cut))
    return out, {"removed": info["removed"] + len(cut), "lines": examples + [l for l in info["lines"] if l not in examples]}


def _remove_lines(page_text: dict[int, str]) -> tuple[dict[int, str], dict]:
    pages = [p for p, t in page_text.items() if t.strip()]
    found: dict[int, list[tuple[int, str, bool]]] = {p: _candidates(page_text[p]) for p in pages}
    edge_pages: dict[str, set[int]] = {}
    any_pages: dict[str, set[int]] = {}
    for p, cands in found.items():
        for _, key, edge in cands:
            any_pages.setdefault(key, set()).add(p)
            if edge:
                edge_pages.setdefault(key, set()).add(p)
    n = len(pages)
    need_edge = max(MIN_PAGES, math.ceil(EDGE_SHARE * n))
    need_any = max(MIN_PAGES, math.ceil(ANY_SHARE * n))
    furniture = {k for k, ps in edge_pages.items() if len(ps) >= need_edge}
    furniture |= {k for k, ps in any_pages.items() if len(ps) >= need_any and len(k.split()) >= LONG_WORDS}
    numbers: dict[str, set[tuple[str, ...]]] = {}
    for p, cands in found.items():
        lines = page_text[p].split("\n")
        for i, key, _ in cands:
            if key in furniture:
                numbers.setdefault(key, set()).add(tuple(_NUMBER.findall(lines[i])))
    varying = {k: sum(len(set(column)) > 1 for column in zip(*numbers[k])) for k in furniture}
    furniture = {k for k in furniture if varying[k] <= MAX_VARYING}
    first = {k: min(p for p, cands in found.items() if any(key == k for _, key, _ in cands)) for k in furniture if varying[k]}
    if not furniture:
        return page_text, {"removed": 0, "lines": []}
    out = dict(page_text)
    removed = 0
    examples: dict[str, str] = {}
    for p, cands in found.items():
        drop = {i for i, key, _ in cands if key in furniture and first.get(key) != p}
        if not drop:
            continue
        lines = page_text[p].split("\n")
        for i in sorted(drop):
            examples.setdefault(_key(lines[i]), lines[i].strip()[:300])
        removed += len(drop)
        kept = "\n".join(line for i, line in enumerate(lines) if i not in drop)
        out[p] = re.sub(r"\n{3,}", "\n\n", kept)
    return out, {"removed": removed, "lines": list(examples.values())}
