import path from 'node:path';

// Natural (file2 before file10), case-insensitive.
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function compareNames(a: string, b: string): number {
  const c = collator.compare(a, b);
  if (c !== 0) return c;
  // Deterministic tie-break (e.g. "a.txt" vs "A.txt" on case-sensitive volumes).
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Path segments relative to the root; the last one is the file itself. */
export function relSegments(rootPath: string, filePath: string): string[] {
  return path.relative(rootPath, filePath).split(path.sep);
}

/**
 * Recursion order within a root: depth-first, a folder's own files before
 * its subfolders, natural sort within each level. Matches the walker.
 */
export function compareRecursion(a: string[], b: string[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] === b[i]) continue;
    const aIsFile = i === a.length - 1;
    const bIsFile = i === b.length - 1;
    if (aIsFile !== bIsFile) return aIsFile ? -1 : 1;
    const c = compareNames(a[i], b[i]);
    if (c !== 0) return c;
  }
  return a.length - b.length;
}
