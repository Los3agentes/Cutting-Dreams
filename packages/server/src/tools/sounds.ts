import {
  CfError,
  SHARED_SOUND_BYTES,
  SHARED_SOUND_SECONDS,
  SoundsListInput,
  SoundsListResult,
  SoundsShareInput,
  SoundsShareResult,
  SoundsUnshareInput,
  SoundsUnshareResult,
} from '@cuttingfloor/schema';
import type { McpServer } from '@modelcontextprotocol/server';
import { guard, ok } from '../result.ts';
import type { ServerDeps } from '../server.ts';
import { communitySoundPage, SHARES_PER_DAY } from '../sound-share.ts';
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
  "Publish one of the user's sounds in the community pack of the sound library: open to anyone to find, hear and use in their own edits for free, credited to author. Only for a sound the user made or owns and asked to share (their recording, beat, voice line or effect): they vouch that it is theirs to share, not cuttingfloor, and a sound people report is taken down.",
  `Takes an audio file (MP3, WAV, M4A, AAC, FLAC, OGG, Opus) up to ${SHARED_SOUND_SECONDS / 60} minutes and ${SHARED_SOUND_BYTES / 1024 ** 2} MB, published as it is; the user's own copy stays. Up to ${SHARES_PER_DAY} a day per account.`,
  'A file already in the library answers the sound it already is, unchanged.',
].join(' ');

export const SOUNDS_UNSHARE_DESCRIPTION =
  'Take a sound this account shared out of the community pack: it leaves the sound library and its public file is deleted. Media already imported from it stays. Only the account that shared it can.';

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
      outputSchema: SoundsShareResult,
      annotations: {
        title: 'Share a sound with the community',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        // It publishes: the sound is open to everyone once shared.
        openWorldHint: true,
      },
    },
    guard(async ({ source, ...meta }, ctx) => {
      const sound = await deps.runtime.shareSound(deps.owner(), source, meta, signalOf(ctx));
      return ok({ sound, page_url: communitySoundPage(sound.sound_id) });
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
    guard(async ({ sound_id }) => {
      const sharing = deps.runtime.sharing;
      if (!sharing) {
        throw new CfError('service_unavailable', 'Sounds are shared on cuttingfloor.ai only');
      }
      if (!(await sharing.unshare(deps.owner(), sound_id))) {
        throw new CfError('not_found', `No sound shared by this account has the id ${sound_id}`, {
          hint: 'Only the account that shared a sound takes it down',
        });
      }
      return ok({ sound_id, removed: true });
    }),
  );
}
