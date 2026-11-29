import {
  errorResult,
  type FileJobStore,
  type Job,
  type JobEstimate,
  type JobResult,
} from '@cuttingfloor/jobs';
import { CfError, RESULT_SUMMARY_ITEMS, restateExpiry } from '@cuttingfloor/schema';
import { TASKS_EXTENSION_ID_V2 } from '@modelcontextprotocol/ext-tasks/core/v2';
import type { CallToolResult } from '@modelcontextprotocol/server';

/** The shortest pause a Tasks client is asked to leave between reads. */
export const POLL_INTERVAL_MS = 1000;

/** A successful tool result: structured content plus the same JSON as text for older clients. */
export function ok(structured: object, extra: CallToolResult['content'] = []): CallToolResult {
  return {
    content: [...extra, { type: 'text', text: JSON.stringify(structured) }],
    structuredContent: structured as Record<string, unknown>,
  };
}

/**
 * A stored result read again later (job.get, a task's result): each `expiry` sentence is said
 * again as of now from the `kept_until` (or `expires_at`) beside it, so "in X days" stays true.
 */
export function freshExpiry<T>(value: T, now = Date.now()): T {
  if (Array.isArray(value)) return value.map((v) => freshExpiry(v, now)) as T;
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = freshExpiry(v, now);
  const until = Date.parse(String(out.kept_until ?? out.expires_at));
  if (typeof out.expiry === 'string' && !Number.isNaN(until))
    out.expiry = restateExpiry(out.expiry, until, now);
  return out as T;
}

/** A stored tool result with its expiry sentences as of now, in its text as well. */
export function freshResult(result: CallToolResult, now = Date.now()): CallToolResult {
  const structured = result.structuredContent;
  if (!structured) return result;
  const fresh = freshExpiry(structured, now);
  const text = JSON.stringify(structured);
  return {
    ...result,
    content: result.content.map((c) =>
      c.type === 'text' && c.text === text ? { ...c, text: JSON.stringify(fresh) } : c,
    ),
    structuredContent: fresh,
  };
}

/** Domain errors become `isError` results; anything else is an engine error. */
export function toErrorResult(error: unknown): CallToolResult {
  const cf =
    error instanceof CfError
      ? error
      : new CfError('engine_error', error instanceof Error ? error.message : String(error));
  return errorResult(cf) as CallToolResult;
}

export function guard<A, C>(
  handler: (args: A, ctx: C) => Promise<CallToolResult>,
): (args: A, ctx: C) => Promise<CallToolResult> {
  return async (args, ctx) => {
    try {
      return await handler(args, ctx);
    } catch (error) {
      return toErrorResult(error);
    }
  };
}

interface RequestCtx {
  mcpReq: { envelope?: Record<string, unknown> };
}

/**
 * True when this request is on the 2026-07-28 protocol and the client declared the Tasks
 * extension in its per-request capabilities, so a long call may answer with a task.
 */
export function wantsTask(ctx: unknown): boolean {
  const envelope = (ctx as RequestCtx).mcpReq?.envelope;
  if (!envelope?.['io.modelcontextprotocol/protocolVersion']) return false;
  const caps = envelope['io.modelcontextprotocol/clientCapabilities'] as
    | { extensions?: Record<string, unknown> }
    | undefined;
  return Boolean(caps?.extensions?.[TASKS_EXTENSION_ID_V2]);
}

/** A span of seconds in words: "40 s", "3 min". */
const about = (seconds: number) =>
  seconds < 90 ? `${Math.max(1, Math.round(seconds))} s` : `${Math.round(seconds / 60)} min`;

/**
 * A working task's status in words, on one line: what it is doing, how far along when the job
 * says (and its own words don't already), and the time left or until it starts when there is an
 * estimate. A task has no progress number, so a Tasks client shows this.
 */
export function taskStatusMessage(job: Job, estimate?: JobEstimate): string | undefined {
  if (job.status !== 'working') return job.statusMessage;
  const parts = [job.statusMessage ?? 'working'];
  if (job.progress !== undefined && job.progress > 0 && !/\d\s*%/.test(parts[0] as string))
    parts.push(`${Math.round(Math.min(1, job.progress) * 100)}%`);
  // A job that tells its own time left (an export's encoder does) is not told a second one.
  const told = /\d\s*(s|min)\s+left/.test(parts[0] as string);
  if (!told && estimate?.secondsLeft !== undefined)
    parts.push(`about ${about(estimate.secondsLeft)} left`);
  else if (!told && estimate?.startsIn !== undefined)
    parts.push(`starts in about ${about(estimate.startsIn)}`);
  // The job's own words give way, so how far along it is always shows.
  const tail = parts.slice(1).join(', ');
  const room = TASK_STATUS_CHARS - (tail ? tail.length + 2 : 0);
  return [(parts[0] as string).slice(0, room).trimEnd(), ...(tail ? [tail] : [])].join(', ');
}
const TASK_STATUS_CHARS = 80;

/**
 * How long a Tasks client should leave between reads of a job: a second while it is young or
 * about to end, so short work and results arrive promptly, and longer once it has run a while.
 */
export function pollIntervalMs(job: Job, estimate?: JobEstimate, now = Date.now()): number {
  if (job.status !== 'working') return POLL_INTERVAL_MS;
  if (estimate?.secondsLeft !== undefined && estimate.secondsLeft <= 10) return POLL_INTERVAL_MS;
  const age = now - Date.parse(job.createdAt);
  return age < 10_000 ? POLL_INTERVAL_MS : age < 60_000 ? 2000 : 5000;
}

/** The task wire shape (io.modelcontextprotocol/tasks) for a job. */
export function toTask(job: Job, estimate?: JobEstimate) {
  const statusMessage = taskStatusMessage(job, estimate);
  return {
    taskId: job.id,
    status: job.status,
    ...(statusMessage ? { statusMessage } : {}),
    createdAt: job.createdAt,
    lastUpdatedAt: job.lastUpdatedAt,
    ttlMs: job.ttlMs,
    pollIntervalMs: pollIntervalMs(job, estimate),
  };
}

/** When the media a job makes works in edits: an import's while it processes, a made one's once done. */
function makes(tool: string): string {
  if (tool === 'media.import')
    return ' The media_id works in edits once the job reports processing.';
  if (tool.startsWith('create.')) return ' The media_id works in edits once the job is complete.';
  return '';
}

/** How a long-running tool answers: a task when the client opted in, otherwise a job handle. */
export function jobReply(job: Job, ctx: unknown): CallToolResult {
  if (wantsTask(ctx)) {
    return { ...toTask(job), resultType: 'task' } as unknown as CallToolResult;
  }
  const handle = {
    job_id: job.id,
    status: job.status,
    status_uri: `video://jobs/${job.id}`,
    ...(job.meta?.media_id ? { media_id: job.meta.media_id } : {}),
  };
  // A job already done (the same recipe or idempotency key again) answers in the same shape, its
  // result inside, so code that reads job_id and status never has to tell two shapes apart.
  const done = job.result as CallToolResult | undefined;
  if (job.status === 'completed' && done) {
    if (done.isError) return done;
    const text = JSON.stringify(done.structuredContent);
    return ok(
      { ...handle, result: done.structuredContent, hint: 'Completed: the result is in result' },
      done.content.filter((c) => !(c.type === 'text' && c.text === text)),
    );
  }
  return ok({
    ...handle,
    hint: `Running in the background.${makes(job.tool)} job.get reports its progress, and its result once complete.`,
  });
}

/**
 * Work done within the call (short enough not to need a job) still answers as a job: one recorded
 * completed with its result, so the reply has a job_id job.get reads, like every long tool's.
 */
export async function doneReply(
  store: FileJobStore,
  init: Parameters<FileJobStore['create']>[0],
  result: CallToolResult,
  ctx: unknown,
): Promise<CallToolResult> {
  if (result.isError) return result;
  const job = await store.create(init);
  return jobReply(
    await store.update(job, { status: 'completed', progress: 1, result: result as never }),
    ctx,
  );
}

/** How much of a finished job's result a view carries. */
export type ResultMode = 'full' | 'summary' | 'none';

/** What a job is for, from the ids it was started with. */
export function jobFor(job: Job) {
  const m = job.meta ?? {};
  const media = m.media_id ?? m.media;
  const made = Object.entries(m)
    .filter(([k]) => k.startsWith('stem_'))
    .map(([, v]) => v);
  const inputs = m.inputs ? m.inputs.split(',').filter(Boolean) : [];
  const out = {
    ...(media ? { media_id: media } : {}),
    ...(made.length ? { media_ids: made } : {}),
    ...(inputs.length ? { inputs } : {}),
    ...(m.timeline_id ? { timeline_id: m.timeline_id } : {}),
    ...(m.kind ? { kind: m.kind } : {}),
    ...(m.preset ? { preset: m.preset } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

/** Text in a result summary longer than this is cut. */
const SUMMARY_TEXT = 500;

/**
 * A result in brief: every list cut to its first items and long text cut short, with the path
 * and full length of each cut, so a status check stays small and says what it left out.
 */
export function summarize(value: unknown): { value: unknown; cut: Record<string, number> } {
  const cut: Record<string, number> = {};
  const at = (path: string, key: string | number) => (path ? `${path}.${key}` : String(key));
  const walk = (v: unknown, path: string): unknown => {
    if (Array.isArray(v)) {
      if (v.length > RESULT_SUMMARY_ITEMS) cut[path || '.'] = v.length;
      return v.slice(0, RESULT_SUMMARY_ITEMS).map((x, i) => walk(x, at(path, i)));
    }
    if (typeof v === 'string' && v.length > SUMMARY_TEXT) {
      cut[path || '.'] = v.length;
      return `${v.slice(0, SUMMARY_TEXT)}…`;
    }
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, at(path, k))]));
    }
    return v;
  };
  return { value: walk(value, ''), cut };
}

export function jobView(
  job: Job,
  options: { result?: ResultMode; estimate?: JobEstimate | undefined } = {},
) {
  const result = job.result as JobResult | undefined;
  const mode = options.result ?? 'full';
  const done = result && !result.isError && result.structuredContent;
  const what = jobFor(job);
  const estimate = job.status === 'working' ? options.estimate : undefined;
  return {
    job_id: job.id,
    tool: job.tool,
    // A tool error completes the MCP task, but to anyone reading a job it failed.
    status: result?.isError && job.status === 'completed' ? 'failed' : job.status,
    // The outcome straight after the status: a host may show its model only this object.
    ...(done && mode === 'full' ? { result: freshExpiry(result.structuredContent) } : {}),
    ...(done && mode === 'summary' ? { result_summary: summarize(result.structuredContent) } : {}),
    ...(result?.isError ? { error: result.structuredContent } : {}),
    ...(job.statusMessage ? { status_message: job.statusMessage } : {}),
    ...(job.progress !== undefined ? { progress: job.progress } : {}),
    ...(what ? { for: what } : {}),
    ...(estimate?.secondsLeft !== undefined ? { seconds_left: estimate.secondsLeft } : {}),
    ...(estimate?.startsIn !== undefined ? { starts_in_seconds: estimate.startsIn } : {}),
    created_at: job.createdAt,
    updated_at: job.lastUpdatedAt,
  };
}

/** What a wait watches: a job's status, so it answers when a job ends, not at each step. */
const statusOf = (job: Job | undefined) => (job ? job.status : '');
/** A job as a paced wait sees it: any step of progress or new message counts as a change. */
const stepOf = (job: Job | undefined) =>
  job ? `${job.status}\n${job.progress ?? ''}\n${job.statusMessage ?? ''}` : '';

/** How often a wait rereads the job files, for jobs another server runs. */
const WAIT_POLL_MS = 1000;

/**
 * Waits up to `seconds` for any of the jobs to change status (finish, fail or be cancelled),
 * and returns at once if none is working (a finished job will not change). Hears this server's own
 * writes as they happen, and rereads the files for jobs other servers run.
 */
/**
 * Pacing for code that asks about the same jobs over and over without waiting (seen: 447 asks in a
 * row, 0.1 s apart). A few quick repeats pass untouched; past PACE_FREE in a row, each ask for the
 * same jobs within PACE_GAP_MS of the last answer is held, PACE_STEP_SECONDS longer each time up
 * to PACE_MAX_SECONDS. A held ask answers at the job's next change of any kind (a step of
 * progress, a new message, its end), and nothing waits for a job that isn't running, so only a
 * loop slows down and a progress bar keeps moving.
 * In memory: a restart forgets it, which costs nothing.
 */
export const PACE_FREE = 5;
export const PACE_GAP_MS = 2000;
export const PACE_STEP_SECONDS = 2;
export const PACE_MAX_SECONDS = 10;
const paced = new Map<string, { at: number; streak: number }>();

/** The wait a job.get for `ids` gets: what it asked for, or more while it is looping. */
export function pacedWait(
  owner: string,
  ids: string[],
  asked: number,
  now = Date.now(),
): { seconds: number; paced: boolean } {
  const key = `${owner}\n${[...ids].sort().join(',')}`;
  const last = paced.get(key);
  const streak = last && now - last.at < PACE_GAP_MS ? last.streak + 1 : 0;
  if (paced.size > 10_000) paced.clear();
  paced.set(key, { at: now, streak });
  const over = streak - PACE_FREE;
  const pace = over > 0 ? Math.min(PACE_MAX_SECONDS, over * PACE_STEP_SECONDS) : 0;
  return pace > asked ? { seconds: pace, paced: true } : { seconds: asked, paced: false };
}

/** Marks when an answer for `ids` went out, so the next ask is timed from it. */
export function answered(owner: string, ids: string[], now = Date.now()): void {
  const entry = paced.get(`${owner}\n${[...ids].sort().join(',')}`);
  if (entry) entry.at = now;
}

export async function waitForChange(
  store: FileJobStore,
  owner: string,
  ids: string[],
  seconds: number,
  signal?: AbortSignal,
  /** Also end at any step of progress (a paced ask, so a progress bar keeps moving). */
  steps = false,
): Promise<void> {
  if (!(seconds > 0)) return;
  const stateOf = steps ? stepOf : statusOf;
  const first = await Promise.all(ids.map((id) => store.get(id, owner)));
  if (!first.some((j) => j?.status === 'working')) return;
  const before = new Map(ids.map((id, i) => [id, stateOf(first[i])]));
  await new Promise<void>((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      off();
      clearTimeout(timer);
      clearInterval(poll);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    const off = store.onChange((job) => {
      if (job.owner === owner && before.has(job.id) && stateOf(job) !== before.get(job.id))
        finish();
    });
    const timer = setTimeout(finish, seconds * 1000);
    const poll = setInterval(() => {
      void Promise.all(ids.map((id) => store.get(id, owner))).then(
        (now) => {
          if (now.some((j, i) => stateOf(j) !== before.get(ids[i] as string))) finish();
        },
        () => undefined,
      );
    }, WAIT_POLL_MS);
    signal?.addEventListener('abort', finish, { once: true });
  });
}

/**
 * What a reader of the structured result meets first (some hosts show their model only that):
 * which copy to offer and its links, then the rest. Key order is not part of the schema.
 */
export const LEAD = [
  'watermark_note',
  'final_url',
  'release_credits',
  'credits_left',
  'watermarked',
  'url',
  'page_url',
  'qa_note',
] as const;

/** Moves `keys` (those present) to the front of `out`, in place, the rest keeping their order. */
export function leadWith(out: Record<string, unknown>, keys: readonly string[]): void {
  const rest = { ...out };
  for (const k of Object.keys(out)) delete out[k];
  for (const k of keys) if (k in rest) out[k] = rest[k];
  for (const [k, v] of Object.entries(rest)) if (!(k in out)) out[k] = v;
}
