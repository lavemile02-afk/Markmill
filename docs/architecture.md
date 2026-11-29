# Architecture

Markmill is a desktop app (Electron + React + TypeScript) that drives local
Python engines. Nothing runs on a server; no network port is opened.

```
┌──────────── Electron app (app/) ────────────┐
│ renderer (React, sandboxed, no Node)        │
│        │ typed bridge (preload)              │
│ main process: job queue, installer,         │
│   settings, logs, estimates                 │
└──────┬──────────────────────────────────────┘
       │ JSON lines over stdin/stdout (one engine process per component)
┌──────┴───────────── engines/ ───────────────┐
│ pdf-docling ──► extension: pdf-paddleocr-vl  │
│             └─► extension: pdf-unlimited-ocr │
│ audio-cohere (default) or audio-parakeet    │
│   audio-parakeet ─► audio-faster-whisper    │
│ sdk/markmill_engine: protocol, resources,   │
│   output helpers, extension runner          │
└─────────────────────────────────────────────┘
```

## Components

Each folder under `engines/` is a **component**: `manifest.json` (name,
licences, download size, requirements), `pyproject.toml` and a committed
`uv.lock`, and `engine.py`. The app installs a component with its bundled
[uv](https://docs.astral.sh/uv/): uv downloads a standalone Python and
creates the environment in `%LOCALAPPDATA%\Markmill\envs\<id>` from the
lock file, then the engine's `prepare` job downloads its models into
`%LOCALAPPDATA%\Markmill\models\<id>`. No system Python, CUDA or Docker is
used. Extensions are components too; their manifest says which component
they extend (`extends`).

## The protocol

`engines/sdk/markmill_engine/protocol.py` documents every message. In short:
the app sends `{"type": "start", "job": {...}}`; the engine answers with
`progress`, `checkpoint`, `preview`, `log`, and finally one of `result`,
`error` or `stopped`. `stop` (at the next checkpoint, or now) and `policy`
(resource profile) can arrive at any time.

Rules that keep it robust:

- **stdout belongs to the protocol.** The SDK keeps a private copy and points
  everything else (library progress bars) at stderr.
- **Never block in a stdin read on Windows** (the SDK polls the pipe).
- **If stdin closes, the engine exits**: the app quitting or crashing never
  leaves an engine behind.
- **Checkpoints are the unit of everything**: pause, resume, the timer, the
  resource profiles' GPU rests and the memory recycle all happen there.

## Jobs

One job runs at a time in the whole app (never two models on the GPU). The
queue is saved after every change (`jobs.json`); a job interrupted by a stop,
a crash or a reboot resumes from its last checkpoint, kept in
`%LOCALAPPDATA%\Markmill\work\<job id>`. Outputs are written atomically and
never overwrite an existing note (`name (2).md`).

An engine that exits without a message is restarted up to three times per
job, and the restart is shown to the user and counted in the quality report.

## Extensions inside a job

An engine hands part of a job to an extension only after releasing its own
model: the PDF engine converts the document, frees the GPU, then starts the
high-quality OCR extension on the scanned pages (`sdk/markmill_engine/extension.py`).
Progress and stop requests are relayed; the child is always killed on the way out.

## Resource profiles

Full speed, Balanced, Background, per tool (`sdk/markmill_engine/resources.py`):
process priority (set by the app), thread limits, GPU rests at checkpoints,
VRAM kept free for the display, and a memory budget that recycles the engine.

## Security

The renderer is sandboxed with context isolation and a strict CSP, may not
navigate or open windows, and can only ask the main process for a fixed set
of actions through the preload bridge. Values from the renderer are checked
in the main process (`app/src/main/safety.ts`).

The review mode's audio player reads media from a small local HTTP server
(`app/src/main/mediaServer.ts`): it listens on 127.0.0.1 only, on a random
port, every URL holds a random token drawn at start, and it serves only the
input file of a finished audio job in the list, only for formats Chromium
plays, with range requests; the CSP allows media from 127.0.0.1 only. (A
custom protocol, used before 2026-10-13, failed on seeks in Electron 44:
Chromium's player lost the size of partial answers.) Saving a
review never overwrites a note whose content changed since it was opened
(SHA-256 compared); the corrections then go to a new note.
