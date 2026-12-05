---
"cuttingfloor": minor
---

Breaking: times and spans are flat arguments, with one name per concept in what tools take and return. `clip.add` takes `source_in_seconds`/`source_out_seconds` or `source_words` (no `source` object); `range.lift`, `range.extract` and `export.video` take `start_seconds`/`end_seconds` (no `range` object); `create.lipsync` takes `start_seconds`/`end_seconds` and `audio_start_seconds`/`audio_end_seconds`; speed ramps use `at_fraction`; fades are `fade_in_seconds`/`fade_out_seconds` in `audio.fade` and `timeline.get`. `qa.check` is removed: `media.analyze` on a `timeline_id` measures the edit as it plays, and `export.video`'s `frames` is counted in the file. `timeline.get` gives a clip's level as `gain_db`, as `audio.set_gain` takes it. Every time parameter's description says what it is measured from: the timeline, the clip start, the media or the score.
