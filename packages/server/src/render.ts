import { basename } from 'node:path';
import { inBetween, type MediaFacts, ticksPerFrame, timelineEnd } from '@cuttingfloor/core';
import {
  betweenFile,
  betweenFrames,
  betweenPicture,
  betweenStart,
  clipPasses,
  type ImageFormat,
  installedFonts,
  lengthFrames,
  type MatteSource,
  type MediaRecord,
  type MltSource,
  makingJob,
  mediaRef,
  notReady,
  passedAudio,
  passedFile,
  passFrames,
  probe,
  renderTimelineFrames,
  renderWaveform,
  selectedFile,
  selectedPicture,
  selectionPass,
  sourceKey,
} from '@cuttingfloor/engine';
import {
  CfError,
  KEEP_MS,
  type MediaRef,
  type StoredClip,
  span,
  type TimelineDoc,
  type TimelineView,
} from '@cuttingfloor/schema';
import { copyFor, copyJob } from './copy-jobs.ts';
import type { Runtime } from './runtime.ts';

/** Resolves every media file a timeline uses, for previews (proxies) or exports. */
export async function sourcesFor(
  rt: Runtime,
  owner: string,
  doc: TimelineDoc,
  purpose: 'preview' | 'export',
  /** false for picture-only renders, which play clips without their cleaned sound. */
  sound = true,
  /** false to leave the copies source passes make for later (addPasses, inside a job). */
  passes = true,
  fills: FillOptions = {},
): Promise<{ sources: Map<string, MltSource>; offline: string[] }> {
  const sources = new Map<string, MltSource>();
  const offline: string[] = [];
  for (const id of mediaIdsOf(doc)) {
    const record = await rt.media.find(owner, id);
    if (!record || record.status === 'failed' || record.status === 'importing') {
      offline.push(id);
      continue;
    }
    // Previews may read the original while it is conformed; exports wait for the mezzanine.
    if (purpose === 'export' && record.status !== 'ready') throw notReady(record, 'an export');
    sources.set(id, await rt.media.picture(record, purpose));
  }
  if (passes) await addPasses(rt, owner, doc, sources, purpose, sound, undefined, fills);
  return { sources, offline };
}

/**
 * Adds the copies some clips play instead of their media: sound cleaned over the clip's whole
 * source (voice_denoise), and a picture with in-between frames (clip.set_speed interpolate).
 * Each is made from the source once and kept with the media.
 */
export async function addPasses(
  rt: Runtime,
  owner: string,
  doc: TimelineDoc,
  sources: Map<string, MltSource>,
  purpose: 'preview' | 'export',
  sound: boolean,
  signal?: AbortSignal,
  fills: FillOptions = {},
): Promise<void> {
  const fps = doc.sequence.fps;
  const tpf = ticksPerFrame(fps);
  // A frames render needs only the fills of clips at its frames; the others play as they are
  // (unseen there) and their fills keep going.
  const shown = (c: StoredClip, top: boolean) => {
    if (!top) return true;
    const from = c.start;
    const to = c.start + c.duration;
    if (fills.range) return fills.range.start * tpf < to && fills.range.end * tpf > from;
    if (fills.frames) return fills.frames.some((f) => f * tpf >= from && f * tpf < to);
    return true;
  };
  for (const body of [doc, ...Object.values(doc.nested ?? {})])
    for (const t of body.tracks)
      for (const c of t.clips) {
        if (!c.enabled || c.type !== 'media') continue;
        const media = sources.get(c.media_id);
        const key = sourceKey(c, doc.sequence);
        if (!media || key === c.media_id || sources.has(key)) continue;
        const record = await rt.media.find(owner, c.media_id);
        if (!record) continue;
        // A matte mask, a selection of several shapes, or any selection that is filled plays a
        // copy of the picture through that selection; in-between frames are made from that.
        const plain = await selected(rt, owner, doc, c, media, purpose, signal, {
          ...fills,
          needed: shown(c, body === doc),
        });
        if (!plain) continue;
        const between = inBetween(c, fps);
        if (between) {
          const own = record.probe?.video?.fps;
          // A source with frames enough for the slowest part plays as it is.
          if (plain.image || !own || own.num / own.den >= between.fps) {
            sources.set(key, plain);
            continue;
          }
          // Made once per clip and speed, from the full picture (or the clip's selection
          // copy, itself made at full size), whatever size it is shown at: a job of its own.
          const input = plain === media ? await rt.media.sourceFile(record, 'export') : plain.path;
          // Only this clip's copy is brought to this node, when another server made it.
          const copy = basename(betweenFile('.', between, 'export'));
          const dir = await rt.media.derivedDirWith(owner, c.media_id, ['between'], [copy]);
          const options = {
            source: own,
            purpose: 'export' as const,
            alpha: plain.alpha,
            ...(record.probe?.duration ? { duration: record.probe.duration } : {}),
          };
          const made = await copyJob(
            rt,
            {
              owner,
              mediaId: c.media_id,
              timelineId: fills.timelineId,
              clipId: c.id,
              kind: 'in-between',
            },
            betweenFile(dir, between, 'export'),
            betweenFrames(between, own, record.probe?.duration ?? undefined),
            between.to - between.from,
            ({ signal: own2, onProgress }) =>
              betweenPicture(input, dir, between, { ...options, signal: own2, onProgress }).then(
                async (b) => {
                  await rt.media.keepDerived(owner, c.media_id, ['between'], [copy]);
                  return b.path;
                },
              ),
          );
          const path = await copyFor(rt, made, c.id, {
            signal,
            needed: shown(c, body === doc),
            waiting: fills.waiting,
            aside: fills.aside,
          });
          if (!path) continue;
          sources.set(key, {
            ...plain,
            path,
            offset: betweenStart(between, own),
            stretch: between.fps / between.sequence,
            ...(await lastFrame(path, between.sequence)),
          });
          continue;
        }
        if (plain !== media) {
          sources.set(key, plain);
          continue;
        }
        if (!sound) continue;
        const input = await rt.media.sourceFile(record, 'export');
        const cleaned = basename(passedFile('.', clipPasses(c)));
        const path = await passedAudio(
          input,
          await rt.media.derivedDirWith(owner, c.media_id, ['cleaned'], [cleaned]),
          clipPasses(c),
          signal,
        );
        await rt.media.keepDerived(owner, c.media_id, ['cleaned'], [cleaned]);
        sources.set(key, { ...plain, path, image: false });
      }
}

/** Seconds into a copy of its last frame, from the file itself. */
const lasts = new Map<string, number>();
async function lastFrame(path: string, rate: number): Promise<{ last?: number }> {
  const known = lasts.get(path);
  if (known !== undefined) return { last: known };
  const frames = (await probe(path).catch(() => undefined))?.video?.frames;
  if (!frames) return {};
  const last = (frames - 1) / rate;
  lasts.set(path, last);
  return { last };
}

/** How renders treat fills (selection.ts mode fill), which take minutes to make. */
export interface FillOptions {
  /** The timeline, for the fill job's record. */
  timelineId?: string;
  /** A frames render: the timeline frames it shows. */
  frames?: number[];
  /** A render of a stretch: its timeline frames, end exclusive. */
  range?: { start: number; end: number };
  /** Inside a job that waits for a fill: what it is waiting for, heard each frame. */
  waiting?: (on: boolean, message: string) => void;
  /** Inside a job: waits for a copy out of its job slot (JobContext.aside). */
  aside?: <T>(wait: Promise<T>) => Promise<T>;
}

/**
 * A media clip's picture through its selection pass (selection.ts), or `media` itself when its
 * mask needs none. A fill is a job of its own (copy-jobs.ts): a job waits for it (`signal`); a
 * request refuses, naming the fill's job, unless the clip is not at the frames it renders
 * (then undefined: the clip plays as it is there).
 */
async function selected(
  rt: Runtime,
  owner: string,
  doc: TimelineDoc,
  c: StoredClip & { type: 'media' },
  media: MltSource,
  purpose: 'preview' | 'export',
  signal: AbortSignal | undefined,
  fills: FillOptions & { needed: boolean },
): Promise<MltSource | undefined> {
  const pass = selectionPass(c, doc.sequence.width / doc.sequence.height);
  if (!pass) return media;
  const record = await rt.media.find(owner, c.media_id);
  const v = record?.probe?.video;
  if (!record || !v || !media.width || !media.height) return media;
  const fill = pass.mask.mode === 'fill';
  const mattes = new Map<string, MatteSource>();
  for (const x of [pass.mask, ...(pass.mask.add ?? [])]) {
    if (x.shape !== 'matte' || !x.media_id || mattes.has(x.media_id)) continue;
    const m = await rt.media.find(owner, x.media_id);
    if (!m || m.status === 'failed' || m.status === 'importing') assertOnline([x.media_id]);
    // A fill is made once, at full size; show and hide follow the render's own size.
    const pic = await rt.media.picture(m as NonNullable<typeof m>, fill ? 'export' : purpose);
    mattes.set(x.media_id, { path: pic.path, image: pic.image, alpha: pic.alpha });
  }
  const input = {
    path: fill ? await rt.media.sourceFile(record, 'export') : media.path,
    width: media.width,
    height: media.height,
    image: media.image,
    alpha: media.alpha,
    fps: v.fps,
    duration: record.probe?.duration ?? 0,
  };
  // Only this pass's copy is brought to this node, when another server made it.
  const copy = basename(selectedFile(input, '.', pass, fill ? 'export' : purpose));
  const dir = await rt.media.derivedDirWith(owner, c.media_id, ['selected'], [copy]);
  let path: string;
  if (fill) {
    const made = await copyJob(
      rt,
      { owner, mediaId: c.media_id, timelineId: fills.timelineId, clipId: c.id, kind: 'fill' },
      selectedFile(input, dir, pass, 'export'),
      passFrames(input),
      input.image ? 1 : input.duration,
      async ({ signal: own, onProgress }) => {
        const made = await selectedPicture(input, dir, pass, mattes, 'export', {
          signal: own,
          onProgress,
        });
        await rt.media.keepDerived(owner, c.media_id, ['selected'], [copy]);
        return made;
      },
    );
    const got = await copyFor(rt, made, c.id, {
      signal,
      needed: fills.needed,
      waiting: fills.waiting,
      aside: fills.aside,
    });
    if (!got) return undefined;
    path = got;
  } else {
    path = await selectedPicture(input, dir, pass, mattes, purpose, signal ? { signal } : {});
    await rt.media.keepDerived(owner, c.media_id, ['selected'], [copy]);
  }
  // A fill copy has no alpha of its own; show and hide carry the selection as alpha.
  return { ...media, path, alpha: pass.mask.mode !== 'fill' };
}

/**
 * Refuses a timeline whose media was deleted or expired, before a cached render of it is
 * served: a deleted take must not come back from the cache.
 */
async function assertStillHeld(rt: Runtime, owner: string, doc: TimelineDoc): Promise<void> {
  const gone: string[] = [];
  for (const id of mediaIdsOf(doc)) if (!(await rt.media.exists(owner, id))) gone.push(id);
  assertOnline(gone);
}

/** The media a timeline uses: what enabled clips play, fonts their text is set in, LUTs. */
function mediaIdsOf(doc: TimelineDoc): Set<string> {
  // Media the clips play, fonts their text is set in, and LUTs their effects use.
  const luts = (effects: Array<{ name: string; params: Record<string, unknown> }> | undefined) =>
    (effects ?? []).flatMap((e) =>
      e.name === 'lut' && typeof e.params.media_id === 'string' ? [e.params.media_id] : [],
    );
  const bodies = [doc, ...Object.values(doc.nested ?? {})];
  const effectMedia = bodies.flatMap((body) => [
    ...luts(body.effects),
    ...body.tracks.flatMap((t) => [...luts(t.effects), ...t.clips.flatMap((c) => luts(c.effects))]),
  ]);
  const ids = new Set(
    [doc, ...Object.values(doc.nested ?? {})]
      .flatMap((body) =>
        body.tracks.flatMap((t) =>
          t.clips.flatMap((c) => {
            if (!c.enabled) return [];
            if (c.type === 'media')
              return [
                c.media_id,
                ...[c.mask, ...(c.mask?.add ?? [])].flatMap((x) =>
                  x?.media_id ? [x.media_id] : [],
                ),
              ];
            if ((c.type === 'title' || c.type === 'caption') && c.style?.font_media_id)
              return [c.style.font_media_id];
            return [];
          }),
        ),
      )
      .concat(effectMedia),
  );
  return ids;
}

export function assertOnline(offline: string[]): void {
  if (offline.length) {
    throw new CfError('media_offline', `Media not available: ${offline.join(', ')}`, {
      hint: `The media was deleted, or expired ${span(KEEP_MS.media)} after last use. Import the file again (or pick another media) and swap it into the clips with clip.replace`,
      detail: { media_ids: offline },
    });
  }
}

/** Loads the media records an edit refers to, so the synchronous edit math can resolve them. */
export async function mediaResolver(
  rt: Runtime,
  owner: string,
  ids: Iterable<string>,
): Promise<Map<string, MediaRef>> {
  const out = new Map<string, MediaRef>();
  const unready: MediaRecord[] = [];
  for (const id of new Set(ids)) {
    if (!/^m_[0-9a-z]{26}$/.test(id)) continue;
    const record = await rt.media.find(owner, id);
    if (!record) continue;
    if (record.status === 'importing') {
      unready.push(record);
      continue;
    }
    if (record.status === 'failed') {
      throw new CfError(
        'bad_request',
        `Media ${id} failed to import: ${record.error?.message ?? 'unknown error'}`,
      );
    }
    const ref = mediaRef(record);
    if (ref) out.set(id, ref);
  }
  if (unready.length) throw notReadyAll(unready);
  return out;
}

/** media_not_ready for every media an edit names that is not in yet, so one wait covers them all. */
function notReadyAll(records: MediaRecord[]): CfError {
  const [first] = records;
  if (records.length === 1 && first) return notReady(first, null);
  const jobs = records.map((r) => ({ media_id: r.media_id, ...makingJob(r) }));
  const ids = jobs.flatMap((j) => (j.job_id ? [j.job_id] : []));
  return new CfError(
    'media_not_ready',
    `${records.length} media are not in yet: ${jobs.map((j) => `${j.media_id} (${j.tool}${j.job_id ? ` job ${j.job_id}` : ''})`).join(', ')}`,
    {
      hint: `Edits and render.frames take an import once it is processing, a created media once its job completes. ${ids.length ? `job.get {job_ids: ${JSON.stringify(ids)}, wait_seconds: 30} answers as each one finishes;` : 'media.get says each status;'} call again once all are done`,
      detail: { media: jobs },
    },
  );
}

/** Loads the stored timelines an edit nests, so the synchronous edit math can resolve them. */
export async function timelineResolver(
  rt: Runtime,
  owner: string,
  ids: Iterable<string>,
): Promise<Map<string, TimelineDoc>> {
  const out = new Map<string, TimelineDoc>();
  for (const id of new Set(ids)) {
    if (!/^tl_[0-9a-f]{32}$/.test(id)) continue;
    const doc = await rt.timelines.find(owner, id);
    if (doc) out.set(id, doc);
  }
  return out;
}

/** Every string value under a `nested_timeline_id` key, anywhere in an args tree. */
export function nestedIdsIn(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) for (const v of value) nestedIdsIn(v, out);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === 'nested_timeline_id' && typeof v === 'string') out.push(v);
      else nestedIdsIn(v, out);
    }
  }
  return out;
}

/** Every font family a text style names (`style.font`), anywhere in an args tree. */
export function fontsIn(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) for (const v of value) fontsIn(v, out);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === 'font' && typeof v === 'string') out.push(v);
      else fontsIn(v, out);
    }
  }
  return out;
}

/**
 * Refuses a font family the image doesn't have, which would otherwise render in the default
 * font without a word. Skipped where fontconfig can't list fonts.
 */
export async function assertFonts(names: string[]): Promise<void> {
  if (!names.length) return;
  const installed = await installedFonts();
  if (!installed.length) return;
  const known = new Set(installed.map((f) => f.toLowerCase()));
  const missing = [...new Set(names)].find((n) => !known.has(n.toLowerCase()));
  if (!missing) return;
  const words = missing
    .toLowerCase()
    .split(/[\s_-]+/)
    .filter((w) => w.length > 2);
  const near = installed.filter((f) => words.some((w) => f.toLowerCase().includes(w)));
  const shown = (near.length ? near : installed).slice(0, 12);
  throw new CfError(
    'bad_request',
    `Font "${missing}" is not installed, so the text would fall back to the default font`,
    {
      hint: `${near.length ? 'Close matches' : 'Installed fonts include'}: ${shown.join(', ')} (video://catalog/fonts lists them all). For another font, media.import its .ttf or .otf and set font_media_id`,
    },
  );
}

/** Every string value under a `media_id` key, anywhere in an args tree. */
export function mediaIdsIn(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) for (const v of value) mediaIdsIn(v, out);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === 'media_id' && typeof v === 'string') out.push(v);
      else mediaIdsIn(v, out);
    }
  }
  return out;
}

/** Frames a preview shows: the edit point, or a filmstrip around it for temporal edits. */
export function previewFrames(doc: TimelineDoc, focusTicks: number, temporal: boolean): number[] {
  const length = lengthFrames(doc);
  if (!length) return [];
  const fps = doc.sequence.fps;
  const focus = Math.round(focusTicks / ticksPerFrame(fps));
  const second = Math.max(1, Math.round(fps.num / fps.den));
  const clamp = (f: number) => Math.min(length - 1, Math.max(0, f));
  const frames = temporal ? [focus - second, focus - 1, focus, focus + second] : [focus];
  return [...new Set(frames.map(clamp))].sort((a, b) => a - b);
}

export function framesUri(
  kind: 'timeline' | 'media',
  id: string,
  frames: number[],
  format: ImageFormat = 'webp',
): string {
  return `video://${kind}/${id}/frames/${frames.join('_')}.${format}`;
}

/**
 * Renders (or reads from cache) one image of timeline frames: a still for one frame, a grid
 * for several. Cached by timeline id, which is a content hash, so entries never go stale.
 */
export async function timelineImage(
  rt: Runtime,
  owner: string,
  timelineId: string,
  doc: TimelineDoc,
  frames: number[],
  options: {
    longEdge?: number;
    format?: ImageFormat;
    /** WebP and JPEG, 1–100. */
    quality?: number;
    signal?: AbortSignal;
    /** Full size from the original media instead of preview size from proxies. */
    full?: boolean;
  } = {},
): Promise<Buffer> {
  const longEdge = options.full
    ? Math.max(doc.sequence.width, doc.sequence.height)
    : (options.longEdge ?? 640);
  const format = options.format ?? 'webp';
  const cacheName = `${timelineId}-${frames.join('_')}-${longEdge}${options.full ? '-full' : ''}${options.quality ? `-q${options.quality}` : ''}.${format}`;
  await assertStillHeld(rt, owner, doc);
  const kept = await cachedFrame(rt, cacheName);
  if (kept) return kept;
  if (!timelineEnd(doc))
    throw new CfError('bad_request', 'The timeline is empty', {
      hint: 'Add a clip with clip.add first',
    });
  const { sources, offline } = await sourcesFor(
    rt,
    owner,
    doc,
    options.full ? 'export' : 'preview',
    false,
    true,
    { timelineId, frames },
  );
  assertOnline(offline);
  const [image] = await renderTimelineFrames(doc, frames, sources, {
    longEdge,
    format,
    ...(options.quality ? { quality: options.quality } : {}),
    layout: 'grid',
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (!image) throw new CfError('render_failed', 'No image was rendered');
  await cacheFrame(rt, cacheName, image);
  return image;
}

export function waveformUri(
  id: string,
  range: { start: number; end: number },
  format: 'webp' | 'png' = 'webp',
): string {
  return `video://timeline/${id}/waveform/${range.start}_${range.end}.${format}`;
}

/**
 * Renders (or reads from cache) a waveform of a timeline span with its loudness. Cached by
 * timeline id, a content hash, so entries never go stale.
 */
export async function timelineWaveform(
  rt: Runtime,
  owner: string,
  timelineId: string,
  doc: TimelineDoc,
  range: { start: number; end: number },
  options: { format?: 'webp' | 'png'; signal?: AbortSignal } = {},
): Promise<{ image: Buffer; lufs: number | null; peak: number | null }> {
  const format = options.format ?? 'webp';
  const base = `${timelineId}-wave-${range.start}_${range.end}`;
  await assertStillHeld(rt, owner, doc);
  try {
    const [image, meta] = await Promise.all([
      cachedFrame(rt, `${base}.${format}`),
      cachedFrame(rt, `${base}.json`),
    ]);
    if (image && meta) {
      return {
        image,
        ...(JSON.parse(meta.toString('utf8')) as { lufs: number | null; peak: number | null }),
      };
    }
  } catch {
    // not cached yet
  }
  const length = lengthFrames(doc);
  if (range.end <= range.start || range.end > length) {
    throw new CfError(
      'bad_request',
      `Span ${range.start}–${range.end} is not inside the timeline`,
      {
        hint: `The timeline has ${length} frames`,
      },
    );
  }
  const { sources, offline } = await sourcesFor(rt, owner, doc, 'preview');
  assertOnline(offline);
  const wave = await renderWaveform(doc, sources, range, {
    format,
    ...(options.signal ? { signal: options.signal } : {}),
  });
  await cacheFrame(rt, `${base}.${format}`, wave.image);
  await cacheFrame(
    rt,
    `${base}.json`,
    Buffer.from(JSON.stringify({ lufs: wave.lufs, peak: wave.peak })),
  );
  return wave;
}

/** A rendered frame or waveform kept on this node (`cache/frames`), or undefined. */
async function cachedFrame(rt: Runtime, name: string): Promise<Buffer | undefined> {
  try {
    const chunks: Buffer[] = [];
    const stream = await rt.ws.blobs.get(rt.ws.blobs.keys.cache('frames', name));
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  } catch {
    return undefined;
  }
}

async function cacheFrame(rt: Runtime, name: string, bytes: Buffer): Promise<void> {
  await rt.ws.blobs.put(rt.ws.blobs.keys.cache('frames', name), { bytes });
}

/** Transcript words and frame rates per media item, for edits that use them. */
export async function factsResolver(
  rt: Runtime,
  owner: string,
  doc: TimelineDoc,
  more: Iterable<string> = [],
): Promise<Map<string, MediaFacts>> {
  const out = new Map<string, MediaFacts>();
  const ids = new Set([
    ...doc.tracks.flatMap((t) => t.clips.flatMap((c) => (c.type === 'media' ? [c.media_id] : []))),
    ...more,
  ]);
  for (const id of ids) {
    const record = await rt.media.find(owner, id);
    if (!record) continue;
    out.set(id, {
      ...(record.analyses?.transcript ? { words: record.analyses.transcript.words } : {}),
      ...(record.probe?.video && record.probe.kind === 'video'
        ? { fps: record.probe.video.fps }
        : {}),
    });
  }
  return out;
}

/** The most source map entries an export keeps: a limit that protects the job record. */
export const SOURCE_MAP_LIMIT = 2000;

export interface SourceSpan {
  track_id: string;
  kind: 'video' | 'audio';
  start_seconds: number;
  end_seconds: number;
  media_id: string;
  source_in_seconds: number;
  source_out_seconds: number;
  speed?: Record<string, unknown>;
}

/**
 * Where each stretch of an export comes from: per track and output span (seconds from the start
 * of the file), the media and the source range (seconds into the media) it plays. Clips inside a
 * nested timeline are listed under it as `outer/inner` tracks. Disabled clips and hidden or muted
 * tracks are left out, since they are not in the file. A part-exported clip's source range is cut
 * to match, in proportion; with a speed curve the clip's whole source range is given.
 */
/**
 * A span given as two flat arguments, both or neither: the pair, or undefined for none. The names
 * are the tool's own, so the error names what the agent wrote.
 */
export function pairedSpan(
  start: number | undefined,
  end: number | undefined,
  names: [string, string] = ['start_seconds', 'end_seconds'],
): { start_seconds: number; end_seconds: number } | undefined {
  if (start === undefined && end === undefined) return undefined;
  if (start === undefined || end === undefined) {
    throw new CfError('bad_request', `${names[0]} and ${names[1]} go together`, {
      hint: 'Leave both out for all of it',
    });
  }
  if (end <= start) {
    throw new CfError('bad_request', `${names[1]} must be after ${names[0]} (end is exclusive)`);
  }
  return { start_seconds: start, end_seconds: end };
}

export function sourceMap(
  view: TimelineView,
  range?: { start_seconds: number; end_seconds: number },
): SourceSpan[] {
  const sec = (s: number) => Math.round(s * 1000) / 1000;
  const from = range?.start_seconds ?? 0;
  const to = range?.end_seconds ?? Number.POSITIVE_INFINITY;
  const out: SourceSpan[] = [];
  const walk = (
    body: { tracks: TimelineView['tracks'] },
    offset: number,
    lo: number,
    hi: number,
    prefix: string,
    depth: number,
  ) => {
    for (const track of body.tracks) {
      if (track.kind === 'video' ? track.hidden : track.muted) continue;
      for (const clip of track.clips) {
        if (!clip.enabled) continue;
        // The clip's seconds on the output's own clock.
        const start = Math.max(clip.start_seconds + offset, lo);
        const end = Math.min(clip.end_seconds + offset, hi);
        if (end <= start) continue;
        const id = `${prefix}${track.id}`;
        if (clip.type === 'timeline' && clip.nested_timeline && depth < 8) {
          const inner = view.nested?.[clip.nested_timeline] as
            | { tracks: TimelineView['tracks'] }
            | undefined;
          // Nested time s plays at outer time s - source_in + start.
          if (inner)
            walk(
              inner,
              clip.start_seconds + offset - clip.source_in_seconds,
              start,
              end,
              `${id}/`,
              depth + 1,
            );
          continue;
        }
        if (clip.type !== 'media' || !clip.media_id) continue;
        const speed = clip.speed as Record<string, unknown> | undefined;
        const length = clip.end_seconds - clip.start_seconds;
        const span = clip.source_out_seconds - clip.source_in_seconds;
        const linear = !speed?.curve && length > 0;
        const reverse = Boolean(speed?.reverse);
        const at = (s: number) => {
          const t = (s - (clip.start_seconds + offset)) / length;
          return reverse ? clip.source_out_seconds - t * span : clip.source_in_seconds + t * span;
        };
        const a = linear ? at(start) : clip.source_in_seconds;
        const b = linear ? at(end) : clip.source_out_seconds;
        out.push({
          track_id: id,
          kind: clip.kind,
          start_seconds: sec(start - from),
          end_seconds: sec(end - from),
          media_id: clip.media_id,
          source_in_seconds: sec(Math.min(a, b)),
          source_out_seconds: sec(Math.max(a, b)),
          ...(speed ? { speed } : {}),
        });
        if (out.length >= SOURCE_MAP_LIMIT) return;
      }
    }
  };
  walk(view, 0, from, to, '', 0);
  return out
    .slice(0, SOURCE_MAP_LIMIT)
    .sort((x, y) => x.start_seconds - y.start_seconds || x.track_id.localeCompare(y.track_id));
}
