import { access, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CfError } from '@cuttingfloor/schema';
import type { Offset } from './correlate.ts';
import { BIN, run } from './exec.ts';
import type { TranscriptWord } from './transcribe.ts';

// Speech and sound facts: where speech is (Silero VAD), where each transcript word's letters
// sound (wav2vec2 CTC forced alignment), loudness (FFmpeg ebur128 and astats) and the sync
// offset between two sounds (cross-correlation). The models ship in the image; they run in
// sound-worker.ts, a subprocess, on the CPU.

const MODELS = process.env.CUTTINGFLOOR_SPEECH_MODELS ?? '/usr/share/cuttingfloor/models';

/** The model files and the names kept with results, so a model change shows. */
export const SPEECH_MODELS = {
  vad: { file: 'silero-vad-v6.2.3.onnx', name: 'silero-vad-v6.2.3' },
  align: { file: 'wav2vec2-base-960h/model.onnx', name: 'wav2vec2-base-960h' },
} as const;

/** Languages the alignment model knows (English letters only). */
export const ALIGN_LANGUAGES = new Set(['en']);

const WORKER = fileURLToPath(new URL('./sound-worker.ts', import.meta.url));
const INPUT = ['-hide_banner', '-nostdin', '-protocol_whitelist', 'file'];
const LONG_MS = 6 * 60 * 60_000;

export interface Range {
  /** Seconds into the file; absent means its start. */
  from?: number;
  /** Seconds into the file; absent means its end. */
  until?: number;
  /** What the file is, for errors: "media m_…", "b (timeline t_…)". Default "the file". */
  label?: string;
}

/** The typed error for a source or range with no sound to measure, naming which. */
export function noAudio(range: Range, why?: string): CfError {
  const label = range.label ?? 'the file';
  const span =
    range.from !== undefined || range.until !== undefined
      ? ` from ${range.from ?? 0} s to ${range.until ?? 'the end'}`
      : '';
  return new CfError('no_audio', `No sound in ${label}${span}${why ? `: ${why}` : ''}`, {
    hint: span
      ? 'Check the range against the duration (media.get, timeline.get) and that it covers sound'
      : 'Give a source with sound: media.get has_audio, or a timeline with audio clips',
    detail: {
      source: label,
      ...(range.from !== undefined ? { start_seconds: range.from } : {}),
      ...(range.until !== undefined ? { end_seconds: range.until } : {}),
    },
  });
}

/** An engine failure that means the input had no audio stream at all. */
function isNoStream(error: unknown): boolean {
  const tail = String((error as CfError)?.detail?.stderr ?? '');
  return (
    error instanceof CfError &&
    error.code === 'engine_error' &&
    /does not contain any stream|matches no streams|no audio|Output file is empty/i.test(tail)
  );
}

function checkRange(range: Range): void {
  if (range.until !== undefined && range.until <= (range.from ?? 0)) {
    throw noAudio(range, 'the range is empty');
  }
}

interface Common {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

async function modelPath(kind: keyof typeof SPEECH_MODELS): Promise<string> {
  const file = join(MODELS, SPEECH_MODELS[kind].file);
  try {
    await access(file);
  } catch {
    throw new CfError('engine_error', `The ${SPEECH_MODELS[kind].name} model is not installed`, {
      hint: 'It ships in the Docker image; run cuttingfloor there',
    });
  }
  return file;
}

function rangeArgs(range: Range): string[] {
  return [
    ...(range.from ? ['-ss', String(range.from)] : []),
    ...(range.until !== undefined ? ['-to', String(range.until)] : []),
  ];
}

/** The sound of `file` (over a range) as raw mono 32-bit float at `rate`, written into `dir`. */
export async function extractSound(
  file: string,
  dir: string,
  options: Range & { rate: number; name?: string; filter?: string; signal?: AbortSignal },
): Promise<string> {
  checkRange(options);
  const out = join(dir, options.name ?? 'sound.f32');
  try {
    await run(
      BIN.ffmpeg,
      [
        ...INPUT,
        ...rangeArgs(options),
        '-i',
        `file:${file}`,
        '-vn',
        ...(options.filter ? ['-af', options.filter] : []),
        '-ac',
        '1',
        '-ar',
        String(options.rate),
        '-f',
        'f32le',
        '-y',
        `file:${out}`,
      ],
      { timeoutMs: LONG_MS, ...(options.signal ? { signal: options.signal } : {}) },
    );
  } catch (error) {
    if (isNoStream(error)) throw noAudio(options, 'it has no audio stream');
    throw error;
  }
  // FFmpeg succeeds with nothing written when the range starts past the end of the sound.
  const bytes = await stat(out).then(
    (s) => s.size,
    () => 0,
  );
  if (bytes < 4) throw noAudio(options, 'no samples there (past the end, or no audio)');
  return out;
}

async function worker(args: string[], options: Common): Promise<unknown> {
  const { stdout } = await run(process.execPath, [WORKER, ...args], {
    heavy: true,
    timeoutMs: LONG_MS,
    ...(options.signal ? { signal: options.signal } : {}),
    onLine: (line) => {
      const m = /^progress ([\d.]+)/.exec(line);
      if (m) options.onProgress?.(Number(m[1]));
    },
  });
  return JSON.parse(stdout);
}

export interface SpeechProbabilities {
  model: string;
  /** Seconds each probability covers; the first starts at start_seconds. */
  frame_seconds: number;
  start_seconds: number;
  probabilities: number[];
}

/** Silero VAD: the probability of speech every 32 ms, over a range of the file. */
export async function speechProbabilities(
  file: string,
  options: Range & Common = {},
): Promise<SpeechProbabilities> {
  const model = await modelPath('vad');
  const dir = await mkdtemp(join(tmpdir(), 'cf-vad-'));
  try {
    const sound = await extractSound(file, dir, {
      ...options,
      rate: 16_000,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const out = (await worker(['vad', model, sound], options)) as {
      frame_seconds: number;
      probabilities: number[];
    };
    return { model: SPEECH_MODELS.vad.name, start_seconds: options.from ?? 0, ...out };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Spans where the speech probability is at least `min`, in seconds. A span covers whole frames,
 * from the first frame at or above `min` to the end of the last.
 */
export function speechSpans(
  p: Pick<SpeechProbabilities, 'frame_seconds' | 'start_seconds' | 'probabilities'>,
  min: number,
): Array<{ start_seconds: number; end_seconds: number }> {
  const spans: Array<{ start_seconds: number; end_seconds: number }> = [];
  const at = (i: number) => Math.round((p.start_seconds + i * p.frame_seconds) * 1000) / 1000;
  let open = -1;
  p.probabilities.forEach((v, i) => {
    if (v >= min && open < 0) open = i;
    if (v < min && open >= 0) {
      spans.push({ start_seconds: at(open), end_seconds: at(i) });
      open = -1;
    }
  });
  if (open >= 0) spans.push({ start_seconds: at(open), end_seconds: at(p.probabilities.length) });
  return spans;
}

export interface AlignedWord extends TranscriptWord {
  /** 0–1: how clearly the word's letters were heard at start–end; null when not aligned. */
  timing_confidence: number | null;
}

/**
 * Moves each word's start and end to where its letters sound (wav2vec2 CTC forced alignment).
 * Words with no letters to align (digits, symbols) keep their times, fitted between their
 * aligned neighbours. Every time is clamped to [0, duration].
 */
export async function alignTranscriptWords(
  file: string,
  words: TranscriptWord[],
  options: Common & { duration?: number },
): Promise<AlignedWord[]> {
  const model = await modelPath('align');
  const dir = await mkdtemp(join(tmpdir(), 'cf-align-'));
  try {
    const sound = await extractSound(file, dir, {
      rate: 16_000,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const list = join(dir, 'words.json');
    await writeFile(
      list,
      JSON.stringify(
        words.map((w) => ({ text: w.text, start: w.start_seconds, end: w.end_seconds })),
      ),
    );
    const out = (await worker(['align', model, sound, list], options)) as {
      duration: number;
      words: Array<{ start: number; end: number; score: number } | null>;
    };
    return fitWords(words, out.words, options.duration ?? out.duration);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Aligned times where there are some; the rest fitted between aligned neighbours; clamped. */
export function fitWords(
  words: TranscriptWord[],
  timed: Array<{ start: number; end: number; score: number } | null>,
  duration: number,
): AlignedWord[] {
  const clamp = (t: number) => Math.min(duration, Math.max(0, t));
  const out: AlignedWord[] = words.map((w, i) => {
    const t = timed[i];
    return t
      ? {
          ...w,
          start_seconds: clamp(t.start),
          end_seconds: clamp(Math.max(t.start, t.end)),
          timing_confidence: t.score,
        }
      : {
          ...w,
          start_seconds: clamp(w.start_seconds),
          end_seconds: clamp(w.end_seconds),
          timing_confidence: null,
        };
  });
  // Unaligned words sit between the words around them, in order.
  for (let i = 0; i < out.length; i++) {
    const w = out[i] as AlignedWord;
    if (w.timing_confidence !== null) continue;
    const lo = i > 0 ? (out[i - 1] as AlignedWord).end_seconds : 0;
    let hi = duration;
    for (let k = i + 1; k < out.length; k++) {
      const next = out[k] as AlignedWord;
      if (next.timing_confidence !== null) {
        hi = next.start_seconds;
        break;
      }
    }
    const start = Math.min(Math.max(w.start_seconds, lo), hi);
    out[i] = {
      ...w,
      start_seconds: start,
      end_seconds: Math.min(Math.max(w.end_seconds, start), hi),
    };
  }
  return out;
}

export interface LoudnessFacts {
  /** EBU R128 integrated loudness, LUFS; null below its -70 LUFS gate. */
  integrated_lufs: number | null;
  /** True peak, dBTP; null when silent. */
  true_peak_dbtp: number | null;
  /** EBU R128 loudness range, LU. */
  loudness_range_lu: number | null;
  /** RMS level over the whole stretch, dBFS. */
  rms_dbfs: number | null;
  /** Quietest short window's level, dBFS (astats noise floor): the room or hiss under speech. */
  noise_floor_dbfs: number | null;
  /** Each channel's own levels, in stream order (1 is left in stereo). */
  channels: ChannelLevels[];
}

export interface ChannelLevels {
  channel: number;
  rms_dbfs: number | null;
  peak_dbfs: number | null;
  noise_floor_dbfs: number | null;
}

const num = (s: string | undefined) => {
  const n = Number(s);
  return s !== undefined && Number.isFinite(n) ? n : null;
};

/** Loudness facts of a file's sound over a range. */
export async function measureLoudness(
  file: string,
  options: Range & { signal?: AbortSignal } = {},
): Promise<LoudnessFacts> {
  checkRange(options);
  let stderr: string;
  try {
    ({ stderr } = await run(
      BIN.ffmpeg,
      [
        ...INPUT,
        ...rangeArgs(options),
        '-i',
        `file:${file}`,
        '-vn',
        '-af',
        `ebur128=peak=true:framelog=quiet,astats=${LOUDNESS_STATS}`,
        '-f',
        'null',
        '-',
      ],
      { timeoutMs: LONG_MS, ...(options.signal ? { signal: options.signal } : {}) },
    ));
  } catch (error) {
    if (isNoStream(error)) throw noAudio(options, 'it has no audio stream');
    throw error;
  }
  const overall = stderr.slice(stderr.lastIndexOf('Overall'));
  const samples = Number(/Number of samples:\s*(\d+)/.exec(overall)?.[1] ?? 0);
  if (!stderr.includes('Overall') || !samples) {
    throw noAudio(options, 'no samples there (past the end, or no audio)');
  }
  return parseLoudness(stderr);
}

/** astats measures: each channel's levels, then the whole. */
export const LOUDNESS_STATS =
  'measure_perchannel=RMS_level+Peak_level+Noise_floor:measure_overall=RMS_level+Noise_floor+Number_of_samples';

/** Each channel's levels from astats' per-channel lines (-inf, silence, is null). */
export function parseChannelLevels(stderr: string): ChannelLevels[] {
  const end = stderr.lastIndexOf('Overall');
  const head = end < 0 ? stderr : stderr.slice(0, end);
  // Only the last run's channels: astats prints its blocks once, at the end.
  const blocks = head.split(/\] Channel: (\d+)\s*\n/);
  const out = new Map<number, ChannelLevels>();
  for (let i = 1; i + 1 < blocks.length; i += 2) {
    const body = blocks[i + 1] ?? '';
    const channel = Number(blocks[i]);
    out.set(channel, {
      channel,
      rms_dbfs: num(/RMS level dB:\s*(-?[\d.]+)/.exec(body)?.[1]),
      peak_dbfs: num(/Peak level dB:\s*(-?[\d.]+)/.exec(body)?.[1]),
      noise_floor_dbfs: num(/Noise floor dB:\s*(-?[\d.]+)/.exec(body)?.[1]),
    });
  }
  return [...out.values()].sort((a, b) => a.channel - b.channel);
}

/** Reads ebur128's summary and astats' overall and per-channel lines. */
export function parseLoudness(stderr: string): LoudnessFacts {
  const summary = stderr.slice(stderr.lastIndexOf('Summary:'));
  const lufs = num(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1]);
  const overall = stderr.slice(stderr.lastIndexOf('Overall'));
  const rms = num(/RMS level dB:\s*(-?[\d.]+)/.exec(overall)?.[1]);
  const floor = num(/Noise floor dB:\s*(-?[\d.]+)/.exec(overall)?.[1]);
  return {
    integrated_lufs: lufs !== null && lufs > -70 ? lufs : null,
    true_peak_dbtp: num(/Peak:\s+(-?[\d.]+) dBFS/.exec(summary)?.[1]),
    loudness_range_lu: num(/LRA:\s+(-?[\d.]+) LU/.exec(summary)?.[1]),
    rms_dbfs: rms,
    noise_floor_dbfs: floor,
    channels: parseChannelLevels(stderr),
  };
}

/** Sample rate the offset is measured at: fine enough for a fraction of a frame. */
const OFFSET_RATE = 8000;
/** And when a known sound is looked for under a louder one: its high end is where it stands clear. */
const OFFSET_RATE_WHITENED = 24_000;

/**
 * B's sync offset against A by cross-correlation of their sound (each over its own range),
 * searching up to `maxSeconds` either way.
 *
 * `whiten` is for a known sound (A) under something louder in a recording (B), such as a loop
 * played in a room with a voice on top: both are divided by the recording's spectrum first, so
 * what is loud in it does not decide the match. Measured on a take over a laptop's speakers (hats and snare,
 * the room 30 dB over them below 1 kHz): the speech band put the loop 1.97 s from where it was,
 * strength 0.01; whitened, at 24 kHz, it was found to the sample at strength 0.07, with the wrong
 * loop at 0.003 and faint noise at 0.014. The same take through a microphone that stops at 8 kHz
 * is found too (0.04). A quiet kick drum in the same room was found by neither.
 */
export async function soundOffset(
  a: { file: string } & Range,
  b: { file: string } & Range,
  options: Common & { maxSeconds: number; whiten?: boolean },
): Promise<Offset> {
  const dir = await mkdtemp(join(tmpdir(), 'cf-offset-'));
  try {
    const rate = options.whiten ? OFFSET_RATE_WHITENED : OFFSET_RATE;
    // Rumble and hiss carry no timing; speech and transients do.
    const filter = options.whiten ? 'highpass=f=100' : 'highpass=f=100,lowpass=f=3500';
    const sig = options.signal ? { signal: options.signal } : {};
    const fa = await extractSound(a.file, dir, {
      ...a,
      rate,
      name: 'a.f32',
      filter,
      ...sig,
    });
    const fb = await extractSound(b.file, dir, {
      ...b,
      rate,
      name: 'b.f32',
      filter,
      ...sig,
    });
    const out = (await worker(
      [
        'offset',
        fa,
        fb,
        String(rate),
        String(options.maxSeconds),
        ...(options.whiten ? ['whiten'] : []),
      ],
      options,
    )) as Offset | { silent: 'a' | 'b' } | null;
    if (out && 'silent' in out) {
      throw noAudio(out.silent === 'a' ? a : b, 'it is silent (every sample is zero)');
    }
    if (!out) {
      throw new CfError(
        'bad_request',
        `${a.label ?? 'a'} and ${b.label ?? 'b'} can't overlap by half of the shorter sound within ${options.maxSeconds} s`,
        {
          hint: 'Raise max_offset_seconds, or give ranges that cover the same moment in both',
        },
      );
    }
    // Back to each file's own clock: the ranges' starts.
    const shift = (a.from ?? 0) - (b.from ?? 0);
    const r = (x: number) => Math.round(x * 1e4) / 1e4;
    return {
      ...out,
      offset_seconds: r(out.offset_seconds + shift),
      next_best: out.next_best
        ? { ...out.next_best, offset_seconds: r(out.next_best.offset_seconds + shift) }
        : null,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
