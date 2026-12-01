import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { readableSize } from '@cuttingfloor/engine';
import yauzl, { type Entry, type ZipFile } from 'yauzl';

// A sent .zip, read as the files in it (uploads.ts stages each as an upload of its own). Only
// the files' bytes and names are taken: nothing is written by a path the archive gives, folders
// and links are passed over, and an archive in an archive stays a file. What the archive says
// each file's size is, is checked while it is read, so one that unpacks to more than it says
// stops there.

/** Most files one .zip is unpacked into: each becomes an upload with a record of its own. */
export const ZIP_FILES = 1000;

/** A .zip that is left as the one file it is, and why, in words for the person and the agent. */
export class ZipRefused extends Error {}

export interface ZipFileOut {
  /** The file's name: its own, or its folders too where two files in the .zip share a name. */
  name: string;
  /** Where it was unpacked to, under the folder given. */
  file: string;
  bytes: number;
}

const open = (file: string) =>
  new Promise<ZipFile>((resolve, reject) =>
    yauzl.open(file, { lazyEntries: true, autoClose: false }, (error, zip) =>
      error ? reject(error) : resolve(zip),
    ),
  );

const entries = (zip: ZipFile) =>
  new Promise<Entry[]>((resolve, reject) => {
    const found: Entry[] = [];
    zip.on('entry', (entry: Entry) => {
      found.push(entry);
      zip.readEntry();
    });
    zip.once('end', () => resolve(found));
    zip.once('error', reject);
    zip.readEntry();
  });

const read = (zip: ZipFile, entry: Entry) =>
  new Promise<Readable>((resolve, reject) =>
    zip.openReadStream(entry, (error, stream) => (error ? reject(error) : resolve(stream))),
  );

/** A link, by the Unix mode the archive keeps for the entry. */
const isLink = (entry: Entry) => ((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000;

/** What a system adds beside the files a person put in: not theirs to stage. */
const isClutter = (path: string) =>
  path.split('/').some((part) => part === '__MACOSX' || part.startsWith('.')) ||
  /(^|\/)(Thumbs\.db|desktop\.ini)$/i.test(path);

/**
 * Unpacks the files of the .zip at `file` into `dir` (an empty folder), in the archive's order.
 * `maxBytes` is the most they may come to. Rejects with ZipRefused when it is not a .zip that
 * can be unpacked whole; nothing is then to be used from `dir`.
 */
export async function unzip(file: string, dir: string, maxBytes: number): Promise<ZipFileOut[]> {
  const zip = await open(file).catch(() => {
    throw new ZipRefused('it could not be read as a .zip');
  });
  try {
    const all = await entries(zip).catch(() => {
      throw new ZipRefused('it could not be read as a .zip');
    });
    const files = all.filter(
      (e) => !e.fileName.endsWith('/') && !isLink(e) && !isClutter(e.fileName),
    );
    if (!files.length) throw new ZipRefused('it holds no files');
    if (files.some((e) => e.isEncrypted())) throw new ZipRefused('it is password-protected');
    if (files.length > ZIP_FILES) {
      throw new ZipRefused(
        `it holds ${files.length} files; a .zip of up to ${ZIP_FILES} is unpacked`,
      );
    }
    const total = files.reduce((sum, e) => sum + e.uncompressedSize, 0);
    if (total > maxBytes) {
      throw new ZipRefused(
        `its files come to ${readableSize(total)}; there is room for ${readableSize(maxBytes)}`,
      );
    }
    const base = (path: string) => path.slice(path.lastIndexOf('/') + 1);
    const shared = new Map<string, number>();
    for (const e of files) shared.set(base(e.fileName), (shared.get(base(e.fileName)) ?? 0) + 1);
    const out: ZipFileOut[] = [];
    for (const [i, entry] of files.entries()) {
      const own = base(entry.fileName);
      // Two files of one name in different folders keep their folders in the name.
      const name = ((shared.get(own) ?? 0) > 1 ? entry.fileName.split('/').join(' - ') : own)
        // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is removed
        .replace(/[\u0000-\u001f\u007f\\]/g, '')
        .trim()
        .slice(-200);
      const to = join(dir, String(i));
      try {
        await pipeline(await read(zip, entry), createWriteStream(to));
      } catch {
        throw new ZipRefused(`${own} in it could not be read`);
      }
      out.push({ name: name || `file ${i + 1}`, file: to, bytes: entry.uncompressedSize });
    }
    return out;
  } finally {
    zip.close();
  }
}
