"""Evaluate notes converted by the app against their PDFs, without a hand-made reference.

Usage: python -m markmill_bench.eval_outputs PDF_DIR NOTES_DIR [OUT_DIR]

For each PDF with a note of the same name (the app's "<name>.md"):
  - page kinds from the app's own classifier (native, ocr-layer, scanned, blank);
  - recall of the text layer: share of the words of the native pages' text
    layer found in the note (bag of words; tells lost text, not order);
    pages with an OCR layer or scanned are not counted (their layer is
    not a reference);
  - words in the note, words per page, loop detector (an 8-word sequence
    repeated 5 times or more), empty note;
  - the job's report from the app (warnings, pages sent to the
    high-quality OCR, time), read from %LOCALAPPDATA%/Markmill/jobs.json.
Writes OUT_DIR/eval.csv and OUT_DIR/eval.md (private: file names only, no
text from the documents). Flags: recall < 0.90 on native pages, loops,
fewer than 30 words per page, failed or missing notes.
"""

from __future__ import annotations

import csv
import json
import os
import re
import statistics
import sys
import unicodedata
from collections import Counter
from pathlib import Path

import pypdfium2 as pdfium

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engines" / "pdf-docling"))
import classify  # noqa: E402

WORD = re.compile(r"[^\W_]+", re.UNICODE)


def words(text: str) -> list[str]:
    # NFKC: mathematical italic letters and superscripts as plain characters
    # (the text layer writes "m2" or "𝑚" where the note has "m²" or "m").
    text = unicodedata.normalize("NFKC", text)
    # Line-end and soft hyphens; pdfium marks a line-end hyphen with U+FFFE.
    text = re.sub(r"[-­‐￾]\s*\r?\n\s*|[­￾]", "", text)
    return [w.lower() for w in WORD.findall(text)]


def loops(ws: list[str], n: int = 8, times: int = 5, window: int = 150) -> int:
    """Generation loops: an n-gram repeated `times` times within `window` words
    (lists of author roles or repeated table cells spread over a page are not loops)."""
    pos: dict[tuple, list[int]] = {}
    for i in range(0, max(0, len(ws) - n)):
        g = tuple(ws[i : i + n])
        if len(set(g)) > 2:
            pos.setdefault(g, []).append(i)
    found = 0
    for p in pos.values():
        if any(p[k + times - 1] - p[k] <= window for k in range(len(p) - times + 1)):
            found += 1
    return found


def app_jobs() -> dict[str, dict]:
    f = Path(os.environ.get("LOCALAPPDATA", "")) / "Markmill" / "jobs.json"
    try:
        jobs = json.loads(f.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return {Path(j["input"]).name: j for j in jobs}


def evaluate(pdf: Path, note: Path | None, job: dict | None) -> dict:
    row = {"file": pdf.name, "status": (job or {}).get("status", "?")}
    try:
        info = classify.classify(str(pdf))
    except Exception as exc:  # noqa: BLE001
        return {**row, "flag": f"unreadable: {exc}"}
    kinds = Counter(p["kind"] for p in info["pages"])
    row.update({"pages": len(info["pages"]), **{f"k_{k}": v for k, v in kinds.items()}})
    if note is None or not note.exists():
        return {**row, "flag": "no note"}
    md = note.read_text(encoding="utf-8")
    md = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", md)  # picture links repeat the note's name
    md = re.sub(r"https?://\S+", " ", md)
    md_words = words(md)
    row["words"] = len(md_words)
    row["words_per_page"] = round(len(md_words) / max(1, len(info["pages"])), 1)
    row["loops"] = loops(md_words)
    native = [p["page"] for p in info["pages"] if p["kind"] == "native"]
    if native:
        doc = pdfium.PdfDocument(pdf)
        try:
            page_lines = [doc[p - 1].get_textpage().get_text_range().splitlines() for p in native]
        finally:
            doc.close()
        # Running headers, footers and "downloaded from" watermarks: lines found
        # on many pages (digits ignored) are not content and the app drops them.
        key = lambda line: re.sub(r"\d+", "#", line.strip().lower())  # noqa: E731
        seen = Counter(k for lines in page_lines for k in {key(line) for line in lines if line.strip()})
        boiler = {k for k, c in seen.items() if c >= max(3, 0.3 * len(page_lines))}
        layer = Counter(w for lines in page_lines for w in words("\n".join(line for line in lines if key(line) not in boiler)))
        row["boilerplate_lines"] = len(boiler)
        have = Counter(md_words)
        total = sum(layer.values())
        row["recall_native"] = round(sum(min(c, have[w]) for w, c in layer.items()) / total, 3) if total else None
    rep = (job or {}).get("report") or {}
    row["hq_pages"] = rep.get("hq_pages")
    row["seconds"] = rep.get("seconds")
    row["warnings"] = len(rep.get("warnings") or [])
    flags = []
    if (row.get("recall_native") or 1) < 0.90:
        flags.append("text lost on native pages")
    if row["loops"]:
        flags.append("repeated text")
    if row["words_per_page"] < 30:
        flags.append("few words per page")
    if row["status"] == "failed":
        flags.append("failed")
    row["flag"] = "; ".join(flags)
    return row


def main() -> None:
    pdf_dir, notes_dir = Path(sys.argv[1]), Path(sys.argv[2])
    out = Path(sys.argv[3]) if len(sys.argv) > 3 else notes_dir / "_eval"
    out.mkdir(parents=True, exist_ok=True)
    jobs = app_jobs()
    rows = []
    for pdf in sorted(pdf_dir.glob("*.pdf")):
        job = jobs.get(pdf.name)
        if not job or job.get("status") not in ("done", "failed"):
            continue
        note = Path(job["output"]) if job.get("output") else None
        rows.append(evaluate(pdf, note, job))
    keys = sorted({k for r in rows for k in r}, key=lambda k: (k != "file", k))
    with (out / "eval.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=keys)
        w.writeheader()
        w.writerows(rows)
    recalls = [r["recall_native"] for r in rows if r.get("recall_native") is not None]
    lines = [
        "# Évaluation des conversions (automatique)",
        "",
        f"{len(rows)} documents ; {sum(r.get('pages', 0) for r in rows)} pages ; "
        f"rappel médian de la couche texte (pages nées numériques) : {statistics.median(recalls):.3f}" if recalls else f"{len(rows)} documents",
        "",
        "| Document | Pages | Types | Mots/page | Rappel couche | Pages HQ | Boucles | Avert. | Durée (s) | Signal |",
        "|---|---|---|---|---|---|---|---|---|---|",
    ]
    for r in rows:
        types = ", ".join(f"{k[2:]} {v}" for k, v in r.items() if k.startswith("k_"))
        lines.append(f"| {r['file']} | {r.get('pages', '')} | {types} | {r.get('words_per_page', '')} | {r.get('recall_native', '')} | {r.get('hq_pages', '')} | {r.get('loops', '')} | {r.get('warnings', '')} | {r.get('seconds', '')} | {r.get('flag', '')} |")
    (out / "eval.md").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print("\n".join(lines[:3]))
    print(f"flags: {sum(1 for r in rows if r.get('flag'))} of {len(rows)}")


if __name__ == "__main__":
    main()
