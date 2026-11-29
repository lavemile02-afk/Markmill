# Editing a transcript while it is written, and after (design)

Status (2026-10-07, evening): step 1 (this note) is done; the Python edit
model of step 2 was removed on 2026-11-28 (never used by the app; it is in
the git history); the review mode (step 4)
is built (`app/src/shared/transcript.ts`, `app/src/main/review.ts`,
`app/src/renderer/src/ReviewPage.tsx`; tests `scripts/test-transcript.ts`,
end to end `scripts/e2e-review.mjs`); the live editor (step 3) is not built.

## Why, and which mode matters most

Parakeet transcribes about 30 to 50 times faster than real time on a GPU and
about 8 times on a processor. A one-hour lecture is
done in 1 to 2 minutes on a GPU: there is no time to edit "live". Live
editing helps on processors (about 8 minutes per hour of audio). The review
mode after the transcription (flagged passages, audio playback from a
timestamp, find and replace) helps everyone, so it comes first once the
model exists.

## Units

- **Segment**: what the speech model returns (start, end, text), in seconds
  of audio. Not edited directly.
- **Window**: the audio is cut into windows of about 10 minutes, each cut in
  the quietest second near the boundary (`audio-parakeet/engine.py`,
  `_windows`). The cuts depend only on the audio, so they are the same after
  a restart. A checkpoint is written after each window.
- **Paragraph**: consecutive segments of one window, split at pauses
  (`PARAGRAPH_GAP_S`) and at a maximum length (`PARAGRAPH_MAX_S`). This is the
  unit the user edits.

## Rules

1. **Stable identifiers.** A paragraph's id is its window and the start time
   of its first segment in milliseconds: `w003-p000612345`. Same audio, same
   windows, same model: same ids after a resume, an engine restart or a
   reinstall. An id never depends on the order of edits or on the clock.
2. **Closed paragraphs.** A paragraph never crosses a window boundary, so all
   the paragraphs of a checkpointed window are final: they will never be
   re-transcribed. (Today `_paragraph_spans` can join the last paragraph of a
   window and the first of the next; the engine will build paragraphs per
   window when the editor is built.)
3. **The paragraph being written is locked.** The paragraphs of the window
   in progress are not shown as editable (they may change when the window
   ends, or be re-transcribed after a crash). The editor shows them greyed,
   "being transcribed".
4. **Edits live beside the transcript, never inside it.** An edit records the
   paragraph id, the new text, the original text it replaced and the time.
   During the job: `work_dir/edits.json`, written atomically at every change
   (auto-save). After the job: `<output folder>/.markmill/<note name>.edits.json`
   (a dot folder: Obsidian does not show it).
5. **Merge when the note is written.** The engine writes the note from the
   original paragraphs and replaces each edited one by its edit. The edit
   wins. If the original text of a paragraph is no longer the one the edit
   replaced (it should not happen for closed paragraphs; it could after a
   reinstall with another model), the edit still wins and the report says
   so, paragraph by paragraph ("edited text kept over a new transcription").
   The original transcript is never lost: every edit keeps its original, and
   "Revert to the original" restores it.
6. **Never overwrite a note changed elsewhere.** When Markmill writes a note,
   it stores the SHA-256 of the file. Before writing it again (a review saved
   after the transcription), it compares: if the note changed in Obsidian
   meanwhile, Markmill does not overwrite it; it writes
   `<name> (edited in Markmill).md` and says so.
7. **Stop now, cancel, crash.** Edits are saved at once, so "Stop now", a
   crash or closing Markmill lose nothing: the edits file stays in the work
   folder and the job resumes with them. "Cancel" keeps the work folder (and
   the edits) until the file is removed from the list; "Queue again" brings
   them back. Removing a file from the list deletes its work folder, edits
   included (the note on disk, if any, keeps them merged).

## Data model

```json
{
  "version": 1,
  "edits": {
    "w000-p000012340": {"text": "edited text", "original": "model text", "at": "2026-10-07T14:03:00"}
  },
  "note_sha256": "…"   // after the note is written
}
```

Functions (pure, tested): `paragraphs(segments, cuts)`,
`paragraph_id(window, start)`, `set_edit`, `revert`, `merge`,
`note_changed(path, edits)`, `save_atomic`.

## Editor (step 3, behind the setting "Edit while transcribing")

The live preview becomes a list of paragraphs: timestamp, text, "edited"
mark, "Revert to the original". A paragraph is edited in place (a text
area); changes are sent to the main process, which writes them to the job's
edits file (debounced, 1 s). Keyboard: Tab between paragraphs, Escape
cancels the current change. Screen readers: each paragraph is a labelled
text area ("Paragraph at 12 min 34 s").

## Review mode (step 4)

After the transcription: flagged passages highlighted, a click on a
timestamp plays the audio from there, find and replace with a preview of
each change. Audio playback needs a restricted media protocol
(a local server on 127.0.0.1 with a random token, serving only the paths of
the jobs in the list, with range requests; `app/src/main/mediaServer.ts`) and, for videos, a light audio copy made by ffmpeg (Opus,
mono, 32 kb/s) in the work folder.

## Review mode as built (step 4)

- Works on the finished note itself: paragraph lines are parsed from the note
  (one line per paragraph, "`mm:ss` text"); every other line is kept byte for
  byte. Keys are "<line index>@<timestamp>": a paragraph replaced by one line
  keeps every line in place, so keys stay valid after a save.
- Save: the note's SHA-256 at opening is compared with the file on disk; if
  it changed, the corrections go to "<name> (edited in Markmill).md" (rule 6).
  Otherwise the note is written atomically and the edits file
  (`.markmill/<name>.edits.json`) keeps, for each corrected paragraph, the
  model's first text: "Revert to the original" restores it, and going back
  to it removes the edit.
- Audio: the local media server (`mediaServer.ts`: 127.0.0.1, random port and
  token) serves only the input file of a job in the list, with range requests
  (seeking; checked by `scripts/e2e-review.mjs`, which plays for 2.5 s). mp3, m4a, aac, wav, flac, ogg,
  opus, mp4, webm and mov play; mkv, avi and wma do not yet (the light Opus
  copy is not built): the timestamps stay, without playback.
- Speakers turn by turn: the name on a turn is a list (participants, or
  "Other"); a turn can be deleted and later restored; in the Speakers section
  an extract can be moved to someone else or removed. These changes are saved
  with the text corrections. The edits file also keeps, when present,
  `voices` (model voice -> current name), `turns` (paragraph key -> voice, and
  the name only if chosen by hand: a rename of the voice leaves it) and
  `deleted` (place, note lines, subtitle cues, turn and edit). The cues of a
  paragraph are found by speaker, start time and text; if they are not (a
  hand-edited .srt), they are left alone and the page says so. Text
  corrections change the note only, not the subtitles.
- Not built: the choice between the two versions of a second-opinion
  passage (the callouts are shown, read-only).

## Dictation (built 2026-11-28)

A "Dictate" button on each turn: click, say the turn, click again (Esc
cancels). The words replace the draft (not the note): Save and "Undo" work as
for typing. `main/dictation.ts` keeps one engine of the Whisper extension
(action `dictate`) between clips; the only Electron permission granted is the
microphone. Model chosen by a rule fixed in advance. No live (word by word) display.

## Open points

- The setting is off by default until the editor has been used for a week.
- Edits of the "second opinion" passages: the two versions shown in a callout
  become one paragraph with a choice ("keep A", "keep B", "edit").
