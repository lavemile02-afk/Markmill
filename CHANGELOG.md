# Changelog

## 0.1.1 (2026-12-09)

- The speech engine now uses Cohere Transcribe 2 (same 14 languages, still
  chosen per file), downloaded from Cohere's official repository (about
  4.3 GB). The previous model, Cohere Transcribe 03-2026, is deleted once the
  new one is ready.
- Audio engines: PyAV 19.0.2 (19.0.1 was withdrawn for a memory error when
  decoding some audio files).

## 0.1.0 (2026-11-28): first release

- Dictation in the review mode: **Dictate** on a turn records the microphone
  and replaces the turn's text with what you said, to read before saving.
  Local (Whisper large-v3-turbo, in the Whisper extension; 1.6 GB downloaded
  at the first use). Never during a conversion; the model is freed after three
  idle minutes, on leaving the review, or before the queue starts a file. The
  recording is not kept. By default it records with the microphone Windows
  uses for calls (the plain default can be a silent virtual device); a list in
  the review page picks another one.
- Bibliographic data on demand: in the note of a finished PDF or EPUB, **Find
  bibliographic data** looks up its DOI (found near the start of the note, or
  typed) in Crossref, else OpenAlex, and writes `title`, `author`, `issued`,
  `container-title`, `DOI` and `URL` into the empty or missing frontmatter
  properties; nothing already there is overwritten, and you review before
  saving. Online lookup is off by default (Settings > General); only the DOI is
  sent. A file named "Author, year" that disagrees with the record is flagged.
- Review of a meeting transcript, turn by turn: choose who speaks on one turn
  (a participant, or another name), delete a turn the model made up (Undo, and
  restore later), and move or remove the voice extracts in the Speakers
  section. The note, SRT and VTT change together; naming a voice afterwards
  leaves the turns you corrected.
- The queue starts when you say so: files added wait in the list until you
  press **Start**. One play / pause button runs or pauses the whole queue; a
  pause stops the current file after the pages in progress, and it resumes
  first. The queue's state survives a restart. While paused, the timer is
  paused too and keeps its time left.
- Reorder the waiting files: drag them, or use the arrows (Convert next, Move
  up, Move down; Alt+Up / Alt+Down on a focused row). Files added later go to
  the end; each addition is sorted by folder, then name.
- EPUB books: the PDF tool converts .epub files too (chapters in reading order,
  pictures, same settings and note names), without OCR or GPU. Hidden
  alternative texts of pictures stay out of the note (Google Books puts OCR
  placeholders there); real captions are kept.
- Picture links: Obsidian's `![[name]]` by default; Markdown by name, Markdown
  with the relative path, or a custom template (`{name}` `{folder}` `{alt}`
  `{path}` `{page}`), checked before it is saved, with a preview.
- Lines repeated on many pages, such as "Downloaded from … on [date]. See the
  Terms and Conditions…" footers, are removed from PDF notes (on by default,
  in the PDF tool's advanced settings); the file's Details list them. A long
  header or footer that the PDF reader recognized on some pages is also cut
  out of the paragraphs it was glued to on the others, the paragraph kept.
- A note never takes a name already used by a file or folder in the output or
  pictures folder (the name alone, its pictures folder, its subtitles,
  whatever the case): note, pictures folder and pictures take "(2)", "(3)"…
- Audio: WebVTT subtitles (.vtt) next to the note, on request.
- Timer: "then sleep the computer", after a one-minute countdown that
  "Stay awake" cancels.
- A welcome card at the first launch.

- Name the speakers (optional): in the review mode, listen to two short samples of
  each voice and write who it is; the note and its subtitles then show the names
  instead of "Speaker 1", "Speaker 2"… A field left empty keeps the generic label.
- Fix: the review mode's player failed as soon as it read or sought in the
  audio; it now reads it from a local server (127.0.0.1 only, random port and
  token, the files of the jobs in the list only).
- Meetings and interviews: choose *Several speakers* (and the number of people,
  or let it guess) when adding audio files; with the optional speakers
  extension (pyannote Community-1), the note has one paragraph per speaker turn,
  such as "**Speaker 1** `00:12` text". The review mode shows and keeps the speakers.
- The audio preview shows the end of the note while it is written, updated every
  few seconds instead of every 10 minutes of audio.
- Cohere Transcribe is the default speech engine (language chosen per file);
  Parakeet becomes an optional, lighter engine.
- PDF engine updated to Docling 2.137 (same output on our tests, a little
  faster). Existing installs update the engine and its models by themselves.
- Fix: the speech models (Parakeet, its voice detector, and the second-opinion
  model) are now downloaded into Markmill's models folder instead of the
  user's Hugging Face cache.

- Memory limits follow the computer: each resource profile's memory and
  graphics memory budgets are now suggested from the computer's own memory
  (the fixed budgets were sized for 16 GB; on 32 GB they double). Settings >
  While converting > Memory limits shows the detected memory, which can be
  corrected by hand, and a slider for each budget of each profile, with a
  button to go back to the suggested limits. A change applies to the running
  conversion at once.
- Unreadable symbols (shown as �) are put back from the PDF's own text layer
  by default, where the context designates a single character: 37 % fewer on
  the author's batch, for 0.1 % more time.
- Equations: with the equation reader installed, the automatic setting now
  shows the LaTeX, with the picture of the equation folded under it to check
  it in one click ("LaTeX + picture (folded)"); the conversion report names
  the reader.
- Equations are read as LaTeX by PP-FormulaNet+ M when the high-quality
  extension is installed: far more accurate than Docling's formula model
  (median edit distance 0.015 against 0.255 on 80 checked equations, no
  repeated-text loops) and about 20 times faster; PDFs with many equations
  convert up to 3 times faster. The extension now also downloads this model.
- Fixes: the uv download bundled with the app is checked against its
  published SHA-256; settings are written atomically (a crash during the
  write no longer resets the output folders); a fresh clone downloads
  Electron again under npm 11; the high-quality extension uses cuDNN 9.9,
  the version its Paddle build expects on Windows.
- Review a finished transcript ("Review" on an audio file): passages to
  check highlighted, play the audio from any timestamp, correct paragraphs,
  find and replace with a preview, revert to the original. A note changed in
  Obsidian meanwhile is never overwritten (the corrections go to a new note).
- Fixes: "Stop" clicked while the engine was starting was ignored; a failed
  engine start could fail a job that had already been restarted; a damaged
  job list kept the app from starting; an install could stay "Installing..."
  forever; an audio job stopped during the second opinion could not resume;
  removing a paused file left its work folder (gigabytes for a book) behind.
- Equation pictures: a sliver of the neighbouring text line is trimmed.
- "Only pages ... to ..." (PDF, Advanced) for the files added next.
- Optional "Move converted files to..." per tool (off by default), never
  overwriting, in the background.
- One notification per batch instead of one per file.
- Engine installs check the free disk space first.
- After an app update that changes an engine, queued files wait for the
  engine update instead of starting on the old one.
- Time estimates recalibrated on 129 real PDFs (they were about twice too
  long for typical papers).
- The pdfium re-read of unreadable symbols now sees the control characters
  that most of them come out as.
- Lighter queue: one-line drop zone once files are listed, folded points to
  check, line icons, themed scrollbars and progress bars.
- Equations: picture cut from the page (exact, fast), picture plus the
  model's LaTeX folded under it ("auto-generated, verify"), or LaTeX with the
  picture when the LaTeX looks damaged; automatic default. "Equations off"
  used to drop them silently.
- Settings page (gear at the bottom of the sidebar): General and Tools.
  Light, dark or system theme. Activity bar at the bottom while a file is
  converted, with an animated orb whose colour tells whether progress is on
  track. List and preview side by side on wide windows; F11 full screen.

- PDF to Markdown with Docling: native text where it is reliable, layout,
  tables, equations, pictures saved as PNG, quality report; OCR-layer check;
  scanned pages read by the built-in OCR or, in "High quality", by the
  PaddleOCR-VL or Unlimited-OCR extension.
- Audio and video to Markdown with NVIDIA Parakeet: paragraphs with
  timestamps, optional subtitles, language guard and optional second opinion
  (faster-whisper).
- One job at a time, stop and resume, timer, automatic restart of an engine
  that stops unexpectedly, recycling on long documents.
- Resource profiles (Full speed, Balanced, Background) per tool.
- Interface: settings grouped (Conversion, While converting), queue ordered by
  state with counts, status pills, percent, a summary of each finished file,
  "Open note", "Folder", "Clear finished"; Ctrl+O; "Add a folder…" and
  dropped folders (sub-folders included); window size and place remembered;
  progress on the taskbar button and a notification when a file finishes or
  fails in the background; light and dark themes.
- Optional "One note per chapter" from the PDF's bookmarks, with an index note.
- Conservative text clean-up (ligatures, no-break spaces, words split at a
  line end when the document proves it).
- Plain-English error messages and "Copy diagnostic info" (no folder or file
  names).
- Unlimited-OCR extension: drops running headers, footers and margin text;
  says at install that it runs code shipped with the model.
- PaddleOCR-VL extension restarts every 4 pages (its memory grew on long
  scanned documents).
- Windows installer (per user, not signed).
