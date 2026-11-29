import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CfError } from '@cuttingfloor/schema';
import {
  bm25Score,
  type Embedder,
  findSkill,
  loadEmbedder,
  loadLibrary,
  parseSkill,
  piecesHash,
  readVectors,
  type Skill,
  SkillIndex,
  skillPieces,
  skills,
  termFrequencies,
  tokenize,
  writeVectors,
} from '@cuttingfloor/skills';
import { afterAll, describe, expect, it } from 'vitest';

/** Temp folders this file made, removed when it ends. */
const temps: string[] = [];
const temp = async (prefix: string) => {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};
afterAll(() => Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true }))));

// Hybrid search: BM25 over name + description, cosine over the pieces of what a skill is for
// (name, description sentences, When to use), never the Steps. A stand-in embedder
// maps words to a few meanings, so the semantic half is checked without the model; the model
// itself is checked where it is installed (the image).

const make = (
  name: string,
  description: string,
  extra = '',
  hidden = false,
  when = 'Someone asks for it.',
): Skill =>
  parseSkill(
    `---
name: ${name}
description: ${description}
version: 1
type: playbook
source: system
author: Ken Wiltshire${hidden ? '\nhidden: true' : ''}
---

# ${name}

## When to use
- ${when}

## Prerequisites
- The cuttingfloor MCP server is connected.

## Steps
1. The assistant should do it. ${extra}

## Decision table
| Situation | Do |
|---|---|
| Any | Do it |

## Required behavior
- Say what changed.
`,
    name,
  );

const SKILLS = [
  make(
    'cut-pauses-ums-and-restarts',
    'Cut the long pauses, the ums and the restarts from a talking video. Use to remove dead air or filler words.',
  ),
  make(
    'reframe-to-vertical',
    'Turn a wide video into a 9:16 one for Shorts, Reels and TikTok, keeping the speaker in frame.',
  ),
  make(
    'add-captions',
    'Put words on screen as the speaker says them. Use when someone asks for captions or subtitles.',
    // The Steps talk about pauses and ums a lot; search must not see them.
    'pauses ums ums ums pauses restarts filler dead air pauses ums',
  ),
  make('make-it-square', 'Make a video square for a feed.', '', false, 'Someone posts to a grid.'),
  make('secret-skill', 'Cut the ums, but hidden.', '', true),
];

/** Words to one of four meanings, so "tidy" and "filler" land together; others count for none. */
const MEANINGS: Record<string, number> = {
  ums: 0,
  um: 0,
  filler: 0,
  pauses: 0,
  tidy: 0,
  tighten: 0,
  vertical: 1,
  portrait: 1,
  shorts: 1,
  tiktok: 1,
  captions: 2,
  subtitles: 2,
  words: 2,
  grid: 3,
};
const standIn: Embedder = {
  async embed(texts) {
    return texts.map((t) => {
      const v = new Float32Array(4);
      for (const w of tokenize(t)) {
        const m = MEANINGS[w];
        if (m !== undefined) v[m] = (v[m] as number) + 1;
      }
      return v;
    });
  },
};

describe('BM25', () => {
  it('scores a document with the query terms above one without them', () => {
    const docs = ['remove the ums', 'add captions to a video'].map((d) =>
      termFrequencies(tokenize(d)),
    );
    const df = new Map<string, number>();
    for (const d of docs) for (const t of d.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    const q = termFrequencies(tokenize('ums'));
    const [a, b] = docs.map((d) => bm25Score(q, d, [...d.values()].length, 3.5, 2, df));
    expect(a).toBeGreaterThan(0);
    expect(b).toBe(0);
  });

  it('tokenizes to lowercase words, keeping hyphenated ones whole', () => {
    expect(tokenize("Cut the UM's, a talking-head!")).toEqual(['cut', 'the', 'um', 'talking-head']);
  });
});

describe('skill search', () => {
  it('finds a skill by its words with keywords only', async () => {
    const index = await SkillIndex.build(SKILLS, null);
    expect(index.semantic).toBe(false);
    const [first] = await index.search('remove the ums from my video');
    expect(first?.slug).toBe('cut-pauses-ums-and-restarts');
    expect(first?.semantic).toBeNull();
  });

  it('scores what a skill is for, never its Steps', async () => {
    const keywords = await SkillIndex.build(SKILLS, null);
    expect((await keywords.search('ums pauses filler')).map((m) => m.slug)).not.toContain(
      'add-captions',
    );
    const hybrid = await SkillIndex.build(SKILLS, standIn);
    const [first] = await hybrid.search('tidy it, the filler');
    expect(first?.slug).toBe('cut-pauses-ums-and-restarts');
    expect(first?.semantic).toBeGreaterThan(0.5);
    expect(
      (await hybrid.search('tidy it', 20)).find((m) => m.slug === 'add-captions')?.semantic,
    ).toBe(0);
  });

  it('scores a skill by its best piece, and a query by its best part', async () => {
    const index = await SkillIndex.build(SKILLS, standIn);
    // Only a When to use bullet of make-it-square says grid: no keyword, but its best piece fits.
    const [square] = await index.search('grid');
    expect(square?.slug).toBe('make-it-square');
    expect(square?.keyword).toBe(0);
    expect(square?.semantic).toBeGreaterThan(0.5);
    // One clause asks for captions, the other for nothing a skill does.
    const [first] = await index.search('Here is my trip. Add subtitles, and send it to Mum.');
    expect(first?.slug).toBe('add-captions');
    expect(first?.semantic).toBeGreaterThan(0.9);
  });

  it('splits what a skill is for into its pieces', () => {
    const skill = make('a-skill', 'Does one thing. Use when "asked" to.', '', false, 'They ask.');
    expect(skillPieces(skill)).toEqual([
      'a skill',
      'Does one thing.',
      'Use when "asked" to.',
      'They ask.',
    ]);
  });

  it('finds by meaning when no word matches', async () => {
    const keywords = await SkillIndex.build(SKILLS, null);
    expect(await keywords.search('portrait')).toEqual([]);
    const hybrid = await SkillIndex.build(SKILLS, standIn);
    expect(hybrid.semantic).toBe(true);
    const [first] = await hybrid.search('make it portrait');
    expect(first?.slug).toBe('reframe-to-vertical');
    expect(first?.semantic).toBeGreaterThan(0);
  });

  it('fuses both, best first, within the limit', async () => {
    const index = await SkillIndex.build(SKILLS, standIn);
    const found = await index.search('subtitles for my video', 1);
    expect(found).toHaveLength(1);
    expect(found[0]?.slug).toBe('add-captions');
    expect(found[0]?.score).toBeGreaterThan(0);
    expect(found[0]?.score).toBeLessThanOrEqual(1);
  });

  it('leaves hidden skills out of search', async () => {
    const index = await SkillIndex.build(SKILLS, standIn);
    const found = await index.search('secret skill hidden ums', 20);
    expect(found.map((m) => m.slug)).not.toContain('secret-skill');
  });

  it('falls back to keywords when the embedder fails', async () => {
    const broken: Embedder = {
      embed: async () => {
        throw new Error('no model');
      },
    };
    const index = await SkillIndex.build(SKILLS, broken);
    expect(index.semantic).toBe(false);
    const [first] = await index.search('remove the ums');
    expect(first?.slug).toBe('cut-pauses-ums-and-restarts');
  });

  it('returns nothing for an empty query', async () => {
    const index = await SkillIndex.build(SKILLS, standIn);
    expect(await index.search('   ')).toEqual([]);
  });
});

describe('stored vectors', () => {
  /** The stand-in, counting the texts it is asked to embed. */
  const counting = () => {
    const seen: string[] = [];
    const embedder: Embedder = {
      embed: async (texts) => {
        seen.push(...texts);
        return standIn.embed(texts);
      },
    };
    return { embedder, seen };
  };

  it('round-trips through the file exactly, keyed by slug with a hash of the text', async () => {
    const file = join(await temp('cf-vectors-'), 'vectors.json');
    expect(await writeVectors(SKILLS, standIn, file)).toBe(SKILLS.length);
    const json = JSON.parse(await readFile(file, 'utf8'));
    expect(Object.keys(json.skills).sort()).toEqual(SKILLS.map((s) => s.slug).sort());
    const stored = readVectors(file);
    const first = SKILLS[0] as Skill;
    expect(stored.get(first.slug)?.hash).toBe(piecesHash(skillPieces(first)));
    expect(stored.get(first.slug)?.vectors).toEqual(await standIn.embed(skillPieces(first)));
  });

  it('embeds only the query when every vector is stored and current', async () => {
    const file = join(await temp('cf-vectors-'), 'vectors.json');
    await writeVectors(SKILLS, standIn, file);
    const { embedder, seen } = counting();
    const index = await SkillIndex.build(SKILLS, embedder, readVectors(file));
    expect(index.vectors).toEqual({ stored: 4, computed: 0 });
    expect(seen).toEqual([]);
    const [first] = await index.search('make it portrait');
    expect(first?.slug).toBe('reframe-to-vertical');
    expect(seen).toEqual(['make it portrait']);
    await index.search('Make it portrait, then add subtitles.');
    expect(seen.slice(1)).toEqual([
      'Make it portrait, then add subtitles.',
      'Make it portrait',
      'then add subtitles.',
    ]);
  });

  it('re-embeds a skill whose text changed, and one with no vector', async () => {
    const file = join(await temp('cf-vectors-'), 'vectors.json');
    await writeVectors(SKILLS.slice(0, 2), standIn, file);
    const edited = SKILLS.map((s) =>
      s.slug === 'reframe-to-vertical' ? { ...s, description: `${s.description} Portrait.` } : s,
    );
    const { embedder, seen } = counting();
    const index = await SkillIndex.build(edited, embedder, readVectors(file));
    expect(index.vectors).toEqual({ stored: 1, computed: 3 });
    expect(seen.filter((t) => /^[a-z ]+$/.test(t))).toEqual([
      'reframe to vertical',
      'add captions',
      'make it square',
    ]);
  });

  it('reads a missing, broken or other-model file as no vectors', async () => {
    const dir = await temp('cf-vectors-');
    expect(readVectors(join(dir, 'none.json')).size).toBe(0);
    await writeFile(join(dir, 'broken.json'), '{');
    expect(readVectors(join(dir, 'broken.json')).size).toBe(0);
    await writeFile(
      join(dir, 'other.json'),
      JSON.stringify({
        model: 'other',
        dimensions: 1,
        skills: { a: { hash: 'x', vectors: ['AAAAAA=='] } },
      }),
    );
    expect(readVectors(join(dir, 'other.json')).size).toBe(0);
  });

  it('is unused without a model: keywords only', async () => {
    const file = join(await temp('cf-vectors-'), 'vectors.json');
    await writeVectors(SKILLS, standIn, file);
    const index = await SkillIndex.build(SKILLS, null, readVectors(file));
    expect(index.semantic).toBe(false);
    expect(index.vectors).toEqual({ stored: 0, computed: 0 });
  });
});

describe('a skill by slug', () => {
  it('finds hidden ones too, and points an unknown slug at search', () => {
    expect(findSkill(SKILLS, 'secret-skill').slug).toBe('secret-skill');
    try {
      findSkill(SKILLS, 'add-caption');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(CfError);
      expect((error as CfError).code).toBe('not_found');
      expect((error as CfError).hint).toMatch(/"add-captions"/);
    }
    expect(() => findSkill(SKILLS, 'zzz')).toThrow(/No skill "zzz"/);
  });
});

const loaded = await loadEmbedder();
const required = process.env.CUTTINGFLOOR_REQUIRE_ENGINES === '1';

describe('the local model', () => {
  it('is in the image', () => {
    if (required) expect(loaded.embedder, 'reason' in loaded ? loaded.reason : '').not.toBeNull();
  });

  it.skipIf(!required)(
    'ships every skill vector in the image, current',
    async () => {
      const { index, degraded } = await skills();
      expect(degraded).toBeNull();
      expect(index.vectors.computed).toBe(0);
      expect(index.vectors.stored).toBe(loadLibrary().skills.filter((s) => !s.hidden).length);
    },
    60_000,
  );
});
