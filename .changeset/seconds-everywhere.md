---
"cuttingfloor": minor
---

Breaking: every time a tool takes or returns is seconds, with the unit in the key (`at_seconds`, `to_seconds`, `duration_seconds`, `source_in_seconds`/`source_out_seconds`, `start_seconds`/`end_seconds`, keyframes `at_seconds`), landing on the nearest frame of the sequence. The frame keys are gone, `render.frames` takes `at_seconds`, and `media.seek`/`media.listen` no longer return `frame`. A key a tool does not take is refused instead of ignored. Timeline documents saved from `timeline.get` before this release don't load; apps refresh their cuttingfloor connection to get the new tools.
