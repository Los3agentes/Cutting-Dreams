import { inlineJobContext, type JobContext } from '@cuttingfloor/jobs';
import {
  CfError,
  SHARED_SOUND_BYTES,
  SHARED_SOUND_SECONDS,
  SOUNDS_SHARE_LIMIT,
  SoundsListInput,
  SoundsListResult,
  SoundsShareInput,
  SoundsShareResult,
  SoundsUnshareInput,
  SoundsUnshareResult,
  withJob,
} from '@cuttingfloor/schema';
import type { McpServer } from '@modelcontextprotocol/server';
import { admitJob } from '../meter.ts';
import { doneReply, guard, jobReply, ok } from '../result.ts';
import type { ServerDeps } from '../server.ts';
import { communitySoundPage } from '../sound-share.ts';
import { SOUNDS_TOOL_META } from '../sounds-view.ts';

// sounds.list: the sound library (sound-library.ts) by page, or ranked by a sound in words.
// sounds.share and sounds.unshare: a sound of the user's into the library's community pack, and
// out of it again (sound-share.ts).

export const SOUNDS_LIST_DESCRIPTION = [
  "The sound library: sound effects to add to an edit (footsteps, impacts, whooshes, ambiences, weather, crowds, animals, vehicles, doors, weapons, interface and game sounds, meme and hype hits…) from CC0 and public-domain packs, free to use in anything, and the community pack: sounds creators shared for free (their own recordings, beats, voice lines, effects), each vouched for by its sharer, not cuttingfloor. These are sounds to add, not sounds in the user's media (media.analyze sounds and media.listen find those).",
  'With query, a sound in words: the closest sounds first, matched on their names and tags and on how they sound; each says its similarity (0–1) and whether the words matched. Without query: the library by category, by popular (most used in edits this week) or newest. Both page with offset (next_offset) and filter by category, pack and length; the result lists every category and pack.',
  "Each sound's url is its file as its pack published it, for media.import; loudness_lufs and peak_dbtp are measured from it, and the level in the mix is yours.",
  'Where the chat app shows it, the result is a player in which the user can search, hear each sound and pick one; to let them hear particular sounds, list them by sound_ids.',
].join(' ');

export const SOUNDS_SHARE_DESCRIPTION = [
  `Publish the user's sounds in the community pack of the sound library, up to ${SOUNDS_SHARE_LIMIT} in a call: open to anyone to find, hear and use in their own edits for free, each credited to its author. Only for sounds the user made or owns and asked to share (their recordings, beats, voice lines or effects): they vouch that these are theirs to share, not cuttingfloor, and a sound people report is taken down.`,
  `Each is an audio file (MP3, WAV, M4A, AAC, FLAC, OGG, Opus) up to ${SHARED_SOUND_SECONDS / 60} minutes and ${SHARED_SOUND_BYTES / 1024 ** 2} MB, published as it is; the user's own copy stays.`,
  'The result answers each sound in order: the sound as shared, or why that one was not, which leaves the others as they are. A file already in the library answers the sound it already is, unchanged.',
  'A few sounds answer at once; longer ones return a task or job.',
].join(' ');

export const SOUNDS_UNSHARE_DESCRIPTION =
  'Take sounds this account shared out of the community pack: each leaves the sound library and its public file is deleted. Media already imported from one stays. Only the account that shared a sound can; the result says which were removed.';

/** Sounds shared while the call waits; more are a job. */
const SHARE_INLINE = 3;

const signalOf = (ctx: unknown): AbortSignal =>
  (ctx as { mcpReq?: { signal?: AbortSignal } }).mcpReq?.signal ?? new AbortController().signal;

export function registerSoundTools(server: McpServer, deps: ServerDeps): void {
  server.registerTool(
    'sounds.list',
    {
      title: 'List and search sound effects',
      description: SOUNDS_LIST_DESCRIPTION,
      inputSchema: SoundsListInput,
      outputSchema: SoundsListResult,
      _meta: SOUNDS_TOOL_META,
      annotations: {
        title: 'List and search sound effects',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    guard(async (args, ctx) => ok(await deps.runtime.sounds.list(args, signalOf(ctx)))),
  );

  server.registerTool(
    'sounds.share',
    {
      title: 'Share a sound with the community',
      description: SOUNDS_SHARE_DESCRIPTION,
      inputSchema: SoundsShareInput,
      outputSchema: withJob(SoundsShareResult),
      annotations: {
        title: 'Share a sound with the community',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        // It publishes: the sounds are open to everyone once shared.
        openWorldHint: true,
      },
    },
    guard(async (args, ctx) => {
      const owner = deps.owner();
      const rt = deps.runtime;
      if (!rt.sharing) {
        throw new CfError('service_unavailable', 'Sounds are shared on cuttingfloor.ai only');
      }
      const total = args.sounds.length;
      const work = async ({ signal, progress }: JobContext) => {
        const shared = await rt.shareSounds(
          owner,
          args.sounds.map(({ source, ...meta }) => ({ from: source, meta })),
          signal,
          (done) => progress(done / total, `${done} of ${total}`),
        );
        return ok({
          sounds: shared.map((s) =>
            s instanceof CfError
              ? { error: { code: s.code, message: s.message, ...(s.hint ? { hint: s.hint } : {}) } }
              : { sound: s, page_url: communitySoundPage(s.sound_id) },
          ),
        });
      };
      const store = rt.jobs.store;
      const init = { owner, tool: 'sounds.share' };
      if (total <= SHARE_INLINE) {
        return doneReply(store, init, await work(inlineJobContext(signalOf(ctx))), ctx);
      }
      const admit = await admitJob(deps.limits);
      const job = await store.create({ ...init, statusMessage: 'starting' });
      rt.jobs.start(job, work as never, admit);
      return jobReply(job, ctx);
    }),
  );

  server.registerTool(
    'sounds.unshare',
    {
      title: 'Take down a shared sound',
      description: SOUNDS_UNSHARE_DESCRIPTION,
      inputSchema: SoundsUnshareInput,
      outputSchema: SoundsUnshareResult,
      annotations: {
        title: 'Take down a shared sound',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    guard(async ({ sound_ids }) => {
      const sharing = deps.runtime.sharing;
      if (!sharing) {
        throw new CfError('service_unavailable', 'Sounds are shared on cuttingfloor.ai only');
      }
      const owner = deps.owner();
      const sounds = [];
      for (const sound_id of sound_ids) {
        sounds.push({ sound_id, removed: await sharing.unshare(owner, sound_id) });
      }
      return ok({ sounds });
    }),
  );
}
