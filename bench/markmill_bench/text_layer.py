"""Tell a real (born-digital) text layer from one produced by OCR.

Usage:
    python -m markmill_bench.text_layer PDF_FOLDER OUTPUT.csv

Old scanned articles often carry an invisible text layer written by an OCR
program over the page image. Reading it is not "native text": it has the OCR's
errors, and scoring against it is circular. Signals, per page:
  - share of sampled characters drawn in render mode 3 (invisible);
  - fonts named like "GlyphLessFont" (Tesseract, ocrmypdf);
  - an image object covering most of the page under the text;
and, per document, an OCR program named in the Producer/Creator metadata.
"""

from __future__ import annotations

import csv
import ctypes
import sys
from pathlib import Path

import pypdfium2 as pdfium
import pypdfium2.raw as raw

OCR_PRODUCERS = ("abbyy", "finereader", "tesseract", "ocrmypdf", "omnipage", "paper capture", "readiris", "scansoft", "nuance", "clearscan", "ocr")
SAMPLE = 60  # characters sampled per page


def _font_name(textobj) -> str:
    font = raw.FPDFTextObj_GetFont(textobj)
    if not font:
        return ""
    n = raw.FPDFFont_GetBaseFontName(font, None, 0)
    if n <= 0:
        return ""
    buf = ctypes.create_string_buffer(n)
    raw.FPDFFont_GetBaseFontName(font, buf, n)
    return buf.value.decode("latin-1", "replace")


def page_signals(page: pdfium.PdfPage) -> dict[str, object]:
    tp = page.get_textpage()
    n = tp.count_chars()
    invisible = sampled = 0
    fonts: set[str] = set()
    step = max(1, n // SAMPLE)
    for i in range(0, n, step):
        obj = raw.FPDFText_GetTextObject(tp.raw, i)
        if not obj:
            continue
        sampled += 1
        if raw.FPDFTextObj_GetTextRenderMode(obj) == 3:  # FPDF_TEXTRENDERMODE_INVISIBLE
            invisible += 1
        fonts.add(_font_name(obj))
    w, h = page.get_size()
    big_image = False
    for obj in page.get_objects():
        if obj.type == raw.FPDF_PAGEOBJ_IMAGE:
            left, bottom, right, top = obj.get_bounds()
            if (right - left) * (top - bottom) >= 0.7 * w * h:
                big_image = True
                break
    return {
        "chars": n,
        "invisible_share": round(invisible / sampled, 2) if sampled else 0.0,
        "glyphless": any("glyphless" in f.lower() for f in fonts),
        "page_image": big_image,
    }


def document_signals(path: Path) -> dict[str, object]:
    pdf = pdfium.PdfDocument(path)
    meta = pdf.get_metadata_dict()
    producer = f"{meta.get('Producer', '')} | {meta.get('Creator', '')}"
    pages = [page_signals(pdf[i]) for i in range(len(pdf))]
    text_pages = [p for p in pages if p["chars"] >= 200]
    invisible = sum(1 for p in text_pages if p["invisible_share"] >= 0.5)
    glyphless = sum(1 for p in text_pages if p["glyphless"])
    imaged = sum(1 for p in text_pages if p["page_image"])
    ocr_meta = any(k in producer.lower() for k in OCR_PRODUCERS)
    if not text_pages:
        verdict = "no-text"
    elif invisible or glyphless or (ocr_meta and imaged):
        verdict = "ocr-layer"
    elif imaged >= 0.8 * len(text_pages):
        verdict = "suspect"  # text over full-page images, but visible: check by hand
    else:
        verdict = "native"
    return {
        "file": path.name,
        "pages": len(pages),
        "text_pages": len(text_pages),
        "invisible_pages": invisible,
        "glyphless_pages": glyphless,
        "page_image_pages": imaged,
        "producer": producer.strip(" |")[:80],
        "verdict": verdict,
    }


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    folder, out = Path(sys.argv[1]), Path(sys.argv[2])
    rows = [document_signals(p) for p in sorted(folder.glob("*.pdf"))]
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    counts: dict[str, int] = {}
    for r in rows:
        counts[r["verdict"]] = counts.get(r["verdict"], 0) + 1
    print(f"{len(rows)} PDFs: {counts}")


if __name__ == "__main__":
    main()
