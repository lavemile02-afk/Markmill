"""Drive an engine from the command line (development and tests).

Usage: python drive.py ENGINE_PYTHON ENGINE_SCRIPT JOB_JSON [--stop-after N]

Starts the engine, sends {"type": "start", "job": JOB}, prints every message
and exits with 0 on "result", 2 on "stopped", 1 on "error". With
--stop-after N, asks the engine to stop at the next checkpoint once N
progress messages have arrived (to test stop and resume).
"""

import json
import subprocess
import sys


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    python, script, job_file, *rest = sys.argv[1:]
    stop_after = int(rest[rest.index("--stop-after") + 1]) if "--stop-after" in rest else None
    job = json.loads(open(job_file, encoding="utf-8").read())
    proc = subprocess.Popen([python, "-u", script], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8", errors="replace")
    proc.stdin.write(json.dumps({"type": "start", "job": job}) + "\n")
    proc.stdin.flush()
    seen = 0
    code = 1
    while line := proc.stdout.readline():  # proc changes when the engine recycles
        msg = json.loads(line)
        if msg["type"] == "preview":
            msg = {**msg, "text": msg["text"][:80] + "..."}
        line_out = json.dumps(msg, ensure_ascii=False)
        print(line_out if msg["type"] in ("result", "error") else line_out[:300], flush=True)
        if msg["type"] == "progress":
            seen += 1
            if stop_after is not None and seen == stop_after:
                proc.stdin.write(json.dumps({"type": "stop", "mode": "after_unit"}) + "\n")
                proc.stdin.flush()
        if msg["type"] == "recycle":
            # Like the app: start a fresh engine, which resumes the job.
            proc.wait(timeout=60)
            proc = subprocess.Popen([python, "-u", script], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8", errors="replace")
            proc.stdin.write(json.dumps({"type": "start", "job": job}) + "\n")
            proc.stdin.flush()
            continue
        if msg["type"] in ("result", "error", "stopped"):
            code = {"result": 0, "stopped": 2, "error": 1}[msg["type"]]
            break
    else:
        # The engine closed its output without a final message: say how it ended.
        proc.wait(timeout=30)
        print(json.dumps({"type": "engine_exit", "returncode": proc.returncode}), flush=True)
    proc.stdin.close()  # the engine exits when stdin closes
    proc.wait(timeout=30)
    sys.exit(code)


if __name__ == "__main__":
    main()
