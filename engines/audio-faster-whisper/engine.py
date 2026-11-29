"""Whisper (faster-whisper), over stdio: second opinion on flagged audio passages, and dictation.

Started by the audio engine (engines/audio-parakeet) after Parakeet has been
released, for the passages its language guard flagged (author's decision,
2026-10-06): the language is DETECTED for each passage, never forced (a real
English passage forced to French would be ruined); the original text is
kept and both versions are shown, never a silent replacement. Whisper can
invent text on noise, so: no conditioning on the previous text, and the
voice-activity filter on.

Jobs ({"type": "start", "job": {...}}):
  {"id", "action": "prepare", "models_dir"}
  {"id", "action": "passages", "input", "passages": [{"start", "end"}, ...],
   "work_dir", "models_dir"}
      Writes work_dir/passages.json ([{start, end, language, probability,
      text}]) after each passage, then a checkpoint; done passages are
      skipped on resume.
  {"id", "action": "dictate", "input", "language" (or null: detected), "models_dir"}
      One short clip the user dictated in the review mode -> report["text"].
      The app keeps this engine running between clips, so the model loads once.
      Whisper large-v3-turbo (MIT), downloaded at the first use: chosen on the
      author's 12 sentences (2026-11-28).

faster-whisper (MIT) with Whisper large-v3 (MIT weights, CTranslate2
conversion by Systran). CUDA in float16 when an NVIDIA GPU is there, else the
CPU in int8.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sdk"))
from markmill_engine import Engine  # noqa: E402
from markmill_engine.files import write_json  # noqa: E402
from markmill_engine import speech  # noqa: E402

MODEL = "large-v3"
DICTATION_MODEL = "mobiuslabsgmbh/faster-whisper-large-v3-turbo"
DICTATION_REVISION = "0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf"
RATE = speech.RATE
PAD_S = 0.3  # context around each passage
_models: dict = {}


def _setup_env() -> None:
    # CTranslate2 loads cuBLAS/cuDNN by name: use the NVIDIA wheels of this env.
    nvidia = Path(sys.prefix) / "Lib" / "site-packages" / "nvidia"
    if nvidia.is_dir():
        dirs = [str(d) for d in nvidia.glob("*/bin")]
        os.environ["PATH"] = os.pathsep.join(dirs + [os.environ.get("PATH", "")])
        for d in dirs:
            os.add_dll_directory(d)


def _load(engine: Engine | None, models_dir: str, name: str = MODEL, revision: str | None = None):
    """A model, downloaded into Markmill's models folder (not the user's Hugging Face cache)."""
    if name not in _models:
        _setup_env()
        import ctranslate2
        from faster_whisper import WhisperModel

        if ctranslate2.get_cuda_device_count() > 0:
            device, compute = "cuda", "float16"
        else:
            device, compute = "cpu", "int8"
        _models[name] = WhisperModel(name, device=device, compute_type=compute, download_root=models_dir, revision=revision)
        if engine:
            engine.log(f"Whisper model {name} loaded ({device}, {compute})")
    return _models[name]


def prepare(engine: Engine, job: dict) -> None:
    engine.progress("models", 0, 1, "Downloading the second-opinion model")
    _load(engine, job["models_dir"])
    engine.progress("models", 1, 1, "Model ready")
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": [], "report": {}})


def passages(engine: Engine, job: dict) -> None:
    work = Path(job["work_dir"])
    work.mkdir(parents=True, exist_ok=True)
    out = work / "passages.json"
    results = json.loads(out.read_text(encoding="utf-8")) if out.exists() else []
    todo = job["passages"][len(results):]
    total = len(job["passages"])
    audio = speech.decode(Path(job["input"]))
    model = _load(engine, job["models_dir"])
    for p in todo:
        engine.progress("second-opinion", len(results), total, f"Second opinion on passage {len(results) + 1} of {total}")
        a = max(0, int((p["start"] - PAD_S) * RATE))
        b = min(len(audio), int((p["end"] + PAD_S) * RATE))
        segments, info = model.transcribe(
            audio[a:b],
            language=None,  # detected, never forced
            condition_on_previous_text=False,  # no carried-over hallucination
            vad_filter=True,  # no text invented on noise
            beam_size=5,
        )
        text = " ".join(s.text.strip() for s in segments if s.text.strip())
        results.append({"start": p["start"], "end": p["end"], "language": info.language, "probability": round(info.language_probability, 2), "text": text})
        write_json(out, results)
        engine.progress("second-opinion", len(results), total, f"{len(results)} of {total} passages")
        if len(results) < total:
            engine.checkpoint({"done": len(results)})
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": [str(out)], "report": {"passages": total, "empty": sum(1 for r in results if not r["text"])}})


def dictate(engine: Engine, job: dict) -> None:
    model = _load(engine, job["models_dir"], DICTATION_MODEL, DICTATION_REVISION)
    segments, _ = model.transcribe(
        speech.decode(Path(job["input"])),
        language=job.get("language") or None,
        condition_on_previous_text=False,
        vad_filter=True,  # no text invented on the silence around the sentence
    )
    text = " ".join(s.text.strip() for s in segments if s.text.strip())
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": [], "report": {"text": text}})


def handle(engine: Engine, job: dict) -> None:
    action = job.get("action")
    if action == "prepare":
        prepare(engine, job)
    elif action == "passages":
        passages(engine, job)
    elif action == "dictate":
        dictate(engine, job)
    else:
        raise ValueError(f"Unknown action {action!r}")


if __name__ == "__main__":
    Engine(handle).run()
