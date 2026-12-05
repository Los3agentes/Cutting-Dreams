import { CfError } from '@cuttingfloor/schema';
import { BIN, KILL_SETTLE_MS, killTree, spawnEngine } from './exec.ts';

// Tempo and beats for media.analyze: an onset envelope from spectral flux, a tempo from its
// autocorrelation (weighted towards 120 BPM), and beat times by dynamic programming (Ellis,
// "Beat tracking by dynamic programming", 2007). All deterministic, all in this process.

export const BEATS_RATE = 22_050;
const RATE = BEATS_RATE;
const FRAME = 1024;
const HOP = 512;
const FPS = RATE / HOP;
const MAX_SECONDS = 30 * 60;

export interface Beats {
  bpm: number;
  /** Beat times in media seconds. */
  beat_seconds: number[];
  /** Every fourth beat from the strongest phase: likely bar starts. */
  downbeat_seconds: number[];
  /** Per beat, in order: the onset strength there, as a share of the strongest onset (0–1). */
  strengths: number[];
  /** Every tempo the onsets repeat at (a peak of the tempo strength), strongest first, 0–1. */
  tempo_candidates: Array<{ bpm: number; strength: number }>;
  /** 60 over the slope of a straight line through the beat times: the tempo they keep. */
  fitted_bpm: number | null;
  /** For bars of 2 to 7 beats, each beat a bar could start on and the accent behind it. */
  bar_candidates: Array<{
    beats_in_bar: number;
    beat: number;
    at_seconds: number;
    accent: number;
  }>;
}

/** Mono samples at 22.05 kHz. */
function decode(file: string, signal?: AbortSignal): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const ff = spawnEngine(
      BIN.ffmpeg,
      [
        '-hide_banner',
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-i',
        `file:${file}`,
        '-vn',
        '-ac',
        '1',
        '-ar',
        String(RATE),
        '-t',
        String(MAX_SECONDS),
        '-f',
        'f32le',
        '-',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const chunks: Buffer[] = [];
    let err = '';
    ff.stdout.on('data', (d: Buffer) => chunks.push(d));
    ff.stderr.on('data', (d: Buffer) => {
      err = (err + d.toString()).slice(-1000);
    });
    const kill = () => {
      killTree(ff);
      setTimeout(() => reject(new CfError('cancelled', 'Cancelled')), KILL_SETTLE_MS).unref();
    };
    signal?.addEventListener('abort', kill, { once: true });
    ff.on('close', (code) => {
      signal?.removeEventListener('abort', kill);
      if (signal?.aborted) return reject(new CfError('cancelled', 'Cancelled'));
      if (code !== 0)
        return reject(
          new CfError('engine_error', 'Could not read the sound', { detail: { stderr: err } }),
        );
      const buf = Buffer.concat(chunks);
      resolve(new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4)));
    });
  });
}

/** In-place radix-2 FFT on interleaved re/im of length 2n. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j] as number, re[i] as number];
      [im[i], im[j]] = [im[j] as number, im[i] as number];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const xr = (re[b] as number) * cr - (im[b] as number) * ci;
        const xi = (re[b] as number) * ci + (im[b] as number) * cr;
        re[b] = (re[a] as number) - xr;
        im[b] = (im[a] as number) - xi;
        re[a] = (re[a] as number) + xr;
        im[a] = (im[a] as number) + xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

/** Onset strength per hop: half-wave rectified change in log magnitude, summed over bins. */
export function onsetEnvelope(samples: Float32Array): Float64Array {
  const frames = Math.max(0, Math.floor((samples.length - FRAME) / HOP) + 1);
  const env = new Float64Array(frames);
  const window = new Float64Array(FRAME).map(
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME),
  );
  let prev = new Float64Array(FRAME / 2);
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < FRAME; i++) {
      re[i] = (samples[f * HOP + i] ?? 0) * (window[i] as number);
      im[i] = 0;
    }
    fft(re, im);
    const mag = new Float64Array(FRAME / 2);
    let flux = 0;
    for (let k = 0; k < FRAME / 2; k++) {
      mag[k] = Math.log1p(100 * Math.hypot(re[k] as number, im[k] as number));
      const d = (mag[k] as number) - (prev[k] as number);
      if (d > 0) flux += d;
    }
    env[f] = f ? flux : 0;
    prev = mag;
  }
  // Remove the slow trend so steady loudness doesn't read as onsets.
  const out = new Float64Array(frames);
  const half = Math.round(FPS);
  let sum = 0;
  for (let f = 0; f < frames; f++) {
    sum += env[f] as number;
    if (f >= 2 * half) sum -= env[f - 2 * half] as number;
    const mean = sum / Math.min(f + 1, 2 * half);
    out[f] = Math.max(0, (env[f] as number) - mean);
  }
  return out;
}

/** Autocorrelation at a fractional lag, linearly interpolated. */
function correlation(env: Float64Array, lag: number): number {
  let acc = 0;
  for (let f = Math.ceil(lag); f < env.length; f++) {
    const g = f - lag;
    const i = Math.floor(g);
    const t = g - i;
    acc += (env[f] as number) * ((env[i] as number) * (1 - t) + (env[i + 1] ?? 0) * t);
  }
  return acc;
}

/**
 * Tempo in BPM: a comb over the onset envelope's autocorrelation at 1–4 beat periods (sharper
 * than one lag), weighted towards 120 BPM, searched coarsely then refined to 0.1 BPM.
 */
/** The onset envelope's comb strength at a tempo: autocorrelation at 1–4 beat periods. */
function combStrength(env: Float64Array, bpm: number): number {
  const lag = (60 * FPS) / bpm;
  let comb = 0;
  for (let k = 1; k <= 4; k++) comb += correlation(env, k * lag) / k;
  return comb;
}

export function estimateTempo(env: Float64Array): number {
  const strength = (bpm: number) =>
    combStrength(env, bpm) * Math.exp(-0.5 * Math.log2(bpm / 120) ** 2);
  let best = 120;
  let score = -Infinity;
  for (let bpm = 60; bpm <= 200; bpm += 1) {
    const s = strength(bpm);
    if (s > score) {
      score = s;
      best = bpm;
    }
  }
  for (let bpm = best - 1; bpm <= best + 1; bpm += 0.1) {
    const s = strength(bpm);
    if (s > score) {
      score = s;
      best = bpm;
    }
  }
  return Math.round(best * 10) / 10;
}

/** Tempos searched for candidates, BPM. */
const CANDIDATE_BPM = { from: 30, to: 300 } as const;

/**
 * Every tempo from 30 to 300 BPM where the comb strength peaks, with no lean towards any tempo,
 * refined to 0.1 BPM, strongest first, each as a share of the strongest (half and double time
 * show as their own peaks).
 */
export function tempoCandidates(env: Float64Array): Array<{ bpm: number; strength: number }> {
  const scan: number[] = [];
  for (let bpm = CANDIDATE_BPM.from; bpm <= CANDIDATE_BPM.to; bpm += 1) {
    scan.push(combStrength(env, bpm));
  }
  const peaks: Array<{ bpm: number; strength: number }> = [];
  for (let i = 1; i + 1 < scan.length; i++) {
    const s = scan[i] as number;
    if (s <= 0 || s < (scan[i - 1] as number) || s <= (scan[i + 1] as number)) continue;
    let best = CANDIDATE_BPM.from + i;
    let top = s;
    for (let bpm = best - 1; bpm <= best + 1 + 1e-9; bpm += 0.1) {
      const v = combStrength(env, bpm);
      if (v > top) {
        top = v;
        best = bpm;
      }
    }
    peaks.push({ bpm: Math.round(best * 10) / 10, strength: top });
  }
  const max = Math.max(0, ...peaks.map((p) => p.strength));
  return peaks
    .map((p) => ({ bpm: p.bpm, strength: max ? Math.round((p.strength / max) * 1000) / 1000 : 0 }))
    .sort((a, b) => b.strength - a.strength || a.bpm - b.bpm);
}

/** 60 over the least-squares slope of beat time against beat number; null under 2 beats. */
export function fittedBpm(beats: number[]): number | null {
  const n = beats.length;
  if (n < 2) return null;
  const mi = (n - 1) / 2;
  const mt = beats.reduce((s, t) => s + t, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - mi) * ((beats[i] as number) - mt);
    den += (i - mi) ** 2;
  }
  const slope = num / den;
  return slope > 0 ? Math.round((60 / slope) * 100) / 100 : null;
}

/** Bar lengths, in beats, that bar candidates are given for. */
const BAR_BEATS = [2, 3, 4, 5, 6, 7] as const;

/**
 * For each bar length from 2 to 7 beats, each of its first beats a bar could start on (beat
 * number and time), with the accent: the mean onset strength of every beat at that place in
 * the bar (a share of the strongest onset, as strengths).
 */
export function barCandidates(beats: number[], strengths: number[]): Beats['bar_candidates'] {
  const out: Beats['bar_candidates'] = [];
  for (const n of BAR_BEATS) {
    if (beats.length < n) continue;
    for (let p = 0; p < n; p++) {
      let sum = 0;
      let count = 0;
      for (let i = p; i < strengths.length; i += n) {
        sum += strengths[i] as number;
        count += 1;
      }
      out.push({
        beats_in_bar: n,
        beat: p,
        at_seconds: beats[p] as number,
        accent: count ? Math.round((sum / count) * 1000) / 1000 : 0,
      });
    }
  }
  return out;
}

/** Beat frames by dynamic programming: strong onsets, spaced close to the period. */
export function trackBeats(env: Float64Array, bpm: number): number[] {
  const period = (60 * FPS) / bpm;
  const n = env.length;
  if (!n) return [];
  const std = Math.max(1, period / 32);
  const local = new Float64Array(n);
  for (let f = 0; f < n; f++) {
    let s = 0;
    for (let k = -Math.ceil(3 * std); k <= Math.ceil(3 * std); k++) {
      s += (env[f + k] ?? 0) * Math.exp(-0.5 * (k / std) ** 2);
    }
    local[f] = s;
  }
  const max = Math.max(...local) || 1;
  for (let f = 0; f < n; f++) local[f] = (local[f] as number) / max;
  const score = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  const tight = 100;
  for (let f = 0; f < n; f++) {
    let best = 0;
    let from = -1;
    for (let p = Math.max(0, Math.round(f - 2 * period)); p <= f - Math.round(period / 2); p++) {
      const s = (score[p] as number) - tight * Math.log((f - p) / period) ** 2;
      if (s > best) {
        best = s;
        from = p;
      }
    }
    score[f] = (local[f] as number) + best;
    back[f] = from;
  }
  // Finish on the best score in the last period, then walk back.
  let end = n - 1;
  for (let f = Math.max(0, n - Math.round(period)); f < n; f++)
    if ((score[f] as number) > (score[end] as number)) end = f;
  const beats: number[] = [];
  for (let f = end; f >= 0; f = back[f] as number) beats.unshift(f);
  return beats;
}

/** Tempo and beats of a media file's sound. */
export async function analyseBeats(file: string, signal?: AbortSignal): Promise<Beats> {
  return beatsOf(await decode(file, signal));
}

/** Tempo and beats of mono samples at 22.05 kHz. */
export function beatsOf(samples: Float32Array): Beats {
  if (samples.length < FRAME * 4) {
    throw new CfError('bad_request', 'The sound is too short to find a beat in');
  }
  const env = onsetEnvelope(samples);
  const bpm = estimateTempo(env);
  const frames = trackBeats(env, bpm);
  const beats = frames.map((f) => Math.round(((f * HOP + FRAME / 2) / RATE) * 1000) / 1000);
  // Downbeats: the phase (of four) whose beats carry the most onset energy.
  let phase = 0;
  let strongest = -1;
  for (let p = 0; p < 4; p++) {
    const e = frames.filter((_, i) => i % 4 === p).reduce((s, f) => s + (env[f] ?? 0), 0);
    if (e > strongest) {
      strongest = e;
      phase = p;
    }
  }
  // Each beat's onset strength (the strongest onset within two hops, about 46 ms, of the beat),
  // on one scale for the whole sound: the strongest onset anywhere is 1.
  let peak = 0;
  for (const v of env) if (v > peak) peak = v;
  const near = (f: number) => {
    let m = 0;
    for (let k = f - 2; k <= f + 2; k++) m = Math.max(m, env[k] ?? 0);
    return m;
  };
  const strengths = frames.map((f) => (peak ? Math.round((near(f) / peak) * 1000) / 1000 : 0));
  return {
    bpm: Math.round(bpm * 10) / 10,
    beat_seconds: beats,
    downbeat_seconds: beats.filter((_, i) => i % 4 === phase),
    strengths,
    tempo_candidates: tempoCandidates(env),
    fitted_bpm: fittedBpm(beats),
    bar_candidates: barCandidates(beats, strengths),
  };
}
