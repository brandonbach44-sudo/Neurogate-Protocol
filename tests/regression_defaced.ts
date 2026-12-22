/**
 * Undefaced originals are never exported.
 *
 * pydeface leaves "T1w.nii.gz" (which shows the face) beside
 * "T1w_defaced.nii.gz". Both used to be exported, as run-1 and run-2, with
 * the sidecar on the undefaced one. Each image here has its own pixel
 * value, so the checks read what was actually written, not just its name.
 *
 * Usage: npx tsx tests/regression_defaced.ts   (non-zero exit on failure)
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, relative } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { runNeuroGatePipeline } from '../src/cli/pipeline';
import { scanDirectory } from '../src/lib/adapters/scanDirectory';
import { runDetection, readJsonSidecars, readNiftiHeaders } from '../src/lib/detection';
import { findUndefacedOriginals, withoutDefacedMarker, isDefacedImage } from '../src/lib/detection/defacedPairs';
import { updateResult, bulkUpdateModality, removeFromMapping } from '../src/lib/mapping/detectionEdits';
import type { DetectionEditContext } from '../src/lib/mapping/detectionEdits';
import { isExportedPath } from '../src/lib/bids/bidsNaming';
import { validateBidsStructure } from '../src/lib/validation/bidsValidator';
import { createAuditLogger } from '../src/lib/audit/auditLogger';
import { createDefaultDatasetDescription } from '../src/types/metadata';
import { requiresDefacing } from '../src/types/detection';
import type { DetectionResult } from '../src/types/detection';
import type { DatasetStructure } from '../src/types/sessionStructure';

let failures = 0;
function check(ok: boolean, what: string) {
  if (!ok) { failures++; console.log(`  FAIL  ${what}`); }
}

const FACE = 200;
const DEFACED = 100;
const single: DatasetStructure = { presetId: 'single-session' };
const implant: DatasetStructure = { presetId: 'implant' };
const temps: string[] = [];

/** A small valid NIfTI-1 image whose voxels all equal `value`. */
function nifti(value: number, volumes = 1): Buffer {
  const n = 4 * 4 * 4 * volumes;
  const b = Buffer.alloc(352 + n, 0);
  b.writeInt32LE(348, 0);
  [volumes > 1 ? 4 : 3, 4, 4, 4, volumes, 1, 1, 1].forEach((d, i) => b.writeInt16LE(d, 40 + i * 2));
  b.writeInt16LE(2, 70);
  b.writeInt16LE(8, 72);
  b.writeFloatLE(352, 108);
  b.write('n+1\0', 344, 'latin1');
  b.fill(value, 352);
  return b;
}

function folder(files: Record<string, Buffer | string>): string {
  const root = mkdtempSync(join(tmpdir(), 'ng-defaced-'));
  temps.push(root);
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, 'study', path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, /\.gz$/.test(path) && Buffer.isBuffer(content) ? gzipSync(content) : content);
  }
  return join(root, 'study');
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]);
}

async function exportFolder(src: string, structure: DatasetStructure) {
  const out = join(dirname(src), 'out');
  const result = await runNeuroGatePipeline({
    sourceFolder: src, structure, outputDir: out,
    institutionConfig: { prefix: 'TEST', startingNumber: 1 },
    datasetDescription: { ...createDefaultDatasetDescription(), name: 'T', authors: ['A'] },
    defacingConfirmed: true, proceedDespiteWarnings: true, exportedBy: 'test',
  });
  const root = join(out, 'bids_output');
  const files = existsSync(root) ? walk(root) : [];
  const voxels = files.filter(f => f.endsWith('.nii.gz')).map(f => gunzipSync(readFileSync(f))[352]);
  return { result, out, voxels, names: files.map(f => relative(root, f).split('\\').join('/')).filter(f => f.startsWith('primary/')).sort() };
}

async function detect(src: string, structure: DatasetStructure): Promise<DetectionResult[]> {
  const files = await scanDirectory(src);
  return runDetection(files, await readJsonSidecars(files), undefined, structure, await readNiftiHeaders(files));
}

function context(results: DetectionResult[], structure: DatasetStructure): DetectionEditContext {
  const ref = { current: results };
  return { results: ref, commit: next => { ref.current = next; }, setSummary: () => {}, audit: createAuditLogger(), structure };
}

const mr = (series: string) => JSON.stringify({ Modality: 'MR', SeriesDescription: series, EchoTime: 0.003 });
const find = (rs: DetectionResult[], name: string) => rs.find(r => r.fileName === name)!;
const same = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  console.log('names');
  check(withoutDefacedMarker('T1w_defaced.nii.gz') === 'T1w.nii.gz', 'suffix stripped');
  check(withoutDefacedMarker('defaced_T1w.nii') === 'T1w.nii', 'prefix stripped');
  check(withoutDefacedMarker('T1w.nii.gz') === 'T1w.nii.gz', 'plain name unchanged');
  check(!isDefacedImage('undefaced.nii.gz') && !isDefacedImage('T1w_undefaced.nii.gz'), '"undefaced" is not "defaced"');
  check(!isDefacedImage('T1w_defaced.json'), 'a sidecar is not an image');
  const f = (relativePath: string) => ({ relativePath, name: relativePath.split('/').pop()! });
  check(findUndefacedOriginals([f('a/T1w.nii.gz'), f('b/T1w_defaced.nii.gz')]).size === 0, 'other folders are not paired');
  check(findUndefacedOriginals([f('a/T1w.nii'), f('a/t1w_DEFACED.nii.gz')]).size === 1, 'case and .nii/.nii.gz ignored');

  console.log('original + defaced + sidecar: only the defaced image is written, with the sidecar');
  {
    const src = folder({
      'sub01/MPRAGE_T1w.nii.gz': nifti(FACE), 'sub01/MPRAGE_T1w.json': mr('MPRAGE'), 'sub01/MPRAGE_T1w_defaced.nii.gz': nifti(DEFACED),
    });
    for (const [structure, ses] of [[single, ''], [implant, 'ses-preimplant/']] as const) {
      const { result, voxels, names, out } = await exportFolder(src, structure);
      check(result.status === 'exported', `${structure.presetId}: status ${result.status}`);
      check(voxels.length === 1 && voxels[0] === DEFACED, `${structure.presetId}: voxels ${voxels}`);
      const stem = `primary/sub-TEST001/${ses}anat/sub-TEST001_${ses.replace('/', '_')}T1w`;
      check(same(names.filter(n => n.includes('/anat/')), [`${stem}.json`, `${stem}.nii.gz`]), `${structure.presetId}: ${names}`);
      check(result.validationReport.issues.some(i => i.category === 'defacing' && /undefaced original/.test(i.title)), 'warning shown');
      const log = readFileSync(join(out, 'audit_log.json'), 'utf-8');
      check(log.includes('undefaced-originals-excluded'), 'audit entry written');
      check(!readFileSync(join(out, 'audit_log_shareable.json'), 'utf-8').includes('MPRAGE_T1w'), 'shareable log has no original names');
      rmSync(out, { recursive: true });
    }
  }

  console.log('original already deleted: the sidecar still follows the defaced image');
  {
    const { voxels, names, result } = await exportFolder(folder({
      'sub01/scan_3.json': mr('MPRAGE T1'), 'sub01/scan_3_defaced.nii.gz': nifti(DEFACED),
    }), single);
    check(voxels.length === 1, 'generic name classified from the sidecar');
    check(names.some(n => n.endsWith('_T1w.json')), `sidecar exported: ${names}`);
    check(!result.validationReport.issues.some(i => i.title === 'Orphaned JSON sidecar'), 'no orphan warning');
  }

  console.log('both sidecars present: the defaced image uses its own');
  {
    const { names, out } = await exportFolder(folder({
      'sub01/T1w.nii.gz': nifti(FACE), 'sub01/T1w.json': mr('T1 ORIG'),
      'sub01/T1w_defaced.nii.gz': nifti(DEFACED), 'sub01/T1w_defaced.json': mr('T1 OWN'),
    }), single);
    const json = names.filter(n => n.endsWith('.json'));
    check(json.length === 1 && readFileSync(join(out, 'bids_output', json[0]), 'utf-8').includes('T1 OWN'), `sidecars: ${json}`);
  }

  console.log('repeated scans, uncompressed images, several subjects');
  {
    const files: Record<string, Buffer | string> = {};
    for (const s of ['sub01', 'sub02']) for (const n of ['T1w_2', 'T1w_5', 'T2w_7', 'FLAIR_8']) {
      files[`${s}/${n}.nii`] = nifti(FACE);
      files[`${s}/${n}.json`] = mr(n);
      files[`${s}/${n}_defaced.nii`] = nifti(DEFACED);
    }
    const { voxels, names } = await exportFolder(folder(files), single);
    check(voxels.length === 8 && voxels.every(v => v === DEFACED), `voxels ${voxels}`);
    check(names.filter(n => n.endsWith('.json')).length === 8, 'every image keeps its sidecar');
    check(names.some(n => n.endsWith('_run-1_T1w.nii.gz')) && names.some(n => n.endsWith('_run-2_T1w.nii.gz')) && !names.some(n => n.includes('run-3')), 'run numbers have no gaps');
  }

  console.log('series converted twice');
  for (const defacedName of ['MPRAGE_defaced', '_MPRAGE_20170130080338_4_defaced']) {
    const { voxels } = await exportFolder(folder({
      'sub01/MPRAGE.nii.gz': nifti(FACE), 'sub01/_MPRAGE_20170130080338_4.nii.gz': nifti(FACE),
      'sub01/_MPRAGE_20170130080338_4.json': mr('MPRAGE'), [`sub01/${defacedName}.nii.gz`]: nifti(DEFACED),
    }), single);
    check(voxels.length === 1 && voxels[0] === DEFACED, `${defacedName}: voxels ${voxels}`);
  }

  console.log('gradient tables follow a defaced diffusion image');
  {
    const { names, voxels } = await exportFolder(folder({
      'sub01/DTI_b1000.nii.gz': nifti(FACE, 3), 'sub01/DTI_b1000.bval': '0 1000 1000', 'sub01/DTI_b1000.bvec': '0 1 0\n0 0 1\n0 0 0',
      'sub01/DTI_b1000.json': mr('DTI'), 'sub01/DTI_b1000_defaced.nii.gz': nifti(DEFACED, 3),
    }), single);
    check(voxels.length === 1 && voxels[0] === DEFACED, `voxels ${voxels}`);
    check(['.bval', '.bvec', '.json', '.nii.gz'].every(e => names.includes(`primary/sub-TEST001/dwi/sub-TEST001_dwi${e}`)), `${names}`);
  }

  console.log('nothing in the mapping table can export the original');
  {
    const src = folder({ 'sub01/T1w.nii.gz': nifti(FACE), 'sub01/T1w.json': mr('T1'), 'sub01/T1w_defaced.nii.gz': nifti(DEFACED) });
    const start = await detect(src, implant);
    const at = (rs: DetectionResult[], n: string) => rs.findIndex(r => r.fileName === n);
    const blocked = (c: DetectionEditContext) => !isExportedPath(find(c.results.current, 'T1w.nii.gz').bidsPath);

    let c = context(start, implant);
    updateResult(c, at(start, 'T1w.nii.gz'), { userModality: 'anat-T1w' });
    bulkUpdateModality(c, start.map((_, i) => i).filter(i => start[i].fileName !== 'T1w.json'), 'anat-T2w');
    updateResult(c, at(start, 'T1w.nii.gz'), { userSubjectGroup: 'other', userSession: 'ses-postsurgery' });
    check(blocked(c), 'still blocked after modality, bulk, subject and session edits');
    check(!requiresDefacing(find(c.results.current, 'T1w.nii.gz')), 'the attestation does not cover it');

    c = context(start, implant);
    removeFromMapping(c, [at(start, 'T1w_defaced.nii.gz')], []);
    check(blocked(c), 'still blocked after the defaced copy is removed');

    c = context(start, implant);
    removeFromMapping(c, [at(start, 'T1w.nii.gz')], []);
    check(isExportedPath(find(c.results.current, 'T1w.json')?.bidsPath ?? ''), 'removing the original leaves the sidecar with the defaced copy');
  }

  console.log('original in another folder: warned, not silent');
  {
    const rs = await detect(folder({ 'sub01/raw/T1w.nii.gz': nifti(FACE), 'sub01/defaced/T1w_defaced.nii.gz': nifti(DEFACED) }), single);
    const issues = validateBidsStructure(rs, [], single);
    check(issues.some(i => /may not be defaced/.test(i.title) && i.affectedFiles.some(p => p.endsWith('raw/T1w.nii.gz'))), 'warning names the original');
  }

  console.log('data without defaced names is unaffected');
  {
    const { voxels, result } = await exportFolder(folder({ 'sub01/T1w.nii.gz': nifti(FACE), 'sub01/T1w.json': mr('T1'), 'sub01/T2w.nii.gz': nifti(FACE) }), single);
    check(voxels.length === 2, 'both images exported');
    check(!result.validationReport.issues.some(i => i.category === 'defacing'), 'no defacing warnings');
  }
}

main().then(() => {
  for (const t of temps) rmSync(t, { recursive: true, force: true });
  if (failures > 0) { console.error(`\n${failures} defaced-pair check(s) failed.`); process.exit(1); }
  console.log('\nAll defaced-pair checks passed.');
});
