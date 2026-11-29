"""Audio and video to Markdown engine (Parakeet TDT 0.6B v3), driven by the app over stdio.

Jobs ({"type": "start", "job": {...}}):
  {"id", "action": "prepare", "models_dir"}
      Download the speech model and the voice-activity model.
  {"id", "action": "convert", "input", "output_dir", "work_dir", "models_dir",
   "options": {"language": "fr" | "en" | "es" | "auto", "timestamps": true,
               "srt": false}}
      Transcribe one audio or video file in windows of about 10 minutes, cut
      in the quietest second near each boundary. After each window: progress,
      a preview and a checkpoint (segments so far, in work_dir). A stopped job
      resumes at its last finished window. Outputs (Markdown, optional SRT)
      are written atomically.

Engine (chosen 2026-10-05): NVIDIA Parakeet TDT 0.6B
v3 (CC-BY-4.0) through onnx-asr, with silero VAD; DirectML, else CPU. The
model picks the language itself, so a language guard flags the segments in
an unexpected language or script (no silent failure); the
optional second-opinion extension (audio-faster-whisper) re-reads them.
Audio is decoded with PyAV, whose wheels carry an LGPL build of FFmpeg.
"""

from __future__ import annotations

import json
import shutil
import sys
import time
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sdk"))
from markmill_engine import Engine  # noqa: E402
from markmill_engine.files import write_json  # noqa: E402
from markmill_engine.extension import run_extension  # noqa: E402
from markmill_engine import speech  # noqa: E402

MODEL = "nemo-parakeet-tdt-0.6b-v3"
MODEL_NAME = "Parakeet TDT 0.6B v3"
RATE = speech.RATE
PREVIEW_EVERY = 15  # segments (about 1.5 min of speech) between two previews

_model = None

# Frequent short words, to tell the language of a segment (language guard).
STOPWORDS = {
    "fr": set("le la les un une des du de et est que qui dans pour pas sur au aux ce cette il elle nous vous ils sont avec mais ou donc on se ne en".split()),
    "en": set("the a an and is are was were that this it of to in for on with as but not you we they he she be have has at by from or".split()),
    "es": set("el la los las un una unos y es que de en por para con no se lo como pero su sus al del este esta son está".split()),
    "de": set("der die das und ist nicht ein eine zu den mit von für auf sich dem des im es ich sie wir".split()),
}


def _fetch(models_dir: str, name: str, download) -> Path:
    """The model's folder inside Markmill's models folder, downloaded there if
    missing. onnx-asr treats an existing folder as complete (offline), so the
    download goes to "<name>.partial" and is renamed once finished: an
    interrupted download is started again, never loaded half-done."""
    final = Path(models_dir) / name
    if not final.exists():
        partial = final.with_name(name + ".partial")
        shutil.rmtree(partial, ignore_errors=True)
        partial.parent.mkdir(parents=True, exist_ok=True)
        download(partial)
        partial.rename(final)
    return final


def _speech_dir(models_dir: str) -> Path:
    import onnx_asr

    return _fetch(models_dir, "parakeet-tdt-0.6b-v3", lambda p: onnx_asr.load_model(MODEL, p, providers=["CPUExecutionProvider"]))


def _vad_dir(models_dir: str) -> Path:
    import onnx_asr

    return _fetch(models_dir, "silero-vad", lambda p: onnx_asr.load_vad("silero", p, providers=["CPUExecutionProvider"]))


def prepare(engine: Engine, job: dict) -> None:
    engine.progress("models", 0, 2, "Downloading the speech model")
    _speech_dir(job["models_dir"])
    engine.checkpoint()
    engine.progress("models", 1, 2, "Downloading the voice detection model")
    _vad_dir(job["models_dir"])
    engine.progress("models", 2, 2, "Models ready")
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": [], "report": {}})


def _load(engine: Engine, models_dir: str):
    """The model with VAD, on DirectML if it works here, else on the CPU."""
    global _model
    if _model is not None:
        return _model
    import onnx_asr

    model_path, vad_path = _speech_dir(models_dir), _vad_dir(models_dir)
    for providers in (["DmlExecutionProvider", "CPUExecutionProvider"], ["CPUExecutionProvider"]):
        try:
            model = onnx_asr.load_model(MODEL, model_path, providers=providers)
            vad = onnx_asr.load_vad("silero", vad_path, providers=["CPUExecutionProvider"])
            _model = model.with_vad(vad)
            engine.log(f"Speech model loaded ({providers[0]})")
            return _model
        except Exception as exc:  # noqa: BLE001 - fall back to the CPU
            engine.log(f"Could not use {providers[0]}: {exc}", "warning")
    raise RuntimeError("The speech model could not be loaded.")


def _dominant(segments: list[list]) -> str | None:
    """The language with the most frequent short words in the whole transcript."""
    hits = dict.fromkeys(STOPWORDS, 0)
    for seg in segments:
        text = seg[2]
        for w in text.split():
            w = w.strip(".,;:!?«»\"'()").lower()
            for lang, sw in STOPWORDS.items():
                hits[lang] += w in sw
    best = max(hits, key=hits.get)
    return best if hits[best] >= 20 else None


def _guard(text: str, language: str) -> str | None:
    """Why a segment looks off-language, or None. Flags, never rewrites."""
    letters = [c for c in text if c.isalpha()]
    if letters:
        foreign = sum(1 for c in letters if "LATIN" not in unicodedata.name(c, ""))
        if foreign >= 2 and foreign / len(letters) > 0.2:
            return "non-Latin script"
    if language not in STOPWORDS:
        return None
    words = [w.strip(".,;:!?«»\"'()").lower() for w in text.split()]
    if len(words) < 6:
        return None
    hits = {lang: sum(1 for w in words if w in sw) for lang, sw in STOPWORDS.items()}
    best = max(hits, key=hits.get)
    if best != language and hits[best] >= 3 and hits[language] <= hits[best] // 3:
        return f"looks like {best}"
    return None


LANGUAGE_NAMES = {"fr": "French", "en": "English", "es": "Spanish", "de": "German", "it": "Italian", "pt": "Portuguese", "nl": "Dutch", "uk": "Ukrainian", "ru": "Russian", "pl": "Polish"}


def _opinion_callout(o: dict) -> list[str]:
    """Both versions of a flagged passage, side by side: never a silent replacement."""
    lang = LANGUAGE_NAMES.get(o["language"], o["language"])
    second = o["text"] or "(no speech heard)"
    return [
        f"> [!note] Passage to check at {speech.clock(o['start'])} ({o['why']})",
        f"> Parakeet: {o['original']}",
        f"> Whisper, language detected: {lang} ({round(o['probability'] * 100)} %): {second}",
        "",
    ]


def _markdown(src: Path, segments: list[list], duration: float, language: str, timestamps: bool, with_frontmatter: bool = True, opinions: list[dict] | None = None, profile: dict | None = None, warnings: list[str] | None = None) -> str:
    extra = {"second_opinion": "faster-whisper large-v3"} if opinions is not None else None
    callouts = [(o["start"], _opinion_callout(o)) for o in opinions or []]
    return speech.markdown(src, segments, duration, language, timestamps, with_frontmatter, MODEL_NAME, extra, callouts, profile, warnings)

def convert(engine: Engine, job: dict) -> None:
    src = Path(job["input"])
    out_dir = Path(job["output_dir"])
    work = Path(job["work_dir"])
    work.mkdir(parents=True, exist_ok=True)
    options = job.get("options", {})
    language = options.get("language", "auto")
    state_file = work / "state.json"
    state = json.loads(state_file.read_text(encoding="utf-8")) if state_file.exists() else {"window": 0, "segments": [], "seconds": 0.0}

    engine.progress("prepare", 0, 1, "Reading the audio")
    audio = speech.decode(src)
    duration = len(audio) / RATE
    windows = speech.windows(audio)
    # Meetings: who speaks when, before the speech model loads (speakers extension).
    turns = speech.speaker_turns(engine, job, state, state_file, work)
    model = _load(engine, job["models_dir"])
    if 0 < state["window"] < len(windows):
        engine.log(f"Resuming at {speech.clock(windows[state['window']][0] / RATE)}")
    elif state["window"]:
        engine.log("Resuming after the transcription")  # stopped during the second opinion

    total = round(duration)
    timestamps = bool(options.get("timestamps", True))
    for w in range(state["window"], len(windows)):
        a, b = windows[w]
        engine.progress("transcribe", round(a / RATE), total, f"{speech.clock(a / RATE)} of {speech.clock(duration)}")
        t = time.perf_counter()
        new = []
        # With speakers: each speaker's piece of the window is transcribed apart, and named.
        for s, e, spk in speech.split_by_turns([(0, b - a)], turns, a):
            for seg in model.recognize(audio[a + s:a + e], sample_rate=RATE):
                new.append([round((a + s) / RATE + seg.start, 2), round((a + s) / RATE + seg.end, 2), seg.text.strip(), *([spk] if spk else [])])
                if len(new) % PREVIEW_EVERY != 0:
                    continue
                # the text appears as it comes (checkpoints stay per window)
                engine.send({"type": "preview", "job_id": engine.job_id, "text": speech.preview(state["segments"] + new, timestamps)})
                engine.progress("transcribe", round(new[-1][1]), total, f"{speech.clock(new[-1][1])} of {speech.clock(duration)}")
        state = {**state, "window": w + 1, "segments": state["segments"] + new, "seconds": state["seconds"] + time.perf_counter() - t}
        write_json(state_file, state)
        engine.send({"type": "preview", "job_id": engine.job_id, "text": speech.preview(state["segments"], timestamps)})
        engine.progress("transcribe", round(b / RATE), total, f"{speech.clock(b / RATE)} of {speech.clock(duration)}")
        if w + 1 < len(windows):
            engine.checkpoint({"window": w + 1})

    segments = state["segments"]
    if language == "auto":
        # "Detect": the guard checks against the transcript's main language.
        language = _dominant(segments) or "auto"
    # Second opinion on the flagged passages (author's decision, 2026-10-06):
    # an optional extension, run after Parakeet is released; language
    # detected per passage; both versions shown, the original kept.
    opinions = None
    ext = (job.get("extensions") or {}).get("audio-faster-whisper")
    flagged = [(s[0], s[1], s[2], why) for s in segments if s[2] and (why := _guard(s[2], language))]
    if ext and flagged:
        global _model
        _model = None
        import gc

        gc.collect()
        if "second_opinion" not in state:
            run_extension(engine, state, ext, {"action": "passages", "input": str(src), "passages": [{"start": s, "end": e} for s, e, _, _ in flagged], "work_dir": str(work / "second")})
            results = json.loads((work / "second" / "passages.json").read_text(encoding="utf-8"))
            state["second_opinion"] = [{**r, "original": t, "why": why} for r, (_, _, t, why) in zip(results, flagged)]
            write_json(state_file, state)
        opinions = state["second_opinion"]
    fm_warnings: list[str] = []
    note = _markdown(src, segments, duration, language, timestamps, bool(options.get("frontmatter", True)), opinions, options.get("frontmatter_profile"), fm_warnings)
    outputs = speech.write_outputs(out_dir, src.stem, note, segments, options)
    report = _report(segments, duration, state["seconds"], language, opinions)
    report["warnings"] += fm_warnings
    shutil.rmtree(work, ignore_errors=True)  # checkpoint and second-opinion files
    engine.send({"type": "result", "job_id": engine.job_id, "outputs": outputs, "report": report})


def _report(segments: list[list], duration: float, seconds: float, language: str, opinions: list[dict] | None = None) -> dict:
    """The speech engines' report, plus the passages the language guard flags."""
    report, warnings = speech.base_report(segments, duration, seconds)
    flagged = []
    for seg in segments:
        start, text = seg[0], seg[2]
        why = _guard(text, language)
        if why:
            flagged.append({"at": speech.clock(start), "why": why, "text": text[:80]})
    if opinions:
        for f, o in zip(flagged, opinions):
            f["second_opinion"] = {"language": o["language"], "probability": o["probability"], "text": o["text"][:120]}
    if flagged and opinions:
        other = sum(1 for o in opinions if o["language"] != language)
        warnings.append(f"{len(flagged)} passage(s) may be in another language or badly recognized: both versions are shown in the note ({other} heard by Whisper in another language than '{language}'; {', '.join(f['at'] for f in flagged[:10])}).")
    elif flagged:
        warnings.append(f"{len(flagged)} passage(s) may be in another language or badly recognized: check them ({', '.join(f['at'] for f in flagged[:10])}).")
    return {**report, "language_flags": flagged[:50], "warnings": warnings}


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
