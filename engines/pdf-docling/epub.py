"""EPUB books: what Markmill reads itself before Docling's
EPUB backend (Docling 2.137, docling/backend/epub_backend.py) converts the
book: its title and author (Docling does not keep them yet), the number of
chapters in reading order (the spine), and the archive's size, checked
against the limits that protect from a decompression bomb. No OCR, no
model, no GPU: an EPUB is a ZIP of XHTML pages and pictures."""

from __future__ import annotations

import html
import posixpath
import re
import zipfile
from pathlib import Path
from urllib.parse import unquote

try:  # in the engine's environment (a Docling dependency)
    import defusedxml.ElementTree as ET
except ImportError:  # tests outside it: expat >= 2.4.1 refuses entity bombs
    import xml.etree.ElementTree as ET  # noqa: N817

# Limits handed to Docling (EpubBackendOptions; its defaults, 100 MB and
# 1,000 files, are too small for an illustrated book).
MAX_TOTAL_BYTES = 2 * 1024**3
MAX_FILE_BYTES = 200 * 1024**2
MAX_MEMBERS = 20_000

_NS = {"c": "urn:oasis:names:tc:opendocument:xmlns:container", "opf": "http://www.idpf.org/2007/opf", "dc": "http://purl.org/dc/elements/1.1/"}


def book_info(path: Path) -> dict:
    """Title, author, language and chapters (spine items) of an EPUB.
    Raises ValueError when the file is not a readable EPUB."""
    try:
        with zipfile.ZipFile(path) as z:
            root = ET.fromstring(z.read("META-INF/container.xml"))
            rootfile = root.find(".//c:rootfile", _NS)
            opf_path = rootfile.get("full-path") if rootfile is not None else None
            if not opf_path:
                raise ValueError("no package file in META-INF/container.xml")
            opf = ET.fromstring(z.read(opf_path))
            names = set(z.namelist())
    except (zipfile.BadZipFile, KeyError, ET.ParseError, OSError) as exc:
        raise ValueError(f"not a readable EPUB ({exc})") from exc
    meta = opf.find(".//opf:metadata", _NS)

    def dc(field: str) -> str:
        el = meta.find(f"dc:{field}", _NS) if meta is not None else None
        return " ".join((el.text or "").split()) if el is not None else ""

    manifest = {i.get("id"): i.get("href") for i in opf.findall(".//opf:manifest/opf:item", _NS)}
    base = posixpath.dirname(opf_path)
    spine = [manifest.get(r.get("idref")) for r in opf.findall(".//opf:spine/opf:itemref", _NS)]
    found = [h for h in spine if h and posixpath.normpath(posixpath.join(base, unquote(h))) in names]
    return {"title": dc("title"), "creator": dc("creator"), "language": dc("language"), "chapters": len(found), "missing": len(spine) - len(found)}


_ALT = re.compile(r"""<img\b[^>]*?\balt\s*=\s*(["'])(.*?)\1""", re.I | re.S)


def alt_texts(path: Path) -> set[str]:
    """The alternative texts of the book's pictures, whitespace collapsed.
    Docling shows an alt text as the picture's caption when there is none;
    the reader of the book never sees it, and Google Books fills it with
    placeholders ("[merged small][ocr errors]…", "Image for page 5")."""
    alts: set[str] = set()
    with zipfile.ZipFile(path) as z:
        for info in z.infolist():
            if info.filename.lower().endswith((".xhtml", ".html", ".htm", ".xml")) and info.file_size <= MAX_FILE_BYTES:
                text = z.read(info).decode("utf-8", errors="replace")
                alts.update(" ".join(html.unescape(m.group(2)).split()) for m in _ALT.finditer(text))
    alts.discard("")
    return alts


def archive_size(path: Path) -> dict:
    """Uncompressed size of the archive and of its biggest file, and the number of files."""
    with zipfile.ZipFile(path) as z:
        infos = z.infolist()
    return {"total": sum(i.file_size for i in infos), "biggest": max((i.file_size for i in infos), default=0), "members": len(infos)}


def within_limits(size: dict) -> bool:
    """Docling extracts the pictures only when the archive is within its limits."""
    return size["total"] <= MAX_TOTAL_BYTES and size["biggest"] <= MAX_FILE_BYTES and size["members"] <= MAX_MEMBERS
