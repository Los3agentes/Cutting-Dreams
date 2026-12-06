import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { type BlobKey, frameAt, frameSeconds, randomId } from '@cuttingfloor/core';
import {
  analyseBeats,
  detectFaces,
  detectScenes,
  detectSilences,
  detectSounds,
  fingerprint,
  fingerprintBlob,
  lengthFrames,
  type MediaRecord,
  makingJob,
  mayBeTransparent,
  measureLoudness,
  mediaInfo,
  mediaRgbFrames,
  mediaStills,
  noAudio,
  notReady,
  type Probe,
  pictureSeconds,
  pictureSeries,
  renderMediaFrames,
  SOUND_MODELS,
  SPEECH_MODELS,
  type SpeechProbabilities,
  soundOffset,
  speechProbabilities,
  speechSpans,
  trackRegion,
  transcribe,
} from '@cuttingfloor/engine';
import { inlineJobContext, type Job, type JobContext } from '@cuttingfloor/jobs';
import {
  CfError,
  CORRELATE_LIMITS,
  expiry,
  JUDGE_LIMITS,
  KEEP_MS,
  KEEP_THEN,
  MEDIA_LIMITS,
  MediaAnalyzeInput,
  MediaAnalyzeResult,
  MediaCorrelateInput,
  MediaCorrelateResult,
  MediaDeleteInput,
  MediaDeleteResult,
  MediaGetResult,
  MediaImportInput,
  MediaInfo,
  MediaListInput,
  MediaListResult,
  type MediaPage,
  MediaRefInput,
  MediaUploadInput,
  MediaUploadResult,
  nativeView,
  span,
  TIMELINE_ANALYSES,
  TIMELINE_PICTURE_ANALYSES,
  TIMELINE_SOUND_ANALYSES,
  withJob,
} from '@cuttingfloor/schema';
import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { askFrames, checkFrameState, type JudgedFrame, sampleTimes } from '../frames.ts';
import { JEV_MODEL, JEV_URL } from '../jev.ts';
import { LIBRARY_TOOL_META } from '../library.ts';
import { admitJob } from '../meter.ts';
import { PLAYER_TOOL_META } from '../player.ts';
import { type SourceSpan, timelineImage } from '../render.ts';
import { doneReply, guard, jobReply, jobView, LEAD, leadWith, ok } from '../result.ts';
import type { ServerDeps } from '../server.ts';
import { checkSound, type Sound, withSound } from '../sound.ts';
import { listHeld, startUpload, storageOf, storageRoom } from '../storage.ts';
import { ZIP_FILES } from '../unzip.ts';
import { UPLOAD_TOOL_META } from '../upload.ts';
import {
  checkHearingArgs,
  checkHearingSize,
  isHearingKind,
  levelSteps,
  measureHearing,
} from './hearing.ts';
import { checkQuestions, checkText, jevKeyRequired, PICTURE, pictureSize } from './judge.ts';
import { SOUNDS_KIND_WARNING, soundLabelIndexes, soundsReport } from './listen.ts';
import {
  analyzeTimelinePicture,
  boxFraction,
  checkMeasureArgs,
  colourFrames,
  inlineOr,
  measureVoices,
} from './measure.ts';

/** An upload claimed by an import whose media never came to be is taken over after this. */
const CLAIM_STALE_MS = 10 * 60_000;

/** Analysis data longer than this stays with the media instead of filling the result. */
const INLINE_CHARS = 20_000;

/** media.analyze sounds over a sound: every frame stored, and the result, on the source's clock. */
async function hearSounds(
  sound: Sound,
  min: number,
  columns: number[] | undefined,
  signal: AbortSignal,
  progress: (f: number, m: string) => void,
) {
  progress(0.05, 'sounds: listening');
  const scores = await detectSounds(sound.file, {
    ...(sound.from !== undefined ? { from: sound.from } : {}),
    ...(sound.until !== undefined ? { until: sound.until } : {}),
    signal,
    onProgress: (f) => progress(0.05 + 0.9 * f, 'sounds: listening'),
  });
  return soundsReport(
    { ...scores, start: r3(scores.start + sound.shift) },
    { model: SOUND_MODELS.sounds, min, ...(columns ? { columns } : {}) },
  );
}

/** media.correlate reading this little from each side answers at once. */
const CORRELATE_INLINE_SECONDS = 120;

/**
 * A transcript as a text file on the cutting floor, in the job's outputs (kept like an export),
 * named for its media and the stretch it covers.
 */
async function writeTranscript(
  rt: ServerDeps['runtime'],
  owner: string,
  jobId: string,
  mediaName: string,
  transcript: {
    text: string;
    start_seconds?: number | undefined;
    end_seconds?: number | null | undefined;
  },
): Promise<{ name: string; url: string; page_url: string; expires_at: string; expiry: string }> {
  const base =
    mediaName
      .replace(/\.[^.]*$/, '')
      .replace(/[^\w.-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'media';
  const stretch =
    transcript.start_seconds !== undefined || (transcript.end_seconds ?? null) !== null
      ? `-${(transcript.start_seconds ?? 0).toFixed(1)}-${transcript.end_seconds == null ? 'end' : transcript.end_seconds.toFixed(1)}s`
      : '';
  const name = `${base}-transcript${stretch}.txt`;
  await rt.outputs.write(owner, jobId, name, `${transcript.text.trim()}\n`, 'transcript');
  const signed = await rt.signOutput(owner, jobId, name);
  const until = Date.now() + KEEP_MS.job;
  return {
    name,
    url: signed.url,
    page_url: signed.pageUrl,
    expires_at: signed.expiresAt,
    expiry: expiry(until, KEEP_THEN.job),
  };
}

/** An analysis for the result: whole when short, or a note on how to read it in pieces. */
function inline(mediaId: string, kind: string, data: unknown): Record<string, unknown> {
  const chars = JSON.stringify(data).length;
  if (chars <= INLINE_CHARS) return { [kind]: data };
  return {
    note: `The ${kind} is ${chars} characters, too long to return here. It is stored with the media: read it in pieces with media.get {media_id: '${mediaId}', include: ['${kind}'], start_seconds, end_seconds} for a stretch of the media, or offset and limit for a page; pages says where each piece sits in the whole list and where the next one starts.`,
  };
}

interface Window {
  from?: number;
  to?: number;
  offset: number;
  limit?: number;
}

/**
 * One list cut to the window: items overlapping [from, to) in media time, then `offset` and
 * `limit`. `span` gives an item's time span.
 */
function cut<T>(items: T[], span: (item: T) => [number, number], w: Window) {
  const inRange = (item: T) => {
    const [start, end] = span(item);
    return (w.from === undefined || end > w.from) && (w.to === undefined || start < w.to);
  };
  const start = items.findIndex(inRange);
  const matching = start < 0 ? [] : items.filter(inRange);
  const kept = matching.slice(w.offset, w.limit === undefined ? undefined : w.offset + w.limit);
  const after = w.offset + kept.length;
  return {
    kept,
    page: (list: string): MediaPage => ({
      list,
      first: kept.length ? items.indexOf(kept[0] as T) : Math.max(start, 0) + w.offset,
      returned: kept.length,
      matching: matching.length,
      total: items.length,
      next_offset: after < matching.length ? after : null,
    }),
  };
}

/** The included analyses cut to the window, with where each piece sits in its whole list. */
function paged(info: MediaGetResult, w: Window): Partial<MediaGetResult> {
  const out: Partial<MediaGetResult> = {};
  const pages: NonNullable<MediaGetResult['pages']> = {};
  if (info.transcript) {
    const { kept, page } = cut(info.transcript.words, (x) => [x.start_seconds, x.end_seconds], w);
    out.transcript = { ...info.transcript, text: kept.map((x) => x.text).join(' '), words: kept };
    pages.transcript = page('transcript.words');
  }
  if (info.beats) {
    const all = info.beats.beat_seconds;
    const { kept: at, page } = cut(
      all.map((_, i) => i),
      (i) => [all[i] as number, all[i] as number],
      w,
    );
    const kept = at.map((i) => all[i] as number);
    const lo = kept[0] ?? Number.POSITIVE_INFINITY;
    const hi = kept.at(-1) ?? Number.NEGATIVE_INFINITY;
    const strengths = info.beats.strengths;
    out.beats = {
      ...info.beats,
      beat_seconds: kept,
      downbeat_seconds: info.beats.downbeat_seconds.filter((t) => t >= lo && t <= hi),
      ...(strengths ? { strengths: at.map((i) => strengths[i] ?? 0) } : {}),
    };
    pages.beats = page('beats.beat_seconds');
  }
  if (info.faces) {
    const { kept, page } = cut(info.faces.frames, (f) => [f.at_seconds, f.at_seconds], w);
    out.faces = { ...info.faces, frames: kept };
    pages.faces = page('faces.frames');
  }
  if (info.speech) {
    const { start_seconds: from, frame_seconds: step } = info.speech;
    const frames = info.speech.probabilities.map((_, i) => i);
    const { kept, page } = cut(frames, (i) => [from + i * step, from + (i + 1) * step], w);
    const first = kept[0] ?? 0;
    out.speech = {
      ...info.speech,
      start_seconds: from + first * step,
      probabilities: kept.map((i) => info.speech?.probabilities[i] ?? 0),
    };
    pages.speech = page('speech.probabilities');
  }
  if (info.speakers) {
    const { kept, page } = cut(info.speakers.turns, (t) => [t.start_seconds, t.end_seconds], w);
    out.speakers = { ...info.speakers, turns: kept };
    pages.speakers = page('speakers.turns');
  }
  if (info.voice) {
    const step = info.voice.frame_seconds;
    const { kept, page } = cut(info.voice.frames, (f) => [f.at_seconds, f.at_seconds + step], w);
    out.voice = { ...info.voice, frames: kept };
    pages.voice = page('voice.frames');
  }
  if (info.colour) {
    const { kept, page } = cut(info.colour.frames, (f) => [f.at_seconds, f.at_seconds], w);
    out.colour = { ...info.colour, frames: kept };
    pages.colour = page('colour.frames');
  }
  if (info.picture) {
    const times = info.picture.columns.at_seconds ?? [];
    const { kept, page } = cut(
      times.map((_, i) => i),
      (i) => [times[i] as number, times[i] as number],
      w,
    );
    out.picture = {
      ...info.picture,
      columns: Object.fromEntries(
        Object.entries(info.picture.columns).map(([k, col]) => [k, kept.map((i) => col[i] ?? 0)]),
      ),
    };
    pages.picture = page('picture.columns');
  }
  if (info.look) {
    const runs = info.look.runs.map((r) => ({
      run: r,
      ...cut(r.frames, (f) => [f.at_seconds, f.at_seconds], w),
    }));
    out.look = { runs: runs.map(({ run, kept }) => ({ ...run, frames: kept })) };
    const latest = runs.at(-1);
    if (latest) pages.look = latest.page('look runs[].frames');
  }
  return { ...out, pages };
}

/** A speech result with its probabilities only when they are short enough to return. */
function inlineSpeech(result: Record<string, unknown>, mediaId?: string): Record<string, unknown> {
  const speech = result.speech as { probabilities?: number[] } | undefined;
  if (!speech?.probabilities) return result;
  if (JSON.stringify(speech.probabilities).length <= INLINE_CHARS) return result;
  const { probabilities: _all, ...rest } = speech;
  return {
    ...result,
    speech: rest,
    note: `${_all.length} probabilities are too many to return here; spans has the speech at your min_probability${mediaId ? `, and media.get {include: ['speech']} returns every probability` : '; ask again over a shorter range for every probability'}.`,
  };
}

/** media.analyze include: the parts of a sounds or speech result the caller asked for. */
function included(
  result: Record<string, unknown>,
  include: ReadonlyArray<'spans' | 'peaks' | 'scores'> | undefined,
): Record<string, unknown> {
  if (!include) return result;
  const out = { ...result };
  if (out.sounds && typeof out.sounds === 'object') {
    const s = { ...(out.sounds as Record<string, unknown>) };
    for (const part of ['spans', 'peaks', 'scores'] as const)
      if (!include.includes(part)) delete s[part];
    out.sounds = s;
  }
  if (out.speech && typeof out.speech === 'object') {
    const s = { ...(out.speech as Record<string, unknown>) };
    if (!include.includes('spans')) delete s.spans;
    if (!include.includes('scores')) delete s.probabilities;
    out.speech = s;
    // Without the scores, there is nothing too long to say so about.
    if (!include.includes('scores')) delete out.note;
  }
  return out;
}

type LookFrame = JudgedFrame;

type AnalyzeArgs = {
  kind: string;
  every_seconds?: number | undefined;
  min_probability?: number | undefined;
  threshold_db?: number | undefined;
  min_seconds?: number | undefined;
  start_seconds?: number | undefined;
  end_seconds?: number | undefined;
  file?: string | undefined;
};

/** Checks the settings a sound measure needs, before any job exists. */
function checkSoundArgs(args: AnalyzeArgs): void {
  if (args.file && args.kind !== 'transcript') {
    throw new CfError('bad_request', `file writes a transcript; ${args.kind} has none`);
  }
  if (args.kind === 'speech' && args.min_probability === undefined) {
    throw new CfError('bad_request', 'speech needs min_probability (0–1)', {
      hint: 'Say what counts as speech, e.g. {min_probability: 0.5}; every probability is kept, so you can ask again with another',
    });
  }
  if (
    args.kind === 'silence' &&
    (args.threshold_db === undefined || args.min_seconds === undefined)
  ) {
    throw new CfError('bad_request', 'silence needs threshold_db and min_seconds', {
      hint: 'Say what counts as quiet, e.g. {threshold_db: -40, min_seconds: 0.3}',
    });
  }
  if (
    args.start_seconds !== undefined &&
    args.end_seconds !== undefined &&
    args.end_seconds <= args.start_seconds
  ) {
    throw new CfError('bad_request', 'end_seconds must be after start_seconds');
  }
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** The part of stored speech probabilities inside a range. */
function sliceSpeech(p: SpeechProbabilities, from?: number, until?: number): SpeechProbabilities {
  const a = Math.max(
    0,
    Math.floor(((from ?? p.start_seconds) - p.start_seconds) / p.frame_seconds),
  );
  const b =
    until === undefined
      ? p.probabilities.length
      : Math.min(p.probabilities.length, Math.ceil((until - p.start_seconds) / p.frame_seconds));
  return {
    ...p,
    start_seconds: r3(p.start_seconds + a * p.frame_seconds),
    probabilities: p.probabilities.slice(a, b),
  };
}

/** speech, loudness or silence on a sound, with times in the source's own seconds. */
async function measureSound(
  sound: Sound,
  args: AnalyzeArgs,
  signal: AbortSignal,
  progress: (f: number, m: string) => void,
  stored?: SpeechProbabilities,
): Promise<{ result: Record<string, unknown>; speech?: SpeechProbabilities }> {
  const range = {
    ...(sound.from !== undefined ? { from: sound.from } : {}),
    ...(sound.until !== undefined ? { until: sound.until } : {}),
    label: sound.label,
  };
  const shift = (t: number) => r3(t + sound.shift);
  if (args.kind === 'speech') {
    progress(0.05, 'speech: listening');
    const fresh = stored
      ? undefined
      : await speechProbabilities(sound.file, {
          ...range,
          signal,
          onProgress: (f) => progress(0.05 + 0.9 * f, 'speech: listening'),
        });
    const probs = stored
      ? sliceSpeech(stored, sound.from, sound.until)
      : (fresh as SpeechProbabilities);
    const onClock = { ...probs, start_seconds: shift(probs.start_seconds) };
    const min = args.min_probability as number;
    return {
      result: {
        speech: {
          model: probs.model,
          min_probability: min,
          spans: speechSpans(onClock, min),
          frame_seconds: probs.frame_seconds,
          start_seconds: onClock.start_seconds,
          probabilities: probs.probabilities,
        },
      },
      ...(fresh ? { speech: fresh } : {}),
    };
  }
  if (args.kind === 'loudness') {
    progress(0.1, 'loudness: measuring');
    const facts = await measureLoudness(sound.file, { ...range, signal });
    const steps =
      args.every_seconds !== undefined
        ? await levelSteps(sound, args.every_seconds, signal)
        : undefined;
    return {
      result: {
        loudness: {
          ...facts,
          start_seconds: args.start_seconds ?? 0,
          end_seconds: args.end_seconds ?? null,
          ...(steps ? { steps } : {}),
        },
      },
    };
  }
  progress(0.1, 'silence: listening');
  const lo = args.start_seconds ?? 0;
  const hi = args.end_seconds ?? Number.POSITIVE_INFINITY;
  const heard = await detectSilences(sound.file, {
    thresholdDb: args.threshold_db as number,
    minSeconds: args.min_seconds as number,
    ...(sound.duration !== null ? { duration: sound.duration - sound.shift } : {}),
    signal,
  });
  const silences = heard.silences
    .map((x) => ({ start_seconds: shift(x.start_seconds), end_seconds: shift(x.end_seconds) }))
    .filter((x) => x.end_seconds > lo && x.start_seconds < hi)
    .map((x) => ({
      start_seconds: Math.max(lo, x.start_seconds),
      end_seconds: Math.min(hi, x.end_seconds),
    }));
  return {
    result: {
      silences,
      ...(heard.ends !== null ? { sound_end_seconds: shift(heard.ends) } : {}),
    },
  };
}

/** Per question, where its answers sit: yes spans, choice spans, score range. */
function lookDigest(questions: Record<string, { type: string }>, frames: LookFrame[]) {
  const spans = (pick: (f: LookFrame) => string | null) => {
    const out: Array<{ value: string; start_seconds: number; end_seconds: number }> = [];
    for (const f of frames) {
      const v = pick(f);
      const last = out.at(-1);
      if (
        v !== null &&
        last?.value === v &&
        last.end_seconds === frames[frames.indexOf(f) - 1]?.at_seconds
      )
        last.end_seconds = f.at_seconds;
      else if (v !== null)
        out.push({ value: v, start_seconds: f.at_seconds, end_seconds: f.at_seconds });
    }
    return out;
  };
  return Object.fromEntries(
    Object.entries(questions).map(([id, q]) => {
      const a = (f: LookFrame) => f.answers[id] as Record<string, number & string> | undefined;
      if (q.type === 'noul') {
        const yes = spans((f) => ((a(f)?.noul ?? 0) >= 0.5 ? 'yes' : null));
        return [
          id,
          {
            yes_at: yes.map(({ start_seconds, end_seconds }) => ({ start_seconds, end_seconds })),
          },
        ];
      }
      if (q.type === 'choice') {
        return [
          id,
          {
            spans: spans((f) => a(f)?.choice ?? null).map(
              ({ value, start_seconds, end_seconds }) => ({
                choice: value,
                start_seconds,
                end_seconds,
              }),
            ),
          },
        ];
      }
      if (q.type === 'score') {
        const s = frames.map((f) => ({ at_seconds: f.at_seconds, score: a(f)?.score ?? 0 }));
        const none = { at_seconds: 0, score: 0 };
        const lo = s.reduce((m, x) => (x.score < m.score ? x : m), s[0] ?? none);
        const hi = s.reduce((m, x) => (x.score > m.score ? x : m), s[0] ?? none);
        return [id, { lowest: lo, highest: hi }];
      }
      const sure = frames.filter((f) => (a(f)?.confidence ?? 0) >= 0.6).length;
      return [id, { frames_confident: sure }];
    }),
  );
}

export function registerMediaTools(server: McpServer, deps: ServerDeps): void {
  const rt = deps.runtime;

  /** What an export.video job rendered, for the media's origin. */
  const renderedFrom = async (owner: string, jobId: string) => {
    const job = await rt.jobs.store.get(jobId, owner);
    const meta = job?.meta ?? {};
    const preset =
      meta.preset ??
      ((job?.result as { structuredContent?: { preset?: string } } | undefined)?.structuredContent
        ?.preset as string | undefined);
    const start = Number(meta.range_start_seconds);
    const end = Number(meta.range_end_seconds);
    let sources: unknown;
    try {
      sources = meta.sources ? JSON.parse(meta.sources) : undefined;
    } catch {
      sources = undefined;
    }
    return {
      ...(Array.isArray(sources) ? { sources: sources as SourceSpan[] } : {}),
      ...(meta.timeline_id ? { timeline_id: meta.timeline_id } : {}),
      ...(preset ? { preset } : {}),
      ...(meta.range_start_seconds && meta.range_end_seconds
        ? { range: { start_seconds: start, end_seconds: end } }
        : {}),
    };
  };

  /** The file a completed export.video rendered, for importing it as media. */
  const renderedOutput = async (
    owner: string,
    jobId: string,
  ): Promise<{ blob: BlobKey; name: string }> => {
    const job = await rt.jobs.store.get(jobId, owner);
    if (!job) {
      throw new CfError('not_found', `No job ${jobId}`, {
        hint: `Finished jobs are kept ${span(KEEP_MS.job)}`,
      });
    }
    if (job.tool !== 'export.video') {
      throw new CfError('bad_request', `Job ${jobId} is a ${job.tool}, not an export.video`, {
        hint: 'Only rendered videos import as media',
      });
    }
    if (job.status === 'working') {
      throw new CfError('media_not_ready', `Export ${jobId} is still rendering`, {
        hint: 'Import it once job.get {job_id} says completed',
      });
    }
    const result = job.result as { isError?: boolean } | undefined;
    if (job.status !== 'completed' || result?.isError) {
      throw new CfError('bad_request', `Export ${jobId} did not finish (${job.status})`);
    }
    const name = await rt.outputs.file(owner, jobId, (n) => !n.startsWith('.'));
    if (!name) {
      throw new CfError('not_found', `Export ${jobId} has no file any more`, {
        hint: 'Outputs expire 7 days after the export; export the timeline again',
      });
    }
    return { blob: rt.outputs.key(owner, jobId, name), name };
  };

  /** One frame of a video or an edit as a PNG at full size, for a still media. */
  const stillImage = async (
    owner: string,
    s: { media_id?: string | undefined; timeline_id?: string | undefined; at_seconds: number },
    signal: AbortSignal | undefined,
  ): Promise<Buffer> => {
    if (Boolean(s.media_id) === Boolean(s.timeline_id)) {
      throw new CfError('bad_request', 'A still takes media_id or timeline_id, not both', {
        hint: 'media.import {source: {still: {timeline_id, at_seconds}}} for a frame of an edit',
      });
    }
    if (s.timeline_id) {
      const doc = await rt.timelines.get(owner, s.timeline_id);
      const length = lengthFrames(doc);
      const frame = frameAt(s.at_seconds, doc.sequence.fps);
      if (frame >= length) {
        throw new CfError(
          'bad_request',
          `${s.at_seconds} s is past the end of timeline ${s.timeline_id} (${frameSeconds(length, doc.sequence.fps)} s)`,
        );
      }
      return timelineImage(rt, owner, s.timeline_id, doc, [frame], {
        full: true,
        format: 'png',
        ...(signal ? { signal } : {}),
      });
    }
    const record = await rt.media.get(owner, s.media_id as string);
    if (record.status === 'importing' || record.status === 'failed') throw notReady(record, null);
    const v = record.probe?.video;
    const fps = v?.fps;
    if (!v || !fps) throw new CfError('bad_request', `Media ${s.media_id} has no picture`);
    const [image] = await renderMediaFrames(
      await rt.media.sourceFile(record, 'export'),
      fps,
      [frameAt(s.at_seconds, fps)],
      {
        longEdge: Math.max(v.width ?? 0, v.height ?? 0) || 1920,
        format: 'png',
        layout: 'single',
        checker: false,
        ...(signal ? { signal } : {}),
      },
    );
    if (!image) throw new CfError('render_failed', 'No image was rendered');
    return image;
  };

  server.registerTool(
    'media.import',
    {
      title: 'Import media',
      description: [
        "Ingest the user's own video, audio, image or font into an editable media_id: probe, fingerprint, conform if needed (VFR, rotation, HDR → BT.709), 540p proxy and integrated loudness. A reference image to recreate needs no import: rebuild it with create.motion or create.still.",
        `A file on the user's phone or computer must be staged first (media.upload${rt.config.uploadPage ? `, or their upload page, ${rt.config.uploadPage}` : ''}).`,
        `Sources: ${rt.config.mediaRoots.length ? `a path under ${rt.config.mediaRoots.join(', ')}, ` : ''}an http(s) URL to the file itself (public Dropbox and Google Drive share links work as they are; a video site's page such as YouTube, or a private share, does not; fetched once, at the start), the upload_id of a staged file, a small file as a data: URI (up to ${MEDIA_LIMITS.inlineBytes / 1024 ** 2} MB, with its sha256), the job_id of a completed export.video, a still (one frame of a video or an edit, as a PNG), or a file the chat attaches, as file.`,
        `Long-running: returns a task, or {job_id, media_id}. The media_id is editable once the job reports processing, so start every import, then edit. The same file returns the same media_id; the copy stays here ${span(KEEP_MS.media)} after last use.`,
      ].join(' '),
      inputSchema: MediaImportInput,
      outputSchema: withJob(MediaInfo),
      // ChatGPT passes a file the user attached as this argument; the player shows the import.
      _meta: { 'openai/fileParams': ['file'], ...PLAYER_TOOL_META },
      annotations: {
        title: 'Import media',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    guard(async (args, ctx) => {
      const owner = deps.owner();
      const store = rt.jobs.store;
      if (args.idempotency_key) {
        const existing = await store.findIdempotent(owner, 'media.import', args.idempotency_key);
        if (existing) return jobReply(existing, ctx);
      }
      if (Boolean(args.source) === Boolean(args.file)) {
        throw new CfError('bad_request', 'Give either source or file', {
          hint: 'media.import {source: {url: "https://…"}}, or file as the client attached it',
        });
      }
      // An attached file downloads from its URL; a data: URI becomes an upload that is already in.
      const given = args.file
        ? { url: args.file.download_url }
        : (args.source as NonNullable<typeof args.source>);
      // A frame made into a still is, like a data: URI, an upload that is already in.
      const still =
        'still' in given
          ? {
              still_seconds: given.still.at_seconds,
              ...(given.still.media_id ? { media_id: given.still.media_id } : {}),
              ...(given.still.timeline_id ? { timeline_id: given.still.timeline_id } : {}),
            }
          : undefined;
      const signal = (ctx as { mcpReq?: { signal?: AbortSignal } }).mcpReq?.signal;
      const source =
        'data' in given
          ? {
              upload_id: await rt.uploads.put(
                owner,
                args.name ?? `inline${extensionFor(dataUriType(given.data))}`,
                decodeDataUri(given.data, given.sha256),
              ),
            }
          : 'still' in given
            ? {
                upload_id: await rt.uploads.put(
                  owner,
                  args.name ??
                    `${given.still.timeline_id ?? given.still.media_id}-${given.still.at_seconds}s.png`,
                  await stillImage(owner, given.still, signal),
                ),
              }
            : given;
      const named = args.name ?? (args.file?.file_name || undefined);
      // Path, upload and render imports fail fast (outside the roots, missing, unfinished) and
      // dedupe by fingerprint.
      const upload =
        'upload_id' in source ? await rt.uploads.take(owner, source.upload_id) : undefined;
      const rendered = 'job_id' in source ? await renderedOutput(owner, source.job_id) : undefined;
      // Where files are in an object store, a sent or rendered file is not fetched to this
      // server: its fingerprint is read from the store in ranges (the same answer).
      const remote = rt.ws.blobs.remote;
      const local =
        'path' in source
          ? await rt.media.resolvePath(source.path)
          : rendered
            ? remote
              ? undefined
              : await rt.scratchFile(rendered.blob)
            : upload?.file;
      /** A completed job that adds nothing: the media that already holds these bytes. */
      const already = async (known: MediaRecord) => {
        const done = await store.create({
          owner,
          tool: 'media.import',
          meta: { media_id: known.media_id },
          ...(args.idempotency_key ? { idempotencyKey: args.idempotency_key } : {}),
        });
        const result = ok(mediaInfo(known));
        return jobReply(
          await store.update(done, {
            status: 'completed',
            progress: 1,
            statusMessage: 'already imported',
            result: result as never,
          }),
          ctx,
        );
      };
      // An upload another import has already made a media's own (an object store): that media,
      // as importing it twice gives on the filesystem.
      const claimed = async (mediaId: string) => {
        // Claimed a moment ago, its media may still be on its way to being saved.
        for (let turn = 0; turn < 50; turn += 1) {
          const known = await rt.media.find(owner, mediaId);
          if (known) return known;
          await new Promise((r) => setTimeout(r, 100));
        }
        return undefined;
      };
      if (upload?.taken && 'upload_id' in source) {
        const known = await claimed(upload.taken);
        if (known) {
          await rt.uploads.remove(owner, source.upload_id, { taken: true }).catch(() => undefined);
          return already(known);
        }
      }
      const print = local
        ? await fingerprint(local)
        : remote && (upload || rendered)
          ? await fingerprintBlob(rt.ws.blobs, (upload?.blob ?? rendered?.blob) as BlobKey)
          : undefined;
      if (print) {
        const known = await rt.media.findByFingerprint(owner, print);
        if (known) {
          if ('upload_id' in source) {
            await rt.uploads.remove(
              owner,
              source.upload_id,
              known.file === upload?.blob ? { taken: true } : {},
            );
          }
          return already(known);
        }
      }
      // A download or a copied render adds to what the account holds; an upload is already in.
      const room =
        'url' in source
          ? await storageRoom(rt.ws, owner, await deps.limits?.())
          : rendered
            ? await storageRoom(
                rt.ws,
                owner,
                await deps.limits?.(),
                local
                  ? (await stat(local)).size
                  : ((await rt.ws.blobs.head(rendered.blob))?.bytes ?? 0),
              )
            : undefined;
      const admit = await admitJob(deps.limits);
      // In an object store an upload's object becomes the media's file where it is: claimed
      // first, so of two imports of one upload exactly one makes a media of it.
      let id: string | undefined;
      if (remote && upload && 'upload_id' in source) {
        id = randomId('m_');
        let claim = await rt.uploads.claim(owner, source.upload_id, id);
        // A claim whose media was never saved (its import died) is taken over after a while.
        if (
          claim !== true &&
          claim &&
          Date.now() - claim.at > CLAIM_STALE_MS &&
          !(await rt.media.find(owner, claim.taken))
        ) {
          claim = await rt.uploads.claim(owner, source.upload_id, id, claim.taken);
        }
        if (claim !== true) {
          const known = claim ? await claimed(claim.taken) : undefined;
          if (known) return already(known);
          throw new CfError(
            claim ? 'media_not_ready' : 'not_found',
            claim
              ? `Upload ${source.upload_id} is being imported`
              : `Upload ${source.upload_id} not found`,
            {
              hint: claim
                ? 'Another import of it is under way; media.list shows the media it makes'
                : `A staged file goes ${span(KEEP_MS.upload)} after staging, and each imports once.`,
            },
          );
        }
      }
      const record = await rt.media.create(
        owner,
        still
          ? still
          : 'job_id' in source
            ? { job: source.job_id, ...(await renderedFrom(owner, source.job_id)) }
            : 'upload_id' in source
              ? {
                  upload: source.upload_id,
                  ...(upload?.name ? { file_name: upload.name } : {}),
                  ...(upload?.via ? { via: upload.via } : {}),
                }
              : 'url' in source && args.file
                ? { url: source.url, attached: true }
                : source,
        named ?? upload?.name ?? rendered?.name,
        id ? { id } : {},
      );
      if (rendered) {
        // The render is copied: outputs and media expire on their own clocks. In an object
        // store the copy is made there, blob to blob.
        record.file = await rt.media.adopt(
          owner,
          record,
          local ? { file: local } : { blob: rendered.blob },
        );
        await rt.media.save(owner, record);
      } else if (upload && 'upload_id' in source) {
        record.file = await rt.media.adopt(owner, record, { blob: upload.blob }, { move: true });
        await rt.media.save(owner, record);
        // An object store hands the upload's blob over where it is: only its record goes. Should
        // that fail, the import goes on: the claim keeps the object the media's, and the record
        // goes with the upload sweep.
        const taken = record.file === upload.blob;
        await rt.uploads
          .remove(owner, source.upload_id, taken ? { taken: true } : {})
          .catch((error: Error) => {
            if (!taken) throw error;
            process.stderr.write(`media.import: upload record kept: ${error.message}\n`);
          });
      }
      // A library sound's url counts as a use of it (sounds.list order popular).
      if ('url' in source && rt.sharing) {
        rt.sharing.used(owner, source.url).catch((error: Error) => {
          process.stderr.write(`sounds: use not counted: ${error.message}\n`);
        });
      }
      const job = await startIngest(rt, owner, record, admit, {
        ...(room === undefined ? {} : { room }),
        ...(args.idempotency_key ? { idempotencyKey: args.idempotency_key } : {}),
      });
      return jobReply(job, ctx);
    }),
  );

  server.registerTool(
    'media.upload',
    {
      title: 'Upload media',
      description: [
        `A private link where the user sends one file from their phone or computer: returns a url and an upload_id to import it with. A chat app that displays this server's views shows the result to the user as an upload box: they pick a video, photo or other file there and it is sent without leaving the chat, and the box says in the chat when it is in. Opened in a browser, the url is a page where the user picks a file and sends it; it is for this one upload and works for ${span(KEEP_MS.upload)}. For a file on the user's device that you can't reach, such as a path on their computer.`,
        ...(rt.config.uploadPage
          ? [
              `Files the user drops on their upload page, ${rt.config.uploadPage}, are staged too: many at once, after signing in to the same account.`,
            ]
          : []),
        `A .zip is unpacked once it is in: each file in it (up to ${ZIP_FILES}) is staged as an upload of its own, listed with the user's sent files, and the .zip's own upload_id then stands for no file.`,
        'The box and the page also record from the microphone (a hum, a tapped rhythm, a spoken note), sent the same way as a file. It records in free time, with nothing playing under it.',
      ].join(' '),
      inputSchema: MediaUploadInput,
      outputSchema: MediaUploadResult,
      _meta: UPLOAD_TOOL_META,
      annotations: {
        title: 'Upload media',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    guard(async (args) => {
      const upload = await startUpload(
        rt,
        deps.owner(),
        args.name ?? 'upload',
        args.bytes,
        await deps.limits?.(),
      );
      return ok({
        ...upload,
        ...(args.record ? { record: true } : {}),
        native_view: nativeView('upload'),
        how: `Where the chat app displays views, the user sees an upload box with this result to pick the file and send it. Opened in a browser, ${upload.url} is a page that does the same. This upload id can be used to import this asset to the cutting floor, where all editing occurs.`,
      });
    }),
  );

  server.registerTool(
    'media.list',
    {
      title: 'List media',
      description: [
        `What the user has here: imported and created media, and files they sent that aren't imported yet (through media.upload's link, or dropped on ${rt.config.uploadPage ? `their upload page, ${rt.config.uploadPage}` : 'the cuttingfloor site'}), with names, sizes and when each expires, plus this account's storage used and how much it holds.`,
        'When the user mentions a file they sent or dropped ("the interview I uploaded"), find it here by name and media.import {source: {upload_id}} it; complete says it is all in. Listing does not count as a use, so nothing here lasts longer for being listed. This is a place to work, not storage: when the user counts on something here staying, tell them it goes on its own and offer to save it where they keep their files.',
      ].join(' '),
      inputSchema: MediaListInput,
      outputSchema: MediaListResult,
      _meta: LIBRARY_TOOL_META,
      annotations: {
        title: 'List media',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    guard(async (args) =>
      ok(
        await listHeld(rt, deps.owner(), await deps.limits?.(), args.name, {
          limit: args.limit,
          offset: args.offset,
          uploadOffset: args.upload_offset,
        }),
      ),
    ),
  );

  server.registerTool(
    'media.delete',
    {
      title: 'Delete media',
      description: [
        'Delete a media for good, so an old or wrong version stops turning up: its file here, proxy, mezzanine and media.analyze results go, and its room comes back to this account’s storage. A path import leaves the original in its folder; exports made from it stay.',
        'Timelines that use it keep their ids and edits but no longer render (media_offline names it, as for expired media): replace those clips with clip.replace. Importing the same file again makes a new media_id.',
      ].join(' '),
      inputSchema: MediaDeleteInput,
      outputSchema: MediaDeleteResult,
      annotations: {
        title: 'Delete media',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    guard(async (args) => {
      const owner = deps.owner();
      const freed = await rt.media.remove(owner, args.media_id);
      const storage = await storageOf(rt.ws, owner, await deps.limits?.());
      return ok({ media_id: args.media_id, deleted: true as const, freed_bytes: freed, storage });
    }),
  );

  server.registerTool(
    'media.analyze',
    {
      title: 'Analyze media',
      description: [
        "Find what is in imported media, or in the sound of an edit, as data for edits. transcript: every word with its time (whisper.cpp on the CPU; the model downloads once). For English the word edges are then aligned to the sound (wav2vec2 forced alignment): a word starts and ends within about 0.05 s of where its letters sound, and an end on a soft consonant (s, t, k, f) or a breath can ring on up to about 0.1 s more; timing_confidence says how clearly each word was heard. Other languages keep whisper's own times, up to about a second off. Short ums and uhs are often missing from the words, while kind speech still detects them as voice. start_seconds and end_seconds transcribe just that stretch: the words come back in the result and are not stored, so the stored transcript (which edits and captions read) stays the whole media's. file: txt also writes the transcript as a file on the cutting floor, with a download url. On a timeline_id, the words of the edit's mix. beats: tempo, beat and downbeat times, and strengths: each beat's onset strength, 0–1 of the strongest (the hardest hits, the drop); also tempo candidates (half and double time show there), a fitted tempo and bar candidates. faces: face boxes over time, e.g. to reframe to 9:16 with clip.set_transform keyframes. track: follow a region you give from a moment on, a box for each sampled time (found false where the subject was lost), as clip.set_transform or clip.set_mask keyframes for a title, sticker or mask to follow. look: your own typed questions about what is on screen, answered on every sampled frame (to find where something happens from plain words, media.seek). silence: stretches quieter than threshold_db for at least min_seconds. scenes: times the picture changes by more than threshold (0–100; hard cuts between ordinary shots score about 10 to 30, see threshold), with each cut's score. speech: the probability that someone is speaking, every 32 ms (Silero VAD), and the spans where it is at least your min_probability; it hears speech, not noise or music, so a cough or a door is not speech. loudness: integrated loudness (LUFS), true peak (dBTP), loudness range (LU), RMS level and noise floor (dBFS) over the whole media or start_seconds to end_seconds; with every_seconds, the level on steps too. To line up two recordings, media.correlate. sounds (going on 2026-12-13; use media.listen, which finds any sound you describe in words): 447 named sounds (video://catalog/sounds), their spans and probabilities every 40 ms. speakers: who speaks when (pyannote and ERes2Net on the CPU, about 10 to 20 s a minute): turns numbered in the order voices are first heard; give speakers (how many) or cluster_threshold. Transcript words then carry their speaker. voice: pitch (YIN, Hz) and level (RMS dBFS) every 0.1 s, and a summary (pitch median and range, level, voiced seconds, words per second from the transcript), e.g. as judge.ask state. colour: per-channel mean and percentiles, luma, white point estimate and clipping (RGB 0–255) of the frame and regions you name, at sampled times. picture: FFmpeg signalstats of every frame over a stretch: luma, chroma, saturation, hue, and ydif, the change from the frame before (a flash or frozen frame shows there). onsets: where the level of any sound jumps (a hit, a clap, a note). notes: the notes one voice or instrument plays or sings (a hum, a bass line). key: a score for each of the 24 keys. spectrum: the level in third-octave bands.",
        `With timeline_id instead of media_id, ${TIMELINE_SOUND_ANALYSES.join(', ')} measure the edit's mix and ${TIMELINE_PICTURE_ANALYSES.join(', ')} its picture as it renders (titles, effects and grades included), over start_seconds to end_seconds (timeline seconds); they come back in the result. A source or range with no sound fails with no_audio, naming it.`,
        'Times are media seconds (timeline seconds for a timeline); boxes are fractions of the picture, and a box you give takes units "pixels" too (picture_size gives the size). Results stay with the media (media.get include; the latest run of each kind) except track, silence, scenes, loudness, onsets, notes, key and spectrum, which come back in the result; speech over the whole media is kept (media.get include speech), so asking again with another min_probability or range answers from it. A result too long to return (a long transcript) comes back as its summary and a note: read it in pieces with media.get include and a time range or page.',
        'Long-running: returns a task, or a job_id for job.get.',
        '',
        'HOW LOOK WORKS. A fast judgment model (preview) answers your questions about frames sampled from the media. Each sampled frame is its own request: the judgment model sees that one picture, named `frame`, and with with_previous also the frame sampled just before it, named `previous`, plus any state you give: text or JSON entries by name, the same on every frame (the script, what a term means). Every question is answered on every frame, independently and in parallel (about 0.15 s a frame), as typed data you then combine in your own code.',
        'Choose the type by the answer you need. noul: yes or no, answered as noul, the probability of yes from 0 to 1. choice: one of options you name, answered as choice plus probabilities and confidence. score: a degree on levels you order, answered as score (0 is the first level; it can land between levels) plus confidence. box: where one thing is, answered as box {x, y, w, h} in fractions of the picture plus confidence.',
        'Write each question about the picture as it looks. Name the picture in backticks ("in `frame`"), ask about one thing, word it so yes means the thing is there, and describe it as it appears: "Does `frame` show a human being, even if only their face fills the picture?", "Is one large word laid over `frame`, much bigger than any other text?". To compare, name both pictures and the thing that differs: "Is there a button in `frame` that is not in `previous`?". To locate, name the one thing so only it fits ("the \'Get started for free\' button under the headline in `frame`") and, in the same call, a noul asking whether it is there; use the box on frames where that noul is high. Give a choice a none option for frames where nothing fits, and each score level a concrete situation.',
        'Read the answers this way: a noul of 0.5 or more reads as yes, and you can set your own cut-off; confidence tells you how far to trust a choice, a score or a box, and a loose box shows as low confidence. Work in passes: every_seconds 1 over the whole media, then at_seconds around the times where answers change. media.get scenes give when the picture cuts; look tells you what is on it.',
        `The result gives each question's spans (when a noul reads yes, which choice holds when); every frame's answers stay with the media (media.get include ['look'], the last 10 runs). Up to ${JUDGE_LIMITS.frames} frames and ${JUDGE_LIMITS.lookQuestions} questions a call. To find the moments that match a description, media.seek takes it in plain words and returns where it holds. For one judgment about text, a still or a single frame, judge.ask answers at once. Full guide to writing questions: https://docs.typesafe.ai/primitives and https://docs.typesafe.ai/images.`,
      ].join('\n'),
      inputSchema: MediaAnalyzeInput,
      outputSchema: withJob(MediaAnalyzeResult),
      annotations: {
        title: 'Analyze media',
        readOnlyHint: false,
        // A run replaces the result of that kind stored with the media (look keeps the last 10).
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    guard(async (args, ctx) => {
      const owner = deps.owner();
      const store = rt.jobs.store;
      if (args.kind === 'look') {
        if (!(await deps.credentials.status(owner, 'typesafe')).configured) {
          throw jevKeyRequired('look');
        }
        checkQuestions('look', args.questions, JUDGE_LIMITS.lookQuestions);
        checkFrameState('look', args.state);
        checkText(args.state ?? {});
      }
      const soundColumns =
        args.kind === 'sounds' && args.labels ? soundLabelIndexes(args.labels) : undefined;
      // Going on SOUNDS_KIND_ENDS: each use is logged, so we know who still relies on it.
      if (args.kind === 'sounds')
        process.stderr.write(`media.analyze sounds: deprecated, used by ${owner}\n`);
      if (args.kind === 'sounds' && args.min_probability === undefined) {
        throw new CfError('bad_request', 'sounds needs a min_probability (0–1)', {
          hint: 'Say what probability counts as heard, e.g. {min_probability: 0.3}; scores give every frame for a second look',
        });
      }
      checkMeasureArgs(args);
      checkHearingArgs(args);
      if (args.idempotency_key) {
        const existing = await store.findIdempotent(owner, 'media.analyze', args.idempotency_key);
        if (existing) return jobReply(existing, ctx);
      }
      if (args.timeline_id) {
        const timelineId = args.timeline_id;
        // transcript of the edit's mix: words in timeline seconds, returned and never kept.
        const mixTranscript = async (
          sound: Sound,
          jobId: string,
          signal: AbortSignal,
          progress: (f: number, m: string) => void,
        ): Promise<Record<string, unknown>> => {
          const heard = await transcribe(sound.file, {
            model: args.model,
            modelsDir: rt.modelsDir,
            language: args.language,
            signal,
            onProgress: (f, m) => progress(0.05 + 0.95 * f, `transcript: ${m}`),
          });
          const shift = (t: number) => r3(t + sound.shift);
          const transcript = {
            ...heard,
            start_seconds: args.start_seconds ?? 0,
            end_seconds: args.end_seconds ?? null,
            words: heard.words.map((w) => ({
              ...w,
              start_seconds: shift(w.start_seconds),
              end_seconds: shift(w.end_seconds),
            })),
          };
          const written = args.file
            ? await writeTranscript(rt, owner, jobId, `timeline-${timelineId}`, transcript)
            : undefined;
          const chars = JSON.stringify(transcript).length;
          return {
            ...(chars <= INLINE_CHARS
              ? { transcript }
              : {
                  note: `The edit's transcript is ${chars} characters, too long to return here, and it is not stored: ask again over a shorter start_seconds to end_seconds${written ? ', or read the file' : ''}.`,
                }),
            ...(written ? { file: written } : {}),
          };
        };
        if (!(TIMELINE_ANALYSES as readonly string[]).includes(args.kind)) {
          throw new CfError(
            'bad_request',
            `${args.kind} reads imported media; on a timeline: ${TIMELINE_ANALYSES.join(', ')}`,
            { hint: 'Give the media_id of a clip instead (timeline.get lists them)' },
          );
        }
        if ((TIMELINE_PICTURE_ANALYSES as readonly string[]).includes(args.kind)) {
          return analyzeTimelinePicture(deps, args, ctx, lookDigest as never);
        }
        checkSoundArgs(args);
        const { seconds } = await checkSound(rt, owner, {
          timeline_id: timelineId,
          start_seconds: args.start_seconds,
          end_seconds: args.end_seconds,
        });
        checkHearingSize(args, seconds);
        const admit = await admitJob(deps.limits);
        const job = await store.create({
          owner,
          tool: 'media.analyze',
          meta: { timeline_id: timelineId, kind: args.kind },
          statusMessage: `${args.kind}: starting`,
          ...(args.idempotency_key ? { idempotencyKey: args.idempotency_key } : {}),
        });
        rt.jobs.start(
          job,
          async ({ signal, progress }) => {
            progress(0.02, `${args.kind}: rendering the mix`);
            const { result } = await withSound(
              rt,
              owner,
              {
                timeline_id: timelineId,
                start_seconds: args.start_seconds,
                end_seconds: args.end_seconds,
              },
              { signal },
              async (sound) => {
                if (isHearingKind(args.kind)) {
                  return { result: await measureHearing(sound, args, signal, progress) };
                }
                if (args.kind === 'transcript') {
                  return { result: await mixTranscript(sound, job.id, signal, progress) };
                }
                if (args.kind === 'speakers' || args.kind === 'voice') {
                  const data = await measureVoices(sound, args, signal, progress);
                  return {
                    result: {
                      ...(args.kind === 'voice'
                        ? { summary: (data as { summary: unknown }).summary }
                        : {}),
                      ...inlineOr(args.kind, data, undefined),
                    },
                  };
                }
                return args.kind === 'sounds'
                  ? {
                      result: {
                        sounds: (
                          await hearSounds(
                            sound,
                            args.min_probability as number,
                            soundColumns,
                            signal,
                            progress,
                          )
                        ).result,
                      },
                    }
                  : measureSound(sound, args, signal, progress);
              },
            );
            return ok({
              timeline_id: timelineId,
              kind: args.kind,
              ...included(inlineSpeech(result), args.include),
              ...(args.kind === 'sounds' ? { warnings: [SOUNDS_KIND_WARNING] } : {}),
            }) as never;
          },
          { ...admit, work: seconds },
        );
        return jobReply(job, ctx);
      }
      const mediaId = args.media_id as string;
      const record = await rt.media.get(owner, mediaId);
      if (record.status !== 'ready') {
        throw notReady(record, `media.analyze ${args.kind}`);
      }
      const p = record.probe;
      checkSoundArgs(args);
      const pictureKind = ['look', 'faces', 'track', 'scenes', 'colour', 'picture'].includes(
        args.kind,
      );
      if (!p?.audio && !pictureKind) {
        throw noAudio({ label: `media ${mediaId}` }, 'it has no audio stream');
      }
      if (
        args.kind !== 'transcript' &&
        (TIMELINE_SOUND_ANALYSES as readonly string[]).includes(args.kind)
      ) {
        const { seconds } = await checkSound(rt, owner, {
          media_id: mediaId,
          start_seconds: args.start_seconds,
          end_seconds: args.end_seconds,
        });
        checkHearingSize(args, seconds);
      }
      const needsPicture = args.kind === 'faces' || args.kind === 'track' || args.kind === 'scenes';
      const stillsKind = args.kind === 'look' || args.kind === 'colour' || args.kind === 'picture';
      if (stillsKind ? !p?.video : needsPicture ? !p?.video || p.kind === 'image' : !p?.audio) {
        throw new CfError(
          'bad_request',
          `Media ${args.media_id} has no ${stillsKind ? 'picture' : needsPicture ? 'moving picture' : 'sound'} to analyze`,
        );
      }
      // look: the sample times, checked before any job exists.
      let times: number[] = [];
      if (args.kind === 'look') {
        const moving = p && p.kind !== 'image';
        const sampled = sampleTimes(
          moving ? (p.duration ?? 0) : 0,
          args,
          'media',
          moving ? pictureSeconds(p) : 0,
        );
        times = sampled.times;
        const asked = sampled.asked;
      }
      if (args.kind === 'colour') {
        times = sampleTimes(!p || p.kind === 'image' ? 0 : pictureSeconds(p), args).times;
        for (const [n, b] of Object.entries(args.regions ?? {}))
          boxFraction(`regions.${n}`, b, pictureSize(record));
      }
      if (args.kind === 'track' && !args.region) {
        throw new CfError('bad_request', 'track needs a region: {at_seconds, x, y, w, h}');
      }
      const trackBox = args.region ? boxFraction('region', args.region, pictureSize(record)) : null;
      if (args.kind === 'scenes' && args.threshold === undefined) {
        throw new CfError('bad_request', 'scenes needs a threshold (0–100)', {
          hint: 'Lower finds subtler cuts, e.g. {threshold: 10}',
        });
      }
      // The media it reads: the range asked for, or all of it.
      const whole = p?.kind === 'image' ? 0 : (p?.duration ?? undefined);
      const span =
        whole === undefined
          ? undefined
          : Math.max(0, Math.min(args.end_seconds ?? whole, whole) - (args.start_seconds ?? 0));
      const admit = await admitJob(deps.limits);
      const job = await store.create({
        owner,
        tool: 'media.analyze',
        meta: { media_id: mediaId, kind: args.kind },
        statusMessage: `${args.kind}: starting`,
        ...(args.idempotency_key ? { idempotencyKey: args.idempotency_key } : {}),
      });
      rt.jobs.start(
        job,
        async ({ signal, progress }) => {
          const file = await rt.media.sourceFile(record, 'export');
          const v = p?.video;
          const size = pictureSize(record);
          const keep = (
            kind:
              | 'transcript'
              | 'beats'
              | 'faces'
              | 'speech'
              | 'speakers'
              | 'voice'
              | 'colour'
              | 'picture',
            value: unknown,
          ) => rt.media.saveAnalysis(owner, mediaId, kind, value);
          switch (args.kind) {
            case 'transcript': {
              const transcript = await transcribe(file, {
                model: args.model,
                modelsDir: rt.modelsDir,
                language: args.language,
                ...(p?.duration ? { duration: p.duration } : {}),
                ...(args.start_seconds !== undefined ? { from: args.start_seconds } : {}),
                ...(args.end_seconds !== undefined ? { until: args.end_seconds } : {}),
                signal,
                onProgress: (f, m) => progress(f, `transcript: ${m}`),
              });
              const part = args.start_seconds !== undefined || args.end_seconds !== undefined;
              const written = args.file
                ? await writeTranscript(rt, owner, job.id, record.name, transcript)
                : undefined;
              // A stretch transcribed is an answer, not the media's transcript: it never
              // replaces the stored one, which edits and captions read.
              if (part) {
                const chars = JSON.stringify(transcript).length;
                return ok({
                  media_id: mediaId,
                  kind: args.kind,
                  ...(chars <= INLINE_CHARS
                    ? { transcript }
                    : {
                        note: `This stretch's transcript is ${chars} characters, too long to return here, and a stretch is not stored. A shorter stretch returns whole; the whole media's transcript is stored and read in pieces.`,
                      }),
                  ...(written ? { file: written } : {}),
                }) as never;
              }
              const latest = await keep('transcript', transcript);
              return ok({
                media_id: mediaId,
                kind: args.kind,
                summary: mediaInfo(latest).analyses?.transcript,
                ...inline(mediaId, 'transcript', transcript),
                ...(written ? { file: written } : {}),
              }) as never;
            }
            case 'beats': {
              progress(0.1, 'beats: listening');
              const beats = await analyseBeats(file, signal);
              const latest = await keep('beats', beats);
              return ok({
                media_id: mediaId,
                kind: args.kind,
                summary: mediaInfo(latest).analyses?.beats,
                ...inline(mediaId, 'beats', beats),
              }) as never;
            }
            case 'faces': {
              progress(0.1, 'faces: looking');
              const faces = await detectFaces(file, size, { signal });
              const latest = await keep('faces', faces);
              return ok({
                media_id: mediaId,
                kind: args.kind,
                summary: mediaInfo(latest).analyses?.faces,
                picture_size: size,
                ...inline(mediaId, 'faces', faces),
              }) as never;
            }
            case 'look': {
              const key = await deps.credentials.resolve(owner, 'typesafe');
              if (!key)
                throw new CfError('credential_required', 'The judgment service API key went away');
              const questions = args.questions as NonNullable<typeof args.questions>;
              progress(0.02, `look: taking ${times.length} frames`);
              const stills = await mediaStills(file, size, times, {
                ...PICTURE,
                signal,
                checker: mayBeTransparent(record.probe),
                ...(p && p.kind !== 'image' ? { pictureSeconds: pictureSeconds(p) } : {}),
                onFrame: (n) =>
                  progress(0.02 + (0.28 * n) / times.length, `look: frame ${n} of ${times.length}`),
              });
              const frames = await askFrames({
                base: rt.config.typesafeUrl ?? JEV_URL,
                key,
                times,
                stills,
                withPrevious: args.with_previous,
                state: args.state,
                questions,
                signal,
                onFrame: (done, of) =>
                  progress(0.3 + (0.7 * done) / of, `look: asked ${done} of ${of} frames`),
              });
              const run = {
                id: job.id,
                model: JEV_MODEL,
                questions,
                with_previous: args.with_previous,
                ...(args.state ? { state: args.state } : {}),
                frames,
              };
              await rt.media.saveAnalysis(owner, mediaId, 'look', run);
              await rt.meterJudgments(owner, `${job.id}-judgments`, 'media.analyze', frames.length);
              return ok({
                media_id: mediaId,
                kind: args.kind,
                model: JEV_MODEL,
                frames: frames.length,
                summary: lookDigest(questions, frames),
                ...inline(mediaId, 'look', run),
                ...noPictureWarning(times, p),
              }) as never;
            }
            case 'track': {
              progress(0.1, 'track: following');
              const region = args.region as NonNullable<typeof args.region>;
              const fps = v?.fps ? Math.min(30, v.fps.num / v.fps.den) : 25;
              const points = await trackRegion(file, size, {
                start: region.at_seconds,
                box: trackBox as NonNullable<typeof trackBox>,
                ...(args.end_seconds !== undefined ? { until: args.end_seconds } : {}),
                rate: fps,
                signal,
              });
              return ok({
                media_id: mediaId,
                kind: args.kind,
                picture_size: size,
                track: { rate: fps, points },
              }) as never;
            }
            case 'speakers':
            case 'voice': {
              const words = record.analyses?.transcript?.words;
              const data = await withSound(
                rt,
                owner,
                {
                  media_id: mediaId,
                  start_seconds: args.start_seconds,
                  end_seconds: args.end_seconds,
                },
                { signal },
                (sound) => measureVoices(sound, args, signal, progress, words),
              );
              const latest = await keep(args.kind, data);
              return ok({
                media_id: mediaId,
                kind: args.kind,
                summary: mediaInfo(latest).analyses?.[args.kind],
                ...inline(mediaId, args.kind, data),
              }) as never;
            }
            case 'colour': {
              const colour = colourFrames(
                await mediaRgbFrames(file, size, times, {
                  signal,
                  onFrame: (n) =>
                    progress((0.9 * n) / times.length, `colour: frame ${n} of ${times.length}`),
                }),
                times,
                args.regions ?? {},
                args.percentiles,
              );
              const latest = await keep('colour', colour);
              return ok({
                media_id: mediaId,
                kind: args.kind,
                picture_size: size,
                summary: mediaInfo(latest).analyses?.colour,
                ...inline(mediaId, 'colour', colour),
              }) as never;
            }
            case 'picture': {
              progress(0.05, 'picture: measuring every frame');
              const picture = await pictureSeries(file, {
                ...(args.start_seconds !== undefined ? { from: args.start_seconds } : {}),
                ...(args.end_seconds !== undefined ? { until: args.end_seconds } : {}),
                signal,
              });
              const latest = await keep('picture', picture);
              return ok({
                media_id: mediaId,
                kind: args.kind,
                summary: mediaInfo(latest).analyses?.picture,
                ...inline(mediaId, 'picture', picture),
              }) as never;
            }
            case 'speech':
            case 'loudness':
            case 'silence': {
              // Whole-media speech is kept with the media and read back for any range.
              const kept = record.analyses?.speech;
              const stored =
                args.kind === 'speech' && kept?.model === SPEECH_MODELS.vad.name ? kept : undefined;
              const whole = args.start_seconds === undefined && args.end_seconds === undefined;
              const { result, speech } = await withSound(
                rt,
                owner,
                {
                  media_id: mediaId,
                  start_seconds: args.start_seconds,
                  end_seconds: args.end_seconds,
                },
                { signal },
                (sound) => measureSound(sound, args, signal, progress, stored),
              );
              if (speech && whole) await keep('speech', speech);
              return ok({
                media_id: mediaId,
                kind: args.kind,
                ...included(inlineSpeech(result, mediaId), args.include),
              }) as never;
            }
            case 'sounds': {
              const { stored, result } = await withSound(
                rt,
                owner,
                {
                  media_id: mediaId,
                  start_seconds: args.start_seconds,
                  end_seconds: args.end_seconds,
                },
                { signal },
                (sound) =>
                  hearSounds(sound, args.min_probability as number, soundColumns, signal, progress),
              );
              // Kept with the media when it covers the whole sound; a range comes back only.
              const whole = args.start_seconds === undefined && args.end_seconds === undefined;
              const latest = whole
                ? await rt.media.saveAnalysis(owner, mediaId, 'sounds', stored)
                : undefined;
              return ok({
                media_id: mediaId,
                kind: args.kind,
                ...(latest ? { summary: mediaInfo(latest).analyses?.sounds } : {}),
                ...included({ sounds: result }, args.include),
                warnings: [SOUNDS_KIND_WARNING],
              }) as never;
            }
            case 'onsets':
            case 'notes':
            case 'key':
            case 'spectrum': {
              const result = await withSound(
                rt,
                owner,
                {
                  media_id: mediaId,
                  start_seconds: args.start_seconds,
                  end_seconds: args.end_seconds,
                },
                { signal },
                (sound) => measureHearing(sound, args, signal, progress),
              );
              return ok({ media_id: mediaId, kind: args.kind, ...result }) as never;
            }
            case 'scenes': {
              progress(0.1, 'scenes: looking');
              const cuts = await detectScenes(file, {
                threshold: args.threshold as number,
                signal,
              });
              return ok({
                media_id: mediaId,
                kind: args.kind,
                scene_seconds: cuts.map((c) => c.time),
                scene_scores: cuts.map((c) => c.score),
              }) as never;
            }
          }
        },
        {
          ...admit,
          // look waits on judgment calls, not this server's CPU (its frames take render slots).
          ...(args.kind === 'look' ? { lane: 'remote' as const } : {}),
          ...(span !== undefined ? { work: span } : {}),
        },
      );
      return jobReply(job, ctx);
    }),
  );

  server.registerTool(
    'media.correlate',
    {
      title: 'Sync offset',
      description: [
        "Find how far one recording sits from another: the sync offset of b against a, by cross-correlating their sound, with how strongly they match. Use it to line up a camera with a separate microphone, two cameras of the same moment, or a re-recorded line against the original. Each side is imported media or an edit's mix (timeline_id), over its own start_seconds to end_seconds, so you can match a short stretch of b against a longer stretch of a.",
        `offset_seconds: b's moment t lines up with a's moment t + offset_seconds, each in its own seconds. To line them up on a timeline, place b's clip so it starts offset_seconds later than a's (earlier when negative), source starts being equal. strength is the correlation of the overlapping sound at that offset, -1 to 1: near 1 the same sound, near 0 unrelated; next_best is the best offset outside the winning peak, and a strength close to it means the match is unclear (repetitive sound, or not the same moment). Offsets are searched up to max_offset_seconds either way, where at least half of the shorter sound overlaps the other. Up to ${CORRELATE_LIMITS.maxSeconds} s read from each side.`,
        'A side with no sound in its range (no audio stream, a range past its end, or digital silence) fails with no_audio, naming which side. Short reads answer at once; longer ones return a task or job.',
      ].join('\n'),
      inputSchema: MediaCorrelateInput,
      outputSchema: withJob(MediaCorrelateResult),
      annotations: {
        title: 'Sync offset',
        // A long run queues a job, which counts as a write.
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    guard(async (args, ctx) => {
      const owner = deps.owner();
      const store = rt.jobs.store;
      if (args.idempotency_key) {
        const existing = await store.findIdempotent(owner, 'media.correlate', args.idempotency_key);
        if (existing) return jobReply(existing, ctx);
      }
      const sides = { a: args.a, b: args.b };
      let longest = 0;
      for (const [name, ref] of Object.entries(sides)) {
        const { seconds } = await checkSound(rt, owner, ref, name);
        if (seconds > CORRELATE_LIMITS.maxSeconds) {
          throw new CfError(
            'limit_exceeded',
            `${name} reads ${Math.round(seconds)} s of sound; media.correlate reads up to ${CORRELATE_LIMITS.maxSeconds} s a side`,
            { hint: `Give ${name} a start_seconds and end_seconds around the moment to match` },
          );
        }
        longest = Math.max(longest, seconds);
      }
      const work = async ({ signal, progress }: JobContext) => {
        progress(0.05, 'reading a');
        const found = await withSound(rt, owner, args.a, { name: 'a', signal }, (a) =>
          withSound(rt, owner, args.b, { name: 'b', signal }, async (b) => {
            progress(0.4, 'correlating');
            const range = (s: Sound) => ({
              file: s.file,
              label: s.label,
              ...(s.from !== undefined ? { from: s.from } : {}),
              ...(s.until !== undefined ? { until: s.until } : {}),
            });
            const out = await soundOffset(range(a), range(b), {
              maxSeconds: args.max_offset_seconds,
              signal,
            });
            // Back to each source's own clock (a timeline's mix starts at its range).
            const shift = a.shift - b.shift;
            const r = (x: number) => Math.round(x * 1e4) / 1e4;
            const offset = r(out.offset_seconds + shift);
            return {
              ...out,
              offset_seconds: offset,
              placement: placement(offset, sideName(args.a), sideName(args.b)),
              next_best: out.next_best
                ? { ...out.next_best, offset_seconds: r(out.next_best.offset_seconds + shift) }
                : null,
            };
          }),
        );
        return ok(found);
      };
      const init = {
        owner,
        tool: 'media.correlate',
        meta: {
          ...(args.a.timeline_id || args.b.timeline_id
            ? { timeline_id: (args.a.timeline_id ?? args.b.timeline_id) as string }
            : {}),
          inputs: [args.a.media_id, args.b.media_id].filter(Boolean).join(','),
        },
        ...(args.idempotency_key ? { idempotencyKey: args.idempotency_key } : {}),
      };
      if (longest <= CORRELATE_INLINE_SECONDS && !args.a.timeline_id && !args.b.timeline_id) {
        const signal =
          (ctx as { mcpReq?: { signal?: AbortSignal } }).mcpReq?.signal ??
          new AbortController().signal;
        return doneReply(store, init, await work(inlineJobContext(signal)), ctx);
      }
      const admit = await admitJob(deps.limits);
      const job = await store.create({ ...init, statusMessage: 'starting' });
      rt.jobs.start(job, work as never, { ...admit, work: longest });
      return jobReply(job, ctx);
    }),
  );

  server.registerTool(
    'media.get',
    {
      title: 'Get media',
      description: [
        `Status, where it came from (origin: the import source, the export of which timeline_id and preset, or the create.* tool and the media it was made from), a signed download url for the file (media is kept ${span(KEEP_MS.media)} after last use, as kept_until and expiry say: save the file from it to keep it, and media.import it again later) and a page_url that plays or shows it in any browser (to give a person), its format (extension and mime_type, read from the file, not its name), everything the probe read (probe: the format and every stream, e.g. pix_fmt, colour space, primaries, transfer), duration, frame rate, conform reasons, integrated loudness and summaries of media.analyze results under analyses (counts only: analyses.transcript.words is how many words). While it is importing or being made, job names the job doing it and its progress.`,
        'include returns those results at the top level, e.g. include ["transcript"] gives transcript.words, the list of words with times. For long media, read them in pieces: start_seconds and end_seconds keep what overlaps that stretch of the media, offset and limit page through what is left, and pages says, per analysis, the index of the first item returned in the whole list (for transcript words, the index clip.add source {words} takes), how many matched and next_offset for the next page (null at the end).',
      ].join(' '),
      inputSchema: MediaRefInput,
      outputSchema: MediaGetResult,
      _meta: PLAYER_TOOL_META,
      annotations: {
        title: 'Get media',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    guard(async (args) => {
      const owner = deps.owner();
      if (
        args.start_seconds !== undefined &&
        args.end_seconds !== undefined &&
        args.end_seconds <= args.start_seconds
      ) {
        throw new CfError('bad_request', 'end_seconds must be after start_seconds');
      }
      const record = await rt.media.get(owner, args.media_id);
      const link = await rt.signMedia(owner, record);
      const info = mediaInfo(record, args.include ?? [], { probe: true });
      // An analysis asked for but never run would otherwise just be missing.
      const missing = (args.include ?? []).filter((k) =>
        k === 'look' ? !record.analyses?.look?.runs.length : !record.analyses?.[k],
      );
      if (missing.length) {
        info.warnings = [
          ...(info.warnings ?? []),
          ...missing.map(
            (k) =>
              `include ${k}: none stored for this media, so nothing came back. media.analyze {media_id: '${record.media_id}', kind: '${k}'}${k === 'speech' || k === 'sounds' ? ' over the whole media (no start_seconds or end_seconds)' : ''} makes it`,
          ),
        ];
      }
      // While it is importing or being made: the job doing it, and where it stands.
      const jobId = makingJob(record).job_id;
      const job = jobId ? await rt.jobs.store.get(jobId, owner) : undefined;
      const left = job ? rt.jobs.estimate(job.id)?.secondsLeft : undefined;
      const making =
        job && (record.status !== 'ready' || job.status === 'working')
          ? {
              job: {
                job_id: job.id,
                tool: job.tool,
                status: jobView(job).status,
                ...(job.progress !== undefined ? { progress: job.progress } : {}),
                ...(job.statusMessage ? { status_message: job.statusMessage } : {}),
                ...(left !== undefined && job.status === 'working' ? { seconds_left: left } : {}),
              },
            }
          : {};
      const windowed =
        args.start_seconds !== undefined ||
        args.end_seconds !== undefined ||
        args.offset > 0 ||
        args.limit !== undefined;
      // Kazi pays for its releases: no final link (it spends here) and no credits of ours.
      const mark = rt.gate
        ? deps.payer === 'kazi'
          ? await rt.gate.described(owner, record.media_id, async () => undefined)
          : await rt.gate.described(owner, record.media_id, undefined, link?.url)
        : undefined;
      const answer: Record<string, unknown> = {
        ...info,
        ...(windowed
          ? paged(info, {
              offset: args.offset,
              ...(args.start_seconds !== undefined ? { from: args.start_seconds } : {}),
              ...(args.end_seconds !== undefined ? { to: args.end_seconds } : {}),
              ...(args.limit !== undefined ? { limit: args.limit } : {}),
            })
          : {}),
        ...(link ? { url: link.url, page_url: link.pageUrl, expires_at: link.expiresAt } : {}),
        ...mark,
        ...making,
      };
      // A watermarked file leads with which copy to offer: a host may show its model only this.
      if (mark?.watermarked) leadWith(answer, LEAD);
      return ok(answer);
    }),
  );
}

/** Starts the import job that ingests a media record whose file is in place (or downloads). */
async function startIngest(
  rt: ServerDeps['runtime'],
  owner: string,
  record: MediaRecord,
  admit: Awaited<ReturnType<typeof admitJob>>,
  options: { room?: number; idempotencyKey?: string; meta?: Record<string, string> } = {},
): Promise<Job> {
  const { room } = options;
  const job = await rt.jobs.store.create({
    owner,
    tool: 'media.import',
    meta: { media_id: record.media_id, ...options.meta },
    statusMessage: `importing ${record.media_id}`,
    ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
  });
  // Named in media_not_ready errors, so a caller knows which job to wait on.
  record.job_id = job.id;
  await rt.media.save(owner, record);
  rt.jobs.start(
    job,
    async ({ signal, progress }) => {
      const done = await rt.media.ingest(
        owner,
        record,
        (f, m) => progress(f, `${record.media_id}: ${m}`),
        signal,
        room === undefined
          ? {}
          : {
              maxBytes: room,
              tooBig: {
                limit: "the account's storage has left",
                hint: `Files expire on their own (uploads ${span(KEEP_MS.upload)} after they were sent, media ${span(KEEP_MS.media)} after last use, exports ${span(KEEP_MS.job)} after they finish); media.list shows what is held and media.delete frees room`,
              },
            },
      );
      return ok(mediaInfo(done)) as never;
    },
    admit,
  );
  return job;
}

/**
 * Imports a file the server ships (an onboarding sample) into the owner's library, as an upload
 * would be, without admission or billing: the job carries `unbilled`, which the meter skips.
 */
export async function importBundled(
  rt: ServerDeps['runtime'],
  owner: string,
  file: string,
  name: string,
  unbilled: string,
): Promise<{ record: MediaRecord; job: Job }> {
  const upload_id = await rt.uploads.put(owner, name, await readFile(file));
  const upload = await rt.uploads.take(owner, upload_id);
  const record = await rt.media.create(owner, { upload: upload_id, file_name: name }, name);
  record.file = await rt.media.adopt(owner, record, { blob: upload.blob }, { move: true });
  await rt.media.save(owner, record);
  await rt.uploads.remove(owner, upload_id, record.file === upload.blob ? { taken: true } : {});
  const job = await startIngest(rt, owner, record, {}, { meta: { unbilled } });
  return { record, job };
}

/**
 * Imports a file from its url (a demo clip too big to ship) into the owner's library, as
 * media.import would, without admission or billing: the job carries `unbilled`.
 */
export async function importLinked(
  rt: ServerDeps['runtime'],
  owner: string,
  url: string,
  name: string,
  unbilled: string,
): Promise<{ record: MediaRecord; job: Job }> {
  const record = await rt.media.create(owner, { url }, name);
  const job = await startIngest(rt, owner, record, {}, { meta: { unbilled } });
  return { record, job };
}

/**
 * Imports a complete staged upload as media (a take score.record placed): the upload becomes the
 * media's file, as media.import does it, and its processing job starts.
 */
export async function importUpload(
  rt: ServerDeps['runtime'],
  owner: string,
  uploadId: string,
): Promise<{ record: MediaRecord; job: Job }> {
  const upload = await rt.uploads.take(owner, uploadId);
  const record = await rt.media.create(
    owner,
    { upload: uploadId, file_name: upload.name, ...(upload.via ? { via: upload.via } : {}) },
    upload.name,
  );
  record.file = await rt.media.adopt(owner, record, { blob: upload.blob }, { move: true });
  await rt.media.save(owner, record);
  await rt.uploads.remove(owner, uploadId, record.file === upload.blob ? { taken: true } : {});
  const job = await startIngest(rt, owner, record, {});
  return { record, job };
}

/** The MIME type a data: URI declares, or '' for none. */
function dataUriType(uri: string): string {
  return /^data:([^;,]*)/i.exec(uri)?.[1]?.toLowerCase() ?? '';
}

/** A data: URI's bytes (RFC 2397), checked against the SHA-256 the caller gave. */
function decodeDataUri(uri: string, sha256: string | undefined): Buffer {
  const m = /^data:[^,]*?(;base64)?,(.*)$/is.exec(uri);
  if (!m) {
    throw new CfError('bad_request', 'data must be a data: URI', {
      hint: 'data:<type>;base64,<the file in base64>, e.g. data:image/png;base64,iVBORw0…',
    });
  }
  const body = m[2] ?? '';
  let bytes: Buffer;
  if (m[1]) {
    const clean = body.replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(clean)) {
      throw new CfError('bad_request', 'The base64 in data has characters base64 never uses', {
        hint: 'Send the file again, base64-encoded exactly; for anything long, media.upload is safer',
      });
    }
    bytes = Buffer.from(clean, 'base64');
  } else {
    bytes = Buffer.from(decodeURIComponent(body), 'utf8');
  }
  if (!bytes.length) throw new CfError('bad_request', 'data holds no bytes');
  if (bytes.length > MEDIA_LIMITS.inlineBytes) {
    throw new CfError(
      'limit_exceeded',
      `data holds ${bytes.length} bytes; a data: URI takes up to ${MEDIA_LIMITS.inlineBytes}`,
      { hint: 'Send it with media.upload instead' },
    );
  }
  if (sha256) {
    const got = createHash('sha256').update(bytes).digest('hex');
    if (got !== sha256) {
      throw new CfError(
        'bad_request',
        `data decodes to a file with SHA-256 ${got}, not ${sha256}`,
        {
          hint: 'The copy was changed on the way; send it again, or use media.upload for the file itself',
        },
      );
    }
  }
  return bytes;
}

/** A file extension for a MIME type, so the stored file reads as what it is. */
function extensionFor(type: string): string {
  const known: Record<string, string> = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'image/svg+xml': '.svg',
    'audio/mpeg': '.mp3',
    'audio/wav': '.wav',
    'audio/x-wav': '.wav',
    'audio/mp4': '.m4a',
    'audio/ogg': '.ogg',
    'video/mp4': '.mp4',
    'video/quicktime': '.mov',
    'video/webm': '.webm',
    'font/ttf': '.ttf',
    'font/otf': '.otf',
    'text/plain': '.txt',
  };
  return known[type] ?? '';
}

/** How a media.correlate side is named in its placement: its media or timeline id. */
function sideName(ref: {
  media_id?: string | undefined;
  timeline_id?: string | undefined;
}): string {
  return ref.media_id ?? ref.timeline_id ?? 'it';
}

/** media.correlate's offset as where to put b's clip, so its sign can't be read backwards. */
function placement(offset: number | null, a: string, b: string): string | null {
  if (offset === null || !Number.isFinite(offset)) return null;
  if (offset === 0) {
    return `b (${b}) is already in sync with a (${a}): start both clips at the same frame, each from the same second of its source`;
  }
  const s = Math.abs(offset);
  const way = offset > 0 ? 'later' : 'earlier';
  return `Place b's clip (${b}) ${s} s ${way} than a's (${a}) when both start at the same second of their source; in general, b's start = a's start ${offset > 0 ? '+' : '-'} ${s} s + b's source start - a's source start (seconds)`;
}

/** Look frames past the end of a video's picture, where its sound runs on, are black stills. */
function noPictureWarning(times: number[], p: Probe | null | undefined): { warnings?: string[] } {
  if (!p || p.kind === 'image') return {};
  const end = pictureSeconds(p);
  const blank = times.filter((t) => t >= end);
  if (!blank.length) return {};
  return {
    warnings: [
      `No picture at ${blank.join(', ')} s: the picture ends at ${end} s and the sound runs on, so those frames were black`,
    ],
  };
}
