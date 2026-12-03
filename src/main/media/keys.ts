import { createHash } from 'node:crypto';
import type { FileEntry } from '../../shared/types';

/** Cache key: path + size + modified time. A changed file gets new derived data. */
export function fileKey(f: Pick<FileEntry, 'path' | 'size' | 'mtime'>): string {
  return createHash('sha1').update(`${f.path}\0${f.size}\0${f.mtime}`).digest('hex');
}
