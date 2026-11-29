// What the model reads for a finished export.video: Markdown in plain words, beside the structured
// result (which stays exactly as the output schema says, for code and views). What to do with the
// user comes first: which copy they want, final before review, each with its link and price. Every
// other fact follows under "May also be relevant", so nothing the JSON said is lost.

import { QA_SKILL } from './tools/skills.ts';

const LEAD_KEYS = new Set([
  'url',
  'page_url',
  'final_url',
  'watermarked',
  'release_credits',
  'credits_left',
  'watermark_note',
  'qa_note',
  'width',
  'height',
  'fps',
  'duration_seconds',
  'mime_type',
]);

/** Keys said in words under "May also be relevant"; any other key is listed as it is. */
const SAID_KEYS = new Set([
  'expires_at',
  'kept_until',
  'expiry',
  'uri',
  'file',
  'bytes',
  'frames',
  'preset',
  'sha256',
  'fingerprint',
]);

const num = (x: number) => String(Math.round(x * 100) / 100);
const credits = (x: number) => `${num(x)} credit${x === 1 ? '' : 's'}`;

function clock(seconds: number): string {
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function size(bytes: number): string {
  if (bytes >= 1e9) return `${num(bytes / 1e9)} GB`;
  if (bytes >= 1e6) return `${num(bytes / 1e6)} MB`;
  if (bytes >= 1e3) return `${num(bytes / 1e3)} KB`;
  return `${bytes} B`;
}

function when(iso: unknown): string | undefined {
  const t = Date.parse(String(iso));
  if (Number.isNaN(t)) return undefined;
  return `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function nameOf(url: unknown): string {
  try {
    return decodeURIComponent(new URL(String(url)).pathname.split('/').pop() ?? '') || 'export';
  } catch {
    return 'export';
  }
}

function format(mime: unknown): string {
  const m = String(mime ?? '');
  const sub = m.split('/')[1] ?? '';
  return (
    { mp4: 'MP4', quicktime: 'MOV', gif: 'GIF', wav: 'WAV', mpeg: 'MP3' }[sub] ??
    (sub.toUpperCase() || 'file')
  );
}

/** The export's result in Markdown. `job` adds the job's own facts (id, status) to the list. */
export function exportText(
  out: Record<string, unknown>,
  job?: { id: string; status?: string; updated_at?: string },
): string {
  const name = nameOf(out.url);
  const audio = /^audio\//.test(String(out.mime_type ?? ''));
  const preview = out.preset === 'mp4_h264_fast';
  const lines: string[] = [];
  lines.push(preview ? `## Rendered a quick preview of ${name}` : `## Exported ${name}`, '');
  const shape = [
    typeof out.duration_seconds === 'number' ? clock(out.duration_seconds) : undefined,
    typeof out.width === 'number' && typeof out.height === 'number'
      ? `${out.width}×${out.height}`
      : undefined,
    typeof out.fps === 'number' && !audio ? `${num(out.fps)} fps` : undefined,
    format(out.mime_type),
    out.watermarked ? undefined : 'no watermark',
  ].filter(Boolean);
  lines.push(shape.join(' · '), '');

  const watch = audio ? 'Listen in a browser' : 'Watch in a browser';
  const reviewLinks = [
    `[Download](${out.url})`,
    ...(out.page_url ? [`[${watch}](${out.page_url})`] : []),
  ].join(' · ');
  const qa =
    typeof out.qa_note === 'string' && !preview
      ? `Before you send it, check it against what they asked for with the QA skill: skills.get {slug: "${QA_SKILL}"}.`
      : undefined;
  const price = typeof out.release_credits === 'number' ? out.release_credits : undefined;

  if (preview) {
    lines.push(
      'A quick render (mp4_h264_fast) for you to watch and check the cut.',
      '',
      reviewLinks,
    );
    if (out.watermarked)
      lines.push(
        '',
        "It has cuttingfloor's watermark (our logo on the picture), as every copy does until its watermark is removed.",
      );
  } else if (out.watermarked && price !== undefined) {
    const left = out.credits_left;
    const short = typeof left === 'number' && left < price;
    const has =
      typeof left === 'number'
        ? ` They have ${num(left)}${short ? ', not enough' : ''}.`
        : left === null
          ? ' Their account has no credit cap.'
          : '';
    lines.push('Ask the user which copy they want, and give them that link:', '');
    lines.push(
      `- **Final copy, without watermark** (no QA required): **${credits(price)}**.${has}`,
    );
    if (typeof out.final_url === 'string') {
      lines.push(
        short ? `  [See how to get credits](${out.final_url})` : `  [Download](${out.final_url})`,
        short
          ? '  The link shows how to get more; with enough credits it downloads the final copy.'
          : '  Opening this link uses the credits once. After that, every link to this file is the final copy.',
      );
    } else if (job) {
      lines.push(`  export.release {job_id: "${job.id}"} removes the watermark.`);
    }
    lines.push(
      `- **Review copy, with watermark** (cuttingfloor's logo on the picture): **free**`,
      `  ${reviewLinks}`,
    );
    if (qa) lines.push(`  - ${qa}`);
  } else {
    lines.push(reviewLinks);
    if (qa) lines.push('', qa);
  }

  // Everything else, in words where it has some.
  const also: string[] = [];
  const until = when(out.expires_at);
  if (until)
    also.push(
      `The links work until ${until}${job ? '; job.get gives fresh ones' : ''}.${
        typeof out.expiry === 'string'
          ? ` ${out.expiry}`
          : when(out.kept_until)
            ? ` The file is kept until ${when(out.kept_until)}.`
            : ''
      }`,
    );
  if (job) also.push(`Job \`${job.id}\`${job.status ? `, ${job.status}` : ''}`);
  if (typeof out.uri === 'string') also.push(`MCP resource \`${out.uri}\``);
  if (typeof out.file === 'string') also.push(`Written to ${out.file}`);
  const file = [
    typeof out.frames === 'number' ? `${out.frames.toLocaleString('en')} frames` : undefined,
    typeof out.bytes === 'number' ? size(out.bytes) : undefined,
    out.preset ? `preset \`${out.preset}\`` : undefined,
    out.mime_type ? `\`${out.mime_type}\`` : undefined,
  ].filter(Boolean);
  if (file.length) also.push(file.join(', '));
  if (out.sha256 || out.fingerprint)
    also.push(
      [
        out.sha256 ? `sha256 \`${out.sha256}\`` : undefined,
        out.fingerprint
          ? `fingerprint \`${out.fingerprint}\` (the same as media.get gives for this file once imported)`
          : undefined,
      ]
        .filter(Boolean)
        .join(', '),
    );
  if (preview && out.watermarked && price !== undefined)
    also.push(
      `Removing the watermark from this render costs ${credits(price)}${typeof out.final_url === 'string' ? ` (final_url: ${out.final_url})` : ''}`,
    );
  for (const [key, value] of Object.entries(out)) {
    if (LEAD_KEYS.has(key) || SAID_KEYS.has(key) || value === undefined) continue;
    also.push(`${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
  }
  if (also.length) lines.push('', '**May also be relevant**', ...also.map((a) => `- ${a}`));
  return lines.join('\n');
}
