import DeleteAccount, { metadata } from '../delete-account/page.tsx';
import { legalMarkdown } from '../lib/legal-markdown.ts';

// /delete-account as Markdown, read from the page's own elements.
export const markdown = () => legalMarkdown(DeleteAccount, metadata);
