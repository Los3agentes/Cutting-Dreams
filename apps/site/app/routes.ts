import { AGENTS, AGENTS_UPDATED } from '../content/agents.ts';
import { BLOG_UPDATED, blogPath, POSTS } from '../content/blog.ts';
import { DEMOS } from '../content/demos.ts';
import { FIXES, FIXES_UPDATED, fixPath } from '../content/fixes.ts';
import { GUIDES, guidePath } from '../content/guides.ts';
import { SKILLS, SKILLS_UPDATED } from '../content/skills.ts';
import { VERSUS } from '../content/versus.ts';
import { WALKTHROUGHS } from '../content/walkthroughs.ts';
import { WAYS_TITLE, WAYS_UPDATED } from '../content/ways.ts';

// Every public page, with the date its content last changed. The sitemap, llms.txt and the
// Markdown versions all read this list, so a new page is added in one place.
export type Route = { path: string; title: string; updated: string };

export const ROUTES: Route[] = [
  { path: '/', title: 'cuttingfloor: the video editing MCP server', updated: '2026-11-08' },
  {
    path: '/demos',
    title: 'Demos',
    updated:
      DEMOS.map((d) => d.uploaded)
        .sort()
        .at(-1) ?? '',
  },
  ...DEMOS.map((d) => ({ path: `/demos/${d.slug}`, title: d.title, updated: d.uploaded })),
  {
    path: '/alternatives',
    title: 'AI video editor your agent runs: a CapCut, Descript and VEED alternative',
    updated: '2026-10-29',
  },
  {
    path: '/mcp',
    title: 'What is MCP? How ChatGPT and Claude connect to a video editor',
    updated: '2026-11-07',
  },
  { path: '/features', title: 'Features', updated: '2026-11-01' },
  { path: '/pricing', title: 'Pricing', updated: '2026-11-01' },
  {
    path: '/connect',
    title: 'Connect cuttingfloor to Claude, ChatGPT, Codex, Cursor and more',
    updated: '2026-11-01',
  },
  { path: '/how-to-connect', title: WAYS_TITLE, updated: WAYS_UPDATED },
  {
    path: '/self-host',
    title: 'Run cuttingfloor yourself: free and open source',
    updated: '2026-11-01',
  },
  {
    path: '/compare',
    title: 'Compare AI video editing: MCP servers, APIs and editing apps',
    updated: '2026-11-01',
  },
  ...VERSUS.map((v) => ({
    path: `/compare/${v.slug}`,
    title: v.title,
    updated: v.updated,
  })),
  {
    path: '/agents',
    title: 'Edit videos with your AI agent: Kazi, Claude and ChatGPT',
    updated: AGENTS_UPDATED,
  },
  ...AGENTS.map((a) => ({ path: `/agents/${a.slug}`, title: a.title, updated: AGENTS_UPDATED })),
  ...GUIDES.map((g) => ({ path: guidePath(g), title: g.title, updated: g.updated })),
  {
    path: '/fixes',
    title: 'Common video editing problems, and how to fix them with AI',
    updated: FIXES_UPDATED,
  },
  ...FIXES.map((f) => ({ path: fixPath(f), title: f.problem, updated: FIXES_UPDATED })),
  { path: '/walkthroughs', title: 'Walkthroughs', updated: '2026-10-18' },
  ...WALKTHROUGHS.map((w) => ({
    path: `/walkthroughs/${w.slug}`,
    title: w.title,
    updated: w.updated,
  })),
  { path: '/blog', title: 'Blog', updated: BLOG_UPDATED },
  ...POSTS.map((p) => ({ path: blogPath(p), title: p.title, updated: p.updated })),
  { path: '/skills', title: 'Skills', updated: SKILLS_UPDATED },
  ...SKILLS.map((s) => ({ path: `/skills/${s.slug}`, title: s.title, updated: SKILLS_UPDATED })),
  { path: '/terms', title: 'Terms', updated: '2026-11-23' },
  { path: '/privacy', title: 'Privacy', updated: '2026-10-20' },
  { path: '/delete-account', title: 'Delete your account', updated: '2026-12-01' },
  { path: '/refunds', title: 'Refunds', updated: '2026-10-20' },
  { path: '/support', title: 'Support', updated: '2026-11-05' },
  { path: '/acceptable-use', title: 'Acceptable use', updated: '2026-10-20' },
];
