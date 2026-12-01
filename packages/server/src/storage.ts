import type { Workspace } from '@cuttingfloor/core';
import { mediaOrigin } from '@cuttingfloor/engine';
import {
  CfError,
  expiry,
  KEEP_MS,
  KEEP_THEN,
  MEDIA_LIST_LIMIT,
  type MediaListResult,
  span,
} from '@cuttingfloor/schema';
import type * as z from 'zod/v4';
import type { OwnerLimits } from './meter.ts';
import type { Runtime } from './runtime.ts';
import type { UploadVia } from './uploads.ts';

/**
 * Bytes an owner keeps on the server: every file under their folder, a shared one once. The
 * server's own call log (calls.ts) is not theirs and does not count.
 */
export function storedBytes(ws: Workspace, owner: string): Promise<number> {
  return ws.blobs.usage(owner);
}

export interface Storage {
  used_bytes: number;
  max_bytes: number | null;
}

export async function storageOf(
  ws: Workspace,
  owner: string,
  limits: OwnerLimits | undefined,
): Promise<Storage> {
  return { used_bytes: await storedBytes(ws, owner), max_bytes: limits?.storageBytes ?? null };
}

/**
 * The bytes the owner may still add within their account's storage, or undefined without a cap.
 * Refuses when there is no room, or less than `need`.
 */
export async function storageRoom(
  ws: Workspace,
  owner: string,
  limits: OwnerLimits | undefined,
  need?: number,
): Promise<number | undefined> {
  const cap = limits?.storageBytes;
  if (cap === undefined) return undefined;
  const used = await storedBytes(ws, owner);
  const room = Math.max(0, cap - used);
  if (room > 0 && (need === undefined || need <= room)) return room;
  throw new CfError(
    'quota_exceeded',
    need !== undefined && room > 0
      ? `The file is ${gb(need)}; the account's storage has ${gb(room)} left of ${gb(cap)}`
      : `The account's storage is full: ${gb(used)} of ${gb(cap)}`,
    {
      hint: `Files expire on their own: uploads ${span(KEEP_MS.upload)} after they were sent, media ${span(KEEP_MS.media)} after last use, exports ${span(KEEP_MS.job)} after they finish. media.delete removes media you no longer need, or wait for older files to go${limits?.account ? ` (storage sizes: ${limits.account})` : ''}`,
      detail: {
        used_bytes: used,
        max_bytes: cap,
        ...(limits?.account ? { account: limits.account } : {}),
      },
    },
  );
}

/** Starts an upload within the owner's storage: the signed URL to send one file to. */
export async function startUpload(
  rt: Runtime,
  owner: string,
  name: string,
  bytes: number | undefined,
  limits: OwnerLimits | undefined,
  via?: UploadVia,
): Promise<{
  upload_id: string;
  url: string;
  expires_at: string;
  expiry: string;
  max_bytes: number;
}> {
  const room = await storageRoom(rt.ws, owner, limits, bytes);
  const made = await rt.uploads.create(owner, name, bytes, room, via);
  return { ...made, expiry: expiry(Date.parse(made.expires_at), KEEP_THEN.upload) };
}

/** What the owner holds: media, uploads not imported yet, and storage against the cap. */
export async function listHeld(
  rt: Runtime,
  owner: string,
  limits: OwnerLimits | undefined,
  /** Part of a name, any case: only what holds it. */
  name?: string,
  /** A page of media, most recently used first, and where the page of uploads starts. */
  page: { limit: number; offset: number; uploadOffset?: number } = {
    limit: MEDIA_LIST_LIMIT,
    offset: 0,
  },
): Promise<z.infer<typeof MediaListResult>> {
  const [allMedia, allUploads, storage] = await Promise.all([
    rt.media.list(owner),
    rt.uploads.list(owner),
    storageOf(rt.ws, owner, limits),
  ]);
  const wanted = name?.toLowerCase();
  const holds = (n: string) => !wanted || n.toLowerCase().includes(wanted);
  const media = allMedia.filter((r) => holds(r.name));
  const uploads = allUploads.filter((u) => holds(u.name));
  const from = page.uploadOffset ?? 0;
  return {
    next_offset: page.offset + page.limit < media.length ? page.offset + page.limit : null,
    media: await Promise.all(
      media.slice(page.offset, page.offset + page.limit).map(async (r) => ({
        media_id: r.media_id,
        name: r.name,
        status: r.status,
        kind: r.probe?.kind ?? null,
        duration_seconds: r.probe?.duration ?? null,
        origin: mediaOrigin(r),
        from:
          'upload' in r.source
            ? 'upload'
            : 'url' in r.source
              ? 'url'
              : 'path' in r.source
                ? 'path'
                : 'job' in r.source
                  ? 'render'
                  : 'created',
        bytes: r.size,
        created_at: r.created_at,
        expires_at: r.expires_at,
        expiry: expiry(Date.parse(r.expires_at), KEEP_THEN.media),
        ...(rt.gate ? await rt.gate.state(owner, r.media_id) : {}),
      })),
    ),
    media_count: media.length,
    uploads: uploads
      .slice(from, from + MEDIA_LIST_LIMIT)
      .map((u) => ({ ...u, expiry: expiry(Date.parse(u.expires_at), KEEP_THEN.upload) })),
    upload_count: uploads.length,
    next_upload_offset: from + MEDIA_LIST_LIMIT < uploads.length ? from + MEDIA_LIST_LIMIT : null,
    storage,
  };
}

function gb(bytes: number): string {
  return `${(bytes / 1e9).toFixed(bytes < 1e9 ? 2 : 1)} GB`;
}
