import fs from 'node:fs';
import path from 'node:path';
import type { AddRootResult, RemoveRootResult, Root } from '../../shared/types';
import { getDb } from './index';
import { setOnboarded } from './session';

// Windows and default macOS volumes are case-insensitive.
const CASE_INSENSITIVE = process.platform === 'win32' || process.platform === 'darwin';

function fold(p: string): string {
  return CASE_INSENSITIVE ? p.toLowerCase() : p;
}

export function samePath(a: string, b: string): boolean {
  return fold(path.resolve(a)) === fold(path.resolve(b));
}

/** True if `child` is strictly inside `parent`. */
export function isInside(child: string, parent: string): boolean {
  const rel = path.relative(fold(path.resolve(parent)), fold(path.resolve(child)));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** Resolve to a canonical, existing directory path (true casing, no symlinks). */
function canonicalDir(input: string): string | { reason: string } {
  let real: string;
  try {
    real = fs.realpathSync.native(path.resolve(input));
  } catch {
    return { reason: 'Folder not found.' };
  }
  try {
    if (!fs.statSync(real).isDirectory()) return { reason: 'Not a folder.' };
  } catch {
    return { reason: 'Folder can’t be read.' };
  }
  return real;
}

export function listRoots(): Root[] {
  return getDb()
    .prepare('SELECT id, path, position FROM roots ORDER BY position')
    .all() as Root[];
}

export function addRoot(input: string): AddRootResult {
  const dir = canonicalDir(input);
  if (typeof dir !== 'string') return { kind: 'invalid', reason: dir.reason };

  const db = getDb();
  const existing = listRoots();

  const dup = existing.find((r) => samePath(r.path, dir));
  if (dup) return { kind: 'duplicate', existing: dup };

  const parent = existing.find((r) => isInside(dir, r.path));
  if (parent) return { kind: 'nested', path: dir, parent };

  const replaced = existing.filter((r) => isInside(r.path, dir));

  const root = db.transaction((): Root => {
    const { next } = db
      .prepare('SELECT COALESCE(MAX(position), 0) + 1 AS next FROM roots')
      .get() as { next: number };
    const info = db
      .prepare('INSERT INTO roots (path, position) VALUES (?, ?)')
      .run(dir, next);
    const id = Number(info.lastInsertRowid);

    // Sub-roots are absorbed: their files (and decisions) move to the new root;
    // the scanner re-orders them on the next scan.
    const reassign = db.prepare('UPDATE files SET root_id = ? WHERE root_id = ?');
    const drop = db.prepare('DELETE FROM roots WHERE id = ?');
    for (const r of replaced) {
      reassign.run(id, r.id);
      drop.run(r.id);
    }
    setOnboarded();
    return { id, path: dir, position: next };
  })();

  return { kind: 'added', root, replaced };
}

export function countDecisions(rootId: number): number {
  const { n } = getDb()
    .prepare("SELECT COUNT(*) AS n FROM files WHERE root_id = ? AND status <> 'pending'")
    .get(rootId) as { n: number };
  return n;
}

/** Removes a root and discards all its files and decisions (cascade). */
export function removeRoot(rootId: number): RemoveRootResult {
  const db = getDb();
  return db.transaction((): RemoveRootResult => {
    const decisionsLost = countDecisions(rootId);
    const info = db.prepare('DELETE FROM roots WHERE id = ?').run(rootId);
    return { removed: info.changes > 0, decisionsLost: info.changes > 0 ? decisionsLost : 0 };
  })();
}

export function getRoot(rootId: number): Root | null {
  return (
    (getDb().prepare('SELECT id, path, position FROM roots WHERE id = ?').get(rootId) as
      | Root
      | undefined) ?? null
  );
}

export function rootHasFiles(rootId: number): boolean {
  return !!getDb().prepare('SELECT 1 FROM files WHERE root_id = ? LIMIT 1').get(rootId);
}
