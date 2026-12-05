import {
  type BatchOp,
  diff,
  frameSeconds,
  fromView,
  type MediaFacts,
  newTimeline,
  runEdits,
  ticksPerFrame,
  toView,
} from '@cuttingfloor/core';
import { lengthFrames, measureMix } from '@cuttingfloor/engine';
import {
  BatchInput,
  BatchResult,
  CfError,
  EDIT_TOOLS,
  EditResult,
  type EditTool,
  editInput,
  KEEP_MS,
  PlacingEditResult,
  span,
  TimelineCreateInput,
  TimelineCreateResult,
  TimelineDiffInput,
  TimelineDiffResult,
  type TimelineDoc,
  TimelineGetResult,
  TimelineHistoryInput,
  TimelineHistoryResult,
  TimelineIdResult,
  TimelineLoadInput,
  TimelineRef,
  withJob,
} from '@cuttingfloor/schema';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { PLACING_TOOLS, placementsFor } from '../placements.ts';
import {
  assertFonts,
  assertOnline,
  factsResolver,
  fontsIn,
  framesUri,
  mediaIdsIn,
  mediaResolver,
  nestedIdsIn,
  previewFrames,
  sourcesFor,
  timelineImage,
  timelineResolver,
  timelineWaveform,
  waveformUri,
} from '../render.ts';
import { guard, jobReply, ok } from '../result.ts';
import type { ServerDeps } from '../server.ts';

const EDIT_DESCRIPTIONS: Record<EditTool, { title: string; description: string }> = {
  'timeline.set_sequence': {
    title: 'Set sequence',
    description:
      'Change resolution, frame rate or audio format. Clip times are kept in time, so they survive a rate change. Each picture is refitted to the new shape by its fit (contain by default, which leaves bars where the shapes differ); the result warns how many clips no longer fill the frame, and clip.set_transform {fit: "cover"} fills it.',
  },
  'track.add': {
    title: 'Add track',
    description: 'Add an empty video or audio track. New video tracks go on top.',
  },
  'track.remove': { title: 'Remove track', description: 'Remove a track and its clips.' },
  'track.set': {
    title: 'Set track',
    description: 'Rename, mute (audio), hide (video) or lock a track.',
  },
  'clip.add': {
    title: 'Add clip',
    description:
      'Place media on the timeline. A/V media lands as a linked pair on a video and an audio track. Default: the whole media, after the last clip, overwriting. A picture is scaled to fit the frame (a small logo fills it edge to edge); clip.set_transform {fit: "none"} keeps its own pixel size.',
  },
  'clip.remove': {
    title: 'Remove clip',
    description: 'Remove a clip and the clips linked to it; ripple closes the gap.',
  },
  'clip.move': {
    title: 'Move clip',
    description: 'Move a clip (and its linked clips) to a time and optionally another track.',
  },
  'clip.trim': {
    title: 'Trim clip',
    description:
      'Move the start or end edge of a clip. side: video or audio trims one half of a link group (J/L cuts).',
  },
  'clip.split': {
    title: 'Split clip',
    description:
      'Cut a clip (and its linked clips) in two at a time. The left piece keeps its id; clip_id is the new right piece of the clip named, and clip_ids every new right piece (its linked ones too), linked together. Each piece keeps its own copy of the settings (transform, mask, effects, speed); later changes apply to the piece named.',
  },
  'clip.link': { title: 'Link clips', description: 'Make clips move, trim and split together.' },
  'clip.unlink': { title: 'Unlink clip', description: 'Break the link group a clip belongs to.' },
  'clip.set_enabled': {
    title: 'Enable/disable clip',
    description: 'A disabled clip stays on the timeline but renders as a gap.',
  },
  'clip.set_speed': {
    title: 'Set speed',
    description:
      'Speed up, slow down, ramp or reverse a clip and its linked clips. rate is constant; curve is a speed ramp over the clip. The clip keeps its source and its length changes; ripple (default) moves later clips. Pitch is kept unless preserve_pitch is false.',
  },
  'clip.freeze': {
    title: 'Freeze frame',
    description:
      "Hold the frame showing at at_seconds for duration_seconds: the clip splits there, a freeze frame goes in, and later clips on its tracks move later. Freezing a clip's last frame holds it after the clip, with silence under the hold.",
  },
  'clip.roll': {
    title: 'Roll edit',
    description:
      'Move the cut between a clip and the clip right after it: one gets longer, the other shorter, nothing else moves.',
  },
  'clip.slip': {
    title: 'Slip edit',
    description: 'Show earlier or later source in a clip without moving or resizing it.',
  },
  'clip.slide': {
    title: 'Slide edit',
    description:
      'Move a clip between its neighbours: the clip before it and the clip after it change length so nothing else moves.',
  },
  'clip.replace': {
    title: 'Replace media',
    description:
      'Swap the media in a clip, keeping its place, length, speed and look. Starts at source_in (default 0). Its linked clips swap too (linked: false for this clip only); clip_ids lists every clip swapped.',
  },
  'range.lift': {
    title: 'Lift range',
    description:
      'Remove everything in a range of the timeline on the given tracks (default all unlocked, so a picture range takes the sound under it too: lock a track with track.set or name track_ids to keep it), leaving a gap. changed lists each clip removed or cut, with its track; a warning says when sound went with the picture.',
  },
  'range.extract': {
    title: 'Extract range',
    description:
      'Remove everything in a range of the timeline on the given tracks (default all unlocked, so a picture range takes the sound under it too: lock a track with track.set or name track_ids to keep it) and close the gap. For cutting out silences, filler words or mistakes across all tracks at once. changed lists each clip removed or cut, with its track; a warning says when sound went with the picture.',
  },
  'title.add': {
    title: 'Add title',
    description:
      'Text on a video track, over the tracks below: styled with font, size, colour, outline, shadow and box, placed by x/y, revealed with a typewriter or word animation. A style field you leave out takes the published default (video://catalog/text: bold white Inter at 9% of the frame height, centred, with a soft shadow); timeline.get shows the full style. spans style part of the text (words first_word to last_word, from 0: one word in yellow or bold). It is a clip, so transforms, masks, animations and transitions apply.',
  },
  'caption.add': {
    title: 'Add captions',
    description:
      "Captions on a video track from segments (with optional word timings for highlights), from SRT/VTT text, or in_clip: segments timed in seconds of a clip's media, placed where they play; a segment given as transcript_words [i, j] takes its text and word times from that media's transcript, so the words need not be written out. One clip per caption; returns their clip_ids. A style field you leave out takes the published default (video://catalog/text: bold white Inter at 6% of the frame height, near the bottom, with a black outline); timeline.get shows the full style. Lines wrap on their own at style max_width (a fraction of the frame width), balanced in length; \\n forces a break. style max_lines caps the lines on screen at once: a longer caption shows a screenful at a time, each from its first word's time. A segment's spans style part of its text (words first_word to last_word, from 0: the timed words, or the text split at spaces), e.g. the key word in yellow. Burned in when exported.",
  },
  'text.set': {
    title: 'Set text',
    description:
      "Change a title's or caption's text, or restyle many at once (clip_ids, or every one on track_id). The style is merged; null turns an outline, shadow, box or highlight off (and max_lines back to all lines). spans (one clip) restyle part of its text. Fonts: video://catalog/fonts, or an unknown font is refused with the close matches.",
  },
  'audio.set_gain': {
    title: 'Set gain',
    description:
      "Volume of an audio clip (or a video clip's linked audio) in dB; keyframes ride it up and down. The preview is a waveform of the clip; with preview inline it also carries the measured loudness (preview.loudness), a link preview does not.",
  },
  'audio.set_pan': {
    title: 'Set pan',
    description: "Place a clip's sound left (-1) to right (1).",
  },
  'audio.fade': {
    title: 'Fade audio',
    description: "Fade a clip's sound in from its start and out to its end. null removes a fade.",
  },
  'audio.set_master': {
    title: 'Set master',
    description:
      'Gain (dB) and limiter ceiling on the whole mix. The ceiling caps sample peaks (dBFS); the true peak between samples can land above it, most on dense, bright sound, and media.analyze loudness on the timeline measures it (dBTP). Audio edits with preview inline carry the measured loudness (preview.loudness); a link preview does not.',
  },
  'filter.add': {
    title: 'Add effect',
    description:
      "Apply an effect to a clip, every clip on a track, or the whole timeline: picture effects (colour, LUT, blur, vignette, chroma key, glitch, denoise and more) on video, sound effects (EQ, compressor, noise_reduction, voice_denoise, pitch and more) on audio. Order matters: effects run in the order added (a track's before a clip's own). Picture numbers take keyframes, except glitch, denoise and chroma_key tolerance; sound params are constants. A wrong name or param is refused with the full list, ranges, units and defaults (also at video://catalog/effects); timeline.get shows every param applied. Returns its id as clip_id.",
  },
  'filter.set': {
    title: 'Set effect',
    description: "Change an effect's params (merged) or turn it off and on.",
  },
  'filter.remove': { title: 'Remove effect', description: 'Take an effect off.' },
  'adjustment.add': {
    title: 'Add adjustment clip',
    description:
      'An empty clip on a video track whose effects (filter.add with its clip_id) change everything below it while it runs: a colour grade or blur over a stretch of the edit.',
  },
  'transition.add': {
    title: 'Add transition',
    description:
      'Transition at the cut after a clip, into the clip that touches it (video://catalog/transitions). Linked audio gets a crossfade at the same cut. kind crossfade is sound only: on a video clip it crossfades the linked audio and the picture cuts hard (use mode handles for that). mode overlap (default) overlaps the clips and moves later clips earlier; handles uses source past the cut and moves nothing. changed lists each transition added, with its track and kind.',
  },
  'transition.set': {
    title: 'Set transition',
    description: "Change a transition's kind or duration.",
  },
  'transition.remove': {
    title: 'Remove transition',
    description: 'Remove a transition; the cut becomes a hard cut.',
  },
  'clip.set_transform': {
    title: 'Set transform',
    description:
      "Position, scale, rotate, fade, flip, crop or fit a video clip over the tracks below (picture-in-picture, overlays, punch-ins). fit none shows a graphic at its own pixel size, so scale 1 is its real size; the default contain scales it to touch the frame edges. Any number takes a constant or {keyframes: [{at_seconds, value, ease}]} with seconds from the clip start; a keyframe's ease shapes the move from it to the next one (sine_in_out, cubic_out, back_out, hold and more). Overlays that must follow a zoom or pan: put the clip and its overlays in a timeline of the same shape, nest it with clip.add {nested_timeline_id} and transform the nested clip, so everything moves together. Omitted fields keep their value; null resets one. To pin an overlay to a moving subject, use media.analyze track boxes as keyframes: for each box, at_seconds = the timeline time of the box (where the tracked clip plays that media second) minus this clip's start, x = box x + w/2 and y = box y + h/2 (add your offset). That holds when the tracked clip fills the frame as is; if it is scaled, moved or cropped, map the box through its transform first. Skip boxes with found false. The result's placements say where the clip now shows, in sequence pixels: its picture box, the part visible after crop and mask inside the frame, and the source pixels that show there. corners pins the picture's four corners to four points in the frame instead (a screen, sign or page seen at an angle, or a tilt in 3D), keyframable the same way; it replaces x, y, scale, scale_x, scale_y, rotation and fit, while opacity, flip, crop and masks still apply.",
  },
  'clip.set_blend': {
    title: 'Set blend mode',
    description:
      'How a video clip mixes with the tracks below: normal, multiply, screen, overlay and more (video://catalog/blend_modes).',
  },
  'clip.set_mask': {
    title: 'Set mask',
    description:
      "Select part of a video clip, then show, hide or fill it: rectangle (rounded), ellipse, linear, mirror, heart, star, polygon or matte (a media's alpha, e.g. a create.cutout), with feather and invert. Several shapes: add. A fill paints the selection from the picture around it and from earlier frames where that area showed, so something that never moves against its background leaves a smudge: nothing ever shows what is behind it. It is a job of its own (job.list shows its progress); a render that needs it names the job until it is done, and an export waits for it. Position, size and rotation animate like transform values. Coordinates are fractions of the clip's fitted frame: a sequence-shaped box with the picture fitted inside (bars where the shapes differ), before the clip's scale and position. A narrower picture fills k = (its aspect / the sequence's) of the box width, centred, so a picture-fraction box maps to x = 0.5 + (x - 0.5) * k, width * k (a wider picture: the same on y and height, with k = the sequence aspect / its). null removes the mask.",
  },
  'clip.set_animation': {
    title: 'Set animation',
    description:
      'Entrance, exit and loop presets layered over the clip transform (video://catalog/animations): e.g. in {name: "pop", duration_seconds: 0.4}, loop {name: "float"}; a loop runs the whole clip, or only from_seconds to to_seconds of it (loop {name: "shake", from_seconds: 1, to_seconds: 1.5} for a jolt). null removes one.',
  },
};

// Edit results share one shape, described here rather than as 13 copies of an output schema
// (packages/schema EditResult/BatchResult define it; tests hold results to it).
const RETURNS =
  'Returns the new timeline_id (edit that one next), what changed, and where each changed clip now sits.';

export function registerTimelineTools(server: McpServer, deps: ServerDeps): void {
  const { runtime: rt } = deps;
  const annotations = {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  };
  const readOnly = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  };

  server.registerTool(
    'timeline.create',
    {
      title: 'Create timeline',
      description: `Start an empty timeline. Returns its timeline_id and its tracks (ids for track_id). Where no clip covers the picture it is black (transparent in a nested timeline). Timelines are immutable: every edit returns a new timeline_id, and older ids stay valid for ${span(KEEP_MS.timeline)} after last use. For work longer than that, keep the timeline.get document on your side and restore it with timeline.load.`,
      inputSchema: TimelineCreateInput,
      outputSchema: TimelineCreateResult,
      annotations: { ...annotations, title: 'Create timeline' },
    },
    guard(async (args) => {
      const doc = newTimeline(args.name, args.sequence, args.tracks);
      doc.op = { tool: 'timeline.create', args };
      return ok({
        timeline_id: await rt.timelines.put(deps.owner(), doc),
        tracks: doc.tracks.map(({ id, kind, name }) => ({ id, kind, name })),
      });
    }),
  );

  server.registerTool(
    'timeline.get',
    {
      title: 'Get timeline',
      description: `The full timeline: tracks, clips (seconds on the sequence's frames, end exclusive), link groups and the media it uses. The server keeps a timeline ${span(KEEP_MS.timeline)} after last use: for work longer than that, save this document on your side (it is the edit) and restore it with timeline.load.`,
      inputSchema: TimelineRef,
      outputSchema: TimelineGetResult,
      annotations: { ...readOnly, title: 'Get timeline' },
    },
    guard(async (args) =>
      ok(toView(args.timeline_id, await rt.timelines.get(deps.owner(), args.timeline_id))),
    ),
  );

  server.registerTool(
    'timeline.load',
    {
      title: 'Load timeline',
      description: `Restore a timeline from the document timeline.get returned, e.g. after it expired (${span(KEEP_MS.timeline)} after last use). Its media must still be here: media expires ${span(KEEP_MS.media)} after last use, so import saved files again with media.import and swap them in with clip.replace.`,
      inputSchema: TimelineLoadInput,
      outputSchema: TimelineIdResult,
      annotations: { ...annotations, title: 'Load timeline' },
    },
    guard(async (args) => {
      const owner = deps.owner();
      const media = await mediaResolver(rt, owner, mediaIdsIn(args.timeline.tracks));
      const doc = fromView(args.timeline, (id) => media.get(id));
      doc.op = { tool: 'timeline.load', args: null };
      return ok({ timeline_id: await rt.timelines.put(owner, doc) });
    }),
  );

  server.registerTool(
    'timeline.history',
    {
      title: 'Timeline history',
      description:
        'The chain of edits that made this timeline, newest first. To go back, keep using an older timeline_id.',
      inputSchema: TimelineHistoryInput,
      outputSchema: TimelineHistoryResult,
      annotations: { ...readOnly, title: 'Timeline history' },
    },
    guard(async (args) => {
      const owner = deps.owner();
      const entries: Array<{
        timeline_id: string;
        parent: string | null;
        tool: string | null;
        args: unknown;
        available: boolean;
      }> = [];
      let id: string | null = args.timeline_id;
      await rt.timelines.get(owner, args.timeline_id);
      while (id && entries.length < args.limit) {
        const doc: TimelineDoc | undefined = await rt.timelines.find(owner, id);
        if (!doc) {
          entries.push({ timeline_id: id, parent: null, tool: null, args: null, available: false });
          break;
        }
        entries.push({
          timeline_id: id,
          parent: doc.parent,
          tool: doc.op?.tool ?? null,
          args: doc.op?.args ?? null,
          available: true,
        });
        id = doc.parent;
      }
      return ok({ entries, truncated: Boolean(id) && entries.length >= args.limit });
    }),
  );

  server.registerTool(
    'timeline.diff',
    {
      title: 'Diff timelines',
      description: 'Which clips, tracks and settings differ between two timelines.',
      inputSchema: TimelineDiffInput,
      outputSchema: TimelineDiffResult,
      annotations: { ...readOnly, title: 'Diff timelines' },
    },
    guard(async (args) => {
      const owner = deps.owner();
      const [a, b] = await Promise.all([
        rt.timelines.get(owner, args.from),
        rt.timelines.get(owner, args.to),
      ]);
      return ok({ changed: diff(a, b) });
    }),
  );

  for (const tool of EDIT_TOOLS) {
    const meta = EDIT_DESCRIPTIONS[tool];
    server.registerTool(
      tool,
      {
        title: meta.title,
        description: `${meta.description} ${RETURNS}`,
        inputSchema: editInput(tool),
        outputSchema: PLACING_TOOLS.has(tool) ? PlacingEditResult : EditResult,
        annotations: { ...annotations, title: meta.title },
      },
      guard(
        async (
          args: Record<string, unknown> & {
            timeline_id: string;
            preview: 'inline' | 'link' | 'none';
          },
        ) => {
          const { timeline_id, preview, ...rest } = args;
          return applyAndReply(deps, timeline_id, preview, [{ tool, args: rest }], {
            tool,
            args: rest,
          });
        },
      ),
    );
  }

  server.registerTool(
    'edit.batch',
    {
      title: 'Batch edit',
      description:
        'A pipeline of edits in one call: each op runs on the result of the one before, and a later op takes an id an earlier op made with {"$ref":"ops[N].clip_id"} (or track_id, clip_ids[M]). Unrelated edits go in one pipeline too; order matters only when one edit uses the result of another. One new timeline_id and one preview at the end; all apply or none do. Separate edit calls each start from the timeline_id they are given, so they run one after another. Returns the edit result plus results: [{tool, clip_id?, clip_ids?, track_id?}] per op.',
      inputSchema: BatchInput,
      outputSchema: BatchResult,
      annotations: { ...annotations, title: 'Batch edit' },
    },
    guard(async (args) =>
      applyAndReply(
        deps,
        args.timeline_id,
        args.preview,
        args.ops as BatchOp[],
        { tool: 'edit.batch', args: { ops: args.ops } },
        true,
      ),
    ),
  );
}

async function applyAndReply(
  deps: ServerDeps,
  baseId: string,
  preview: 'inline' | 'link' | 'none',
  ops: BatchOp[],
  record: { tool: string; args: unknown },
  batch = false,
  extra: Record<string, unknown> = {},
): Promise<CallToolResult> {
  const rt = deps.runtime;
  const owner = deps.owner();
  const base = await rt.timelines.get(owner, baseId);
  await assertFonts(fontsIn(ops));
  const media = await mediaResolver(rt, owner, mediaIdsIn(ops));
  const nestable = await timelineResolver(rt, owner, nestedIdsIn(ops));
  // Word-range clips and captions read the transcript media.analyze found, and speed changes
  // the source's frame rate; only those load the media records.
  const needsFacts = ops.some(
    (o) =>
      (o.tool === 'clip.add' && o.args.source_words !== undefined) ||
      (o.tool === 'caption.add' &&
        JSON.stringify(o.args.in_clip ?? '').includes('"transcript_words"')) ||
      o.tool === 'clip.set_speed',
  );
  const facts = needsFacts
    ? await factsResolver(rt, owner, base, mediaIdsIn(ops))
    : new Map<string, MediaFacts>();
  const { doc, outcome, results } = runEdits(
    base,
    baseId,
    ops,
    (id) => media.get(id),
    record,
    (id) => nestable.get(id),
    (id) => facts.get(id),
  );
  const id = await rt.timelines.put(owner, doc);
  const warnings = [...outcome.warnings];
  if (ops.some((o) => o.tool === 'timeline.set_sequence')) {
    const unfilled = await unfilledBySequence(rt, owner, base, doc);
    if (unfilled.length) {
      warnings.push(
        `${unfilled.length} clip${unfilled.length === 1 ? '' : 's'} filled the old ${base.sequence.width}x${base.sequence.height} frame and no longer fill${unfilled.length === 1 ? 's' : ''} the new ${doc.sequence.width}x${doc.sequence.height} one, showing bars: ${unfilled.slice(0, 40).join(', ')}${unfilled.length > 40 ? ', …' : ''}. clip.set_transform {fit: "cover"} fills the frame, cropping`,
      );
    }
  }
  const content: CallToolResult['content'] = [];
  let previewRef: {
    uri: string;
    at_seconds: number[];
    status: 'ready' | 'pending';
    loudness?: { lufs: number | null; true_peak_db: number | null };
  } | null = null;
  const fail = (error: unknown) =>
    warnings.push(
      `Preview not rendered: ${error instanceof CfError ? error.message : String(error)}`,
    );
  if (outcome.audio && preview !== 'none') {
    // Audio edits show the sound of the span they changed, with its measured loudness.
    const tpf = ticksPerFrame(doc.sequence.fps);
    const span = {
      start: Math.round(outcome.audio.start / tpf),
      end: Math.min(lengthFrames(doc), Math.round(outcome.audio.end / tpf)),
    };
    if (span.end > span.start) {
      previewRef = {
        uri: waveformUri(id, span),
        at_seconds: [span.start, span.end].map((f) => frameSeconds(f, doc.sequence.fps)),
        status: 'pending',
      };
      if (preview === 'inline') {
        try {
          const wave = await timelineWaveform(rt, owner, id, doc, span);
          content.push({
            type: 'image',
            data: wave.image.toString('base64'),
            mimeType: 'image/webp',
          });
          previewRef.status = 'ready';
          previewRef.loudness = { lufs: wave.lufs, true_peak_db: wave.peak };
        } catch (error) {
          fail(error);
        }
      }
    }
  } else {
    const frames = previewFrames(doc, outcome.focus, outcome.temporal);
    if (preview !== 'none' && frames.length) {
      previewRef = {
        uri: framesUri('timeline', id, frames),
        at_seconds: frames.map((f) => frameSeconds(f, doc.sequence.fps)),
        status: 'pending',
      };
      if (preview === 'inline') {
        try {
          const image = await timelineImage(rt, owner, id, doc, frames);
          content.push({ type: 'image', data: image.toString('base64'), mimeType: 'image/webp' });
          previewRef.status = 'ready';
        } catch (error) {
          fail(error);
        }
      }
    }
  }
  const structured = {
    timeline_id: id,
    parent: baseId,
    changed: diff(base, doc),
    // A batch gives each op's ids in results; one id for the whole batch would only be its last op's.
    ...(!batch && outcome.clip_id ? { clip_id: outcome.clip_id } : {}),
    ...(!batch && outcome.clip_ids ? { clip_ids: outcome.clip_ids } : {}),
    ...(!batch && outcome.track_id ? { track_id: outcome.track_id } : {}),
    preview: previewRef,
    ...(ops.some((o) => PLACING_TOOLS.has(o.tool))
      ? { placements: await placementsFor(rt, owner, base, doc) }
      : {}),
    warnings,
    ...extra,
    ...(batch ? { results } : {}),
  };
  return ok(structured, content);
}

/**
 * Video clips that filled the frame before a sequence change and leave bars after it. Only clips
 * placed as fitted (no position, scale, crop or rotation of their own) count: a clip the agent
 * placed by hand was not meant to fill.
 */
async function unfilledBySequence(
  rt: ServerDeps['runtime'],
  owner: string,
  before: TimelineDoc,
  after: TimelineDoc,
): Promise<string[]> {
  const a = before.sequence;
  const b = after.sequence;
  if (a.width === b.width && a.height === b.height) return [];
  const sizes = new Map<string, { width: number; height: number } | null>();
  const sizeOf = async (mediaId: string) => {
    if (!sizes.has(mediaId)) {
      const v = (await rt.media.find(owner, mediaId))?.probe?.video;
      const upright = v ? v.rotation % 180 === 0 : true;
      sizes.set(
        mediaId,
        v ? { width: upright ? v.width : v.height, height: upright ? v.height : v.width } : null,
      );
    }
    return sizes.get(mediaId) ?? null;
  };
  const fills = (
    fit: string,
    src: { width: number; height: number },
    seq: { width: number; height: number },
  ) => {
    if (fit === 'cover' || fit === 'fill') return true;
    if (fit === 'none') return src.width >= seq.width && src.height >= seq.height;
    // contain: the picture touches all four edges only when the shapes match (to a pixel).
    const k = Math.min(seq.width / src.width, seq.height / src.height);
    return src.width * k >= seq.width - 1 && src.height * k >= seq.height - 1;
  };
  const out: string[] = [];
  for (const track of after.tracks) {
    if (track.kind !== 'video') continue;
    for (const clip of track.clips) {
      if (clip.type !== 'media') continue;
      const { fit = 'contain', flip: _flip, opacity: _opacity, ...placed } = clip.transform ?? {};
      if (Object.keys(placed).length || clip.mask) continue;
      const src = await sizeOf(clip.media_id);
      if (src && fills(fit, src, a) && !fills(fit, src, b)) out.push(clip.id);
    }
  }
  return out;
}
