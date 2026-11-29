# Markmill quality tools

Not shipped with the app. They replay criteria that still matter after the engines were chosen.

The finished experiments of phase 1 and after (candidate engine runners, column splitting, high-quality OCR and audio comparisons, pdfium re-reads, one-time note repairs) were removed on 2026-11-28.

## Setup

```
cd bench
uv sync
```

## Tools

| Command (from `bench/`, `uv run python -m markmill_bench.<name>`) | Purpose |
|---|---|
| `eval_outputs PDF_DIR NOTES_DIR OUT` | Evaluate converted notes against their PDFs, without a hand-made reference |
| `engine_pages` | Run the app's PDF engine on a page set, one job per page |
| `score_pdf` | Score outputs against the hand-checked references |
| `consensus DOC_ID` | Build a page reference from several outputs |
| `corpus`, `pdf_inventory`, `text_layer` | Choose the corpus; tell a real text layer from an OCR one |
| `profile_bench` | Measure the resource profiles on the app's engine |
| `scripts/check_docling.py` | After every Docling upgrade: are the engine's workarounds still effective? (see its header) |
| `scripts/crash_tally.ps1` | Native crashes of Python processes since a given time |

Each module's header gives its options.

## Private material

The author's documents, recordings, corpus lists, engine outputs and reference transcriptions live in `bench/private/`, which is git-ignored. Only scripts, aggregated metrics and reports are committed, never copyrighted or personal content.

## References for scanned and difficult pages

Single pages listed as `manual-ref` in the corpus are scored against `private/pdf/refs/<id>.md`. Never transcribe whole published pages by hand or with Claude: long verbatim reproduction of copyrighted articles is blocked by Claude's output filter, and it is not needed. Instead, build the reference from the engines' outputs: take the consensus text, then check only the short passages where the engines disagree against the page image. Conventions: keep the page's text in reading order (title block, body, captions, footnotes, table cells); drop running headers and footers, page numbers, margin watermarks and text drawn inside figures.
