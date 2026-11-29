"""High-quality OCR extension for scanned PDF pages (PaddleOCR-VL 1.6), over stdio.

Started by the PDF engine (engines/pdf-docling) in "High quality" mode, after
Docling has released the GPU, for the scanned pages only (the
benchmark found it the best reader of scanned two-column pages). Also accepts "prepare" from the app's installer.

Jobs ({"type": "start", "job": {...}}):
  {"id", "action": "prepare", "models_dir"}
  {"id", "action": "pages", "input", "pages": [3, 7, ...], "work_dir", "models_dir"}
      For each page: render it (PNG, never JPEG: JPEG artifacts cost the OCR
      its spaces), recognize it, write work_dir/NNNN.md and its pictures in
      work_dir/assets/, then a checkpoint. Pages already written are skipped,
      so a stopped job resumes where it was.
  {"id", "action": "formulas", "items": [{"id", "image"}, ...], "work_dir", "models_dir"}
      Read the equation pictures cut by the PDF engine with PP-FormulaNet+ M,
      in batches; each batch is added to work_dir/formulas.json ({id: LaTeX})
      before a checkpoint, so a stopped job resumes with the next batch.
      Chosen by E13: on 80 equations with a reference,
      median edit distance 0.015 against 0.255 for Docling's formula model,
      no loop, 0.1 s per equation on an RTX 3090.

PaddleOCR-VL 1.6 and PP-FormulaNet+ M (Baidu): Apache-2.0 code and weights.
GPU only (NVIDIA).
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sdk"))
from markmill_engine import Engine  # noqa: E402
from markmill_engine.files import write_json, write_text  # noqa: E402

RENDER_DPI = 200
# The process grows by about 0.5 GB of RAM per page:
# a fresh process every few pages (the parent restarts it; finished pages are kept).
RECYCLE_EVERY_PAGES = 4
FORMULA_MODEL = "PP-FormulaNet_plus-M"
FORMULA_BATCH = 16
_pipeline = None
_formulas = None


def _setup_env(models_dir: str) -> None:
    # PaddlePaddle loads cuDNN/cuBLAS by name and expects a system CUDA:
    # point it at the NVIDIA wheels of this environment instead.
    nvidia = Path(sys.prefix) / "Lib" / "site-packages" / "nvidia"
    if nvidia.is_dir():
        os.environ["PATH"] = os.pathsep.join([str(d) for d in nvidia.glob("*/bin")] + [os.environ.get("PATH", "")])
    os.environ["PADDLE_PDX_CACHE_HOME"] = str(Path(models_dir))
    os.environ.setdefault("PADDLE_PDX_MODEL_SOURCE", "huggingface")
    os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")


def _load(models_dir: str):
    global _pipeline
    if _pipeline is None:
        _setup_env(models_dir)
        from paddleocr import PaddleOCRVL

        _pipeline = PaddleOCRVL(pipeline_version="v1.6", use_doc_orientation_classify=False, use_doc_unwarping=False)
    return _pipeline


def _load_formulas(models_dir: str):
    global _formulas
    if _formulas is None:
        _setup_env(models_dir)
        from paddleocr import FormulaRecognition

        _formulas = FormulaRecognition(model_name=FORMULA_MODEL, device="gpu")
    return _formulas


def prepare(engine: Engine, job: dict) -> None:
    engine.progress("models", 0, 2, "Downloading the high-quality OCR models")
    _load(job["models_dir"])
    engine.progress("models", 1, 2, "Downloading the equation reader")
    _load_formulas(job["models_dir"])
    engine.progress("models", 2, 2, "Models ready")
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": [], "report": {}})


def pages(engine: Engine, job: dict) -> None:
    import pypdfium2 as pdfium

    work = Path(job["work_dir"])
    (work / "assets").mkdir(parents=True, exist_ok=True)
    todo = [p for p in job["pages"] if not (work / f"{p:04d}.md").exists()]
    pipeline = _load(job["models_dir"])
    total = len(job["pages"])
    done = total - len(todo)
    this_process = 0
    for p in todo:
        engine.progress("hq-ocr", done, total, f"High-quality OCR of page {p}")
        png = work / f"page-{p:04d}.png"
        pdf = pdfium.PdfDocument(job["input"])
        try:
            pdf[p - 1].render(scale=RENDER_DPI / 72).to_pil().save(png)
        finally:
            pdf.close()
        parts = []
        for res in pipeline.predict(str(png)):
            md = res.markdown
            text = md.get("markdown_texts", "") if isinstance(md, dict) else str(md)
            for rel, img in (md.get("markdown_images") or {}).items():
                name = f"page{p:04d}-hq-{Path(rel).stem}.png"
                img.save(work / "assets" / name)
                text = text.replace(rel, f"assets/{name}")
            parts.append(text)
        png.unlink(missing_ok=True)
        text = "\n\n".join(t.strip() for t in parts if t.strip())
        write_text(work / f"{p:04d}.md", text)
        done += 1
        this_process += 1
        engine.progress("hq-ocr", done, total, f"{done} of {total} scanned pages")
        if done < total:
            engine.checkpoint({"done": done})
            if this_process >= RECYCLE_EVERY_PAGES:
                engine.recycle()
    empty = [p for p in job["pages"] if not (work / f"{p:04d}.md").read_text(encoding="utf-8").strip()]
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": [str(work)], "report": {"pages": total, "empty_pages": empty, "engine": "PaddleOCR-VL 1.6"}})


def formulas(engine: Engine, job: dict) -> None:
    import json

    work = Path(job["work_dir"])
    work.mkdir(parents=True, exist_ok=True)
    out_file = work / "formulas.json"
    done: dict[str, str] = json.loads(out_file.read_text(encoding="utf-8")) if out_file.exists() else {}
    items = [it for it in job["items"] if Path(it["image"]).exists()]
    todo = [it for it in items if it["id"] not in done]
    total = len(items)
    if todo:
        reader = _load_formulas(job["models_dir"])
    for k in range(0, len(todo), FORMULA_BATCH):
        batch = todo[k : k + FORMULA_BATCH]
        engine.progress("equations", total - len(todo) + k, total, f"Reading equations {total - len(todo) + k + 1}-{total - len(todo) + k + len(batch)} of {total}")
        for it, res in zip(batch, reader.predict(input=[it["image"] for it in batch], batch_size=FORMULA_BATCH)):
            done[it["id"]] = str(res["rec_formula"])
        write_json(out_file, done)
        engine.progress("equations", total - len(todo) + k + len(batch), total, f"{total - len(todo) + k + len(batch)} of {total} equations")
        if k + FORMULA_BATCH < len(todo):
            engine.checkpoint({"done": len(done)})
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": [str(out_file)], "report": {"equations": total, "read": len(done), "engine": FORMULA_MODEL}})


def handle(engine: Engine, job: dict) -> None:
    action = job.get("action")
    if action == "prepare":
        prepare(engine, job)
    elif action == "pages":
        pages(engine, job)
    elif action == "formulas":
        formulas(engine, job)
    else:
        raise ValueError(f"Unknown action {action!r}")


if __name__ == "__main__":
    Engine(handle).run()
