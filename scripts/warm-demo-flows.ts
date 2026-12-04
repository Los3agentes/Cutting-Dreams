// Warms a demo flow's clip on the account Kazi's guest chats use, so a guest's arrival import
// comes back analysed: an import of bytes the account already holds shares that media's files
// and stored analyses. Run again before media expires (7 days after last use) to keep it warm.
//
//   CF_KEY=cf_… node scripts/warm-demo-flows.ts [<file url>...] [--base https://api.cuttingfloor.ai]
//
// CF_KEY is the guest account's script key (kazi-guests@mvp2o.com). With no urls it warms every
// demo clip that has one (DEMO_CLIPS in packages/server/src/samples.ts). Each is imported, then
// analysed for what the demos read first (transcript, speech); it prints each media_id.

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { DEMO_CLIPS } from '../packages/server/src/samples.ts';
import { actLikeHost } from './host-client.ts';

// Calls carry the contract key from the tool list, as a host's model sends it.
actLikeHost();

const args = process.argv.slice(2);
const at = args.indexOf('--base');
const base = (at >= 0 ? (args.splice(at, 2)[1] ?? '') : 'https://api.cuttingfloor.ai').replace(
  /\/$/,
  '',
);
const urls = args.length ? args : DEMO_CLIPS.flatMap((clip) => (clip.url ? [clip.url] : []));
const key = process.env.CF_KEY;
if (!key) throw new Error("Set CF_KEY to the guest account's script key");
if (!urls.length) throw new Error('No demo clip has a url; give the file url of each to warm');

/**
 * What each demo's playbook reads before its first cut. speech keeps every probability, so the
 * agent can ask again with its own min_probability and get the stored answer.
 */
const KINDS: Array<{ kind: string } & Rec> = [
  { kind: 'transcript' },
  { kind: 'speech', min_probability: 0.5 },
];

type Rec = Record<string, unknown>;
const client = new Client({ name: 'warm-demo-flows', version: '0' });
async function call(tool: string, input: Rec): Promise<Rec> {
  const res = (await client.callTool({ name: tool, arguments: input })) as {
    isError?: boolean;
    structuredContent?: Rec;
  };
  if (res.isError) throw new Error(`${tool}: ${JSON.stringify(res.structuredContent)}`);
  return res.structuredContent ?? {};
}
/** A result, or the finished job it started. */
async function settled(result: Rec): Promise<Rec> {
  const id = result.job_id as string | undefined;
  if (!id || result.status === 'completed') return result;
  for (let i = 0; i < 240; i++) {
    const job = await call('job.get', { job_id: id, wait_seconds: 30 });
    if (job.status === 'failed' || job.status === 'cancelled')
      throw new Error(`job ${id} ${job.status}: ${JSON.stringify(job.error ?? job)}`);
    if (job.status === 'completed') return job;
  }
  throw new Error(`job ${id} never finished`);
}
const seconds = (since: number) => `${((Date.now() - since) / 1000).toFixed(1)} s`;

await client.connect(
  new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${key}` } },
  }),
);
try {
  for (const url of urls) {
    let since = Date.now();
    const imported = await call('media.import', { source: { url } });
    const mediaId = imported.media_id as string;
    await settled(imported);
    process.stdout.write(`${url}\n  imported ${mediaId} in ${seconds(since)}\n`);
    for (const analysis of KINDS) {
      since = Date.now();
      await settled(await call('media.analyze', { media_id: mediaId, ...analysis }));
      process.stdout.write(`  ${analysis.kind} in ${seconds(since)}\n`);
    }
  }
} finally {
  await client.close();
}
