#!/usr/bin/env python3
"""Opt-in offline DSP bridge; no changes to the CuttingFloor runtime."""
# SPDX-License-Identifier: AGPL-3.0-only
import argparse
import json
import sys
from pathlib import Path


def render(source, output, *, faust=None, plugin=None, block_size=512):
    if (faust is None) == (plugin is None):
        raise ValueError("choose exactly one processor: Faust or VST")
    if source.resolve() == output.resolve() or output.exists():
        raise ValueError("output must be a new file")
    if source.suffix.lower() != ".wav" or output.suffix.lower() != ".wav":
        raise ValueError("source and output must be WAV")
    if not output.parent.is_dir():
        raise ValueError("output directory must exist")
    if block_size not in (64, 128, 256, 512, 1024, 2048):
        raise ValueError("unsupported block size")
    # Import DawDreamer first: avoid LLVM initialization conflicts.
    import dawdreamer as daw
    import numpy as np
    from scipy.io import wavfile
    import wave

    rate, samples = wavfile.read(str(source))
    if rate not in (44100, 48000):
        raise ValueError("expected 44100 or 48000 Hz; conform in CuttingFloor first")
    if samples.ndim == 1:
        samples = samples[:, None]
    if samples.ndim != 2 or samples.shape[1] not in (1, 2) or len(samples) == 0:
        raise ValueError("expected nonempty mono or stereo audio")
    if samples.dtype.kind == "u":
        midpoint = 2 ** (samples.dtype.itemsize * 8 - 1)
        audio = (samples.astype(np.float64) - midpoint) / midpoint
    elif samples.dtype.kind == "i":
        audio = samples.astype(np.float64) / (2 ** (samples.dtype.itemsize * 8 - 1))
    elif samples.dtype.kind == "f":
        audio = samples.astype(np.float64)
    else:
        raise ValueError("unsupported sample type")
    if not np.isfinite(audio).all() or np.max(np.abs(audio)) > 1:
        raise ValueError("invalid or out-of-range input samples")
    if audio.shape[1] == 1:
        audio = np.repeat(audio, 2, axis=1)
    audio = np.ascontiguousarray(audio.T, dtype=np.float32)
    frames = audio.shape[1]
    engine = daw.RenderEngine(rate, block_size)
    playback = engine.make_playback_processor("source", audio)
    if faust is not None:
        processor = engine.make_faust_processor("dsp")
        result = processor.set_dsp_string(faust.read_text(encoding="utf-8"))
        if result is False:
            raise RuntimeError("Faust source rejected")
    else:
        # Native plugins are trusted local code. Never accept remote uploads.
        processor = engine.make_plugin_processor("dsp", str(plugin.resolve(strict=True)))
    if engine.load_graph([(playback, []), (processor, ["source"])]) is False:
        raise RuntimeError("DawDreamer rejected graph")
    if engine.render(frames / rate) is False:
        raise RuntimeError("DawDreamer render failed")
    result = np.asarray(engine.get_audio())
    if result.ndim != 2 or result.shape[0] != 2 or result.shape[1] < frames:
        raise RuntimeError("processor must return complete stereo audio")
    result = result[:, :frames].T
    if not np.isfinite(result).all():
        raise RuntimeError("non-finite rendered samples")
    peak = float(np.max(np.abs(result)))
    if peak > 1.0:
        raise RuntimeError("render exceeds full scale; reduce processor gain")
    pcm = np.clip(np.rint(result.astype(np.float64) * 8388608), -8388608, 8388607).astype("<i4")
    packed = np.ascontiguousarray(pcm).view(np.uint8).reshape(-1, 4)[:, :3].copy().tobytes()
    # Exclusive creation: preserve originals and never overwrite an existing export.
    with output.open("xb") as handle:
        try:
            with wave.open(handle, "wb") as writer:
                writer.setnchannels(2)
                writer.setsampwidth(3)
                writer.setframerate(rate)
                writer.writeframes(packed)
        except BaseException:
            handle.close()
            output.unlink(missing_ok=True)
            raise
    return {"sample_rate": rate, "frames": frames, "channels": 2,
            "peak_sample": peak, "output": str(output)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--faust", type=Path, help="trusted local stereo DSP source")
    group.add_argument("--plugin", type=Path, help="trusted local stereo VST effect")
    parser.add_argument("--block-size", type=int, default=512)
    args = parser.parse_args()
    try:
        result = render(**vars(args))
    except Exception as exc:
        print(json.dumps({"error": str(exc)}), file=sys.stderr)
        return 1
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
