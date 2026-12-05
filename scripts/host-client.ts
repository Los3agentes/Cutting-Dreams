import { Client } from '@modelcontextprotocol/client';

type Args = Record<string, unknown> | undefined;
type Listed = { tools: Array<{ inputSchema?: { properties?: Record<string, unknown> } }> };

const keys = new WeakMap<object, string>();
let patched = false;

/** The name the REST gateway's in-process client gives (apps/hosted/src/rest.ts). */
const REST_CLIENT = 'cuttingfloor-rest';

/**
 * A test that holds the server in-process puts its key on the client here (contractOf), as if
 * the client had listed the tools: listing them all for each new client costs more than the calls.
 */
const KNOWN = Symbol.for('cuttingfloor.contract');

/**
 * Makes every SDK Client send the contract key the way a host's model does: copied from the
 * tool list it fetched (listed once first if it hasn't). A call that sets `contract` itself is
 * left alone, so a test can send an old key, or none (`contract: undefined`). So is the REST
 * gateway's own client, which sends the key itself, so tests see that it does.
 */
export function actLikeHost(): void {
  if (patched) return;
  patched = true;
  const proto = Client.prototype as unknown as {
    listTools: (...a: unknown[]) => Promise<Listed>;
    callTool: (params: { name: string; arguments?: Args }, ...rest: unknown[]) => Promise<unknown>;
  };
  const list = proto.listTools;
  const call = proto.callTool;
  proto.listTools = async function (this: object, ...a: unknown[]) {
    const page = await list.apply(this, a);
    const key = (page.tools[0]?.inputSchema?.properties?.contract as { const?: unknown })?.const;
    if (typeof key === 'string') keys.set(this, key);
    return page;
  };
  proto.callTool = async function (this: object, params, ...rest) {
    const own = (this as { _clientInfo?: { name?: string } })._clientInfo?.name === REST_CLIENT;
    if (own || (params.arguments && 'contract' in params.arguments))
      return call.call(this, params, ...rest);
    const known = (this as { [KNOWN]?: string })[KNOWN];
    if (known === undefined && !keys.has(this)) await proto.listTools.call(this);
    const key = known ?? keys.get(this);
    const args = key ? { ...params.arguments, contract: key } : params.arguments;
    return call.call(this, { ...params, ...(args ? { arguments: args } : {}) }, ...rest);
  };
}
