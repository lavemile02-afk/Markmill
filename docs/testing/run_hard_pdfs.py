"""Run the PDF engine on the hard PDF set and check its criterion.

Usage: python run_hard_pdfs.py ENGINE_PYTHON MODELS_DIR HARD_DIR OUT_DIR
(psutil needed, e.g. bench/.venv). For each file: a result or a clear error
message within the time limit, and no engine process left afterwards.
Prints one line per file and a summary table (Markdown).
"""

from __future__ import annotations

import json
import subprocess
import sys
import time
from pathlib import Path

import psutil

ROOT = Path(__file__).resolve().parents[2]
LIMIT_S = 900


def engines_alive() -> list[int]:
    found = []
    for p in psutil.process_iter(["name", "cmdline"]):
        try:
            if p.info["name"] and p.info["name"].lower().startswith("python") and any("engine.py" in a for a in p.info["cmdline"] or []):
                found.append(p.pid)
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            pass
    return found


def main() -> None:
    py, models, hard, out = sys.argv[1], sys.argv[2], Path(sys.argv[3]), Path(sys.argv[4])
    rows = []
    for pdf in sorted(hard.glob("*.pdf")):
        job = {"id": pdf.stem, "action": "convert", "input": str(pdf), "output_dir": str(out), "work_dir": str(out / "work" / pdf.stem), "models_dir": models, "options": {"quality": "fast", "equations": True, "images": True}}
        jf = out / f"{pdf.stem}.job.json"
        out.mkdir(parents=True, exist_ok=True)
        jf.write_text(json.dumps(job), encoding="utf-8")
        t = time.time()
        try:
            r = subprocess.run([sys.executable, str(ROOT / "engines/sdk/drive.py"), py, str(ROOT / "engines/pdf-docling/engine.py"), str(jf)], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=LIMIT_S)
            lines = [json.loads(line) for line in r.stdout.splitlines() if line.startswith("{")]
            final = next((m for m in reversed(lines) if m["type"] in ("result", "error")), None)
            if final is None:
                outcome, detail = "CRASH", (r.stderr.strip().splitlines() or ["no output"])[-1][:160]
            elif final["type"] == "result":
                rep = final["report"]
                outcome, detail = "converted", f"{rep.get('pages_in')} pages, {rep.get('words')} words; warnings: {rep.get('warnings')}"
            else:
                outcome, detail = "error", final["message"][:200]
        except subprocess.TimeoutExpired:
            outcome, detail = "HANG", f"no answer after {LIMIT_S} s"
        time.sleep(2)
        left = engines_alive()
        rows.append((pdf.name, outcome, round(time.time() - t), detail, left))
        print(f"{pdf.name:28} {outcome:10} {rows[-1][2]:>4}s  orphans={left}  {detail}", flush=True)
    print("\n| File | Outcome | Time (s) | Detail |\n|---|---|---|---|")
    for name, outcome, secs, detail, left in rows:
        print(f"| {name} | {outcome}{' + ORPHAN' if left else ''} | {secs} | {detail.replace('|', '/')} |")


if __name__ == "__main__":
    main()
