# Writing a new tool

A tool (for example "EPUB to Markdown") is a Python engine plus a few lines in
the app. Read `docs/architecture.md` first.

## 1. The engine

Create `engines/<id>/` with:

- `manifest.json`:

  ```json
  {
    "id": "epub-example",
    "name": "EPUB engine (example)",
    "description": "One sentence shown in the app.",
    "license": { "code": "MIT", "models": "none" },
    "download_size_mb": 50,
    "entry": "engine.py"
  }
  ```

  Add `"requires": "nvidia-gpu"` if it cannot run without one, and
  `"extends": "<component id>"` for an extension.
- `pyproject.toml` with pinned dependencies, then `uv lock` and commit
  `uv.lock`. Check the licence of every dependency **and every model's
  weights** before adding it, and list them in `THIRD_PARTY_LICENSES.md`.
  On Windows, add `msvc-runtime` if anything loads PyTorch or ONNX Runtime.
- `engine.py`:

  ```python
  import sys
  from pathlib import Path

  sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sdk"))
  from markmill_engine import Engine
  from markmill_engine.output import frontmatter, unique_target


  def handle(engine: Engine, job: dict) -> None:
      if job["action"] == "prepare":
          ...  # download models into job["models_dir"], with engine.progress()
          engine.send({"type": "result", "job_id": engine.job_id, "outputs": [], "report": {}})
          return
      units = [...]  # chapters, pages, segments
      for i, unit in enumerate(units):
          if already_done(unit, job["work_dir"]):  # resume after a stop
              continue
          ...  # convert, then save the unit's result in job["work_dir"]
          engine.progress("convert", i + 1, len(units), f"{i + 1} of {len(units)}")
          engine.checkpoint({"done": i + 1})  # raises StopRequested if asked to stop
      target = unique_target(Path(job["output_dir"]), Path(job["input"]).stem)
      ...  # write target.with_suffix(".md.tmp") with newline="\n", then os.replace
      engine.send({"type": "result", "job_id": engine.job_id, "outputs": [str(target)], "report": {...}})


  if __name__ == "__main__":
      Engine(handle).run()
  ```

Rules:

- Never print to stdout yourself (the SDK protects the stream anyway).
- Save each unit before `engine.checkpoint()`: a stop or a crash must lose
  at most the unit in progress, and a restart must skip finished units.
- Never fail silently: count what went in and what came out, and report
  every gap (empty pages, skipped passages) in the `report`.
- Do not open the same PDF with pdfium from two threads (it is not thread-safe).

Try it without the app:

```
python engines/sdk/drive.py <env python> engines/<id>/engine.py job.json [--stop-after N]
```

## 2. The app

- `app/src/main/index.ts`: add an entry to `TOOLS` (id, name, accepted file
  extensions, component, extensions).
- `app/src/main/jobs.ts`: map the tool to its component (`COMPONENT`) and its
  settings to job options (`optionsFor`).
- `app/src/shared/types.ts` and `app/src/renderer/src/ToolPanel.tsx`: the
  tool's settings, if any.
- `app/src/main/estimate.ts`: a time estimate, if you can make one.

## 3. Tests

Pure functions get unit tests in `engines/tests/` (standard library only, no
model); run `python -m unittest discover -s engines/tests`. Never commit a
private or copyrighted document as a test file: generate small ones
(`docs/testing/fixtures/`).
