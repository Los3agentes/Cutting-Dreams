---
"cuttingfloor": minor
---

Breaking: the facts tools name every time with its unit, the same way they take one. A window to read is `start_seconds`/`end_seconds` everywhere (`media.analyze`, `media.get`, `media.seek`, `media.listen`, `media.search`, `media.correlate`'s `a`/`b`; was `from_seconds`/`until_seconds`/`to_seconds`). Facts found at a time read the same: transcript words, speech spans, speaker turns, silences, notes, sound and seek matches are `start_seconds`/`end_seconds`; frames, track points, onsets and seek samples are `at_seconds`; beats are `beat_seconds`/`downbeat_seconds`, scene cuts `scene_seconds`, `sound_end_seconds`, and a render's `origin` gives `start_seconds`/`end_seconds` flat. `caption.add in_clip` takes transcript words with these names, so they go in as `media.analyze` gives them. Analyses stored before this release read back with the new names.
