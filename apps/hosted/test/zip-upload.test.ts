import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import type { MongoRecords } from '@cuttingfloor/core';
import { LocalCredentialStore } from '@cuttingfloor/credentials';
import { createServer, Runtime, type RuntimeConfig } from '@cuttingfloor/server';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { createHttpServer } from '../src/http.ts';
import { mongoReachable, TEST_MONGODB_URI, testDatabase } from './mongo.ts';
import { makeBucket, S3_TEST_TIMEOUT_MS, s3Reachable, testS3 } from './s3.ts';

// A .zip sent through media.upload's link is unpacked as it lands: each file in it becomes an
// upload of its own, listed and imported like any sent file, and the .zip's own upload then
// stands for none. One that cannot be unpacked whole stays the one file it is, with the reason.
// On a server that keeps files on its disk, and on one with a bucket and MongoDB where those
// answer (scripts/test-s3.sh, scripts/test-mongo.sh).

const MIB = 1024 ** 2;
const OWNER = 'zipper';
const remote = (await s3Reachable()) && (await mongoReachable());

/** A .zip of the files given, stored as they are, or deflated where `deflate` says so. */
function zipOf(files: Array<[name: string, bytes: Buffer]>, deflate = false): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, bytes] of files) {
    const data = deflate ? deflateRawSync(bytes) : bytes;
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6);
    head.writeUInt16LE(deflate ? 8 : 0, 8);
    head.writeUInt32LE(crc32(bytes), 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(bytes.length, 22);
    head.writeUInt16LE(Buffer.byteLength(name), 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    head.copy(entry, 8, 6, 30);
    entry.writeUInt32LE(at, 42);
    local.push(head, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    at += 30 + Buffer.byteLength(name) + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...local, directory, end]);
}

interface Node {
  runtime: Runtime;
  base: string;
  client: Client;
  stop(): Promise<void>;
}

async function node(store: 'disk' | 'bucket'): Promise<Node> {
  const dir = await mkdtemp(join(tmpdir(), 'cf-zip-'));
  const config: RuntimeConfig = {
    dataDir: join(dir, 'data'),
    mode: 'hosted',
    publicUrl: 'http://127.0.0.1:0',
    mediaRoots: [],
    exportsDir: null,
    maxJobs: 1,
    outputUrlTtlMs: 60_000,
    maxDownloadBytes: 4 * MIB,
    allowPrivateUrls: false,
    inlineMaxBytes: 1024,
    motionUrl: null,
    ...(store === 'bucket'
      ? {
          s3: testS3(),
          urlSecret: randomBytes(32).toString('base64'),
          records: { store: 'mongo' as const, uri: TEST_MONGODB_URI, db: testDatabase() },
        }
      : {}),
  };
  const runtime = new Runtime(config);
  if (store === 'bucket') await makeBucket(runtime.ws.blobs);
  await runtime.start({ sweep: false });
  const server: Server = createHttpServer({
    runtime,
    credentials: new LocalCredentialStore({}, false),
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  (runtime.config as { publicUrl: string }).publicUrl = base;
  const mcp = createServer({
    runtime,
    credentials: new LocalCredentialStore({}, false),
    owner: () => OWNER,
  });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  const client = new Client({ name: 'zip', version: '0' });
  await client.connect(clientSide);
  return {
    runtime,
    base,
    client,
    stop: async () => {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await runtime.uploads.forget(OWNER).catch(() => undefined);
      await runtime.ws.blobs.forget(OWNER).catch(() => undefined);
      if (store === 'bucket') {
        const records = runtime.ws.records as MongoRecords;
        await records.idle();
        await (await records.database()).dropDatabase();
      }
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

type Unpacked = Array<{ upload_id: string; name: string; bytes: number }>;
type Listed = {
  uploads: Array<{ upload_id: string; name: string; complete: boolean; unpacked_from?: string }>;
  upload_count: number;
  next_upload_offset: number | null;
};

describe.each(remote ? (['disk', 'bucket'] as const) : (['disk'] as const))(
  'a .zip sent to a server with files on a %s',
  (store) => {
    const tool = async (n: Node, name: string, args: Record<string, unknown>) =>
      (await n.client.callTool({ name, arguments: args })) as {
        isError?: boolean;
        structuredContent: Record<string, unknown>;
      };
    /** Sends `bytes` whole through a new media.upload link; answers the link and the reply. */
    async function send(n: Node, name: string, bytes: Buffer) {
      const up = (await tool(n, 'media.upload', { name })).structuredContent as {
        upload_id: string;
        url: string;
      };
      const res = await fetch(up.url, { method: 'PUT', body: new Uint8Array(bytes) });
      return { ...up, reply: (await res.json()) as Record<string, unknown> };
    }
    const list = async (n: Node, args: Record<string, unknown> = {}) =>
      (await tool(n, 'media.list', args)).structuredContent as unknown as Listed;

    it('becomes the files in it, each an upload of its own', {
      timeout: S3_TEST_TIMEOUT_MS,
    }, async () => {
      const n = await node(store);
      try {
        const kick = randomBytes(700);
        const snare = randomBytes(300);
        const sent = await send(
          n,
          'pack.zip',
          zipOf([
            ['kick.wav', kick],
            ['drums/', Buffer.alloc(0)],
            ['drums/snare.wav', snare],
            ['bass/snare.wav', Buffer.from('bass')],
            ['__MACOSX/._kick.wav', Buffer.from('finder')],
            ['.DS_Store', Buffer.from('finder')],
            ['notes/read me.txt', Buffer.from('hello')],
          ]),
        );
        expect(sent.reply).toMatchObject({ complete: true, upload_id: sent.upload_id });
        const unpacked = sent.reply.unpacked as Unpacked;
        expect(unpacked.map((f) => [f.name, f.bytes])).toEqual([
          ['kick.wav', 700],
          ['drums - snare.wav', 300],
          ['bass - snare.wav', 4],
          ['read me.txt', 5],
        ]);
        // How it stands says the same, to a sender that asks again.
        expect(await (await fetch(sent.url)).json()).toMatchObject({ complete: true, unpacked });

        // Listed as its files, in its order; the .zip itself holds nothing to list.
        const held = await list(n);
        expect(held.uploads.map((u) => [u.upload_id, u.complete, u.unpacked_from])).toEqual(
          unpacked.map((f) => [f.upload_id, true, sent.upload_id]),
        );
        // Each is the file's own bytes, taken like any sent file.
        const [first, second] = unpacked.map((f) => f.upload_id) as [string, string];
        const taken = await n.runtime.uploads.take(OWNER, second);
        expect(taken.name).toBe('drums - snare.wav');
        const file = taken.file ?? (await n.runtime.scratchFile(taken.blob));
        expect((await readFile(file)).equals(snare)).toBe(true);

        // The .zip's own upload stands for none of them, and says what it became.
        const zip = await tool(n, 'media.import', { source: { upload_id: sent.upload_id } });
        expect(zip.isError).toBe(true);
        expect(zip.structuredContent.message).toMatch(/pack\.zip, a \.zip: its 4 files/);
        expect(zip.structuredContent.hint).toContain(`drums - snare.wav: ${second}`);
        // Unpacked again (a request repeated), nothing is staged twice.
        expect((await n.runtime.uploads.unpack(OWNER, sent.upload_id))?.unpacked).toEqual(unpacked);
        expect((await list(n)).upload_count).toBe(4);
        const imported = await tool(n, 'media.import', { source: { upload_id: first } });
        expect(imported.isError).toBeFalsy();
        // Random bytes are no media: the import ends, having taken the file as any other.
        const job = { job_id: imported.structuredContent.job_id };
        await expect
          .poll(async () => (await tool(n, 'job.get', job)).structuredContent.status, {
            timeout: 30_000,
          })
          .not.toBe('working');
      } finally {
        await n.stop();
      }
    });

    it('stays the one file it is when it cannot be unpacked whole, and says why', {
      timeout: S3_TEST_TIMEOUT_MS,
    }, async () => {
      const n = await node(store);
      try {
        const broken = await send(n, 'broken.zip', randomBytes(600));
        expect(broken.reply).toMatchObject({
          complete: true,
          unpack_refused: 'it could not be read as a .zip',
        });
        expect(broken.reply).not.toHaveProperty('unpacked');
        // Small as sent, far past what the server takes once unpacked.
        const bomb = await send(n, 'bomb.zip', zipOf([['zeros.wav', Buffer.alloc(5 * MIB)]], true));
        expect(bomb.reply.unpack_refused).toMatch(/^its files come to 5\.\d MB; there is room/);
        expect((await list(n)).uploads.map((u) => u.name).sort()).toEqual([
          'bomb.zip',
          'broken.zip',
        ]);
        const res = await tool(n, 'media.import', { source: { upload_id: broken.upload_id } });
        expect(res.isError).toBe(true);
        expect(res.structuredContent.message).toMatch(
          /a \.zip that was not unpacked: it could not be read as a \.zip/,
        );
        // A file that only looks like one by its content is left alone: its name says what it is.
        const doc = await send(n, 'letter.docx', zipOf([['word/document.xml', Buffer.from('x')]]));
        expect(doc.reply).not.toHaveProperty('unpacked');
        expect(doc.reply).not.toHaveProperty('unpack_refused');
      } finally {
        await n.stop();
      }
    });
  },
);

describe('media.list with more uploads than a page', () => {
  it('pages them with upload_offset', { timeout: S3_TEST_TIMEOUT_MS }, async () => {
    const n = await node('disk');
    try {
      const files = Array.from(
        { length: 205 },
        (_, i) => [`s${String(i).padStart(3, '0')}.wav`, Buffer.from([i])] as [string, Buffer],
      );
      const up = (
        await n.client.callTool({ name: 'media.upload', arguments: { name: 'many.zip' } })
      ).structuredContent as { url: string };
      const reply = (await (
        await fetch(up.url, { method: 'PUT', body: new Uint8Array(zipOf(files)) })
      ).json()) as { unpacked: Unpacked };
      expect(reply.unpacked).toHaveLength(205);
      const page = async (upload_offset: number) =>
        (await n.client.callTool({ name: 'media.list', arguments: { upload_offset } }))
          .structuredContent as unknown as Listed;
      const first = await page(0);
      expect(first.uploads).toHaveLength(200);
      expect(first).toMatchObject({ upload_count: 205, next_upload_offset: 200 });
      const rest = await page(200);
      expect(rest.uploads.map((u) => u.name)).toEqual(files.slice(200).map(([name]) => name));
      expect(rest.next_upload_offset).toBeNull();
    } finally {
      await n.stop();
    }
  });
});
