"""Cut equation pictures out of a PDF, in a child process (pdfium is not thread-safe).

Usage: python crop.py < JOB.json, where JOB is
  {"pdf": path, "dpi": 300, "items": [{"page": 5, "box": [l, t, r, b], "out": path}, ...]}
Boxes are in PDF points, top-left origin. Native pages are rendered at "dpi";
a scanned page at the resolution of its own picture (150 to 600 dpi), so that
nothing is resampled more than needed. PNG only (never JPEG: artefacts).
Prints {"saved": [paths], "failed": [paths]} on stdout.
"""

from __future__ import annotations

import json
import sys

import pypdfium2 as pdfium
import pypdfium2.raw as raw


def native_dpi(page, default: float) -> float:
    """The resolution of the largest picture covering most of the page (a scan), else default."""
    w_pt = page.get_width()
    best = 0.0
    for obj in page.get_objects(filter=(raw.FPDF_PAGEOBJ_IMAGE,)):
        try:
            px_w, _ = obj.get_px_size()
            left, _, right, _ = obj.get_pos()
        except Exception:
            continue
        if right - left >= 0.6 * w_pt and px_w:
            best = max(best, px_w / ((right - left) / 72))
    return min(600.0, max(150.0, best)) if best else default


INK = 160  # grey level under which a pixel is ink
FRAGMENT_MAX_PT = 10.0  # at most about one text line
GAP_MIN_PT = 0.7  # blank band between a fragment and the equation


def trim_fragments(image, scale: float):
    """Cut off a sliver of the neighbouring text line that touches the top or
    bottom edge (E11, 2026-10-07: 2 of 30 pictures had one): ink touching the
    edge, at most FRAGMENT_MAX_PT high, then a blank band of GAP_MIN_PT (1 pt seen). With
    the margin around the box the equation itself never touches the edge,
    unless the layout box was too tight; a tall piece is then kept."""
    grey = image.convert("L")
    w, h = grey.size
    data = grey.tobytes()
    ink = [min(data[y * w:(y + 1) * w]) < INK for y in range(h)]
    max_frag, gap = int(FRAGMENT_MAX_PT * scale), max(2, int(GAP_MIN_PT * scale))

    def cut(rows: list[bool]) -> int:
        """Rows to drop from the start of `rows` (0: nothing to drop)."""
        if not rows or not rows[0]:
            return 0
        end = next((i for i, v in enumerate(rows) if not v), len(rows))  # end of the fragment
        if end > max_frag:
            return 0
        blank = end
        while blank < len(rows) and not rows[blank]:
            blank += 1
        if blank - end < gap or not any(rows[blank:]):
            return 0
        return end + (blank - end) // 2

    top = cut(ink)
    bottom = cut(ink[::-1])
    if top + bottom == 0 or h - top - bottom < h // 2:
        return image
    return image.crop((0, top, w, h - bottom))


def main() -> None:
    job = json.load(sys.stdin)
    doc = pdfium.PdfDocument(job["pdf"])
    saved, failed = [], []
    by_page: dict[int, list[dict]] = {}
    for it in job["items"]:
        by_page.setdefault(int(it["page"]), []).append(it)
    try:
        for p, items in sorted(by_page.items()):
            try:
                page = doc[p - 1]
                dpi = native_dpi(page, float(job.get("dpi", 300)))
                scale = dpi / 72
                image = page.render(scale=scale).to_pil()
            except Exception:
                failed += [it["out"] for it in items]
                continue
            for it in items:
                l, t, r, b = it["box"]
                box = (int(l * scale), int(t * scale), int(r * scale) + 1, int(b * scale) + 1)
                if box[2] - box[0] < 4 or box[3] - box[1] < 4:
                    failed.append(it["out"])
                    continue
                trim_fragments(image.crop(box), scale).save(it["out"], format="PNG")
                saved.append(it["out"])
    finally:
        doc.close()
    sys.stdout.write(json.dumps({"saved": saved, "failed": failed}))


if __name__ == "__main__":
    main()
