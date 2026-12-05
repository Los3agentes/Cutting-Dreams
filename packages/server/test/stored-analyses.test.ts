import { describe, expect, it } from 'vitest';
import { call, connect, ok, testRuntime } from './helpers.ts';

// Analyses stored before every time key carried its unit (start, end, from, until, time) read
// back with today's names, so media analysed the day before a release still pages and edits.

describe('analyses stored before seconds in every key', () => {
  it('come back from media.get with today’s names', async () => {
    const { runtime } = await testRuntime();
    const client = await connect(runtime, 'old');
    const record = await runtime.media.create('old', { path: '/media/talk.mp4' }, 'talk.mp4');
    const id = record.media_id;
    const save = (kind: Parameters<typeof runtime.media.saveAnalysis>[2], value: unknown) =>
      runtime.media.saveAnalysis('old', id, kind, value);
    await save('transcript', {
      model: 'tiny',
      language: 'en',
      text: 'hi there',
      from: 0,
      until: null,
      words: [
        { text: 'hi', start: 1, end: 1.4, confidence: 0.9 },
        { text: 'there', start: 1.5, end: 2, confidence: 0.9 },
      ],
    });
    await save('beats', {
      bpm: 120,
      beats: [0.5, 1],
      downbeats: [0.5],
      bar_candidates: [{ beats_in_bar: 4, beat: 0, seconds: 0.5, accent: 1 }],
    });
    await save('speakers', {
      model: 'm',
      speakers_asked: null,
      cluster_threshold: 0.7,
      speakers: 1,
      turns: [{ start: 1, end: 2, speaker: 0, confidence: null }],
    });
    await save('speech', { model: 'vad', frame_seconds: 0.5, from: 0, probabilities: [0.1, 0.9] });
    await save('faces', { rate: 5, frames: [{ time: 1, faces: [] }] });
    await save('voice', {
      method: 'yin',
      frame_seconds: 0.1,
      from: 0,
      summary: {
        seconds: 2,
        voiced_seconds: 1,
        pitch_hz: null,
        pitch_range_semitones: null,
        level_db: { rms: null, p10: null, p90: null },
        words: null,
        words_per_second: null,
      },
      frames: [{ time: 1, pitch_hz: null, voiced: 0, level_db: null }],
    });
    await save('picture', {
      method: 'ffmpeg-signalstats',
      from: 0,
      columns: { time: [1], yavg: [16] },
    });

    const got = await ok<Record<string, Record<string, unknown>>>(client, 'media.get', {
      media_id: id,
      include: ['transcript', 'beats', 'speakers', 'speech', 'faces', 'voice', 'picture'],
      start_seconds: 0.9,
      end_seconds: 1.8,
    });
    expect(got.transcript).toMatchObject({
      start_seconds: 0,
      end_seconds: null,
      words: [
        { text: 'hi', start_seconds: 1, end_seconds: 1.4 },
        { text: 'there', start_seconds: 1.5, end_seconds: 2 },
      ],
    });
    expect(got.beats).toMatchObject({
      beat_seconds: [1],
      bar_candidates: [{ at_seconds: 0.5 }],
    });
    expect(got.speakers).toMatchObject({ turns: [{ start_seconds: 1, end_seconds: 2 }] });
    expect(got.speech).toMatchObject({ start_seconds: 0.5, probabilities: [0.9] });
    expect(got.faces).toMatchObject({ frames: [{ at_seconds: 1 }] });
    expect(got.voice).toMatchObject({
      start_seconds: 0,
      summary: { duration_seconds: 2 },
      frames: [{ at_seconds: 1 }],
    });
    expect(got.picture).toMatchObject({ start_seconds: 0, columns: { at_seconds: [1] } });
    // No old time key survives in any analysis (origin.from is where it came from, not a time).
    const { origin: _origin, ...analyses } = got;
    expect(JSON.stringify(analyses)).not.toMatch(/"(start|end|from|until|time|downbeats)":/);
  });

  it('refuses the old window names, naming the new ones', async () => {
    const { runtime } = await testRuntime();
    const client = await connect(runtime, 'old');
    const record = await runtime.media.create('old', { path: '/media/talk.mp4' }, 'talk.mp4');
    const res = await call(client, 'media.get', {
      media_id: record.media_id,
      include: ['transcript'],
      from_seconds: 1,
      to_seconds: 2,
    });
    expect(res.isError).toBe(true);
    expect(String(res.structured.message)).toMatch(/from_seconds.*to_seconds/);
    expect(String(res.structured.hint)).toMatch(/start_seconds.*end_seconds/);
  });
});
