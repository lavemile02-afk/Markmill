"""Score every engine's PDF outputs against the available references.

Usage:
    mm-bench-score-pdf

Reference for each document, in order of preference:
  1. `private/pdf/refs/<id>.md`: hand-checked Markdown ("manual");
  2. the PDF's own text layer when the document is born-digital ("native"),
     or partly born-digital ("native-partial": slides, where only recall is
     meaningful);
  3. none (scanned pages, and pages whose text layer was written by an OCR
     program, kind "ocr-layer" from text_layer.py: scoring against it would
     be circular), without a manual reference: only the checks that
     need no reference are computed (repetition loops, length, structure).

Text metrics work on normalized words (Markdown syntax removed, lowercase):
  - recall: share of the reference words found in the output (missing text);
  - precision: share of the output words found in the reference (invented or
    duplicated text);
  - order: normalized Levenshtein similarity between the two word sequences
    (reading order and local errors);
  - wer: word error rate, word-level edit distance divided by the reference
    length (the usual OCR measure; sensitive to order).
The native text layer contains running headers, footers and page numbers that
a good engine may drop, so native recall slightly under-rates good engines.

Writes `private/pdf/scores.csv` (per engine and document) and the aggregated,
content-free summary `results/pdf_summary.md`, which can be committed.
"""

from __future__ import annotations

import csv
import json
import re
import statistics
import unicodedata
from collections import Counter
from pathlib import Path

from rapidfuzz.distance import Levenshtein

from markmill_bench.corpus import BENCH_DIR, OUTPUTS_DIR, PRIVATE_DIR, REFS_DIR, Document, load_corpus, native_page_texts

RESULTS_DIR = BENCH_DIR / "results"
NGRAM = 6
LOOP_EXCESS = 3

_COMMENT = re.compile(r"<!--.*?-->", re.S)
_IMAGE = re.compile(r"!\[[^\]]*\]\([^)]*\)|!\[\[[^\]]*\]\]")
_LINK = re.compile(r"\[([^\]]*)\]\([^)]*\)")
# Real tags only (<sup>, </td>, <br/>...): a bare "<" is common in scientific
# text ("p < 0.001", "< 3 µm") and must not swallow the words that follow.
_HTML = re.compile(r"</?[A-Za-z][A-Za-z0-9]*(?:\s[^<>]*)?/?>")
_LATEX_COMMAND = re.compile(r"\\[A-Za-z]+")
_HYPHEN_BREAK = re.compile(r"(\w)[-­]\s*\n\s*(\w)")
_WORD = re.compile(r"\w+", re.UNICODE)


def words(text: str) -> list[str]:
    text = unicodedata.normalize("NFKC", text)
    text = _HYPHEN_BREAK.sub(r"\1\2", text)
    text = _COMMENT.sub(" ", text)  # e.g. Docling's <!-- image --> placeholders
    text = _IMAGE.sub(" ", text)
    text = _LINK.sub(r"\1", text)
    text = _HTML.sub(" ", text)
    # LaTeX command names (\mathrm, \frac, \times...) are markup, not words.
    text = _LATEX_COMMAND.sub(" ", text)
    # Underscores count as word characters for \w; Markdown uses them for
    # emphasis, so drop them before tokenizing.
    text = text.replace("_", " ")
    return [w.lower() for w in _WORD.findall(text)]


def loop_excess(out: list[str], ref: list[str] | None) -> int:
    """Largest number of extra repeats of one word n-gram, compared to the reference."""
    if len(out) < NGRAM:
        return 0
    out_counts = Counter(tuple(out[i : i + NGRAM]) for i in range(len(out) - NGRAM + 1))
    ref_counts = Counter(tuple(ref[i : i + NGRAM]) for i in range(len(ref) - NGRAM + 1)) if ref else Counter()
    return max(c - ref_counts.get(g, 1) for g, c in out_counts.items())


def structure(md: str) -> dict[str, int]:
    lines = md.splitlines()
    return {
        "tables": sum(1 for line in lines if re.match(r"^\s*\|?\s*:?-{3,}", line)),
        "headings": sum(1 for line in lines if re.match(r"^#{1,6} ", line)),
        "math": len(re.findall(r"\$\$?[^$]+\$\$?", md)),
        "images": len(_IMAGE.findall(md)),
    }


def reference_for(doc: Document) -> tuple[str, list[str] | None]:
    manual = REFS_DIR / f"{doc.id}.md"
    if manual.exists():
        return "manual", words(manual.read_text(encoding="utf-8"))
    if doc.kind == "born-digital":
        return "native", words("\n".join(native_page_texts(doc)))
    if doc.kind == "mixed":
        # Slides and figure-heavy pages: the text layer misses the text inside
        # images, so only recall is meaningful against it.
        return "native-partial", words("\n".join(native_page_texts(doc)))
    return "none", None


def score_doc(md: str, ref: list[str] | None) -> dict[str, object]:
    out = words(md)
    row: dict[str, object] = {"out_words": len(out), "loop_excess": loop_excess(out, ref)}
    if ref:
        common = sum((Counter(out) & Counter(ref)).values())
        recall = common / len(ref)
        precision = common / len(out) if out else 0.0
        row |= {
            "ref_words": len(ref),
            "recall": round(recall, 4),
            "precision": round(precision, 4),
            "f1": round(2 * recall * precision / (recall + precision), 4) if recall + precision else 0.0,
            "order": round(Levenshtein.normalized_similarity(out, ref), 4),
            # Word error rate: word-level edit distance over the reference length
            # (substitutions, deletions, insertions; sensitive to order).
            "wer": round(Levenshtein.distance(out, ref) / len(ref), 4),
        }
    return row | structure(md)


def resource_summary(path: Path) -> dict[str, object]:
    if not path.exists():
        return {}
    rows = list(csv.DictReader(path.open(encoding="utf-8")))
    if not rows:
        return {}

    def col(name: str) -> list[float]:
        return [float(r[name]) for r in rows if r.get(name) not in ("", None)]

    vram, gpu, rss, ram, swap = col("vram_used_mb"), col("gpu_util_pct"), col("proc_rss_mb"), col("ram_used_mb"), col("swap_used_mb")
    return {
        "vram_peak_mb": round(max(vram)) if vram else "",
        "vram_base_mb": round(vram[0]) if vram else "",
        "gpu_mean_pct": round(statistics.mean(gpu)) if gpu else "",
        "rss_peak_mb": round(max(rss)) if rss else "",
        "ram_peak_mb": round(max(ram)) if ram else "",
        "swap_growth_mb": round(max(swap) - swap[0]) if swap else "",
    }


def main() -> None:
    _, docs = load_corpus()
    refs = {d.id: reference_for(d) for d in docs}
    engines = sorted(p.name for p in OUTPUTS_DIR.iterdir() if (p / "_run.json").exists()) if OUTPUTS_DIR.exists() else []
    rows: list[dict[str, object]] = []
    summary: list[dict[str, object]] = []
    for engine in engines:
        run = json.loads((OUTPUTS_DIR / engine / "_run.json").read_text(encoding="utf-8"))
        eng_rows = []
        for doc in docs:
            info = run["docs"].get(doc.id)
            if info is None:
                continue
            md_path = OUTPUTS_DIR / engine / f"{doc.id}.md"
            md = md_path.read_text(encoding="utf-8") if md_path.exists() else ""
            ref_kind, ref = refs[doc.id]
            row = {
                "engine": engine,
                "doc": doc.id,
                "category": doc.category,
                "kind": doc.kind,
                "lang": doc.lang,
                "pages": doc.pages,
                "status": info["status"],
                "seconds": info["seconds"],
                "ref": ref_kind,
            } | score_doc(md, ref)
            eng_rows.append(row)
        rows += eng_rows

        def mean(key: str, pred=lambda r: True) -> object:
            vals = [r[key] for r in eng_rows if key in r and r["status"] == "ok" and pred(r)]
            return round(statistics.mean(vals), 3) if vals else ""

        ok = [r for r in eng_rows if r["status"] == "ok"]
        pages = sum(int(r["pages"]) for r in ok)
        secs = sum(float(r["seconds"]) for r in ok)
        summary.append(
            {
                "engine": engine,
                "docs_ok": f"{len(ok)}/{len(eng_rows)}",
                "f1_native_fr": mean("f1", lambda r: r["ref"] == "native" and r["lang"] == "fr"),
                "f1_native_en": mean("f1", lambda r: r["ref"] == "native" and r["lang"] == "en"),
                "recall_native": mean("recall", lambda r: r["ref"] == "native"),
                "precision_native": mean("precision", lambda r: r["ref"] == "native"),
                "order_native": mean("order", lambda r: r["ref"] == "native"),
                "recall_slides": mean("recall", lambda r: r["ref"] == "native-partial"),
                "f1_manual": mean("f1", lambda r: r["ref"] == "manual"),
                "order_manual": mean("order", lambda r: r["ref"] == "manual"),
                "loops": sum(1 for r in ok if int(r["loop_excess"]) >= LOOP_EXCESS),
                "s_per_page": round(secs / pages, 2) if pages else "",
                "load_s": run.get("load_s", ""),
            }
            | resource_summary(OUTPUTS_DIR / engine / "_resources.csv")
        )

    PRIVATE_DIR.joinpath("pdf").mkdir(parents=True, exist_ok=True)
    if rows:
        fields = sorted({k for r in rows for k in r}, key=lambda k: list(rows[0]).index(k) if k in rows[0] else 99)
        with (PRIVATE_DIR / "pdf" / "scores.csv").open("w", newline="", encoding="utf-8") as fh:
            writer = csv.DictWriter(fh, fieldnames=fields)
            writer.writeheader()
            writer.writerows(rows)
    RESULTS_DIR.mkdir(exist_ok=True)
    lines = [
        "# PDF benchmark summary",
        "",
        "Generated by `mm-bench-score-pdf`. Metrics: see the module docstring. "
        "`native` = born-digital documents scored against their own text layer; "
        "`manual` = hand-checked reference pages; `loops` = documents with a repeated "
        f"{NGRAM}-word sequence at least {LOOP_EXCESS} times more than in the reference.",
        "",
    ]
    if summary:
        keys = list(summary[0])
        for s in summary:
            for k in keys:
                s.setdefault(k, "")
        lines.append("| " + " | ".join(keys) + " |")
        lines.append("|" + "---|" * len(keys))
        for s in summary:
            lines.append("| " + " | ".join(str(s.get(k, "")) for k in keys) + " |")
    (RESULTS_DIR / "pdf_summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
