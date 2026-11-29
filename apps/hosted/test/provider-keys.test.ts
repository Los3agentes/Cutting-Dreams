import { randomBytes } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalCredentialStore } from '@cuttingfloor/credentials';
import { Runtime } from '@cuttingfloor/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AccessCheck } from '../src/access.ts';
import { createHttpServer } from '../src/http.ts';
import { Lifecycle } from '../src/lifecycle.ts';
import { ProviderKeys } from '../src/provider-keys.ts';
import { testLedger } from './test-ledger.ts';

// A provider key the account saves on its page, through the routes the site calls: saved as
// ciphertext in the user's WorkOS metadata, shown by its last four characters only, and gone from
// WorkOS once removed. WorkOS is a stand-in that keeps metadata as the real one does: an update is
// merged into what it holds, so a field left out stays and only null removes one.

const ACCOUNT_KEY = 'account-key-0123456789abcdef';
const USER = 'user_01ABCDEFGHJKMNPQRSTVWXYZ01';
const SYNC_KEY = 'sk-sync-saved-secret-9876543210';
let base: string;
let server: Server;
const metadata: Record<string, string> = { first_client: 'claude-code' };

const realFetch = globalThis.fetch;
beforeAll(async () => {
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== 'api.workos.com') return realFetch(input, init);
    if (init?.method === 'PUT') {
      const sent = (JSON.parse(String(init.body)) as { metadata: Record<string, string | null> })
        .metadata;
      for (const [field, value] of Object.entries(sent)) {
        if (value === null) delete metadata[field];
        else metadata[field] = value;
      }
    }
    return Response.json({ id: USER, email: 'saver@example.com', metadata: { ...metadata } });
  });
  const dir = await mkdtemp(join(tmpdir(), 'cf-provider-keys-'));
  const runtime = new Runtime({
    dataDir: join(dir, 'data'),
    mode: 'hosted',
    publicUrl: 'http://127.0.0.1:0',
    mediaRoots: [],
    exportsDir: null,
    maxJobs: 1,
    outputUrlTtlMs: 60_000,
    maxDownloadBytes: 1024 ** 2,
    allowPrivateUrls: false,
    inlineMaxBytes: 1024,
    motionUrl: null,
  });
  await runtime.start({ sweep: false });
  const lifecycle = new Lifecycle({
    runtime,
    access: {} as AccessCheck,
    ledger: testLedger(),
    workosKey: 'sk_test_none',
    stripeKey: 'sk_test_none',
    accountUrl: 'https://cuttingfloor.ai/account',
    accountKey: ACCOUNT_KEY,
    providerKeys: new ProviderKeys('sk_test_none', randomBytes(32).toString('base64')),
  });
  server = createHttpServer({
    runtime,
    credentials: new LocalCredentialStore({}, false),
    apiKeys: new Map([['maintenance-key-0123456789abcdef', 'ops']]),
    route: (req, res, url) => lifecycle.route(req, res, url),
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  vi.unstubAllGlobals();
});

const site = (path: string, body?: unknown) =>
  fetch(`${base}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${ACCOUNT_KEY}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const saved = async () =>
  ((await (await site(`/account/provider-keys?user=${USER}`)).json()) as { keys: unknown[] }).keys;

describe('provider keys', () => {
  it('saves a key as ciphertext and shows only its last four characters', async () => {
    const res = await site('/account/provider-keys', {
      user: USER,
      provider: 'sync',
      key: SYNC_KEY,
    });
    expect(res.status).toBe(200);
    expect(await saved()).toEqual([{ provider: 'sync', ends: '3210' }]);
    expect(metadata.key_sync).toBeTruthy();
    expect(JSON.stringify(metadata)).not.toContain(SYNC_KEY);
  });

  it('takes a removed key out of WorkOS, and leaves the rest of the metadata', async () => {
    const res = await site('/account/provider-keys/remove', { user: USER, provider: 'sync' });
    expect(res.status).toBe(200);
    expect(metadata).toEqual({ first_client: 'claude-code' });
    expect(await saved()).toEqual([]);
  });
});
