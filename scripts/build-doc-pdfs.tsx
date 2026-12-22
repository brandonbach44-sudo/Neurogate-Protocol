/**
 * Builds the downloadable PDF of each document in public/docs/.
 *
 * Renders the Markdown with the same library the Documentation page uses
 * and prints it with Google Chrome. The SHA-256 of each source document is
 * written to public/docs/pdf-sources.json, and tests/regression_docs.ts
 * fails if a document has changed since its PDF was built.
 *
 * Usage: npm run docs:pdf      (set CHROME_PATH if Chrome isn't found)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { DOCUMENTS } from '../src/docVersions';
import { documentHash } from './doc-hash';

const DOCS = fileURLToPath(new URL('../public/docs/', import.meta.url));

const chrome = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].find((p): p is string => Boolean(p) && existsSync(p!));
if (!chrome) {
  console.error('Google Chrome was not found. Install it, or set CHROME_PATH.');
  process.exit(1);
}

const css = (footer: string) => `
@page { size: Letter; margin: 0.8in 0.75in 0.8in;
  @bottom-left { content: "${footer}"; font: 8pt Helvetica, Arial, sans-serif; color: #6b7280; }
  @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 8pt Helvetica, Arial, sans-serif; color: #6b7280; } }
body { font: 10pt/1.5 Helvetica, Arial, sans-serif; color: #1f2937; margin: 0; }
h1 { font-size: 20pt; line-height: 1.2; color: #011F5B; margin: 0 0 12pt; padding-bottom: 8pt; border-bottom: 2px solid #6DD3CE; }
h2 { font-size: 14pt; color: #011F5B; margin: 20pt 0 6pt; }
h3 { font-size: 11.5pt; margin: 14pt 0 4pt; }
h4 { font-size: 10pt; margin: 10pt 0 4pt; }
h1, h2, h3, h4 { break-after: avoid; }
p, ul, ol { margin: 0 0 7pt; } ul, ol { padding-left: 18pt; } li { margin-bottom: 2pt; }
p, li { orphans: 2; widows: 2; }
a { color: #011F5B; }
hr { border: 0; border-top: 1px solid #e5e7eb; margin: 12pt 0; }
table { width: 100%; border-collapse: collapse; margin: 6pt 0 10pt; font-size: 8pt; line-height: 1.4; }
thead { display: table-header-group; }
th { background: #eef1f6; color: #011F5B; text-align: left; }
th, td { border: 1px solid #d1d5db; padding: 3.5pt 5pt; vertical-align: top; overflow-wrap: break-word; }
tr { break-inside: avoid; }
code { font: 0.9em Menlo, Consolas, "DejaVu Sans Mono", monospace; background: #f3f4f6; padding: 0 2pt; overflow-wrap: anywhere; }
pre { background: #f3f4f6; padding: 7pt 9pt; border-radius: 3pt; font-size: 7.5pt; line-height: 1.4; white-space: pre-wrap; break-inside: avoid; }
pre code { background: none; padding: 0; font-size: inherit; }
blockquote { margin: 6pt 0; padding-left: 10pt; border-left: 3px solid #6DD3CE; color: #374151; }
`;

const temp = mkdtempSync(join(tmpdir(), 'ng-pdf-'));
const sources: Record<string, string> = {};
for (const doc of DOCUMENTS) {
  const markdown = readFileSync(join(DOCS, `${doc.slug}.md`), 'utf-8');
  const field = (name: string) => markdown.match(new RegExp(`\\|\\s*\\*\\*${name}\\*\\*\\s*\\|\\s*([^|]+?)\\s*\\|`))?.[1] ?? '';
  const date = field('Effective Date') || field('Date');
  const body = renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm] }, markdown));
  const html = join(temp, `${doc.slug}.html`);
  const pdf = join(DOCS, `${doc.slug}.pdf`);
  writeFileSync(html, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${doc.id} v${doc.version}</title>` +
    `<style>${css(`${doc.id} v${doc.version}  |  ${date}  |  ${field('Status')}`)}</style></head><body>${body}</body></html>`);
  execFileSync(chrome, [
    '--headless', '--disable-gpu', '--no-sandbox', `--user-data-dir=${join(temp, 'profile')}`,
    '--no-pdf-header-footer', `--print-to-pdf=${pdf}`, pathToFileURL(html).href,
  ], { stdio: 'ignore' });
  sources[doc.slug] = documentHash(markdown);
  console.log(`${doc.id} v${doc.version} -> public/docs/${doc.slug}.pdf`);
}
writeFileSync(join(DOCS, 'pdf-sources.json'), `${JSON.stringify(sources, null, 2)}\n`);
rmSync(temp, { recursive: true, force: true });
