/**
 * Documentation consistency checks.
 *
 * Every version the app shows for a document (src/docVersions.ts) must
 * match the "| **Version** |" row in that document, and every document
 * listed must exist. Catches the drift where the Documentation page said
 * v1.15 / v2.9 / v1.9 while the files said 2.0 / 3.0 / 2.0.
 *
 * Each document's downloadable PDF must also exist and have been built from
 * the document's current text (npm run docs:pdf).
 *
 * Usage: npx tsx tests/regression_docs.ts   (non-zero exit on failure)
 */
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { DOCUMENTS } from '../src/docVersions';
import { documentHash } from '../scripts/doc-hash';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

let failures = 0;
const sourcesPath = join(REPO_ROOT, 'public', 'docs', 'pdf-sources.json');
const pdfSources: Record<string, string> = existsSync(sourcesPath) ? JSON.parse(readFileSync(sourcesPath, 'utf-8')) : {};
for (const doc of DOCUMENTS) {
  const path = join(REPO_ROOT, 'public', 'docs', `${doc.slug}.md`);
  if (!existsSync(path)) {
    failures++;
    console.log(`  FAIL  ${doc.id}: ${path} does not exist`);
    continue;
  }
  const text = readFileSync(path, 'utf-8');
  if (!existsSync(path.replace(/\.md$/, '.pdf')) || pdfSources[doc.slug] !== documentHash(text)) {
    failures++;
    console.log(`  FAIL  ${doc.id}: its PDF is missing or out of date. Run: npm run docs:pdf`);
  }
  const match = text.match(/\|\s*\*\*Version\*\*\s*\|\s*([^|]+?)\s*\|/);
  const fileVersion = match?.[1];
  if (fileVersion !== doc.version) {
    failures++;
    console.log(`  FAIL  ${doc.id}: app shows v${doc.version}, document says ${fileVersion ?? '(no Version row)'}`);
  }
}

if (failures > 0) {
  console.error(`\n${failures} documentation check failure(s).`);
  process.exit(1);
}
console.log('Documentation versions match and PDFs are up to date.');
