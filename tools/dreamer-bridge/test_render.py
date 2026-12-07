# SPDX-License-Identifier: AGPL-3.0-only
"""Contract tests, plus a real Faust integration test when installed."""
import importlib.util
import sys
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

import numpy as np
from scipy.io import wavfile

from render import render


class FakeEngine:
    def __init__(self, rate, block):
        self.rate = rate

    def make_playback_processor(self, name, audio):
        self.audio = audio
        return name

    def make_faust_processor(self, name):
        return self

    def set_dsp_string(self, code):
        self.gain = float(code)
        return True

    def load_graph(self, graph):
        assert graph[0] == ("source", [])
        assert graph[1][1] == ["source"]
        return True

    def render(self, duration):
        assert abs(duration * self.rate - self.audio.shape[1]) < 1e-8
        return True

    def get_audio(self):
        return self.audio * self.gain


class BridgeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.source = self.root / "source.wav"
        self.output = self.root / "result.wav"
        self.faust = self.root / "test.dsp"
        wavfile.write(self.source, 48000, np.full(4800, 16384, dtype=np.int16))
        self.faust.write_text("0.5")

    def mock_render(self):
        with patch.dict(sys.modules, {"dawdreamer": type("Daw", (), {"RenderEngine": FakeEngine})}):
            return render(self.source, self.output, faust=self.faust)

    def test_contract_mono_to_stereo_pcm24_and_duration(self):
        original = self.source.read_bytes()
        info = self.mock_render()
        self.assertEqual(info["frames"], 4800)
        self.assertAlmostEqual(info["peak_sample"], 0.25)
        with wave.open(str(self.output)) as wav:
            self.assertEqual((wav.getnchannels(), wav.getsampwidth(), wav.getframerate(), wav.getnframes()),
                             (2, 3, 48000, 4800))
            self.assertEqual(wav.readframes(1), b"\x00\x00\x20" * 2)
        self.assertEqual(self.source.read_bytes(), original)

    def test_overwrite_rejected(self):
        self.output.write_bytes(b"keep")
        with self.assertRaises(ValueError):
            self.mock_render()
        self.assertEqual(self.output.read_bytes(), b"keep")

    def test_clipping_rejected(self):
        self.faust.write_text("3")
        with self.assertRaises(RuntimeError):
            self.mock_render()
        self.assertFalse(self.output.exists())

    def test_invalid_processor_selection(self):
        with self.assertRaises(ValueError):
            render(self.source, self.output)
        with self.assertRaises(ValueError):
            render(self.source, self.output, faust=self.faust, plugin=self.faust)

    @unittest.skipUnless(importlib.util.find_spec("dawdreamer"), "DawDreamer not installed")
    def test_real_faust(self):
        self.faust.write_text("process = _,_ : *(0.5),*(0.5);")
        info = render(self.source, self.output, faust=self.faust)
        self.assertEqual(info["frames"], 4800)
        self.assertAlmostEqual(info["peak_sample"], 0.25, places=4)


if __name__ == "__main__":
    unittest.main()
