"""PDF benchmark corpus: selection file, document ids and page slices.

The corpus file (`private/pdf_corpus.json`) lists source PDFs with a 1-based,
inclusive page range, an optional explicit "id" (used for the single-page
"manual-ref" entries that have a hand-checked reference in `REFS_DIR`) and an
optional "core" flag marking the small screening set run by every engine,
and an optional "pages" list (1-based) for non-contiguous samples.
Every engine receives the same input: one small PDF per document holding only
those pages ("slice"), so engines never need their own page-range options.
"""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path

import pypdfium2 as pdfium

BENCH_DIR = Path(__file__).resolve().parent.parent
PRIVATE_DIR = BENCH_DIR / "private"
CORPUS_FILE = PRIVATE_DIR / "pdf_corpus.json"
SLICES_DIR = PRIVATE_DIR / "pdf" / "slices"
OUTPUTS_DIR = PRIVATE_DIR / "pdf" / "outputs"
REFS_DIR = PRIVATE_DIR / "pdf" / "refs"


@dataclass(frozen=True)
class Document:
    id: str
    file: str
    first_page: int
    last_page: int
    category: str
    kind: str
    lang: str
    why: str
    core: bool = False
    page_list: tuple[int, ...] = ()

    @property
    def page_numbers(self) -> list[int]:
        """1-based source pages of the slice."""
        return list(self.page_list) or list(range(self.first_page, self.last_page + 1))

    @property
    def pages(self) -> int:
        return len(self.page_numbers)

    @property
    def slice_path(self) -> Path:
        return SLICES_DIR / f"{self.id}.pdf"


def slugify(name: str) -> str:
    """ASCII, filesystem-safe id derived from a file name."""
    stem = Path(name).stem
    ascii_name = unicodedata.normalize("NFKD", stem).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Za-z0-9]+", "-", ascii_name).strip("-").lower()


def load_corpus(path: Path = CORPUS_FILE) -> tuple[Path, list[Document]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    docs = [
        Document(
            id=d.get("id") or slugify(d["file"]),
            file=d["file"],
            first_page=d["first_page"],
            last_page=d["last_page"],
            category=d["category"],
            kind=d["kind"],
            lang=d["lang"],
            why=d["why"],
            core=bool(d.get("core")),
            page_list=tuple(d.get("pages") or ()),
        )
        for d in data["documents"]
    ]
    ids = [d.id for d in docs]
    if len(set(ids)) != len(ids):
        raise ValueError("Two corpus documents map to the same id")
    return Path(data["source_dir"]), docs


def make_slices(force: bool = False) -> list[Document]:
    """Write one PDF per document holding only its page range."""
    source_dir, docs = load_corpus()
    SLICES_DIR.mkdir(parents=True, exist_ok=True)
    for doc in docs:
        if doc.slice_path.exists() and not force:
            continue
        src = pdfium.PdfDocument(source_dir / doc.file)
        dst = pdfium.PdfDocument.new()
        try:
            dst.import_pages(src, [n - 1 for n in doc.page_numbers])
            dst.save(doc.slice_path)
        finally:
            dst.close()
            src.close()
    return docs


def native_page_texts(doc: Document) -> list[str]:
    """Text layer of each page of the document's slice."""
    pdf = pdfium.PdfDocument(doc.slice_path)
    try:
        texts = []
        for i in range(len(pdf)):
            page = pdf[i]
            textpage = page.get_textpage()
            texts.append(textpage.get_text_range())
            textpage.close()
            page.close()
        return texts
    finally:
        pdf.close()


def main() -> None:
    docs = make_slices()
    print(f"{len(docs)} slices, {sum(d.pages for d in docs)} pages in {SLICES_DIR}")


if __name__ == "__main__":
    main()
