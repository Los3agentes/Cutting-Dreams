import {
  type Animatable,
  CfError,
  EASES,
  type Ease,
  type EditArgsOf,
  type EditTool,
  EFFECTS,
  type EffectSpec,
  effectNamesText,
  effectParamsSchema,
  effectParamsText,
  type FrameRate,
  span as inWords,
  KEEP_MS,
  MASK_DEFAULTS,
  MASK_LIMITS,
  MASK_NUMBERS,
  type MediaRef,
  type NestedDoc,
  type Sequence,
  type StoredAnimatable,
  type StoredAnimation,
  type StoredClip,
  type StoredCorners,
  type StoredEffect,
  type StoredMask,
  type StoredMaskShape,
  type StoredPoints,
  type StoredSpeed,
  type StoredTrack,
  type StoredTransform,
  type StoredTransition,
  type TextSpan,
  type TextStyle,
  TICKS_PER_SECOND,
  type TimelineDoc,
  TRANSFORM_DEFAULTS,
  TRANSFORM_LIMITS,
  TRANSFORM_NUMBERS,
  type TrackKind,
  textWords,
} from '@cuttingfloor/schema';
import { checkKeyframes, loopPlays, sample, toStoredAnim, toViewAnim } from './animate.ts';
import { extended, frameSource, inBetween, meanRate, ratePoints, span, subclip } from './speed.ts';
import { parseSubtitles } from './subtitles.ts';
import { frameAt, frameSeconds, framesToTicks, ticksPerFrame } from './time.ts';

/** Looks up media an edit refers to. Returns undefined for unknown ids. */
export type MediaResolver = (mediaId: string) => MediaRef | undefined;

/** Looks up a stored timeline an edit nests. Returns undefined for unknown or expired ids. */
export type TimelineResolver = (timelineId: string) => TimelineDoc | undefined;

/** What is known about a media item beyond its streams, from media.analyze. */
export interface MediaFacts {
  /** Transcript words (source seconds), from media.analyze. */
  words?: Array<{ text: string; start_seconds: number; end_seconds: number }>;
  /** The picture's frame rate, for media with one. */
  fps?: { num: number; den: number };
}

/** What is known about a media item beyond its streams; undefined when nothing is. */
export type FactsResolver = (mediaId: string) => MediaFacts | undefined;

/** What a nested timeline looks like as a source: its length and whether it has picture and sound. */
export function nestedRef(n: NestedDoc): MediaRef {
  const has = (kind: TrackKind) =>
    n.tracks.some((t) => t.kind === kind && t.clips.some((c) => c.enabled));
  return { name: n.name, duration: timelineEnd(n), video: has('video'), audio: has('audio') };
}

/** What a clip plays: its media, or the timeline it nests. */
export function clipSource(
  doc: Pick<TimelineDoc, 'media' | 'nested'>,
  clip: StoredClip,
): MediaRef | undefined {
  if (clip.type === 'media') return doc.media[clip.media_id];
  if (clip.type === 'timeline') {
    const nested = doc.nested?.[clip.timeline];
    return nested ? nestedRef(nested) : undefined;
  }
  // Text is generated: a picture with no natural length.
  return { name: clip.type, duration: null, video: true, audio: false };
}

export interface OpOutcome {
  clip_id?: string;
  clip_ids?: string[];
  track_id?: string;
  /** Timeline tick the preview centres on. */
  focus: number;
  /** Temporal edits preview as a filmstrip around `focus`; others as a still. */
  temporal: boolean;
  /** Audio edits preview as a waveform of this timeline span (ticks). */
  audio?: { start: number; end: number };
  warnings: string[];
}

const STILL_DEFAULT_SECONDS = 5;

/** A fresh document with empty tracks. */
export function newTimeline(
  name: string,
  sequence: Sequence,
  tracks: { video: number; audio: number },
): TimelineDoc {
  ticksPerFrame(sequence.fps);
  const doc: TimelineDoc = {
    format: 'cuttingfloor.timeline',
    version: 2,
    name,
    sequence,
    tracks: [],
    media: {},
    next_id: 1,
    parent: null,
    op: null,
  };
  for (let i = 0; i < tracks.video; i++) addTrack(doc, 'video');
  for (let i = 0; i < tracks.audio; i++) addTrack(doc, 'audio');
  return doc;
}

/**
 * Applies one edit to `doc` in place. Callers pass a copy; documents are immutable once stored.
 * Throws CfError for invalid edits, leaving the copy unusable.
 */
export function applyEdit<T extends EditTool>(
  doc: TimelineDoc,
  tool: T,
  args: EditArgsOf<T>,
  media: MediaResolver,
  timelines: TimelineResolver = () => undefined,
  facts: FactsResolver = () => undefined,
): OpOutcome {
  const handlers: {
    [K in EditTool]: (
      doc: TimelineDoc,
      a: EditArgsOf<K>,
      m: MediaResolver,
      t: TimelineResolver,
      s: FactsResolver,
    ) => OpOutcome;
  } = {
    'timeline.set_sequence': setSequence,
    'track.add': trackAdd,
    'track.remove': trackRemove,
    'track.set': trackSet,
    'clip.add': clipAdd,
    'clip.remove': clipRemove,
    'clip.move': clipMove,
    'clip.trim': clipTrim,
    'clip.split': clipSplit,
    'clip.link': clipLink,
    'clip.unlink': clipUnlink,
    'clip.set_enabled': clipSetEnabled,
    'clip.set_speed': clipSetSpeed,
    'clip.freeze': clipFreeze,
    'clip.roll': clipRoll,
    'clip.slip': clipSlip,
    'clip.slide': clipSlide,
    'clip.replace': clipReplace,
    'range.lift': (d, a) => rangeRemove(d, a, false),
    'range.extract': (d, a) => rangeRemove(d, a, true),
    'title.add': titleAdd,
    'caption.add': (d, a, _m, _t, s) => captionAdd(d, a, s),
    'text.set': textSet,
    'audio.set_gain': audioSetGain,
    'audio.set_pan': audioSetPan,
    'audio.fade': audioFade,
    'audio.set_master': audioSetMaster,
    'filter.add': filterAdd,
    'filter.set': filterSet,
    'filter.remove': filterRemove,
    'adjustment.add': adjustmentAdd,
    'transition.add': transitionAdd,
    'transition.set': transitionSet,
    'transition.remove': transitionRemove,
    'clip.set_transform': clipSetTransform,
    'clip.set_blend': clipSetBlend,
    'clip.set_mask': clipSetMask,
    'clip.set_animation': clipSetAnimation,
  };
  const handler = handlers[tool] as (
    d: TimelineDoc,
    a: EditArgsOf<T>,
    m: MediaResolver,
    t: TimelineResolver,
    s: FactsResolver,
  ) => OpOutcome;
  const outcome = handler(doc, args, media, timelines, facts);
  pruneMedia(doc);
  outcome.warnings.push(...tidyTransitions(doc));
  return outcome;
}

// ---------------------------------------------------------------------------- helpers

/** Ticks as the seconds tools show. */
function shown(ticks: number): number {
  return Math.round((ticks / TICKS_PER_SECOND) * 1e6) / 1e6;
}

/** A timeline time in seconds, as ticks on the sequence's nearest frame. */
function at(seconds: number, fps: FrameRate): number {
  return framesToTicks(frameAt(seconds, fps), fps);
}

/** A length in seconds as whole frames: at least `min` of them, or refused. */
function lengthFrames(seconds: number, fps: FrameRate, name: string, min = 1): number {
  const frames = frameAt(seconds, fps);
  if (frames < min) {
    throw new CfError(
      'bad_request',
      `${name} ${seconds} is under ${min === 1 ? 'one frame' : `${min} frames`} of this sequence (${frameSeconds(min, fps)} s at ${fps.num}/${fps.den} fps)`,
    );
  }
  return frames;
}

function nextId(doc: TimelineDoc, prefix: string): string {
  const id = `${prefix}${doc.next_id}`;
  doc.next_id += 1;
  return id;
}

function addTrack(doc: TimelineDoc, kind: TrackKind, name?: string): StoredTrack {
  const count = doc.tracks.filter((t) => t.kind === kind).length;
  const track: StoredTrack = {
    id: nextId(doc, 't'),
    kind,
    name: name ?? `${kind === 'video' ? 'V' : 'A'}${count + 1}`,
    muted: false,
    hidden: false,
    locked: false,
    clips: [],
  };
  // Video tracks stay before audio tracks; a new track goes on top of its kind.
  const lastOfKind = doc.tracks.map((t) => t.kind).lastIndexOf(kind);
  const at = lastOfKind >= 0 ? lastOfKind + 1 : kind === 'video' ? 0 : doc.tracks.length;
  doc.tracks.splice(at, 0, track);
  return track;
}

function getTrack(doc: TimelineDoc, id: string): StoredTrack {
  const track = doc.tracks.find((t) => t.id === id);
  if (!track) {
    throw new CfError('not_found', `No track ${id}`, {
      hint: `Tracks: ${doc.tracks.map((t) => `${t.id} (${t.kind} ${t.name})`).join(', ') || 'none'}`,
    });
  }
  return track;
}

interface Located {
  track: StoredTrack;
  clip: StoredClip;
}

function locate(doc: TimelineDoc, clipId: string): Located {
  for (const track of doc.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return { track, clip };
  }
  const ids = doc.tracks.flatMap((t) => t.clips.map((c) => c.id));
  throw new CfError('not_found', `No clip ${clipId}`, {
    hint: ids.length ? `Clips: ${ids.slice(0, 40).join(', ')}` : 'The timeline has no clips',
  });
}

/** The clip plus every clip linked to it. */
function group(doc: TimelineDoc, clipId: string): Located[] {
  const first = locate(doc, clipId);
  if (!first.clip.link) return [first];
  const link = first.clip.link;
  return doc.tracks.flatMap((track) =>
    track.clips.filter((c) => c.link === link).map((clip) => ({ track, clip })),
  );
}

function assertUnlocked(track: StoredTrack): void {
  if (track.locked) {
    throw new CfError('bad_request', `Track ${track.id} (${track.name}) is locked`, {
      hint: `Unlock it with track.set {track_id: "${track.id}", locked: false}`,
    });
  }
}

const end = (c: StoredClip) => c.start + c.duration;

function sortTrack(track: StoredTrack): void {
  track.clips.sort((a, b) => a.start - b.start);
}

function trackEnd(track: StoredTrack): number {
  return track.clips.reduce((max, c) => Math.max(max, end(c)), 0);
}

function removeClip(track: StoredTrack, clip: StoredClip): void {
  track.clips = track.clips.filter((c) => c !== clip);
}

/** A copy of `c` showing a different part of its source: new `in`, duration and speed. */
function retimed(
  c: StoredClip,
  timing: { in: number; duration: number; speed?: StoredSpeed | undefined },
  extra: { id?: string; start?: number } = {},
): StoredClip {
  const copy: StoredClip = { ...c, ...extra, in: timing.in, duration: timing.duration };
  if (timing.speed) copy.speed = timing.speed;
  else delete copy.speed;
  return copy;
}

/** Changes a clip's timing in place. */
function setTiming(
  c: StoredClip,
  timing: { in: number; duration: number; speed?: StoredSpeed | undefined },
): void {
  c.in = timing.in;
  c.duration = timing.duration;
  if (timing.speed) c.speed = timing.speed;
  else delete c.speed;
}

/** Moves one edge of a clip by `delta` ticks (positive is later), cutting or growing its content. */
function moveEdge(c: StoredClip, edge: 'start' | 'end', delta: number): void {
  if (delta === 0) return;
  const grow = edge === 'end' ? delta > 0 : delta < 0;
  const by = Math.abs(delta);
  if (c.duration - (grow ? 0 : by) <= 0) {
    throw new CfError('bad_request', `Trim would leave clip ${c.id} with no frames`);
  }
  if (grow) setTiming(c, extended(c, edge, by));
  else setTiming(c, edge === 'end' ? subclip(c, 0, c.duration - by) : subclip(c, by, c.duration));
  if (edge === 'start') c.start += delta;
}

/**
 * Clears [from, to) on a track, cutting clips that cross the edges (overwrite edit). Returns
 * the right-hand pieces it made from clips that crossed `from`.
 */
function clearRange(doc: TimelineDoc, track: StoredTrack, from: number, to: number): StoredClip[] {
  const kept: StoredClip[] = [];
  const made: StoredClip[] = [];
  for (const c of track.clips) {
    const cEnd = end(c);
    if (cEnd <= from || c.start >= to) {
      kept.push(c);
      continue;
    }
    const left = c.start < from ? retimed(c, subclip(c, 0, from - c.start)) : undefined;
    if (left) kept.push(left);
    if (cEnd > to) {
      const right = retimed(c, subclip(c, to - c.start, c.duration), {
        id: left ? nextId(doc, 'c') : c.id,
        start: to,
      });
      if (left) {
        splitAnimation(left, right);
        renumberEffects(doc, right);
        made.push(right);
      } else dropAnimation(right, 'in');
      kept.push(right);
    } else if (left) dropAnimation(left, 'out');
  }
  track.clips = kept;
  sortTrack(track);
  return made;
}

/** Splits the clip that crosses `at`, if any. Returns the new right-hand clip. */
function splitTrackAt(doc: TimelineDoc, track: StoredTrack, at: number): StoredClip | undefined {
  const c = track.clips.find((x) => x.start < at && end(x) > at);
  if (!c) return undefined;
  const left = at - c.start;
  const right = retimed(c, subclip(c, left, c.duration), { id: nextId(doc, 'c'), start: at });
  renumberEffects(doc, right);
  setTiming(c, subclip(c, 0, left));
  splitAnimation(c, right);
  track.clips.push(right);
  sortTrack(track);
  return right;
}

/** A copied clip gets its own effect ids, so every effect id stays unique. */
function renumberEffects(doc: TimelineDoc, clip: StoredClip): void {
  if (clip.effects) clip.effects = clip.effects.map((e) => ({ ...e, id: nextId(doc, 'f') }));
}

/** An entrance stays on the left half of a cut, an exit on the right half. */
function splitAnimation(left: StoredClip, right: StoredClip): void {
  dropAnimation(left, 'out');
  dropAnimation(right, 'in');
}

function dropAnimation(clip: StoredClip, part: 'in' | 'out'): void {
  if (!clip.animation?.[part]) return;
  const { [part]: _gone, ...rest } = clip.animation;
  if (Object.keys(rest).length) clip.animation = rest;
  else delete clip.animation;
}

/** Moves every clip starting at or after `at` by `delta` (except `skip`). */
function shiftFrom(track: StoredTrack, at: number, delta: number, skip?: StoredClip): void {
  if (delta === 0) return;
  for (const c of track.clips) {
    if (c !== skip && c.start >= at) c.start += delta;
  }
  if (track.clips.some((c) => c.start < 0)) {
    throw new CfError('bad_request', 'The edit would move clips before 0 s');
  }
  sortTrack(track);
}

/** Puts a clip on a track with overwrite or insert semantics. */
function place(
  doc: TimelineDoc,
  track: StoredTrack,
  clip: StoredClip,
  mode: 'overwrite' | 'insert',
): void {
  if (mode === 'insert') {
    splitTrackAt(doc, track, clip.start);
    shiftFrom(track, clip.start, clip.duration);
  } else {
    clearRange(doc, track, clip.start, end(clip));
  }
  track.clips.push(clip);
  sortTrack(track);
}

/**
 * Places a new clip over what is on its track (overwrite), saying what that did to each clip it
 * covered: cut shorter, split around it, or removed. A title on a busy track is an easy mistake.
 */
function placeOver(doc: TimelineDoc, track: StoredTrack, clip: StoredClip): string[] {
  const f = shown;
  const before = new Set(track.clips.map((c) => c.id));
  const covered = track.clips
    .filter((c) => c.start < end(clip) && end(c) > clip.start)
    .map((c) => ({ id: c.id, start: c.start, end: end(c) }));
  place(doc, track, clip, 'overwrite');
  return covered.map((was) => {
    // What is left of it: the clip under its own id, and the part after the new clip when it
    // reached past it (a new id when it was split around the new clip).
    const pieces = track.clips.filter(
      (c) =>
        c !== clip &&
        (c.id === was.id ||
          (!before.has(c.id) &&
            c.start === end(clip) &&
            was.start < end(clip) &&
            was.end > end(clip))),
    );
    const where = `${was.id} on ${track.id} (${f(was.start)}–${f(was.end)} s)`;
    return pieces.length
      ? `${clip.id} covers part of ${where}, which now plays ${pieces.map((c) => `${f(c.start)}–${f(end(c))} s`).join(' and ')}. To show both, put one on another track or move it`
      : `${clip.id} replaced ${where}, which is gone. To show both, put one on another track or move it`;
  });
}

/** Takes clips off their tracks; with ripple, later clips close each gap (latest gap first). */
function removeAndRipple(members: Located[], ripple: boolean): void {
  for (const { track, clip } of members) removeClip(track, clip);
  if (!ripple) return;
  const byStartDesc = [...members].sort((x, y) => y.clip.start - x.clip.start);
  for (const { track, clip } of byStartDesc) shiftFrom(track, end(clip), -clip.duration);
}

function neighbours(track: StoredTrack, clip: StoredClip): { prevEnd: number; nextStart: number } {
  let prevEnd = 0;
  let nextStart = Number.POSITIVE_INFINITY;
  for (const c of track.clips) {
    if (c === clip) continue;
    if (end(c) <= clip.start) prevEnd = Math.max(prevEnd, end(c));
    else if (c.start >= end(clip)) nextStart = Math.min(nextStart, c.start);
  }
  return { prevEnd, nextStart };
}

function checkSourceRange(doc: TimelineDoc, clip: StoredClip): void {
  const media = clipSource(doc, clip);
  if (
    clip.in < 0 &&
    (clip.type === 'title' || clip.type === 'caption' || clip.type === 'adjustment')
  ) {
    const what = clip.type === 'adjustment' ? 'an adjustment clip' : `a ${clip.type}`;
    throw new CfError(
      'bad_request',
      `Clip ${clip.id} is ${what}: its start can't be trimmed earlier than where it was added`,
      {
        hint: `To start it earlier, clip.move it to the new start, then clip.trim its end to where it should end${clip.type === 'adjustment' ? '' : `, or add it again with ${clip.type}.add at the new frame`}`,
      },
    );
  }
  if (clip.in < 0) {
    throw new CfError(
      'bad_request',
      `Clip ${clip.id} would start before the beginning of its media`,
      {
        hint: 'Trim less, or use a later source in-point',
      },
    );
  }
  // A freeze frame covers no source span but still needs the frame it holds.
  const last = clip.in + Math.max(span(clip), 1);
  if (media?.duration != null) {
    const tpf = ticksPerFrame(doc.sequence.fps);
    const frames = mediaFrames(media.duration, tpf);
    if (last > frames * tpf) {
      throw new CfError(
        'bad_request',
        `Clip ${clip.id} would play its media from ${shown(clip.in)} s to ${shown(last)} s, past its end at ${shown(media.duration)} s`,
        {
          hint: 'Source times are media seconds (as media.get, media.seek and transcripts give them)',
          detail: {
            source_in_seconds: shown(clip.in),
            source_out_seconds: shown(last),
            media_duration_seconds: shown(media.duration),
          },
        },
      );
    }
  }
}

/** Removes media and nested timelines no clip uses, so equal timelines hash equal. */
function pruneMedia(doc: TimelineDoc): void {
  const clips = doc.tracks.flatMap((t) => t.clips);
  const used = new Set(clips.flatMap((c) => (c.type === 'media' ? [c.media_id] : [])));
  for (const id of Object.keys(doc.media)) if (!used.has(id)) delete doc.media[id];
  if (!doc.nested) return;
  const reached = new Set<string>();
  const visit = (cs: StoredClip[]) => {
    for (const c of cs) {
      if (c.type !== 'timeline' || reached.has(c.timeline)) continue;
      reached.add(c.timeline);
      visit(doc.nested?.[c.timeline]?.tracks.flatMap((t) => t.clips) ?? []);
    }
  };
  visit(clips);
  for (const key of Object.keys(doc.nested)) if (!reached.has(key)) delete doc.nested[key];
  if (!Object.keys(doc.nested).length) delete doc.nested;
}

/** Drops link ids that no longer join at least two clips. */
function tidyLinks(doc: TimelineDoc): void {
  const counts = new Map<string, number>();
  for (const t of doc.tracks)
    for (const c of t.clips) if (c.link) counts.set(c.link, (counts.get(c.link) ?? 0) + 1);
  for (const t of doc.tracks)
    for (const c of t.clips) if (c.link && (counts.get(c.link) ?? 0) < 2) c.link = null;
}

const ok = (focus: number, extra: Partial<OpOutcome> = {}): OpOutcome => ({
  focus,
  temporal: false,
  warnings: [],
  ...extra,
});

// ---------------------------------------------------------------------------- operations

function setSequence(doc: TimelineDoc, a: EditArgsOf<'timeline.set_sequence'>): OpOutcome {
  ticksPerFrame(a.sequence.fps);
  for (const [id, n] of Object.entries(doc.nested ?? {}))
    assertSameShape(a.sequence, n.sequence, id);
  doc.sequence = a.sequence;
  return ok(0);
}

function trackAdd(doc: TimelineDoc, a: EditArgsOf<'track.add'>): OpOutcome {
  const track = addTrack(doc, a.kind, a.name);
  return ok(0, { track_id: track.id });
}

function trackRemove(doc: TimelineDoc, a: EditArgsOf<'track.remove'>): OpOutcome {
  const track = getTrack(doc, a.track_id);
  assertUnlocked(track);
  doc.tracks = doc.tracks.filter((t) => t !== track);
  tidyLinks(doc);
  return ok(0, { track_id: track.id });
}

function trackSet(doc: TimelineDoc, a: EditArgsOf<'track.set'>): OpOutcome {
  const track = getTrack(doc, a.track_id);
  if (a.name !== undefined) track.name = a.name;
  if (a.muted !== undefined) track.muted = a.muted;
  if (a.hidden !== undefined) track.hidden = a.hidden;
  if (a.locked !== undefined) track.locked = a.locked;
  const first = track.clips[0];
  return ok(first ? first.start : 0, { track_id: track.id });
}

/** Copies a timeline into `doc.nested` (with everything it nests) and returns its key. */
function nest(doc: TimelineDoc, id: string, resolveTimeline: TimelineResolver): string {
  const source = resolveTimeline(id);
  if (!source) {
    throw new CfError('not_found', `No timeline ${id} to nest`, {
      hint: `Timelines expire ${inWords(KEEP_MS.timeline)} after last use; timeline.load brings one back`,
    });
  }
  // A nested timeline keeps its own effects; its master belongs to it as a top level only.
  const { parent: _p, op: _o, nested, master: _master, ...body } = source;
  assertSameShape(doc.sequence, body.sequence, id);
  doc.nested = { ...doc.nested, ...nested, [id]: body };
  if (!timelineEnd(body)) {
    throw new CfError('bad_request', `Timeline ${id} is empty, so there is nothing to nest`);
  }
  return id;
}

/**
 * A nested timeline renders inside its parent's frame, so it must have the same shape (any size
 * of it). Another shape is a render placed like footage instead.
 */
function assertSameShape(outer: Sequence, inner: Sequence, id: string): void {
  if (Math.abs(outer.width * inner.height - inner.width * outer.height) <= outer.height) return;
  throw new CfError(
    'bad_request',
    `Timeline ${id} is ${inner.width}x${inner.height}, a different shape from this ${outer.width}x${outer.height} sequence, so it can't nest`,
    {
      hint: `Render it and place the render: export.video {timeline_id: "${id}"}, then media.import {source: {job_id}} and clip.add the media (clip.set_transform fit: cover to fill)`,
    },
  );
}

/** A source range in frames covering transcript words i to j. */
function wordRange(
  [i, j]: [number, number],
  mediaId: string,
  facts: FactsResolver,
  fps: { num: number; den: number },
): { in: number; out: number } {
  const words = facts(mediaId)?.words;
  if (!words?.length) {
    throw new CfError('bad_request', `Media ${mediaId} has no transcript`, {
      hint: 'Run media.analyze {kind: "transcript"} on it first',
    });
  }
  const a = words[i];
  const b = words[j];
  if (!a || !b || j < i) {
    throw new CfError('bad_request', `Words ${i} to ${j} are not in the transcript`, {
      hint: `It has words 0 to ${words.length - 1}`,
    });
  }
  const rate = fps.num / fps.den;
  return {
    in: Math.floor(a.start_seconds * rate),
    out: Math.max(Math.floor(a.start_seconds * rate) + 1, Math.ceil(b.end_seconds * rate)),
  };
}

function clipAdd(
  doc: TimelineDoc,
  a: EditArgsOf<'clip.add'>,
  resolve: MediaResolver,
  resolveTimeline: TimelineResolver,
  facts: FactsResolver,
): OpOutcome {
  if (Boolean(a.media_id) === Boolean(a.nested_timeline_id)) {
    throw new CfError('bad_request', 'Give media_id or nested_timeline_id, not both');
  }
  const key = a.nested_timeline_id ? nest(doc, a.nested_timeline_id, resolveTimeline) : undefined;
  const mediaId = a.media_id ?? '';
  const media = key ? nestedRef(doc.nested?.[key] as NestedDoc) : resolve(mediaId);
  if (!media) {
    throw new CfError('not_found', `No media ${mediaId}`, {
      hint: 'Import it first with media.import; media expires 7 days after last use',
    });
  }
  if (!key) doc.media[mediaId] = media;
  const primary = getTrack(doc, a.track_id);
  const kinds: TrackKind[] =
    a.av === 'linked'
      ? ([media.video ? 'video' : null, media.audio ? 'audio' : null].filter(
          Boolean,
        ) as TrackKind[])
      : [a.av];
  if (!kinds.includes(primary.kind)) {
    const has = [media.video && 'video', media.audio && 'audio'].filter(Boolean).join(' and ');
    throw new CfError(
      'bad_request',
      `Track ${primary.id} is a ${primary.kind} track, but this clip has no ${primary.kind}`,
      {
        hint: has
          ? `The media has ${has}; pick a matching track or set av`
          : 'It has no picture or sound: a font is used through font_media_id in a text style',
      },
    );
  }
  if (a.av !== 'linked' && !(a.av === 'video' ? media.video : media.audio)) {
    throw new CfError('bad_request', `The media has no ${a.av} stream`);
  }
  const targets = new Map<TrackKind, StoredTrack>([[primary.kind, primary]]);
  for (const kind of kinds) {
    if (targets.has(kind)) continue;
    const other = a.link_track_id
      ? getTrack(doc, a.link_track_id)
      : (doc.tracks.find((t) => t.kind === kind) ?? addTrack(doc, kind));
    if (other.kind !== kind) {
      throw new CfError('bad_request', `link_track_id ${other.id} must be a ${kind} track`);
    }
    targets.set(kind, other);
  }
  for (const t of targets.values()) assertUnlocked(t);

  const fps = doc.sequence.fps;
  let inTicks: number;
  let duration: number;
  const seconds = a.source_in_seconds !== undefined || a.source_out_seconds !== undefined;
  if (seconds && a.source_words) {
    throw new CfError('bad_request', 'Give source seconds or source_words, not both');
  }
  if (seconds && (a.source_in_seconds === undefined || a.source_out_seconds === undefined)) {
    throw new CfError('bad_request', 'source_in_seconds and source_out_seconds go together', {
      hint: 'Leave both out for the whole media',
    });
  }
  const range = a.source_words
    ? wordRange(a.source_words, mediaId, facts, fps)
    : seconds
      ? {
          in: frameAt(a.source_in_seconds as number, fps),
          out: frameAt(a.source_out_seconds as number, fps),
        }
      : undefined;
  if (range) {
    if (range.out <= range.in) {
      throw new CfError(
        'bad_request',
        `source_out_seconds must be at least one frame (${frameSeconds(1, fps)} s) after source_in_seconds (out is exclusive)`,
      );
    }
    inTicks = framesToTicks(range.in, fps);
    duration = framesToTicks(range.out - range.in, fps);
  } else if (media.duration === null) {
    inTicks = 0;
    duration = framesToTicks(
      lengthFrames(a.duration_seconds ?? STILL_DEFAULT_SECONDS, fps, 'duration_seconds'),
      fps,
    );
  } else {
    inTicks = 0;
    const tpf = ticksPerFrame(fps);
    duration = mediaFrames(media.duration, tpf) * tpf;
    if (duration <= 0) throw new CfError('bad_request', 'The media is shorter than one frame');
  }

  let start: number;
  if (a.at_seconds !== undefined) start = framesToTicks(frameAt(a.at_seconds, fps), fps);
  else if (a.after_clip_id) start = end(locate(doc, a.after_clip_id).clip);
  else start = Math.max(...[...targets.values()].map(trackEnd));

  const link = targets.size > 1 ? nextId(doc, 'l') : null;
  const made: StoredClip[] = [];
  for (const [kind, track] of targets) {
    const clip: StoredClip = {
      id: nextId(doc, 'c'),
      ...(key
        ? { type: 'timeline' as const, timeline: key }
        : { type: 'media' as const, media_id: mediaId }),
      kind,
      start,
      in: inTicks,
      duration,
      link,
      enabled: true,
    };
    checkSourceRange(doc, clip);
    place(doc, track, clip, a.mode);
    made.push(clip);
  }
  const warnings =
    a.mode === 'insert' ? rippleOthers(doc, targets.values(), start, duration, a.other_tracks) : [];
  if (!key) warnings.push(...pastStreamEnd(doc, made, media, mediaId));
  const main = made.find((c) => c.kind === primary.kind) ?? made[0];
  // A clip that is only sound has no picture to show: it previews as its waveform and loudness.
  const sound = made.every((c) => c.kind === 'audio');
  return ok(start, {
    clip_id: main?.id ?? '',
    clip_ids: made.map((c) => c.id),
    warnings,
    ...(sound ? { audio: { start, end: start + duration } } : {}),
  });
}

/** Clips that run past where their media's picture or sound stops, which the file outlasts. */
function pastStreamEnd(
  doc: TimelineDoc,
  clips: StoredClip[],
  media: MediaRef,
  mediaId: string,
): string[] {
  const tpf = ticksPerFrame(doc.sequence.fps);
  const seconds = (t: number) => Math.round((t / TICKS_PER_SECOND) * 1000) / 1000;
  return clips.flatMap((clip) => {
    const stops = clip.kind === 'video' ? media.picture : media.sound;
    if (stops === undefined || media.duration === null) return [];
    const over = clip.in / tpf + clip.duration / tpf - mediaFrames(stops, tpf);
    if (over < 1) return [];
    const what = clip.kind === 'video' ? 'picture' : 'sound';
    const frames = Math.round(over);
    return [
      `Clip ${clip.id}'s last ${frames} frame${frames === 1 ? '' : 's'} have no ${what}: ${mediaId}'s ${what} stops at ${seconds(stops)} s, the file at ${seconds(media.duration)} s`,
    ];
  });
}

function clipRemove(doc: TimelineDoc, a: EditArgsOf<'clip.remove'>): OpOutcome {
  const members = group(doc, a.clip_id);
  for (const m of members) assertUnlocked(m.track);
  removeAndRipple(members, a.ripple);
  const ref = members.find((m) => m.clip.id === a.clip_id) ?? members[0];
  const warnings =
    a.ripple && ref
      ? rippleOthers(
          doc,
          members.map((m) => m.track),
          ref.clip.start,
          -ref.clip.duration,
          a.other_tracks,
        )
      : [];
  return ok(ref ? ref.clip.start : 0, { clip_ids: members.map((m) => m.clip.id), warnings });
}

function clipMove(doc: TimelineDoc, a: EditArgsOf<'clip.move'>): OpOutcome {
  const members = group(doc, a.clip_id);
  const ref = members.find((m) => m.clip.id === a.clip_id);
  if (!ref) throw new CfError('not_found', `No clip ${a.clip_id}`);
  const delta = at(a.to_seconds, doc.sequence.fps) - ref.clip.start;
  const destination = a.to_track_id ? getTrack(doc, a.to_track_id) : ref.track;
  if (destination.kind !== ref.clip.kind) {
    throw new CfError(
      'bad_request',
      `Cannot move a ${ref.clip.kind} clip to ${destination.kind} track ${destination.id}`,
    );
  }
  for (const m of members) assertUnlocked(m.track);
  assertUnlocked(destination);
  const own = [...members.map((m) => m.track), destination];
  removeAndRipple(members, a.ripple);
  const warnings = a.ripple
    ? rippleOthers(doc, own, ref.clip.start, -ref.clip.duration, a.other_tracks)
    : [];
  for (const m of members) {
    const moved = { ...m.clip, start: m.clip.start + delta };
    if (moved.start < 0)
      throw new CfError('bad_request', 'The move would put a linked clip before 0 s');
    place(doc, m === ref ? destination : m.track, moved, a.mode);
  }
  if (a.mode === 'insert') {
    warnings.push(
      ...rippleOthers(doc, own, ref.clip.start + delta, ref.clip.duration, a.other_tracks),
    );
  }
  return ok(ref.clip.start + delta, {
    clip_id: ref.clip.id,
    clip_ids: members.map((m) => m.clip.id),
    temporal: true,
    warnings,
  });
}

function clipTrim(doc: TimelineDoc, a: EditArgsOf<'clip.trim'>): OpOutcome {
  const all = group(doc, a.clip_id);
  const ref = all.find((m) => m.clip.id === a.clip_id);
  if (!ref) throw new CfError('not_found', `No clip ${a.clip_id}`);
  const members = a.side === 'both' ? all : all.filter((m) => m.clip.kind === a.side);
  if (!members.length) {
    throw new CfError('bad_request', `Clip ${a.clip_id} has no ${a.side} part to trim`);
  }
  const target = at(a.to_seconds, doc.sequence.fps);
  const delta = a.edge === 'end' ? target - end(ref.clip) : target - ref.clip.start;
  for (const m of members) assertUnlocked(m.track);
  // Where the ripple takes time out or adds it, from the clip itself (or the first one trimmed).
  const lead = (members.find((m) => m === ref) ?? members[0] ?? ref).clip;
  const shift =
    a.edge === 'end'
      ? { at: Math.min(end(lead), end(lead) + delta), delta }
      : { at: lead.start, delta: -delta };
  for (const { track, clip } of members) {
    const oldEnd = end(clip);
    const { prevEnd, nextStart } = neighbours(track, clip);
    if (a.edge === 'end') {
      moveEdge(clip, 'end', delta);
      checkSourceRange(doc, clip);
      if (a.ripple) shiftFrom(track, oldEnd, delta, clip);
      else if (end(clip) > nextStart) {
        throw new CfError('bad_request', `Extending clip ${clip.id} would overlap the next clip`, {
          hint: 'Use ripple: true to push later clips, or trim the next clip first',
        });
      }
    } else if (a.ripple) {
      // Ripple head trim: the clip keeps its position, its content shifts, later clips follow.
      const start = clip.start;
      moveEdge(clip, 'start', delta);
      clip.start = start;
      checkSourceRange(doc, clip);
      shiftFrom(track, oldEnd, -delta, clip);
    } else {
      moveEdge(clip, 'start', delta);
      if (clip.start < 0) throw new CfError('bad_request', 'Trim would move the clip before 0 s');
      checkSourceRange(doc, clip);
      if (clip.start < prevEnd) {
        throw new CfError(
          'bad_request',
          `Extending clip ${clip.id} would overlap the previous clip`,
          {
            hint: 'Trim the previous clip first, or use ripple: true',
          },
        );
      }
    }
    sortTrack(track);
  }
  const warnings = a.ripple
    ? rippleOthers(
        doc,
        members.map((m) => m.track),
        shift.at,
        shift.delta,
        a.other_tracks,
      )
    : [];
  const focus = a.edge === 'end' ? end(ref.clip) : ref.clip.start;
  return ok(focus, {
    clip_id: ref.clip.id,
    clip_ids: members.map((m) => m.clip.id),
    temporal: true,
    warnings,
  });
}

function clipSplit(doc: TimelineDoc, a: EditArgsOf<'clip.split'>): OpOutcome {
  const members = group(doc, a.clip_id);
  const cut = at(a.at_seconds, doc.sequence.fps);
  const ref = members.find((m) => m.clip.id === a.clip_id);
  if (!ref || !(ref.clip.start < cut && end(ref.clip) > cut)) {
    const c = ref?.clip;
    throw new CfError('bad_request', `${a.at_seconds} s is not inside clip ${a.clip_id}`, {
      ...(c
        ? { hint: `The clip covers ${shown(c.start)} s to ${shown(end(c))} s (end exclusive)` }
        : {}),
    });
  }
  for (const m of members) assertUnlocked(m.track);
  const rights: StoredClip[] = [];
  for (const { track, clip } of members) {
    if (!(clip.start < cut && end(clip) > cut)) continue;
    const right = splitTrackAt(doc, track, cut);
    if (right) rights.push(right);
  }
  const link = rights.length > 1 ? nextId(doc, 'l') : null;
  for (const r of rights) r.link = link;
  tidyLinks(doc);
  const main = rights.find((r) => r.kind === ref.clip.kind);
  return ok(cut, { clip_id: main?.id ?? '', clip_ids: rights.map((r) => r.id), temporal: true });
}

function clipLink(doc: TimelineDoc, a: EditArgsOf<'clip.link'>): OpOutcome {
  const found = a.clip_ids.map((id) => locate(doc, id));
  const link = nextId(doc, 'l');
  for (const { clip } of found) clip.link = link;
  tidyLinks(doc);
  return ok(found[0]?.clip.start ?? 0, { clip_ids: a.clip_ids });
}

function clipUnlink(doc: TimelineDoc, a: EditArgsOf<'clip.unlink'>): OpOutcome {
  const members = group(doc, a.clip_id);
  for (const { clip } of members) clip.link = null;
  return ok(members[0]?.clip.start ?? 0, { clip_ids: members.map((m) => m.clip.id) });
}

function clipSetEnabled(doc: TimelineDoc, a: EditArgsOf<'clip.set_enabled'>): OpOutcome {
  const { track, clip } = locate(doc, a.clip_id);
  assertUnlocked(track);
  clip.enabled = a.enabled;
  return ok(clip.start, { clip_id: clip.id });
}

/** The clip a timing edit applies to, plus its linked clips, all unlocked. */
function unlockedGroup(doc: TimelineDoc, clipId: string): { ref: Located; members: Located[] } {
  const members = group(doc, clipId);
  const ref = members.find((m) => m.clip.id === clipId);
  if (!ref) throw new CfError('not_found', `No clip ${clipId}`);
  for (const m of members) assertUnlocked(m.track);
  return { ref, members };
}

function isStill(doc: TimelineDoc, clip: StoredClip): boolean {
  return clip.type === 'media' && doc.media[clip.media_id]?.duration === null;
}

/** Speed runs through a remapped media file, so nested timelines refuse it. */
function assertRetimable(clip: StoredClip, what: string): void {
  if (clip.type === 'timeline') {
    throw new CfError(
      'bad_request',
      `${what} applies to media clips; ${clip.id} is a nested timeline`,
      {
        hint: 'Change the speed of the clips inside the nested timeline, then nest it again',
      },
    );
  }
}

function clipSetSpeed(
  doc: TimelineDoc,
  a: EditArgsOf<'clip.set_speed'>,
  _m: MediaResolver,
  _t: TimelineResolver,
  facts: FactsResolver,
): OpOutcome {
  if (a.rate !== undefined && a.curve) {
    throw new CfError('bad_request', 'Give rate or curve, not both');
  }
  if (a.curve) {
    const first = a.curve[0];
    const last = a.curve[a.curve.length - 1];
    if (
      first?.at_fraction !== 0 ||
      last?.at_fraction !== 1 ||
      a.curve.some((p, i) => i && p.at_fraction <= (a.curve?.[i - 1]?.at_fraction ?? 0))
    ) {
      throw new CfError(
        'bad_request',
        'A speed curve runs from at_fraction 0 to at_fraction 1 in increasing order',
        {
          hint: 'e.g. [{at_fraction: 0, rate: 1}, {at_fraction: 0.5, rate: 4}, {at_fraction: 1, rate: 1}]',
        },
      );
    }
  }
  const { ref, members } = unlockedGroup(doc, a.clip_id);
  for (const m of members) assertRetimable(m.clip, 'clip.set_speed');
  if (isStill(doc, ref.clip)) {
    throw new CfError('bad_request', `Clip ${a.clip_id} is a still image, which has no speed`, {
      hint: 'Change its length with clip.trim instead',
    });
  }
  const tpf = ticksPerFrame(doc.sequence.fps);
  const refEnd = end(ref.clip);
  for (const { track, clip } of members) {
    const oldEnd = end(clip);
    const sourceSpan = Math.max(span(clip), tpf);
    const old = clip.speed;
    const reverse = a.reverse ?? old?.reverse;
    const pitch = a.preserve_pitch ?? old?.preserve_pitch;
    const between = a.interpolate ?? old?.interpolate ?? 'none';
    let duration = clip.duration;
    let speed: StoredSpeed = {};
    if (a.rate !== undefined || a.curve) {
      // The clip keeps the same source span and gets as long as the new speed makes it.
      const mean = a.curve ? meanRate(a.curve) : (a.rate as number);
      // Whole frames, rounded down so the clip never reaches past the source it had.
      duration = Math.max(tpf, Math.floor(sourceSpan / mean / tpf) * tpf);
      if (a.curve) {
        speed = {
          curve: a.curve.map((p) => ({ t: Math.round(p.at_fraction * duration), rate: p.rate })),
        };
      } else if (a.rate !== 1) speed = { rate: a.rate as number };
    } else if (old?.curve) speed = { curve: old.curve };
    else if (old?.rate !== undefined) speed = { rate: old.rate };
    if (reverse) speed.reverse = true;
    if (pitch === false) speed.preserve_pitch = false;
    if (between !== 'none' && clip.kind === 'video') speed.interpolate = between;
    clip.duration = duration;
    if (Object.keys(speed).length) clip.speed = speed;
    else delete clip.speed;
    checkSourceRange(doc, clip);
    inBetween(clip, doc.sequence.fps);
    const delta = end(clip) - oldEnd;
    if (a.ripple) shiftFrom(track, oldEnd, delta, clip);
    else if (delta > 0 && end(clip) > neighbours(track, clip).nextStart) {
      throw new CfError(
        'bad_request',
        `Clip ${clip.id} would overlap the next clip at this speed`,
        {
          hint: 'Use ripple: true to push later clips, or make room first',
        },
      );
    }
    sortTrack(track);
  }
  const grew = end(ref.clip) - refEnd;
  const warnings = a.ripple
    ? rippleOthers(
        doc,
        members.map((m) => m.track),
        Math.min(refEnd, refEnd + grew),
        grew,
        a.other_tracks,
      )
    : [];
  for (const { clip } of members) {
    const repeat = repeatedFrames(doc, clip, facts);
    if (repeat) warnings.push(repeat);
  }
  return ok(ref.clip.start, {
    clip_id: ref.clip.id,
    clip_ids: members.map((m) => m.clip.id),
    temporal: true,
    warnings,
  });
}

/**
 * Says when a video clip shows each source frame more than once (slowed down, or a source with
 * fewer frames a second than the sequence) and nothing makes the frames in between.
 */
function repeatedFrames(doc: TimelineDoc, clip: StoredClip, facts: FactsResolver): string | null {
  if (clip.kind !== 'video' || clip.type !== 'media' || clip.speed?.interpolate) return null;
  const fps = facts(clip.media_id)?.fps;
  if (!fps) return null;
  const rates = ratePoints(clip)
    .map((p) => p.rate)
    .filter((r) => r > 0);
  if (!rates.length) return null;
  const source = fps.num / fps.den;
  const sequence = doc.sequence.fps.num / doc.sequence.fps.den;
  const slowest = Math.min(...rates);
  const shown = source * slowest;
  if (shown >= sequence * 0.999) return null;
  const r = (n: number) => Math.round(n * 100) / 100;
  return `Clip ${clip.id} plays its ${r(source)} fps source at ${r(slowest)}x: ${r(shown)} new frames a second against the sequence's ${r(sequence)}, so each frame shows about ${r(sequence / shown)} times. clip.set_speed interpolate blend or motion makes the frames in between`;
}

function clipFreeze(doc: TimelineDoc, a: EditArgsOf<'clip.freeze'>): OpOutcome {
  const { ref, members } = unlockedGroup(doc, a.clip_id);
  const video = members.find((m) => m.clip.kind === 'video');
  if (!video) {
    throw new CfError('bad_request', `Clip ${a.clip_id} has no picture to freeze`);
  }
  assertRetimable(video.clip, 'clip.freeze');
  const fps = doc.sequence.fps;
  const hold = at(a.at_seconds, fps);
  const v = video.clip;
  if (hold < v.start || hold >= end(v)) {
    throw new CfError('bad_request', `${a.at_seconds} s is not inside clip ${v.id}`, {
      hint: `The clip covers ${shown(v.start)} s to ${shown(end(v))} s (end exclusive)`,
    });
  }
  const tpf = ticksPerFrame(fps);
  const held = Math.round(frameSource(v, tpf, Math.round((hold - v.start) / tpf)));
  const duration = framesToTicks(lengthFrames(a.duration_seconds, fps, 'duration_seconds'), fps);
  // Freezing the last frame holds it after the clip, rather than leaving that one frame (and a
  // blip of its sound) to play again after the hold.
  const holdAt = hold + tpf >= end(v) ? end(v) : hold;
  const tracks = [...new Set(members.map((m) => m.track))];
  const rights: StoredClip[] = [];
  for (const track of tracks) {
    const right = splitTrackAt(doc, track, holdAt);
    if (right) rights.push(right);
  }
  const link = rights.length > 1 ? nextId(doc, 'l') : null;
  for (const r of rights) r.link = link;
  // Everything from the frame on moves later on the clip's tracks; its sound has a gap there.
  for (const track of tracks) shiftFrom(track, holdAt, duration);
  const warnings = rippleOthers(doc, tracks, holdAt, duration, a.other_tracks);
  const { speed: _s, animation: _a, ...look } = v;
  const frozen: StoredClip = {
    ...look,
    id: nextId(doc, 'c'),
    start: holdAt,
    in: held,
    duration,
    link: null,
    speed: { rate: 0 },
  };
  renumberEffects(doc, frozen);
  video.track.clips.push(frozen);
  sortTrack(video.track);
  tidyLinks(doc);
  return ok(holdAt, { clip_id: frozen.id, temporal: true, warnings });
}

/** The clip on the same track that starts exactly where `clip` ends, and the one that ends where it starts. */
function touching(
  track: StoredTrack,
  clip: StoredClip,
): { before?: StoredClip; after?: StoredClip } {
  const before = track.clips.find((c) => c !== clip && end(c) === clip.start);
  const after = track.clips.find((c) => c !== clip && c.start === end(clip));
  return { ...(before ? { before } : {}), ...(after ? { after } : {}) };
}

function clipRoll(doc: TimelineDoc, a: EditArgsOf<'clip.roll'>): OpOutcome {
  const { ref, members } = unlockedGroup(doc, a.clip_id);
  const to = at(a.to_seconds, doc.sequence.fps);
  const delta = to - end(ref.clip);
  if (!touching(ref.track, ref.clip).after) {
    throw new CfError(
      'bad_request',
      `No clip starts where ${a.clip_id} ends, so there is no cut to roll`,
      {
        hint: 'Use clip.trim to move one edge on its own',
      },
    );
  }
  const changed: string[] = [];
  for (const { track, clip } of members) {
    const { after } = touching(track, clip);
    if (after) {
      assertUnlocked(track);
      moveEdge(after, 'start', delta);
      checkSourceRange(doc, after);
      changed.push(after.id);
    } else if (delta > 0 && end(clip) + delta > neighbours(track, clip).nextStart) {
      throw new CfError(
        'bad_request',
        `Rolling would push linked clip ${clip.id} into the next clip`,
      );
    }
    moveEdge(clip, 'end', delta);
    checkSourceRange(doc, clip);
    changed.push(clip.id);
    sortTrack(track);
  }
  return ok(to, { clip_id: ref.clip.id, clip_ids: changed, temporal: true });
}

function clipSlip(doc: TimelineDoc, a: EditArgsOf<'clip.slip'>): OpOutcome {
  const { ref, members } = unlockedGroup(doc, a.clip_id);
  const by = at(a.by_seconds, doc.sequence.fps);
  for (const { clip } of members) {
    if (isStill(doc, clip)) continue;
    clip.in += by;
    checkSourceRange(doc, clip);
  }
  return ok(ref.clip.start, {
    clip_id: ref.clip.id,
    clip_ids: members.map((m) => m.clip.id),
    temporal: true,
  });
}

function clipSlide(doc: TimelineDoc, a: EditArgsOf<'clip.slide'>): OpOutcome {
  const { ref, members } = unlockedGroup(doc, a.clip_id);
  const delta = at(a.to_seconds, doc.sequence.fps) - ref.clip.start;
  const changed: string[] = [];
  for (const { track, clip } of members) {
    const { before, after } = touching(track, clip);
    const { prevEnd, nextStart } = neighbours(track, clip);
    if (!before && clip.start + delta < prevEnd) {
      throw new CfError('bad_request', `Sliding clip ${clip.id} would overlap the clip before it`);
    }
    if (!after && end(clip) + delta > nextStart) {
      throw new CfError('bad_request', `Sliding clip ${clip.id} would overlap the clip after it`);
    }
    if (clip.start + delta < 0)
      throw new CfError('bad_request', 'The slide would move the clip before 0 s');
    if (before) {
      moveEdge(before, 'end', delta);
      checkSourceRange(doc, before);
      changed.push(before.id);
    }
    if (after) {
      moveEdge(after, 'start', delta);
      checkSourceRange(doc, after);
      changed.push(after.id);
    }
    clip.start += delta;
    changed.push(clip.id);
    sortTrack(track);
  }
  return ok(ref.clip.start, { clip_id: ref.clip.id, clip_ids: changed, temporal: true });
}

function clipReplace(
  doc: TimelineDoc,
  a: EditArgsOf<'clip.replace'>,
  resolve: MediaResolver,
): OpOutcome {
  const { track, clip: found } = locate(doc, a.clip_id);
  assertUnlocked(track);
  const media = resolve(a.media_id);
  if (!media) {
    throw new CfError('not_found', `No media ${a.media_id}`, {
      hint: 'Import it first with media.import; media expires 7 days after last use',
    });
  }
  if (found.kind === 'video' ? !media.video : !media.audio) {
    throw new CfError(
      'bad_request',
      `Media ${a.media_id} has no ${found.kind} for clip ${found.id}`,
    );
  }
  doc.media[a.media_id] = media;
  const newIn = at(a.source_in_seconds ?? 0, doc.sequence.fps);
  // The clip keeps its place and look; a nested timeline swapped for media becomes a media clip.
  const swap = (from: StoredClip, at: number): StoredClip => {
    const { timeline: _t, media_id: _m, ...look } = { timeline: '', media_id: '', ...from };
    const clip: StoredClip = { ...look, type: 'media', media_id: a.media_id, in: at };
    if (media.duration === null) delete clip.speed;
    return clip;
  };
  const clip = swap(found, newIn);
  const replaced = new Map<StoredClip, StoredClip>([[found, clip]]);
  const warnings: string[] = [];
  // Its linked clips (the sound of a picture, the picture of a sound) follow onto the new media,
  // keeping their offset from it, where the new media has that kind.
  if (a.linked && found.link) {
    for (const m of group(doc, found.id)) {
      if (m.clip === found) continue;
      const has = m.clip.kind === 'video' ? media.video : media.audio;
      if (!has) {
        warnings.push(
          `${m.clip.id} (linked ${m.clip.kind}) still plays the old ${m.clip.kind}: media ${a.media_id} has no ${m.clip.kind}. Remove it or clip.replace it on its own`,
        );
        continue;
      }
      assertUnlocked(m.track);
      replaced.set(m.clip, swap(m.clip, newIn + (m.clip.in - found.in)));
    }
  }
  for (const t of doc.tracks) t.clips = t.clips.map((c) => replaced.get(c) ?? c);
  for (const c of replaced.values()) checkSourceRange(doc, c);
  return ok(clip.start, {
    clip_id: clip.id,
    clip_ids: [...replaced.values()].map((c) => c.id),
    warnings,
  });
}

function rangeRemove(doc: TimelineDoc, a: EditArgsOf<'range.lift'>, ripple: boolean): OpOutcome {
  const fps = doc.sequence.fps;
  const from = at(a.start_seconds, fps);
  const to = at(a.end_seconds, fps);
  if (to <= from) {
    throw new CfError('bad_request', 'end_seconds must be after start_seconds (end is exclusive)');
  }
  const tracks = a.track_ids
    ? a.track_ids.map((id) => getTrack(doc, id))
    : doc.tracks.filter((t) => !t.locked);
  for (const t of tracks) assertUnlocked(t);
  // What each track had in the span, before it goes: a picture range taking the sound under it
  // by default is easy to miss, so the result says so.
  const hit = (t: StoredTrack) =>
    t.clips.filter((c) => c.start < to && end(c) > from).map((c) => c.id);
  const sound = a.track_ids
    ? []
    : tracks
        .filter((t) => t.kind === 'audio')
        .flatMap((t) => {
          const ids = hit(t);
          return ids.length ? [`${t.name} (${t.id}: ${ids.join(', ')})`] : [];
        });
  const picture = tracks.some((t) => t.kind === 'video' && hit(t).length);
  const removed = removeSpan(doc, tracks, from, to, ripple);
  // Only named tracks moved: the rest keep their place, which the result says.
  const warnings = ripple
    ? rippleOthers(
        doc,
        tracks,
        from,
        from - to,
        'stay',
        'Leave out track_ids to take the span out of every unlocked track',
      )
    : [];
  if (picture && sound.length) {
    warnings.push(
      `The sound in ${a.start_seconds}–${a.end_seconds} s went with the picture, from ${sound.join('; ')}. To keep it, use the parent timeline and lock those tracks (track.set {locked: true}) or name only the picture tracks in track_ids`,
    );
  }
  return ok(from, { clip_ids: removed, temporal: true, warnings });
}

/** Clears [from, to) on the tracks (closing the gap with ripple); returns the clips that went. */
function removeSpan(
  doc: TimelineDoc,
  tracks: StoredTrack[],
  from: number,
  to: number,
  ripple: boolean,
): string[] {
  const before = new Set(doc.tracks.flatMap((t) => t.clips.map((c) => c.id)));
  // Pieces cut off the right of a linked clip form their own link group.
  const relinked = new Map<string, string>();
  for (const track of tracks) {
    for (const piece of clearRange(doc, track, from, to)) {
      if (!piece.link) continue;
      const link = relinked.get(piece.link) ?? nextId(doc, 'l');
      relinked.set(piece.link, link);
      piece.link = link;
    }
    if (ripple) shiftFrom(track, to, from - to);
  }
  tidyLinks(doc);
  return [...before].filter((id) => !doc.tracks.some((t) => t.clips.some((c) => c.id === id)));
}

/** Opens a gap of `by` ticks at `at` on the tracks, splitting clips that cross it (insert edit). */
function openSpan(doc: TimelineDoc, tracks: StoredTrack[], at: number, by: number): void {
  // Pieces cut off the right of a linked clip form their own link group.
  const relinked = new Map<string, string>();
  for (const track of tracks) {
    const piece = splitTrackAt(doc, track, at);
    if (piece?.link) {
      const link = relinked.get(piece.link) ?? nextId(doc, 'l');
      relinked.set(piece.link, link);
      piece.link = link;
    }
    shiftFrom(track, at, by);
  }
  tidyLinks(doc);
}

type OtherTracks = 'stay' | 'sync';

const MAX_NAMED = 40;

/**
 * A ripple moved what follows `at` on the `moved` tracks by `delta` ticks: negative when the span
 * [at, at - delta) was taken out, positive when that much time was added at `at`. With sync the
 * other unlocked tracks get the same change; otherwise the warning names the clips there that no
 * longer line up with what moved.
 */
function rippleOthers(
  doc: TimelineDoc,
  moved: Iterable<StoredTrack>,
  at: number,
  delta: number,
  mode: OtherTracks,
  hint = "other_tracks: 'sync' moves the other tracks too",
): string[] {
  if (delta === 0) return [];
  const skip = new Set(moved);
  const others = doc.tracks.filter((t) => !skip.has(t));
  const follow = mode === 'sync' ? others.filter((t) => !t.locked) : [];
  if (delta < 0) removeSpan(doc, follow, at, at - delta, true);
  else openSpan(doc, follow, at, delta);
  const left = others.filter((t) => !follow.includes(t));
  const behind = left.flatMap((t) =>
    t.clips.filter((c) => end(c) > at).map((c) => `${c.id} (${t.id})`),
  );
  if (!behind.length) return [];
  const shift = shown(Math.abs(delta));
  const names =
    behind.length > MAX_NAMED
      ? `${behind.slice(0, MAX_NAMED).join(', ')} and ${behind.length - MAX_NAMED} more`
      : behind.join(', ');
  const tracks = [...skip].map((t) => t.id).join(', ');
  const way = delta < 0 ? 'earlier' : 'later';
  const off = delta < 0 ? 'late' : 'early';
  const locked = left.filter((t) => t.locked).map((t) => t.id);
  const fix = [
    left.some((t) => !t.locked) ? hint : '',
    locked.length
      ? `locked tracks (${locked.join(', ')}) never move: unlock them with track.set first`
      : '',
  ]
    .filter(Boolean)
    .join('; ');
  return [
    `What follows ${shown(at)} s on ${tracks} moved ${shift} s ${way}; these clips on other tracks did not, so they now play ${shift} s ${off} against it: ${names}. ${fix}`,
  ];
}

// --------------------------------------------------------------------------------- effects

type EffectHome =
  | { scope: 'clip'; track: StoredTrack; clip: StoredClip }
  | { scope: 'track'; track: StoredTrack }
  | { scope: 'timeline' };

function effectsOf(doc: TimelineDoc, home: EffectHome): StoredEffect[] {
  if (home.scope === 'clip') return home.clip.effects ?? [];
  if (home.scope === 'track') return home.track.effects ?? [];
  return doc.effects ?? [];
}

function setEffectsOf(doc: TimelineDoc, home: EffectHome, effects: StoredEffect[]): void {
  const target = home.scope === 'clip' ? home.clip : home.scope === 'track' ? home.track : doc;
  if (effects.length) target.effects = effects;
  else delete target.effects;
}

/**
 * Checks an effect's params against the registry and stores them: keyframes become source
 * ticks on a clip and timeline ticks on a track or the timeline. Returns the stored params.
 */
export function storeEffectParams(
  doc: TimelineDoc,
  home: EffectHome,
  name: string,
  params: Record<string, unknown>,
  resolve: MediaResolver,
): Record<string, unknown> {
  const spec = (EFFECTS as Record<string, EffectSpec>)[name];
  const schema = effectParamsSchema(name);
  if (!spec || !schema) {
    throw new CfError('bad_request', `No effect named ${name}`, {
      hint: effectNamesText(),
    });
  }
  const kind =
    home.scope === 'clip' ? home.clip.kind : home.scope === 'track' ? home.track.kind : spec.kind;
  if (spec.kind !== kind) {
    throw new CfError('bad_request', `${name} is a ${spec.kind} effect; this is ${kind}`, {
      hint: effectNamesText(),
    });
  }
  if (spec.sourcePass && (home.scope !== 'clip' || home.clip.type !== 'media')) {
    throw new CfError(
      'bad_request',
      `${name} goes on a media clip: it cleans the clip's own source file`,
      { hint: 'Add it to each audio clip that needs it' },
    );
  }
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new CfError(
      'bad_request',
      `${name}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'params'}: ${i.message}`).join('; ')}`,
      { hint: effectParamsText(name) },
    );
  }
  const tpf = ticksPerFrame(doc.sequence.fps);
  // Keyframes on a clip ride its source; elsewhere they are timeline frames.
  const origin = home.scope === 'clip' ? home.clip : { in: 0 };
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed.data as Record<string, unknown>)) {
    if (value === undefined) continue;
    const p = spec.params[key];
    if (p?.kind === 'media') {
      const ref = resolve(value as string);
      if (ref?.kind !== 'lut') {
        throw new CfError('bad_request', `${value} is not an imported LUT`, {
          hint: 'Import the .cube file with media.import and use its media_id',
        });
      }
      out[key] = value;
    } else if (p?.kind === 'number' && typeof value === 'object') {
      checkKeyframes(key, value as Animatable, tpf);
      out[key] = toStoredAnim(value as Animatable, origin, tpf);
    } else out[key] = value;
  }
  return out;
}

function findEffect(doc: TimelineDoc, id: string): { home: EffectHome; effect: StoredEffect } {
  for (const track of doc.tracks) {
    const onTrack = track.effects?.find((e) => e.id === id);
    if (onTrack) return { home: { scope: 'track', track }, effect: onTrack };
    for (const clip of track.clips) {
      const onClip = clip.effects?.find((e) => e.id === id);
      if (onClip) return { home: { scope: 'clip', track, clip }, effect: onClip };
    }
  }
  const onTimeline = doc.effects?.find((e) => e.id === id);
  if (onTimeline) return { home: { scope: 'timeline' }, effect: onTimeline };
  throw new CfError('not_found', `No filter ${id}`, {
    hint: 'timeline.get lists effects with their ids',
  });
}

function homeFocus(doc: TimelineDoc, home: EffectHome): number {
  if (home.scope === 'clip') return home.clip.start;
  if (home.scope === 'track') return home.track.clips[0]?.start ?? 0;
  return 0;
}

function filterAdd(
  doc: TimelineDoc,
  a: EditArgsOf<'filter.add'>,
  resolve: MediaResolver,
): OpOutcome {
  const given = [a.clip_id, a.track_id, a.timeline || undefined].filter(
    (x) => x !== undefined,
  ).length;
  if (given !== 1)
    throw new CfError('bad_request', 'Give one of clip_id, track_id or timeline: true');
  let home: EffectHome;
  if (a.clip_id) {
    const { track, clip } = locate(doc, a.clip_id);
    assertUnlocked(track);
    home = { scope: 'clip', track, clip };
  } else if (a.track_id) {
    const track = getTrack(doc, a.track_id);
    assertUnlocked(track);
    home = { scope: 'track', track };
  } else home = { scope: 'timeline' };
  const params = storeEffectParams(doc, home, a.name, a.params, resolve);
  const effect: StoredEffect = { id: nextId(doc, 'f'), name: a.name, params };
  setEffectsOf(doc, home, [...effectsOf(doc, home), effect]);
  const kind = (EFFECTS as Record<string, EffectSpec>)[a.name]?.kind;
  const outcome = ok(homeFocus(doc, home), { clip_id: effect.id });
  if (kind === 'audio' && home.scope === 'clip') {
    outcome.audio = { start: home.clip.start, end: end(home.clip) };
  }
  return outcome;
}

function filterSet(
  doc: TimelineDoc,
  a: EditArgsOf<'filter.set'>,
  resolve: MediaResolver,
): OpOutcome {
  const { home, effect } = findEffect(doc, a.filter_id);
  if (home.scope !== 'timeline') assertUnlocked(home.track);
  const replaced: StoredEffect = { ...effect };
  if (a.params) {
    // Merge into the tool-form params, then store them again so everything is checked.
    const tpf = ticksPerFrame(doc.sequence.fps);
    const origin = home.scope === 'clip' ? home.clip : { in: 0 };
    const current = Object.fromEntries(
      Object.entries(effect.params).map(([k, v]) => [
        k,
        v && typeof v === 'object' ? toViewAnim(v as StoredAnimatable, origin, tpf) : v,
      ]),
    );
    replaced.params = storeEffectParams(
      doc,
      home,
      effect.name,
      { ...current, ...a.params },
      resolve,
    );
  }
  if (a.enabled === false) replaced.enabled = false;
  else if (a.enabled === true) delete replaced.enabled;
  setEffectsOf(
    doc,
    home,
    effectsOf(doc, home).map((e) => (e === effect ? replaced : e)),
  );
  return ok(homeFocus(doc, home), { clip_id: effect.id });
}

function filterRemove(doc: TimelineDoc, a: EditArgsOf<'filter.remove'>): OpOutcome {
  const { home, effect } = findEffect(doc, a.filter_id);
  if (home.scope !== 'timeline') assertUnlocked(home.track);
  setEffectsOf(
    doc,
    home,
    effectsOf(doc, home).filter((e) => e !== effect),
  );
  return ok(homeFocus(doc, home), { clip_id: effect.id });
}

function adjustmentAdd(doc: TimelineDoc, a: EditArgsOf<'adjustment.add'>): OpOutcome {
  const track = getTrack(doc, a.track_id);
  if (track.kind !== 'video') {
    throw new CfError('bad_request', `Adjustment clips go on a video track; ${track.id} is audio`);
  }
  assertUnlocked(track);
  const fps = doc.sequence.fps;
  const start = a.at_seconds !== undefined ? at(a.at_seconds, fps) : trackEnd(track);
  const clip: StoredClip = {
    id: nextId(doc, 'c'),
    type: 'adjustment',
    kind: 'video',
    start,
    in: 0,
    duration: framesToTicks(lengthFrames(a.duration_seconds, fps, 'duration_seconds'), fps),
    link: null,
    enabled: true,
  };
  place(doc, track, clip, 'overwrite');
  return ok(start, { clip_id: clip.id });
}

// ----------------------------------------------------------------------------------- audio

/** The audio clips an audio edit applies to: the clip, or its linked audio. */
function audioMembers(doc: TimelineDoc, clipId: string): StoredClip[] {
  const { members } = unlockedGroup(doc, clipId);
  const audio = members.filter((m) => m.clip.kind === 'audio');
  if (!audio.length) {
    throw new CfError('bad_request', `Clip ${clipId} has no sound`, {
      hint: 'Pick an audio clip, or a video clip linked to one',
    });
  }
  return audio.map((m) => m.clip);
}

const audioOutcome = (clips: StoredClip[]): OpOutcome =>
  ok(clips[0]?.start ?? 0, {
    clip_id: clips[0]?.id ?? '',
    clip_ids: clips.map((c) => c.id),
    audio: {
      start: Math.min(...clips.map((c) => c.start)),
      end: Math.max(...clips.map((c) => end(c))),
    },
  });

function audioSetGain(doc: TimelineDoc, a: EditArgsOf<'audio.set_gain'>): OpOutcome {
  const clips = audioMembers(doc, a.clip_id);
  const tpf = ticksPerFrame(doc.sequence.fps);
  for (const clip of clips) setAnimatable(clip, 'gain', a.gain_db, 0, clip, tpf, [-60, 24]);
  return audioOutcome(clips);
}

function audioSetPan(doc: TimelineDoc, a: EditArgsOf<'audio.set_pan'>): OpOutcome {
  const clips = audioMembers(doc, a.clip_id);
  for (const clip of clips) {
    if (a.pan === null || a.pan === 0) delete clip.pan;
    else clip.pan = a.pan;
  }
  return audioOutcome(clips);
}

function audioFade(doc: TimelineDoc, a: EditArgsOf<'audio.fade'>): OpOutcome {
  const clips = audioMembers(doc, a.clip_id);
  const fps = doc.sequence.fps;
  for (const clip of clips) {
    const fade: { in?: number | undefined; out?: number | undefined } = { ...clip.fade };
    for (const [part, seconds] of [
      ['in', a.fade_in_seconds],
      ['out', a.fade_out_seconds],
    ] as const) {
      if (seconds === null) delete fade[part];
      else if (seconds !== undefined)
        fade[part] = framesToTicks(lengthFrames(seconds, fps, `${part}_seconds`), fps);
    }
    if (Object.keys(fade).length) clip.fade = fade;
    else delete clip.fade;
  }
  return audioOutcome(clips);
}

function audioSetMaster(doc: TimelineDoc, a: EditArgsOf<'audio.set_master'>): OpOutcome {
  const gain = a.gain_db === null ? 0 : (a.gain_db ?? doc.master?.gain ?? 0);
  const limit = a.limit_db === null ? undefined : (a.limit_db ?? doc.master?.limit);
  if (!gain && limit === undefined) delete doc.master;
  else doc.master = { gain, ...(limit !== undefined ? { limit } : {}) };
  return ok(0, { audio: { start: 0, end: timelineEnd(doc) } });
}

// ------------------------------------------------------------------------------------ text

function textTrack(doc: TimelineDoc, trackId: string): StoredTrack {
  const track = getTrack(doc, trackId);
  if (track.kind !== 'video') {
    throw new CfError('bad_request', `Text goes on a video track; ${track.id} is audio`, {
      hint: `Video tracks: ${
        doc.tracks
          .filter((t) => t.kind === 'video')
          .map((t) => t.id)
          .join(', ') || 'none (track.add one)'
      }`,
    });
  }
  assertUnlocked(track);
  return track;
}

/**
 * Applies a style patch: a value sets a field and an absent field stays. null turns an
 * outline, shadow, box or highlight off (it overrides the default), so it is kept.
 */
function mergeStyle(
  base: TextStyle | undefined,
  patch: TextStyle | undefined,
): TextStyle | undefined {
  if (!patch) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) out[k] = v;
  return Object.keys(out).length ? (out as TextStyle) : undefined;
}

/** Spans checked against the words they style; undefined when there are none. */
const withSpans = (spans: TextSpan[] | undefined) => (spans ? { spans } : {});

function checkSpans(
  clip: { text: string; words?: Array<{ text: string }> | undefined },
  spans: TextSpan[] | null | undefined,
): TextSpan[] | undefined {
  if (!spans?.length) return undefined;
  const words = textWords(clip);
  for (const sp of spans) {
    if (sp.last_word < sp.first_word || sp.last_word >= words.length) {
      throw new CfError(
        'bad_request',
        `A span covers words ${sp.first_word} to ${sp.last_word}, but "${clip.text.slice(0, 60)}" has words 0 to ${words.length - 1}`,
        {
          hint: `Words count from 0 (${words
            .slice(0, 12)
            .map((w, i) => `${i} ${w}`)
            .join(', ')}${words.length > 12 ? ', …' : ''}); last_word is included`,
        },
      );
    }
  }
  return spans;
}

function titleAdd(doc: TimelineDoc, a: EditArgsOf<'title.add'>): OpOutcome {
  const track = textTrack(doc, a.track_id);
  const fps = doc.sequence.fps;
  const start = a.at_seconds !== undefined ? at(a.at_seconds, fps) : trackEnd(track);
  const duration = framesToTicks(
    lengthFrames(a.duration_seconds ?? 3, fps, 'duration_seconds'),
    fps,
  );
  const style = mergeStyle(undefined, a.style);
  const clip: StoredClip = {
    id: nextId(doc, 'c'),
    type: 'title',
    kind: 'video',
    text: a.text,
    ...(style ? { style } : {}),
    ...withSpans(checkSpans({ text: a.text }, a.spans)),
    start,
    in: 0,
    duration,
    link: null,
    enabled: true,
  };
  const warnings = placeOver(doc, track, clip);
  // Preview the title once its reveal is done, not its first, still-empty frame.
  const revealed =
    style?.reveal && style.reveal !== 'none'
      ? Math.max(1, frameAt(style.reveal_seconds ?? 0.8, fps))
      : 0;
  const shown = Math.min(revealed, Math.round(duration / ticksPerFrame(fps)) - 1);
  return ok(start + framesToTicks(Math.max(0, shown), fps), { clip_id: clip.id, warnings });
}

/** A caption on the sequence's frames, as it is placed. */
interface Segment {
  start_frame: number;
  end_frame: number;
  text: string;
  words?: Array<{ text: string; start_frame: number; end_frame: number }> | undefined;
  spans?: NonNullable<EditArgsOf<'caption.add'>['segments']>[number]['spans'];
}
type InClipSegment = NonNullable<EditArgsOf<'caption.add'>['in_clip']>['segments'][number];

/** Transcript words i to j of a clip's media as a segment in source seconds: their text and times. */
function transcriptSegment(
  { transcript_words: [i, j], spans }: Extract<InClipSegment, { transcript_words: unknown }>,
  clip: StoredClip,
  facts: FactsResolver,
): Exclude<InClipSegment, { transcript_words: unknown }> {
  if (clip.type !== 'media') {
    throw new CfError('bad_request', `Clip ${clip.id} plays no media, so it has no transcript`);
  }
  const words = facts(clip.media_id)?.words;
  if (!words?.length) {
    throw new CfError('bad_request', `Media ${clip.media_id} has no transcript`, {
      hint: 'Run media.analyze {kind: "transcript"} on it first',
    });
  }
  const picked = words.slice(i, j + 1);
  if (j < i || !words[i] || !words[j]) {
    throw new CfError('bad_request', `Words ${i} to ${j} are not in the transcript`, {
      hint: `It has words 0 to ${words.length - 1}`,
    });
  }
  return {
    start_seconds: (picked[0] as { start_seconds: number }).start_seconds,
    end_seconds: (picked.at(-1) as { end_seconds: number }).end_seconds,
    text: picked.map((w) => w.text).join(' '),
    words: picked,
    ...(spans ? { spans } : {}),
  };
}

/**
 * Segments timed in a clip's source seconds, placed where those moments play: each frame of
 * the clip maps to the source time it shows (speed, ramps and reverse included). A segment or
 * word that doesn't play is left out; one partly in keeps the frames that play.
 */
function inClipSegments(
  doc: TimelineDoc,
  given: NonNullable<EditArgsOf<'caption.add'>['in_clip']>,
  facts: FactsResolver,
): Segment[] {
  const { clip } = locate(doc, given.clip_id);
  const tpf = ticksPerFrame(doc.sequence.fps);
  const start = Math.round(clip.start / tpf);
  const times = Array.from(
    { length: Math.round(clip.duration / tpf) },
    (_, i) => frameSource(clip, tpf, i) / TICKS_PER_SECOND,
  );
  const place = (from: number, to: number) => {
    let first = -1;
    let last = -1;
    times.forEach((t, i) => {
      if (t < from || t >= to) return;
      if (first < 0 || i < first) first = i;
      if (i > last) last = i;
    });
    if (first < 0) {
      // Shorter than a frame (a quick "I" or "a"): the frame nearest it, if one is within a frame.
      const mid = (from + to) / 2;
      let near = -1;
      times.forEach((t, i) => {
        if (near < 0 || Math.abs(t - mid) < Math.abs((times[near] as number) - mid)) near = i;
      });
      const frame =
        times.length > 1
          ? Math.abs((times[1] as number) - (times[0] as number))
          : tpf / TICKS_PER_SECOND;
      if (near < 0 || Math.abs((times[near] as number) - mid) > frame) return undefined;
      return { start_frame: start + near, end_frame: start + near + 1 };
    }
    // Something already playing when the clip starts begins at its first frame, not a frame in
    // (a frame shows a stretch of source; the cut can fall inside it), so captions per clip meet
    // at a cut with no gap.
    if (first === 1 && from < (times[1] as number)) first = 0;
    return { start_frame: start + first, end_frame: start + last + 1 };
  };
  const out: Segment[] = [];
  for (const asked of given.segments) {
    const seg = 'transcript_words' in asked ? transcriptSegment(asked, clip, facts) : asked;
    const at = place(seg.start_seconds, seg.end_seconds);
    if (!at) continue;
    const words = seg.words?.flatMap((w) => {
      const wat = place(w.start_seconds, w.end_seconds);
      return wat ? [{ text: w.text, ...wat }] : [];
    });
    out.push({
      ...at,
      text: seg.text,
      ...(words?.length ? { words } : {}),
      ...(seg.spans?.length ? { spans: seg.spans } : {}),
    });
  }
  return out;
}

function captionAdd(
  doc: TimelineDoc,
  a: EditArgsOf<'caption.add'>,
  facts: FactsResolver,
): OpOutcome {
  const given = [a.segments, a.srt, a.vtt, a.in_clip].filter((x) => x !== undefined).length;
  if (given !== 1) {
    throw new CfError('bad_request', 'Give exactly one of segments, srt, vtt or in_clip');
  }
  const track = textTrack(doc, a.track_id);
  const fps = doc.sequence.fps;
  const tpf = ticksPerFrame(fps);
  const toFrame = (sec: number) => frameAt(sec + a.offset_seconds, fps);
  const segments: Segment[] =
    a.segments?.map((s) => ({
      start_frame: frameAt(s.start_seconds, fps),
      end_frame: frameAt(s.end_seconds, fps),
      text: s.text,
      ...(s.words
        ? {
            words: s.words.map((w) => ({
              text: w.text,
              start_frame: frameAt(w.start_seconds, fps),
              end_frame: frameAt(w.end_seconds, fps),
            })),
          }
        : {}),
      ...(s.spans ? { spans: s.spans } : {}),
    })) ??
    (a.in_clip ? inClipSegments(doc, a.in_clip, facts) : undefined) ??
    parseSubtitles((a.srt ?? a.vtt) as string, a.srt !== undefined ? 'srt' : 'vtt').map((cue) => ({
      start_frame: toFrame(cue.start),
      end_frame: toFrame(cue.end),
      text: cue.text,
      ...(cue.words
        ? {
            words: cue.words.map((w) => ({
              text: w.text,
              start_frame: toFrame(w.start),
              end_frame: toFrame(w.end),
            })),
          }
        : {}),
    }));
  const style = mergeStyle(undefined, a.style);
  const ids: string[] = [];
  const warnings: string[] = [];
  for (const seg of segments) {
    if (seg.start_frame < 0) {
      throw new CfError('bad_request', `A caption starts before 0 s (${seg.text.slice(0, 40)})`, {
        hint: 'Use offset_seconds to move them later',
      });
    }
    if (seg.end_frame <= seg.start_frame) {
      throw new CfError(
        'bad_request',
        `Caption "${seg.text.slice(0, 40)}" does not end at least one frame after it starts`,
      );
    }
    const start = seg.start_frame * tpf;
    const words = seg.words?.map((w) => {
      if (w.end_frame < w.start_frame) {
        throw new CfError('bad_request', `Word "${w.text}" ends before it starts`);
      }
      // Word times are on the caption's own clock, which starts at 0.
      return {
        text: w.text,
        t: (w.start_frame - seg.start_frame) * tpf,
        end: (w.end_frame - seg.start_frame) * tpf,
      };
    });
    const clip: StoredClip = {
      id: nextId(doc, 'c'),
      type: 'caption',
      kind: 'video',
      text: seg.text,
      ...(words?.length ? { words } : {}),
      ...(style ? { style } : {}),
      ...withSpans(
        checkSpans(
          { text: seg.text, ...(words?.length ? { words } : {}) },
          'spans' in seg ? seg.spans : undefined,
        ),
      ),
      start,
      in: 0,
      duration: (seg.end_frame - seg.start_frame) * tpf,
      link: null,
      enabled: true,
    };
    warnings.push(...placeOver(doc, track, clip));
    ids.push(clip.id);
  }
  const first = segments[0];
  return ok(first ? first.start_frame * tpf : 0, {
    clip_ids: ids,
    ...(ids[0] ? { clip_id: ids[0] } : {}),
    warnings,
  });
}

function textSet(doc: TimelineDoc, a: EditArgsOf<'text.set'>): OpOutcome {
  if (Boolean(a.clip_ids) === Boolean(a.track_id)) {
    throw new CfError('bad_request', 'Give clip_ids or track_id');
  }
  const targets: Located[] = a.track_id
    ? (() => {
        const track = getTrack(doc, a.track_id);
        return track.clips
          .filter((c) => c.type === 'title' || c.type === 'caption')
          .map((clip) => ({ track, clip }));
      })()
    : (a.clip_ids ?? []).map((id) => locate(doc, id));
  if (!targets.length)
    throw new CfError('bad_request', `Track ${a.track_id} has no titles or captions`);
  if ((a.text !== undefined || a.spans !== undefined) && targets.length !== 1) {
    throw new CfError('bad_request', 'text and spans change one clip at a time', {
      hint: 'Give a single clip id',
    });
  }
  for (const { track, clip } of targets) {
    if (clip.type !== 'title' && clip.type !== 'caption') {
      throw new CfError('bad_request', `Clip ${clip.id} is not a title or caption`);
    }
    assertUnlocked(track);
    if (a.text !== undefined) {
      clip.text = a.text;
      // New text no longer matches the old word timings, nor spans counted in its words.
      if (clip.type === 'caption') delete clip.words;
      if (a.spans === undefined) delete clip.spans;
    }
    if (a.spans !== undefined) {
      const spans = checkSpans(clip, a.spans);
      if (spans) clip.spans = spans;
      else delete clip.spans;
    }
    const style = mergeStyle(clip.style, a.style);
    if (style) clip.style = style;
    else delete clip.style;
  }
  const first = targets[0]?.clip;
  return ok(first?.start ?? 0, {
    clip_ids: targets.map((t) => t.clip.id),
    ...(first ? { clip_id: first.id } : {}),
  });
}

// ------------------------------------------------------------------------------ transitions

interface Cut {
  track: StoredTrack;
  a: StoredClip;
  b: StoredClip;
}

/** Frames of a transition before and after its cut (the first half rounds down). */
export function transitionHalves(duration: number, tpf: number): { before: number; after: number } {
  const frames = Math.round(duration / tpf);
  const before = Math.floor(frames / 2);
  return { before: before * tpf, after: (frames - before) * tpf };
}

/**
 * Why a transition can't play, or undefined when it can: both clips on its track, touching,
 * enabled, with enough source past the cut on each side.
 */
function transitionProblem(
  doc: TimelineDoc,
  track: StoredTrack,
  tr: StoredTransition,
): string | undefined {
  const a = track.clips.find((c) => c.id === tr.a);
  const b = track.clips.find((c) => c.id === tr.b);
  if (!a || !b) return 'one of its clips is gone';
  if (end(a) !== b.start) return 'its clips no longer touch';
  if (!a.enabled || !b.enabled) return 'one of its clips is disabled';
  const tpf = ticksPerFrame(doc.sequence.fps);
  const { before, after } = transitionHalves(tr.duration, tpf);
  if (b.duration < after || a.duration < before) return 'it is longer than one of its clips';
  const frames = Math.round(tr.duration / tpf);
  const room = handleRoom(doc, a, b, tpf, frames);
  if (room.past < after / tpf)
    return `clip ${a.id} has ${shown(room.past * tpf)} s of source past its end, and this ${shown(tr.duration)} s transition plays ${shown(after)} s of it`;
  if (room.before < before / tpf)
    return `clip ${b.id} has ${shown(room.before * tpf)} s of source before its start, and this ${shown(tr.duration)} s transition plays ${shown(before)} s of it`;
  return undefined;
}

/** Whether clip `c` has source for `frames` more frames at `edge`. */
function hasSource(
  doc: TimelineDoc,
  c: StoredClip,
  edge: 'start' | 'end',
  frames: number,
  tpf: number,
): boolean {
  if (frames <= 0) return true;
  try {
    checkSourceRange(doc, retimed(c, extended(c, edge, frames * tpf)));
    return true;
  } catch {
    return false;
  }
}

/**
 * Source frames past the cut on each side, counted up to `cap`, and the longest transition that
 * plays on handles alone (its first half before the cut, rounded down).
 */
function handleRoom(
  doc: TimelineDoc,
  a: StoredClip,
  b: StoredClip,
  tpf: number,
  cap: number,
): { past: number; before: number; longest: number } {
  const most = (c: StoredClip, edge: 'start' | 'end') => {
    let lo = 0;
    let hi = cap + 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (hasSource(doc, c, edge, mid, tpf)) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  const past = most(a, 'end');
  const before = most(b, 'start');
  return { past, before, longest: Math.min(2 * past, 2 * before + 1) };
}

/** The longest transition that plays on handles at a cut, in words for a hint. */
function handlesFit(longest: number, tpf: number): string {
  return longest > 0
    ? `With mode: 'handles', up to ${shown(longest * tpf)} s fits at this cut`
    : "No transition fits on mode: 'handles' at this cut";
}

/** Refuses a document holding a transition that can't play (timeline.load). */
export function assertTransitions(doc: TimelineDoc): void {
  for (const track of doc.tracks)
    for (const tr of track.transitions ?? []) {
      const problem = transitionProblem(doc, track, tr);
      if (problem) throw new CfError('bad_request', `Transition ${tr.id} can't play: ${problem}`);
    }
}

/**
 * Fits transitions an edit made impossible, saying what changed: one short of source (a clip
 * sped up, trimmed or slipped) shortens to the longest length that plays; one whose clips no
 * longer meet is removed.
 */
function tidyTransitions(doc: TimelineDoc): string[] {
  const warnings: string[] = [];
  const tpf = ticksPerFrame(doc.sequence.fps);
  for (const track of doc.tracks) {
    if (!track.transitions) continue;
    track.transitions = track.transitions.filter((tr) => {
      const problem = transitionProblem(doc, track, tr);
      if (!problem) return true;
      const full = tr.duration;
      if (/source|longer/.test(problem)) {
        for (let d = full - tpf; d >= 2 * tpf; d -= tpf) {
          tr.duration = d;
          if (!transitionProblem(doc, track, tr)) {
            warnings.push(
              `Transition ${tr.id} shortened from ${shown(full)} to ${shown(d)} s: ${problem}`,
            );
            return true;
          }
        }
        tr.duration = full;
      }
      warnings.push(`Transition ${tr.id} was removed: ${problem}`);
      return false;
    });
    if (!track.transitions.length) delete track.transitions;
  }
  return warnings;
}

function findTransition(
  doc: TimelineDoc,
  id: string,
): { track: StoredTrack; tr: StoredTransition } {
  for (const track of doc.tracks) {
    const tr = track.transitions?.find((x) => x.id === id);
    if (tr) return { track, tr };
  }
  const ids = doc.tracks.flatMap((t) => (t.transitions ?? []).map((x) => x.id));
  throw new CfError('not_found', `No transition ${id}`, {
    hint: ids.length ? `Transitions: ${ids.join(', ')}` : 'The timeline has no transitions',
  });
}

function checkKind(track: StoredTrack, kind: StoredTransition['kind']): void {
  if ((track.kind === 'audio') !== (kind === 'crossfade')) {
    throw new CfError(
      'bad_request',
      track.kind === 'audio'
        ? `Audio tracks take crossfade transitions, not ${kind}`
        : 'crossfade is for audio tracks, or a video clip with sound linked to it; video alone takes dissolve, wipes, slides and the rest',
      { hint: 'See video://catalog/transitions' },
    );
  }
}

/** Sets a transition on a cut, replacing one already there, and checks it can play. */
function putTransition(
  doc: TimelineDoc,
  cut: Cut,
  kind: StoredTransition['kind'],
  duration: number,
): string {
  const existing = cut.track.transitions?.find((t) => t.a === cut.a.id && t.b === cut.b.id);
  const tr: StoredTransition = {
    id: existing?.id ?? nextId(doc, 'x'),
    a: cut.a.id,
    b: cut.b.id,
    kind,
    duration,
  };
  const problem = transitionProblem(doc, cut.track, tr);
  if (problem) {
    const tpf = ticksPerFrame(doc.sequence.fps);
    const { longest } = handleRoom(doc, cut.a, cut.b, tpf, Math.round(duration / tpf));
    throw new CfError('bad_request', `The transition can't play: ${problem}`, {
      hint: `${handlesFit(longest, tpf)}. mode: 'overlap', or trimming the clips, leaves more source past the cut`,
    });
  }
  cut.track.transitions = [...(cut.track.transitions ?? []).filter((t) => t !== existing), tr].sort(
    (x, y) =>
      cut.track.clips.findIndex((c) => c.id === x.a) -
      cut.track.clips.findIndex((c) => c.id === y.a),
  );
  return tr.id;
}

function transitionAdd(doc: TimelineDoc, a: EditArgsOf<'transition.add'>): OpOutcome {
  const { ref, members } = unlockedGroup(doc, a.clip_id);
  const next = touching(ref.track, ref.clip).after;
  if (!next) {
    throw new CfError(
      'bad_request',
      `No clip starts where ${a.clip_id} ends, so there is no cut for a transition`,
      {
        hint: 'Move the clips so they touch; for a fade from or to black use clip.set_animation with fade',
      },
    );
  }
  // A crossfade is sound only: on a video clip it goes on the audio linked to it, and the
  // picture cuts hard.
  const soundOnly = a.kind === 'crossfade';
  if (soundOnly && ref.track.kind !== 'audio') {
    if (!members.some((m) => m.track.kind === 'audio')) checkKind(ref.track, a.kind);
  } else {
    checkKind(ref.track, a.kind);
  }
  const tpf = ticksPerFrame(doc.sequence.fps);
  const frames = lengthFrames(a.duration_seconds, doc.sequence.fps, 'duration_seconds', 2);
  const duration = framesToTicks(frames, doc.sequence.fps);
  const { before, after } = transitionHalves(duration, tpf);
  // The same cut on every track of the link group, where the next clip there touches too.
  const cuts: Cut[] = [];
  for (const m of members) {
    const b = m === ref ? next : touching(m.track, m.clip).after;
    if (!b || (m !== ref && next.link && b.link !== next.link)) continue;
    if (soundOnly && m.track.kind !== 'audio') continue;
    assertUnlocked(m.track);
    cuts.push({ track: m.track, a: m.clip, b });
  }
  if (soundOnly && a.mode === 'overlap' && members.some((m) => m.track.kind !== 'audio')) {
    // How long a crossfade the sound's own handles hold, at the tightest of its cuts.
    const longest = cuts.length
      ? Math.min(...cuts.map((c) => handleRoom(doc, c.a, c.b, tpf, frames).longest))
      : undefined;
    throw new CfError(
      'bad_request',
      'A crossfade on linked clips would overlap the sound alone and pull it out of sync with the picture',
      {
        hint: `${longest === undefined ? "mode: 'handles' crossfades the sound alone (it moves nothing)" : `${handlesFit(longest, tpf)}, crossfading the sound alone (it moves nothing)`}; a video kind such as dissolve blends picture and sound together, with overlap too`,
      },
    );
  }
  if (!cuts.length) {
    throw new CfError(
      'bad_request',
      `No audio clip linked to ${a.clip_id} meets the next one at this cut`,
      {
        hint: 'Put the crossfade on the audio clip before the cut, or use a video kind such as dissolve',
      },
    );
  }
  const warnings: string[] = [];
  if (a.mode === 'overlap') {
    // Free source on each side of the cut by overlapping the clips; later clips move earlier.
    const cutAt = end(ref.clip);
    const others = doc.tracks.filter((t) => !cuts.some((c) => c.track === t));
    if (a.other_tracks === 'extract') {
      // The same span out of every other unlocked track, so what plays after the cut stays in sync.
      removeSpan(
        doc,
        others.filter((t) => !t.locked),
        cutAt - after,
        cutAt + before,
        true,
      );
    } else {
      // Clips linked to the one before the cut keep their place with it: they are in sync, only
      // longer than its shortened end. Everything else past the cut now plays late.
      const partner = (c: StoredClip) =>
        Boolean(ref.clip.link) && c.link === ref.clip.link && c.start < cutAt;
      const late = others.flatMap((t) =>
        t.clips
          .filter((c) => end(c) > cutAt - after && !partner(c))
          .map((c) => `${c.id} (${t.id})`),
      );
      const longer = others.flatMap((t) =>
        t.clips.filter((c) => partner(c) && end(c) > cutAt - after).map((c) => c.id),
      );
      if (longer.length && after > 0) {
        warnings.push(
          `${longer.join(', ')} (linked to ${ref.clip.id}) stay in sync with it but keep their length, so they run ${shown(after)} s past its new end; clip.trim them to match if they should end with it`,
        );
      }
      if (late.length) {
        warnings.push(
          `Everything after the cut on ${ref.track.id} moved ${shown(before + after)} s earlier; clips on other tracks did not, so these now play ${shown(before + after)} s later against it: ${late.join(', ')}. other_tracks: 'extract' takes the same span out of the other tracks to keep them in sync`,
        );
      }
    }
    for (const cut of cuts) {
      if (cut.a.duration <= after || cut.b.duration <= before) {
        throw new CfError('bad_request', 'The transition is longer than one of its clips', {
          hint: 'Use a shorter duration',
        });
      }
      const at = end(cut.a);
      moveEdge(cut.a, 'end', -after);
      moveEdge(cut.b, 'start', before);
      shiftFrom(cut.track, at + before, -(before + after));
      checkSourceRange(doc, cut.a);
      checkSourceRange(doc, cut.b);
    }
  }
  const ids = cuts.map((cut) =>
    putTransition(doc, cut, cut.track.kind === 'audio' ? 'crossfade' : a.kind, duration),
  );
  const focus = end(ref.clip);
  return ok(focus, {
    clip_ids: ids,
    temporal: true,
    ...(ids[0] ? { clip_id: ids[0] } : {}),
    ...(warnings.length ? { warnings } : {}),
  });
}

function transitionSet(doc: TimelineDoc, a: EditArgsOf<'transition.set'>): OpOutcome {
  const { track, tr } = findTransition(doc, a.transition_id);
  assertUnlocked(track);
  const kind = a.kind ?? tr.kind;
  checkKind(track, kind);
  const duration =
    a.duration_seconds !== undefined
      ? framesToTicks(
          lengthFrames(a.duration_seconds, doc.sequence.fps, 'duration_seconds', 2),
          doc.sequence.fps,
        )
      : tr.duration;
  const clipA = track.clips.find((c) => c.id === tr.a) as StoredClip;
  const clipB = track.clips.find((c) => c.id === tr.b) as StoredClip;
  putTransition(doc, { track, a: clipA, b: clipB }, kind, duration);
  return ok(end(clipA), { clip_id: tr.id, temporal: true });
}

function transitionRemove(doc: TimelineDoc, a: EditArgsOf<'transition.remove'>): OpOutcome {
  const { track, tr } = findTransition(doc, a.transition_id);
  assertUnlocked(track);
  track.transitions = track.transitions?.filter((t) => t !== tr);
  if (!track.transitions?.length) delete track.transitions;
  const clipA = track.clips.find((c) => c.id === tr.a);
  return ok(clipA ? end(clipA) : 0, { clip_id: tr.id, temporal: true });
}

function videoClip(doc: TimelineDoc, clipId: string, tool: string): Located {
  const found = locate(doc, clipId);
  if (found.clip.kind !== 'video') {
    const partner = found.clip.link
      ? doc.tracks
          .flatMap((t) => t.clips)
          .find((c) => c.link === found.clip.link && c.kind === 'video')
      : undefined;
    throw new CfError('bad_request', `${tool} applies to video clips; ${clipId} is audio`, {
      hint: partner ? `Use its linked video clip ${partner.id}` : 'Pick a clip on a video track',
    });
  }
  assertUnlocked(found.track);
  return found;
}

/**
 * Sets an animatable field: undefined keeps it, null resets it, defaults are not stored.
 * Values outside `limits` are refused (tool schemas share one shape without ranges).
 */
function setAnimatable<K extends string>(
  target: Partial<Record<K, StoredAnimatable | undefined>>,
  key: K,
  value: Animatable | null | undefined,
  fallback: number,
  clip: StoredClip,
  tpf: number,
  limits: readonly [number, number],
): void {
  if (value === undefined) return;
  checkKeyframes(key, value, tpf);
  const values =
    value === null ? [] : typeof value === 'number' ? [value] : value.keyframes.map((k) => k.value);
  const bad = values.find((v) => v < limits[0] || v > limits[1]);
  if (bad !== undefined) {
    throw new CfError('bad_request', `${key} ${bad} is out of range`, {
      hint: `${key} goes from ${limits[0]} to ${limits[1]}`,
    });
  }
  if (value === null || value === fallback) {
    delete target[key];
    return;
  }
  target[key] = toStoredAnim(value, clip, tpf);
}

function clipSetTransform(doc: TimelineDoc, a: EditArgsOf<'clip.set_transform'>): OpOutcome {
  const { clip } = videoClip(doc, a.clip_id, 'clip.set_transform');
  const tpf = ticksPerFrame(doc.sequence.fps);
  const t: StoredTransform = { ...clip.transform };
  // A corner pin and the box fields both say where the picture goes, so each replaces the other.
  const placed = PLACEMENT.filter((k) => a[k] !== undefined);
  if (a.corners && placed.length) {
    throw new CfError('bad_request', `corners and ${placed.join(', ')} both place the picture`, {
      hint: 'Send corners alone, or the box fields without corners',
    });
  }
  if (a.corners) {
    for (const k of PLACEMENT) delete t[k];
    t.corners = storedCorners(a.corners, clip, tpf);
  } else if (a.corners === null || placed.length) delete t.corners;
  for (const key of TRANSFORM_NUMBERS) {
    setAnimatable(t, key, a[key], TRANSFORM_DEFAULTS[key], clip, tpf, TRANSFORM_LIMITS[key]);
  }
  if (a.fit !== undefined) {
    if (a.fit === null || a.fit === 'contain') delete t.fit;
    else t.fit = a.fit;
  }
  if (a.flip !== undefined) {
    if (a.flip === null || a.flip === 'none') delete t.flip;
    else t.flip = a.flip;
  }
  if (a.crop !== undefined) {
    const c = a.crop;
    if (c === null || (!c.left && !c.right && !c.top && !c.bottom)) delete t.crop;
    else if (c.of === 'frame') {
      // The default basis is stored as no basis, as timelines from before it were.
      const { of: _, ...rest } = c;
      t.crop = rest;
    } else t.crop = c;
  }
  if (Object.keys(t).length) clip.transform = t;
  else delete clip.transform;
  return ok(clip.start, { clip_id: clip.id });
}

function clipSetBlend(doc: TimelineDoc, a: EditArgsOf<'clip.set_blend'>): OpOutcome {
  const { clip } = videoClip(doc, a.clip_id, 'clip.set_blend');
  if (a.mode === 'normal') delete clip.blend;
  else clip.blend = a.mode;
  return ok(clip.start, { clip_id: clip.id });
}

type ToolMask = NonNullable<EditArgsOf<'clip.set_mask'>['mask']>;
type ToolShape = Omit<ToolMask, 'feather' | 'invert' | 'mode' | 'add'>;

function clipSetMask(
  doc: TimelineDoc,
  a: EditArgsOf<'clip.set_mask'>,
  resolve: MediaResolver,
): OpOutcome {
  const { clip } = videoClip(doc, a.clip_id, 'clip.set_mask');
  if (!a.mask) {
    delete clip.mask;
    return ok(clip.start, { clip_id: clip.id });
  }
  if (clip.type === 'adjustment') {
    throw new CfError(
      'bad_request',
      `${clip.id} is an adjustment clip: its effects cover the whole picture, and a mask does not narrow them`,
      {
        hint: 'An effect on part of the picture goes on a masked copy of the clip, on a track above it',
      },
    );
  }
  const m = a.mask;
  const shapes: ToolShape[] = [m, ...(m.add ?? [])];
  const baked =
    m.mode === 'fill' || (m.add?.length ?? 0) > 0 || shapes.some((x) => x.shape === 'matte');
  if (baked && clip.type !== 'media') {
    const what =
      m.mode === 'fill' ? 'mode fill' : m.add?.length ? 'A mask of several shapes' : 'A matte mask';
    throw new CfError(
      'bad_request',
      `${what} works on a clip of imported or created media, not a ${clip.type} clip`,
      {
        hint: `It is made from the clip's own source file before the render, frame by frame, and a ${clip.type === 'timeline' ? 'nested timeline' : clip.type} has no source file of its own. Bake it first: export.video the part, media.import {source: {job_id}}, and mask that clip`,
      },
    );
  }
  const tpf = ticksPerFrame(doc.sequence.fps);
  const mask: StoredMask = storedShape(m, clip, tpf, resolve, 'mask');
  if (m.add?.length)
    mask.add = m.add.map((x, i) => storedShape(x, clip, tpf, resolve, `add[${i}]`));
  if (m.feather) mask.feather = m.feather;
  if (m.invert) mask.invert = true;
  if (m.mode && m.mode !== 'show') mask.mode = m.mode;
  clip.mask = mask;
  return ok(clip.start, { clip_id: clip.id });
}

/** One shape of a selection, checked and in stored form. */
function storedShape(
  m: ToolShape,
  clip: StoredClip,
  tpf: number,
  resolve: MediaResolver,
  where: string,
): StoredMaskShape {
  const of = where === 'mask' ? '' : ` (${where})`;
  if (m.shape === 'matte' && !m.media_id) {
    throw new CfError('bad_request', `A matte mask needs media_id${of}`, {
      hint: 'Give media_id: a picture or video whose alpha (or brightness) marks the selection, e.g. a create.cutout result',
    });
  }
  if (m.shape !== 'matte' && m.media_id) {
    throw new CfError('bad_request', `media_id applies only to matte masks, not ${m.shape}${of}`);
  }
  if (m.shape === 'matte' && m.media_id) {
    const matte = resolve(m.media_id);
    if (!matte?.video) {
      throw new CfError(
        matte ? 'bad_request' : 'not_found',
        matte ? `Media ${m.media_id} has no picture to select with` : `No media ${m.media_id}`,
        {
          hint: 'Give a picture or video whose alpha (or brightness) marks the selection, e.g. a create.cutout result',
        },
      );
    }
    if (clip.type === 'media' && clip.media_id === m.media_id) {
      throw new CfError('bad_request', 'A clip cannot be its own matte', {
        hint: 'Make a matte of it first, e.g. create.cutout with a region, and give that media_id',
      });
    }
    const fixed = MASK_NUMBERS.filter((k) => m[k] !== undefined && m[k] !== null);
    if (fixed.length) {
      throw new CfError('bad_request', `${fixed.join(', ')} do not apply to a matte mask${of}`, {
        hint: 'A matte selects by its own pixels; to move or scale it, change the matte media',
      });
    }
  }
  if (m.shape === 'polygon' && !m.points) {
    throw new CfError('bad_request', `A polygon mask needs points${of}`, {
      hint: 'Give points: [[x, y], ...] with at least 3 corners in the clip picture (0–1)',
    });
  }
  if (m.shape !== 'polygon' && m.points) {
    throw new CfError('bad_request', `points apply only to polygon masks, not ${m.shape}${of}`);
  }
  if (m.corner_radius && m.shape !== 'rectangle') {
    throw new CfError('bad_request', `corner_radius applies only to rectangle masks${of}`);
  }
  const shape: StoredMaskShape = { shape: m.shape };
  for (const key of MASK_NUMBERS)
    setAnimatable(shape, key, m[key], MASK_DEFAULTS[key], clip, tpf, MASK_LIMITS[key]);
  if (m.corner_radius) shape.corner_radius = m.corner_radius;
  if (m.points) shape.points = storedPoints(m.points, clip, tpf);
  if (m.media_id) shape.media_id = m.media_id;
  return shape;
}

type ToolPoints = ToolShape['points'];

/** The transform fields a corner pin replaces. */
const PLACEMENT = ['x', 'y', 'scale', 'scale_x', 'scale_y', 'rotation', 'fit'] as const;

/** A corner pin in stored form, checked and keyed as polygon corners are. */
function storedCorners(
  c: NonNullable<EditArgsOf<'clip.set_transform'>['corners']>,
  clip: StoredClip,
  tpf: number,
): StoredCorners {
  if (Array.isArray(c)) return c;
  const p = storedPoints(
    { keyframes: c.keyframes.map(({ corners, ...k }) => ({ ...k, points: corners })) },
    clip,
    tpf,
    'corners',
  );
  if (Array.isArray(p)) return p;
  return { keyframes: p.keyframes.map(({ points, ...k }) => ({ ...k, corners: points })) };
}

/** Polygon corners in stored form: keyframe frames become source ticks, as other keyframes do. */
function storedPoints(
  p: NonNullable<ToolPoints>,
  clip: StoredClip,
  tpf: number,
  field = 'points',
): StoredPoints {
  if (Array.isArray(p)) return p;
  const frameOf = (s: number) => Math.round((s * TICKS_PER_SECOND) / tpf);
  const frames = p.keyframes.map((k) => frameOf(k.at_seconds));
  if (new Set(frames).size !== frames.length) {
    throw new CfError('bad_request', `${field}: two keyframes land on one frame`, {
      hint: `Keep keyframes at least a frame (${tpf / TICKS_PER_SECOND} s) apart`,
    });
  }
  const unknown = p.keyframes.find((k) => k.ease && !(EASES as readonly string[]).includes(k.ease));
  if (unknown) {
    throw new CfError('bad_request', `${field}: unknown ease ${unknown.ease}`, {
      hint: `Use one of ${EASES.join(', ')}`,
    });
  }
  const count = p.keyframes[0]?.points.length ?? 0;
  if (p.keyframes.some((k) => k.points.length !== count)) {
    throw new CfError('bad_request', 'points: every keyframe needs the same number of corners', {
      hint: `The first keyframe has ${count}; each corner moves to the same-numbered corner of the next keyframe`,
    });
  }
  const sorted = [...p.keyframes].sort((a, b) => a.at_seconds - b.at_seconds);
  if (sorted.length === 1 && sorted[0]) return sorted[0].points;
  return {
    keyframes: sorted.map((k) => ({
      t: clip.in + frameOf(k.at_seconds) * tpf,
      points: k.points,
      ...(k.ease && k.ease !== 'linear' ? { ease: k.ease as Ease } : {}),
    })),
  };
}

function clipSetAnimation(doc: TimelineDoc, a: EditArgsOf<'clip.set_animation'>): OpOutcome {
  const { clip } = videoClip(doc, a.clip_id, 'clip.set_animation');
  const fps = doc.sequence.fps;
  const anim: StoredAnimation = { ...clip.animation };
  for (const part of ['in', 'out'] as const) {
    const v = a[part];
    if (v === null) delete anim[part];
    else if (v) {
      const frames = lengthFrames(v.duration_seconds, fps, `${part}.duration_seconds`);
      anim[part] = { name: v.name, duration: framesToTicks(frames, fps) };
    }
  }
  if (a.loop === null) delete anim.loop;
  else if (a.loop) {
    const period = lengthFrames(a.loop.period_seconds ?? 1, fps, 'loop.period_seconds');
    const from =
      a.loop.start_seconds !== undefined ? frameAt(a.loop.start_seconds, fps) : undefined;
    const to = a.loop.end_seconds !== undefined ? frameAt(a.loop.end_seconds, fps) : undefined;
    if (from !== undefined && to !== undefined && to <= from) {
      throw new CfError(
        'bad_request',
        `loop end_seconds ${a.loop.end_seconds} is not a frame or more after start_seconds ${a.loop.start_seconds}`,
        { hint: 'end_seconds is the time from the clip start the loop stops before' },
      );
    }
    anim.loop = {
      name: a.loop.name,
      period: framesToTicks(period, fps),
      strength: a.loop.strength,
      // On the source, as keyframes are, so trims and splits keep it on the same moment.
      ...(from !== undefined ? { from: clip.in + framesToTicks(from, fps) } : {}),
      ...(to !== undefined ? { to: clip.in + framesToTicks(to, fps) } : {}),
    };
  }
  const warnings: string[] = [];
  if ((anim.in?.duration ?? 0) + (anim.out?.duration ?? 0) > clip.duration) {
    warnings.push(
      `The entrance and exit together are longer than clip ${clip.id}, so they overlap`,
    );
  }
  if (a.loop && anim.loop && (anim.loop.from !== undefined || anim.loop.to !== undefined)) {
    const tpf = ticksPerFrame(fps);
    const n = Math.round(clip.duration / tpf);
    const plays = Array.from({ length: n }, (_, i) => loopPlays(anim.loop, clip, tpf, i)).some(
      Boolean,
    );
    if (!plays) {
      warnings.push(
        `The loop's start_seconds to end_seconds span misses all of clip ${clip.id} (0 to ${frameSeconds(n, fps)} s from its start), so it never shows`,
      );
    }
  }
  if (Object.keys(anim).length) clip.animation = anim;
  else delete clip.animation;
  return ok(clip.start, { clip_id: clip.id, temporal: true, warnings });
}

/** Timeline length in ticks. */
export function timelineEnd(doc: Pick<TimelineDoc, 'tracks'>): number {
  return doc.tracks.reduce((max, t) => Math.max(max, trackEnd(t)), 0);
}

/**
 * A media's length in whole frames at the sequence rate, its last part frame counted: a frame
 * that starts before the media ends shows it (the tail of a word, the last picture).
 */
function mediaFrames(duration: number, tpf: number): number {
  return Math.ceil(duration / tpf - 1e-6);
}
