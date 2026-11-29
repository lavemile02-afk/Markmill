"""Speakers extension: who speaks when (pyannote Community-1), started by a speech engine.

Jobs ({"type": "start", "job": {...}}):
  {"id", "action": "prepare", "models_dir"}
      Download the pipeline (33 MB) and check every file's SHA-256.
  {"id", "action": "diarize", "input", "work_dir", "models_dir", "speakers": 3 | null}
      Find the speaker turns of one audio or video file (`speakers`: the number
      of people if the user gave it, else guessed). Writes work_dir/turns.json:
      [[start_s, end_s, "Speaker 1"], ...], non-overlapping ("exclusive"
      diarization), speakers numbered in order of first appearance. Resumes by
      reusing turns.json.

The speech engine (audio-cohere, audio-parakeet) runs this extension first,
in its own process, then transcribes each turn: never two models on the GPU.

Model (chosen 2026-10-13): pyannote
Community-1 (CC-BY-4.0) with pyannote.audio 4.0.7 (MIT). The official
repository is gated; the files come from an ungated copy pinned to one
revision. pyannote loads its checkpoints with pickle (weights_only=False), so
every file is checked against its SHA-256 before loading; the author compared
the two checkpoints with the official repository's on 2026-10-13: identical.

Privacy: pyannote.audio sends usage metrics to otel.pyannote.ai by default;
they are switched off here before any pyannote import.
"""

from __future__ import annotations

import os

os.environ["PYANNOTE_METRICS_ENABLED"] = "0"  # before any pyannote import (telemetry on by default)
os.environ["OTEL_SDK_DISABLED"] = "true"
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
os.environ.setdefault("DO_NOT_TRACK", "1")

import json  # noqa: E402
import shutil  # noqa: E402
import sys  # noqa: E402
from pathlib import Path  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sdk"))
from markmill_engine import Engine  # noqa: E402
from markmill_engine.files import sha256, write_json  # noqa: E402
from markmill_engine import speech  # noqa: E402

REPO = "pyannote-community/speaker-diarization-community-1"
REVISION = "8a527374977391da736e0daaef26855d949d9685"
FOLDER = "pyannote-community-1"
FILES = {
    "config.yaml": "5ce2bfa9a938dc132cec1172592d65173cbb8f444ea1e4133f10f9391de155be",
    "segmentation/pytorch_model.bin": "7ad24338d844fb95985486eb1a464e32d229f6d7a03c9abe60f978bacf3f816e",
    "embedding/pytorch_model.bin": "6f10ff60898a1d185fa22e1d11e0bfa8a92efec811f11bca48cb8cafebefd929",
    "plda/plda.npz": "9b77bcd840692710dd3496f62ecfeed8d8e5f002fd991b785079b244eab7d255",
    "plda/xvec_transform.npz": "325f1ce8e48f7e55e9c8aa47e05d2766b7c48c4b25b8de8dd751e7a4cc5fbe8f",
}
MAX_SPEAKERS = 20


def _bad_files(folder: Path) -> list[str]:
    return [name for name, digest in FILES.items() if not (folder / name).is_file() or sha256(folder / name) != digest]


def _model_dir(models_dir: str) -> Path:
    """The pipeline's folder, downloaded and checked if missing; checked again
    before every load (pickle files: a changed file is never loaded)."""
    final = Path(models_dir) / FOLDER
    if not final.exists():
        from huggingface_hub import snapshot_download

        partial = final.with_name(FOLDER + ".partial")
        shutil.rmtree(partial, ignore_errors=True)
        partial.parent.mkdir(parents=True, exist_ok=True)
        snapshot_download(REPO, revision=REVISION, local_dir=partial, allow_patterns=list(FILES))
        if _bad_files(partial):
            shutil.rmtree(partial, ignore_errors=True)
            raise RuntimeError("The downloaded speaker model is not the expected one (checksum mismatch); it was deleted. Try again later.")
        shutil.rmtree(partial / ".cache", ignore_errors=True)
        partial.rename(final)
    bad = _bad_files(final)
    if bad:
        raise RuntimeError(f"The speaker model files changed on disk ({', '.join(bad)}); reinstall the speakers extension.")
    return final


def prepare(engine: Engine, job: dict) -> None:
    engine.progress("models", 0, 1, "Downloading the speaker model")
    _model_dir(job["models_dir"])
    engine.progress("models", 1, 1, "Models ready")
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": [], "report": {}})


def relabel(turns: list[tuple[float, float, str]]) -> list[list]:
    """pyannote's labels (SPEAKER_03…) become "Speaker 1", "Speaker 2"… in order of first appearance."""
    names: dict[str, str] = {}
    out = []
    for start, end, label in sorted(turns):
        names.setdefault(label, f"Speaker {len(names) + 1}")
        out.append([round(start, 2), round(end, 2), names[label]])
    return out


def diarize(engine: Engine, job: dict) -> None:
    work = Path(job["work_dir"])
    work.mkdir(parents=True, exist_ok=True)
    out = work / "turns.json"
    speakers = job.get("speakers")
    if speakers is not None and not (isinstance(speakers, int) and 1 <= speakers <= MAX_SPEAKERS):
        raise ValueError(f"The number of speakers must be between 1 and {MAX_SPEAKERS}.")
    if not out.exists():
        import torch
        from pyannote.audio import Pipeline

        engine.progress("speakers", 0, 100, "Reading the audio")
        audio = speech.decode(Path(job["input"]))
        path = _model_dir(job["models_dir"])
        pipeline = Pipeline.from_pretrained(path)
        device = "cuda" if torch.cuda.is_available() else "cpu"
        pipeline.to(torch.device(device))
        engine.log(f"Speaker model loaded ({device})")
        last = [-1]

        def hook(step_name, step_artifact, file=None, total=None, completed=None):
            # pyannote reports each step (segmentation, embeddings…); progress on the whole job in %.
            if total and completed is not None:
                pct = int(100 * completed / total)
                if pct != last[0]:
                    last[0] = pct
                    engine.progress("speakers", pct, 100, f"Finding who speaks ({step_name})")

        kwargs = {"num_speakers": speakers} if speakers else {}
        result = pipeline({"waveform": torch.from_numpy(audio)[None], "sample_rate": speech.RATE}, hook=hook, **kwargs)
        turns = relabel([(s.start, s.end, label) for s, _, label in result.exclusive_speaker_diarization.itertracks(yield_label=True)])
        write_json(out, turns)
    turns = json.loads(out.read_text(encoding="utf-8"))
    engine.progress("speakers", 100, 100, "Speakers found")
    found = sorted({t[2] for t in turns}, key=lambda n: int(n.split()[-1]))
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": [str(out)], "report": {"speakers": len(found), "turns": len(turns), "asked": speakers}})


def handle(engine: Engine, job: dict) -> None:
    action = job.get("action")
    if action == "prepare":
        prepare(engine, job)
    elif action == "diarize":
        diarize(engine, job)
    else:
        raise ValueError(f"Unknown action {action!r}")


if __name__ == "__main__":
    Engine(handle).run()
