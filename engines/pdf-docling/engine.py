"""PDF to Markdown engine (Docling), driven by the Markmill app over stdio.

Jobs ({"type": "start", "job": {...}}):
  {"id", "action": "prepare", "models_dir"}
      Download the models into models_dir, one by one, with progress.
  {"id", "action": "convert", "input", "output_dir", "work_dir", "models_dir",
   "options": {"quality": "fast" | "high", "equations": true, "images": true,
               "formulas": "fast" | "high", "scans": "fast" | "high"
               (advanced settings; each defaults to "quality"),
               "chunk_pages": 8 on a CUDA GPU, 2 on the CPU,
               "pages": [first, last] (optional: only these pages, 1-based,
               inclusive; the note is named "<name> (pages a-b)")}}
      Convert one PDF in page chunks. After each chunk: progress, a preview
      and a checkpoint (one Markdown file per page + state in work_dir). A stopped job
      resumes from its last finished chunk. The final file is written
      atomically: never a half-written Markdown in the output folder.

Hybrid rule by page. Pages are classified first, in a
separate process (classify.py; pdfium is not thread-safe):
  native     Docling with the native text layer (bitmaps OCRed per region)
  scanned    Docling OCR on the full page, with a note in the quality report;
             in "high" quality with the PaddleOCR-VL extension installed
             (job["extensions"]["pdf-paddleocr-vl"] = {python, script,
             models_dir}), these pages and the OCR-layer pages whose layer
             was rejected are re-read by the extension once Docling has
             released the GPU
  ocr-layer  provisional rule: Docling's fast OCR is run on the page; the
             existing layer is kept if that OCR is plausible (finds at least
             half as many words as the layer) and agrees with it (at most 20 % of
             the layer's words missing from the OCR, order ignored);
             otherwise the new OCR text replaces the layer. Safeguard (audit
             v2, 2026-10-06): an implausible OCR never replaces the layer
  blank      nothing expected
Pictures are saved as PNG next to the Markdown ("<name> images" folder) and
linked from it.

Rules from the benchmark: the formula model runs in float16
with at most 512 new tokens in "fast" quality (bfloat16 in "high"); Docling
(2.133.0 to 2.137.0 at least) hard-codes the formula token limit, hence the
clamp below. The formula model only runs without the equation reader (E13).
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from collections import Counter
from datetime import date
from pathlib import Path
from typing import NamedTuple
from urllib.parse import quote, unquote

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sdk"))
from markmill_engine import Engine  # noqa: E402
from markmill_engine.files import write_json, write_text  # noqa: E402
from markmill_engine.extension import run_extension  # noqa: E402
from markmill_engine.protocol import StopRequested  # noqa: E402
from markmill_engine.repeated import remove_repeated  # noqa: E402
from markmill_engine.output import LINK_FORMATS, link_template, render_frontmatter, picture_link, safe_stem, template_error, unique_target  # noqa: E402
from markmill_engine.textnorm import normalize as normalize_text  # noqa: E402
from markmill_engine import formulas as fx  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
import epub  # noqa: E402
from chapters import chapters as split_chapters  # noqa: E402
from chapters import clip as clip_chapters  # noqa: E402
from chapters import index_note as chapter_index  # noqa: E402
from chapters import note_name as chapter_note_name  # noqa: E402

MODELS = [
    ("layout", {"with_layout": True}),
    ("tables", {"with_tableformer": True}),
    ("formulas", {"with_code_formula": True}),
    ("pictures", {"with_picture_classifier": True}),
    ("ocr", {"with_rapidocr": True}),
]
ALL_OFF = {"with_layout": False, "with_tableformer": False, "with_code_formula": False, "with_picture_classifier": False, "with_rapidocr": False}
DOCLING_VERSION = "2.137.0"  # pinned in uv.lock (2.133.0 until 2026-10-12, E14)
IMAGE_SCALE = 2.0  # pictures rendered at 144 dpi
KEEP_LAYER_MIN_RECALL = 0.5  # provisional values
LAYER_CHECK_GIVE_UP = 20  # of the first 20 checked pages (30+ words),
LAYER_CHECK_GIVE_UP_MIN = 18  # 18 unreadable by the built-in OCR: stop checking
RECYCLE_EVERY_PAGES = 300
CLASSIFY_LIMIT_S = 2 * 3600  # reading the pages of one PDF
SPARSE_SCAN_WORDS = 20  # fewer words from a scanned page: flagged in the report
EQ_MODES = ("image", "image+latex", "latex")
EQ_DPI = 300  # equation pictures of native pages; scanned pages keep their own resolution (crop.py)
_pages_this_process = 0
KEEP_LAYER_MAX_GAP = 0.20  # tolerance: share of the layer's words the new OCR lacks (order ignored); higher keeps more layers. Author, 2026-10-06

_converters: dict[tuple, object] = {}


def prepare(engine: Engine, job: dict) -> None:
    from docling.utils.model_downloader import download_models

    if not str(job.get("models_dir", "")).strip() or not Path(job["models_dir"]).is_absolute():
        raise ValueError("models_dir must be an absolute folder path")
    models_dir = Path(job["models_dir"])
    models_dir.mkdir(parents=True, exist_ok=True)
    for i, (name, flags) in enumerate(MODELS):
        engine.progress("models", i, len(MODELS), f"Downloading the {name} model")
        download_models(output_dir=models_dir, **{**ALL_OFF, **flags})
        engine.checkpoint()
    engine.progress("models", len(MODELS), len(MODELS), "Models ready")
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": [str(models_dir)], "report": {}})


def _converter(models_dir: str, quality: str, equations: bool, images: bool = True, force_ocr: bool = False):
    key = (models_dir, quality, equations, images, force_ocr)
    if key in _converters:
        return _converters[key]
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions
    from docling.document_converter import DocumentConverter, PdfFormatOption

    opts = PdfPipelineOptions(artifacts_path=models_dir, do_ocr=True, do_table_structure=True, do_formula_enrichment=equations)
    opts.ocr_options.force_full_page_ocr = force_ocr
    if images:
        opts.generate_picture_images = True
        opts.images_scale = IMAGE_SCALE
    if equations:
        _formula_settings(opts, quality)
    fmt = PdfFormatOption(pipeline_options=opts)
    converter = DocumentConverter(format_options={InputFormat.PDF: fmt})
    converter.initialize_pipeline(InputFormat.PDF)
    _converters[key] = converter
    return converter


def _formula_settings(opts, quality: str) -> None:
    from docling.models.stages.code_formula import code_formula_vlm_model as cfm

    import torch

    # float16 is for GPUs (native on Turing and later); on a CPU-only machine
    # it is slow or unsupported, so the model keeps its default there.
    if quality == "fast" and torch.cuda.is_available():
        spec = opts.code_formula_options.model_spec
        overrides = {k: v.model_copy(update={"extra_config": {**v.extra_config, "torch_dtype": "float16"}}) for k, v in spec.engine_overrides.items()}
        opts.code_formula_options.model_spec = spec.model_copy(update={"engine_overrides": overrides})
    if getattr(cfm, "_markmill_clamped", False):
        return
    original = cfm.VlmEngineInput

    def clamped(**kwargs):
        kwargs["max_new_tokens"] = min(kwargs.get("max_new_tokens", 2048), 512)
        return original(**kwargs)

    cfm.VlmEngineInput = clamped
    cfm._markmill_clamped = True


def _default_chunk() -> int:
    """Pages per chunk: 8 on a CUDA GPU; 2 on the CPU (about 80 s per page in
    the clean-machine VM), so that progress and checkpoints come every few
    minutes rather than every ten."""
    import torch

    return 8 if torch.cuda.is_available() else 2


def _classify(src: Path, work: Path, engine: Engine | None = None) -> dict:
    """Page kinds (and the PDF's metadata title), computed once per document in a child process.

    A very long PDF can take minutes: a sign of life goes to the app every
    30 s (its watchdog stops an engine silent for 20 minutes)."""
    cache = work / "pages.json"
    if cache.exists():
        return json.loads(cache.read_text(encoding="utf-8"))
    proc = subprocess.Popen([sys.executable, str(Path(__file__).with_name("classify.py")), str(src)], stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding="utf-8")
    result: dict = {}
    reader = threading.Thread(target=lambda: result.update(zip(("stdout", "stderr"), proc.communicate())), daemon=True)
    reader.start()
    started = time.monotonic()
    while reader.is_alive():
        reader.join(timeout=30)
        if reader.is_alive():
            if time.monotonic() - started > CLASSIFY_LIMIT_S:
                proc.kill()
                raise RuntimeError("Reading the pages of this PDF took more than 2 hours.")
            if engine is not None:
                engine.progress("prepare", 0, 1, f"Reading the pages ({int(time.monotonic() - started)} s)")
    if proc.returncode == 2:  # an unreadable PDF, with a message for the user
        raise ValueError(json.loads(result["stdout"])["error"])
    if proc.returncode != 0:
        raise RuntimeError(f"Could not read the pages of the PDF: {(result.get('stderr') or '').strip()[-500:]}")
    info = json.loads(result["stdout"])
    cache.write_text(json.dumps(info), encoding="utf-8")
    return info


_WORD = re.compile(r"\w+", re.U)


def _words(text: str) -> list[str]:
    return [w.lower() for w in _WORD.findall(text)]


def _wer(hyp: list[str], ref: list[str]) -> float:
    """Word error rate of hyp against ref (Levenshtein distance on words)."""
    if not ref:
        return 0.0 if not hyp else 1.0
    prev = list(range(len(hyp) + 1))
    for i, r in enumerate(ref, 1):
        cur = [i] + [0] * len(hyp)
        for j, h in enumerate(hyp, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (r != h))
        prev = cur
    return prev[-1] / len(ref)


def _bag_error(hyp: list[str], ref: list[str]) -> float:
    """Share of ref's words that hyp lacks, ignoring order.

    The layer's text comes in pdfium's order and Docling's in reading order
    (footnotes, captions and columns move), so a plain WER between them is
    high even when both texts are right (Price 1992, page 2: WER 0.50 for a
    correct layer). The comparison of the provisional rule ignores order.
    """
    if not ref:
        return 0.0
    left = Counter(hyp)
    common = 0
    for w in ref:
        if left[w] > 0:
            left[w] -= 1
            common += 1
    return 1 - common / len(ref)


# Metadata titles that are file or typesetting names, not titles (seen in the
# 2026-10-07 batch: "feart-2020-579329 1..9", "13157_2020_1378_Article 1..13",
# "untitled", "PII: 0016-7061(77)90089-1").
_JUNK_TITLE = re.compile(r"(?i)^(untitled|title|document\d*|slide \d+)$|^pii:|^doi:|^10\.\d{4,}/|\b1\.\.\d+$|\.(docx?|pdf|indd|tex|pptx?|odt)$|^[\w.\-]*\d[\w.\-]*$")


def note_title(meta: str, stem: str) -> str:
    """The PDF's metadata title when it is a real title, else the file name."""
    t = " ".join(meta.split())
    t = re.sub(r"(?i)^microsoft (word|powerpoint) - ", "", t)
    if len(t) < 4 or _JUNK_TITLE.search(t):
        return stem
    return t


def page_range(value, total: int) -> tuple[int, int, bool]:
    """(first, last, ranged) for option "pages" ([first, last], 1-based,
    inclusive); the last page is clamped to the document. No option: all pages."""
    if not value:
        return 1, total, False
    first, last = int(value[0]), int(value[1])
    if first < 1 or last < first:
        raise ValueError(f"Invalid page range {first}-{last}.")
    if first > total:
        raise ValueError(f"This PDF has only {total} page(s): page {first} does not exist.")
    last = min(last, total)
    return first, last, (first, last) != (1, total)


def _runs(pages: list[int]) -> list[tuple[int, int]]:
    """Group sorted page numbers into contiguous (first, last) ranges."""
    runs: list[tuple[int, int]] = []
    for p in pages:
        if runs and runs[-1][1] == p - 1:
            runs[-1] = (runs[-1][0], p)
        else:
            runs.append((p, p))
    return runs


def _save_pictures(doc, page: int, assets: Path, folder: str) -> int:
    """Write the pictures of one page as PNG and point the document at them."""
    from docling_core.types.doc import PictureItem

    saved = 0
    for item, _ in doc.iterate_items(page_no=page):
        if not isinstance(item, PictureItem):
            continue
        image = item.get_image(doc)
        if image is None or item.image is None:
            continue
        assets.mkdir(parents=True, exist_ok=True)
        n = 1
        while (assets / f"page{page:04d}-{n}.png").exists():
            n += 1
        name = f"page{page:04d}-{n}.png"
        image.save(assets / name)
        item.image.uri = f"{quote(folder)}/{name}"
        saved += 1
    return saved


class Run(NamedTuple):
    """One conversion's fixed choices and places; what changes lives in `state` (the checkpoint)."""

    job: dict
    options: dict
    src: Path
    work: Path
    out_dir: Path
    images_dir: Path
    formulas_q: str  # quality of Docling's formula model
    scans_q: str  # quality of the OCR of scanned pages
    images: bool
    eq_mode: str
    reader: dict | None  # the extension that reads the equations, if any
    kinds: list[dict]
    first: int
    end: int
    total: int
    ranged: bool

    @property
    def equations(self) -> bool:
        """Docling's formula model runs only when its LaTeX is used."""
        return self.eq_mode != "image" and self.reader is None

    @property
    def pages_dir(self) -> Path:
        return self.work / "pages"  # one Markdown file per page

    @property
    def assets(self) -> Path:
        return self.work / "assets"

    @property
    def folder(self) -> str:
        """The pictures folder named in the page files, until the note has its final name."""
        return f"{safe_stem(self.src.stem)} images"

    def save(self, state: dict) -> None:
        write_json(self.work / "state.json", state)

    def converter(self, force_ocr: bool = False):
        return _converter(self.job["models_dir"], self.formulas_q, self.equations, self.images, force_ocr)


def convert(engine: Engine, job: dict) -> None:
    if Path(job["input"]).suffix.lower() == ".epub":
        convert_epub(engine, job)
        return
    src = Path(job["input"])
    out_dir = Path(job["output_dir"])
    work = Path(job["work_dir"])
    (work / "pages").mkdir(parents=True, exist_ok=True)
    options = job.get("options", {})
    quality = options.get("quality", "fast")
    eq_mode = options.get("equations") if options.get("equations") in EQ_MODES else "latex"
    # The equation reader of the high-quality extension (PP-FormulaNet+ M, E13)
    # reads the cut pictures once Docling is done: far better and about 20
    # times faster than Docling's formula model, which then does not run.
    exts = job.get("extensions") or {}
    reader = exts.get("pdf-paddleocr-vl") if eq_mode != "image" and options.get("formula_reader", "auto") != "docling" else None

    engine.progress("prepare", 0, 1, "Reading the pages")
    info = _classify(src, work, engine)
    total = len(info["pages"])
    # Option "pages": only first..end (all pages without it).
    first, end, ranged = page_range(options.get("pages"), total)
    run = Run(
        job=job, options=options, src=src, work=work, out_dir=out_dir,
        images_dir=Path(options["images_dir"]) if options.get("images_dir") else out_dir,
        # Advanced settings: the formula model and the OCR of
        # scanned pages can each be set apart from the main switch.
        formulas_q=options.get("formulas") or quality, scans_q=options.get("scans") or quality,
        images=bool(options.get("images", True)), eq_mode=eq_mode, reader=reader,
        kinds=info["pages"], first=first, end=end, total=total, ranged=ranged,
    )
    state_file = work / "state.json"
    state = json.loads(state_file.read_text(encoding="utf-8")) if state_file.exists() else {"next_page": first, "seconds": 0.0}
    if first < state["next_page"] <= end:
        engine.log(f"Resuming at page {state['next_page']} of {total}")

    _read_pages(engine, run, state)
    hq_installed = _reread_scans(engine, run, state)
    _read_equations(engine, run, state)
    _write_result(engine, run, state, info, hq_installed)


def _read_pages(engine: Engine, run: Run, state: dict) -> None:
    """Pass 1, Docling: chunk by chunk, one Markdown file per page, a checkpoint after each chunk."""
    from docling_core.types.doc import ImageRefMode

    first, end, count = run.first, run.end, run.end - run.first + 1
    page = state["next_page"]
    if page <= end:
        chunk = int(run.options.get("chunk_pages") or _default_chunk())
        converter = run.converter()
    while page <= end:
        last = min(end, page + chunk - 1)
        engine.progress("convert", page - first, count, f"Pages {page}-{last} of {run.total}")
        t = time.perf_counter()
        doc = converter.convert(str(run.src), page_range=(page, last)).document
        source, decisions = _check_ocr_layers(engine, run, state, doc, page, last)
        parts = []
        saved = 0
        page_md: dict[int, str] = {}
        chunk_eqs: list[dict] = []
        for p in range(page, last + 1):
            d = source[p]
            if run.images:
                saved += _save_pictures(d, p, run.assets, run.folder)
            _count(d, state, p, run.kinds[p - 1]["kind"], latex=run.equations)
            chunk_eqs += _mark_equations(d, p, run.assets)
            page_md[p] = d.export_to_markdown(page_no=p, image_mode=ImageRefMode.REFERENCED if run.images else ImageRefMode.PLACEHOLDER).strip()
            _write_furniture(run.pages_dir, p, d)
        if chunk_eqs:
            _cut_equations(run.src, chunk_eqs, run.kinds)
        for p in range(page, last + 1):
            # With the reader, the placeholders stay in the page until the
            # equations are read (end of the job; the checkpoint keeps them).
            md = page_md[p] if run.reader else _place_equations(page_md[p], chunk_eqs, run.eq_mode, run.folder)
            write_text(run.pages_dir / f"{p:04d}.md", md)
            if run.kinds[p - 1]["kind"] == "scanned" and len(md.split()) < SPARSE_SCAN_WORDS:
                state.setdefault("sparse_scans", []).append(p)  # a picture, or text too small to read
            if md:
                parts.append(md)
        state.update({
            "equations": state.get("equations", []) + [{k: e[k] for k in ("page", "box", "number", "image", "cut", "latex", "inline", "token", "path")} for e in chunk_eqs],
            "next_page": last + 1,
            "seconds": state["seconds"] + time.perf_counter() - t,
            "layer_decisions": state.get("layer_decisions", []) + decisions,
            "pictures_saved": state.get("pictures_saved", 0) + saved,
        })
        run.save(state)
        engine.send({"type": "preview", "job_id": engine.job_id, "text": "\n\n".join(parts)[-2000:]})
        engine.progress("convert", last - first + 1, count, f"{last} of {run.total} pages")
        done, page = last - page + 1, last + 1
        if page <= end:
            engine.checkpoint(state)
            # The engine's memory grows on long documents (3.4 to 5 GB over
            # 400 pages of a 1,288-page book, even when Docling's models are
            # reloaded): hand over to a fresh process now and then.
            global _pages_this_process
            _pages_this_process += done
            # Memory budget of the resource profile: same recycle.
            if _pages_this_process >= RECYCLE_EVERY_PAGES or engine.memory_recycle_due():
                engine.recycle()


def _check_ocr_layers(engine: Engine, run: Run, state: dict, doc, page: int, last: int) -> tuple[dict, list[dict]]:
    """Which document each page of the chunk is taken from, and the decision for
    every old OCR text layer checked (kept, or replaced by a new OCR)."""
    source = {p: doc for p in range(page, last + 1)}
    decisions: list[dict] = []
    layer_pages = [p for p in range(page, last + 1) if run.kinds[p - 1]["kind"] == "ocr-layer"]
    # If the built-in OCR could read almost none of the first pages it checked
    # (it reads nothing on some books), checking the rest only costs time:
    # the layers are kept, as the safeguard would keep them anyway.
    checked = [d for d in state.get("layer_decisions", []) if d["layer_words"] >= 30][:LAYER_CHECK_GIVE_UP]  # near-empty pages say nothing
    unreadable = sum(d["ocr_words"] < KEEP_LAYER_MIN_RECALL * d["layer_words"] for d in checked)
    if len(checked) == LAYER_CHECK_GIVE_UP and unreadable >= LAYER_CHECK_GIVE_UP_MIN:
        if layer_pages and not state.get("layer_check_skipped"):
            engine.log("The built-in OCR cannot read this document: its OCR text layer is kept without checking.", "warning")
        state["layer_check_skipped"] = state.get("layer_check_skipped", 0) + len(layer_pages)
        layer_pages = []
    if not layer_pages:
        return source, decisions
    forced = run.converter(force_ocr=True)
    for a, b in _runs(layer_pages):
        engine.progress("convert", page - run.first, run.end - run.first + 1, f"Checking the OCR text layer of pages {a}-{b}")
        ocr_doc = forced.convert(str(run.src), page_range=(a, b)).document
        for p in range(a, b + 1):
            layer = _words(run.kinds[p - 1].get("layer_text", ""))
            ocr = _words(ocr_doc.export_to_text(page_no=p))
            plausible = len(ocr) >= KEEP_LAYER_MIN_RECALL * len(layer)
            gap = _bag_error(ocr, layer)
            # An implausible OCR (far fewer words than the layer, even
            # none: RapidOCR returns nothing on some textbook pages)
            # must never replace the layer: that would lose the text.
            keep = (not plausible) or gap <= KEEP_LAYER_MAX_GAP
            decisions.append({"page": p, "kept": keep, "gap": round(gap, 3), "wer": round(_wer(ocr, layer), 3), "layer_words": len(layer), "ocr_words": len(ocr)})
            if not keep:
                source[p] = ocr_doc
    return source, decisions


def _reread_scans(engine: Engine, run: Run, state: dict) -> bool:
    """High quality: scanned pages, and OCR-layer pages whose layer was
    rejected, go to a high-quality OCR extension once Docling has released the
    GPU (never two models on the GPU at once). The engine chosen in the
    advanced settings if installed, otherwise the other one (PaddleOCR-VL
    first). Returns whether such an extension is installed."""
    exts = run.job.get("extensions") or {}
    hq_id = next((i for i in (run.options.get("hq_engine"), "pdf-paddleocr-vl", "pdf-unlimited-ocr") if i and i in exts), None)
    hq = exts.get(hq_id) if hq_id else None
    rejected = {d["page"] for d in state.get("layer_decisions", []) if not d["kept"]}
    hq_pages = sorted(p for p in {k["page"] for k in run.kinds if k["kind"] == "scanned"} | rejected if run.first <= p <= run.end)
    if run.scans_q != "high" or not hq or not hq_pages or state.get("hq_done"):
        return bool(hq)
    _release_gpu()
    t = time.perf_counter()
    hq_work = run.work / "hq"
    hq_report = run_extension(engine, state, hq, {"action": "pages", "input": str(run.src), "pages": hq_pages, "work_dir": str(hq_work)})
    replaced = []
    for p in hq_pages:
        f = hq_work / f"{p:04d}.md"
        text = f.read_text(encoding="utf-8").strip() if f.exists() else ""
        if text:  # an empty result keeps Docling's page (no silent loss)
            text = _HTML_IMG.sub(lambda m: f"![Image]({m.group(1) or m.group(2)})", text)
            write_text(run.pages_dir / f"{p:04d}.md", text.replace("assets/", f"{quote(run.folder)}/"))
            replaced.append(p)
    if (hq_work / "assets").exists():
        run.assets.mkdir(exist_ok=True)
        for img in (hq_work / "assets").iterdir():
            os.replace(img, run.assets / img.name)
    state.update({"hq_done": True, "hq_pages": replaced, "hq_empty": hq_report.get("empty_pages", []), "hq_looping": hq_report.get("looping_pages", []), "hq_engine": hq_report.get("engine", hq_id), "seconds": state["seconds"] + time.perf_counter() - t})
    run.save(state)
    return True


def _read_equations(engine: Engine, run: Run, state: dict) -> None:
    """Pass 2 (E13): the equation reader of the extension reads every cut
    picture of the pages Docling kept. A reader that fails leaves the pictures
    alone in the note (nothing is lost) and says so in the report."""
    if not run.reader or state.get("formulas_done"):
        return
    hq_set = set(state.get("hq_pages", []))
    items = [{"id": e["token"], "image": e["path"]} for e in state.get("equations", []) if e.get("cut") and e.get("token") and e["page"] not in hq_set]
    read: dict[str, str] = {}
    if items:
        _release_gpu()
        t = time.perf_counter()
        fx_work = run.work / "formulas"
        try:
            run_extension(engine, state, run.reader, {"action": "formulas", "items": items, "work_dir": str(fx_work)})
        except StopRequested:
            raise
        except Exception as exc:  # noqa: BLE001 - the pictures stay; the report says why
            engine.log(f"The equation reader failed: {exc}", "warning")
            state["formula_reader_error"] = str(exc)[:300]
        if (fx_work / "formulas.json").exists():
            read = json.loads((fx_work / "formulas.json").read_text(encoding="utf-8"))
        state["seconds"] += time.perf_counter() - t
    for e in state.get("equations", []):
        # Without Docling's model the item holds the PDF's raw text, not
        # LaTeX: an equation the reader did not read stays a picture.
        e["latex"] = fx.clean_reader(read[e["token"]], e.get("number")) if e.get("token") in read else ""
        if e.get("token") in read:
            e["reader"] = "PP-FormulaNet+ M"
    state["formulas_done"] = True
    state["formulas_read"] = sum(1 for e in state.get("equations", []) if e.get("reader"))
    run.save(state)


def _clean_pages(run: Run, state: dict) -> tuple[dict[int, str], dict, dict]:
    """The page files as one text per page, cleaned: (pages, text fixes, repeated lines removed)."""
    files = {p: run.pages_dir / f"{p:04d}.md" for p in range(run.first, run.end + 1)}
    page_text = {p: f.read_text(encoding="utf-8") for p, f in files.items() if f.exists()}
    if run.reader:
        # The placeholders kept for the reader become pictures and LaTeX now.
        eqs = [e for e in state.get("equations", []) if e.get("token")]
        page_text = {p: _place_equations(t, eqs, run.eq_mode, run.folder) for p, t in page_text.items()}
    # Conservative text clean-up (ligatures, no-break spaces, words split at a
    # line end only when the document itself proves it): textnorm.py. Run on
    # the whole document (its vocabulary is the evidence), page markers kept.
    text_fixes: dict = {}
    if run.options.get("normalize_text", True) and page_text:
        marked = "".join(f"{_PAGE_MARK.format(p)}\n{t}\n" for p, t in page_text.items())
        marked, text_fixes = normalize_text(marked)
        page_text = {int(m.group(1)): m.group(2) for m in _PAGE_SPLIT.finditer(marked)}
    # Unreadable symbols put back from the PDF's own text layer, where the context
    # designates one candidate only (layer_repair.py). On by default since E12
    # (2026-10-11: 37 % fewer U+FFFD on the author's batch, 0.1 % added time,
    # 30 of 30 repairs drawn at random right on the PDF pages); option
    # "layer_repair": false turns it off.
    if run.options.get("layer_repair", True) and any("�" in t for t in page_text.values()):
        page_text, repaired = _layer_repair(run.src, page_text, run.first, run.end)
        if repaired:
            text_fixes["layer_repaired"] = repaired
            text_fixes["unreadable"] = sum(t.count("�") for t in page_text.values())
    # Lines repeated on many pages (publisher footers read as text), and the
    # body passages that repeat a long header or footer Docling recognized on
    # other pages: removed, and listed in the report (repeated.py). Option
    # "remove_repeated": false keeps them.
    repeated = {"removed": 0, "lines": []}
    if run.options.get("remove_repeated", True) and page_text:
        page_text, repeated = remove_repeated(page_text, _read_furniture(run.pages_dir, run.first, run.end))
    return page_text, text_fixes, repeated


def _write_result(engine: Engine, run: Run, state: dict, info: dict, hq_installed: bool) -> None:
    """Clean the pages, move the pictures, write the note(s) and send the report."""
    src, out_dir, options = run.src, run.out_dir, run.options
    out_dir.mkdir(parents=True, exist_ok=True)
    # Never overwrite a note: the user may have edited it ("<name> (2).md").
    target = unique_target(out_dir, f"{src.stem} (pages {run.first}-{run.end})" if run.ranged else src.stem, also=run.images_dir)
    # One name for the note, its pictures folder and its pictures. `also`: a
    # pictures folder of that name already in images_dir (its note deleted by
    # hand, say) is never overwritten: the next "(n)" is taken for all three.
    final_folder = f"{target.stem} images"
    page_text, text_fixes, repeated = _clean_pages(run, state)
    if final_folder != run.folder:
        page_text = {p: t.replace(f"{quote(run.folder)}/", f"{quote(final_folder)}/") for p, t in page_text.items()}
    pictures = finalize_pictures(run.assets, page_text, quote(final_folder), target.stem)
    # Picture links in the chosen format (Obsidian by default; option
    # "image_links"), equations' pictures included: one place writes them all.
    link_fmt, template, rel_folder, link_warning = _link_setup(options, out_dir, run.images_dir / final_folder)
    page_text = {p: plain_picture_links(t, final_folder, template, rel_folder, p) for p, t in page_text.items()}
    text = "\n\n".join(t.strip("\n") for t in page_text.values() if t.strip())
    text = text + "\n" if text else ""
    # Where each equation is, with its LaTeX if the model ran: enough to show
    # the equations another way later without running the models again
    # Pages re-read by the high-quality OCR are not listed.
    eq_list = [{**{k: v for k, v in e.items() if k not in ("token", "path")}, "image": pictures.get(e["image"], e["image"])} for e in state.get("equations", []) if e["page"] not in set(state.get("hq_pages", []))]
    _store_pictures(run, text, eq_list, run.images_dir / final_folder)

    body_words = len(text.split())  # before the frontmatter: an empty output must stay visible
    fm_warnings: list[str] = []
    outputs, chapters = _write_notes(run, info, state, target, page_text, text, fm_warnings)

    report = _report(state, run.kinds[run.first - 1 : run.end], body_words, run.images, run.scans_q, hq_installed)
    report["warnings"] = report.get("warnings", []) + fm_warnings
    if run.ranged:
        report["page_range"] = [run.first, run.end]
    report["text_fixes"] = {k: v for k, v in text_fixes.items() if v and k != "kept"}
    if repeated["removed"]:
        report["repeated_lines"] = repeated
    _link_report(report, link_fmt, link_warning)
    _equation_report(report, run, state, eq_list)
    if text_fixes.get("unreadable"):
        # Glyphs the PDF's fonts never mapped to a character (glyphs.py): say so.
        report.setdefault("warnings", []).append(f"{text_fixes['unreadable']} character(s) could not be read from the PDF's fonts (shown as �): symbols such as ± or Greek letters, most likely; check them in the PDF.")
    if chapters:
        report["chapters"] = chapters
    elif options.get("split_chapters"):
        report["chapters_note"] = "No usable bookmarks: one note for the whole document."
    shutil.rmtree(run.work, ignore_errors=True)
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": outputs, "report": report})


def _store_pictures(run: Run, text: str, eq_list: list[dict], final_assets: Path) -> None:
    """Move the pictures the note links, and the list of equations, to their final folder."""
    assets = run.assets
    if assets.exists():
        # Pictures no page refers to any more (pages re-read by the extension,
        # page headers it saved but did not place) are not kept.
        for img in list(assets.iterdir()):
            if quote(img.name) not in text and img.name not in text:
                img.unlink()
    if eq_list:
        assets.mkdir(parents=True, exist_ok=True)
        write_text(assets / "equations.json", json.dumps({"mode": run.eq_mode, "equations": eq_list}, ensure_ascii=False, indent=1))
    if assets.exists() and any(assets.iterdir()):
        run.images_dir.mkdir(parents=True, exist_ok=True)
        if final_assets.exists():
            shutil.rmtree(final_assets)
        shutil.move(str(assets), str(final_assets))


def _write_notes(run: Run, info: dict, state: dict, target: Path, page_text: dict[int, str], text: str, warnings: list[str]) -> tuple[list[str], int]:
    """The note, or with "split_chapters" and usable bookmarks one note per
    chapter plus an index note (output only, chapters.py), all sharing the
    pictures folder. Returns (files written, chapters)."""
    options = run.options
    title = note_title(info.get("title") or "", run.src.stem)
    fields = {"title": title, "source": run.src.name, "pages": f"{run.first}-{run.end}" if run.ranged else run.total, "converted": date.today().isoformat(), "engine": f"Markmill, Docling {DOCLING_VERSION}", "ocr_engine": state.get("hq_engine") if state.get("hq_pages") else None}
    parts = split_chapters(info.get("outline") or [], run.total) if options.get("split_chapters") else []
    if parts and run.ranged:
        parts = clip_chapters(parts, run.first, run.end)
    if not parts:
        write_text(target, render_frontmatter(options, fields, ["pdf"], warnings) + text)
        return [str(target)], 0
    outputs, names, spans = [], [], []
    for i, part in enumerate(parts, 1):
        body = "\n\n".join(page_text[p].strip("\n") for p in range(part["first"], part["last"] + 1) if p in page_text and page_text[p].strip())
        note = unique_target(run.out_dir, chapter_note_name(target.stem, i, len(parts), part["title"]))
        pages = part["first"] if part["first"] == part["last"] else f"{part['first']}-{part['last']}"
        head = render_frontmatter(options, {**fields, "title": part["title"], "pages": pages, "book": title}, ["pdf"], warnings)
        write_text(note, head + (body + "\n" if body else ""))
        names.append(note.stem)
        spans.append((part["first"], part["last"]))
        outputs.append(str(note))
    head = render_frontmatter(options, fields, ["pdf"], warnings)
    write_text(target, head + chapter_index(title, names, [c["title"] for c in parts], spans))
    return [str(target), *outputs], len(parts)


def _equation_report(report: dict, run: Run, state: dict, eq_list: list[dict]) -> None:
    """Equations detected = pictures produced (no silent loss)."""
    report["equation_mode"] = run.eq_mode
    report["equations_detected"] = len(eq_list)
    report["equation_images"] = sum(1 for e in eq_list if e.get("cut"))
    if report["equation_images"] < report["equations_detected"]:
        report.setdefault("warnings", []).append(f"{report['equations_detected'] - report['equation_images']} of {report['equations_detected']} equation picture(s) could not be cut from the PDF.")
    if run.eq_mode == "image" or not eq_list:
        return
    report["equation_reader"] = "PP-FormulaNet+ M" if run.reader else "Docling"
    if run.reader:
        report["equations_read"] = sum(1 for e in eq_list if e.get("reader"))
        if state.get("formula_reader_error"):
            report.setdefault("warnings", []).append(f"The equation reader failed ({state['formula_reader_error']}): the equations are shown as pictures.")
        elif report["equations_read"] < report["equation_images"]:
            report.setdefault("warnings", []).append(f"{report['equation_images'] - report['equations_read']} of {report['equation_images']} equation(s) could not be read: shown as pictures.")


def convert_epub(engine: Engine, job: dict) -> None:
    """An EPUB book with Docling's EPUB backend: its
    chapters in reading order become one note, with the same picture, link,
    name and clean-up settings as a PDF. No OCR, no model: page ranges, OCR
    and equation settings do not apply (the report says so when set)."""
    from docling.datamodel.backend_options import EpubBackendOptions
    from docling.datamodel.base_models import InputFormat
    from docling.document_converter import DocumentConverter, EpubFormatOption
    from docling_core.types.doc import ImageRefMode, PictureItem

    t0 = time.perf_counter()
    src = Path(job["input"])
    out_dir = Path(job["output_dir"])
    work = Path(job["work_dir"])
    options = job.get("options", {})
    images_dir = Path(options["images_dir"]) if options.get("images_dir") else out_dir
    images = bool(options.get("images", True))
    shutil.rmtree(work, ignore_errors=True)  # nothing to resume: a book takes seconds
    work.mkdir(parents=True, exist_ok=True)
    engine.progress("convert", 0, 1, "Reading the book")
    try:
        info = epub.book_info(src)
    except ValueError as exc:
        raise ValueError(f"This EPUB cannot be read: {exc}.") from exc
    size = epub.archive_size(src)
    warnings: list[str] = []
    if info["missing"]:
        warnings.append(f"{info['missing']} chapter(s) listed in the book are missing from the file: the note lacks them.")
    fetch = images and epub.within_limits(size)
    if images and not fetch:
        warnings.append(f"The book is too large to extract its pictures ({size['total'] / 1024**3:.1f} GB, {size['members']} files): the note has the text only.")
    engine.checkpoint()
    backend = EpubBackendOptions(fetch_images=fetch, enable_local_fetch=fetch, max_total_bytes=epub.MAX_TOTAL_BYTES, max_file_bytes=epub.MAX_FILE_BYTES, max_member_count=epub.MAX_MEMBERS)
    converter = DocumentConverter(allowed_formats=[InputFormat.EPUB], format_options={InputFormat.EPUB: EpubFormatOption(backend_options=backend)})
    doc = converter.convert(src).document
    engine.checkpoint()
    _drop_alt_captions(doc, epub.alt_texts(src))

    folder = f"{safe_stem(src.stem)} images"
    assets = work / "assets"
    saved = unreadable = 0
    for item, _ in doc.iterate_items():
        if not isinstance(item, PictureItem):
            continue
        image = item.get_image(doc) if fetch else None
        if image is None or item.image is None:
            if fetch:
                unreadable += 1
            continue
        assets.mkdir(parents=True, exist_ok=True)
        saved += 1
        name = f"image{saved:04d}.png"
        if image.mode not in ("RGB", "RGBA", "L", "LA", "P"):
            image = image.convert("RGB")  # CMYK photographs cannot be written as PNG
        image.save(assets / name)
        item.image.uri = f"{quote(folder)}/{name}"
    if unreadable:
        warnings.append(f"{unreadable} picture(s) of the book could not be read (SVG drawings, most likely): left out of the note.")
    text = doc.export_to_markdown(image_mode=ImageRefMode.REFERENCED if saved else ImageRefMode.PLACEHOLDER).strip()
    text = re.sub(r"\n*<!-- image -->\n*", "\n\n", text).strip() if not saved else text

    out_dir.mkdir(parents=True, exist_ok=True)
    target = unique_target(out_dir, src.stem, also=images_dir)
    final_folder = f"{target.stem} images"
    if final_folder != folder:
        text = text.replace(f"{quote(folder)}/", f"{quote(final_folder)}/")
    text_fixes = {}
    if options.get("normalize_text", True) and text:
        text, text_fixes = normalize_text(text)
    page_text = {1: text}
    finalize_pictures(assets, page_text, quote(final_folder), target.stem)
    link_fmt, template, rel_folder, link_warning = _link_setup(options, out_dir, images_dir / final_folder)
    text = plain_picture_links(page_text[1], final_folder, template, rel_folder)
    if assets.exists() and any(assets.iterdir()):
        images_dir.mkdir(parents=True, exist_ok=True)
        shutil.move(str(assets), str(images_dir / final_folder))
    words = len(text.split())
    fields = {"title": info["title"] or src.stem, "author": info["creator"], "source": src.name, "converted": date.today().isoformat(), "engine": f"Markmill, Docling {DOCLING_VERSION}"}
    write_text(target, render_frontmatter(options, fields, ["epub"], warnings) + (text + "\n" if text else ""))
    if not words:
        warnings.append("No text was found in this book (pictures only, or a protected EPUB): the note is empty.")
    ignored = [label for key, label in (("pages", "page range"), ("split_chapters", "one note per chapter")) if options.get(key)]
    if ignored:
        warnings.append(f"Not used for an EPUB: {', '.join(ignored)}.")
    report = {"format": "epub", "chapters_in": info["chapters"], "words": words, "pictures": saved, "seconds": round(time.perf_counter() - t0, 1)}
    report["text_fixes"] = {k: v for k, v in text_fixes.items() if v and k != "kept"}
    _link_report(report, link_fmt, link_warning)
    if warnings:
        report["warnings"] = report.get("warnings", []) + warnings
    engine.progress("convert", 1, 1, "Book written")
    shutil.rmtree(work, ignore_errors=True)
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": [str(target)], "report": report})


PICTURE_PREFIX_MAX = 40


def _drop_alt_captions(doc, alts: set[str]) -> None:
    """Docling's HTML reader makes a picture's alt text its caption when it
    has none: text the book's reader never sees. Google Books EPUBs fill it
    with placeholders ("[merged small][ocr errors]…": 3,374 words added to
    Hvorslev, 1951). Real captions (<figcaption>, text around) stay."""
    from docling_core.types.doc import PictureItem

    drop = []
    for item, _ in doc.iterate_items():
        if not isinstance(item, PictureItem) or not item.captions:
            continue
        keep = []
        for ref in item.captions:
            caption = ref.resolve(doc)
            if " ".join(getattr(caption, "text", "").split()) in alts:
                drop.append(caption)
            else:
                keep.append(ref)
        item.captions = keep
    if drop:
        doc.delete_items(node_items=drop)


def _link_setup(options: dict, out_dir: Path, pictures: Path) -> tuple[str, str, str, str | None]:
    """The chosen link format, its template, the pictures folder relative to
    the notes (for {path}), and why a custom template was refused (or None)."""
    fmt = options.get("image_links") or "obsidian"
    custom = options.get("image_link_template")
    try:
        rel_folder = Path(os.path.relpath(pictures, out_dir)).as_posix()
    except ValueError:  # another drive (Windows): no relative path
        rel_folder = pictures.as_posix()
    return fmt, link_template(fmt, custom), rel_folder, template_error(custom) if fmt == "custom" else None


def _link_report(report: dict, fmt: str, warning: str | None) -> None:
    report["image_links"] = fmt if not warning else "obsidian"
    if warning:
        report.setdefault("warnings", []).append(f"The custom picture link template could not be used ({warning}): Obsidian links were written.")


def plain_picture_links(text: str, folder: str, template: str = LINK_FORMATS["markdown"], rel_folder: str | None = None, page: int | None = None) -> str:
    """The picture links of a page in the chosen format (output.LINK_FORMATS,
    or a custom template): by default by name alone, as Obsidian reads them,
    so the pictures folder can be moved anywhere in the vault (picture names
    are unique). The links used while converting are percent-encoded and
    point into the folder ("](Brown%2C%202017%20images/x.png)"); Obsidian
    decodes %20 but not %2C (2026-10-18), so names are written decoded.
    rel_folder: the pictures folder relative to the note, for {path}."""
    link = re.compile(r"!\[([^\]\n]*)\]\(" + re.escape(quote(folder) + "/") + r"([^\s]*?\.png)\)")

    def sub(m: re.Match) -> str:
        name = unquote(m.group(2))
        return picture_link(template, name, folder, m.group(1), f"{rel_folder}/{name}" if rel_folder else name, page)

    return link.sub(sub, text)


def finalize_pictures(assets: Path, page_text: dict[int, str], folder_q: str, stem: str) -> dict[str, str]:
    """Pictures named after their note, so that names stay unique in a whole
    vault (as in "<note> page0003-1.png"); identical
    pictures (a logo on every page: 250 of 1,840 in the 2026-10-07 batch) are
    kept once. Rewrites the links in page_text (folder_q: the quoted assets
    folder) and returns old name -> new name."""
    if not assets.exists():
        return {}
    prefix = stem[:PICTURE_PREFIX_MAX].rstrip(" .") or "note"
    seen: dict[str, str] = {}  # content hash -> kept name
    renames: dict[str, str] = {}
    for img in sorted(assets.glob("*.png")):
        digest = hashlib.sha1(img.read_bytes()).hexdigest()
        if digest in seen:
            renames[img.name] = seen[digest]
            img.unlink()
            continue
        new = img.name if img.name.startswith(f"{prefix} ") else f"{prefix} {img.name}"
        if new != img.name:
            os.replace(img, assets / new)
        seen[digest] = new
        renames[img.name] = new
    changed = {f"{folder_q}/{quote(old)}": f"{folder_q}/{quote(new)}" for old, new in renames.items() if old != new}
    if changed:
        pattern = re.compile("|".join(re.escape(k) for k in sorted(changed, key=len, reverse=True)))
        for p, t in page_text.items():
            page_text[p] = pattern.sub(lambda m: changed[m.group(0)], t)
    return renames


_PAGE_MARK = "<!--markmill-page:{}-->"
_PAGE_SPLIT = re.compile(r"<!--markmill-page:(\d+)-->\n(.*?)(?=<!--markmill-page:\d+-->|\Z)", re.S)


def _layer_repair(src: Path, page_text: dict[int, str], first: int, last: int) -> tuple[dict[int, str], int]:
    """layer_repair.py in a child process (pdfium is not thread-safe); unchanged text on any failure."""
    marked = "".join(f"{_PAGE_MARK.format(p)}\n{t}\n" for p, t in page_text.items())
    job = json.dumps({"pdf": str(src), "text": marked, "first": first, "last": last}, ensure_ascii=False).encode("utf-8")
    try:
        proc = subprocess.run([sys.executable, str(Path(__file__).with_name("layer_repair.py"))], input=job, capture_output=True, timeout=1800)
        out = json.loads(proc.stdout.decode("utf-8")) if proc.returncode == 0 else None
    except (subprocess.TimeoutExpired, ValueError):
        out = None
    if not out or not out.get("fixed"):
        return page_text, 0
    repaired = {int(m.group(1)): m.group(2) for m in _PAGE_SPLIT.finditer(out["text"])}
    if set(repaired) != set(page_text):  # page markers must come back intact
        return page_text, 0
    return repaired, int(out["fixed"])


_HTML_IMG = re.compile(r'<div[^>]*>\s*<img src="([^"]+)"[^>]*/?>\s*</div>|<img src="([^"]+)"[^>]*/?>')


def _write_furniture(pages_dir: Path, page: int, doc) -> None:
    """The page headers and footers Docling found on a page, kept with the
    page (checkpoint): repeated.py cuts their echoes out of the body."""
    from docling_core.types.doc import ContentLayer, DocItemLabel

    texts = [item.text for item, _ in doc.iterate_items(included_content_layers={ContentLayer.FURNITURE})
             if item.label in (DocItemLabel.PAGE_HEADER, DocItemLabel.PAGE_FOOTER) and getattr(item, "text", "")
             and item.prov and item.prov[0].page_no == page]
    if texts:
        write_json(pages_dir / f"{page:04d}.furniture.json", texts)


def _read_furniture(pages_dir: Path, first: int, end: int) -> dict[int, list[str]]:
    furniture = {}
    for p in range(first, end + 1):
        f = pages_dir / f"{p:04d}.furniture.json"
        if f.exists():  # none on a page converted before 2026-10-21 (resumed job)
            furniture[p] = json.loads(f.read_text(encoding="utf-8"))
    return furniture


def _release_gpu() -> None:
    """Drop the Docling pipelines and give their memory back before another model loads."""
    import gc

    _converters.clear()
    gc.collect()
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except ImportError:
        pass


def _report(state: dict, kinds: list[dict], words: int, images: bool, quality: str = "fast", hq_installed: bool = False) -> dict:
    """Quality report: counts in and out, and a warning for every gap."""
    counts = state.get("counts", {})
    total = len(kinds)
    by_kind: dict[str, int] = {}
    for k in kinds:
        by_kind[k["kind"]] = by_kind.get(k["kind"], 0) + 1
    decisions = state.get("layer_decisions", [])
    report = {
        "pages_in": total,
        "pages_out": counts.get("pages_with_content", 0),
        "words": words,
        "seconds": round(state["seconds"], 1),
        "page_kinds": by_kind,
        "ocr_layer_kept": sum(1 for d in decisions if d["kept"]),
        "ocr_layer_replaced": sum(1 for d in decisions if not d["kept"]),
        "ocr_layer_decisions": decisions,
        "pictures_saved": state.get("pictures_saved", 0),
        **counts,
    }
    warnings = []
    if words == 0 and total - by_kind.get("blank", 0) > 0:
        warnings.append("The output is empty although the PDF has pages with content.")
    if counts.get("empty_pages"):
        warnings.append(f"{len(counts['empty_pages'])} page(s) with content gave no text: {counts['empty_pages'][:20]}")
    if counts.get("formulas_empty"):
        warnings.append(f"{counts['formulas_empty']} equation(s) could not be transcribed.")
    if counts.get("formulas_looping"):
        warnings.append(f"{counts['formulas_looping']} equation(s) look garbled (repeated pattern): check them in the PDF.")
    hq_pages = state.get("hq_pages", [])
    report["hq_pages"] = len(hq_pages)
    if hq_pages:
        report["hq_engine"] = state.get("hq_engine")
    if state.get("hq_looping"):
        warnings.append(f"The high-quality OCR may have looped on {len(state['hq_looping'])} page(s) (a repeated pattern): check them: {state['hq_looping'][:20]}")
    if quality == "high" and not hq_installed and (by_kind.get("scanned") or any(not d["kept"] for d in decisions)):
        warnings.append("High-quality OCR was chosen for scanned pages, but its extension is not installed: they were read with the built-in OCR.")
    scanned_builtin = [k["page"] for k in kinds if k["kind"] == "scanned" and k["page"] not in hq_pages]
    if scanned_builtin:
        warnings.append(f"{len(scanned_builtin)} scanned page(s) were read with the built-in OCR: check them against the PDF.")
    sparse = [p for p in state.get("sparse_scans", []) if p not in hq_pages]
    if sparse:
        warnings.append(f"{len(sparse)} scanned page(s) gave almost no text (a picture, or text too small for the OCR): {sparse[:20]}")
    if state.get("hq_empty"):
        warnings.append(f"The high-quality OCR returned nothing for {len(state['hq_empty'])} page(s); the built-in OCR was kept for them: {state['hq_empty'][:20]}")
    replaced = [d["page"] for d in decisions if not d["kept"]]
    if replaced:
        warnings.append(f"{len(replaced)} page(s) had a doubtful OCR text layer, replaced by a new OCR: {replaced[:20]}")
    unread = [d["page"] for d in decisions if d["ocr_words"] < KEEP_LAYER_MIN_RECALL * d["layer_words"]]
    unchecked = len(unread) + state.get("layer_check_skipped", 0)
    if unchecked:
        warnings.append(f"The built-in OCR could not read {unchecked} page(s) with an old OCR text layer, so that layer was kept without being checked{f' (first: {unread[:10]})' if unread else ''}.")
    if images and counts.get("pictures", 0) > state.get("pictures_saved", 0):
        warnings.append(f"{counts['pictures'] - state.get('pictures_saved', 0)} of {counts['pictures']} picture(s) could not be saved.")
    report["warnings"] = warnings
    return report


_LOOP = re.compile(r"(.{12,}?)\1{3,}", re.S)


# Placeholder of an equation: page and rank (page * 1000 + n), unique in a
# document even across engine restarts (placeholders wait in the checkpoint
# until the equation reader has run).
_EQ_TOKEN = "MMEQ{:08d}"
_EQ_PLACE = re.compile(r"\$\$?MMEQ(\d{8})\$?\$")


def _top_left_box(doc, prov) -> tuple:
    h = doc.pages[prov.page_no].size.height
    b = prov.bbox.to_top_left_origin(page_height=h)
    return (b.l, b.t, b.r, b.b)


def _mark_equations(doc, page: int, assets: Path) -> list[dict]:
    """Replace the formulas of one page by placeholders before the export, and
    plan the pictures to cut (zones of one equation grouped, its number and a
    small margin included; the number's own text item is emptied)."""
    from docling_core.types.doc import DocItemLabel, GroupLabel, TextItem

    formulas, texts = [], []
    for item, _ in doc.iterate_items(page_no=page):
        if not getattr(item, "prov", None):
            continue
        if getattr(item, "label", None) == DocItemLabel.FORMULA:
            parent = item.parent.resolve(doc) if item.parent else None
            inline = getattr(parent, "label", None) == GroupLabel.INLINE
            formulas.append((item, _top_left_box(doc, item.prov[0]), inline))
        elif isinstance(item, TextItem) and len(item.text) <= 8:
            texts.append((len(texts), _top_left_box(doc, item.prov[0]), item.text, item))
    if not formulas:
        return []
    size = doc.pages[page].size
    out = []
    display = [i for i, f in enumerate(formulas) if not f[2]]
    groups = [[display[j] for j in g] for g in fx.group([formulas[i][1] for i in display])] + [[i] for i, f in enumerate(formulas) if f[2]]
    used_numbers: set[int] = set()
    for g in sorted(groups):
        items = [formulas[i][0] for i in g]
        box = fx.union([formulas[i][1] for i in g])
        number = None
        if not formulas[g[0]][2]:
            hit = fx.find_number(box, [(t[0], t[1], t[2]) for t in texts if t[0] not in used_numbers])
            if hit:
                idx, number = hit
                used_numbers.add(idx)
                box = fx.union([box, texts[idx][1]])
                texts[idx][3].text = ""  # now inside the picture (and the LaTeX's \tag)
                texts[idx][3].orig = ""
        latex = " ".join((it.text or "").strip() for it in items).strip()
        n = 1
        while (assets / f"eq-p{page:04d}-{n}.png").exists() or any(e["image"] == f"eq-p{page:04d}-{n}.png" for e in out):
            n += 1
        token = _EQ_TOKEN.format(page * 1000 + n)
        items[0].text = token
        for it in items[1:]:
            it.text, it.orig = "", ""
        out.append({"token": token, "page": page, "box": [round(v, 1) for v in fx.crop_box(box, size.width, size.height)], "number": number,
                    "image": f"eq-p{page:04d}-{n}.png", "path": str(assets / f"eq-p{page:04d}-{n}.png"), "latex": latex, "inline": formulas[g[0]][2], "orig": " ".join((it.orig or "") for it in items).strip()})
    return out


def _cut_equations(src: Path, equations: list[dict], kinds: list[dict]) -> None:
    """Cut the planned pictures in a child process (pdfium is not thread-safe); marks each as cut or not."""
    if equations:
        Path(equations[0]["path"]).parent.mkdir(parents=True, exist_ok=True)
    job = {"pdf": str(src), "dpi": EQ_DPI, "items": [{"page": e["page"], "box": e["box"], "out": e["path"]} for e in equations]}
    try:
        proc = subprocess.run([sys.executable, str(Path(__file__).with_name("crop.py"))], input=json.dumps(job), capture_output=True, encoding="utf-8", timeout=600)
        saved = set(json.loads(proc.stdout).get("saved", [])) if proc.returncode == 0 else set()
    except (subprocess.TimeoutExpired, ValueError):
        saved = set()
    for e in equations:
        e["cut"] = e["path"] in saved


def _place_equations(md: str, equations: list[dict], mode: str, folder: str) -> str:
    by_token = {e["token"][4:]: e for e in equations}

    def sub(m: re.Match) -> str:
        e = by_token.get(m.group(1))
        if e is None:
            return m.group(0)
        latex = e["latex"]
        if latex.startswith("MMEQ"):
            latex = ""  # the model did not run: the item kept only its placeholder
        if latex and e["number"] and "\\tag" not in latex:
            latex = f"{latex} \\tag{{{e['number']}}}"
        image = f"{quote(folder)}/{e['image']}" if e.get("cut") else None
        if image is None and not latex:
            return f"*[Equation{' (' + e['number'] + ')' if e['number'] else ''}: could not be cut from page {e['page']}; see the PDF]*"
        return fx.render(mode, image, fx.alt_text(e["number"], e["page"]), latex, inline=e["inline"])

    return _EQ_PLACE.sub(sub, md)


def _count(doc, state: dict, page: int, kind: str, latex: bool = True) -> None:
    """Input/output counters of one page for the quality report (no silent failure).

    A page with content that produced no item, formulas detected vs
    transcribed (empty, or looping: a chunk of 12+ characters repeated 4+
    times), tables and pictures detected.
    """
    from docling_core.types.doc import DocItemLabel, PictureItem, TableItem

    c = state.setdefault("counts", {"pages_with_content": 0, "empty_pages": [], "formulas": 0, "formulas_empty": 0, "formulas_looping": 0, "tables": 0, "pictures": 0})
    seen = False
    for item, _ in doc.iterate_items(page_no=page):
        seen = True
        if isinstance(item, TableItem):
            c["tables"] += 1
        elif isinstance(item, PictureItem):
            c["pictures"] += 1
        elif getattr(item, "label", None) == DocItemLabel.FORMULA:
            c["formulas"] += 1
            text = (item.text or "").replace(" ", "")
            if not latex:
                continue  # pictures only: no transcription to check
            if not text:
                c["formulas_empty"] += 1
            elif _LOOP.search(text):
                c["formulas_looping"] += 1
    if seen:
        c["pages_with_content"] += 1
    elif kind != "blank":
        c["empty_pages"].append(page)


def handle(engine: Engine, job: dict) -> None:
    action = job.get("action")
    if action == "prepare":
        prepare(engine, job)
    elif action == "convert":
        convert(engine, job)
    else:
        raise ValueError(f"Unknown action {action!r}")


if __name__ == "__main__":
    Engine(handle).run()
