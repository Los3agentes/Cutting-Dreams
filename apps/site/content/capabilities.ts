// What an agent can do, each with the call that does it. The calls are real tool arguments. The
// home page shows them and its Markdown version lists them.
export const CAPS = [
  {
    title: 'Cut by what was said.',
    body: 'Transcribe once, then cut on words instead of timecodes. The agent reads the transcript and lifts the lines it wants.',
    code: [
      ['media.analyze', '{ media_id: "m_7f2c…", kind: "transcript" }'],
      [
        'clip.add',
        '{ timeline_id: "tl_01…", track_id: "V1",\n  media_id: "m_7f2c…", source_words: [812, 861] }',
      ],
    ],
    note: 'whisper.cpp, on our servers',
  },
  {
    title: 'It looks before it ships.',
    body: 'Stills and filmstrips after every edit, a review render it can watch, exact checks for gaps, black frames, clipping and sync, and a search for any shot that looks wrong, described in plain words. Other video agents apply an edit and hope; this one sees what it made and fixes it first.',
    feature: true,
    code: [
      ['render.frames', '{ timeline_id: "tl_12…", at_seconds: [0, 4, 8] }'],
      ['media.analyze', '{ timeline_id: "tl_12…", kind: "loudness" }'],
      ['media.seek', '{ timeline_id: "tl_12…",\n  criteria: { dark: "faces too dark to see" } }'],
      ['export.video', '{ timeline_id: "tl_12…", preset: "mp4_h264" }'],
    ],
    note: 'FCPXML, OTIO, EDL out too',
  },
  {
    title: 'It hands off.',
    body: 'An editable timeline in FCPXML, OTIO and EDL. Opens in Resolve or Premiere as the exact cut, ready to finish.',
    code: [
      ['export.timeline', '{ timeline_id: "tl_12…", format: "fcpxml" }'],
      ['export.timeline', '{ timeline_id: "tl_12…", format: "otio" }'],
      ['export.timeline', '{ timeline_id: "tl_12…", format: "edl" }'],
    ],
    note: 'FCPXML, OTIO, CMX 3600 EDL',
  },
  {
    title: 'Captions that keep time.',
    body: 'Captions come from the transcript and follow every speed change and cut. Karaoke, word pop, typewriter, boxes, outlines.',
    code: [
      [
        'caption.add',
        '{ timeline_id: "tl_05…", track_id: "V2",\n  in_clip: { clip_id: "c_1", segments: [ … ] } }',
      ],
      [
        'text.set',
        '{ timeline_id: "tl_06…", track_id: "V2",\n  style: { highlight: { mode: "karaoke", color: "#00b140" } } }',
      ],
    ],
    note: 'rendered by libass, frame-exact',
  },
  {
    title: 'Mix like an engineer.',
    body: 'Ride gain with keyframes, crossfade at the cut, and set the gain and limiter on the whole mix, with the loudness measured after every change.',
    code: [
      ['audio.set_gain', '{ clip_id: "c7", gain_db: { keyframes: [ … ] } }'],
      ['audio.set_master', '{ timeline_id: "tl_08…", gain_db: 6, limit_db: -1 }'],
    ],
    note: 'measured on every preview',
  },
  {
    title: 'Music made for the picture.',
    body: 'Music built layer by layer from instruments and notes, with the beat on the cuts and the last note on the last frame. Every part stays changeable: darker, less busy, more bass. No singing and no lyrics; it is not a song generator.',
    code: [
      ['score.create', '{ tempo: 96, meter: { beats: 4, unit: 4 }, sample_rate: 48000 }'],
      [
        'score.set_markers',
        '{ score_id: "sc_01…",\n  markers: [ { name: "logo", at_seconds: 14.2 } ] }',
      ],
      ['score.add_device', '{ score_id: "sc_02…", part_id: "p_1", name: "grand_piano" }'],
      ['score.render', '{ score_id: "sc_09…" }'],
    ],
    note: 'Tracktion Engine, MuseScore General instruments',
  },
  {
    title: 'Make what you don’t have.',
    body: 'Animated titles and graphics from HTML, stills, mattes, a voiceover with timed words, a subject without its background.',
    code: [
      [
        'create.motion',
        '{ html: "<div class=title>Q3</div>…",\n  duration_seconds: 4, width: 1920, height: 1080 }',
      ],
      ['create.voiceover', '{ text: "Here is what changed.", voice: "af_heart" }'],
      ['create.cutout', '{ media_id: "m_9a01…", subject: "any" }'],
    ],
    note: 'sandboxed Chromium, Kokoro, BiRefNet',
  },
] as const;
