import { createHash } from 'node:crypto';
import { CfError, unknownKeys } from '@cuttingfloor/schema';
import type { McpServer } from '@modelcontextprotocol/server';
import { toErrorResult } from './result.ts';
import { SERVER_VERSION } from './version.ts';

/** The argument every tool call carries: the contract key of the tool list the caller holds. */
export const CONTRACT_ARG = 'contract';

const STALE = Symbol('stale tool list');
/** A call refused before it runs: the error is the tool's result. */
const REFUSED = Symbol('refused call');

const contracts = new WeakMap<McpServer, () => string>();

/** This server's contract key, for a view that calls its tools from inside the host. */
export function contractOf(server: McpServer): string {
  return contracts.get(server)?.() ?? '';
}

interface Listed {
  title?: string | undefined;
  description?: string | undefined;
  annotations?: unknown;
  input: StandardJson;
  output?: StandardJson;
}

/**
 * Every tool takes a required `contract` argument whose only allowed value is the hash of the
 * tool list (names, descriptions, annotations, input and output schemas, as advertised). Hosts
 * cache the list, and the model copies the key from the list it holds, so a call from a list
 * older than this server's sends another key or none, and is refused with a refresh before its
 * arguments are read: a field whose meaning changed can't run with an old caller's values. The
 * key changes only when the tool list does, so a release that leaves the tools alone needs no
 * refresh. Installed before compactSchemas, so it hashes what clients see.
 */
export function requireContract(server: McpServer, payer?: 'kazi'): void {
  const listed = new Map<string, Listed>();
  const key = () => contractKey(listed);
  contracts.set(server, key);
  const register = server.registerTool.bind(server);
  server.registerTool = ((
    name: string,
    config: Omit<Listed, 'input' | 'output'> & {
      inputSchema: StandardJson;
      outputSchema?: unknown;
    },
    handler: (...a: unknown[]) => unknown,
  ) => {
    listed.set(name, {
      title: config.title,
      description: config.description,
      annotations: config.annotations,
      input: config.inputSchema,
      ...(isStandard(config.outputSchema) ? { output: config.outputSchema } : {}),
    });
    return register(
      name,
      {
        ...config,
        inputSchema: rewriteJson(config.inputSchema, (j) => withContract(j, key())),
      } as never,
      (async (args: Record<PropertyKey, unknown>, ...rest: unknown[]) =>
        STALE in args
          ? toErrorResult(outdated(args[STALE], payer))
          : REFUSED in args
            ? toErrorResult(args[REFUSED])
            : handler(args, ...rest)) as never,
    );
  }) as typeof server.registerTool;
  const target = server as unknown as {
    validateToolInput: (tool: unknown, args: unknown, name: string) => Promise<unknown>;
  };
  const validate = target.validateToolInput.bind(server);
  target.validateToolInput = async (tool, args, name) => {
    if (!listed.has(name)) return validate(tool, args, name);
    const { [CONTRACT_ARG]: sent, ...rest } = (args ?? {}) as Record<string, unknown>;
    if (sent !== key()) return { [STALE]: sent };
    // A key the tool doesn't take is refused, not dropped, so a renamed field never runs on its
    // default. score.load takes a score as score.get gives it, whose derived fields it drops.
    if (OPEN_INPUT.has(name)) return validate(tool, rest, name);
    // The key covers every schema, so a process converts each tool's once.
    const id = `${key()}\0${name}`;
    let json = inputs.get(id);
    if (!json) {
      json = (listed.get(name) as Listed).input['~standard'].jsonSchema.input(TARGET);
      inputs.set(id, json);
    }
    const extra = unknownKeys(json, rest);
    if (extra.length) {
      const first = extra[0] as { path: string; known: string[] };
      return {
        [REFUSED]: new CfError(
          'bad_request',
          `${name} takes no ${extra.map((e) => e.path).join(', ')}`,
          {
            hint: `Arguments there: ${first.known.join(', ')}`,
            detail: { unknown: extra.map((e) => e.path) },
          },
        ),
      };
    }
    return validate(tool, rest, name);
  };
}

function withContract(json: unknown, key: string): unknown {
  const j = json as { properties?: Record<string, unknown>; required?: string[] };
  return {
    ...j,
    properties: { ...j.properties, [CONTRACT_ARG]: { type: 'string', const: key } },
    required: [...(j.required ?? []).filter((r) => r !== CONTRACT_ARG), CONTRACT_ARG],
  };
}

/**
 * The current key is never in the refusal: a model that copied it would send its old-list
 * arguments under the new key. Only a refreshed tool list carries it.
 */
function outdated(sent: unknown, payer?: 'kazi'): CfError {
  return new CfError(
    'tools_outdated',
    `This app's cuttingfloor tool list is out of date: the call carries ${typeof sent === 'string' ? `contract ${sent}` : 'no contract'}, and the tools are newer (cuttingfloor ${SERVER_VERSION}). Nothing ran.`,
    {
      // Kazi takes the new list on its own when the server's version changes: only a turn begun
      // before an update meets this.
      hint:
        payer === 'kazi'
          ? 'cuttingfloor was updated during this turn. Tell the user nothing ran; the next message has the new tools.'
          : 'Ask the user to refresh the cuttingfloor connection in this app (or remove it and add it again), then make the call again from the new tool list.',
      detail: { sent: typeof sent === 'string' ? sent : null },
    },
  );
}

/** Tools whose input is a document another tool returns, read for the fields it needs. */
const OPEN_INPUT = new Set(['score.load']);

/** Input schemas as JSON, by contract key and tool name, for the unknown-argument check. */
const inputs = new Map<string, unknown>();

/** Schemas change only with the code, so a process hashes a given tool list once. */
const keys = new Map<string, string>();
const TARGET = { target: 'draft-2020-12' };

function contractKey(listed: Map<string, Listed>): string {
  const names = [...listed.keys()].sort();
  const id = names.map((n) => `${n}\0${listed.get(n)?.description ?? ''}`).join('\0');
  const known = keys.get(id);
  if (known) return known;
  const tools = names.map((name) => {
    const t = listed.get(name) as Listed;
    const std = (s: StandardJson | undefined, io: 'input' | 'output') =>
      s?.['~standard'].jsonSchema[io](TARGET);
    return {
      name,
      title: t.title,
      description: t.description,
      annotations: t.annotations,
      input: std(t.input, 'input'),
      output: std(t.output, 'output'),
    };
  });
  const key = createHash('sha256').update(canonical(tools)).digest('hex').slice(0, 12);
  keys.set(id, key);
  return key;
}

/** JSON with object keys sorted, so the same list always gives the same text. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

export interface StandardJson {
  '~standard': {
    jsonSchema: {
      input: (o: unknown) => Record<string, unknown>;
      output: (o: unknown) => Record<string, unknown>;
    };
  };
}

export function isStandard(schema: unknown): schema is StandardJson {
  return Boolean((schema as Partial<StandardJson> | undefined)?.['~standard']?.jsonSchema);
}

export function rewriteJson<S extends StandardJson>(schema: S, fix: (json: unknown) => unknown): S {
  const std = schema['~standard'];
  const jsonSchema = {
    ...std.jsonSchema,
    input: (options: unknown) => fix(std.jsonSchema.input(options)),
    output: (options: unknown) => fix(std.jsonSchema.output(options)),
  };
  return new Proxy(schema, {
    get: (target, key, receiver) =>
      key === '~standard' ? { ...std, jsonSchema } : Reflect.get(target, key, receiver),
  });
}
