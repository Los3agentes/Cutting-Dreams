import {
  SkillsGetInput,
  SkillsGetResult,
  SkillsSearchInput,
  SkillsSearchResult,
} from '@cuttingfloor/schema';
import { findSkill, skills } from '@cuttingfloor/skills';
import type { McpServer } from '@modelcontextprotocol/server';
import { guard, ok } from '../result.ts';

// skills.search and skills.get: how to compose the tools for a common job, written down once
// (skills/*.md). Not editing primitives; discovery of how to use them (AGENTS.md).

/** The skill for checking an edit against the user's request; results met before delivery name it. */
export const QA_SKILL = 'how-to-qa-a-video-or-image-edit-before-delivery';

export const QA_SKILL_NOTE = `Before it goes to the user, check it against their request with the QA skill: skills.get {slug: "${QA_SKILL}"}.`;

/**
 * Every skill, ranked by fit to a request (in English), best first. Whether one fits is the
 * reader's judgment, from the descriptions: no score decides it.
 */
export async function rankedSkills(
  query: string,
): Promise<Array<{ slug: string; name: string; description: string }>> {
  const { index } = await skills();
  const ranked = (await index.search(query, index.list().length)).map((m) => ({
    slug: m.slug,
    name: m.name,
    description: m.description,
  }));
  // Keywords alone (no model) leave out skills sharing no word; they follow, by name.
  return [...ranked, ...index.list().filter((s) => !ranked.some((m) => m.slug === s.slug))];
}

export function registerSkillTools(server: McpServer): void {
  // Start loading now, so the first search does not wait for the model. A broken library
  // surfaces as the tools' error, not as an unhandled rejection.
  skills().catch(() => undefined);

  server.registerTool(
    'skills.search',
    {
      title: 'Find a skill',
      description:
        "Find step-by-step instructions for a common job, written for you to follow with these tools: cutting the pauses, ums and restarts out of a talking video, for one. Search in English, close to the user's words: every skill comes back ranked by fit, best first, a page at a time; with no query, in name order. Choose by description, read one with skills.get, then follow its Steps.",
      inputSchema: SkillsSearchInput,
      outputSchema: SkillsSearchResult,
      annotations: {
        title: 'Find a skill',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    guard(async (args) => {
      const { index } = await skills();
      const answer = args.query ? await rankedSkills(args.query) : index.list();
      const next = args.offset + args.limit;
      return ok({
        matched: Boolean(args.query),
        skills: answer.slice(args.offset, next),
        total: answer.length,
        next_offset: next < answer.length ? next : null,
      });
    }),
  );

  server.registerTool(
    'skills.get',
    {
      title: 'Read a skill',
      description:
        'The whole skill as Markdown: when to use it, what it needs, numbered Steps naming the tools to call, a decision table and the rules to keep. Follow the Steps in order.',
      inputSchema: SkillsGetInput,
      outputSchema: SkillsGetResult,
      annotations: {
        title: 'Read a skill',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    guard(async (args) => {
      const { library } = await skills();
      const s = findSkill(library.skills, args.slug);
      return ok({
        slug: s.slug,
        name: s.name,
        description: s.description,
        version: s.version,
        author: s.author,
        author_url: s.authorUrl,
        related: s.related,
        markdown: s.markdown,
      });
    }),
  );
}
