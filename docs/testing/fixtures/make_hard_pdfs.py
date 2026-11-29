"""Generate the "hard PDF" set of the hybrid prototype.

Usage: uv run --no-project --with pikepdf --with pypdfium2 --with pillow \
           python make_hard_pdfs.py OUT_DIR

Every file is generated (copyright-free). Criterion: for each one, either a
conversion or a clear, actionable error message; never a crash, a hang or an
orphan process. The 1,288-page manual of the author's corpus is the "very
long" case (private, not generated here).
"""

from __future__ import annotations

import random
import sys
from pathlib import Path

import pikepdf
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
SHORT = HERE / "markmill-test-short.pdf"


def main() -> None:
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    data = SHORT.read_bytes()

    # Encrypted: a user password is needed to open it.
    with pikepdf.open(SHORT) as pdf:
        pdf.save(out / "encrypted-password.pdf", encryption=pikepdf.Encryption(user="secret", owner="owner"))
    # Encrypted with an owner password only: opens without a password.
    with pikepdf.open(SHORT) as pdf:
        pdf.save(out / "encrypted-no-password.pdf", encryption=pikepdf.Encryption(user="", owner="owner", allow=pikepdf.Permissions(extract=False)))
    # Truncated download.
    (out / "truncated.pdf").write_bytes(data[: len(data) // 2])
    # Corrupted bytes in the middle.
    rng = random.Random(1)
    bad = bytearray(data)
    for i in range(len(bad) // 3, len(bad) // 3 + 4000):
        bad[i] = rng.randrange(256)
    (out / "corrupted.pdf").write_bytes(bytes(bad))
    # Not a PDF despite its extension; empty file.
    (out / "not-a-pdf.pdf").write_text("This is a plain text file with a .pdf extension.\n", encoding="utf-8")
    (out / "empty-file.pdf").write_bytes(b"")
    # A valid PDF with zero pages.
    pikepdf.new().save(out / "zero-pages.pdf")
    # Blank pages only.
    blank = pikepdf.new()
    for _ in range(3):
        blank.add_blank_page(page_size=(595, 842))
    blank.save(out / "blank-pages.pdf")
    # Rotated pages (90 and 270 degrees).
    with pikepdf.open(SHORT) as pdf:
        pdf.pages[0].rotate(90, relative=False)
        pdf.pages[1].rotate(270, relative=False)
        pdf.save(out / "rotated.pdf")
    # Pages of very different sizes: A4, landscape Letter, a tiny label.
    with pikepdf.open(SHORT) as pdf:
        mixed = pikepdf.new()
        mixed.pages.append(pdf.pages[0])
        mixed.add_blank_page(page_size=(792, 612))
        mixed.add_blank_page(page_size=(144, 72))
        mixed.pages.append(pdf.pages[1])
        mixed.pages[1].MediaBox = [0, 0, 792, 612]
        mixed.save(out / "mixed-sizes.pdf")
    # One page carrying a 12,000 x 12,000 pixel image.
    img = Image.new("RGB", (12000, 12000), "white")
    draw = ImageDraw.Draw(img)
    for y in range(0, 12000, 400):
        draw.text((200, y + 100), f"Line {y // 400}: a very large scanned poster.", fill="black")
    img.save(out / "_huge.png")
    from pypdfium2 import PdfDocument, PdfImage, PdfMatrix

    doc = PdfDocument.new()
    page = doc.new_page(1190, 1190)
    pimg = PdfImage.new(doc)
    pimg.load_jpeg(str(_jpeg(img, out)), inline=False)
    pimg.set_matrix(PdfMatrix().scale(1190, 1190))
    page.insert_obj(pimg)
    page.gen_content()
    doc.save(out / "huge-image.pdf")
    doc.close()  # pdfium keeps the JPEG file open until then
    (out / "_huge.png").unlink()
    (out / "_huge.jpg").unlink()
    # A form field and an annotation over normal text.
    with pikepdf.open(SHORT) as pdf:
        page = pdf.pages[0]
        field = pdf.make_indirect(pikepdf.Dictionary(Type=pikepdf.Name.Annot, Subtype=pikepdf.Name.Widget, FT=pikepdf.Name.Tx, T=pikepdf.String("name"), V=pikepdf.String("Filled value"), Rect=[72, 700, 300, 720], P=page.obj))
        note = pdf.make_indirect(pikepdf.Dictionary(Type=pikepdf.Name.Annot, Subtype=pikepdf.Name.Text, Contents=pikepdf.String("A sticky note"), Rect=[400, 700, 420, 720]))
        page.Annots = pdf.make_indirect(pikepdf.Array([field, note]))
        pdf.Root.AcroForm = pdf.make_indirect(pikepdf.Dictionary(Fields=pikepdf.Array([field])))
        pdf.save(out / "form-annotations.pdf")
    for p in sorted(out.glob("*.pdf")):
        print(f"{p.name:28} {p.stat().st_size:>10,} bytes")


def _jpeg(img: Image.Image, out: Path) -> Path:
    # JPEG is fine here: the test is about size, not OCR quality.
    path = out / "_huge.jpg"
    img.save(path, quality=80)
    return path


if __name__ == "__main__":
    main()
