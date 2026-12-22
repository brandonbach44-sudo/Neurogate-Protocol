/**
 * Defaced copies and the undefaced originals beside them.
 *
 * pydeface writes "T1w_defaced.nii.gz" and leaves "T1w.nii.gz", which
 * still shows the face, in the same folder. Read as two separate scans,
 * both were exported (run-1 and run-2), and the JSON sidecar followed the
 * undefaced one because it shares that file's name.
 *
 * Two rules fix this, both based on the name alone:
 *  - "T1w_defaced" is the same acquisition as "T1w", so it uses T1w's
 *    sidecar and gradient tables, whether or not the original is present.
 *  - An image with a defaced copy in its folder is an undefaced original
 *    and is never exported (DetectionResult.undefacedOriginalOf).
 */

const DEFACED_NAME = /^defaced[-_](?=.)|(?<=.)[-_]defaced$/i;
const NIFTI = /\.nii(\.gz)?$/i;

/** dcm2niix's decorated name for a series: _<series>_<timestamp>_<number>. */
const DECORATED_SERIES = /^_(.+)_\d{5,14}_\d+$/;

/** True when a name without its extension marks the file as defaced. */
export function isDefacedStem(stem: string): boolean {
  return DEFACED_NAME.test(stem);
}

/** A name without its extension, minus any "defaced" marker. */
export function stripDefacedMarker(stem: string): string {
  return stem.replace(DEFACED_NAME, '');
}

/** "T1w_defaced.nii.gz" -> "T1w.nii.gz". Other names are returned unchanged. */
export function withoutDefacedMarker(fileName: string): string {
  const m = fileName.match(/^(.*?)(\.nii\.gz|\.[^.]*)?$/i);
  return m ? stripDefacedMarker(m[1]) + (m[2] ?? '') : fileName;
}

/** True for a NIfTI image whose name marks it as defaced. */
export function isDefacedImage(fileName: string): boolean {
  return NIFTI.test(fileName) && isDefacedStem(fileName.replace(NIFTI, ''));
}

function folderOf(relativePath: string): string {
  return relativePath.slice(0, relativePath.lastIndexOf('/') + 1);
}

/**
 * Every undefaced original in a file set: relative path -> file name of its
 * defaced copy. Also catches the other conversion of a series that was
 * converted twice, since that image shows the same face.
 */
export function findUndefacedOriginals(
  files: readonly { name: string; relativePath: string }[],
): Map<string, string> {
  // folder + series name (lower case) -> defaced file name
  const defaced = new Map<string, string>();
  const key = (folder: string, stem: string) => `${folder}|${stem.toLowerCase()}`;
  for (const f of files) {
    if (!isDefacedImage(f.name)) continue;
    const folder = folderOf(f.relativePath);
    const stem = stripDefacedMarker(f.name.replace(NIFTI, ''));
    defaced.set(key(folder, stem), f.name);
    const series = stem.match(DECORATED_SERIES)?.[1];
    if (series && !defaced.has(key(folder, series))) defaced.set(key(folder, series), f.name);
  }

  const originals = new Map<string, string>();
  if (defaced.size === 0) return originals;
  for (const f of files) {
    if (!NIFTI.test(f.name) || isDefacedImage(f.name)) continue;
    const folder = folderOf(f.relativePath);
    const stem = f.name.replace(NIFTI, '');
    const series = stem.match(DECORATED_SERIES)?.[1];
    const copy = defaced.get(key(folder, stem)) ?? (series ? defaced.get(key(folder, series)) : undefined);
    if (copy) originals.set(f.relativePath, copy);
  }
  return originals;
}
