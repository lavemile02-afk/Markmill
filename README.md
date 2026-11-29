# Markmill

Markmill turns PDF documents, audio and video into Markdown notes, on your own
computer. It is made for Obsidian users, students and researchers: articles,
course notes, books, lectures and meetings become plain Markdown files you
can edit, link and search.

> **Status: first release (0.1.0), still young.** Windows only for now.

## What it does

- **PDF to Markdown**: keeps the PDF's own text where it is reliable, and
  uses a layout model for headings, tables, equations and reading order
  (Docling). Equations are kept as pictures cut from the page (always
  exact), with the LaTeX read by a model folded underneath to check, or as
  LaTeX alone. Pictures are saved next to the note. Scanned pages are
  read by OCR; optional *High-quality OCR extensions* (PaddleOCR-VL, or
  Baidu's Unlimited-OCR; NVIDIA graphics card) read old scans and
  two-column pages much better.
- **Audio and video to Markdown**: transcription with Cohere Transcribe
  (14 languages, including French, English and Spanish; you choose the
  language of each recording), about 100 times faster than real time on an
  NVIDIA graphics card, about 4 times on a recent processor. Paragraphs with
  timestamps, optional subtitles (`.srt`). Optional, lighter engine:
  NVIDIA Parakeet (25 European languages, detected by the model, any
  graphics card); with it, passages in an unexpected language are flagged
  and an optional *Whisper extension* (faster-whisper) re-reads them
  and shows both versions. **Meetings and interviews**: an optional *speakers*
  extension (pyannote) finds who speaks when; give the number of people, or let
  it guess, and each paragraph of the note says who speaks. **Review** a finished
  transcript: listen from any timestamp, correct paragraphs, find and replace
  with a preview; a note changed in Obsidian meanwhile is never overwritten.
  With the Whisper extension, **Dictate** a turn again into the microphone
  instead of retyping it.
- **Never a silent failure**: each file gets a quality report (pages in and
  out, equations, tables, pictures, scanned pages, passages in an unexpected
  language), and every gap is listed.
- **Long jobs are safe**: one job at a time, stop and resume where it
  stopped, even after closing Markmill or restarting the computer.
- **Made for batches**: drop a whole folder (sub-folders included), put the
  files in the order you want, press Start, pause the whole queue at any time,
  follow it on the taskbar, get a notification when a file is done, set a time
  to stop ("Stop at 07:00", then wait or sleep the computer), and choose how
  much of the computer it may use (Full speed, Balanced, Background).
- **Books**: EPUB books too; for PDFs, optionally one note per chapter, from
  the bookmarks, with an index note linking them, or only a range of pages.
  Pictures are named after their note, so they stay unique in a whole vault,
  and linked as Obsidian likes (`![[name]]`), as standard Markdown, or with a
  template of your own. Footers repeated on every page are removed.
- **Tidy inputs**: optionally move each converted file to a folder of your
  choice (off by default; a failed file stays where it is).

Everything runs locally: no account, no upload, no subscription. One optional
online step, off by default: looking up the bibliographic data of a document,
which sends its DOI (and nothing else) to Crossref or OpenAlex when you ask.

## Install

1. Download `Markmill Setup <version>.exe` from the [Releases page](https://github.com/lavemile02-afk/Markmill/releases).
2. Run it. The installer is not signed yet, so Windows SmartScreen shows
   "Windows protected your PC": click **More info**, then **Run anyway**.
   No administrator rights are needed (installed for your user only).
3. Start Markmill and click **Install** on the tool you want. The first
   install downloads the engine and its models (about 4.5 GB for PDF, 6.5 GB
   for audio) into `%LOCALAPPDATA%\Markmill`. Nothing else is needed: no
   Python, no CUDA, no Docker.

A graphics card makes everything faster but is not required. Without an
NVIDIA card, a PDF page takes a few seconds; equations are then kept as
pictures only by default, since reading each one as LaTeX takes about 30
seconds on the processor (the "Equations" setting changes this, and the
time estimate takes it into account). Transcription runs at about 4 times
real time on a recent processor, and then needs about 10 GB of memory.

Light and dark themes follow Windows, or can be chosen in Settings.

Uninstalling keeps `%LOCALAPPDATA%\Markmill` (engines and models, several
GB); delete that folder by hand to remove them.

## For developers

- `app/`: the Electron app (see `app/README.md`).
- `engines/`: the Python engines, each in its own environment managed by
  [uv](https://docs.astral.sh/uv/) from a committed lock file, talking to the
  app with JSON lines over stdin/stdout (`engines/sdk`).
- `docs/testing/`: clean-machine test protocol and results, test files.
- `bench/`: quality tools used to choose and check the engines.

## License

MIT (see `LICENSE`). Third-party software and models, with their licenses,
are listed in `THIRD_PARTY_LICENSES.md`.
