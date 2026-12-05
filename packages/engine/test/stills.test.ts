import { execFile } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { pictureSeconds } from '../src/media.ts';
import { probe } from '../src/probe.ts';
import { mediaStills } from '../src/render.ts';

// Stills at the tail of a file whose sound runs on after its picture ends, as most downloaded
// video does: the picture's length is the video stream's, and a time inside the last frame
// shows that frame. FFmpeg only.

const exec = promisify(execFile);
const ffmpeg = await exec('ffmpeg', ['-version']).then(
  () => true,
  () => false,
);
if (!ffmpeg && process.env.CUTTINGFLOOR_REQUIRE_ENGINES) {
  throw new Error('CUTTINGFLOOR_REQUIRE_ENGINES is set but ffmpeg is missing');
}

describe.skipIf(!ffmpeg)('stills at the end of the picture', () => {
  it('samples up to the picture, and shows the last frame for a time inside it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cf-stills-test-'));
    const file = join(dir, 'tail.mp4');
    // 2 s of picture at 10 fps (the last frame starts at 1.9 s) under 2.5 s of sound.
    await exec('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=160x90:rate=10:duration=2',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2.5',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      file,
    ]);
    const p = await probe(file);
    expect(p.duration).toBeGreaterThan(2.4);
    expect(pictureSeconds(p)).toBeCloseTo(2, 1);

    const size = { width: 160, height: 90 };
    const options = { longEdge: 160, minEdge: 90 };
    const [last, tail] = await mediaStills(file, size, [1.9, 1.95], options);
    expect(tail?.length).toBeGreaterThan(0);
    expect(tail?.equals(last as Buffer)).toBe(true);
    await expect(mediaStills(file, size, [9], options)).rejects.toThrow(/No picture at 9 s/);
  });
});
