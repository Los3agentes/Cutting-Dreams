import { describe, expect, it } from 'vitest';
import { call, connect, ok, SEQ_720P25, testRuntime } from './helpers.ts';

// Every tool requires a `contract` argument whose only allowed value is the hash of the tool
// list. A host's model copies it from the list the host cached, so a call from an older list
// (another key, or none from before the key existed) is refused with a refresh, before its
// arguments are read.

type Listed = {
  name: string;
  inputSchema: { properties?: Record<string, { const?: string }>; required?: string[] };
};

async function keyOf(client: Awaited<ReturnType<typeof connect>>): Promise<string> {
  const { tools } = (await client.listTools()) as { tools: Listed[] };
  return tools[0]?.inputSchema.properties?.contract?.const as string;
}

describe('contract key', () => {
  it('is required on every tool, one value for the whole list, the same on every connection', async () => {
    const { runtime } = await testRuntime();
    const { tools } = (await (await connect(runtime)).listTools()) as { tools: Listed[] };
    expect(tools.length).toBeGreaterThan(100);
    const keys = new Set(tools.map((t) => t.inputSchema.properties?.contract?.const));
    expect(keys.size).toBe(1);
    const [key] = keys;
    expect(key).toMatch(/^[0-9a-f]{12}$/);
    for (const t of tools) expect(t.inputSchema.required).toContain('contract');
    // A server with the same configuration lists the same tools, so the same key.
    const same = await testRuntime({
      mediaRoots: runtime.config.mediaRoots,
      exportsDir: runtime.config.exportsDir,
    });
    expect(await keyOf(await connect(same.runtime))).toBe(key);
  });

  it('changes with the text the model reads', async () => {
    // media.import names the media folder: another folder is another description, another key.
    const a = await testRuntime();
    const b = await testRuntime();
    expect(await keyOf(await connect(a.runtime))).not.toBe(await keyOf(await connect(b.runtime)));
  });

  it('runs a call that carries the current key', async () => {
    const { runtime } = await testRuntime();
    const client = await connect(runtime);
    const made = await ok(client, 'timeline.create', {
      sequence: SEQ_720P25,
      contract: await keyOf(client),
    });
    expect(made.timeline_id).toMatch(/^tl_/);
  });

  it('refuses a call with no key, before reading its arguments, and asks for a refresh', async () => {
    const { runtime } = await testRuntime();
    const logged: Array<{ tool: string; error?: { code: string } }> = [];
    runtime.onToolCall((_owner, entry) => logged.push(entry));
    const client = await connect(runtime);
    const key = await keyOf(client);
    // Arguments in a shape no current tool takes: the stale list is still what's reported.
    const res = await call(client, 'timeline.create', {
      contract: undefined,
      frames_per_second: 30,
    });
    expect(res.isError).toBe(true);
    expect(res.structured).toMatchObject({
      code: 'tools_outdated',
      detail: { sent: null },
    });
    // Never the current key: a model would copy it and send old arguments under it.
    expect(JSON.stringify(res.structured)).not.toContain(key);
    expect(String(res.structured.message)).toContain('Nothing ran');
    expect(String(res.structured.hint)).toMatch(/refresh the cuttingfloor connection/);
    // The refusal is in the call log, where a stale app shows up.
    expect(logged).toContainEqual(
      expect.objectContaining({
        tool: 'timeline.create',
        error: expect.objectContaining({ code: 'tools_outdated' }),
      }),
    );
  });

  it('refuses a call that carries an older list’s key, naming only the one it sent', async () => {
    const { runtime } = await testRuntime();
    const client = await connect(runtime);
    const res = await call(client, 'timeline.create', {
      sequence: SEQ_720P25,
      contract: '0123456789ab',
    });
    expect(res.isError).toBe(true);
    expect(res.structured).toMatchObject({
      code: 'tools_outdated',
      detail: { sent: '0123456789ab' },
    });
    expect(JSON.stringify(res.structured)).not.toContain(await keyOf(client));
  });

  it('gives each view the key, so a view calls the tools as the model does', async () => {
    const { runtime } = await testRuntime();
    const client = await connect(runtime);
    const key = await keyOf(client);
    for (const uri of [
      'ui://cuttingfloor/editor',
      'ui://cuttingfloor/player',
      'ui://cuttingfloor/library',
      'ui://cuttingfloor/sounds',
    ]) {
      const view = await client.readResource({ uri });
      const text = (view.contents[0] as { text: string }).text;
      expect(text, uri).not.toContain('__CONTRACT__');
      expect(text, uri).toContain(`contract: '${key}'`);
    }
  });
});
