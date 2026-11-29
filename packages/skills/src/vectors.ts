import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as z from 'zod/v4';
import { EMBED_MODEL, type Embedder } from './embed.ts';
import type { Skill } from './library.ts';

// The skills' vectors, computed when the image is built (scripts/write-vectors.ts) and shipped
// in it as one JSON file, so a server embeds only the query. A skill has one vector per piece of
// what it is for (skillPieces), stored as embedded, with a hash of the pieces: a skill that has
// changed since is ignored and recomputed in memory.

/** packages/skills/vectors.json; git-ignored, written per build. */
export const vectorsFile = (): string =>
  process.env.CUTTINGFLOOR_SKILLS_VECTORS ??
  join(dirname(fileURLToPath(import.meta.url)), '..', 'vectors.json');

export interface StoredVector {
  /** SHA-256 of the embedded pieces (piecesHash). */
  hash: string;
  /** One per piece, in skillPieces order, as the model gave them. */
  vectors: Float32Array[];
}

const VectorsFile = z.object({
  model: z.string(),
  dimensions: z.number().int().positive(),
  /** By slug. Each vector is little-endian float32, base64: exact, and a quarter of the size. */
  skills: z.record(z.string(), z.object({ hash: z.string(), vectors: z.array(z.string()).min(1) })),
});

/**
 * What a skill is for, in the pieces that are embedded one by one: its name in words, each
 * sentence of its description, and each "When to use" bullet (the requests it is for, in a
 * user's words). Search scores a skill by its best piece, so one sentence that fits is not
 * diluted by the others.
 */
export function skillPieces(s: Pick<Skill, 'name' | 'description' | 'body'>): string[] {
  const when = s.body.split(/^## When to use\s*$/m)[1]?.split(/^## /m)[0] ?? '';
  const bullets = when
    .split('\n')
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2).trim());
  return [s.name.replace(/-/g, ' '), ...sentences(s.description), ...bullets].filter(Boolean);
}

/** A text's sentences: split after . ! or ? where the next one starts with a capital. */
export const sentences = (text: string): string[] =>
  text
    .split(/(?<=[.!?])\s+(?=[A-Z"“])/)
    .map((s) => s.trim())
    .filter(Boolean);

export const textHash = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');

/** The hash a skill's stored vectors carry: of its pieces, in order. */
export const piecesHash = (pieces: string[]): string => textHash(pieces.join('\n'));

function encode(v: Float32Array): string {
  const bytes = Buffer.alloc(v.length * 4);
  for (let i = 0; i < v.length; i++) bytes.writeFloatLE(v[i] as number, i * 4);
  return bytes.toString('base64');
}

function decode(b64: string, dimensions: number): Float32Array | null {
  const bytes = Buffer.from(b64, 'base64');
  if (bytes.byteLength !== dimensions * 4) return null;
  const v = new Float32Array(dimensions);
  for (let i = 0; i < dimensions; i++) v[i] = bytes.readFloatLE(i * 4);
  return v;
}

/** Embeds every skill's pieces and writes the file. Returns how many skills it wrote. */
export async function writeVectors(
  skills: Skill[],
  embedder: Embedder,
  file: string = vectorsFile(),
): Promise<number> {
  const pieces = skills.map(skillPieces);
  const vectors = await embedder.embed(pieces.flat());
  const dimensions = vectors[0]?.length ?? 0;
  const out: z.infer<typeof VectorsFile> = { model: EMBED_MODEL, dimensions, skills: {} };
  let next = 0;
  for (const [i, skill] of skills.entries()) {
    const own = pieces[i] as string[];
    const mine = vectors.slice(next, next + own.length);
    next += own.length;
    if (mine.some((v) => v.length !== dimensions))
      throw new Error(`${skill.slug}: vector length differs`);
    out.skills[skill.slug] = { hash: piecesHash(own), vectors: mine.map(encode) };
  }
  await writeFile(file, `${JSON.stringify(out, null, 2)}\n`);
  return skills.length;
}

/**
 * The stored vectors by slug; empty when the file is missing, unreadable or from another model.
 * Whether one still fits its skill is the caller's check (the hash).
 */
export function readVectors(file: string = vectorsFile()): Map<string, StoredVector> {
  const out = new Map<string, StoredVector>();
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return out;
  }
  const parsed = VectorsFile.safeParse(raw);
  if (!parsed.success || parsed.data.model !== EMBED_MODEL) return out;
  for (const [slug, { hash, vectors }] of Object.entries(parsed.data.skills)) {
    const decoded = vectors.map((v) => decode(v, parsed.data.dimensions));
    if (decoded.every((v) => v)) out.set(slug, { hash, vectors: decoded as Float32Array[] });
  }
  return out;
}
