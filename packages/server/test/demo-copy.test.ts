// A demo clip is kept imported and analysed on the demo account; any other account's import of
// the same file shares that copy, analyses included, so a signed-in visitor's demo starts as fast
// as a guest's. Skips on hosts without FFmpeg; the Docker test target runs it.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Client } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, ok, settled, type TestEnv, testRuntime } from './helpers.ts';

const exec = promisify(execFile);
const ffmpeg = await exec('ffmpeg', ['-version']).then(
  () => true,
  () => false,
);
if (!ffmpeg && process.env.CUTTINGFLOOR_REQUIRE_ENGINES) {
  throw new Error('CUTTINGFLOOR_REQUIRE_ENGINES is set but ffmpeg is missing');
}

const DEMO = 'user_demo_guests';
let env: TestEnv;
let site: ReturnType<typeof createHttpServer>;
let base: string;

describe.skipIf(!ffmpeg)('demo clips shared from the demo account', () => {
  beforeAll(async () => {
    const dir = await testRuntime();
    const clip = join(dir.mediaDir, 'game.mp4');
    await exec('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=24',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=48000',
      '-t',
      '4',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      clip,
    ]);
    const body = await readFile(clip);
    site = createHttpServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': body.length });
      res.end(body);
    });
    await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    env = await testRuntime({ demoOwner: DEMO, demoUrls: [`${base}/demo.mp4`] });
  });

  afterAll(() => site?.close());

  const imported = async (client: Client, url: string) => {
    const started = await ok<{ job_id: string }>(client, 'media.import', { source: { url } });
    const done = await settled<{ result?: { media_id: string; status: string }; error?: unknown }>(
      client,
      started.job_id,
      120_000,
    );
    if (done.error) throw new Error(`import failed: ${JSON.stringify(done.error)}`);
    return done.result as { media_id: string; status: string };
  };
  const analyses = async (client: Client, mediaId: string) =>
    (await ok<{ analyses?: Record<string, unknown> }>(client, 'media.get', { media_id: mediaId }))
      .analyses ?? {};

  it("comes with the demo copy's analyses, and nothing else the demo account holds does", async () => {
    const demo = await connect(env.runtime, DEMO);
    const warm = await imported(demo, `${base}/demo.mp4`);
    const picture = await ok<{ job_id?: string }>(demo, 'media.analyze', {
      media_id: warm.media_id,
      kind: 'picture',
    });
    if (picture.job_id) await settled(demo, picture.job_id, 120_000);
    const held = await analyses(demo, warm.media_id);
    expect(Object.keys(held)).toContain('picture');

    // A signed-in visitor's own connection imports the same file from wherever it is served.
    const visitor = await connect(env.runtime, 'user_visitor');
    const theirs = await imported(visitor, `${base}/shared-link.mp4`);
    expect(theirs.status).toBe('ready');
    expect(theirs.media_id).not.toBe(warm.media_id);
    expect(await analyses(visitor, theirs.media_id)).toEqual(held);

    // The same bytes held by the demo account under any other url are not shared.
    const stranger = await connect(env.runtime, 'user_stranger');
    await imported(demo, `${base}/not-a-demo.mp4`);
    const own = await imported(stranger, `${base}/elsewhere.mp4`);
    expect(Object.keys(await analyses(stranger, own.media_id))).not.toContain('picture');
  }, 300_000);
});
