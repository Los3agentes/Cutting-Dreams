---
'cuttingfloor': patch
---

media.seek and media.analyze look and colour sample a video up to the end of its picture, not the end of the file. Sound often runs a little past the last frame, and a sample falling in that tail failed the whole call with "No picture at N s". A time inside the last frame now shows that frame, and the hint names picture_seconds.
