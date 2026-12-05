import * as z from 'zod/v4';
import {
  AnimatableValue,
  BlendMode,
  CORNER_LIMITS,
  Crop,
  Fit,
  Flip,
  InOutAnimation,
  LoopAnimation,
  MASK_LIMITS,
  MAX_MASK_ADD,
  MAX_MASK_POINTS,
  MaskMode,
  MaskShape,
  TRANSFORM_LIMITS,
  TransitionKind,
} from './compositing.ts';
import { EFFECT_NAMES, EFFECTS, type EffectName } from './effects.ts';
import { ToolError } from './errors.ts';
import {
  HEARING_LIMITS,
  KeyAnalysis,
  LevelSteps,
  NotesAnalysis,
  OnsetsAnalysis,
  SpectrumAnalysis,
} from './hearing.ts';
import { JobId, MediaId, TimelineId, UploadId } from './ids.ts';
import { JUDGE_LIMITS, JudgeName, JudgeQuestion, JudgeText, NoulFields } from './judge.ts';
import { KEEP_MS, span } from './keeping.ts';
import {
  ClipPlacementSchema,
  ColourAnalysis,
  PictureAnalysis,
  RegionBox,
  SpeakersAnalysis,
  VoiceAnalysis,
} from './measure.ts';
import { ASSET_NAME, MOTION_LIMITS } from './motion.ts';
import { NativeView } from './native-view.ts';
import { Sequence } from './sequence.ts';
import { STEMS } from './sounds.ts';
import { Colour, TextSpans, TextStyle } from './text.ts';
import { Change, TimelineInput, TimelineView, TrackKind } from './timeline.ts';

/** A time in seconds; an edit lands it on the nearest frame of the sequence. */
const seconds = z.number().min(0);
/** A length in seconds, at least one frame once on the sequence's frames. */
const length = (max: number) => z.number().positive().max(max);
/** Seconds from a clip's start; negative is before it. */
const clipSeconds = z.number().min(-100_000).max(100_000);

/** What protects the server from in-between frames: the most made a clip, and their rate. */
export const INTERPOLATE_LIMITS = { fps: 480, frames: 6000 } as const;

export const Preview = z
  .enum(['inline', 'link', 'none'])
  .default('link')
  .describe('inline: image in the result; link: URI that renders on read; none');

const Mode = z
  .enum(['overwrite', 'insert'])
  .default('overwrite')
  .describe('overwrite replaces what is underneath; insert pushes later clips right');

const OtherTracks = z
  .enum(['stay', 'sync'])
  .default('stay')
  .describe(
    "Tracks holding neither this clip nor a clip linked to it (linked clips, such as its own sound, always change with it): what they do when this edit moves later clips. stay: they don't move, and the result warns which clips there now play early or late. sync: they get the same change, so titles, overlays and sound stay in step: time taken out here comes out of them too (like range.extract), time added here opens the same gap in them (clips crossing that point are split, as insert does). Locked tracks always stay",
  );

const anim = (limits: readonly [number, number], text: string) =>
  AnimatableValue.optional().describe(`${text}; ${limits[0]} to ${limits[1]}`);

const CornerPoints = z
  .array(
    z.tuple([
      z.number().min(CORNER_LIMITS[0]).max(CORNER_LIMITS[1]),
      z.number().min(CORNER_LIMITS[0]).max(CORNER_LIMITS[1]),
    ]),
  )
  .length(4)
  .meta({ id: 'CornerPoints' });

export const TransformArgs = z.object({
  x: anim(TRANSFORM_LIMITS.x, 'Centre x, 0 = left edge, 1 = right edge (default 0.5)'),
  y: anim(TRANSFORM_LIMITS.y, 'Centre y, 0 = top, 1 = bottom (default 0.5)'),
  scale: anim(TRANSFORM_LIMITS.scale, 'Size relative to the fit (default 1)'),
  scale_x: anim(TRANSFORM_LIMITS.scale_x, 'Extra horizontal stretch (default 1)'),
  scale_y: anim(TRANSFORM_LIMITS.scale_y, 'Extra vertical stretch (default 1)'),
  rotation: anim(TRANSFORM_LIMITS.rotation, 'Degrees clockwise (default 0)'),
  opacity: anim(TRANSFORM_LIMITS.opacity, 'Opacity (default 1)'),
  fit: Fit.nullable().optional(),
  flip: Flip.nullable().optional(),
  crop: Crop.nullable().optional(),
  corners: z
    .union([
      CornerPoints,
      z.object({
        keyframes: z
          .array(
            z.object({
              at_seconds: clipSeconds,
              corners: CornerPoints,
              ease: z.string().optional(),
            }),
          )
          .min(1)
          .max(1000),
      }),
    ])
    .nullable()
    .optional()
    .describe(
      `Corner pin: where the picture's four corners land, as [x, y] in fractions of the frame (${CORNER_LIMITS[0]} to ${CORNER_LIMITS[1]}), in the order top left, top right, bottom right, bottom left; or {keyframes: [{at_seconds, corners, ease}]} (seconds from the clip start). Replaces x, y, scale, scale_x, scale_y, rotation and fit; null removes it`,
    ),
});

const MaskPoints = z
  .array(z.tuple([z.number().min(-4).max(5), z.number().min(-4).max(5)]))
  .min(3)
  .max(MAX_MASK_POINTS)
  .meta({ id: 'MaskPoints' });

const MaskShapeFields = {
  shape: MaskShape,
  x: anim(MASK_LIMITS.x, 'Mask centre x in the fitted frame, 0–1 (default 0.5)'),
  y: anim(MASK_LIMITS.y, 'Mask centre y in the fitted frame, 0–1 (default 0.5)'),
  width: anim(MASK_LIMITS.width, 'Fraction of the fitted frame width (default 0.5)'),
  height: anim(
    MASK_LIMITS.height,
    'Fraction of the fitted frame height (default 0.5); band thickness for mirror',
  ),
  rotation: anim(MASK_LIMITS.rotation, 'Degrees clockwise; for linear, the edge angle'),
  corner_radius: z
    .number()
    .min(0)
    .max(0.5)
    .optional()
    .describe('rectangle: corner radius as a fraction of its short side'),
  points: z
    .union([
      MaskPoints,
      z.object({
        keyframes: z
          .array(
            z.object({
              at_seconds: clipSeconds,
              points: MaskPoints,
              ease: z.string().optional(),
            }),
          )
          .min(1)
          .max(1000),
      }),
    ])
    .optional()
    .describe(
      'polygon: [x, y] corners in the fitted frame, 0–1, or {keyframes: [{at_seconds, points, ease}]} (seconds from the clip start)',
    ),
  media_id: MediaId.optional().describe('matte: media whose alpha (or brightness) selects'),
};

const MaskShapeArgs = z.object(MaskShapeFields).meta({ id: 'MaskShape' });

export const MaskArgs = z.object({
  ...MaskShapeFields,
  feather: z
    .number()
    .min(0)
    .max(0.5)
    .optional()
    .describe('Soft edge as a fraction of the picture short side'),
  invert: z.boolean().optional().describe('Select the outside instead'),
  mode: MaskMode.optional().describe(
    'show (default) only the selection, hide it, or fill it (painted in from around it and from earlier frames)',
  ),
  add: z
    .array(MaskShapeArgs)
    .min(1)
    .max(MAX_MASK_ADD)
    .optional()
    .describe(
      'More shapes in the same selection, e.g. two panels; feather, invert and mode apply to all',
    ),
});

const SecondsRange = z
  .object({ start_seconds: seconds, end_seconds: seconds })
  .refine((r) => r.end_seconds > r.start_seconds, {
    message: 'end_seconds must be after start_seconds (end is exclusive)',
  })
  .describe('Timeline seconds, end exclusive');
const TrackIds = z
  .array(z.string())
  .min(1)
  .optional()
  .describe('Tracks to act on. Default: every unlocked track');

const InOut = z.object({
  name: InOutAnimation,
  duration_seconds: length(3_600),
});

// Edit operations. Each tool takes `{timeline_id, preview}` plus these args; edit.batch takes
// the args alone, by tool name.
export const EditArgs = {
  'timeline.set_sequence': z.object({ sequence: Sequence }),
  'track.add': z.object({
    kind: TrackKind,
    name: z.string().min(1).max(100).optional(),
  }),
  'track.remove': z.object({ track_id: z.string() }),
  'track.set': z.object({
    track_id: z.string(),
    name: z.string().min(1).max(100).optional(),
    muted: z.boolean().optional(),
    hidden: z.boolean().optional(),
    locked: z.boolean().optional(),
  }),
  'clip.add': z.object({
    track_id: z
      .string()
      .describe('Track for the clip; a linked A/V clip puts its other half on link_track_id'),
    media_id: MediaId.optional(),
    nested_timeline_id: TimelineId.optional().describe(
      'Instead of media: nest another timeline as one clip (a compound clip)',
    ),
    at_seconds: seconds
      .optional()
      .describe('Timeline seconds where the clip starts. Default: after the last clip'),
    after_clip_id: z
      .string()
      .optional()
      .describe('Start where this clip ends (instead of at_seconds)'),
    source: z
      .union([
        z.object({ source_in_seconds: seconds, source_out_seconds: seconds }),
        z
          .object({ words: z.tuple([z.number().int().min(0), z.number().int().min(0)]) })
          .describe(
            "Transcript words i to j (inclusive), from media.get include transcript: from where word i starts to where word j ends, on the sequence's frames, with no padding (clip.trim adds room for a breath or a word's tail)",
          ),
      ])
      .optional()
      .describe(
        'Where in the media to start and stop, media seconds (as media.get, media.seek and transcripts give them), out exclusive. Default: the whole media',
      ),
    duration_seconds: length(36_000)
      .optional()
      .describe('Length for stills (default 5 s); ignored when source is given'),
    av: z
      .enum(['linked', 'video', 'audio'])
      .default('linked')
      .describe('linked: video and audio as a link group; video or audio: only that part'),
    link_track_id: z
      .string()
      .optional()
      .describe('Track for the other half of a linked clip. Default: the first track of that kind'),
    mode: Mode,
    other_tracks: OtherTracks,
  }),
  'clip.remove': z.object({
    clip_id: z.string(),
    ripple: z.boolean().default(false).describe('Close the gap by pulling later clips left'),
    other_tracks: OtherTracks,
  }),
  'clip.move': z.object({
    clip_id: z.string(),
    to_seconds: seconds.describe('New timeline start'),
    to_track_id: z.string().optional(),
    mode: Mode,
    ripple: z.boolean().default(false).describe('Close the gap left behind'),
    other_tracks: OtherTracks,
  }),
  'clip.trim': z.object({
    clip_id: z.string(),
    edge: z.enum(['start', 'end']),
    to_seconds: seconds.describe('New timeline position of that edge'),
    ripple: z
      .boolean()
      .default(false)
      .describe('Shift later clips so nothing overlaps and no gap opens'),
    side: z
      .enum(['both', 'video', 'audio'])
      .default('both')
      .describe('Trim only one half of a link group (J/L cuts)'),
    other_tracks: OtherTracks,
  }),
  'clip.split': z.object({ clip_id: z.string(), at_seconds: seconds }),
  'clip.link': z.object({ clip_ids: z.array(z.string()).min(2) }),
  'clip.unlink': z.object({ clip_id: z.string() }),
  'clip.set_enabled': z.object({ clip_id: z.string(), enabled: z.boolean() }),
  'clip.set_speed': z.object({
    clip_id: z.string(),
    rate: z.number().min(0.05).max(100).optional().describe('Constant speed: 2 = twice as fast'),
    curve: z
      .array(z.object({ at: z.number().min(0).max(1), rate: z.number().min(0.05).max(100) }))
      .min(2)
      .max(32)
      .optional()
      .describe(
        'Speed ramp: rates at fractions of the clip as it plays after the change (first at 0, last at 1; 0.5 is halfway through the new length), linear between. timeline.get gives each point its clip and source seconds',
      ),
    reverse: z.boolean().optional(),
    preserve_pitch: z.boolean().optional().describe('Keep voices at their pitch (default true)'),
    interpolate: z
      .enum(['none', 'blend', 'motion'])
      .optional()
      .describe(
        `Video, when it shows fewer new frames a second than the sequence (slowed, or a lower frame rate; rate 1 smooths that): none repeats frames; blend crossfades neighbours; motion makes new frames from the movement (minterpolate, slow). Made once as a job of its own (job.list); a render that needs it names the job until it is done, and an export waits. Up to ${INTERPOLATE_LIMITS.frames} frames a clip`,
      ),
    ripple: z
      .boolean()
      .default(true)
      .describe('Move later clips as the clip gets longer or shorter'),
    other_tracks: OtherTracks,
  }),
  'clip.freeze': z.object({
    clip_id: z.string(),
    at_seconds: seconds.describe('Timeline seconds of the picture to hold'),
    duration_seconds: length(36_000),
    other_tracks: OtherTracks,
  }),
  'clip.roll': z.object({
    clip_id: z.string().describe('The clip before the cut'),
    to_seconds: seconds.describe('New position of the cut'),
  }),
  'clip.slip': z.object({
    clip_id: z.string(),
    by_seconds: z
      .number()
      .min(-360_000)
      .max(360_000)
      .describe('Media seconds; positive shows later source'),
  }),
  'clip.slide': z.object({ clip_id: z.string(), to_seconds: seconds }),
  'clip.replace': z.object({
    clip_id: z.string(),
    media_id: MediaId,
    source_in_seconds: seconds.optional().describe('Media seconds the clip starts at. Default 0'),
    linked: z
      .boolean()
      .default(true)
      .describe(
        'Also swap its linked clips (its sound, or its picture) onto the new media, keeping their offset, where the new media has that kind; false swaps this clip only',
      ),
  }),
  'range.lift': z.object({ range: SecondsRange, track_ids: TrackIds }),
  'range.extract': z.object({ range: SecondsRange, track_ids: TrackIds }),
  'title.add': z.object({
    track_id: z.string().describe('A video track; text composites over the tracks below'),
    text: z.string().min(1).max(2000).describe('Line breaks with \\n'),
    at_seconds: seconds.optional().describe('Default: after the last clip on the track'),
    duration_seconds: length(36_000).optional().describe('Default 3 s'),
    style: TextStyle.optional(),
    spans: TextSpans.optional(),
  }),
  'caption.add': z.object({
    track_id: z.string().describe('A video track for the captions, usually the top one'),
    segments: z
      .array(
        z.object({
          start_seconds: seconds,
          end_seconds: seconds,
          text: z.string().min(1).max(2000),
          words: z
            .array(
              z.object({
                text: z.string().min(1).max(200),
                start_seconds: seconds,
                end_seconds: seconds,
              }),
            )
            .max(500)
            .optional()
            .describe('Word timings for highlights, timeline seconds'),
          spans: TextSpans.optional(),
        }),
      )
      .max(5000)
      .optional(),
    in_clip: z
      .object({
        clip_id: z.string(),
        segments: z
          .array(
            z.union([
              z.object({
                start_seconds: z.number().min(0),
                end_seconds: z.number().min(0),
                text: z.string().min(1).max(2000),
                words: z
                  .array(
                    z.object({
                      text: z.string().min(1).max(200),
                      start_seconds: z.number().min(0),
                      end_seconds: z.number().min(0),
                      confidence: z.number().optional(),
                      timing_confidence: z.number().nullable().optional(),
                      speaker: z.number().nullable().optional(),
                    }),
                  )
                  .max(500)
                  .optional()
                  .describe(
                    'Transcript words as media.analyze gives them; confidence and speaker are not used',
                  ),
                spans: TextSpans.optional(),
              }),
              z
                .object({
                  transcript_words: z.tuple([z.number().int().min(0), z.number().int().min(0)]),
                  spans: TextSpans.optional(),
                })
                .describe(
                  "Transcript words i to j (inclusive) of the clip's media, as media.get include transcript numbers them: the server fills in the text and each word's times",
                ),
            ]),
          )
          .min(1)
          .max(5000),
      })
      .optional()
      .describe(
        "Segments timed in seconds of a clip's media (e.g. transcript word times), placed where those moments play in the clip, through speed changes; what doesn't play is left out",
      ),
    srt: z.string().max(2_000_000).optional().describe('SubRip text instead of segments'),
    vtt: z.string().max(2_000_000).optional().describe('WebVTT text instead of segments'),
    offset_seconds: z.number().min(-36_000).max(36_000).default(0).describe('Shifts srt/vtt times'),
    style: TextStyle.optional(),
  }),
  'text.set': z.object({
    clip_ids: z.array(z.string()).min(1).max(5000).optional().describe('Titles or captions'),
    track_id: z
      .string()
      .optional()
      .describe('Instead of clip_ids: every title and caption on a track'),
    text: z.string().min(1).max(2000).optional().describe('Only with a single clip'),
    style: TextStyle.optional().describe("Merged into each clip's style; null fields reset"),
    spans: TextSpans.nullable()
      .optional()
      .describe(
        "Only with a single clip: replaces its spans (null removes them). New text drops spans it doesn't give",
      ),
  }),
  'audio.set_gain': z.object({
    clip_id: z.string().describe('An audio clip, or a video clip whose linked audio to change'),
    gain_db: AnimatableValue.describe(
      'dB, -60 to 24; 0 leaves it as it is. Keyframes make a ride: the first key holds backward to the clip start, so a ride that begins part-way down must also key its starting level at 0 s or the time before it is changed too. A key past the clip end is stored as given, with no clamp and no warning. Two keys on one frame are refused',
    ),
  }),
  'audio.set_pan': z.object({
    clip_id: z.string(),
    pan: z.number().min(-1).max(1).nullable().describe('-1 left, 0 centre, 1 right; null resets'),
  }),
  'audio.fade': z.object({
    clip_id: z.string(),
    in_seconds: length(36_000).nullable().optional(),
    out_seconds: length(36_000).nullable().optional(),
  }),
  'audio.set_master': z.object({
    gain_db: z.number().min(-60).max(40).nullable().optional(),
    limit_db: z
      .number()
      .min(-20)
      .max(0)
      .nullable()
      .optional()
      .describe('Limiter ceiling on sample peaks, dBFS'),
  }),
  'filter.add': z.object({
    clip_id: z.string().optional().describe('Apply to one clip (or an adjustment clip)'),
    track_id: z.string().optional().describe('Or to every clip on a track'),
    timeline: z.boolean().optional().describe('Or true for the whole picture or mix'),
    name: z.enum(EFFECT_NAMES as [EffectName, ...EffectName[]]).describe(
      `Each effect's params: ${Object.entries(EFFECTS)
        .map(([n, e]) => `${n}(${Object.keys(e.params).join(', ')})`)
        .join(' ')}`,
    ),
    params: z
      .record(z.string(), z.unknown())
      .default({})
      .describe(
        "The effect's own params; any left out take their defaults. A wrong one is refused with the effect's params, ranges, units and defaults",
      ),
  }),
  'filter.set': z.object({
    filter_id: z.string(),
    params: z.record(z.string(), z.unknown()).optional().describe('Merged into its params'),
    enabled: z.boolean().optional(),
  }),
  'filter.remove': z.object({ filter_id: z.string() }),
  'adjustment.add': z.object({
    track_id: z.string().describe('A video track; the effects reach every track below it'),
    at_seconds: seconds.optional().describe('Default: after the last clip on the track'),
    duration_seconds: length(360_000),
  }),
  'transition.add': z.object({
    clip_id: z.string().describe('The clip before the cut; the clip after it must touch it'),
    kind: TransitionKind.describe('video://catalog/transitions; crossfade on audio tracks'),
    duration_seconds: length(600).describe('At least two frames'),
    mode: z
      .enum(['overlap', 'handles'])
      .default('overlap')
      .describe(
        'overlap: the clips overlap by the duration and later clips move earlier; handles: use source past the cut, nothing moves',
      ),
    other_tracks: z
      .enum(['stay', 'extract'])
      .default('stay')
      .describe(
        "overlap only: what the other tracks do. stay: they don't move, so what sits after the cut there plays later against the picture (the result warns which clips); extract: the same span comes out of them too, like range.extract, so everything stays in sync",
      ),
  }),
  'transition.set': z.object({
    transition_id: z.string(),
    kind: TransitionKind.optional(),
    duration_seconds: length(600).optional().describe('At least two frames'),
  }),
  'transition.remove': z.object({ transition_id: z.string() }),
  'clip.set_transform': TransformArgs.extend({ clip_id: z.string() }),
  'clip.set_blend': z.object({ clip_id: z.string(), mode: BlendMode }),
  'clip.set_mask': z.object({
    clip_id: z.string(),
    mask: MaskArgs.nullable().describe('null removes the mask'),
  }),
  'clip.set_animation': z.object({
    clip_id: z.string(),
    in: InOut.nullable().optional().describe('Entrance, from the clip start'),
    out: InOut.nullable().optional().describe('Exit, ending at the clip end'),
    loop: z
      .object({
        name: LoopAnimation,
        period_seconds: length(3_600).optional(),
        strength: z.number().min(0).max(5).default(1),
        from_seconds: clipSeconds
          .optional()
          .describe(
            'Seconds from the clip start where it begins, its first repeat starting there; like keyframes it stays on that moment of the source through trims and splits. Default the clip start',
          ),
        to_seconds: clipSeconds
          .optional()
          .describe(
            'Seconds from the clip start it stops before, back at rest. Default the clip end',
          ),
      })
      .nullable()
      .optional()
      .describe('Repeats over the clip, or over from_seconds to to_seconds of it'),
  }),
} as const;
export type EditTool = keyof typeof EditArgs;
export const EDIT_TOOLS = Object.keys(EditArgs) as EditTool[];
export type EditArgsOf<T extends EditTool> = z.infer<(typeof EditArgs)[T]>;

const editEnvelope = { timeline_id: TimelineId, preview: Preview };

export function editInput<T extends EditTool>(tool: T) {
  return EditArgs[tool].extend(editEnvelope);
}

export const PreviewRef = z.object({
  uri: z.string(),
  at_seconds: z
    .array(z.number())
    .describe('Timeline seconds shown; for a waveform, the start and end of its span'),
  status: z.enum(['ready', 'pending']),
  loudness: z
    .object({ lufs: z.number().nullable(), true_peak_db: z.number().nullable() })
    .optional()
    .describe('Measured for audio edits, over the waveform span'),
});

export const EditResult = z.object({
  timeline_id: TimelineId.describe('The new version: edit this one next (older ids stay valid)'),
  parent: TimelineId.describe('The version this edit started from'),
  changed: z
    .array(Change)
    .describe(
      'What the edit added, removed or modified; a clip or transition says its track and where it now sits (seconds on the sequence frames, end exclusive)',
    ),
  clip_id: z
    .string()
    .optional()
    .describe('The clip this edit made or acted on (each tool says which)'),
  clip_ids: z
    .array(z.string())
    .optional()
    .describe('Every clip this edit made or acted on, linked ones included (each tool says which)'),
  track_id: z.string().optional(),
  preview: PreviewRef.nullable(),
  warnings: z.array(z.string()),
});
export type EditResult = z.infer<typeof EditResult>;

/** clip.set_transform, set_mask and set_animation (and edit.batch): with where clips now show. */
export const PlacingEditResult = EditResult.extend({
  placements: z
    .array(ClipPlacementSchema)
    .optional()
    .describe(
      'Where each clip the edit moved, cropped, masked or animated shows, sequence pixels; for a title or caption, the area it can draw in, not the text itself',
    ),
});

export const BatchInput = z.object({
  timeline_id: TimelineId,
  preview: Preview,
  ops: z
    .array(
      z.object({
        tool: z.enum(EDIT_TOOLS as [EditTool, ...EditTool[]]),
        args: z.record(z.string(), z.unknown()),
      }),
    )
    .min(1)
    .max(200)
    .describe(
      'Edits applied in order as one change. An arg may be {"$ref":"ops[2].clip_id"} to use an id made by an earlier op; a linked clip.add\'s clip_id is its clip on track_id, and clip_ids holds the linked ones too',
    ),
});

export const BatchResult = PlacingEditResult.omit({
  clip_id: true,
  clip_ids: true,
  track_id: true,
}).extend({
  results: z.array(
    z.object({
      tool: z.string(),
      clip_id: z.string().optional(),
      clip_ids: z.array(z.string()).optional(),
      track_id: z.string().optional(),
    }),
  ),
});

export const TimelineCreateInput = z.object({
  name: z.string().min(1).max(200).default('Untitled'),
  sequence: Sequence,
  tracks: z
    .object({ video: z.number().int().min(0).max(32), audio: z.number().int().min(0).max(32) })
    .default({ video: 1, audio: 1 })
    .describe('How many empty tracks to start with'),
});
export const TimelineRef = z.object({ timeline_id: TimelineId });
export const TimelineLoadInput = z.object({ timeline: TimelineInput });
export const TimelineIdResult = z.object({ timeline_id: TimelineId });
export const TimelineCreateResult = z.object({
  timeline_id: TimelineId,
  tracks: z
    .array(z.object({ id: z.string(), kind: TrackKind, name: z.string() }))
    .describe('The new tracks; edits take the id (track_id), not the name'),
});
export const TimelineGetResult = TimelineView;
export const TimelineHistoryInput = z.object({
  timeline_id: TimelineId,
  limit: z.number().int().min(1).max(500).default(50),
});
export const TimelineHistoryResult = z.object({
  entries: z.array(
    z.object({
      timeline_id: TimelineId,
      parent: TimelineId.nullable(),
      tool: z.string().nullable(),
      args: z.unknown(),
      available: z.boolean().describe('false once the stored timeline has expired'),
    }),
  ),
  truncated: z.boolean(),
});
export const TimelineDiffInput = z.object({ from: TimelineId, to: TimelineId });
export const TimelineDiffResult = z.object({ changed: z.array(Change) });

// Media
/** Limits that protect the server. */
export const MEDIA_LIMITS = {
  /** Largest file a data: URI may carry. */
  inlineBytes: 8 * 1024 ** 2,
} as const;

export const MediaSource = z.union([
  z.object({
    path: z
      .string()
      .min(1)
      .describe('A file under a media root, e.g. /media/videos/clip.mp4 (local mode)'),
  }),
  z.object({
    url: z
      .url()
      .describe(
        'An http(s) URL that downloads the file itself; a page about it (a YouTube or other video page, a private share) is refused',
      ),
  }),
  z.object({
    upload_id: UploadId.describe('A file sent to the URL media.upload gave, once fully sent'),
  }),
  z.object({
    data: z
      .string()
      .min(6)
      .max(Math.ceil((MEDIA_LIMITS.inlineBytes * 4) / 3) + 200)
      .describe(
        `A small file written out as a data: URI (data:image/png;base64,…), up to ${MEDIA_LIMITS.inlineBytes / 1024 ** 2} MB: a logo, a still, a short sound. Bigger files go through media.upload`,
      ),
    sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional()
      .describe(
        "The file's SHA-256 in hex; the import is refused if the data decodes to anything else",
      ),
  }),
  z.object({
    job_id: JobId.describe(
      'A completed export.video: its rendered file becomes media, e.g. to re-edit a finished cut or place it in a sequence of another shape',
    ),
  }),
  z.object({
    still: z
      .object({
        media_id: MediaId.optional().describe('A video, at media seconds'),
        timeline_id: TimelineId.optional().describe('An edit, at timeline seconds, as it renders'),
        at_seconds: seconds.describe('The frame showing at this time'),
      })
      .describe(
        'One frame of a video or of an edit as a still image (PNG at full size: the media size, or the sequence size; see-through parts of the media stay so): to place, cut out or reuse',
      ),
  }),
]);

/** A file the client attached (ChatGPT passes these for fields named in openai/fileParams). */
export const AttachedFile = z.object({
  download_url: z.url().describe('Where the server downloads the file from'),
  file_id: z.string().min(1),
  mime_type: z.string().optional(),
  file_name: z.string().optional(),
});

export const MediaImportInput = z.object({
  source: MediaSource.optional().describe('Where the file is. Give this or file'),
  file: AttachedFile.optional().describe(
    'A file the user attached in the chat, as the client passes it (instead of source)',
  ),
  name: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("The media's desired name on the cutting floor. Default: the file's own name"),
  idempotency_key: z.string().min(1).max(200).optional(),
});

export const MediaUploadInput = z.object({
  name: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[^/\\]+$/)
    .optional()
    .describe(
      "The file's name, if known. A label only: the file the user picks on the page brings its own name, and import reads the content, not the extension",
    ),
  bytes: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('The file size, to be refused now rather than part way if it is too big'),
  record: z
    .boolean()
    .optional()
    .describe(
      'true when the file wanted is a recording the user makes now (a hum, a tapped rhythm, a spoken line): the box leads with Record. They can still pick a file',
    ),
});

export const MediaUploadResult = z.object({
  upload_id: UploadId,
  record: z.boolean().optional().describe('true when a recording was asked for'),
  native_view: NativeView.optional(),
  url: z.string().describe('The upload page for this one file, private to this upload'),
  expires_at: z.string(),
  expiry: z
    .string()
    .describe('expires_at in words: the link and a file sent through it go then unless imported'),
  max_bytes: z.number(),
  how: z.string(),
});

export const ANALYSES = [
  'transcript',
  'beats',
  'faces',
  'look',
  'speech',
  'sounds',
  'speakers',
  'voice',
  'colour',
  'picture',
] as const;

export const MediaRefInput = z.object({
  media_id: MediaId,
  include: z
    .array(z.enum(ANALYSES))
    .optional()
    .describe(
      'Also return these analyses (otherwise only their summaries): in full, or the piece start_seconds, end_seconds, offset and limit choose. One never run on this media is absent, and warnings says so',
    ),
  start_seconds: z
    .number()
    .min(0)
    .optional()
    .describe(
      'Only what ends after this media time: transcript words, beats, speaker turns, frames',
    ),
  end_seconds: z.number().positive().optional().describe('Only what starts before this media time'),
  offset: z
    .int()
    .min(0)
    .default(0)
    .describe('Skip this many items of each included list (after the time range)'),
  limit: z
    .int()
    .min(1)
    .optional()
    .describe('At most this many items of each included list; pages says where the next starts'),
});

/** Stored look runs. Loosely typed in results: the shapes are JudgeQuestion and JudgeAnswer. */
export const LookAnalysis = z.object({
  runs: z.array(
    z.object({
      id: z.string(),
      model: z.string(),
      questions: z.record(z.string(), z.unknown()),
      with_previous: z.boolean(),
      state: z.record(z.string(), z.unknown()).optional(),
      frames: z.array(
        z.object({
          at_seconds: z.number(),
          answers: z.record(z.string(), z.record(z.string(), z.unknown())),
        }),
      ),
    }),
  ),
});

/** Limits that protect the server. */
export const SOUNDS_LIMITS = {
  /** Sounds named in one media.analyze sounds call. */
  labels: 64,
  /** Sounds described in one media.listen call. */
  queries: 16,
  /** Score values one result carries; longer media comes back at a coarser step. */
  values: 60_000,
  /** create.stems takes media up to this long (seconds). */
  stemsSeconds: 3 * 60 * 60,
} as const;

export const SoundSpan = z.object({
  start_seconds: z
    .number()
    .describe(
      'Where the run of matching 40 ms frames starts: media seconds, or timeline seconds for a timeline',
    ),
  end_seconds: z.number().describe('Where it ends, on the same clock'),
  peak_seconds: z.number().describe('The middle of the most likely frame'),
  peak_probability: z.number(),
});

export const SoundScores = z
  .object({
    start_seconds: z
      .number()
      .describe('Where the first value starts: media seconds, or timeline seconds for a timeline'),
    step_seconds: z
      .number()
      .describe('Seconds each value covers: 0.04 (every frame) unless asked or too long'),
    values: z
      .record(z.string(), z.array(z.number()))
      .describe('Per sound, the highest probability in each step, 0 to 1'),
  })
  .describe('Every probability, for your own cut-off or arithmetic');

export const SoundsAnalysis = z.object({
  model: z.string(),
  min_probability: z.number(),
  spans: z
    .record(z.string(), z.array(SoundSpan))
    .describe(
      'Per sound: the runs of 40 ms frames at or above min_probability, in time order; empty when it never is',
    ),
  peaks: z
    .record(z.string(), z.number())
    .describe('Per sound reported: the highest probability it reaches anywhere'),
  scores: SoundScores.optional(),
});

export const ANALYZE_KINDS = [
  'transcript',
  'beats',
  'faces',
  'track',
  'look',
  'silence',
  'scenes',
  'speech',
  'loudness',
  'sounds',
  'speakers',
  'voice',
  'colour',
  'picture',
  'onsets',
  'notes',
  'key',
  'spectrum',
] as const;

/** media.analyze kinds that read a timeline's mix (timeline_id). */
export const TIMELINE_SOUND_ANALYSES = [
  'transcript',
  'speech',
  'loudness',
  'silence',
  'sounds',
  'speakers',
  'voice',
  'onsets',
  'notes',
  'key',
  'spectrum',
] as const;
/** media.analyze kinds that read a timeline's picture as it renders (timeline_id). */
export const TIMELINE_PICTURE_ANALYSES = [
  'faces',
  'track',
  'look',
  'scenes',
  'colour',
  'picture',
] as const;
/** media.analyze kinds that also measure a timeline (timeline_id). */
export const TIMELINE_ANALYSES = [
  ...TIMELINE_SOUND_ANALYSES,
  ...TIMELINE_PICTURE_ANALYSES,
] as const;

/** Limits that protect the server: regions and percentiles one colour call measures. */
export const COLOUR_LIMITS = { regions: 16, percentiles: 20 } as const;

export const MediaAnalyzeInput = z
  .object({
    media_id: MediaId.optional().describe('Analyze imported media (media seconds)'),
    file: z
      .enum(['txt'])
      .optional()
      .describe(
        'transcript: also write it as a file on the cutting floor, named for the media and the stretch it covers, with a download url like an export',
      ),
    timeline_id: TimelineId.optional().describe(
      `Analyze an edit as it plays (timeline seconds): its mix (${TIMELINE_SOUND_ANALYSES.join(', ')}) or its picture (${TIMELINE_PICTURE_ANALYSES.join(', ')})`,
    ),
    kind: z
      .enum(ANALYZE_KINDS)
      .describe(
        `transcript: words with times (whisper.cpp, then aligned to the sound); on a timeline_id, the words of the edit's mix in timeline seconds, not kept. beats: tempo, beat times, the onset strength at each, tempo candidates, a fitted tempo and bar candidates; faces: face boxes over time; track: follow a region; look: your own questions answered on sampled frames; silence: stretches quieter than threshold_db for min_seconds; scenes: times the picture changes by more than threshold; speech: where someone is speaking (Silero VAD probability every 32 ms, spans at or above min_probability); loudness: integrated loudness, true peak, loudness range, RMS and noise floor, and with every_seconds the level on steps; sounds: when each of 447 named sounds (laughter, applause, cough, music, speech, door…) can be heard, every 40 ms; speakers: who speaks when; voice: pitch, level and pace over time; colour: colour statistics of frames and regions; picture: every frame's brightness, colour and change from the frame before. onsets: every step of every_seconds whose level (RMS dBFS) rises by threshold_db or more over the step before, for any sound (a hit, a clap, a note, a shout): its time, the rise, the level reached and its share below 250 Hz (low), 250 Hz to 4 kHz (mid) and above 4 kHz (high). notes: the notes one voice or instrument plays or sings (a hum, a whistle, a bass line), from a YIN pitch line (40 Hz to 2 kHz, every 10 ms, 50 ms median): start, end, Hz, nearest note name (equal temperament, A4 = 440 Hz), cents off it and level; with tempo, in beats too. A new note starts where the pitch moves split_cents from the note's mean so far, or with threshold_db and every_seconds where the level rises that much (a note struck again on one pitch); notes shorter than min_seconds are left out. It follows one line: on several instruments at once, the loudest (create.stems separates them). key: a score 0–1 for each of the 24 major and minor keys, and the strength of each of the 12 note names (C2 to C8), over the range and with every_seconds per step. spectrum: the level in dB of each third-octave band from 20 Hz to 20 kHz (sound mixed to one channel), over the range and with every_seconds per step. onsets, notes, key and spectrum take start_seconds and end_seconds (up to ${HEARING_LIMITS.seconds.onsets} s for onsets, ${HEARING_LIMITS.seconds.notes} for notes, ${HEARING_LIMITS.seconds.key} for key and spectrum) and come back whole in the result, not kept with the media: up to ${HEARING_LIMITS.onsets} onsets, ${HEARING_LIMITS.notes} notes, ${HEARING_LIMITS.steps.key} key and ${HEARING_LIMITS.steps.spectrum} spectrum steps a call`,
      ),
    questions: z
      .record(JudgeName, JudgeQuestion)
      .optional()
      .describe(
        `look: id (yours, not shown to the model) to question; up to ${JUDGE_LIMITS.lookQuestions}, all asked of every frame`,
      ),
    state: z
      .record(JudgeName, JudgeText)
      .optional()
      .describe(
        'look: text or JSON entries shown beside `frame` on every frame, by name, for questions to refer to (a script line, a definition)',
      ),
    every_seconds: z
      .number()
      .min(HEARING_LIMITS.minStep.onsets)
      .max(3600)
      .optional()
      .describe(
        `look, colour: sample a frame this often (at least 0.04). Default 1. onsets (required): the step whose level each step is compared with the one before; loudness: also the level on steps this long (up to ${HEARING_LIMITS.steps.loudness} steps); notes: the step threshold_db compares levels on; key (at least ${HEARING_LIMITS.minStep.key}), spectrum (at least ${HEARING_LIMITS.minStep.spectrum}): also per step`,
      ),
    at_seconds: z
      .array(z.number().min(0))
      .min(1)
      .max(600)
      .optional()
      .describe('look, colour: sample exactly these times instead'),
    start_seconds: z
      .number()
      .min(0)
      .optional()
      .describe(
        'Start sampling or measuring here (any kind but beats, and faces and scenes on media). Default 0',
      ),
    with_previous: z
      .boolean()
      .default(false)
      .describe('look: also show the frame sampled before, as `previous`'),
    min_probability: z
      .number()
      .min(0)
      .max(1)
      .optional()
      .describe(
        'speech (required): a 32 ms frame with at least this speech probability is speech; sounds (required): a 40 ms frame has the sound when its probability is at least this',
      ),
    include: z
      .array(z.enum(['spans', 'peaks', 'scores']))
      .min(1)
      .optional()
      .describe(
        'sounds and speech: which parts come back: spans, peaks (sounds), scores (every probability, most of a long result). Default all; a whole-media run is kept in full either way',
      ),
    labels: z
      .array(z.string().min(1).max(100))
      .min(1)
      .max(SOUNDS_LIMITS.labels)
      .optional()
      .describe(
        'sounds: the sounds to report, named as in video://catalog/sounds (e.g. ["Laughter", "Applause", "Cough"]). Default: every sound that reaches min_probability somewhere',
      ),
    model: z
      .enum(['tiny', 'base', 'small'])
      .default('base')
      .describe(
        'transcript: whisper size, on the server CPU. Bigger is more accurate and slower: small takes about 3 times as long as base, tiny about half',
      ),
    language: z.string().min(2).max(8).default('auto').describe("transcript: e.g. 'en', or 'auto'"),
    region: RegionBox.extend({ at_seconds: z.number().min(0) })
      .optional()
      .describe('track: the box to follow (top-left x, y and size) and when'),
    regions: z
      .record(JudgeName, RegionBox)
      .optional()
      .describe(
        `colour: named boxes to measure besides the whole frame (frame), up to ${COLOUR_LIMITS.regions}`,
      ),
    percentiles: z
      .array(z.number().min(0).max(100))
      .min(1)
      .max(COLOUR_LIMITS.percentiles)
      .default([5, 50, 95])
      .describe('colour: the percentiles to give of each channel'),
    speakers: z
      .int()
      .min(1)
      .max(20)
      .optional()
      .describe('speakers: how many people speak, when you know (or give cluster_threshold)'),
    cluster_threshold: z
      .number()
      .positive()
      .max(10)
      .optional()
      .describe(
        'speakers: when the count is unknown, how different two voices must be to count as two people; lower finds more speakers (try 0.5 to 0.9)',
      ),
    end_seconds: z
      .number()
      .min(0)
      .optional()
      .describe('Stop sampling or measuring here. Default: the end'),
    threshold_db: z
      .number()
      .min(-100)
      .max(100)
      .optional()
      .describe(
        'silence (required): quieter than this counts as silence, dBFS (-100 to 0). onsets (required): a step counts when its level is at least this many dB over the step before (above 0). notes: a new note also starts where the level rises this much over the step before, on steps of every_seconds',
      ),
    min_seconds: z
      .number()
      .min(0.01)
      .max(3600)
      .optional()
      .describe(
        'silence (required): only stretches at least this long. notes (required): notes shorter than this are left out',
      ),
    split_cents: z
      .number()
      .min(1)
      .max(2400)
      .optional()
      .describe(
        "notes (required): a new note starts where the pitch moves this many cents (100 a semitone) from the note's mean so far",
      ),
    tempo: z
      .number()
      .min(20)
      .max(400)
      .optional()
      .describe('notes: beats per minute, to give each note in beats too'),
    first_bar_seconds: z
      .number()
      .min(0)
      .optional()
      .describe('notes, with tempo: where beat 0 is, in seconds. Default 0'),
    threshold: z
      .number()
      .min(0)
      .max(100)
      .optional()
      .describe(
        "scenes (required): how much the picture must change to count as a cut, 0–100 (FFmpeg scdet's score): the change from the frame before, in percent of full range, less the change just before it (so steady motion stays low). Hard cuts between ordinary shots score about 10 to 30, a cut between opposite pictures up to 100: start at FFmpeg's own default, 10, and raise it if you get too many",
      ),
    idempotency_key: z.string().min(1).max(200).optional(),
  })
  .refine((v) => Boolean(v.media_id) !== Boolean(v.timeline_id), {
    message: 'Give exactly one of media_id or timeline_id',
  });

/** Speech probability over time (Silero VAD), as stored with the media. */
export const SpeechAnalysis = z.object({
  model: z.string(),
  frame_seconds: z.number().describe('Each probability covers this long'),
  start_seconds: z.number().describe('Where the first probability starts'),
  probabilities: z.array(z.number()).describe('Speech probability 0–1, one per frame, in order'),
});

/** One channel's levels (FFmpeg astats); null where it is silent. */
export const ChannelLevels = z.object({
  channel: z.number().int().positive(),
  rms_dbfs: z.number().nullable(),
  peak_dbfs: z.number().nullable(),
  noise_floor_dbfs: z.number().nullable(),
});

export const LoudnessFacts = z.object({
  integrated_lufs: z.number().nullable().describe('EBU R128; null below its -70 LUFS gate'),
  true_peak_dbtp: z.number().nullable(),
  loudness_range_lu: z.number().nullable().describe('EBU R128 loudness range (LRA)'),
  rms_dbfs: z.number().nullable().describe('RMS level over the whole stretch'),
  noise_floor_dbfs: z
    .number()
    .nullable()
    .describe('Level of the quietest moments (FFmpeg astats noise floor): room tone or hiss'),
  channels: z
    .array(ChannelLevels)
    .describe('Each channel on its own, in stream order (1 is left in stereo)'),
});

export const Transcript = z.object({
  model: z.string(),
  language: z.string(),
  text: z.string(),
  aligned_by: z
    .string()
    .nullable()
    .optional()
    .describe(
      "The model that moved word edges to where the letters sound (English); null: the times are whisper's own, up to about a second off",
    ),
  start_seconds: z.number().optional().describe('The stretch transcribed, if not all'),
  end_seconds: z.number().nullable().optional(),
  words: z
    .array(
      z.object({
        text: z.string(),
        start_seconds: z.number(),
        end_seconds: z.number(),
        confidence: z.number().describe('0–1: how sure whisper is of the word itself'),
        timing_confidence: z
          .number()
          .nullable()
          .optional()
          .describe(
            '0–1: how clearly the letters were heard between start_seconds and end_seconds; null: not aligned (digits, symbols, other languages), times fitted between neighbours',
          ),
        speaker: z
          .number()
          .nullable()
          .optional()
          .describe('Who says it, from the latest speakers run'),
      }),
    )
    .describe(
      'Media seconds. Aligned words start and end within about 0.05 s of where their letters sound; an end on a soft consonant (s, t, k, f) or a breath can ring on up to about 0.1 s more. Short ums are often missing from the words; kind speech finds them as speech. A word "-" (or one starting with it) is whisper marking a new speaker, as subtitles do: a hint only; kind speakers measures who speaks when',
    ),
});
export const BeatsAnalysis = z.object({
  bpm: z.number(),
  beat_seconds: z.array(z.number()),
  downbeat_seconds: z.array(z.number()),
  strengths: z
    .array(z.number())
    .optional()
    .describe('Per beat: its onset strength, 0–1 of the strongest in the sound'),
  tempo_candidates: z
    .array(z.object({ bpm: z.number(), strength: z.number() }))
    .optional()
    .describe(
      'Every tempo from 30 to 300 BPM the onsets repeat at (a peak of the tracker’s tempo strength, with no lean to any tempo), strongest first, 0–1 of the strongest: half and double time show here',
    ),
  fitted_bpm: z
    .number()
    .nullable()
    .optional()
    .describe('The tempo the beat times keep: 60 over the slope of a straight line through them'),
  bar_candidates: z
    .array(
      z.object({
        beats_in_bar: z.number(),
        beat: z.number().describe('Index in beats of the first beat a bar could start on'),
        at_seconds: z.number(),
        accent: z
          .number()
          .describe('Mean onset strength of every beat at that place in the bar, as strengths'),
      }),
    )
    .optional()
    .describe(
      'For bars of 2 to 7 beats: each beat a bar could start on, with the accent behind it',
    ),
});
export const FacesAnalysis = z.object({
  rate: z.number(),
  frames: z.array(
    z.object({
      at_seconds: z.number(),
      faces: z.array(
        z
          .object({ x: z.number(), y: z.number(), w: z.number(), h: z.number(), score: z.number() })
          .describe(
            'Top-left corner x, y and size w, h, fractions of the picture (centre: x + w/2, y + h/2); score 0–1',
          ),
      ),
    }),
  ),
});

export const MediaStatus = z.enum(['importing', 'processing', 'ready', 'failed']);

/** Which piece of one analysis list media.get returned. */
export const MediaPage = z.object({
  list: z
    .string()
    .describe(
      "The list paged: transcript.words, beats.beat_seconds, faces.frames, speech.probabilities (one per frame_seconds from start_seconds), speakers.turns, voice.frames, colour.frames, picture.columns (every column alike), or look runs[].frames (each run is cut the same way; first and the counts are the latest run's)",
    ),
  first: z
    .int()
    .describe(
      'Index in the whole list of the first item returned (transcript: the word index clip.add source {words} takes)',
    ),
  returned: z.int(),
  matching: z.int().describe('Items in the time range (the whole list without one)'),
  total: z.int().describe('Items in the whole list'),
  next_offset: z
    .int()
    .nullable()
    .describe('The offset that gives the next page of this range, or null at its end'),
});
export type MediaPage = z.infer<typeof MediaPage>;
/** Where a media came from, as recorded when it was made. */
export const MediaOrigin = z
  .object({
    from: z
      .enum(['upload', 'url', 'path', 'render', 'created', 'still'])
      .describe(
        'upload: a file the user sent; url: downloaded; path: a media root; render: an export.video; created: a create.* tool; still: a frame of a video or an edit',
      ),
    url: z
      .string()
      .optional()
      .describe('url: the address it was downloaded from, without its query string'),
    attached: z
      .boolean()
      .optional()
      .describe('url: the file the user attached in the chat, passed as media.import file'),
    path: z.string().optional().describe('path: the file it was imported from'),
    upload_id: UploadId.optional(),
    file_name: z.string().optional().describe('upload: the name the file was sent with'),
    via: z
      .enum(['media.upload', 'account_page', 'data_uri'])
      .optional()
      .describe(
        'upload: sent through a media.upload link, dropped on the cuttingfloor site, or a data: URI',
      ),
    job_id: JobId.optional().describe('render: the export.video job; created: the create.* job'),
    timeline_id: TimelineId.optional().describe(
      'render: the timeline that was exported; still: the edit the frame is from',
    ),
    media_id: MediaId.optional().describe('still: the video the frame is from'),
    at_seconds: z.number().optional().describe('still: the time of the frame'),
    preset: z.string().optional().describe('render: the export preset'),
    start_seconds: z
      .number()
      .optional()
      .describe('render: the timeline seconds exported from, when not the whole timeline'),
    end_seconds: z.number().optional().describe('render: exported until, end exclusive'),
    sources: z
      .array(
        z.object({
          track_id: z.string().describe('Track of the timeline; outer/inner inside a nested one'),
          kind: z.enum(['video', 'audio']),
          start_seconds: z.number().describe('Seconds into this file'),
          end_seconds: z.number(),
          media_id: MediaId.describe('The media this stretch plays'),
          source_in_seconds: z.number().describe('Seconds into that media'),
          source_out_seconds: z.number(),
          speed: z
            .record(z.string(), z.unknown())
            .optional()
            .describe("The clip's speed change, as clip.set_speed set it"),
        }),
      )
      .optional()
      .describe(
        "render: where each stretch of this file comes from, per track, read from the timeline when it was exported (kept after the timeline expires). With a speed curve, source_in and source_out are the clip's whole source range",
      ),
    tool: z.string().optional().describe('created: the create.* tool that made it'),
    recipe: z
      .string()
      .optional()
      .describe('created: a hash of what it was made from; the same recipe makes the same media'),
    media_ids: z
      .array(MediaId)
      .optional()
      .describe("created: the media it was made from (a cutout's source, a page's assets)"),
  })
  .describe(
    'Where it came from, to tell one version from another: the import source, the export of which timeline, or the create.* tool and the media it was made from',
  );
export type MediaOrigin = z.infer<typeof MediaOrigin>;

/**
 * When the server deletes a file, and the same in words with how long is left. Optional only for
 * results stored before these were given; every new one has both.
 */
const kept = (rule: string) => ({
  kept_until: z.string().optional().describe(`When the server deletes it: ${rule}`),
  expiry: z
    .string()
    .optional()
    .describe('kept_until in words: how long is left, and what keeps it longer or how to keep it'),
});

/** Hosted: whether a file has a cuttingfloor watermark, and what removing the watermark costs. */
export const MarkFields = {
  watermarked: z
    .boolean()
    .optional()
    .describe(
      'True: url is the review copy, with a cuttingfloor watermark; final_url (or export.release) removes the watermark for release_credits, after which every link to it serves the clean file. Absent or false: the file is clean',
    ),
  release_credits: z
    .number()
    .optional()
    .describe('What removing the watermark costs, in credits (priced by finished length)'),
};

/** Hosted, on the result that answers for one watermarked file (an export, media.get). */
export const MarkNoteFields = {
  final_url: z
    .string()
    .optional()
    .describe(
      "While watermarked, the final copy: opening it spends release_credits once from the user's credits, then downloads the file without the watermark (too few credits: a page saying how to get more). Give it to the user beside url, with the price and credits_left",
    ),
  credits_left: z
    .number()
    .nullable()
    .optional()
    .describe("While watermarked, the user's credits now; null when the account has no credit cap"),
  watermark_note: z
    .string()
    .optional()
    .describe(
      'While watermarked, the watermark, its removal price and what the user has, in words',
    ),
};

export const MediaInfo = z.object({
  media_id: MediaId,
  name: z.string(),
  ...MarkFields,
  url: z
    .string()
    .optional()
    .describe('media.get: a signed download of the file itself, once it has one'),
  page_url: z
    .string()
    .optional()
    .describe(
      'media.get: a page that plays or shows the file in any browser, with no sign-in, to give a person; works until expires_at',
    ),
  expires_at: z.string().optional().describe('When url and page_url stop working'),
  ...kept(
    `${span(KEEP_MS.media)} after last use; any use (a read, an edit, a render) pushes it back`,
  ),
  origin: MediaOrigin.optional(),
  created_at: z.string().optional().describe('When it was imported or made'),
  fingerprint: z
    .string()
    .nullable()
    .optional()
    .describe(
      'Identity of the file (BLAKE3 of its size and first, middle and last 4 MB), as export.video gives',
    ),
  status: MediaStatus.describe(
    'importing: not probed yet; processing: usable in edits, proxy still rendering; ready; failed',
  ),
  kind: z.enum(['video', 'audio', 'image', 'font', 'lut']).nullable(),
  extension: z
    .string()
    .optional()
    .describe('The extension its format takes (.png, .mp4), from the file itself, not its name'),
  mime_type: z.string().optional().describe('Its MIME type, likewise'),
  probe: z
    .object({
      format: z.record(z.string(), z.unknown()),
      streams: z.array(z.record(z.string(), z.unknown())),
    })
    .optional()
    .describe(
      'media.get: everything FFprobe read from the file, as it gives it: the format and every stream (codec, pix_fmt, color_space, color_primaries, color_transfer, color_range, bit depth, sample rate, channel layout, tags, side data). Not for fonts and LUTs',
    ),
  font_family: z
    .string()
    .optional()
    .describe('Fonts: the family; use font_media_id in a text style to set text in it'),
  duration_seconds: z.number().nullable(),
  fps: z.object({ num: z.number(), den: z.number() }).nullable(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  has_video: z.boolean(),
  has_audio: z.boolean(),
  codecs: z.object({ video: z.string().nullable(), audio: z.string().nullable() }),
  sound_seconds: z
    .number()
    .optional()
    .describe('How long the sound runs; under duration_seconds, the end is soundless'),
  picture_seconds: z
    .number()
    .optional()
    .describe('How long the picture runs; under duration_seconds, the end has no picture'),
  conform: z
    .array(z.string())
    .describe(
      'Why a mezzanine was made (vfr, rotation, hdr, codec, duration: the file states no length); empty when not needed',
    ),
  analysis: z
    .object({
      loudness_lufs: z.number().nullable().describe('Integrated loudness at import'),
      channels: z.array(ChannelLevels).optional().describe('Each channel at import'),
    })
    .nullable(),
  analyses: z
    .object({
      transcript: z
        .object({
          model: z.string(),
          language: z.string(),
          words: z
            .number()
            .describe('How many words; the words themselves are in transcript.words'),
        })
        .optional(),
      beats: z.object({ bpm: z.number(), beats: z.number() }).optional(),
      faces: z.object({ rate: z.number(), frames_with_faces: z.number() }).optional(),
      speech: z
        .object({ model: z.string(), frames: z.number(), frame_seconds: z.number() })
        .optional(),
      look: z
        .object({ runs: z.number(), frames: z.number(), questions: z.array(z.string()) })
        .optional()
        .describe('frames and questions: the latest run'),
      sounds: z
        .object({ model: z.string(), min_probability: z.number(), heard: z.array(z.string()) })
        .optional()
        .describe('heard: the sounds the latest run found at or above its min_probability'),
      speakers: z.object({ model: z.string(), speakers: z.number(), turns: z.number() }).optional(),
      voice: z
        .record(z.string(), z.unknown())
        .optional()
        .describe('frames, and the summary media.analyze voice gives'),
      colour: z.object({ frames: z.number(), regions: z.array(z.string()) }).optional(),
      picture: z.object({ frames: z.number(), start_seconds: z.number() }).optional(),
    })
    .optional()
    .describe(
      'Summaries of media.analyze results (counts, not data); include puts each in full at the top level',
    ),
  transcript: Transcript.optional().describe(
    'With include ["transcript"]: every word as {text, start_seconds, end_seconds, confidence}',
  ),
  beats: BeatsAnalysis.optional(),
  faces: FacesAnalysis.optional(),
  look: LookAnalysis.optional(),
  pages: z
    .partialRecord(z.enum(ANALYSES), MediaPage)
    .optional()
    .describe(
      'media.get with a range, offset or limit: per included analysis, which piece of its list came back',
    ),
  speech: SpeechAnalysis.optional().describe(
    'With include ["speech"]: the speech probability of every 32 ms frame',
  ),
  sounds: SoundsAnalysis.optional().describe(
    'With include ["sounds"]: the latest media.analyze sounds run, every probability included',
  ),
  warnings: z
    .array(z.string())
    .optional()
    .describe(
      'create.motion and create.still: what went wrong in the page as it rendered (uncaught errors, console errors, files blocked or not found, tags never closed). It rendered anyway',
    ),
  job: z
    .object({
      job_id: JobId,
      tool: z.string(),
      // JobStatus, declared further down.
      status: z.enum(['working', 'completed', 'failed', 'cancelled']),
      progress: z.number().optional(),
      status_message: z.string().optional(),
      seconds_left: z.number().optional(),
    })
    .optional()
    .describe('media.get, while importing or being made: the job doing it'),
  error: ToolError.optional(),
});
export type MediaInfo = z.infer<typeof MediaInfo>;

/** media.get: the media, with the measured analyses include asks for in full. */
export const MediaGetResult = MediaInfo.extend({
  ...MarkNoteFields,
  speakers: SpeakersAnalysis.optional(),
  voice: VoiceAnalysis.optional(),
  colour: ColourAnalysis.optional(),
  picture: PictureAnalysis.optional(),
});
export type MediaGetResult = z.infer<typeof MediaGetResult>;

/** Limits that protect the server: the most of each list one media.list returns. */
export const MEDIA_LIST_LIMIT = 200;

export const MediaListInput = z.object({
  name: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe('Part of a name, any case: only media and uploads whose name holds it'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MEDIA_LIST_LIMIT)
    .default(20)
    .describe('Most media in one answer, most recently used first'),
  offset: z
    .number()
    .int()
    .min(0)
    .default(0)
    .describe('Where a page of media starts: the next_offset of the page before'),
  upload_offset: z
    .number()
    .int()
    .min(0)
    .default(0)
    .describe('Where a page of uploads starts: the next_upload_offset of the page before'),
});

export const MediaListResult = z.object({
  next_offset: z
    .number()
    .int()
    .nullable()
    .describe('offset for the next page of media; null on the last'),
  media: z
    .array(
      z.object({
        media_id: MediaId,
        name: z.string(),
        status: MediaStatus,
        kind: z.enum(['video', 'audio', 'image', 'font', 'lut']).nullable(),
        duration_seconds: z.number().nullable(),
        from: z
          .enum(['upload', 'url', 'path', 'render', 'created'])
          .describe(
            'upload: a file the user sent; url: downloaded; path: a media root; render: an export.video; created: a create.* tool',
          ),
        origin: MediaOrigin,
        bytes: z.number().nullable().describe('Size of the original file'),
        created_at: z.string(),
        expires_at: z
          .string()
          .describe(
            `When the server deletes it: ${span(KEEP_MS.media)} after last use; any use pushes it back`,
          ),
        expiry: z
          .string()
          .describe('expires_at in words: how long is left and what keeps it longer'),
        ...MarkFields,
      }),
    )
    .describe(`Imported and created media, most recently used first (up to ${MEDIA_LIST_LIMIT})`),
  media_count: z
    .number()
    .int()
    .describe('All media held (that match name), including any not listed'),
  uploads: z
    .array(
      z.object({
        upload_id: UploadId,
        name: z.string(),
        received_bytes: z.number(),
        bytes: z.number().nullable().describe('The size given when the upload began, if any'),
        complete: z.boolean().describe('All sent: media.import {source: {upload_id}} takes it'),
        created_at: z.string(),
        expires_at: z.string(),
        expiry: z.string().describe('expires_at in words: how long is left to import it'),
        unpacked_from: UploadId.optional().describe(
          'A file out of a .zip the user sent: the upload_id the .zip had',
        ),
      }),
    )
    .describe(
      `Files sent to the server and not imported yet, newest first (up to ${MEDIA_LIST_LIMIT} a page): through media.upload, or dropped on the cuttingfloor site by the user. A .zip is listed as the files in it`,
    ),
  upload_count: z
    .number()
    .int()
    .describe('All uploads waiting (that match name), including any not listed'),
  next_upload_offset: z
    .number()
    .int()
    .nullable()
    .describe('upload_offset for the next page of uploads; null on the last'),
  storage: z.object({
    used_bytes: z.number().describe('Everything held: uploads, media with its proxies, exports'),
    max_bytes: z
      .number()
      .nullable()
      .describe("This account's storage, in bytes; null for no limit"),
  }),
});

export const MediaDeleteInput = z.object({ media_id: MediaId });

export const MediaDeleteResult = z.object({
  media_id: MediaId,
  deleted: z.literal(true),
  freed_bytes: z
    .number()
    .describe('What it held here: the file, its proxy and mezzanine, and its analyses'),
  storage: z.object({
    used_bytes: z.number(),
    max_bytes: z
      .number()
      .nullable()
      .describe("This account's storage, in bytes; null for no limit"),
  }),
});

export const MediaAnalyzeResult = z.object({
  media_id: MediaId.optional(),
  timeline_id: TimelineId.optional(),
  kind: z.enum(ANALYZE_KINDS),
  summary: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('The summary media.get gives under analyses; look: where each answer holds'),
  model: z.string().optional().describe('look: the judgment model'),
  frames: z.number().optional().describe('look: frames asked about'),
  transcript: Transcript.optional(),
  file: z
    .object({
      name: z.string(),
      url: z.string().describe('Signed download url'),
      page_url: z.string().describe('Shows the file in any browser'),
      expires_at: z.string().describe('When the url stops working'),
      expiry: z.string().describe('When the file goes, in words'),
    })
    .optional()
    .describe('file: the written file'),
  beats: BeatsAnalysis.optional(),
  faces: FacesAnalysis.optional(),
  look: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('look: this run (id, model, questions, frames with answers)'),
  track: z
    .object({
      rate: z.number(),
      points: z.array(
        z.object({
          at_seconds: z.number(),
          x: z.number(),
          y: z.number(),
          w: z.number(),
          h: z.number(),
          found: z.boolean(),
        }),
      ),
    })
    .optional(),
  silences: z
    .array(z.object({ start_seconds: z.number(), end_seconds: z.number() }))
    .optional()
    .describe(
      'silence: media seconds; a stretch after the sound stops (see sound_end_seconds) counts as silent',
    ),
  sound_end_seconds: z
    .number()
    .optional()
    .describe(
      'silence: where the sound stream stops, when it stops before the media ends: past it there is no sound at all',
    ),
  scene_seconds: z.array(z.number()).optional().describe('scenes: cut times, media seconds'),
  scene_scores: z
    .array(z.number())
    .optional()
    .describe('scenes: how much the picture changed at each cut, on the threshold scale'),
  speech: z
    .object({
      model: z.string(),
      min_probability: z.number(),
      spans: z
        .array(z.object({ start_seconds: z.number(), end_seconds: z.number() }))
        .optional()
        .describe(
          'Runs of frames at or above min_probability, seconds. Left out when include leaves it out',
        ),
      frame_seconds: z.number(),
      start_seconds: z.number(),
      probabilities: z
        .array(z.number())
        .optional()
        .describe('Every frame, when short enough to return; media: also media.get include speech'),
    })
    .optional(),
  loudness: LoudnessFacts.extend({
    start_seconds: z.number().describe('Measured from'),
    end_seconds: z.number().nullable().describe('Measured until; null: the end'),
    steps: LevelSteps.optional(),
  }).optional(),
  onsets: OnsetsAnalysis.optional(),
  notes: NotesAnalysis.optional(),
  key: KeyAnalysis.optional(),
  spectrum: SpectrumAnalysis.optional(),
  sounds: SoundsAnalysis.partial({ spans: true, peaks: true })
    .optional()
    .describe('sounds: spans, peaks and scores, each left out when include leaves it out'),
  speakers: SpeakersAnalysis.optional(),
  voice: VoiceAnalysis.optional(),
  colour: ColourAnalysis.optional(),
  picture: PictureAnalysis.optional(),
  picture_size: z
    .object({ width: z.number(), height: z.number() })
    .optional()
    .describe('faces, track, colour: the picture measured, in pixels (a box times it is pixels)'),
  note: z
    .string()
    .optional()
    .describe('In place of the analysis when it is too long to return: where to read it'),
  warnings: z
    .array(z.string())
    .optional()
    .describe(
      'What to know about this run, such as a kind that is going away and what replaces it',
    ),
});

/** Limits that protect the server: the most sound media.correlate reads from each side. */
export const CORRELATE_LIMITS = { maxSeconds: 600, maxOffsetSeconds: 300 } as const;

const SoundRef = z
  .object({
    media_id: MediaId.optional().describe('Imported media (media seconds)'),
    timeline_id: TimelineId.optional().describe("An edit's mix as it plays (timeline seconds)"),
    start_seconds: z.number().min(0).optional().describe('Read from here. Default 0'),
    end_seconds: z.number().min(0).optional().describe('Read until here. Default: the end'),
  })
  .refine((v) => Boolean(v.media_id) !== Boolean(v.timeline_id), {
    message: 'Give exactly one of media_id or timeline_id',
  });

export const MediaCorrelateInput = z.object({
  a: SoundRef.describe('The sound to line up against: the reference'),
  b: SoundRef.describe('The sound whose offset you want'),
  max_offset_seconds: z
    .number()
    .min(0.01)
    .max(CORRELATE_LIMITS.maxOffsetSeconds)
    .describe('Search offsets up to this far either way'),
  idempotency_key: z.string().min(1).max(200).optional(),
});

export const MediaCorrelateResult = z.object({
  offset_seconds: z
    .number()
    .nullable()
    .describe(
      "b's moment t lines up with a's moment t + offset_seconds, each in its own seconds; null when the sounds can't overlap by half within max_offset_seconds",
    ),
  strength: z
    .number()
    .nullable()
    .describe(
      'Correlation of the overlapping sound at that offset, -1 to 1: near 1 the same sound, near 0 unrelated',
    ),
  overlap_seconds: z.number().nullable().describe('How much sound overlaps at that offset'),
  next_best: z
    .object({ offset_seconds: z.number(), strength: z.number() })
    .nullable()
    .describe('The best offset outside the winning peak: close to strength means an unclear match'),
  placement: z
    .string()
    .nullable()
    .optional()
    .describe(
      'offset_seconds as where to place b on a timeline, in plain words. Trust it only once strength and next_best agree: two unrelated files still come back with a placement',
    ),
});

/** A media.seek criterion: a Jev noul, or its instructions alone as a plain statement. */
export const SeekCriterion = z.union([z.string().min(1), z.object(NoulFields).strict()]);

export const MediaSeekInput = z
  .object({
    media_id: MediaId.optional().describe('Seek in imported media (media seconds)'),
    timeline_id: TimelineId.optional().describe(
      'Seek in an edit as it renders (timeline seconds): gaps, cuts, titles and effects included',
    ),
    criteria: z
      .record(JudgeName, SeekCriterion)
      .describe(
        `Name (yours, not shown to the model) to what a matching frame shows: a statement or question about the picture, or {instructions, criteria: {true, false}} to say what counts as yes and as no. Up to ${JUDGE_LIMITS.lookQuestions}, each judged on every frame`,
      ),
    state: z
      .record(JudgeName, JudgeText)
      .optional()
      .describe(
        'Text or JSON entries shown beside `frame` on every frame, by name, for criteria to refer to (a script line, what a term means)',
      ),
    every_seconds: z
      .number()
      .min(0.04)
      .max(3600)
      .optional()
      .describe('Sample a frame this often. Default 1'),
    at_seconds: z
      .array(z.number().min(0))
      .min(1)
      .max(JUDGE_LIMITS.frames)
      .optional()
      .describe('Sample exactly these times instead'),
    start_seconds: z.number().min(0).optional().describe('Start sampling here. Default 0'),
    end_seconds: z.number().min(0).optional().describe('Stop here. Default: the end'),
    with_previous: z
      .boolean()
      .default(false)
      .describe(
        'Also show the frame sampled before, as `previous`, for criteria about change. The first sample is only shown as `previous`',
      ),
    min_probability: z
      .number()
      .min(0)
      .max(1)
      .default(0.5)
      .describe('A frame matches a criterion when its probability is at least this'),
    min_seconds: z
      .number()
      .min(0)
      .max(86_400)
      .optional()
      .describe(
        'matches: only runs at least this long, end_seconds less start_seconds (a run of one sample is 0). Default: every run',
      ),
    include: z
      .array(z.enum(['matches', 'samples']))
      .min(1)
      .optional()
      .describe(
        'Which parts come back: matches, samples (every criterion on every frame, most of a long result). Default both',
      ),
    idempotency_key: z.string().min(1).max(200).optional(),
  })
  .refine((v) => Boolean(v.media_id) !== Boolean(v.timeline_id), {
    message: 'Give exactly one of media_id or timeline_id',
  });

export const MediaSeekResult = z.object({
  media_id: MediaId.optional(),
  timeline_id: TimelineId.optional(),
  model: z.string().describe('The judgment model that judged the frames'),
  frames: z.number().describe('Frames judged'),
  asked: z
    .record(z.string(), z.record(z.string(), z.unknown()))
    .describe('Per criterion: the noul question the judgment model was asked, as sent'),
  matches: z
    .record(
      z.string(),
      z.array(
        z.object({
          start_seconds: z.number().describe('First matching sample'),
          end_seconds: z.number().describe('Last matching sample of the run'),
          peak_seconds: z.number().describe('The sample most likely to match'),
          peak_probability: z.number(),
          uri: z.string().describe('MCP resource: the picture at peak_seconds'),
        }),
      ),
    )
    .optional()
    .describe(
      'Per criterion: runs of consecutive samples that match (at least min_seconds long), in time order; empty when none do. Left out when include leaves it out',
    ),
  samples: z
    .array(
      z.object({
        at_seconds: z.number(),
        probabilities: z.record(z.string(), z.number()).describe('Per criterion, 0 to 1'),
      }),
    )
    .optional()
    .describe(
      'Every judged sample, for your own cut-off or arithmetic. Left out when include leaves it out',
    ),
});

export const MediaListenInput = z
  .object({
    media_id: MediaId.optional().describe('Listen to imported media (media seconds)'),
    timeline_id: TimelineId.optional().describe(
      'Listen to an edit as it plays (timeline seconds): its mix, with cuts, gaps, levels and effects',
    ),
    sounds: z
      .record(JudgeName, z.string().min(1).max(200))
      .describe(
        `Name (yours) to the sound in plain words: what it is, as you would caption it ("laughter", "a crowd cheering", "a door slams", "a phone ringing", "a dog barking", "keyboard typing"). Up to ${SOUNDS_LIMITS.queries}, each listened for in every 40 ms frame`,
      ),
    min_probability: z
      .number()
      .min(0)
      .max(1)
      .default(0.5)
      .describe('A frame matches a sound when its probability is at least this'),
    start_seconds: z
      .number()
      .min(0)
      .optional()
      .describe('Start listening here (media or timeline seconds). Default 0'),
    end_seconds: z.number().min(0).optional().describe('Stop here. Default: the end'),
    step_seconds: z
      .number()
      .min(0.04)
      .max(60)
      .optional()
      .describe(
        'scores: one value per this many seconds (the highest in each). Default 0.04, every frame, coarser when that would be too many',
      ),
    min_seconds: z
      .number()
      .min(0)
      .max(86_400)
      .optional()
      .describe('matches: only runs at least this long. Default: every run'),
    include: z
      .array(z.enum(['matches', 'peaks', 'scores']))
      .min(1)
      .optional()
      .describe(
        'Which parts come back: matches, peaks, scores (every probability, most of a long result). Default all',
      ),
    idempotency_key: z.string().min(1).max(200).optional(),
  })
  .refine((v) => Boolean(v.media_id) !== Boolean(v.timeline_id), {
    message: 'Give exactly one of media_id or timeline_id',
  });

export const MediaListenResult = z.object({
  media_id: MediaId.optional(),
  timeline_id: TimelineId.optional(),
  model: z.string().describe('The sound model that listened'),
  asked: z.record(z.string(), z.string()).describe('Per sound: the words the model was given'),
  matches: z
    .record(z.string(), z.array(SoundSpan))
    .optional()
    .describe(
      'Per sound: runs of 40 ms frames that match (at least min_seconds long), in time order; empty when none do. Left out when include leaves it out',
    ),
  peaks: z
    .record(z.string(), z.number())
    .optional()
    .describe('Per sound: the highest probability anywhere. Left out when include leaves it out'),
  scores: SoundScores.optional(),
  note: z
    .string()
    .optional()
    .describe(
      'What the model can and cannot hear, to read a peak near 0 by; and, when most runs of a sound are very short, how many',
    ),
});

// Create: new media from a recipe. Always a job; the result is a media_id for clip.add.
const createCommon = {
  name: z.string().min(1).max(200).optional(),
  idempotency_key: z.string().min(1).max(200).optional(),
};
const size = (fallback: number) =>
  z.int().min(MOTION_LIMITS.minSize).max(MOTION_LIMITS.maxSize).default(fallback);
const MotionAssets = z
  .array(
    z.object({
      name: z.string().regex(ASSET_NAME).describe('The page refers to it as assets/<name>'),
      media_id: MediaId.describe('An imported image or font'),
    }),
  )
  .max(MOTION_LIMITS.maxAssets)
  .default([]);

export const CreateMotionInput = z.object({
  html: z
    .string()
    .min(1)
    .max(MOTION_LIMITS.maxHtmlBytes)
    .describe(
      'An animated HTML page or fragment laid out at width × height. Anything that animates in a browser renders frame-exactly: CSS animations and transitions, the Web Animations API, SVG, requestAnimationFrame and timers (canvas, WebGL), window.__seek(seconds) for hand-driven drawing. Libraries load from lib/: anime.umd.min.js, three.module.js, lottie.min.js, d3.min.js.',
    ),
  duration_seconds: z.number().positive().max(MOTION_LIMITS.maxSeconds),
  width: size(1920),
  height: size(1080),
  fps: z.number().positive().max(MOTION_LIMITS.maxFps).default(30),
  transparent: z
    .boolean()
    .default(true)
    .describe('Alpha (ProRes 4444) so it composites over video; false gives H.264'),
  assets: MotionAssets,
  ...createCommon,
});

export const CreateStillInput = z.object({
  html: z
    .string()
    .min(1)
    .max(MOTION_LIMITS.maxHtmlBytes)
    .describe('An HTML page or fragment, laid out at width × height'),
  width: size(1920),
  height: size(1080),
  transparent: z.boolean().default(true).describe('Unpainted areas stay transparent'),
  assets: MotionAssets,
  ...createCommon,
});

/** Kokoro's English voices, in speaker-id order: a = American, b = British; f/m = female/male. */
export const VOICES = [
  'af_alloy',
  'af_aoede',
  'af_bella',
  'af_heart',
  'af_jessica',
  'af_kore',
  'af_nicole',
  'af_nova',
  'af_river',
  'af_sarah',
  'af_sky',
  'am_adam',
  'am_echo',
  'am_eric',
  'am_fenrir',
  'am_liam',
  'am_michael',
  'am_onyx',
  'am_puck',
  'am_santa',
  'bf_alice',
  'bf_emma',
  'bf_isabella',
  'bf_lily',
  'bm_daniel',
  'bm_fable',
  'bm_george',
  'bm_lewis',
] as const;

export const CreateVoiceoverInput = z.object({
  text: z.string().trim().min(1).max(5000).describe('What to say, in English'),
  voice: z
    .enum(VOICES)
    .default('af_heart')
    .describe(
      'a/b: American/British; f/m: female/male; the rest is a name, not a description of the voice',
    ),
  speed: z.number().min(0.5).max(2).default(1),
  words: z.boolean().default(true).describe('Time each word'),
  ...createCommon,
});

export const CreateCutoutInput = z.object({
  media_id: MediaId,
  subject: z
    .enum(['auto', 'people', 'any'])
    .default('auto')
    .describe(
      'people: MODNet, fast, for video of people; any: BiRefNet, any subject (products, animals, objects), about 1 s a frame and 3 GB of memory; auto: any for pictures, people for video',
    ),
  smooth: z.number().min(0).max(0.9).default(0.3).describe('Video: steadies the edge'),
  region: z
    .object({
      at_seconds: z.number().min(0).default(0),
      x: z.number().min(0).max(1).optional(),
      y: z.number().min(0).max(1).optional(),
      w: z.number().min(0.005).max(1).optional(),
      h: z.number().min(0.005).max(1).optional(),
      points: z
        .array(
          z.object({
            x: z.number().min(0).max(1),
            y: z.number().min(0).max(1),
            keep: z.boolean().default(true),
          }),
        )
        .max(16)
        .optional(),
    })
    .optional()
    .describe(
      'The item in this box (top-left x, y, size w, h; fractions) and/or at these points (keep false: not it) at at_seconds, outlined through the video (EdgeTAM, ~0.5 s a frame)',
    ),
  ...createCommon,
});

export const CreateStabilizedInput = z.object({
  media_id: MediaId.describe('Video to steady'),
  shakiness: z
    .int()
    .min(1)
    .max(10)
    .default(5)
    .describe('How shaky the footage is: 1 a little, 10 a lot'),
  smoothing: z
    .int()
    .min(0)
    .max(500)
    .default(10)
    .describe(
      'Frames each side the camera path is smoothed over: more is steadier but follows intended moves (pans) more slowly',
    ),
  tripod: z
    .boolean()
    .default(false)
    .describe('Hold the picture still against its first frame, as if on a tripod'),
  edges: z
    .enum(['zoom', 'adaptive_zoom', 'black', 'keep'])
    .default('zoom')
    .describe(
      'What fills the edges steadying moves into view. zoom: one zoom for the whole video, enough to hide them; adaptive_zoom: as little zoom as each moment needs; black: no zoom, black edges; keep: no zoom, edges filled from earlier frames',
    ),
  ...createCommon,
});

/** What protects the server from upscaling: the source size, the size made and the work. */
export const UPSCALE_LIMITS = {
  /** Source pixels a frame (1280x720). */
  sourcePixels: 1280 * 720,
  /** Long edge of the picture made. */
  longEdge: 3840,
  /** Source pixels over all frames: about 50 minutes of work on 8 cores. */
  work: 250_000_000,
} as const;

export const CreateUpscaledInput = z.object({
  media_id: MediaId.describe('Video or image to enlarge'),
  scale: z
    .number()
    .min(1.25)
    .max(4)
    .default(2)
    .describe('How many times wider and taller the result is'),
  denoise: z
    .enum(['light', 'medium', 'strong'])
    .default('medium')
    .describe(
      'How much noise and compression blocking is cleaned while detail is drawn in: light keeps grain and fine texture, strong gives the smoothest picture',
    ),
  ...createCommon,
});

export const CreateStemsInput = z.object({
  media_id: MediaId.describe('Video or audio with sound'),
  stems: z
    .array(z.enum(STEMS))
    .min(1)
    .max(STEMS.length)
    .default(['vocals', 'drums', 'bass', 'other'])
    .describe(
      'vocals: voices, spoken or sung; drums, bass, other: the rest, by kind (other holds everything else: guitars, keys, effects, room noise); no_vocals: all but the voice in one file. Each becomes its own media',
    ),
  ...createCommon,
});

export const CreateStemsResult = z.object({
  media_id: MediaId.describe('The media the stems came from'),
  model: z.string(),
  stems: z
    .record(z.string(), MediaInfo)
    .describe('Per stem asked for: the new audio media (32-bit float WAV, 44.1 kHz stereo)'),
});

export const CreateMatteInput = z
  .object({
    color: Colour.optional().describe('A solid colour'),
    gradient: z
      .object({
        from: Colour,
        to: Colour,
        angle: z.number().min(0).max(360).default(180).describe('Degrees; 180 runs top to bottom'),
        kind: z.enum(['linear', 'radial']).default('linear'),
      })
      .optional(),
    width: size(1920),
    height: size(1080),
    ...createCommon,
  })
  .refine((m) => Boolean(m.color) !== Boolean(m.gradient), {
    message: 'Give either color or gradient',
  });

// Jobs
export const JobStatus = z.enum(['working', 'completed', 'failed', 'cancelled']);

export const JobStarted = z.object({
  job_id: JobId,
  status: JobStatus,
  status_uri: z.string(),
  media_id: MediaId.optional(),
  hint: z.string(),
});

/** Limits that protect the server: the longest one job.get waits for a change. */
export const JOB_WAIT_LIMIT_SECONDS = 50;
/** In a result summary, lists longer than this keep only their first items. */
export const RESULT_SUMMARY_ITEMS = 5;

export const JobFor = z
  .object({
    media_id: MediaId.optional().describe('The media it imports, makes or reads'),
    media_ids: z.array(MediaId).optional().describe('Stems it makes'),
    inputs: z.array(MediaId).optional().describe('Media it is made from'),
    timeline_id: TimelineId.optional(),
    kind: z.string().optional(),
    preset: z.string().optional(),
  })
  .describe('What it is for, known from the start');

export const JobView = z.object({
  job_id: JobId,
  tool: z.string(),
  status: JobStatus,
  status_message: z
    .string()
    .optional()
    .describe(
      'What it is doing; while it waits, its place in the queue and what it waits for (a job slot, a render slot or the sandbox)',
    ),
  progress: z.number().min(0).max(1).optional(),
  for: JobFor.optional(),
  seconds_left: z
    .number()
    .optional()
    .describe(
      'Running: seconds left at its recent rate of progress, once it has moved steadily (later steps may differ)',
    ),
  starts_in_seconds: z
    .number()
    .optional()
    .describe(
      'Queued next in line: seconds until a slot should free, when every job holding one has seconds_left',
    ),
  created_at: z.string(),
  updated_at: z.string(),
  result: z.unknown().optional().describe("The tool's structured result once completed"),
  result_summary: z
    .object({
      value: z.unknown().describe(`Lists cut to ${RESULT_SUMMARY_ITEMS} items, long text cut`),
      cut: z.record(z.string(), z.number()).describe('Path of each cut (a.b.0.c): its full length'),
    })
    .optional()
    .describe('result "summary": the result in brief; result "full" has all of it'),
  error: ToolError.optional(),
});
export const JobRef = z.object({ job_id: JobId });
/** Limits that protect the server: the most jobs one job.get reads. */
export const JOB_GET_LIMIT = 100;
const ResultMode = z
  .enum(['full', 'summary', 'none'])
  .describe(
    'full: the whole result; summary: lists cut to their first items (result_summary); none: status only',
  );
export const JobGetInput = z.object({
  job_id: JobId.optional().describe('One job: the answer is that job'),
  job_ids: z
    .array(JobId)
    .min(1)
    .max(JOB_GET_LIMIT)
    .optional()
    .describe(`Many jobs at once (up to ${JOB_GET_LIMIT}): the answer is {jobs, not_found}`),
  wait_seconds: z
    .number()
    .min(0)
    .max(JOB_WAIT_LIMIT_SECONDS)
    .default(0)
    .describe(
      `Wait up to this long (at most ${JOB_WAIT_LIMIT_SECONDS} s) for any job asked for to finish (its status changes); progress along the way does not end the wait; 0 answers at once`,
    ),
  result: ResultMode.optional().describe(
    'Default full for one job_id; summary for job_ids, so a check on many stays small (full gives them whole)',
  ),
});
export const JobGetManyResult = z.object({
  jobs: z.array(JobView).describe('The jobs found, in the order asked'),
  not_found: z
    .array(z.string())
    .describe(`Ids with no job of yours (finished jobs are kept ${span(KEEP_MS.job)})`),
});
export const JobGetResult = z.union([JobView, JobGetManyResult]);
export const JobListInput = z.object({
  status: JobStatus.optional(),
  tool: z.string().optional().describe('Only jobs of this tool, e.g. media.import'),
  media_id: MediaId.optional().describe(
    'Only jobs for this media (importing, making or reading it)',
  ),
  limit: z.number().int().min(1).max(200).default(50),
  result: ResultMode.default('none').describe(
    'none (default): each job without its result, to find one; summary: lists cut short; full: every result whole',
  ),
});
export const JobListResult = z.object({ jobs: z.array(JobView) });

/** What a long-running tool answers while it works: poll job.get with job_id for the result. */
export const JobHandle = z.object({
  job_id: JobId,
  status: JobStatus,
  status_uri: z.string(),
  media_id: MediaId.optional().describe(
    'The media it is making: an import is usable in edits once its status is processing, a created media once this job completes',
  ),
  hint: z.string(),
});

/**
 * A long-running tool's output: always a JobHandle, so job_id and status are always there. A job
 * already done when the call answers (the same recipe or key again) carries its result.
 */
export function withJob<T extends z.ZodType>(result: T) {
  return JobHandle.extend({
    result: result
      .optional()
      .describe('The result, when status is completed; otherwise job.get gives it once completed'),
  });
}

// Render and export
export const RenderFramesInput = z
  .object({
    timeline_id: TimelineId.optional(),
    media_id: MediaId.optional(),
    at_seconds: z
      .array(seconds)
      .min(1)
      .max(16)
      .describe('Timeline seconds, or media seconds: the frame showing at each'),
    layout: z.enum(['single', 'grid']).default('grid').describe('grid: one contact sheet'),
    long_edge: z.number().int().min(64).max(1920).default(640),
    size: z
      .enum(['preview', 'full'])
      .default('preview')
      .describe('full: the sequence size from original media (long_edge ignored)'),
    format: z
      .enum(['webp', 'png', 'jpeg'])
      .default('webp')
      .describe('jpeg: for places that take nothing else; png: lossless'),
    quality: z
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe('WebP and JPEG, 1–100 (default 82 WebP, 85 JPEG)'),
  })
  .refine((v) => Boolean(v.timeline_id) !== Boolean(v.media_id), {
    message: 'Give exactly one of timeline_id or media_id',
  })
  .refine((v) => v.size !== 'full' || v.at_seconds.length <= 4, {
    message: 'size full renders up to 4 frames at a time',
  });

export const RenderFramesResult = z.object({
  images: z.array(
    z.object({
      uri: z.string().describe('MCP resource for the image'),
      at_seconds: z.array(z.number()).describe('The time of each frame shown, snapped to a frame'),
      url: z.string().describe('Signed download of this image'),
      expires_at: z.string(),
      mime_type: z.string(),
      bytes: z.number(),
    }),
  ),
});

export const CurrentPreset = z.enum([
  'mp4_h264',
  'mp4_h264_fast',
  'mp4_av1',
  'mov_prores_422hq',
  'gif',
  'wav',
  'mp3',
]);

/**
 * Deprecated: preset names before v0.56, still sent by clients that keep the tool list they saw
 * when they connected (ChatGPT does until the user refreshes the app). Until
 * DEPRECATED_PRESETS_END each runs as its format, with a warning to refresh; from then on it is
 * refused with the same advice. Delete these, and the branch in ExportPreset, after that date.
 */
export const DEPRECATED_PRESETS = {
  web_1080p_h264: 'mp4_h264',
  social_9x16_h264: 'mp4_h264',
  review_h264: 'mp4_h264_fast',
  web_1080p_av1: 'mp4_av1',
  master_prores_422hq: 'mov_prores_422hq',
  audio_wav_48k: 'wav',
  audio_mp3: 'mp3',
} as const satisfies Record<string, z.infer<typeof CurrentPreset>>;
export const DEPRECATED_PRESETS_END = '2026-12-15';

// The deprecated branch is accepted but not advertised (server.ts drops deprecated branches).
export const ExportPreset = z
  .union([
    CurrentPreset,
    z
      .enum(Object.keys(DEPRECATED_PRESETS) as [keyof typeof DEPRECATED_PRESETS])
      .meta({ deprecated: true }),
  ])
  .describe(
    'A format; the picture comes out at the sequence size unless overrides set another. video://catalog/presets lists what each takes',
  );

export const ExportOverrides = z
  .object({
    width: z.int().min(16).max(7680).optional(),
    height: z.int().min(16).max(7680).optional(),
    fps: z.number().positive().max(120).optional(),
    bitrate: z
      .string()
      .regex(/^\d+(\.\d+)?[kM]$/)
      .optional()
      .describe('Video bitrate like 8M, instead of constant quality'),
    crf: z.int().min(0).max(63).optional(),
  })
  .describe('Change the preset: a size box (aspect kept), frame rate, bitrate or quality');

export const ExportVideoInput = z.object({
  timeline_id: TimelineId,
  preset: ExportPreset,
  overrides: ExportOverrides.optional(),
  range: z
    .object({ start_seconds: seconds, end_seconds: seconds })
    .optional()
    .describe('Timeline seconds, end exclusive'),
  filename: z
    .string()
    .regex(/^[\w][\w .-]{0,120}$/)
    .optional()
    .describe('Output file name without extension. Default: timeline name and id'),
  overwrite: z.boolean().default(false),
  idempotency_key: z.string().min(1).max(200).optional(),
});

export const ExportTimelineInput = z.object({
  timeline_id: TimelineId,
  format: z
    .enum(['fcpxml', 'otio', 'edl', 'srt', 'vtt'])
    .describe(
      'fcpxml: Final Cut Pro, Resolve; otio: Premiere, Resolve, any OTIO app; edl: CMX 3600; srt/vtt: captions',
    ),
  media: z
    .enum(['reference', 'collect'])
    .default('reference')
    .describe('reference: point at the media where it is; collect: a .zip with the media in it'),
  filename: z
    .string()
    .regex(/^[\w][\w .-]{0,120}$/)
    .optional()
    .describe('Output file name without extension. Default: timeline name and id'),
  overwrite: z.boolean().default(false),
  idempotency_key: z.string().min(1).max(200).optional(),
});

export const ExportTimelineResult = z.object({
  url: z.string().describe('Signed download URL'),
  expires_at: z.string(),
  ...kept(`${span(KEEP_MS.job)} after the export finished`),
  uri: z.string().describe('MCP resource for the output'),
  file: z.string().optional().describe('Where it was written in the exports folder (local mode)'),
  bytes: z.number(),
  format: z.string(),
  mime_type: z.string(),
  media: z.number().describe('Media files referenced (or collected)'),
  warnings: z.array(z.string()).describe('What the format could not carry'),
});

export const ExportResult = z.object({
  url: z.string().describe('Signed download URL'),
  ...MarkFields,
  ...MarkNoteFields,
  page_url: z
    .string()
    .describe(
      'A page that plays the file in any browser, with no sign-in: the link to give a person to watch or share it. Works until expires_at',
    ),
  expires_at: z.string(),
  ...kept(`${span(KEEP_MS.job)} after the export finished`),
  uri: z.string().describe('MCP resource for the output'),
  file: z
    .string()
    .optional()
    .describe('Where the file was written in the exports folder (local mode)'),
  bytes: z.number(),
  frames: z.number(),
  width: z.number().nullable().optional(),
  height: z.number().nullable().optional(),
  preset: CurrentPreset,
  mime_type: z.string(),
  sha256: z.string().optional().describe('SHA-256 of the whole file: equal only for equal bytes'),
  fingerprint: z
    .string()
    .optional()
    .describe('The fingerprint media.get gives the file once imported'),
  qa_note: z
    .string()
    .optional()
    .describe('On a copy for the user to review: check it against their request first, and how'),
});

export const ExportReleaseInput = z
  .object({
    job_id: JobId.optional().describe('An export.video job, or the create.* job that made a media'),
    media_id: MediaId.optional().describe(
      'A media made by an export, a create.* tool or a still: removes the watermark from its own file',
    ),
  })
  .refine((v) => Boolean(v.job_id) !== Boolean(v.media_id), {
    message: 'Pass job_id or media_id, one of them',
  });

export const ExportReleaseResult = z.object({
  job_id: JobId.nullable().describe('The job whose file was released; null for a still'),
  media_id: MediaId.optional().describe('The media, when one was named'),
  credits: z
    .number()
    .describe('Credits this call spent: 0 when the file was already released or never marked'),
  price: z.number().describe('What removing the watermark costs; 0 for a file that never has one'),
  balance: z
    .number()
    .nullable()
    .describe('Credits left after it; null on a plan with no cap, and on a server you run'),
  released_at: z.string(),
  url: z.string().describe('Signed download of the clean file'),
  page_url: z.string().describe('A page that plays the clean file in any browser'),
  expires_at: z.string(),
});

export const QaCheckInput = z.object({
  timeline_id: TimelineId,
  range: z
    .object({ start_seconds: seconds, end_seconds: seconds })
    .optional()
    .describe('Timeline seconds, end exclusive. Default: the whole timeline'),
  black: z
    .object({
      pixel_threshold: z.number().min(0).max(1).describe('A pixel this dark or darker is black'),
      picture_share: z
        .number()
        .min(0)
        .max(1)
        .describe('A frame with this share of black pixels is black'),
      min_seconds: z.number().min(0.01).max(3600),
    })
    .optional()
    .describe('Find black stretches with these settings; left out, none are looked for'),
  silence: z
    .object({
      threshold_db: z.number().min(-100).max(0).describe('Quieter than this, dBFS'),
      min_seconds: z.number().min(0.01).max(3600),
    })
    .optional()
    .describe(
      'Find silent stretches in the mix with these settings; left out, none are looked for',
    ),
  speech: z
    .object({
      min_probability: z
        .number()
        .min(0)
        .max(1)
        .describe('A 32 ms frame of the mix with at least this speech probability is speech'),
    })
    .optional()
    .describe(
      'List every cut with speech facts (Silero VAD on the mix, and the transcript word each clip edge cuts through); left out, cuts are not listed. Only junctions between two clips are listed, so a lone clip reports none and its own head and tail are never examined. A null word means the edge falls between words: that is a clean cut, not a missing reading',
    ),
});

const QaSpan = z.object({ start_seconds: z.number(), end_seconds: z.number() });
/** The most cuts one qa.check lists. */
export const QA_CUTS_LIMIT = 500;
const CutWord = z.object({
  text: z.string(),
  start: z.number().describe('Media seconds'),
  end: z.number(),
  at: z.number().describe('Where the clip edge is, media seconds'),
  seconds_cut: z.number(),
});
export const QaCheckResult = z.object({
  range: QaSpan,
  gaps: z.array(QaSpan).describe('Stretches with no picture on any visible video track'),
  offline_media: z.array(z.string()).describe('Media ids that are offline; nothing was rendered'),
  frames: z
    .object({ expected: z.number(), rendered: z.number() })
    .nullable()
    .describe('null when offline media stopped the render'),
  black: z.array(QaSpan).optional().describe('With black settings: black stretches'),
  silences: z.array(QaSpan).optional().describe('With silence settings: silent stretches'),
  integrated_lufs: z.number().nullable().describe('null below the EBU R128 -70 LUFS gate'),
  true_peak_dbtp: z.number().nullable(),
  cuts: z
    .array(
      z.object({
        seconds: z.number().describe('Timeline seconds of the cut'),
        speech_before: z.number().describe('Speech probability of the mix just before the cut'),
        speech_after: z.number().describe('Speech probability of the mix just after the cut'),
        silence_before_seconds: z
          .number()
          .describe('Seconds without speech before the cut (to the range start if none)'),
        silence_after_seconds: z
          .number()
          .describe('Seconds without speech after the cut (to the range end if none)'),
        edges: z
          .array(
            z.object({
              track_id: z.string(),
              out_clip_id: z.string().nullable().describe('The clip ending here'),
              in_clip_id: z.string().nullable().describe('The clip starting here'),
              out_word: CutWord.nullable().describe(
                'The transcript word the ending clip stops inside; seconds_cut of it is lost',
              ),
              in_word: CutWord.nullable().describe(
                'The transcript word the starting clip begins inside; seconds_cut of it is lost',
              ),
            }),
          )
          .describe('Media clip edges on each track at this cut'),
      }),
    )
    .optional()
    .describe(`With speech settings: every cut in the range, in order (up to ${QA_CUTS_LIMIT})`),
  cuts_total: z.number().optional().describe('With speech settings: how many cuts there are'),
});

type Shape = {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  anyOf?: Shape[];
  oneOf?: Shape[];
  properties?: Record<string, Shape>;
  required?: string[];
  items?: Shape;
};
const SHAPE_LIMIT = 900;
const shapes = new Map<string, string>();
const argsJson = new Map<string, unknown>();

/** An op's arguments as JSON Schema, as edit.batch checks them for keys it does not take. */
export function argsSchema(tool: keyof typeof EditArgs): unknown {
  let json = argsJson.get(tool);
  if (!json) {
    json = z.toJSONSchema(EditArgs[tool], { io: 'input', unrepresentable: 'any' });
    argsJson.set(tool, json);
  }
  return json;
}

/**
 * An op's arguments in brief, from its own schema: `{range: {from: integer, to: integer}, ...}`,
 * `?` after a name that can be left out. What an agent writing an op from memory needs when it
 * guessed a field (seen: range.extract without range, set_animation's in as a string).
 */
export function argsShape(tool: keyof typeof EditArgs): string {
  let shape = shapes.get(tool);
  if (!shape) {
    const full = brief(
      z.toJSONSchema(EditArgs[tool], { io: 'input', unrepresentable: 'any' }) as Shape,
      0,
    );
    shape = full.length > SHAPE_LIMIT ? `${full.slice(0, SHAPE_LIMIT)}…` : full;
    shapes.set(tool, shape);
  }
  return shape;
}

function brief(s: Shape, depth: number): string {
  if (s.const !== undefined) return JSON.stringify(s.const);
  if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join('|');
  const variants = s.anyOf ?? s.oneOf;
  if (variants) return variants.map((v) => brief(v, depth)).join(' | ');
  if (s.type === 'array') return `${s.items ? brief(s.items, depth + 1) : 'any'}[]`;
  if (s.properties) {
    if (depth > 2) return 'object';
    const required = new Set(s.required ?? []);
    const fields = Object.entries(s.properties).map(
      ([k, v]) => `${k}${required.has(k) ? '' : '?'}: ${brief(v, depth + 1)}`,
    );
    return `{${fields.join(', ')}}`;
  }
  return Array.isArray(s.type) ? s.type.join('|') : (s.type ?? 'any');
}
