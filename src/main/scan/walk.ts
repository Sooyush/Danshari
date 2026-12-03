import type { Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FileKind } from '../../shared/types';
import { compareNames } from './order';

export interface ScannedEntry {
  path: string;
  name: string;
  size: number;
  mtime: number;
  kind: FileKind;
}

export interface DirBatch {
  dir: string;
  /** This folder's own entries, in natural order. */
  files: ScannedEntry[];
}

export interface WalkResult {
  /** Folders that exist but couldn't be read: keep what the session knows. */
  unreadableDirs: string[];
  /** Entries that were listed but couldn't be stat'ed: keep as they are. */
  unreadablePaths: string[];
}

const STAT_CHUNK = 64;

function kindOf(d: { name: string; isSymbolicLink(): boolean }): FileKind {
  if (d.isSymbolicLink()) return 'symlink';
  if (process.platform === 'win32' && d.name.toLowerCase().endsWith('.lnk')) return 'shortcut';
  return 'file';
}

function isGone(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/**
 * Depth-first walk: each folder's own files (natural order) are emitted before
 * its subfolders. Includes hidden/system files. Links (symlinks, junctions,
 * .lnk) are listed as files and never followed. Other special entries
 * (sockets, FIFOs, devices) are skipped.
 */
export async function walk(
  start: string,
  onBatch: (batch: DirBatch) => void | Promise<void>,
  isCancelled: () => boolean,
): Promise<WalkResult> {
  const result: WalkResult = { unreadableDirs: [], unreadablePaths: [] };
  const stack: string[] = [start];

  while (stack.length > 0) {
    if (isCancelled()) return result;
    const dir = stack.pop() as string;

    const dirents: Dirent[] = [];
    try {
      // Read the folder fully before sorting and emitting.
      for await (const d of await fs.opendir(dir, { bufferSize: 256 })) dirents.push(d);
    } catch (err) {
      if (!isGone(err)) result.unreadableDirs.push(dir);
      continue;
    }

    const fileDirents: Dirent[] = [];
    const subdirs: string[] = [];
    for (const d of dirents) {
      if (d.isSymbolicLink() || d.isFile()) fileDirents.push(d);
      else if (d.isDirectory()) subdirs.push(d.name);
    }
    fileDirents.sort((a, b) => compareNames(a.name, b.name));
    subdirs.sort(compareNames);

    const files: ScannedEntry[] = [];
    for (let i = 0; i < fileDirents.length; i += STAT_CHUNK) {
      const chunk = fileDirents.slice(i, i + STAT_CHUNK);
      const stats = await Promise.allSettled(
        chunk.map((d) => fs.lstat(path.join(dir, d.name))),
      );
      stats.forEach((s, j) => {
        const d = chunk[j];
        const p = path.join(dir, d.name);
        if (s.status === 'fulfilled') {
          files.push({
            path: p,
            name: d.name,
            size: s.value.size,
            mtime: Math.floor(s.value.mtimeMs),
            kind: kindOf(d),
          });
        } else if (!isGone(s.reason)) {
          result.unreadablePaths.push(p);
        }
      });
    }

    if (isCancelled()) return result;
    await onBatch({ dir, files });

    // Push in reverse so the first subfolder is visited next.
    for (let i = subdirs.length - 1; i >= 0; i--) stack.push(path.join(dir, subdirs[i]));
  }
  return result;
}
