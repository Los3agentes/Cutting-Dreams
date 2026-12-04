import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalCredentialStore } from '@cuttingfloor/credentials';
import { contractOf, createServer, Runtime, type RuntimeConfig } from '@cuttingfloor/server';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport, type McpServer } from '@modelcontextprotocol/server';

export interface TestEnv {
  runtime: Runtime;
  dir: string;
  mediaDir: string;
  exportsDir: string;
}

/**
 * A runtime on a data root of its own under the temp folder. Runtimes keep writing (jobs, logs)
 * after a test is done with them, so their folders go with the test run's own temp folder when
 * the run ends (scripts/vitest-temp.ts), not with each file.
 */
export async function testRuntime(overrides: Partial<RuntimeConfig> = {}): Promise<TestEnv> {
  const dir = await mkdtemp(join(tmpdir(), 'cf-test-'));
  const mediaDir = join(dir, 'media');
  const exportsDir = join(dir, 'exports');
  await mkdir(mediaDir, { recursive: true });
  const runtime = new Runtime({
    dataDir: join(dir, 'data'),
    mode: 'local',
    publicUrl: 'http://127.0.0.1:8787',
    mediaRoots: [mediaDir],
    exportsDir,
    maxJobs: 2,
    outputUrlTtlMs: 3_600_000,
    maxDownloadBytes: 1024 ** 3,
    allowPrivateUrls: true,
    inlineMaxBytes: 32 * 1024 ** 2,
    motionUrl: null,
    ...overrides,
  });
  await runtime.start({ sweep: false });
  return { runtime, dir, mediaDir, exportsDir };
}

/** An SDK client over InMemoryTransport (2025-era handshake, as most clients today). */
export async function connect(
  runtime: Runtime,
  owner = 'local',
  env: NodeJS.ProcessEnv = {},
  access?: () => Promise<void>,
  name = 'test',
): Promise<Client> {
  const server = createServer({
    runtime,
    credentials: new LocalCredentialStore(env, false),
    owner: () => owner,
    ...(access ? { access } : {}),
  });
  return connectTo(server, name);
}

/** An SDK client over InMemoryTransport to this server, holding its contract key as a host would. */
export async function connectTo(server: McpServer, name = 'test'): Promise<Client> {
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name, version: '0.0.0' });
  await client.connect(clientSide);
  // The key the server lists, so the test client sends it without listing (scripts/host-client.ts).
  Object.assign(client, { [Symbol.for('cuttingfloor.contract')]: contractOf(server) });
  return client;
}

export interface CallResult {
  isError: boolean;
  structured: Record<string, unknown>;
  content: Array<{ type: string; [k: string]: unknown }>;
}

export async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<CallResult> {
  const res = (await client.callTool({ name, arguments: args })) as {
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
    content: CallResult['content'];
  };
  return {
    isError: Boolean(res.isError),
    structured: res.structuredContent ?? {},
    content: res.content,
  };
}

/** Calls a tool and returns its structured result, failing the test on a tool error. */
export async function ok<T = Record<string, unknown>>(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  const res = await call(client, name, args);
  if (res.isError) throw new Error(`${name} failed: ${JSON.stringify(res.structured)}`);
  return res.structured as T;
}

/** Checks a job with job.get until it is no longer working, and returns its record. */
export async function settled<T = Record<string, unknown>>(
  client: Client,
  jobId: string,
  timeoutMs = 20_000,
): Promise<T & { status: string }> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const view = await ok<T & { status: string }>(client, 'job.get', { job_id: jobId });
    if (view.status !== 'working') return view;
    if (Date.now() > until) throw new Error(`job ${jobId} still working`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

export const SEQ_720P25 = { width: 1280, height: 720, fps: { num: 25, den: 1 } };
