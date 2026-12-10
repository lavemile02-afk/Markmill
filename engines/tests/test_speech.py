"""Speech engines: the shared note code (markmill_engine/speech.py) and the Cohere engine's pure parts. Invented examples.

Run from the repository root: python -m unittest discover -s engines/tests -v
"""

from __future__ import annotations

import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engines" / "sdk"))

from markmill_engine import files  # noqa: E402
from markmill_engine import speech  # noqa: E402

spec = importlib.util.spec_from_file_location("cohere_engine", ROOT / "engines" / "audio-cohere" / "engine.py")
cohere = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cohere)


class SpeechNoteTests(unittest.TestCase):
    SEGS = [[0.0, 2.0, "Bonjour."], [2.5, 4.0, "Voici le cours."], [10.0, 12.0, "Nouvelle partie."]]

    def test_paragraphs_and_timestamps(self):
        md = speech.markdown(Path("cours.m4a"), self.SEGS, 12, "fr", True, False, "Test engine")
        self.assertIn("`00:00` Bonjour. Voici le cours.", md)
        self.assertIn("`00:10` Nouvelle partie.", md)
        self.assertTrue(md.lstrip().startswith("# cours"))

    def test_frontmatter_names_the_engine(self):
        md = speech.markdown(Path("cours.m4a"), self.SEGS, 12, "fr", False, True, "Cohere Transcribe 2")
        self.assertIn("Markmill, Cohere Transcribe 2", md)
        self.assertIn("Voici le cours.", md)
        self.assertNotIn("`00:00`", md)

    def test_callout_under_its_paragraph(self):
        md = speech.markdown(Path("c.wav"), self.SEGS, 12, "fr", True, False, "x", callouts=[(3.0, ["> [!note] check", ""])])
        self.assertLess(md.index("Voici le cours."), md.index("> [!note] check"))
        self.assertLess(md.index("> [!note] check"), md.index("Nouvelle partie."))

    def test_preview_is_the_end_of_the_note(self):
        self.assertEqual(speech.preview(self.SEGS), "`00:00` Bonjour. Voici le cours.\n\n`00:10` Nouvelle partie.")
        self.assertEqual(speech.preview(self.SEGS, timestamps=False), "Bonjour. Voici le cours.\n\nNouvelle partie.")
        long = [[i * 10.0, i * 10.0 + 2, f"Phrase {i} " + "x" * 300] for i in range(50)]
        p = speech.preview(long)
        self.assertLessEqual(len(p), speech.PREVIEW_CHARS)
        self.assertTrue(p.endswith("x" * 10))
        self.assertIn("Phrase 49", p)

    def test_report_lists_empty_segments(self):
        report, warnings = speech.base_report([[0.0, 2.0, "a b"], [5.0, 6.0, ""]], 10, 2)
        self.assertEqual(report["words"], 2)
        self.assertEqual(report["speed"], 5.0)
        self.assertTrue(any("05" in w for w in warnings))

    def test_atomic_write_in_lf(self):
        with tempfile.TemporaryDirectory() as d:
            target = Path(d) / "n.md"
            files.write_text(target, "a\nb")
            self.assertEqual(target.read_bytes(), b"a\nb")


class SpeakerTests(unittest.TestCase):
    TURNS = [[0.0, 5.0, "Speaker 1"], [5.0, 9.0, "Speaker 2"], [10.0, 20.0, "Speaker 1"]]

    def test_spans_cut_at_speaker_changes_without_losing_audio(self):
        r = speech.RATE
        pieces = speech.split_by_turns([(0, 12 * r)], self.TURNS, 0)
        self.assertEqual([p[2] for p in pieces], ["Speaker 1", "Speaker 2", "Speaker 1"])
        self.assertEqual(pieces[0][0], 0)
        self.assertEqual(pieces[-1][1], 12 * r)  # the gap 9-10 s goes to the nearest turn, not dropped
        for (_, e, _), (s, _, _) in zip(pieces, pieces[1:]):
            self.assertEqual(e, s)

    def test_window_offset(self):
        r = speech.RATE
        pieces = speech.split_by_turns([(0, 2 * r)], self.TURNS, 4 * r)  # 4 s to 6 s of the file
        self.assertEqual([(p[0] / r, p[1] / r, p[2]) for p in pieces], [(0.0, 1.0, "Speaker 1"), (1.0, 2.0, "Speaker 2")])

    def test_no_turns_no_names(self):
        self.assertEqual(speech.split_by_turns([(0, 10)], None, 0), [(0, 10, None)])

    def test_note_paragraph_per_speaker(self):
        segs = [[0.0, 2.0, "Bonjour.", "Speaker 1"], [2.2, 3.0, "Salut.", "Speaker 2"], [3.1, 4.0, "Ça va ?", "Speaker 2"]]
        md = speech.markdown(Path("r.mp3"), segs, 4, "fr", True, True, "x")
        self.assertIn("**Speaker 1** `00:00` Bonjour.", md)
        self.assertIn("**Speaker 2** `00:02` Salut. Ça va ?", md)
        self.assertIn("speakers: 2", md)
        self.assertIn("Speaker 2: Salut.", speech.srt(segs))

    def test_vtt_subtitles(self):
        segs = [[0.0, 2.5, "Bonjour <tous> & --> vous.", "Speaker 1"], [3.0, 3.5, ""], [3661.25, 3662.0, "Fin."]]
        self.assertEqual(speech.vtt(segs), "WEBVTT\n\n00:00:00.000 --> 00:00:02.500\nSpeaker 1: Bonjour &lt;tous&gt; &amp; --&gt; vous.\n\n01:01:01.250 --> 01:01:02.000\nFin.\n")

    def test_relabel_in_order_of_appearance(self):
        spec = importlib.util.spec_from_file_location("diar_engine", ROOT / "engines" / "audio-diarization" / "engine.py")
        diar = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(diar)
        self.assertEqual(diar.relabel([(5.0, 6.0, "SPEAKER_00"), (0.0, 1.0, "SPEAKER_03"), (7.0, 8.0, "SPEAKER_03")]),
                         [[0.0, 1.0, "Speaker 1"], [5.0, 6.0, "Speaker 2"], [7.0, 8.0, "Speaker 1"]])
        self.assertEqual(diar.os.environ["PYANNOTE_METRICS_ENABLED"], "0")  # telemetry off before any pyannote import
        self.assertEqual(len(diar.FILES), 5)


class CohereEngineTests(unittest.TestCase):
    def test_languages_match_the_app(self):
        app = (ROOT / "app" / "src" / "shared" / "engines.ts").read_text(encoding="utf-8")
        for lang in cohere.LANGUAGES:
            self.assertIn(f"['{lang}',", app)

    def test_only_weights_and_configuration_are_downloaded(self):
        self.assertFalse(any(f.endswith(".py") for f in cohere.FILES))
        self.assertIn("model.safetensors", cohere.FILES)
        self.assertEqual(len(cohere.WEIGHTS_SHA256), 64)
        self.assertEqual(len(cohere.REVISION), 40)  # a commit, not a branch

    def test_previous_model_is_deleted_once_the_new_one_is_ready(self):
        class Fake:
            def log(self, message):
                pass

        with tempfile.TemporaryDirectory() as d:
            (Path(d) / cohere.FOLDER).mkdir()
            (Path(d) / cohere.OLD_FOLDER / "x").mkdir(parents=True)
            self.assertEqual(cohere._model_dir(Fake(), d), Path(d) / cohere.FOLDER)
            self.assertFalse((Path(d) / cohere.OLD_FOLDER).exists())

    def test_language_is_required(self):
        class Fake:
            pass

        with tempfile.TemporaryDirectory() as d:
            for language in (None, "auto", "sv"):
                with self.assertRaises(ValueError):
                    cohere.convert(Fake(), {"input": "x.wav", "output_dir": d, "work_dir": d, "options": {"language": language}})


if __name__ == "__main__":
    unittest.main()
