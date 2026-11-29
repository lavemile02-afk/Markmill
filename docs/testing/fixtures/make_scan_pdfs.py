"""Make "scanned" variants of markmill-test-short.pdf, for the hybrid PDF tests.

Usage: python make_scan_pdfs.py   (pypdfium2 + Pillow, e.g. bench/.venv)

  markmill-test-scan.pdf       page images only (a scan without text layer)
  markmill-test-ocrgood.pdf    page images + an invisible text layer equal to
                               the real text (a good old OCR)
  markmill-test-ocrbad.pdf     same, with about 40 % of the words garbled
                               (a poor old OCR)
The invisible text is drawn in render mode 3 at the position of each text
line of the source, like the layer an OCR program writes.
"""

from __future__ import annotations

import ctypes
import random
from pathlib import Path

import pypdfium2 as pdfium
import pypdfium2.raw as raw
from PIL import ImageFilter

HERE = Path(__file__).resolve().parent
DPI = 200


def garble(text: str, rng: random.Random) -> str:
    out = []
    for word in text.split(" "):
        if len(word) > 2 and rng.random() < 0.4:
            letters = list(word)
            for _ in range(max(1, len(word) // 3)):
                letters[rng.randrange(len(letters))] = rng.choice("rnmlcIi1e")
            word = "".join(letters)
        out.append(word)
    return " ".join(out)


def make(kind: str) -> Path:
    src = pdfium.PdfDocument(HERE / "markmill-test-short.pdf")
    dst = pdfium.PdfDocument.new()
    rng = random.Random(3)
    for i in range(len(src)):
        page = src[i]
        w, h = page.get_size()
        pil = page.render(scale=DPI / 72).to_pil().convert("RGB").filter(ImageFilter.GaussianBlur(0.6))
        new = dst.new_page(w, h)
        img = pdfium.PdfImage.new(dst)
        img.set_bitmap(pdfium.PdfBitmap.from_pil(pil))
        img.set_matrix(pdfium.PdfMatrix().scale(w, h))
        new.insert_obj(img)
        if kind != "scan":
            tp = page.get_textpage()
            for r in range(tp.count_rects()):
                left, bottom, right, top = tp.get_rect(r)
                text = tp.get_text_bounded(left, bottom, right, top).strip()
                if not text:
                    continue
                if kind == "ocrbad":
                    text = garble(text, rng)
                size = max(4.0, (top - bottom) * 0.9)
                obj = raw.FPDFPageObj_NewTextObj(dst.raw, b"Helvetica", ctypes.c_float(size))
                data = (text + "\0").encode("utf-16-le")
                arr = (ctypes.c_ushort * (len(data) // 2)).from_buffer_copy(data)
                raw.FPDFText_SetText(obj, arr)
                raw.FPDFTextObj_SetTextRenderMode(obj, 3)  # invisible
                raw.FPDFPageObj_Transform(obj, 1, 0, 0, 1, left, bottom)
                raw.FPDFPage_InsertObject(new.raw, obj)
        new.gen_content()
    out = HERE / f"markmill-test-{kind}.pdf"
    dst.save(out)
    return out


if __name__ == "__main__":
    for kind in ("scan", "ocrgood", "ocrbad"):
        print(make(kind))
