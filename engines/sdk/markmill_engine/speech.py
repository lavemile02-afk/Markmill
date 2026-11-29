"""What the speech engines share (audio-cohere, audio-parakeet): decoding,
windows for checkpoints, paragraphs, the Markdown note, SRT, atomic writes.

The note format is read back by the app's review mode (app/src/shared/
transcript.ts): frontmatter, a title, then one line per paragraph
("`mm:ss` text", or the text alone without timestamps) separated by blank
lines, and callouts ("> …") under the paragraph they belong to.
"""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

from markmill_engine.files import write_json, write_text
from markmill_engine.output import render_frontmatter, unique_target

RATE = 16_000
WINDOW_S = 600  # one checkpoint per ~10 minutes of audio
SNAP_S = 15  # look this far around a window boundary for silence
PARAGRAPH_GAP_S = 2.0
PARAGRAPH_MAX_S = 90.0


def decode(path: Path):
    """The audio track as 16 kHz mono float32 samples (PyAV, LGPL FFmpeg)."""
    import av
    import numpy as np

    try:
        container = av.open(str(path))
    except av.error.FFmpegError as exc:
        raise ValueError(f"This file cannot be read as audio or video ({exc}).") from exc
    with container:
        stream = next((s for s in container.streams if s.type == "audio"), None)
        if stream is None:
            raise ValueError("This file has no audio track.")
        resampler = av.AudioResampler(format="flt", layout="mono", rate=RATE)
        chunks = []
        for frame in container.decode(stream):
            for out in resampler.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
        for out in resampler.resample(None):
            chunks.append(out.to_ndarray().reshape(-1))
    if not chunks:
        raise ValueError("The audio track is empty.")
    return np.concatenate(chunks).astype(np.float32)


def windows(audio) -> list[tuple[int, int]]:
    """Cut the audio into ~WINDOW_S windows, each cut in the quietest second near the boundary."""
    import numpy as np

    n = len(audio)
    cuts = [0]
    step = WINDOW_S * RATE
    pos = step
    while pos < n - step // 4:
        lo, hi = max(cuts[-1] + RATE, pos - SNAP_S * RATE), min(n - RATE, pos + SNAP_S * RATE)
        frame = RATE // 2
        best, best_rms = pos, float("inf")
        for s in range(lo, hi - frame, frame // 2):
            rms = float(np.sqrt(np.mean(audio[s : s + frame] ** 2)))
            if rms < best_rms:
                best, best_rms = s + frame // 2, rms
        cuts.append(best)
        pos = best + step
    cuts.append(n)
    return list(zip(cuts[:-1], cuts[1:]))


def clock(seconds: float, srt: bool = False) -> str:
    ms = int(round(seconds * 1000))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    if srt:
        return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def _speaker(seg: list) -> str | None:
    """A segment is [start, end, text], or [start, end, text, speaker] with the speakers extension."""
    return seg[3] if len(seg) > 3 else None


def paragraph_turns(segments: list[list]) -> list[tuple[float, float, str, str | None]]:
    """Paragraphs: segments joined until a pause, a long paragraph, or another speaker."""
    paras: list[tuple[float, float, list[str], str | None]] = []
    for seg in segments:
        start, end, text, spk = seg[0], seg[1], seg[2], _speaker(seg)
        if not text:
            continue
        if paras and paras[-1][3] == spk and start - paras[-1][1] < PARAGRAPH_GAP_S and end - paras[-1][0] < PARAGRAPH_MAX_S:
            paras[-1] = (paras[-1][0], end, paras[-1][2] + [text], spk)
        else:
            paras.append((start, end, [text], spk))
    return [(s, e, " ".join(t), spk) for s, e, t, spk in paras]


def split_by_turns(spans: list[tuple[int, int]], turns: list[list] | None, offset: int) -> list[tuple[int, int, str | None]]:
    """Speech spans (samples, relative to `offset`) cut at speaker changes, each
    piece named after the speaker turn that covers its middle (else the nearest
    turn): no audio is dropped, a piece never mixes two speakers."""
    if not turns:
        return [(s, e, None) for s, e in spans]
    bounds = sorted({t[0] for t in turns} | {t[1] for t in turns})
    out: list[tuple[int, int, str | None]] = []
    for s, e in spans:
        a, b = (offset + s) / RATE, (offset + e) / RATE
        cuts = [a] + [x for x in bounds if a < x < b] + [b]
        for x, y in zip(cuts[:-1], cuts[1:]):
            if y - x < 0.05:
                continue
            mid = (x + y) / 2
            spk = next((t[2] for t in turns if t[0] <= mid < t[1]), None)
            if spk is None:
                spk = min(turns, key=lambda t: min(abs(t[0] - mid), abs(t[1] - mid)))[2]
            piece = (round(x * RATE) - offset, round(y * RATE) - offset, spk)
            if out and out[-1][2] == spk and out[-1][1] == piece[0]:
                out[-1] = (out[-1][0], piece[1], spk)  # same speaker on both sides of a cut: one piece
            else:
                out.append(piece)
    return out


def speaker_turns(engine, job: dict, state: dict, state_file: Path, work: Path) -> list[list] | None:
    """With "speakers" in the options ("auto" or a number above 1): the speaker
    turns, found by the speakers extension (its own process, before the speech
    model loads: never two models on the GPU) and kept in the checkpoint."""
    asked = (job.get("options") or {}).get("speakers")
    if asked in (None, "", 1, "1"):
        return None
    ext = (job.get("extensions") or {}).get("audio-diarization")
    if not ext:
        raise ValueError("Several speakers were asked for, but the speakers extension is not installed: install it, or choose one speaker.")
    if "turns" not in state:
        from markmill_engine.extension import run_extension

        run_extension(engine, state, ext, {"action": "diarize", "input": job["input"], "work_dir": str(work / "speakers"), "speakers": None if asked == "auto" else int(asked)})
        state["turns"] = json.loads((work / "speakers" / "turns.json").read_text(encoding="utf-8"))
        write_json(state_file, state)
    return state["turns"]


def paragraph_line(start: float, text: str, speaker: str | None, timestamps: bool) -> str:
    """One paragraph of the note: "**Speaker 1** `12:34` text" (speaker and time when known and wanted)."""
    head = (f"**{speaker}** " if speaker else "") + (f"`{clock(start)}` " if timestamps else "")
    return head + text


def speakers_of(segments: list[list]) -> list[str]:
    found = {_speaker(s) for s in segments if _speaker(s)}
    return sorted(found, key=lambda n: (len(n), n))


def markdown(src: Path, segments: list[list], duration: float, language: str, timestamps: bool, with_frontmatter: bool, engine_name: str,
             extra_fields: dict | None = None, callouts: list[tuple[float, list[str]]] | None = None,
             profile: dict | None = None, warnings: list[str] | None = None) -> str:
    """The note. `callouts`: (time, lines) shown under the paragraph that contains the time.
    `profile`: the job's frontmatter profile (output.render_frontmatter); problems go to `warnings`."""
    fields = {"title": src.stem, "source": src.name, "duration": clock(duration), "language": language, "transcribed": date.today().isoformat(), "engine": f"Markmill, {engine_name}"}
    if speakers_of(segments):
        fields["speakers"] = len(speakers_of(segments))
    fields.update(extra_fields or {})
    head = render_frontmatter({"frontmatter": with_frontmatter, "frontmatter_profile": profile}, fields, ["transcript"], warnings if warnings is not None else [])
    lines = [head, f"# {src.stem}", ""]
    pending = sorted(callouts or [], key=lambda c: c[0])
    for start, end, text, spk in paragraph_turns(segments):
        lines.append(paragraph_line(start, text, spk, timestamps))
        lines.append("")
        while pending and pending[0][0] <= end + 0.01:
            lines += pending.pop(0)[1]
    for _, c in pending:
        lines += c
    return "\n".join(lines)


PREVIEW_CHARS = 2000  # the app keeps this much of the "preview" message


def preview(segments: list[list], timestamps: bool = True) -> str:
    """The end of the note as it stands: its last paragraphs, as in the file."""
    lines = [paragraph_line(s, t, spk, timestamps) for s, _, t, spk in paragraph_turns(segments)]
    out: list[str] = []
    size = 0
    for line in reversed(lines):
        size += len(line) + 2
        if out and size > PREVIEW_CHARS:
            break
        out.append(line)
    return "\n\n".join(reversed(out))[-PREVIEW_CHARS:]


def srt(segments: list[list]) -> str:
    out = []
    for i, seg in enumerate((s for s in segments if s[2]), 1):
        spk = _speaker(seg)
        out += [str(i), f"{clock(seg[0], True)} --> {clock(seg[1], True)}", f"{spk}: {seg[2]}" if spk else seg[2], ""]
    return "\n".join(out)

def vtt(segments: list[list]) -> str:
    """WebVTT subtitles (web players, YouTube): as the SRT, with a header,
    a dot before the milliseconds, and &, < and > escaped (so no "-->" is left in a cue's text)."""
    out = ["WEBVTT", ""]
    for seg in (s for s in segments if s[2]):
        spk = _speaker(seg)
        text = (f"{spk}: {seg[2]}" if spk else seg[2]).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        out += [f"{clock(seg[0], True).replace(',', '.')} --> {clock(seg[1], True).replace(',', '.')}", text, ""]  # escaped, a "-->" in the text is "--&gt;"
    return "\n".join(out)


def write_outputs(out_dir: Path, stem: str, note: str, segments: list[list], options: dict) -> list[str]:
    """The note, then the subtitles asked for, all under one name."""
    out_dir.mkdir(parents=True, exist_ok=True)
    # Never overwrite a note: the user may have edited it ("<name> (2).md").
    target = unique_target(out_dir, stem)
    write_text(target, note)
    outputs = [str(target)]
    for option, render in (("srt", srt), ("vtt", vtt)):
        if options.get(option):
            write_text(target.with_suffix(f".{option}"), render(segments))
            outputs.append(str(target.with_suffix(f".{option}")))
    return outputs


def base_report(segments: list[list], duration: float, seconds: float) -> tuple[dict, list[str]]:
    """Audio in, speech found, text out, and the gaps (no silent failure)."""
    speech = sum(s[1] - s[0] for s in segments)
    words = sum(len(s[2].split()) for s in segments)
    empty = [s[0] for s in segments if not s[2]]
    warnings = []
    if words == 0 and duration > 5:
        warnings.append("No speech was transcribed from this file.")
    if empty:
        warnings.append(f"{len(empty)} speech segment(s) gave no text (music or noise?), at {', '.join(clock(s) for s in empty[:10])}.")
    report = {"duration_s": round(duration, 1), "speech_s": round(speech, 1), "segments": len(segments), "words": words, "seconds": round(seconds, 1), "speed": round(duration / seconds, 1) if seconds else None}
    return report, warnings
