import { createHash } from 'node:crypto';

/** SHA-256 of a document's text, the same whatever the line endings. */
export function documentHash(markdown: string): string {
  return createHash('sha256').update(markdown.replace(/\r\n/g, '\n')).digest('hex');
}
