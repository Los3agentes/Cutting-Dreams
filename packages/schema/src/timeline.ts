import * as z from 'zod/v4';
import {
  BlendMode,
  StoredAnimatable,
  StoredAnimation,
  StoredMask,
  StoredTransform,
  StoredTransition,
  TransitionKind,
} from './compositing.ts';
import { StoredEffect } from './effects.ts';
import { Sequence } from './sequence.ts';
import { StoredWord, TextSpan, TextStyle } from './text.ts';

export const TrackKind = z.enum(['video', 'audio']);
export type TrackKind = z.infer<typeof TrackKind>;

const ticks = z.number().int().nonnegative();

/** What a timeline needs to know about a media item, copied in so the document stands alone. */
export const MediaRef = z.object({
  name: z.string(),
  /** Ticks; null for stills, which have no natural length. */
  duration: ticks.nullable(),
  video: z.boolean(),
  audio: z.boolean(),
  /** Ticks the picture runs, when it stops before duration: later frames have no picture. */
  picture: ticks.optional(),
  /** Ticks the sound runs, when it stops before duration: later frames are silent. */
  sound: ticks.optional(),
  /** Media that is not a picture or sound: fonts for text, LUTs for effects. */
  kind: z.enum(['font', 'lut']).optional(),
});
export type MediaRef = z.infer<typeof MediaRef>;

/**
 * Playback speed: a constant rate or a ramp (rate points over the clip, ticks from its start),
 * optionally reversed. Rate 0 is a freeze frame. Absent means normal speed.
 */
export const StoredSpeed = z.object({
  rate: z.number().min(0).max(100).optional(),
  curve: z
    .array(z.object({ t: z.number().int().nonnegative(), rate: z.number().min(0).max(100) }))
    .min(2)
    .max(64)
    .optional(),
  reverse: z.boolean().optional(),
  /** Absent means pitch is kept when the speed changes. */
  preserve_pitch: z.boolean().optional(),
  /** How the picture makes frames between source frames; absent repeats the nearest one. */
  interpolate: z.enum(['blend', 'motion']).optional(),
});
export type StoredSpeed = z.infer<typeof StoredSpeed>;

/** Speed as tools show it: a ramp's points are at fractions of the clip (0–1). */
export const SpeedView = z.object({
  rate: z.number().min(0).max(100).optional(),
  curve: z
    .array(
      z.object({
        at_fraction: z.number().min(0).max(1),
        rate: z.number().min(0).max(100),
        at_seconds: z
          .number()
          .optional()
          .describe('timeline.get: seconds from the clip start this point falls on'),
        source_seconds: z
          .number()
          .optional()
          .describe('timeline.get: the media seconds showing there'),
      }),
    )
    .min(2)
    .max(64)
    .optional(),
  reverse: z.boolean().optional(),
  preserve_pitch: z.boolean().optional(),
  interpolate: z.enum(['none', 'blend', 'motion']).optional(),
});

const clipFields = {
  id: z.string(),
  kind: TrackKind,
  start: ticks,
  in: ticks,
  duration: z.number().int().positive(),
  link: z.string().nullable(),
  enabled: z.boolean(),
  speed: StoredSpeed.optional(),
  // Audio; absent means unchanged. Gain in dB animates like transform values; pan is -1 (left)
  // to 1 (right); fades are lengths in ticks.
  gain: StoredAnimatable.optional(),
  pan: z.number().min(-1).max(1).optional(),
  fade: z
    .object({
      in: z.number().int().positive().optional(),
      out: z.number().int().positive().optional(),
    })
    .optional(),
  /** Effects on this clip, in order. */
  effects: z.array(StoredEffect).optional(),
  // Video compositing; absent means the default.
  transform: StoredTransform.optional(),
  blend: BlendMode.optional(),
  mask: StoredMask.optional(),
  animation: StoredAnimation.optional(),
};

/**
 * Stored clip. All times are ticks (TICKS_PER_SECOND). `start` is on the timeline, `in` in the
 * source: an imported media item, or another timeline nested in this one (a compound clip),
 * kept by value in the document's `nested` map under `timeline`.
 */
export const StoredClip = z.discriminatedUnion('type', [
  z.object({ ...clipFields, type: z.literal('media'), media_id: z.string() }),
  z.object({ ...clipFields, type: z.literal('timeline'), timeline: z.string() }),
  // Generated pictures: text over transparency. `in` places the text's own clock, so a trim
  // keeps caption words on time.
  z.object({
    ...clipFields,
    type: z.literal('title'),
    text: z.string(),
    style: TextStyle.optional(),
    spans: z.array(TextSpan).optional(),
  }),
  // An adjustment clip has no picture: its effects apply to everything below it while it runs.
  z.object({ ...clipFields, type: z.literal('adjustment') }),
  z.object({
    ...clipFields,
    type: z.literal('caption'),
    text: z.string(),
    words: z.array(StoredWord).optional(),
    style: TextStyle.optional(),
    spans: z.array(TextSpan).optional(),
  }),
]);
export type StoredClip = z.infer<typeof StoredClip>;

export const StoredTrack = z.object({
  id: z.string(),
  kind: TrackKind,
  name: z.string(),
  muted: z.boolean(),
  hidden: z.boolean(),
  locked: z.boolean(),
  clips: z.array(StoredClip),
  transitions: z.array(StoredTransition).optional(),
  /** Effects on every clip of the track. */
  effects: z.array(StoredEffect).optional(),
});
export type StoredTrack = z.infer<typeof StoredTrack>;

export const TimelineOp = z.object({ tool: z.string(), args: z.unknown() });
export type TimelineOp = z.infer<typeof TimelineOp>;

/**
 * The stored timeline document. Immutable: its id is the hash of its canonical JSON, so an
 * edit always makes a new document whose `parent` is the one it was made from.
 * Video tracks are listed bottom to top; audio tracks are mixed.
 */
const docFields = {
  format: z.literal('cuttingfloor.timeline'),
  version: z.literal(2),
  name: z.string(),
  sequence: Sequence,
  tracks: z.array(StoredTrack),
  media: z.record(z.string(), MediaRef),
  next_id: z.number().int().positive(),
  /** Effects on the whole picture (video) and the whole mix (audio). */
  effects: z.array(StoredEffect).optional(),
};

/** A timeline nested in another. Nesting is flattened: every level lives in the root's map. */
export const NestedDoc = z.object(docFields);
export type NestedDoc = z.infer<typeof NestedDoc>;

export const TimelineDoc = z.object({
  ...docFields,
  parent: z.string().nullable(),
  op: TimelineOp.nullable(),
  /** The mix's master gain (dB) and limiter ceiling (dBFS). Absent means untouched. */
  master: z
    .object({ gain: z.number().min(-60).max(40), limit: z.number().min(-20).max(0).optional() })
    .optional(),
  /** Timelines its clips nest, at any depth, by key. Absent when there are none. */
  nested: z.record(z.string(), NestedDoc).optional(),
});
export type TimelineDoc = z.infer<typeof TimelineDoc>;

const seconds = z.number().min(0);

/**
 * Compositing settings in a clip view, in the same shape the clip.set_* tools take. Kept loose
 * here so timeline.get and timeline.load stay small; timeline.load checks every value by
 * replaying them through those tools.
 */
const settings = (tool: string) =>
  z.record(z.string(), z.unknown()).describe(`As ${tool} takes it`);

/**
 * The timeline as tools show it: seconds, end exclusive. Timeline positions sit on the sequence's
 * frames, to 6 places, so one sent back lands on the same frame.
 */
export const ClipView = z.object({
  id: z.string(),
  type: z.enum(['media', 'timeline', 'title', 'caption', 'adjustment']).default('media'),
  kind: TrackKind,
  track_id: z.string(),
  media_id: z.string().optional().describe('For media clips'),
  nested_timeline: z
    .string()
    .optional()
    .describe("For nested timelines (compound clips): a key of the view's `nested` map"),
  text: z.string().optional().describe('For titles and captions'),
  words: z
    .array(
      z.object({
        text: z.string(),
        start_seconds: z.number().describe('Seconds from the clip start'),
        end_seconds: z.number().describe('Seconds from the clip start, exclusive'),
      }),
    )
    .optional()
    .describe('Caption word timings, seconds from the clip start'),
  style: settings('text.set style').optional(),
  spans: z
    .array(z.record(z.string(), z.unknown()))
    .optional()
    .describe('Styled runs, as text.set spans takes them'),
  start_seconds: seconds.describe('Where it starts on the timeline'),
  end_seconds: seconds.describe('Where it ends (exclusive)'),
  source_in_seconds: seconds.describe('Media seconds it starts at'),
  source_out_seconds: seconds.describe(
    'Media seconds it stops before; more or less than the clip length when its speed is changed',
  ),
  link: z.string().nullable().describe('Link group: linked clips move, trim and split together'),
  enabled: z.boolean(),
  speed: settings('clip.set_speed').optional(),
  gain_db: z.unknown().optional().describe('As audio.set_gain takes it'),
  pan: z.number().optional().describe('-1 left to 1 right'),
  fade_in_seconds: z.number().optional().describe('Sound fade in, as audio.fade takes it'),
  fade_out_seconds: z.number().optional().describe('Sound fade out'),
  effects: z
    .array(z.record(z.string(), z.unknown()))
    .optional()
    .describe('{id, name, params, enabled}; params as video://catalog/effects lists them'),
  transform: settings('clip.set_transform').optional(),
  blend: BlendMode.optional(),
  mask: settings('clip.set_mask mask').optional(),
  animation: settings('clip.set_animation').optional(),
});
export type ClipView = z.infer<typeof ClipView>;

export const TrackView = z.object({
  id: z.string(),
  kind: TrackKind,
  name: z.string(),
  muted: z.boolean(),
  hidden: z.boolean(),
  locked: z.boolean(),
  clips: z.array(ClipView),
  transitions: z
    .array(
      z.object({
        id: z.string(),
        from_clip_id: z.string(),
        to_clip_id: z.string(),
        kind: TransitionKind,
        start_seconds: seconds.describe('Timeline seconds'),
        end_seconds: seconds.describe('Timeline seconds, exclusive'),
      }),
    )
    .optional()
    .describe('Transitions at cuts, end exclusive'),
  effects: z.array(z.record(z.string(), z.unknown())).optional().describe('Effects on every clip'),
});
export type TrackView = z.infer<typeof TrackView>;

export const MediaRefView = z.object({
  name: z.string(),
  duration_seconds: z.number().min(0).nullable().describe('Length of the media; null for stills'),
  video: z.boolean(),
  audio: z.boolean(),
});

const viewFields = {
  name: z.string(),
  sequence: Sequence,
  duration_seconds: seconds.describe('Timeline length'),
  tracks: z.array(TrackView).describe('Video tracks bottom to top, then audio tracks'),
  media: z.record(z.string(), MediaRefView),
  effects: z
    .array(z.record(z.string(), z.unknown()))
    .optional()
    .describe('Effects on the whole picture and mix'),
};

export const NestedView = z.object(viewFields);
export type NestedView = z.infer<typeof NestedView>;

export const TimelineView = z.object({
  timeline_id: z.string(),
  parent: z.string().nullable(),
  ...viewFields,
  master: z.object({ gain_db: z.number(), limit_db: z.number().optional() }).optional(),
  // Loose here to keep timeline.get and timeline.load small; timeline.load checks each entry
  // against NestedView.
  nested: z
    .record(z.string(), z.record(z.string(), z.unknown()))
    .optional()
    .describe(
      'Timelines nested as compound clips, at any depth: each has this shape without timeline_id, parent or nested',
    ),
});
export type TimelineView = z.infer<typeof TimelineView>;

/** What `timeline.load` accepts: a view from `timeline.get`, without the ids it will recompute. */
export const TimelineInput = TimelineView.omit({
  timeline_id: true,
  parent: true,
  duration_seconds: true,
})
  .extend({
    timeline_id: z.string().optional(),
    parent: z.string().nullable().optional(),
    duration_seconds: seconds.optional().describe('Not used: worked out from the clips'),
  })
  .describe('A timeline as returned by timeline.get');
export type TimelineInput = z.infer<typeof TimelineInput>;

export const Change = z.object({
  id: z.string(),
  type: z.enum(['clip', 'track', 'transition', 'effects', 'master', 'sequence', 'name']),
  change: z.enum(['added', 'removed', 'modified']),
  /**
   * Where an added or modified clip or transition now sits (timeline seconds, end exclusive), so
   * a follow-up edit needs no timeline.get. A removed clip gives the track it was on.
   */
  track_id: z.string().optional(),
  start_seconds: z.number().optional(),
  end_seconds: z.number().optional(),
  /** Transitions: what kind it is. */
  kind: z.string().optional(),
});
export type Change = z.infer<typeof Change>;
