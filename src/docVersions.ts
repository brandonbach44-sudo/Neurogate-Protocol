/**
 * The documents shipped with the app (public/docs/*.md) and their current
 * versions, shown on the Documentation page. tests/regression_docs.ts fails if
 * a version here disagrees with the "| **Version** |" row in the
 * document itself, so bump both together. After editing a document, run
 * `npm run docs:pdf` to rebuild its PDF.
 */
export const DOCUMENTS = [
  { id: 'GOV-001', slug: 'gov-001', version: '2.11' },
  { id: 'SOP-BIDS-001', slug: 'sop-bids', version: '3.11' },
  { id: 'SOP-GUI-001', slug: 'sop-gui', version: '3.10' },
] as const;

export type DocumentId = (typeof DOCUMENTS)[number]['id'];

export function documentVersion(id: DocumentId): string {
  return DOCUMENTS.find(d => d.id === id)!.version;
}
