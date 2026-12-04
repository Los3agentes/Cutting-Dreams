import {
  argsSchema,
  argsShape,
  CfError,
  EditArgs,
  type EditTool,
  KEEP_MS,
  span,
  type TimelineDoc,
  type TimelineOp,
  unknownKeys,
} from '@cuttingfloor/schema';
import {
  applyEdit,
  type FactsResolver,
  type MediaResolver,
  type OpOutcome,
  type TimelineResolver,
} from './edit.ts';
import { timelineIdOf } from './hash.ts';
import { GONE_TTL_MS, TIMELINES, TIMELINES_GONE } from './storage/collections.ts';
import type { Collection } from './storage/records.ts';
import type { Workspace } from './workspace.ts';

export const TIMELINE_TTL_MS = KEEP_MS.timeline;

/** How long the server remembers that a timeline expired, so a later lookup can say so. */
const GONE_DAYS = GONE_TTL_MS / 86_400_000;

/** Immutable, content-addressed timelines with a sliding TTL. */
export class TimelineStore {
  readonly #ws: Workspace;

  constructor(ws: Workspace) {
    this.#ws = ws;
  }

  #of(owner: string): Collection<TimelineDoc | V1Doc> {
    return this.#ws.records.collection(TIMELINES, { owner });
  }

  #id(id: string): string {
    if (!/^tl_[0-9a-f]{32}$/.test(id)) throw new CfError('bad_request', `Not a timeline id: ${id}`);
    return id;
  }

  /** Stores a document and returns its id. Storing the same document twice is a no-op. */
  async put(owner: string, doc: TimelineDoc): Promise<string> {
    const id = this.#id(await timelineIdOf(doc));
    const created = await this.#of(owner).insertOnce(id, doc);
    if (!created) await this.#of(owner).get(id, { touch: true });
    return id;
  }

  async get(owner: string, id: string): Promise<TimelineDoc> {
    const doc = await this.find(owner, id);
    if (doc) return doc;
    const gone = await this.#ws.records.collection(TIMELINES_GONE, { owner }).get(id);
    if (gone) {
      throw new CfError(
        'expired',
        `Timeline ${id} expired at ${gone.at}, ${span(TIMELINE_TTL_MS)} after its last use`,
        {
          hint: 'Pass the JSON from an earlier timeline.get to timeline.load to bring it back',
          detail: { timeline_id: id, at: gone.at },
        },
      );
    }
    // Not expired: an id this account never had (mistyped, made up, or another account's).
    throw new CfError('not_found', `No timeline ${id}`, {
      hint: `This account has had no timeline with this id in the last ${GONE_DAYS} days. Pass a timeline_id exactly as a result returned it (timeline.create, timeline.load or an edit); timeline.load brings one back from its JSON`,
      detail: { timeline_id: id },
    });
  }

  async find(owner: string, id: string): Promise<TimelineDoc | undefined> {
    const doc = await this.#of(owner).get(this.#id(id), { touch: true });
    return doc && migrate(doc);
  }

  async sweep(ttlMs = TIMELINE_TTL_MS): Promise<number> {
    let n = 0;
    for (const owner of await this.#ws.records.owners()) {
      const gone = this.#ws.records.collection(TIMELINES_GONE, { owner });
      // Each timeline's tombstone is written as it goes, before the next is removed.
      await this.#of(owner).expire(ttlMs, undefined, async (id) => {
        if (/^tl_[0-9a-f]{32}$/.test(id)) await gone.put(id, { at: new Date().toISOString() });
        n += 1;
      });
      await gone.expire(GONE_DAYS * 86_400_000);
    }
    return n;
  }
}

/** A version 1 document: clips had no `type` and no compositing settings. */
type V1Doc = Omit<TimelineDoc, 'version'> & { version: 1 };

/** Brings a stored document up to the current version. Its id stays the handle it was stored under. */
export function migrate(doc: TimelineDoc | V1Doc): TimelineDoc {
  if (doc.version === 2) return doc;
  return {
    ...doc,
    version: 2,
    tracks: doc.tracks.map((t) => ({
      ...t,
      clips: t.clips.map((c) => ({
        ...c,
        type: 'media' as const,
        media_id: (c as { media_id: string }).media_id,
      })),
    })),
  };
}

export interface BatchOp {
  tool: EditTool;
  args: Record<string, unknown>;
}

export interface EditOutcome {
  doc: TimelineDoc;
  outcome: OpOutcome;
  results: Array<Pick<OpOutcome, 'clip_id' | 'clip_ids' | 'track_id'> & { tool: string }>;
}

/**
 * Applies edits to a copy of `base` and returns the new document, its parent set to `baseId`.
 * Later ops can use ids made by earlier ones: `{"$ref": "ops[2].clip_id"}` or
 * `{"$ref": "ops[0].clip_ids[1]"}`. All ops apply or none do.
 */
export function runEdits(
  base: TimelineDoc,
  baseId: string,
  ops: BatchOp[],
  media: MediaResolver,
  record: TimelineOp,
  timelines?: TimelineResolver,
  facts?: FactsResolver,
): EditOutcome {
  const doc = structuredClone(base);
  const results: EditOutcome['results'] = [];
  let last: OpOutcome | undefined;
  const warnings: string[] = [];
  ops.forEach((op, index) => {
    const resolved = resolveRefs(op.args, results, index);
    const extra = unknownKeys(argsSchema(op.tool), resolved);
    if (extra.length) {
      throw new CfError(
        'bad_request',
        `ops[${index}] (${op.tool}): ${op.tool} takes no ${extra.map((e) => e.path).join(', ')}`,
        { hint: `${op.tool} args: ${argsShape(op.tool)}` },
      );
    }
    const parsed = EditArgs[op.tool].safeParse(resolved);
    if (!parsed.success) {
      throw new CfError(
        'bad_request',
        `ops[${index}] (${op.tool}): ${parsed.error.issues.map((i) => `${i.path.join('.') || 'args'}: ${i.message}`).join('; ')}`,
        { hint: `${op.tool} args: ${argsShape(op.tool)}` },
      );
    }
    try {
      last = applyEdit(doc, op.tool, parsed.data as never, media, timelines, facts);
    } catch (error) {
      if (error instanceof CfError && ops.length > 1) {
        throw new CfError(error.code, `ops[${index}] (${op.tool}): ${error.message}`, {
          ...(error.hint ? { hint: error.hint } : {}),
          detail: { ...error.detail, op_index: index },
        });
      }
      throw error;
    }
    warnings.push(...last.warnings);
    results.push({
      tool: op.tool,
      ...(last.clip_id ? { clip_id: last.clip_id } : {}),
      ...(last.clip_ids ? { clip_ids: last.clip_ids } : {}),
      ...(last.track_id ? { track_id: last.track_id } : {}),
    });
  });
  if (!last) throw new CfError('bad_request', 'No ops to apply');
  doc.parent = baseId;
  doc.op = record;
  return { doc, outcome: { ...last, warnings }, results };
}

function resolveRefs(value: unknown, results: EditOutcome['results'], index: number): unknown {
  if (Array.isArray(value)) return value.map((v) => resolveRefs(v, results, index));
  if (value && typeof value === 'object') {
    const ref = (value as { $ref?: unknown }).$ref;
    if (typeof ref === 'string' && Object.keys(value).length === 1)
      return lookupRef(ref, results, index);
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, resolveRefs(v, results, index)]),
    );
  }
  return value;
}

function lookupRef(ref: string, results: EditOutcome['results'], index: number): string {
  const m = /^ops\[(\d+)\]\.(clip_id|track_id|clip_ids\[(\d+)\])$/.exec(ref);
  if (!m) {
    throw new CfError('bad_request', `Bad $ref "${ref}" in ops[${index}]`, {
      hint: 'Use ops[N].clip_id, ops[N].track_id or ops[N].clip_ids[M]',
    });
  }
  const target = Number(m[1]);
  if (target >= index)
    throw new CfError(
      'bad_request',
      `ops[${index}] refers to ops[${target}], which has not run yet`,
    );
  const r = results[target];
  const value =
    m[3] !== undefined
      ? r?.clip_ids?.[Number(m[3])]
      : m[2] === 'clip_id'
        ? r?.clip_id
        : r?.track_id;
  if (!value) throw new CfError('bad_request', `ops[${target}] made no ${m[2]} for $ref "${ref}"`);
  return value;
}
