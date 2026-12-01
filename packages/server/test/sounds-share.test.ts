import { execFile } from 'node:child_process';
import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { MongoRecords } from '@cuttingfloor/core';
import { SoundsShareResult } from '@cuttingfloor/schema';
import type { Client } from '@modelcontextprotocol/client';
import { MongoClient } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SoundSharing } from '../src/index.ts';
import { call, connect, ok, settled, type TestEnv, testRuntime } from './helpers.ts';

// sounds.share and sounds.unshare as an agent calls them: a sound of the user's goes in the
// community pack and is listed by sounds.list, only its sharer takes it down, and a server with
// no community pack says so. Real FFmpeg and MongoDB (scripts/test-mongo.sh) for the pack; CLAP
// and the public bucket are stood in for. That part skips without either, unless
// CUTTINGFLOOR_REQUIRE_ENGINES or CUTTINGFLOOR_REQUIRE_MONGO says they must be there.

const exec = promisify(execFile);
const MONGO =
  process.env.CUTTINGFLOOR_TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?directConnection=true';

const ffmpeg = await exec('ffmpeg', ['-version']).then(
  () => true,
  () => false,
);
if (!ffmpeg && process.env.CUTTINGFLOOR_REQUIRE_ENGINES) throw new Error('FFmpeg is required');

async function mongoReachable(): Promise<boolean> {
  const client = new MongoClient(MONGO, { serverSelectionTimeoutMS: 1500 });
  try {
    await client.connect();
    return true;
  } catch {
    if (process.env.CUTTINGFLOOR_REQUIRE_MONGO) throw new Error('MongoDB is required');
    return false;
  } finally {
    await client.close().catch(() => undefined);
  }
}
const ready = ffmpeg && (await mongoReachable());

const details = {
  name: 'Drop',
  description: 'A bass drop, made for testing',
  tags: ['Drop', 'bass'],
  category: 'Music',
};

describe('sounds.share on a server with no community pack', () => {
  it('says sounds are shared on cuttingfloor.ai', async () => {
    const env = await testRuntime();
    const client = await connect(env.runtime);
    for (const [tool, args] of [
      ['sounds.share', { source: { media_id: `m_${'0'.repeat(26)}` }, ...details }],
      ['sounds.unshare', { sound_id: 'community-none' }],
    ] as const) {
      const res = await call(client, tool, args);
      expect(res.isError).toBe(true);
      expect(res.structured.code).toBe('service_unavailable');
    }
  });
});

describe.skipIf(!ready)('sounds.share', { timeout: 60_000 }, () => {
  let env: TestEnv;
  let sharer: Client;
  let other: Client;
  const database = () => (env.runtime.ws.records as unknown as MongoRecords).database();

  beforeAll(async () => {
    env = await testRuntime({
      records: { store: 'mongo', uri: MONGO, db: `cf_tool_share_${Date.now().toString(36)}` },
      sounds: 'mongo',
    });
    const bucket = join(env.dir, 'bucket');
    env.runtime.sharing = new SoundSharing({
      db: database,
      files: {
        url: (key) => `https://sounds.example/${key}`,
        put: async (key, file) => {
          await mkdir(join(bucket, key, '..'), { recursive: true });
          await copyFile(file, join(bucket, key));
          return `https://sounds.example/${key}`;
        },
        delete: async () => undefined,
      },
      embed: async () => [1, 0, 0],
      model: 'stand-in',
    });
    sharer = await connect(env.runtime, 'user_sharer');
    other = await connect(env.runtime, 'user_other');
  });

  afterAll(async () => {
    await (await database()).dropDatabase();
  });

  const listed = async () =>
    (
      await ok<{ sounds: Array<{ sound_id: string }> }>(sharer, 'sounds.list', {
        pack: 'community',
        order: 'newest',
      })
    ).sounds.map((s) => s.sound_id);

  it("publishes the user's media as a community sound, and only its sharer takes it down", async () => {
    const path = join(env.mediaDir, 'drop.wav');
    await exec('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=220:duration=2',
      path,
    ]);
    const imported = await ok<{ job_id?: string; media_id: string }>(sharer, 'media.import', {
      source: { path },
    });
    if (imported.job_id) expect((await settled(sharer, imported.job_id)).status).toBe('completed');
    const source = { media_id: imported.media_id };

    // Another account's media is not theirs to share.
    expect((await call(other, 'sounds.share', { source, ...details })).isError).toBe(true);

    const res = await call(sharer, 'sounds.share', { source, ...details, author: 'Ken W.' });
    expect(res.isError).toBe(false);
    const shared = SoundsShareResult.parse(res.structured);
    expect(shared.sound).toMatchObject({
      pack: 'community',
      name: 'Drop',
      category: 'Music',
      tags: ['drop', 'bass'],
      author: 'Ken W.',
      seconds: 2,
    });
    const id = shared.sound.sound_id;
    expect(shared.page_url).toBe(`https://cuttingfloor.ai/community-sounds?sound=${id}`);
    expect(await listed()).toEqual([id]);
    expect(JSON.stringify(res.structured)).not.toContain('user_sharer');

    // The same file again is the same sound.
    const again = await ok<{ sound: { sound_id: string } }>(sharer, 'sounds.share', {
      source,
      ...details,
      name: 'Drop again',
    });
    expect(again.sound.sound_id).toBe(id);

    const refused = await call(other, 'sounds.unshare', { sound_id: id });
    expect(refused.isError).toBe(true);
    expect(refused.structured.code).toBe('not_found');
    expect(await listed()).toEqual([id]);

    expect(await ok(sharer, 'sounds.unshare', { sound_id: id })).toEqual({
      sound_id: id,
      removed: true,
    });
    expect(await listed()).toEqual([]);
  });
});
