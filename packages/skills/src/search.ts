import { CfError } from '@cuttingfloor/schema';
import { bm25Score, termFrequencies, tokenize } from './bm25.ts';
import type { Embedder } from './embed.ts';
import type { Skill } from './library.ts';
import { piecesHash, type StoredVector, sentences, skillPieces } from './vectors.ts';

// Hybrid search over skills, as one-mcp searches playbooks (mcp-platform/src/playbooks/
// hybrid-search.ts there): cosine similarity of sentence embeddings, fused with BM25.
//
// Both signals score what a skill is for, never its Steps: long prose whose common words
// saturate BM25 and dilute the embedding (in one-mcp that once matched a restaurant question to
// calendar playbooks, MVP-72). BM25 reads the contract (name + description). The embedding is
// chunked in context, as one-mcp searches its history (web/src/lib/conversation-search there):
// each piece of the skill (skillPieces) is stored as 80% its own vector and 20% the skill's
// pooled one, the query is split into its sentences and clauses the same way, and a skill scores
// its best piece against its best part. Measured on the live model with real users' requests:
// the right skill came first 14 of 15 times (13 with one vector per contract), and the gap to
// the next skill about doubled ("check my edit before I send it", 0.80 against 0.28).

const SEMANTIC_WEIGHT = 0.6;
const BM25_WEIGHT = 0.4;
/** BM25 at or above this counts as a full keyword match. */
const BM25_SATURATION = 10;
/** A piece's or a query part's own share of its search vector; the rest is its whole. */
const FOCUS_WEIGHT = 0.8;
// No floor: every skill comes back ranked with its score, and the caller decides what fits.
// Seen with all-MiniLM-L6-v2: asks for a skill in other words score 0.27 to 0.39, generic
// video asks 0.15 to 0.23, off-topic ones below 0.1. Keywords alone (no model) need a match.

export interface SkillMatch {
  slug: string;
  name: string;
  description: string;
  score: number;
  /** Cosine of the query's best part and the skill's best piece; null without the model. */
  semantic: number | null;
  /** BM25 of the query against the contract, 0 to 1. */
  keyword: number;
}

interface Entry {
  skill: Skill;
  /** One search vector per piece; null without the model. */
  vectors: Float32Array[] | null;
  terms: Map<string, number>;
  length: number;
}

const words = (slug: string) => slug.replace(/-/g, ' ');

/** The same, for keywords, with the slug kept whole so a slug query matches exactly. */
const lexicalText = (s: Pick<Skill, 'slug' | 'name' | 'description'>) =>
  `${s.name} ${words(s.name)} ${words(s.slug)}\n${s.description}`;

function unit(v: Float32Array): Float32Array {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n);
  return n === 0 ? v : v.map((x) => x / n);
}

/** Cosine of two unit vectors. */
function dot(a: Float32Array, b: Float32Array): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += (a[i] as number) * (b[i] as number);
  return d;
}

/** The pooled direction of some vectors: the mean of their unit vectors, made unit. */
function pooled(vectors: Float32Array[]): Float32Array {
  const sum = new Float32Array(vectors[0]?.length ?? 0);
  for (const v of vectors) {
    const u = unit(v);
    for (let i = 0; i < u.length; i++) sum[i] = (sum[i] as number) + (u[i] as number);
  }
  return unit(sum);
}

/** A piece's search vector: FOCUS_WEIGHT of its own direction, the rest its whole's. */
function inContext(piece: Float32Array, whole: Float32Array): Float32Array {
  const own = unit(piece);
  const ctx = unit(whole);
  return unit(own.map((x, i) => FOCUS_WEIGHT * x + (1 - FOCUS_WEIGHT) * (ctx[i] as number)));
}

/** A query's parts: its sentences and clauses of two words or more, or the whole when it has one. */
function queryParts(query: string): string[] {
  const parts = sentences(query)
    .flatMap((s) => s.split(/[;—–,]/))
    .map((p) => p.trim().replace(/^and /i, ''))
    .filter((p) => p.split(/\s+/).length >= 2);
  return parts.length > 1 ? parts : [query];
}

/** The skills, indexed in memory. Built once: the library ships in the image and never changes. */
export class SkillIndex {
  readonly #entries: Entry[];
  readonly #embedder: Embedder | null;
  readonly #avgLength: number;
  readonly #df = new Map<string, number>();

  private constructor(entries: Entry[], embedder: Embedder | null) {
    this.#entries = entries;
    this.#embedder = embedder;
    this.#avgLength = entries.reduce((sum, e) => sum + e.length, 0) / (entries.length || 1);
    for (const e of entries)
      for (const t of e.terms.keys()) this.#df.set(t, (this.#df.get(t) ?? 0) + 1);
  }

  /**
   * Indexes the skills that are not hidden. A stored vector is used when its hash matches the
   * skill's text now; the rest are embedded here. Without an embedder, search is keywords only.
   */
  static async build(
    skills: Skill[],
    embedder: Embedder | null,
    stored: ReadonlyMap<string, StoredVector> = new Map(),
  ): Promise<SkillIndex> {
    const shown = skills.filter((s) => !s.hidden);
    let vectors: Float32Array[][] | null = null;
    let computed = 0;
    if (embedder) {
      const pieces = shown.map(skillPieces);
      const kept = shown.map((s, i) => {
        const hit = stored.get(s.slug);
        const own = pieces[i] as string[];
        return hit && hit.hash === piecesHash(own) && hit.vectors.length === own.length
          ? hit.vectors
          : null;
      });
      const missing = kept.flatMap((v, i) => (v ? [] : [i]));
      try {
        const fresh = missing.length
          ? await embedder.embed(missing.flatMap((i) => pieces[i] as string[]))
          : [];
        let next = 0;
        for (const i of missing) {
          const n = (pieces[i] as string[]).length;
          kept[i] = fresh.length >= next + n ? fresh.slice(next, next + n) : null;
          next += n;
        }
        computed = missing.length;
        vectors = kept.every((v) => v)
          ? (kept as Float32Array[][]).map((own) => {
              const whole = pooled(own);
              return own.map((v) => inContext(v, whole));
            })
          : null;
      } catch {
        vectors = null;
      }
    }
    const entries = shown.map((skill, i) => {
      const terms = termFrequencies(tokenize(lexicalText(skill)));
      let length = 0;
      for (const f of terms.values()) length += f;
      return { skill, vectors: vectors?.[i] ?? null, terms, length };
    });
    const index = new SkillIndex(entries, vectors ? embedder : null);
    index.vectors = vectors
      ? { stored: shown.length - computed, computed }
      : { stored: 0, computed: 0 };
    return index;
  }

  /** Where the skills' vectors came from: the stored file, or embedded when the index was built. */
  vectors: { stored: number; computed: number } = { stored: 0, computed: 0 };

  /** Whether the semantic half is on. */
  get semantic(): boolean {
    return this.#embedder !== null;
  }

  /** Every skill shown, by slug: the list a search that misses falls back to. */
  list(): Array<{ slug: string; name: string; description: string }> {
    return this.#entries
      .map((e) => ({ slug: e.skill.slug, name: e.skill.name, description: e.skill.description }))
      .sort((a, b) => a.slug.localeCompare(b.slug));
  }

  /** Best first, at most `limit`; empty when nothing fits. */
  async search(query: string, limit = 5): Promise<SkillMatch[]> {
    const q = query.trim();
    if (!q || !this.#entries.length) return [];
    // Hyphens split, so "talking-head" in a query matches "talking head" in a contract.
    const terms = termFrequencies(tokenize(q.replace(/-/g, ' ')));
    // The whole query, then each part in its context: one embedding call.
    let parts: Float32Array[] | null = null;
    if (this.#embedder) {
      try {
        const texts = queryParts(q);
        const got = await this.#embedder.embed(texts.length > 1 ? [q, ...texts] : [q]);
        const whole = got[0];
        parts = whole
          ? got.length > 1
            ? got.slice(1).map((p) => inContext(p, whole))
            : [unit(whole)]
          : null;
      } catch {
        parts = null;
      }
    }
    const n = this.#entries.length;
    return this.#entries
      .map((e): SkillMatch => {
        const bm25 = bm25Score(terms, e.terms, e.length, this.#avgLength, n, this.#df);
        const keyword = Math.min(bm25 / BM25_SATURATION, 1);
        let semantic: number | null = null;
        if (parts && e.vectors)
          for (const p of parts)
            for (const v of e.vectors) semantic = Math.max(semantic ?? -1, dot(p, v));
        const score =
          semantic === null ? keyword : SEMANTIC_WEIGHT * semantic + BM25_WEIGHT * keyword;
        return {
          slug: e.skill.slug,
          name: e.skill.name,
          description: e.skill.description,
          score,
          semantic,
          keyword,
        };
      })
      .filter((m) => m.semantic !== null || m.keyword > 0)
      .sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug))
      .slice(0, limit);
  }
}

/** A skill by slug, hidden ones included; an unknown slug says where to look. */
export function findSkill(skills: Skill[], slug: string): Skill {
  const skill = skills.find((s) => s.slug === slug);
  if (skill) return skill;
  const near = skills
    .filter((s) => !s.hidden)
    .map((s) => s.slug)
    .filter((s) => s.includes(slug) || slug.includes(s) || s.split('-')[0] === slug.split('-')[0]);
  throw new CfError('not_found', `No skill "${slug}"`, {
    detail: { slug },
    hint: near.length
      ? `Did you mean ${near.map((s) => `"${s}"`).join(', ')}? Or skills.search {query} in the user's words`
      : 'Find one with skills.search {query: "<what the user wants, in their words>"}',
  });
}
