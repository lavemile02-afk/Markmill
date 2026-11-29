"""Run the production PDF engine (engines/pdf-docling) on a page set, one job per page.

Usage: python -m markmill_bench.engine_pages SET TAG [--option key=value ...]

The "Docling (hybrid)" side of the "Unlimited-OCR for all pages" question
(the exact path the app takes, through the stdio protocol),
with the environment and models the app installed in %LOCALAPPDATA%\\Markmill.
One engine process for the whole set (the app also reuses a running engine);
each page of the set must be a one-page PDF (digital_set.py makes them).
Outputs: private/hq_bench/out/TAG/<id>.md and _run.json (same format as the
hq_pages.py scripts, so hq_bench score reads them). Resumes like them.
Default options: quality "fast", no pictures, no frontmatter.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

from markmill_bench.corpus import PRIVATE_DIR

REPO = Path(__file__).resolve().parents[2]
APPDATA = Path(os.environ.get("LOCALAPPDATA", "")) / "Markmill"
BASE = PRIVATE_DIR / "hq_bench"


def engine_python() -> Path:
    return APPDATA / "envs" / "pdf-docling" / "Scripts" / "python.exe"


def main() -> None:
    set_name, tag, *rest = sys.argv[1:]
    options: dict = {"quality": "fast", "images": False, "frontmatter": False}
    for i, a in enumerate(rest):
        if a == "--option":
            k, v = rest[i + 1].split("=", 1)
            options[k] = json.loads(v) if v in ("true", "false") or v.lstrip("-").isdigit() else v
    pages = json.loads((BASE / set_name / "pages.json").read_text(encoding="utf-8"))
    out = BASE / "out" / tag
    out.mkdir(parents=True, exist_ok=True)
    prev = json.loads((out / "_run.json").read_text(encoding="utf-8")) if (out / "_run.json").exists() else {}
    done = {i for ps in prev.get("passes", []) for i in ps["ids"]}
    run = {"engine": "pdf-docling (app engine)", "options": options, "per_pass": 1, "load_s": 0, "passes": prev.get("passes", [])}
    tmp_out = out / "_engine_out"
    proc = subprocess.Popen([str(engine_python()), "-u", str(REPO / "engines" / "pdf-docling" / "engine.py")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8", errors="replace")
    try:
        for n, p in enumerate(pages):
            if p["id"] in done:
                continue
            if p.get("page", 1) != 1:
                sys.exit(f"{p['id']}: engine_pages needs one-page PDFs")
            shutil.rmtree(tmp_out, ignore_errors=True)
            job = {"id": f"bench-{n}", "action": "convert", "input": p["pdf"], "output_dir": str(tmp_out), "work_dir": str(out / "_work" / str(n)), "models_dir": str(APPDATA / "models" / "pdf-docling"), "options": options}
            t = time.time()
            proc.stdin.write(json.dumps({"type": "start", "job": job}) + "\n")
            proc.stdin.flush()
            result = None
            while line := proc.stdout.readline():
                msg = json.loads(line)
                if msg["type"] in ("result", "error", "stopped"):
                    result = msg
                    break
            if result is None:
                sys.exit("the engine exited")  # a recycle cannot happen: one page per job
            secs = time.time() - t
            text = Path(result["outputs"][0]).read_text(encoding="utf-8") if result["type"] == "result" else ""
            (out / f"{p['id']}.md").write_text(text, encoding="utf-8", newline="\n")
            run["passes"].append({"ids": [p["id"]], "seconds": round(secs, 1), "pages_out": 1, "status": result["type"]})
            run["total_s"] = round(sum(ps["seconds"] for ps in run["passes"]), 1)
            (out / "_run.json").write_text(json.dumps(run, indent=1), encoding="utf-8")
            print(f"[{n + 1}/{len(pages)}] {secs:.1f}s {result['type']}", flush=True)
    finally:
        proc.stdin.close()
        proc.wait(timeout=60)
        shutil.rmtree(tmp_out, ignore_errors=True)
        shutil.rmtree(out / "_work", ignore_errors=True)


if __name__ == "__main__":
    main()
