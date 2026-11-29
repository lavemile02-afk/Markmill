"""Fail loudly when a Docling workaround of the app's PDF engine stops applying.

Run after every Docling upgrade, with the engine's environment (no model is
loaded, no GPU work):
    engines/pdf-docling/.venv/Scripts/python.exe bench/scripts/check_docling.py
Exit code 1 if Docling changed in a way that makes a workaround of
engines/pdf-docling/engine.py (_formula_settings) silently ineffective:
1. formula token clamp: Docling hard-codes max_new_tokens=2048 per formula;
2. float16 formulas in "fast" quality (checked on a CUDA computer only).
"""

import importlib.metadata
import importlib.util
import inspect
import sys
from pathlib import Path

import torch
from PIL import Image
from docling.datamodel.pipeline_options import PdfPipelineOptions
from docling.models.stages.code_formula import code_formula_vlm_model as cfm

spec = importlib.util.spec_from_file_location("pdf_engine", Path(__file__).resolve().parents[2] / "engines" / "pdf-docling" / "engine.py")
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)

problems = []
if "max_new_tokens=2048" not in inspect.getsource(cfm):
    problems.append("max_new_tokens=2048 is no longer hard-coded: check whether the model spec setting now works and drop the clamp")

opts = PdfPipelineOptions(do_formula_enrichment=True)
engine._formula_settings(opts, "fast")
request = cfm.VlmEngineInput(prompt="x", temperature=0.0, max_new_tokens=2048, extra_generation_config={}, image=Image.new("RGB", (8, 8)))
if request.max_new_tokens != 512:
    problems.append(f"token clamp not applied (got {request.max_new_tokens})")
if torch.cuda.is_available():
    dtypes = {v.extra_config.get("torch_dtype") for v in opts.code_formula_options.model_spec.engine_overrides.values()}
    if dtypes != {"float16"}:
        problems.append(f"formula dtype override not applied (got {dtypes})")

print(f"docling {importlib.metadata.version('docling')}: {'PROBLEMS' if problems else 'OK'}")
for problem in problems:
    print(" -", problem)
sys.exit(1 if problems else 0)
