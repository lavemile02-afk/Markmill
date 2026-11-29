"""One note per chapter, from the PDF's bookmarks (option "split_chapters").

Output only: the conversion is the same; the final text is cut at the first
page of each top-level bookmark. A chapter that starts mid-page starts with
that whole page (the cut is by page: a page is never split, nor repeated).
Pages before the first chapter go to "Front matter". Fewer than two usable
chapters: no split (one note, as without the option).
"""

from __future__ import annotations

FRONT = "Front matter"
MAX_PART_PAGES = 400
MAX_NOTES = 400


def chapters(outline: list[dict], total: int) -> list[dict]:
    """[{"title", "first", "last"}] covering pages 1..total, or [] if no split."""
    entries = [o for o in outline if isinstance(o.get("page"), int) and 1 <= o["page"] <= total and o.get("title")]
    if not entries:
        return []
    # The shallowest level that gives notes of a usable size: a big book's
    # first levels may be its volumes (2 to 5 bookmarks of 2,000 pages each),
    # with the chapters below. Go down while a part is over MAX_PART_PAGES,
    # never past MAX_NOTES notes.
    def cut(level: int) -> list[tuple[int, str]]:
        starts: list[tuple[int, str]] = []
        for o in sorted((o for o in entries if o["level"] <= level), key=lambda o: (o["page"], o["level"])):
            if not starts or o["page"] > starts[-1][0]:  # same first page: the first (highest) title wins
                starts.append((o["page"], o["title"]))
        return starts

    def largest(starts: list[tuple[int, str]]) -> int:
        bounds = [s for s, _ in starts] + [total + 1]
        return max(b - a for a, b in zip(bounds, bounds[1:]))

    starts = []
    for level in sorted({o["level"] for o in entries}):
        candidate = cut(level)
        if len(candidate) > MAX_NOTES:
            break
        starts = candidate
        if len(starts) >= 3 and largest(starts) <= MAX_PART_PAGES:
            break
    if starts and starts[0][0] > 1:
        starts.insert(0, (1, FRONT))
    if len(starts) < 2:
        return []
    out = []
    for i, (first, title) in enumerate(starts):
        last = starts[i + 1][0] - 1 if i + 1 < len(starts) else total
        out.append({"title": title, "first": first, "last": last})
    return out


def clip(parts: list[dict], first: int, last: int) -> list[dict]:
    """The chapters of a page range (option "pages"), cut to it; [] if fewer than two remain."""
    out = [{**p, "first": max(p["first"], first), "last": min(p["last"], last)} for p in parts if p["last"] >= first and p["first"] <= last]
    return out if len(out) >= 2 else []


def note_name(stem: str, index: int, count: int, title: str) -> str:
    """"<stem> - 01 Title" (numbers padded so that the notes sort in order)."""
    width = max(2, len(str(count)))
    short = title if len(title) <= 60 else title[:60].rstrip() + "…"
    return f"{stem} - {index:0{width}d} {short}"


def index_note(stem: str, names: list[str], titles: list[str], pages: list[tuple[int, int]]) -> str:
    lines = [f"# {stem}", ""]
    for name, title, (first, last) in zip(names, titles, pages):
        span = f"p. {first}" if first == last else f"p. {first}-{last}"
        lines.append(f"- [[{name}|{title}]] ({span})")
    return "\n".join(lines) + "\n"
