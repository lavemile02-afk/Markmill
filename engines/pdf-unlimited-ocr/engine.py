"""High-quality OCR extension, second engine: Unlimited-OCR (Baidu), over stdio.

Alternative to PaddleOCR-VL for scanned pages in "High quality" mode
Started by the PDF engine after Docling has released
the GPU; same contract as engines/pdf-paddleocr-vl:

Jobs ({"type": "start", "job": {...}}):
  {"id", "action": "prepare", "models_dir"}
  {"id", "action": "pages", "input", "pages": [3, 7, ...], "work_dir", "models_dir"}
      For each page: render it to PNG (never JPEG), parse it, write
      work_dir/NNNN.md and its pictures in work_dir/assets/, then a
      checkpoint. Pages already written are skipped (resume).

Model: baidu/Unlimited-OCR at a pinned revision (its code runs with
trust_remote_code: never follow a moving branch). Weights quantized to 4 bits
(NF4) at load, float16 compute: the model's code asks for bfloat16, which a
Turing GPU only emulates, and the full model (6.3 GB) does not fit in the
5.5 GB budget (benchmark: 25 s per page, 3 GB of VRAM).
One page per call: two-page passes were not faster (phase 1) and a page is
the unit of pause and timer.
"""

from __future__ import annotations

import re
import sys
import tempfile
import types
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sdk"))
from markmill_engine import Engine  # noqa: E402
from markmill_engine.files import write_text  # noqa: E402

MODEL = "baidu/Unlimited-OCR"
REVISION = "07dea832e22aefee32ad281d4b80551282e1c168"  # 2026-06-22 release
ENGINE_NAME = f"Unlimited-OCR (rev {REVISION[:7]}, NF4)"
RENDER_DPI = 200
MAX_TOKENS = 8192
_LOOP = re.compile(r"(.{12,}?)\1{3,}", re.S)
_TAG = re.compile(r"(?:<\|ref\|>(.*?)<\|/ref\|>)?<\|det\|>\s*([A-Za-z_][\w-]*)?\s*(\[[^\]]*\])?\s*<\|/det\|>", re.S)
_model = None


DROPPED_BLOCKS = {"header", "footer", "page_number", "aside_text"}


def clean(text: str, image=None, assets: Path | None = None, page: int = 0) -> tuple[str, int]:
    """Layout tags out; headings to Markdown; pictures cropped from the page.

    Blocks the model labels as running headers, footers, page numbers or
    margin text (journal names, "downloaded from" watermarks) are dropped, as
    in the benchmark's reference conventions.
    Boxes are in the model's 0-999 coordinates. Returns (markdown, pictures).
    """
    pieces, pos, n = [], 0, 0
    skip = False  # the block before the current tag is one to drop
    for m in _TAG.finditer(text):
        if not skip:
            pieces.append(text[pos : m.start()])
        label = (m.group(2) or m.group(1) or "").strip().lower()
        skip = label in DROPPED_BLOCKS
        if label == "image" and image is not None and assets is not None and m.group(3):
            try:
                x1, y1, x2, y2 = (float(v) for v in m.group(3).strip("[]").split(",")[:4])
                w, h = image.size
                crop = image.crop((int(x1 * w / 999), int(y1 * h / 999), int(x2 * w / 999), int(y2 * h / 999)))
                n += 1
                name = f"page{page:04d}-hq-{n}.png"
                assets.mkdir(parents=True, exist_ok=True)
                crop.save(assets / name)
                pieces.append(f"\n![Image](assets/{name})\n")
            except (ValueError, OSError):
                pieces.append("\n")
        else:
            pieces.append("\n## " if label in ("title", "sub_title", "section_header") else "\n")
        pos = m.end()
    if not skip:
        pieces.append(text[pos:])
    out = "".join(pieces).replace("<｜end▁of▁sentence｜>", "")
    return re.sub(r"\n{3,}", "\n\n", out).strip(), n


def _fp16_everywhere(module) -> None:
    """Make the model module's `torch` see float16 where it asks for bfloat16."""
    import torch

    real = module.torch
    proxy = types.SimpleNamespace(**{k: getattr(real, k) for k in dir(real) if not k.startswith("__")})
    proxy.bfloat16 = torch.float16
    real_autocast = real.autocast

    def autocast(device_type, dtype=None, **kw):
        return real_autocast(device_type, dtype=torch.float16 if dtype == torch.bfloat16 else dtype, **kw)

    proxy.autocast = autocast
    module.torch = proxy


def _load():
    global _model
    if _model is None:
        import torch
        from transformers import AutoModel, AutoTokenizer, BitsAndBytesConfig

        if not torch.cuda.is_available():
            raise RuntimeError("The Unlimited-OCR extension needs an NVIDIA graphics card.")
        q = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.float16, llm_int8_skip_modules=["sam_model", "vision_model", "projector"])
        tok = AutoTokenizer.from_pretrained(MODEL, revision=REVISION, trust_remote_code=True)
        model = AutoModel.from_pretrained(MODEL, revision=REVISION, trust_remote_code=True, use_safetensors=True, torch_dtype=torch.float16, quantization_config=q, device_map={"": 0}).eval()
        _fp16_everywhere(sys.modules[type(model).__module__])
        _model = (tok, model)
    return _model


def prepare(engine: Engine, job: dict) -> None:
    from huggingface_hub import snapshot_download

    engine.progress("models", 0, 1, "Downloading the Unlimited-OCR model")
    snapshot_download(MODEL, revision=REVISION)
    engine.progress("models", 1, 1, "Model ready")
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": [], "report": {"engine": ENGINE_NAME}})


def pages(engine: Engine, job: dict) -> None:
    import pypdfium2 as pdfium
    import torch

    work = Path(job["work_dir"])
    assets = work / "assets"
    work.mkdir(parents=True, exist_ok=True)
    todo = [p for p in job["pages"] if not (work / f"{p:04d}.md").exists()]
    total = len(job["pages"])
    done = total - len(todo)
    tok, model = _load()
    tmp = Path(tempfile.mkdtemp())
    empty, looping = [], []
    for p in todo:
        engine.progress("hq-ocr", done, total, f"High-quality OCR (Unlimited-OCR) of page {p}")
        doc = pdfium.PdfDocument(job["input"])
        try:
            image = doc[p - 1].render(scale=RENDER_DPI / 72).to_pil().convert("RGB")
        finally:
            doc.close()
        png = tmp / f"page-{p:04d}.png"
        image.save(png)
        with torch.no_grad():
            raw = model.infer(tok, prompt="<image>document parsing.", image_file=str(png), output_path=str(tmp), base_size=1024, image_size=1024, crop_mode=False, eval_mode=True, max_length=MAX_TOKENS, no_repeat_ngram_size=35, ngram_window=128)
        png.unlink(missing_ok=True)
        text, _ = clean(raw if isinstance(raw, str) else str(raw), image, assets, p)
        if not text:
            empty.append(p)
        elif _LOOP.search(text.replace(" ", "")):
            looping.append(p)
        write_text(work / f"{p:04d}.md", text)
        done += 1
        engine.progress("hq-ocr", done, total, f"{done} of {total} scanned pages")
        if done < total:
            engine.checkpoint({"done": done})
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": [str(work)], "report": {"pages": total, "empty_pages": empty, "looping_pages": looping, "engine": ENGINE_NAME}})


def handle(engine: Engine, job: dict) -> None:
    action = job.get("action")
    if action == "prepare":
        prepare(engine, job)
    elif action == "pages":
        pages(engine, job)
    else:
        raise ValueError(f"Unknown action {action!r}")


if __name__ == "__main__":
    Engine(handle).run()
