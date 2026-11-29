"""A minimal EPUB 3 book written for the tests (its text is Markmill's own,
free of rights): two chapters in reading order, a heading per chapter, a
list, a table, two pictures (one with a caption, both with alt texts, one a
Google Books placeholder) and a link from one chapter to the other."""

from __future__ import annotations

import struct
import zipfile
import zlib
from pathlib import Path


def png(width: int = 24, height: int = 16, rgb: tuple[int, int, int] = (40, 120, 200)) -> bytes:
    """A plain-colour PNG, without any imaging library."""
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    rows = b"".join(b"\x00" + bytes(rgb) * width for _ in range(height))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


CONTAINER = """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>"""

OPF = """<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="id">urn:uuid:markmill-test-book</dc:identifier>
    <dc:title>A Small Book About Bogs</dc:title>
    <dc:creator>Markmill Tests</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="c1" href="text/chapter%201.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="text/chapter2.xhtml" media-type="application/xhtml+xml"/>
    <item id="img" href="images/bog.png" media-type="image/png"/>
  </manifest>
  <spine><itemref idref="c1"/><itemref idref="c2"/></spine>
</package>"""

NAV = """<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head>
<body><nav epub:type="toc"><ol><li><a href="text/chapter%201.xhtml">Water</a></li><li><a href="text/chapter2.xhtml">Moss</a></li></ol></nav></body></html>"""

CHAPTER1 = """<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Water</title></head>
<body>
<h1>Chapter 1. Water</h1>
<p>A bog keeps its water table close to the surface for most of the year.</p>
<p>Three things decide how wet it stays:</p>
<ul><li>rain falling on it,</li><li>water leaving through ditches,</li><li>evaporation in summer.</li></ul>
<p><img src="../images/bog.png" alt="A blue square standing for a bog"/></p>
<p>See <a href="chapter2.xhtml#moss">the next chapter</a> for the mosses.</p>
</body></html>"""

CHAPTER2 = """<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Moss</title></head>
<body>
<h1 id="moss">Chapter 2. Moss</h1>
<p>Peat mosses grow at the top and die at the bottom, slowly building peat.</p>
<figure><img src="../images/bog.png" alt="[merged small][ocr errors]"/><figcaption>Figure 1. A bog in spring.</figcaption></figure>
<table><tr><th>Site</th><th>Peat depth (cm)</th></tr><tr><td>North</td><td>210</td></tr><tr><td>South</td><td>145</td></tr></table>
</body></html>"""


def make_epub(path: Path) -> Path:
    with zipfile.ZipFile(path, "w") as z:
        # The mimetype comes first, stored uncompressed (EPUB OCF).
        z.writestr(zipfile.ZipInfo("mimetype"), "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml", CONTAINER, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/content.opf", OPF, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/nav.xhtml", NAV, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/text/chapter 1.xhtml", CHAPTER1, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/text/chapter2.xhtml", CHAPTER2, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/images/bog.png", png(), compress_type=zipfile.ZIP_STORED)
    return path
