import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalCredentialStore } from '@cuttingfloor/credentials';
import { RELEASES, Runtime } from '@cuttingfloor/server';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AccessCheck } from '../src/access.ts';
import { createHttpServer } from '../src/http.ts';
import { KaziAuth } from '../src/kazi-auth.ts';
import { Lifecycle } from '../src/lifecycle.ts';
import { testLedger } from './test-ledger.ts';

// Kazi as a first-party caller (contract v1.2), as Kazi meets it over /mcp: its signed assertion
// acts as the cuttingfloor account with the person's verified email (found, or made), and a
// release through Kazi spends nothing here and says its price in the result's _meta, which Kazi
// charges in its own credits. Kazi's keys are a local key pair; WorkOS is a stand-in.

const KAZI = 'https://kazi.example';
const ACCOUNT = 'user_01ABCDEFGHJKMNPQRSTVWXYZ01';
const MARK = '\n[cuttingfloor watermark]';
let base: string;
let server: Server;
let runtime: Runtime;
let signingKey: CryptoKey;
let otherKey: CryptoKey;
let jwk: JWK;

const users = new Map<string, { id: string; email: string; metadata: Record<string, string> }>();
let listed = 0;
let workosDown = false;
let made = 0;
const spends: Array<{ owner: string; ref: string; credits: number }> = [];
const balances = new Map<string, number>();

const realFetch = globalThis.fetch;
async function workos(url: URL, init?: RequestInit): Promise<Response> {
  if (workosDown) return new Response('{}', { status: 500 });
  const reply = (body: unknown, status = 200) => Response.json(body, { status });
  const now = new Date().toISOString();
  if (url.pathname === '/user_management/users' && init?.method === 'POST') {
    const body = JSON.parse(String(init.body)) as {
      email: string;
      metadata: Record<string, string>;
    };
    const id = `user_01NEW${String(++made).padStart(21, '0')}`;
    users.set(id, { id, email: body.email, metadata: body.metadata });
    return reply({ id, email: body.email, metadata: body.metadata, created_at: now });
  }
  if (url.pathname === '/user_management/users') {
    listed += 1;
    const email = url.searchParams.get('email');
    const data = [...users.values()].filter((u) => !email || u.email === email);
    return reply({ data: data.map((u) => ({ ...u, created_at: now })), list_metadata: {} });
  }
  const user = users.get(decodeURIComponent(url.pathname.split('/').pop() ?? ''));
  return user ? reply({ ...user, created_at: now }) : reply({}, 404);
}

beforeAll(async () => {
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    return url.hostname === 'api.workos.com' ? workos(url, init) : realFetch(input, init);
  });
  users.set(ACCOUNT, { id: ACCOUNT, email: 'made-in-chatgpt@example.com', metadata: {} });
  const pair = await generateKeyPair('RS256');
  signingKey = pair.privateKey;
  otherKey = (await generateKeyPair('RS256')).privateKey;
  jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' };

  const dir = await mkdtemp(join(tmpdir(), 'cf-kazi-caller-'));
  runtime = new Runtime({
    dataDir: join(dir, 'data'),
    mode: 'hosted',
    publicUrl: 'http://127.0.0.1:0',
    mediaRoots: [],
    exportsDir: null,
    maxJobs: 1,
    outputUrlTtlMs: 600_000,
    maxDownloadBytes: 1024,
    allowPrivateUrls: false,
    inlineMaxBytes: 1024,
    motionUrl: null,
  });
  await runtime.start({ sweep: false });
  runtime.useGate(
    {
      exempt: async () => false,
      balance: async (owner) => balances.get(owner) ?? 3,
      spend: async (owner, ref, credits) => {
        spends.push({ owner, ref, credits });
        balances.set(owner, (balances.get(owner) ?? 3) - credits);
        return { balance: balances.get(owner) ?? 0 };
      },
      mark: async (input, output) => {
        await writeFile(output, `${await readFile(input, 'utf8')}${MARK}`);
      },
    },
    { from: '2000-01-01T00:00:00Z' },
  );
  const lifecycle = new Lifecycle({
    runtime,
    access: { forget: () => undefined } as unknown as AccessCheck,
    ledger: testLedger(),
    workosKey: 'sk_test_none',
    stripeKey: 'sk_test_none',
    accountUrl: 'https://cuttingfloor.ai/account',
  });
  server = createHttpServer({
    runtime,
    credentials: new LocalCredentialStore({}, false),
    access: async () => undefined,
    kazi: {
      auth: new KaziAuth(
        { [KAZI]: createLocalJWKSet({ keys: [jwk] }) },
        { mcp: 'https://cf.example/mcp', rest: 'https://cf.example/v1' },
      ),
      account: (sub, email) => lifecycle.kaziAccount(sub, email),
    },
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  (runtime.config as { publicUrl: string }).publicUrl = base;
});

afterAll(() => {
  server.close();
  vi.unstubAllGlobals();
});

/** An assertion as Kazi signs one; `claims` and `options` change what a test needs changed. */
async function assertion(
  claims: Record<string, unknown> = {},
  options: { key?: CryptoKey; lifetime?: number; aud?: string } = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    act: 'kazi',
    attended: true,
    email: 'made-in-chatgpt@example.com',
    email_verified: true,
    ...claims,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(KAZI)
    .setAudience(options.aud ?? 'https://cf.example/mcp')
    .setSubject(String(claims.sub ?? 'kazi-user-1'))
    .setIssuedAt(now)
    .setExpirationTime(now + (options.lifetime ?? 300))
    .sign(options.key ?? signingKey);
}

/** A client as Kazi's: one connection on the 2026-07-28 protocol. */
async function connect(token: string) {
  const client = new Client({ name: 'kazi', version: '0' }, {
    versionNegotiation: { mode: { pin: '2026-07-28' } },
  } as never);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

type Out = {
  structuredContent: Record<string, unknown>;
  isError?: boolean;
  _meta?: Record<string, unknown>;
};
const call = (c: Client, name: string, args: Record<string, unknown>) =>
  c.callTool({ name, arguments: args }) as Promise<Out>;

/** A finished export of `seconds` for `owner`, as export.video leaves one. */
async function exported(owner: string, seconds: number) {
  const store = runtime.jobs.store;
  const job = await store.create({ owner, tool: 'export.video' });
  await runtime.outputs.write(owner, job.id, 'cut.mp4', 'clean cut.mp4', 'export');
  const signed = await runtime.signOutput(owner, job.id, 'cut.mp4');
  const result = {
    url: signed.url,
    page_url: signed.pageUrl,
    expires_at: signed.expiresAt,
    uri: `video://jobs/${job.id}/output`,
    bytes: 10,
    frames: Math.round(seconds * 25),
    preset: 'mp4_h264',
    mime_type: 'video/mp4',
    duration_seconds: seconds,
  };
  await store.update(job, {
    status: 'completed',
    progress: 1,
    result: {
      content: [{ type: 'text', text: JSON.stringify(result) }],
      structuredContent: result,
    } as never,
  });
  return { jobId: job.id, url: signed.url };
}

describe('Kazi as a first-party caller', () => {
  it('acts as the account with the verified email, and a release is paid by Kazi, once', async () => {
    // Made in ChatGPT on the same account: a review copy, not yet released.
    const { jobId, url } = await exported(ACCOUNT, 40);
    const kazi = await connect(await assertion());

    // The same account's job, read through Kazi: watermarked with its price, but with neither
    // the final link (it would spend this account's credits) nor this account's credits.
    const read = (await call(kazi, 'job.get', { job_id: jobId })).structuredContent as {
      result: Record<string, unknown>;
    };
    expect(read.result).toMatchObject({ watermarked: true, release_credits: 0.75 });
    expect(read.result.final_url).toBeUndefined();
    expect(read.result.credits_left).toBeUndefined();
    expect(read.result.watermark_note).toContain('export.release removes the watermark');
    expect(await (await fetch(url)).text()).toBe(`clean cut.mp4${MARK}`);

    // Released through Kazi: the price is in _meta for Kazi to charge, nothing is spent here.
    const balance = balances.get(ACCOUNT) ?? 3;
    const released = await call(kazi, 'export.release', { job_id: jobId });
    expect(released.isError).toBeFalsy();
    expect(released._meta?.['ai.apifunnel/credits']).toBe(0.75);
    // Beside the server's own identity, which tells Kazi when the tool list changed.
    expect(released._meta?.['io.modelcontextprotocol/serverInfo']).toMatchObject({
      name: 'cuttingfloor',
      version: expect.any(String),
    });
    expect(released.structuredContent).toMatchObject({ credits: 0.75, price: 0.75, balance: null });
    expect(spends).toEqual([]);
    expect(balances.get(ACCOUNT) ?? 3).toBe(balance);
    const record = await runtime.ws.records.collection(RELEASES, { owner: ACCOUNT }).get(jobId);
    expect(record).toMatchObject({ id: jobId, via: 'kazi', credits: 0.75 });
    // Clean for every way in now, ChatGPT's link included.
    expect(await (await fetch(url)).text()).toBe('clean cut.mp4');

    // Releasing again charges Kazi nothing.
    const again = await call(kazi, 'export.release', { job_id: jobId });
    expect(again._meta?.['ai.apifunnel/credits']).toBe(0);
    expect(spends).toEqual([]);
  });

  it('says how to release in its instructions, without our credits', async () => {
    const kazi = await connect(await assertion());
    const text = kazi.getInstructions() ?? '';
    expect(text).toContain("charged once to the user's Kazi credits");
    expect(text).not.toContain('final_url');
  });

  it('makes the account for an email with none, then finds it by its link', async () => {
    const email = 'new-in-kazi@example.com';
    const before = listed;
    const first = await connect(await assertion({ sub: 'kazi-user-2', email }));
    const { jobId } = await exported(
      [...users.values()].find((u) => u.email === email)?.id ?? 'none',
      10,
    );
    const made = [...users.values()].find((u) => u.email === email);
    expect(made?.metadata).toEqual({ plan_reason: 'made by Kazi' });
    expect((await call(first, 'job.get', { job_id: jobId })).isError).toBeFalsy();
    const seen = listed;
    expect(seen).toBeGreaterThan(before);
    // Later calls for the same Kazi user and email go by the link, without asking WorkOS.
    const second = await connect(await assertion({ sub: 'kazi-user-2', email }));
    expect((await call(second, 'job.get', { job_id: jobId })).isError).toBeFalsy();
    expect(listed).toBe(seen);
  });

  it('follows the email when Kazi changes it', async () => {
    const { jobId } = await exported(ACCOUNT, 10);
    const moved = await connect(
      await assertion({ sub: 'kazi-user-2', email: 'made-in-chatgpt@example.com' }),
    );
    expect((await call(moved, 'job.get', { job_id: jobId })).isError).toBeFalsy();
  });

  it('runs nothing for a Kazi user with no verified email', async () => {
    const { jobId } = await exported(ACCOUNT, 10);
    for (const claims of [
      { email_verified: false },
      { email_verified: undefined },
      { email: '' },
    ]) {
      const kazi = await connect(await assertion(claims));
      // The server still answers, so Kazi's turn goes on.
      expect((await kazi.listTools()).tools.length).toBeGreaterThan(0);
      const res = await call(kazi, 'job.get', { job_id: jobId });
      expect(res.isError).toBe(true);
      expect(res.structuredContent).toMatchObject({ code: 'email_unverified' });
    }
  });

  it('answers with a retryable refusal while accounts cannot be read', async () => {
    workosDown = true;
    try {
      const kazi = await connect(await assertion({ sub: 'kazi-user-3', email: 'new@example.com' }));
      expect((await kazi.listTools()).tools.length).toBeGreaterThan(0);
      const res = await call(kazi, 'job.list', {});
      expect(res.isError).toBe(true);
      expect(res.structuredContent).toMatchObject({ code: 'service_unavailable' });
    } finally {
      workosDown = false;
    }
  });

  it('refuses a forged, misaddressed, long-lived or non-Kazi assertion with 401', async () => {
    for (const token of [
      await assertion({}, { key: otherKey }),
      await assertion({}, { aud: 'https://elsewhere.example/mcp' }),
      await assertion({}, { lifetime: 301 }),
      await assertion({ act: 'someone' }),
    ]) {
      const res = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      expect(res.status).toBe(401);
    }
  });

  it('takes Kazi tokens for /v1 on REST, with the price in a header', async () => {
    const { jobId, url } = await exported(ACCOUNT, 70);
    const v1 = async (tool: string, token: string, args: unknown) =>
      fetch(`${base}/v1/${tool}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(args),
      });
    const rest = (claims: Record<string, unknown> = {}, options: { key?: CryptoKey } = {}) =>
      assertion(claims, { ...options, aud: 'https://cf.example/v1' });
    // A token for /mcp is not one for /v1, nor the other way round.
    expect((await v1('job.get', await assertion(), { job_id: jobId })).status).toBe(401);
    const toMcp = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await rest()}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(toMcp.status).toBe(401);
    const released = await v1('export.release', await rest(), { job_id: jobId });
    expect(released.status).toBe(200);
    // 70 s is five quarter-minutes; the body is the tool's result as the OpenAPI document says.
    expect(released.headers.get('ai-apifunnel-credits')).toBe('1.25');
    expect(await released.json()).toMatchObject({ credits: 1.25, balance: null });
    expect(spends).toEqual([]);
    expect(
      await runtime.ws.records.collection(RELEASES, { owner: ACCOUNT }).get(jobId),
    ).toMatchObject({ via: 'kazi' });
    expect(await (await fetch(url)).text()).toBe('clean cut.mp4');
    const again = await v1('export.release', await rest(), { job_id: jobId });
    expect(again.headers.get('ai-apifunnel-credits')).toBe('0');
    // A read has no price at all.
    const read = await v1('job.get', await rest(), { job_id: jobId });
    expect(read.status).toBe(200);
    expect(read.headers.get('ai-apifunnel-credits')).toBeNull();

    const unverified = await v1('job.get', await rest({ email_verified: false }), {
      job_id: jobId,
    });
    expect(unverified.status).toBe(403);
    expect(await unverified.json()).toMatchObject({ code: 'email_unverified' });
    const forged = await v1('job.get', await rest({}, { key: otherKey }), { job_id: jobId });
    expect(forged.status).toBe(401);
  });

  it('tells Kazi a stale tool list is one turn old, not a connection to refresh', async () => {
    const kazi = await connect(await assertion());
    const res = await call(kazi, 'job.list', { contract: 'aaaaaaaaaaaa' });
    expect(res.structuredContent).toMatchObject({ code: 'tools_outdated' });
    expect(String(res.structuredContent.hint)).toContain('the next message has the new tools');
  });
});
