import { markdownResponse } from '../lib/markdown.ts';
import { markdown } from './markdown.ts';

// The /delete-account page as Markdown, at /delete-account.md and for Accept: text/markdown on /delete-account.
export const dynamic = 'force-static';

export function GET() {
  return markdownResponse('/delete-account', markdown());
}
