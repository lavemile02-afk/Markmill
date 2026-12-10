"""Audio and video to Markdown engine (Cohere Transcribe), driven by the app over stdio.

Jobs ({"type": "start", "job": {...}}):
  {"id", "action": "prepare", "models_dir"}
      Download the speech model (the voice detector ships with silero-vad).
  {"id", "action": "convert", "input", "output_dir", "work_dir", "models_dir",
   "options": {"language": "fr", "timestamps": true, "srt": false, "frontmatter": true}}
      Transcribe one audio or video file in windows of about 10 minutes, cut
      in the quietest second near each boundary. After each window: progress,
      a preview and a checkpoint (segments so far, in work_dir). A stopped job
      resumes at its last finished window. Outputs are written atomically.

Engine: Cohere Transcribe 2 (2B, Apache-2.0, since 2026-12-09) through
transformers' own classes (no remote code), on segments of at most 20 s found
by silero VAD. The language is given by the user: 14 languages. NVIDIA GPU in
bfloat16 (float16 before Ampere), else the CPU in float32. Its predecessor,
Cohere Transcribe 03-2026, was chosen on 2026-10-12 as the best of six models
on a corrected 62-min French course.

Weights: the official repository (ungated), pinned to one revision and checked
against its SHA-256 before use.
"""

from __future__ import annotations

import json
import os
import shutil
import sys
import time
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
os.environ.setdefault("DO_NOT_TRACK", "1")

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sdk"))
from markmill_engine import Engine  # noqa: E402
from markmill_engine.files import sha256, write_json  # noqa: E402
from markmill_engine import speech  # noqa: E402

MODEL_NAME = "Cohere Transcribe 2"
REPO = "CohereLabs/cohere-transcribe-2.0"
REVISION = "48365bd792a8542f8a833ee468c261106a9dc80d"
WEIGHTS_SHA256 = "fa297096a0ca09110b7d21c89a8987ed5e8bfbd377809221dd45f0da11319e30"
# Never the repository's .py files; the processor needs alignment_tokenizer/ to load (fp8_scales is for FP8 serving only).
FILES = ["config.json", "generation_config.json", "processor_config.json", "special_tokens_map.json", "tokenizer.json",
         "tokenizer_config.json", "chat_template.jinja", "model.safetensors",
         "alignment_tokenizer/tokenizer.json", "alignment_tokenizer/tokenizer_config.json"]
FOLDER = "cohere-transcribe-2.0"
OLD_FOLDER = "cohere-transcribe-03-2026"  # the previous model, deleted once this one is ready
LANGUAGES = ("ar", "de", "el", "en", "es", "fr", "it", "ja", "ko", "nl", "pl", "pt", "vi", "zh")
RATE = speech.RATE
MAX_SEGMENT_S = 20  # the VAD cuts longer speech; the model takes up to 30 s
MAX_NEW_TOKENS = 256

_model = None


def _model_dir(engine: Engine, models_dir: str) -> Path:
    """The model's folder, downloaded and checked if missing. The download goes
    to "<name>.partial" and is renamed only when complete and verified."""
    final = Path(models_dir) / FOLDER
    if not final.exists():
        from huggingface_hub import snapshot_download

        partial = final.with_name(FOLDER + ".partial")
        partial.parent.mkdir(parents=True, exist_ok=True)
        engine.log("Downloading the speech model (about 4.3 GB)")
        snapshot_download(REPO, revision=REVISION, local_dir=partial, allow_patterns=FILES)
        if sha256(partial / "model.safetensors") != WEIGHTS_SHA256:
            shutil.rmtree(partial, ignore_errors=True)
            raise RuntimeError("The downloaded speech model is not the expected file (checksum mismatch); it was deleted. Try again later.")
        shutil.rmtree(partial / ".cache", ignore_errors=True)
        partial.rename(final)
    old = Path(models_dir) / OLD_FOLDER
    if old.exists():
        engine.log(f"Deleting the previous speech model ({old})")
        shutil.rmtree(old, ignore_errors=True)
    return final


def prepare(engine: Engine, job: dict) -> None:
    engine.progress("models", 0, 1, "Downloading the speech model")
    _model_dir(engine, job["models_dir"])
    engine.progress("models", 1, 1, "Models ready")
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": [], "report": {}})


def _load(engine: Engine, models_dir: str):
    """(processor, model, device, dtype, vad), loaded once per engine process."""
    global _model
    if _model is not None:
        return _model
    import torch
    from silero_vad import load_silero_vad
    from transformers import AutoProcessor, CohereAsrV2ForConditionalGeneration

    path = _model_dir(engine, models_dir)
    if torch.cuda.is_available():
        device = "cuda"
        dtype = torch.bfloat16 if torch.cuda.get_device_capability(0)[0] >= 8 else torch.float16
    else:
        device, dtype = "cpu", torch.float32  # bfloat16 is 15 times slower on the CPU (measured)
    processor = AutoProcessor.from_pretrained(path, trust_remote_code=False)
    model = CohereAsrV2ForConditionalGeneration.from_pretrained(path, dtype=dtype, trust_remote_code=False).to(device).eval()
    vad = load_silero_vad()
    engine.log(f"Speech model loaded ({device}, {str(dtype).removeprefix('torch.')})")
    _model = (processor, model, device, dtype, vad)
    return _model


def _speech_spans(vad, audio) -> list[tuple[int, int]]:
    """Speech segments (samples) of one window, at most MAX_SEGMENT_S long; same settings as onnx-asr's silero."""
    import torch
    from silero_vad import get_speech_timestamps

    spans = get_speech_timestamps(torch.from_numpy(audio), vad, sampling_rate=RATE, threshold=0.5, neg_threshold=0.35,
                                  min_speech_duration_ms=250, max_speech_duration_s=MAX_SEGMENT_S, min_silence_duration_ms=100, speech_pad_ms=30)
    return [(s["start"], s["end"]) for s in spans]


def _transcribe(loaded, clips: list, language: str) -> list[str]:
    import torch

    processor, model, device, dtype, _ = loaded
    # Clips at 16 kHz (the processor's default); the prompt asks for punctuation and a verbatim transcript.
    inputs = processor.apply_transcription_request(clips, language=language)
    inputs.pop("audio_chunk_index", None)  # long-audio chunking only: segments are at most 20 s
    inputs = {k: (v.to(device, dtype) if v.is_floating_point() else v.to(device)) for k, v in inputs.items()}
    with torch.inference_mode():
        out = model.generate(**inputs, max_new_tokens=MAX_NEW_TOKENS)
    return processor.decode(out, skip_special_tokens=True)


def convert(engine: Engine, job: dict) -> None:
    src = Path(job["input"])
    out_dir = Path(job["output_dir"])
    work = Path(job["work_dir"])
    work.mkdir(parents=True, exist_ok=True)
    options = job.get("options", {})
    language = options.get("language")
    if language not in LANGUAGES:
        raise ValueError(f"Choose the language of the recording: Cohere Transcribe needs it (one of {', '.join(LANGUAGES)}).")
    state_file = work / "state.json"
    state = json.loads(state_file.read_text(encoding="utf-8")) if state_file.exists() else {"window": 0, "segments": [], "seconds": 0.0}

    engine.progress("prepare", 0, 1, "Reading the audio")
    audio = speech.decode(src)
    duration = len(audio) / RATE
    windows = speech.windows(audio)
    # Meetings: who speaks when, before the speech model loads (speakers extension).
    turns = speech.speaker_turns(engine, job, state, state_file, work)
    loaded = _load(engine, job["models_dir"])
    batch = 16 if loaded[2] == "cuda" else 4
    if 0 < state["window"] < len(windows):
        engine.log(f"Resuming at {speech.clock(windows[state['window']][0] / RATE)}")

    total = round(duration)
    timestamps = bool(options.get("timestamps", True))
    for w in range(state["window"], len(windows)):
        a, b = windows[w]
        engine.progress("transcribe", round(a / RATE), total, f"{speech.clock(a / RATE)} of {speech.clock(duration)}")
        t = time.perf_counter()
        spans = speech.split_by_turns(_speech_spans(loaded[4], audio[a:b]), turns, a)
        new = []
        for i in range(0, len(spans), batch):
            part = spans[i:i + batch]
            texts = _transcribe(loaded, [audio[a + s:a + e] for s, e, _ in part], language)
            new += [[round((a + s) / RATE, 2), round((a + e) / RATE, 2), text, *([spk] if spk else [])] for (s, e, spk), text in zip(part, texts)]
            # The text appears as it comes, batch by batch (checkpoints stay per window).
            pos = a + part[-1][1]
            engine.send({"type": "preview", "job_id": engine.job_id, "text": speech.preview(state["segments"] + new, timestamps)})
            engine.progress("transcribe", round(pos / RATE), total, f"{speech.clock(pos / RATE)} of {speech.clock(duration)}")
        state = {**state, "window": w + 1, "segments": state["segments"] + new, "seconds": state["seconds"] + time.perf_counter() - t}
        write_json(state_file, state)
        engine.send({"type": "preview", "job_id": engine.job_id, "text": speech.preview(state["segments"], timestamps)})
        engine.progress("transcribe", round(b / RATE), total, f"{speech.clock(b / RATE)} of {speech.clock(duration)}")
        if w + 1 < len(windows):
            engine.checkpoint({"window": w + 1})

    segments = state["segments"]
    fm_warnings: list[str] = []
    note = speech.markdown(src, segments, duration, language, timestamps, bool(options.get("frontmatter", True)), MODEL_NAME, profile=options.get("frontmatter_profile"), warnings=fm_warnings)
    outputs = speech.write_outputs(out_dir, src.stem, note, segments, options)
    report, warnings = speech.base_report(segments, duration, state["seconds"])
    report.update({"language": language, "device": loaded[2], "warnings": warnings + fm_warnings})
    if turns is not None:
        report["speakers"] = len(speech.speakers_of(segments))
    shutil.rmtree(work, ignore_errors=True)
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": outputs, "report": report})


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
