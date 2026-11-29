import {
  type FrameScores,
  listenFor,
  listenText,
  peakOf,
  SOUND_MODELS,
  type SoundSpan,
  scoreAt,
  scoreSeries,
  seriesStep,
  soundSpans,
} from '@cuttingfloor/engine';
import {
  CfError,
  MediaListenInput,
  MediaListenResult,
  SOUND_LABELS,
  SOUNDS_LIMITS,
  type SoundsAnalysis,
  withJob,
} from '@cuttingfloor/schema';
import type { McpServer } from '@modelcontextprotocol/server';
import type * as z from 'zod/v4';
import { admitJob } from '../meter.ts';
import { guard, jobReply, ok } from '../result.ts';
import type { ServerDeps } from '../server.ts';
import { checkSound, withSound } from '../sound.ts';

// Sounds: media.analyze sounds (the 447 AudioSet-strong sounds by name) and media.listen (a
// sound described in words), both per 40 ms frame. The cut-off is always the agent's; spans are
// only the runs of frames at or above it, and every probability comes back for a second look.

const LOWER = new Map(SOUND_LABELS.map((l, i) => [l.toLowerCase(), i]));

/** Column indexes for sound names, matched without regard to case; unknown names refused. */
export function soundLabelIndexes(labels: string[]): number[] {
  const out: number[] = [];
  for (const label of labels) {
    const at = LOWER.get(label.trim().toLowerCase());
    if (at === undefined) {
      // Close names share a word's start: "laughing" finds Laughter and Belly laugh.
      const words = label
        .toLowerCase()
        .split(/[^a-z]+/)
        .filter((w) => w.length > 2)
        .map((w) => w.slice(0, 5));
      const near = SOUND_LABELS.filter((l) => words.some((w) => l.toLowerCase().includes(w)));
      throw new CfError('bad_request', `No sound named "${label}"`, {
        hint: `${
          near.length
            ? `Close names: ${near
                .slice(0, 8)
                .map((n) => `"${n}"`)
                .join(', ')}. `
            : ''
        }Or media.listen for a sound in your own words. Every name: ${SOUND_LABELS.join(', ')}`,
      });
    }
    if (!out.includes(at)) out.push(at);
  }
  return out;
}

type Analysis = z.infer<typeof SoundsAnalysis>;

/** What FlexSED can't hear, measured: on a drum bed "music" peaks at 1, every drum query at 0. */
const LISTEN_NOTE =
  'The model knows everyday sound events (AudioSet). Inside music it hears "music" as a whole, not instruments, drums or single hits: a drum query over a drum bed peaks near 0. For hits in music use media.analyze beats; create.stems separates the drums.';

/** Runs shorter than this are "very short" in the fact a result states about them. */
const SHORT_RUN_SECONDS = 0.2;
/** How close to the cut-off a probability counts as near it, for that fact. */
const NEAR_CUTOFF = 0.1;

/**
 * Per sound whose runs are mostly very short (at least 10 runs, more than half under 0.2 s):
 * how many, and how much of the sound sits near the cut-off. A sound that is there most of the
 * time breaks into many short runs around the cut-off.
 */
export function shortRunsFact(
  scores: FrameScores,
  names: string[],
  runs: SoundSpan[][],
  min: number,
): string | null {
  const facts: string[] = [];
  names.forEach((name, i) => {
    const all = runs[i] ?? [];
    const short = all.filter((r) => r.end - r.start < SHORT_RUN_SECONDS).length;
    if (all.length < 10 || short * 2 <= all.length) return;
    let near = 0;
    for (let f = 0; f < scores.frames; f++) {
      if (Math.abs(scoreAt(scores, i, f) - min) <= NEAR_CUTOFF) near += 1;
    }
    const share = scores.frames ? Math.round((100 * near) / scores.frames) : 0;
    facts.push(
      `${name}: ${short} of ${all.length} runs are under ${SHORT_RUN_SECONDS} s, and its probability is within ${NEAR_CUTOFF} of min_probability in ${share}% of the frames`,
    );
  });
  return facts.length ? `${facts.join('; ')}.` : null;
}

/**
 * Score values a sounds result carries (media.analyze sounds, media.listen): about 20,000
 * characters (two decimals each), the size media.analyze keeps every other analysis's data under
 * in a result. Longer sound comes back at a coarser step, each value the highest in its step; a
 * shorter from_seconds to until_seconds gives the detail. At 60,000 a 16-minute film's listen
 * came back as 55,006 characters, and a four-minute file's analysis as tens of thousands of
 * numbers when the answer was "no music" (2026-11-27 and 11-29).
 */
export const RESULT_VALUES = 4_000;

/** media.analyze kind sounds goes on this day; media.listen replaces it. */
export const SOUNDS_KIND_ENDS = '2026-12-13';
export const SOUNDS_KIND_WARNING = `media.analyze kind sounds goes on ${SOUNDS_KIND_ENDS}: use media.listen, which finds any sound you describe in words (up to 16 a call, e.g. {music: "music", laugh: "laughter"}) on media or an edit.`;

/**
 * The stored analysis (every frame) and the result (scores coarsened only if they would pass
 * the result's limit), for `columns` or, without them, every column that reaches `min`.
 */
export function soundsReport(
  scores: FrameScores,
  options: { model: string; min: number; columns?: number[] },
): { stored: Analysis; result: Analysis } {
  const columns =
    options.columns ??
    scores.columns.map((_, i) => i).filter((i) => peakOf(scores, i) >= options.min);
  const names = columns.map((i) => scores.columns[i] as string);
  const base = {
    model: options.model,
    min_probability: options.min,
    spans: Object.fromEntries(
      columns.map((i, k) => [names[k], soundSpans(scores, i, options.min)]),
    ),
    peaks: Object.fromEntries(
      columns.map((i, k) => [names[k], Math.round(peakOf(scores, i) * 100) / 100]),
    ),
  };
  const series = (step: number) => ({
    start_seconds: scores.start,
    step_seconds: step,
    values: Object.fromEntries(columns.map((i, k) => [names[k], scoreSeries(scores, i, step)])),
  });
  const full = series(0.04);
  const step = seriesStep(scores.frames, columns.length, RESULT_VALUES);
  return {
    stored: { ...base, scores: full },
    result: { ...base, scores: step === 0.04 ? full : series(step) },
  };
}

export function registerListenTools(server: McpServer, deps: ServerDeps): void {
  const rt = deps.runtime;

  server.registerTool(
    'media.listen',
    {
      title: 'Find sounds in media by description',
      description: [
        'Find when something can be heard in a video or audio file, or in an edit as it plays, from what you describe in plain words, so you go straight to it instead of listening to it all: laughter, applause, a cough, a door slamming, a phone ringing, a dog barking, music starting, someone typing, a car passing. Name each sound and say what it is; you get back the stretches of time where each one can be heard, with the moment it is clearest. Sound effects to add to an edit come from sounds.list.',
        'Use it to:',
        '- Find reactions and moments: where the crew or the audience laughs, where people clap or cheer, a gasp, a scream.',
        '- Find trouble to cut or cover: a cough, a sneeze, a phone going off, a door, a siren, wind on the microphone, a click or a bump.',
        '- Find sound to cut on: a clap, a bang, a hit, the music starting or stopping.',
        '',
        `HOW IT WORKS. FlexSED, an open-vocabulary sound detection model (local, on the CPU; about 15 to 20 times faster than real time), listens to every 40 ms of the sound and gives each description the probability that it can be heard there. Describe the sound itself, briefly, as you would caption it ("laughter", "a crowd cheering", "glass breaking"), not the scene or a judgment; it is asked as "The sound of <your words>". Short, common sound names work best; put each sound you want in its own entry, up to ${SOUNDS_LIMITS.queries} a call, all listened for at once.`,
        'LIMITS. Inside music it hears "music", not drums, instruments or single hits (for hits in music, media.analyze beats). Inside speech it hears "speech", not what is said: words and fillers such as um sound alike to it. A short sound can score higher over a short from_seconds to until_seconds around it.',
        'READING THE RESULT. matches gives, per sound, each run of frames at or above min_probability (default 0.5) with its start, end, peak_seconds and frame (for render.frames; media frames for video, timeline frames for an edit); min_seconds keeps only runs at least that long. peaks gives the highest probability each sound reaches, and scores every probability (step_seconds apart), for your own cut-off; include returns only the parts you name (scores are most of a long result). A sound whose peak stays well under your cut-off is most likely not there; one hovering near it is worth a listen or a lower cut-off. A sound that is there most of the time (a crowd, rain, an engine) comes back as many short runs with its probability near the cut-off throughout: when it is there is not the question, and where its level jumps is media.analyze onsets.',
        "Media or an edit: with media_id, times are the file's own seconds; with timeline_id, it listens to the edit's mix as it plays (cuts, gaps, levels and effects included), over from_seconds to until_seconds, and times are timeline seconds, so a match is where that sound now sits in the edit. A source or range with no sound fails with no_audio, naming it.",
        'Long-running: returns a task, or a job_id for job.get.',
      ].join('\n'),
      inputSchema: MediaListenInput,
      outputSchema: withJob(MediaListenResult),
      annotations: {
        title: 'Find sounds in media by description',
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
      const names = Object.keys(args.sounds);
      if (!names.length || names.length > SOUNDS_LIMITS.queries) {
        throw new CfError(
          'bad_request',
          `media.listen takes 1 to ${SOUNDS_LIMITS.queries} sounds; got ${names.length}`,
          {
            hint: names.length
              ? 'Split the sounds across calls'
              : 'sounds: {laugh: "laughter", door: "a door slams"}',
          },
        );
      }
      if (
        args.from_seconds !== undefined &&
        args.until_seconds !== undefined &&
        args.until_seconds <= args.from_seconds
      ) {
        throw new CfError('bad_request', 'until_seconds must come after from_seconds');
      }
      if (args.idempotency_key) {
        const existing = await store.findIdempotent(owner, 'media.listen', args.idempotency_key);
        if (existing) return jobReply(existing, ctx);
      }
      const ref = {
        ...(args.media_id ? { media_id: args.media_id } : { timeline_id: args.timeline_id }),
        from_seconds: args.from_seconds,
        until_seconds: args.until_seconds,
      };
      // Fails with no_audio, naming the source, before any job exists.
      const { plan, seconds } = await checkSound(rt, owner, ref);
      // peak_seconds as a frame for render.frames: a video's own frames, or the timeline's.
      let fps: { num: number; den: number } | undefined;
      if (plan.kind === 'timeline') fps = plan.doc.sequence.fps;
      else if (args.media_id) {
        const p = (await rt.media.get(owner, args.media_id)).probe;
        if (p?.video && p.kind !== 'image') fps = p.video.fps;
      }
      const asked = Object.fromEntries(names.map((n) => [n, listenText(args.sounds[n] as string)]));
      const admit = await admitJob(deps.limits);
      const job = await store.create({
        owner,
        tool: 'media.listen',
        meta: args.media_id
          ? { media: args.media_id }
          : { timeline_id: args.timeline_id as string },
        statusMessage: 'listen: starting',
        ...(args.idempotency_key ? { idempotencyKey: args.idempotency_key } : {}),
      });
      rt.jobs.start(
        job,
        async ({ signal, progress }) => {
          if (plan.kind === 'timeline') progress(0.01, 'listen: rendering the mix');
          const scores = await withSound(rt, owner, ref, { signal }, async (sound) => {
            const heard = await listenFor(sound.file, args.sounds, {
              ...(sound.from !== undefined ? { from: sound.from } : {}),
              ...(sound.until !== undefined ? { until: sound.until } : {}),
              signal,
              onProgress: (f) => progress(0.02 + 0.96 * f, 'listen: listening'),
            });
            return { ...heard, start: Math.round((heard.start + sound.shift) * 1000) / 1000 };
          });
          const step = seriesStep(
            scores.frames,
            names.length,
            RESULT_VALUES,
            args.step_seconds ?? 0,
          );
          const frameAt = (seconds: number) =>
            fps ? { frame: Math.floor((seconds * fps.num) / fps.den + 1e-6) } : {};
          const runs = names.map((_, i) => soundSpans(scores, i, args.min_probability));
          const wants = (part: 'matches' | 'peaks' | 'scores') =>
            !args.include || args.include.includes(part);
          const fact = shortRunsFact(scores, names, runs, args.min_probability);
          return ok({
            ...(args.media_id ? { media_id: args.media_id } : { timeline_id: args.timeline_id }),
            model: SOUND_MODELS.listen,
            asked,
            ...(wants('matches')
              ? {
                  matches: Object.fromEntries(
                    names.map((n, i) => [
                      n,
                      (runs[i] ?? [])
                        .filter(
                          (s) =>
                            args.min_seconds === undefined || s.end - s.start >= args.min_seconds,
                        )
                        .map((s) => ({ ...s, ...frameAt(s.peak_seconds) })),
                    ]),
                  ),
                }
              : {}),
            ...(wants('peaks')
              ? {
                  peaks: Object.fromEntries(
                    names.map((n, i) => [n, Math.round(peakOf(scores, i) * 100) / 100]),
                  ),
                }
              : {}),
            ...(wants('scores')
              ? {
                  scores: {
                    start_seconds: scores.start,
                    step_seconds: step,
                    values: Object.fromEntries(
                      names.map((n, i) => [n, scoreSeries(scores, i, step)]),
                    ),
                  },
                }
              : {}),
            note: fact ? `${fact} ${LISTEN_NOTE}` : LISTEN_NOTE,
          }) as never;
        },
        { ...admit, work: seconds },
      );
      return jobReply(job, ctx);
    }),
  );
}
