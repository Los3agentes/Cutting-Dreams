import { frameAt, frameSeconds } from '@cuttingfloor/core';
import type { Runtime } from '@cuttingfloor/server';
import { describe, expect, it } from 'vitest';
import { call, connect, ok, testRuntime } from './helpers.ts';

// Times in the tools are seconds: timeline seconds, or media seconds for a source, landing on the
// nearest frame of the sequence. A file's own frame rate never enters into it, so a time a fact
// tool gives (media.seek's peak_seconds) goes into an edit as it is.

const NTSC_FILM = { num: 24000, den: 1001 };
const NTSC = { num: 30000, den: 1001 };
const NTSC_60 = { num: 60000, den: 1001 };

/** A 59.94 fps video with sound, as an import leaves one. */
async function seed(runtime: Runtime, owner: string, seconds: number) {
  const record = await runtime.media.create(owner, { upload: `u_${'b'.repeat(26)}` }, 'game.mov');
  record.status = 'ready';
  record.probe = {
    format: 'mov',
    kind: 'video',
    duration: seconds,
    video: {
      codec: 'h264',
      width: 1920,
      height: 1080,
      fps: NTSC_60,
      vfr: false,
      rotation: 0,
      transfer: null,
      primaries: null,
      pix_fmt: 'yuv420p',
      frames: Math.round((seconds * NTSC_60.num) / NTSC_60.den),
    },
    audio: { codec: 'aac', sample_rate: 48_000, channels: 2 },
  };
  await runtime.media.save(owner, record);
  return record.media_id;
}

type Clip = {
  id: string;
  start_seconds: number;
  end_seconds: number;
  source_in_seconds: number;
  source_out_seconds: number;
};
type View = { tracks: Array<{ id: string; clips: Clip[] }>; duration_seconds: number };

describe('times in seconds', () => {
  it('puts a 59.94 fps file at the media second media.seek gives, in a 30 fps timeline', async () => {
    const { runtime } = await testRuntime();
    const client = await connect(runtime, 'sports');
    const media = await seed(runtime, 'sports', 1040.045);
    const { timeline_id } = await ok<{ timeline_id: string }>(client, 'timeline.create', {
      sequence: { width: 1280, height: 720, fps: { num: 30, den: 1 } },
    });
    const added = await ok<{ timeline_id: string; clip_id: string }>(client, 'clip.add', {
      timeline_id,
      track_id: 't1',
      media_id: media,
      source_in_seconds: 392,
      source_out_seconds: 396.2,
      preview: 'none',
    });
    // 450 s, as media.seek's peak_seconds would give it for this file.
    const replaced = await ok<{ timeline_id: string }>(client, 'clip.replace', {
      timeline_id: added.timeline_id,
      clip_id: added.clip_id,
      media_id: media,
      source_in_seconds: 450,
      preview: 'none',
    });
    const view = await ok<View>(client, 'timeline.get', { timeline_id: replaced.timeline_id });
    expect(view.tracks[0]?.clips[0]).toMatchObject({
      start_seconds: 0,
      end_seconds: 4.2,
      source_in_seconds: 450,
      source_out_seconds: 454.2,
    });
    // A time past the file's end is refused with the asked time and the end, in seconds.
    const past = await call(client, 'clip.replace', {
      timeline_id: added.timeline_id,
      clip_id: added.clip_id,
      media_id: media,
      source_in_seconds: 1234,
      preview: 'none',
    });
    expect(past.isError).toBe(true);
    expect(past.structured.message).toMatch(
      /would play its media from 1234 s to 1238.2 s, past its end at 1040.045 s/,
    );
    expect(past.structured.detail).toMatchObject({
      source_in_seconds: 1234,
      media_duration_seconds: 1040.045,
    });
  });

  it('refuses a frame key an older tool list sends, rather than running on the default', async () => {
    const { runtime } = await testRuntime();
    const client = await connect(runtime, 'sports');
    const media = await seed(runtime, 'sports', 60);
    const { timeline_id } = await ok<{ timeline_id: string }>(client, 'timeline.create', {
      sequence: { width: 1280, height: 720, fps: { num: 30, den: 1 } },
    });
    const added = await ok<{ timeline_id: string; clip_id: string }>(client, 'clip.add', {
      timeline_id,
      track_id: 't1',
      media_id: media,
      source_in_seconds: 0,
      source_out_seconds: 2,
      preview: 'none',
    });
    const old = await call(client, 'clip.replace', {
      timeline_id: added.timeline_id,
      clip_id: added.clip_id,
      media_id: media,
      source_in: 300,
    });
    expect(old.isError).toBe(true);
    expect(old.structured).toMatchObject({
      code: 'bad_request',
      message: 'clip.replace takes no source_in',
    });
    expect(old.structured.hint).toContain('source_in_seconds');
    // The same in edit.batch, where each op's arguments are checked too. A span wrapped in an
    // object, as the thread's agent wrote it, is refused with the flat keys named.
    const batch = await call(client, 'edit.batch', {
      timeline_id: added.timeline_id,
      ops: [
        {
          tool: 'clip.add',
          args: {
            track_id: 't1',
            media_id: media,
            source: { source_in_seconds: 0, source_out_seconds: 2 },
          },
        },
      ],
    });
    expect(batch.structured).toMatchObject({
      code: 'bad_request',
      message: 'ops[0] (clip.add): clip.add takes no source',
    });
    expect(batch.structured.hint).toContain('source_in_seconds');
    expect(batch.structured.hint).toContain('source_out_seconds');
    const half = await call(client, 'clip.add', {
      timeline_id: added.timeline_id,
      track_id: 't1',
      media_id: media,
      source_in_seconds: 3,
    });
    expect(half.structured).toMatchObject({
      code: 'bad_request',
      message: 'source_in_seconds and source_out_seconds go together',
    });
  });

  it('gives times that land on the same frame when sent back, at NTSC rates', async () => {
    for (const fps of [NTSC_FILM, NTSC, NTSC_60]) {
      for (let n = 0; n < 200_000; n += 7) expect(frameAt(frameSeconds(n, fps), fps)).toBe(n);
    }
    const { runtime } = await testRuntime();
    const client = await connect(runtime, 'sports');
    const media = await seed(runtime, 'sports', 600);
    for (const fps of [NTSC_FILM, NTSC, NTSC_60]) {
      const { timeline_id } = await ok<{ timeline_id: string }>(client, 'timeline.create', {
        sequence: { width: 1280, height: 720, fps },
      });
      let id = (
        await ok<{ timeline_id: string }>(client, 'clip.add', {
          timeline_id,
          track_id: 't1',
          media_id: media,
          at_seconds: 12.3456,
          source_in_seconds: 101.2345,
          source_out_seconds: 133.3333,
          preview: 'none',
        })
      ).timeline_id;
      const first = await ok<View>(client, 'timeline.get', { timeline_id: id });
      const clip = first.tracks[0]?.clips[0] as Clip;
      // Each edit sends back what timeline.get gave; nothing moves.
      id = (
        await ok<{ timeline_id: string }>(client, 'clip.move', {
          timeline_id: id,
          clip_id: clip.id,
          to_seconds: clip.start_seconds,
          preview: 'none',
        })
      ).timeline_id;
      id = (
        await ok<{ timeline_id: string }>(client, 'clip.trim', {
          timeline_id: id,
          clip_id: clip.id,
          edge: 'end',
          to_seconds: clip.end_seconds,
          preview: 'none',
        })
      ).timeline_id;
      const again = await ok<View>(client, 'timeline.get', { timeline_id: id });
      expect(again.tracks[0]?.clips[0]).toEqual(clip);
      // timeline.load of the view rebuilds the same timeline.
      const loaded = await ok<{ timeline_id: string }>(client, 'timeline.load', {
        timeline: first,
      });
      const reloaded = await ok<View>(client, 'timeline.get', { timeline_id: loaded.timeline_id });
      expect(reloaded.tracks).toEqual(first.tracks);
    }
  });
});
