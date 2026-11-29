"""Describe a folder of PDFs to help pick a varied benchmark corpus.

Usage:
    mm-bench-pdf-inventory PDF_FOLDER OUTPUT.csv

For each PDF: page count, share of pages with a usable text layer, average
characters per page, and rough guesses of the main language and document
kind. Nothing is
copied or modified.
"""

from __future__ import annotations

import csv
import sys
from pathlib import Path

import pypdfium2 as pdfium

# Very common words used to guess the main language from the text layer.
STOPWORDS = {
    "fr": {"le", "la", "les", "des", "est", "et", "une", "dans", "pour", "que", "qui", "sur", "du", "au", "par"},
    "en": {"the", "and", "of", "is", "in", "to", "that", "for", "with", "are", "on", "as", "by", "this", "from"},
    "es": {"el", "los", "las", "y", "en", "que", "por", "con", "una", "para", "del", "se", "como", "su", "al"},
}

# A page with fewer extracted characters than this is treated as having no
# usable text layer (scanned page, or a page that is only a figure).
MIN_TEXT_CHARS = 200


def guess_language(text: str) -> str:
    words = [w.lower() for w in text.split()]
    scores = {lang: sum(w in stop for w in words) for lang, stop in STOPWORDS.items()}
    lang, best = max(scores.items(), key=lambda kv: kv[1])
    return lang if best >= 20 else "?"


def describe(path: Path) -> dict[str, object]:
    row: dict[str, object] = {"file": path.name, "size_mb": round(path.stat().st_size / 2**20, 1)}
    try:
        pdf = pdfium.PdfDocument(path)
    except pdfium.PdfiumError as exc:
        return row | {"error": str(exc)}
    try:
        n_pages = len(pdf)
        text_pages = 0
        total_chars = 0
        sample: list[str] = []
        for i in range(n_pages):
            page = pdf[i]
            textpage = page.get_textpage()
            text = textpage.get_text_range()
            n = len(text.strip())
            if i < 10:
                sample.append(text)
            textpage.close()
            page.close()
            total_chars += n
            if n >= MIN_TEXT_CHARS:
                text_pages += 1
    finally:
        pdf.close()
    text_share = text_pages / n_pages if n_pages else 0.0
    if text_share < 0.2:
        kind = "scanned"
    elif text_share < 0.8:
        kind = "mixed"
    else:
        kind = "born-digital"
    return row | {
        "lang_guess": guess_language(" ".join(sample)),
        "pages": n_pages,
        "text_page_share": round(text_share, 2),
        "chars_per_page": round(total_chars / n_pages) if n_pages else 0,
        "kind": kind,
        "error": "",
    }


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    folder, output = Path(sys.argv[1]), Path(sys.argv[2])
    rows = [describe(p) for p in sorted(folder.glob("*.pdf"))]
    fields = ["file", "size_mb", "lang_guess", "pages", "text_page_share", "chars_per_page", "kind", "error"]
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)
    print(f"{len(rows)} PDFs described in {output}")


if __name__ == "__main__":
    main()
