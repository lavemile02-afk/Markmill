"""Classify the pages of a PDF before conversion (run as its own process).

Usage: python classify.py PDF  ->  JSON on stdout:
  {"pages": [{"page": 1, "kind": "native" | "ocr-layer" | "scanned" | "blank",
              "chars": int, "layer_text": str (ocr-layer pages only)}, ...],
   "producer": str, "title": str (from the PDF's metadata, may be empty),
   "outline": [{"level": 0, "title": str, "page": int | None}, ...] (bookmarks)}

It runs in a separate process because pdfium is not thread-safe: the engine
must never open a PDF with pypdfium2 while Docling works on another thread
(two access violations in the benchmark).

Signals (ported from bench/markmill_bench/text_layer.py), per page:
  - share of sampled characters drawn invisible (render mode 3);
  - "GlyphLessFont" fonts (Tesseract, ocrmypdf);
  - an image covering most of the page;
and an OCR program named in the Producer/Creator metadata.
  native     real text layer (images, if any, are OCRed by Docling per region)
  ocr-layer  scan with an invisible text layer written by an OCR program
  scanned    full-page image without (usable) text
  blank      no text and no image
"""

from __future__ import annotations

import ctypes
import json
import sys
from pathlib import Path

import pypdfium2 as pdfium
import pypdfium2.raw as raw

OCR_PRODUCERS = ("abbyy", "finereader", "tesseract", "ocrmypdf", "omnipage", "paper capture", "readiris", "scansoft", "nuance", "clearscan", "ocr")
SAMPLE = 60  # characters sampled per page
MIN_TEXT = 20  # fewer characters than this: no usable text layer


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


def classify_page(page: pdfium.PdfPage, ocr_meta: bool) -> dict:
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
    big_image = any_image = False
    for obj in page.get_objects(max_depth=2):
        if obj.type == raw.FPDF_PAGEOBJ_IMAGE:
            any_image = True
            left, bottom, right, top = obj.get_bounds()
            if (right - left) * (top - bottom) >= 0.7 * w * h:
                big_image = True
                break
    text = tp.get_text_range() if n else ""
    chars = len(text.strip())
    if chars < MIN_TEXT:
        kind = "scanned" if any_image else "blank"
    elif (sampled and invisible / sampled >= 0.5) or any("glyphless" in f.lower() for f in fonts) or (ocr_meta and big_image):
        kind = "ocr-layer"
    else:
        kind = "native"
    result = {"kind": kind, "chars": chars}
    if kind == "ocr-layer":
        result["layer_text"] = text
    return result


class UnreadablePdf(Exception):
    """A PDF that cannot be converted, with a message for the user."""


def _open(path: str) -> pdfium.PdfDocument:
    """Open the PDF, or raise UnreadablePdf with a clear, actionable message."""
    p = Path(path)
    if not p.exists():
        raise UnreadablePdf("The file no longer exists.")
    if p.stat().st_size == 0:
        raise UnreadablePdf("The file is empty (0 bytes).")
    with p.open("rb") as fh:
        head = fh.read(1024)
    if b"%PDF" not in head:
        raise UnreadablePdf("This file is not a PDF, despite its name.")
    try:
        pdf = pdfium.PdfDocument(path)
    except pdfium.PdfiumError as exc:
        if "password" in str(exc).lower():
            raise UnreadablePdf("This PDF is protected by a password. Open it in a PDF reader, save a copy without the password, and convert that copy.") from exc
        raise UnreadablePdf("This PDF is damaged or incomplete (an interrupted download?). Download it again, or open and re-save it in a PDF reader.") from exc
    if len(pdf) == 0:
        pdf.close()
        raise UnreadablePdf("This PDF has no pages.")
    return pdf


def _outline(pdf) -> list[dict]:
    """The PDF's bookmarks: level (0 = top), title and first page (1-based, None if unknown)."""
    items = []
    try:
        for item in pdf.get_toc(max_depth=4):
            if len(items) >= 2000:
                break
            # pypdfium2 5 (locked): PdfBookmark with get_title() and get_dest().
            title = " ".join(str(item.get_title() or "").split())
            dest = item.get_dest()
            index = dest.get_index() if dest is not None else None
            page = index + 1 if index is not None else None
            if title:
                items.append({"level": item.level, "title": title, "page": page})
    except Exception:  # noqa: BLE001 - a broken outline is just no outline
        return []
    return items


def classify(path: str) -> dict:
    pdf = _open(path)
    try:
        meta = pdf.get_metadata_dict()
        producer = f"{meta.get('Producer', '')} | {meta.get('Creator', '')}".strip(" |")
        ocr_meta = any(k in producer.lower() for k in OCR_PRODUCERS)
        pages = [{"page": i + 1, **classify_page(pdf[i], ocr_meta)} for i in range(len(pdf))]
        title = " ".join(str(meta.get("Title", "")).split())
        return {"pages": pages, "producer": producer, "title": title, "outline": _outline(pdf)}
    finally:
        pdf.close()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        print(json.dumps(classify(sys.argv[1]), ensure_ascii=False))
    except UnreadablePdf as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False))
        sys.exit(2)
