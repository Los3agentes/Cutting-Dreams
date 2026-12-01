import { execFile } from 'node:child_process';
import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { MongoRecords } from '@cuttingfloor/core';
import { SoundsShareResult, withJob } from '@cuttingfloor/schema';
import type { Client } from '@modelcontextprotocol/client';
import { MongoClient } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type * as z from 'zod/v4';
import { SoundSharing } from '../src/index.ts';
import { call, connect, ok, settled, type TestEnv, testRuntime } from './helpers.ts';

// sounds.share and sounds.unshare as an agent calls them: the user's sounds go in the community
// pack, several in a call (a few at once, more as a job), each answered in order whether shared
// or not, and are listed by sounds.list; only their sharer takes them down; and a server with no
// community pack says so. Real FFmpeg and MongoDB (scripts/test-mongo.sh) for the pack; CLAP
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
      ['sounds.share', { sounds: [{ source: { media_id: `m_${'0'.repeat(26)}` }, ...details }] }],
      ['sounds.unshare', { sound_ids: ['community-none'] }],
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
      embed: async (files) => files.map(() => [1, 0, 0]),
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

  type Shared = z.infer<typeof Answer>['result'];
  const Answer = withJob(SoundsShareResult);

  /** A tone as the sharer's media. */
  async function tone(name: string, hz: number): Promise<string> {
    const path = join(env.mediaDir, name);
    await exec('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=${hz}:duration=2`,
      path,
    ]);
    const imported = await ok<{ job_id?: string; media_id: string }>(sharer, 'media.import', {
      source: { path },
    });
    if (imported.job_id) expect((await settled(sharer, imported.job_id)).status).toBe('completed');
    return imported.media_id;
  }

  /** sounds.share to its end, checked against the declared schema. */
  async function share(client: Client, sounds: unknown[]): Promise<NonNullable<Shared>> {
    const res = await call(client, 'sounds.share', { sounds });
    expect(res.isError).toBe(false);
    const answer = Answer.parse(res.structured);
    if (answer.result) return answer.result;
    const done = await settled<{ result?: unknown }>(client, answer.job_id, 60_000);
    expect(done.status).toBe('completed');
    return SoundsShareResult.parse(done.result);
  }

  it("publishes the user's media as community sounds, and only their sharer takes them down", async () => {
    const drop = { media_id: await tone('drop.wav', 220) };

    // Another account's media is not theirs to share.
    const foreign = await share(other, [{ source: drop, ...details }]);
    expect(foreign.sounds[0]?.error?.code).toBe('not_found');
    expect(await listed()).toEqual([]);

    // One sound answers at once.
    const res = await call(sharer, 'sounds.share', {
      sounds: [{ source: drop, ...details, author: 'Ken W.' }],
    });
    expect(res.structured.status).toBe('completed');
    const [first] = Answer.parse(res.structured).result?.sounds ?? [];
    expect(first?.sound).toMatchObject({
      pack: 'community',
      name: 'Drop',
      category: 'Music',
      tags: ['drop', 'bass'],
      author: 'Ken W.',
      seconds: 2,
    });
    const id = first?.sound?.sound_id ?? '';
    expect(first?.page_url).toBe(`https://cuttingfloor.ai/community-sounds?sound=${id}`);
    expect(JSON.stringify(res.structured)).not.toContain('user_sharer');

    // More are a job, answered in order: new sounds, a file given twice, one already shared and
    // one that is not there, which leaves the rest as they are.
    const rise = { media_id: await tone('rise.wav', 440) };
    const hit = { media_id: await tone('hit.wav', 880) };
    const many = await share(sharer, [
      { source: rise, ...details, name: 'Rise' },
      { source: { media_id: `m_${'0'.repeat(26)}` }, ...details, name: 'Gone' },
      { source: hit, ...details, name: 'Hit' },
      { source: rise, ...details, name: 'Rise again' },
      { source: drop, ...details, name: 'Drop again' },
    ]);
    expect(many.sounds.map((s) => s.sound?.name ?? s.error?.code)).toEqual([
      'Rise',
      'not_found',
      'Hit',
      'Rise',
      'Drop',
    ]);
    const ids = many.sounds.map((s) => s.sound?.sound_id ?? '');
    expect(ids[3]).toBe(ids[0]);
    expect(ids[4]).toBe(id);
    expect((await listed()).sort()).toEqual([id, ids[0], ids[2]].sort());

    // Another account takes none down; the sharer takes down the ones named.
    const all = [id, ids[0] as string, 'community-none'];
    const refused = await ok<{ sounds: unknown[] }>(other, 'sounds.unshare', { sound_ids: all });
    expect(refused.sounds).toEqual(all.map((sound_id) => ({ sound_id, removed: false })));
    expect(await listed()).toHaveLength(3);
    const removed = await ok<{ sounds: unknown[] }>(sharer, 'sounds.unshare', { sound_ids: all });
    expect(removed.sounds).toEqual([
      { sound_id: id, removed: true },
      { sound_id: ids[0], removed: true },
      { sound_id: 'community-none', removed: false },
    ]);
    expect(await listed()).toEqual([ids[2]]);
  });
});
