import path from 'node:path';
import type { FileEntry, FileKind, FileStatus, RootScore } from '../../shared/types';
import type { ScannedEntry } from '../scan/walk';
import { compareRecursion, relSegments } from '../scan/order';
import { getDb } from './index';
import { isInside, samePath } from './roots';

export interface FileRow {
  id: number;
  root_id: number;
  path: string;
  size: number;
  mtime: number;
  status: FileStatus;
  tag_id: number | null;
  kind: FileKind;
}

export const COLS = 'f.id, f.root_id, f.path, f.size, f.mtime, f.status, f.tag_id, f.kind';

export function toEntry(r: FileRow): FileEntry {
  return {
    id: r.id,
    rootId: r.root_id,
    path: r.path,
    name: path.basename(r.path),
    size: r.size,
    mtime: r.mtime,
    status: r.status,
    tagId: r.tag_id,
    kind: r.kind,
  };
}

export function countFiles(): number {
  return (getDb().prepare('SELECT COUNT(*) AS n FROM files').get() as { n: number }).n;
}

/**
 * A page of files in review order. Walks roots in order and pages each one
 * through its (root_id, order_index) index: no full sort per page.
 */
export function listFiles(offset: number, limit: number): FileEntry[] {
  const db = getDb();
  const roots = db
    .prepare(
      'SELECT r.id, (SELECT COUNT(*) FROM files f WHERE f.root_id = r.id) AS n FROM roots r ORDER BY r.position',
    )
    .all() as { id: number; n: number }[];
  const page = db.prepare(
    `SELECT ${COLS} FROM files f WHERE f.root_id = ? ORDER BY f.order_index LIMIT ? OFFSET ?`,
  );
  const out: FileEntry[] = [];
  for (const r of roots) {
    if (limit <= 0) break;
    if (offset >= r.n) {
      offset -= r.n;
      continue;
    }
    const rows = page.all(r.id, limit, offset) as FileRow[];
    for (const row of rows) out.push(toEntry(row));
    limit -= rows.length;
    offset = 0;
  }
  return out;
}

export function getFile(id: number): FileEntry | null {
  const row = getDb().prepare(`SELECT ${COLS} FROM files f WHERE f.id = ?`).get(id) as
    | FileRow
    | undefined;
  return row ? toEntry(row) : null;
}

export function indexOfFile(id: number): number {
  const db = getDb();
  const key = db
    .prepare(
      'SELECT r.position AS pos, f.order_index AS ord FROM files f JOIN roots r ON r.id = f.root_id WHERE f.id = ?',
    )
    .get(id) as { pos: number; ord: number } | undefined;
  if (!key) return -1;
  const { n } = db
    .prepare(
      'SELECT COUNT(*) AS n FROM files f JOIN roots r ON r.id = f.root_id WHERE (r.position, f.order_index) < (?, ?)',
    )
    .get(key.pos, key.ord) as { n: number };
  return n;
}

/** First scan of an empty root: append a folder's files as they are found. */
export function appendScanned(rootId: number, entries: ScannedEntry[]): void {
  if (entries.length === 0) return;
  const db = getDb();
  db.transaction(() => {
    const { last } = db
      .prepare('SELECT COALESCE(MAX(order_index), 0) AS last FROM files WHERE root_id = ?')
      .get(rootId) as { last: number };
    const ins = db.prepare(
      'INSERT OR IGNORE INTO files (root_id, path, order_index, size, mtime, kind) VALUES (?, ?, ?, ?, ?, ?)',
    );
    entries.forEach((e, i) => ins.run(rootId, e.path, last + i + 1, e.size, e.mtime, e.kind));
  })();
}

export interface ApplyResult {
  added: number;
  removed: number;
  changed: number;
}

/**
 * Reconcile the session with a completed scan of `scopeDir` (a root or a folder
 * inside it): new files → Pending; missing → removed; size/mtime changed →
 * Pending with tag cleared. Then re-sort the root into recursion order.
 */
export function applyScan(
  rootId: number,
  rootPath: string,
  scopeDir: string,
  entries: ScannedEntry[],
  keepDirs: string[],
  keepPaths: string[],
): ApplyResult {
  const db = getDb();
  const res: ApplyResult = { added: 0, removed: 0, changed: 0 };

  db.transaction(() => {
    const existing = db
      .prepare('SELECT id, path, size, mtime, kind FROM files WHERE root_id = ?')
      .all(rootId) as Pick<FileRow, 'id' | 'path' | 'size' | 'mtime' | 'kind'>[];
    const wholeRoot = samePath(scopeDir, rootPath);
    const inScope = existing.filter((f) => wholeRoot || isInside(f.path, scopeDir));
    const byPath = new Map(inScope.map((f) => [f.path, f]));

    const ins = db.prepare(
      'INSERT OR IGNORE INTO files (root_id, path, order_index, size, mtime, kind) VALUES (?, ?, 0, ?, ?, ?)',
    );
    const reset = db.prepare(
      "UPDATE files SET size = ?, mtime = ?, kind = ?, status = 'pending', tag_id = NULL WHERE id = ?",
    );
    const setKind = db.prepare('UPDATE files SET kind = ? WHERE id = ?');
    const dropHistory = db.prepare('DELETE FROM history WHERE file_id = ?');
    const del = db.prepare('DELETE FROM files WHERE id = ?');

    for (const e of entries) {
      const ex = byPath.get(e.path);
      if (!ex) {
        res.added += ins.run(rootId, e.path, e.size, e.mtime, e.kind).changes;
        continue;
      }
      byPath.delete(e.path);
      if (ex.size !== e.size || ex.mtime !== e.mtime) {
        reset.run(e.size, e.mtime, e.kind, ex.id);
        dropHistory.run(ex.id); // old decisions no longer apply to this content
        res.changed++;
      } else if (ex.kind !== e.kind) {
        setKind.run(e.kind, ex.id);
      }
    }

    const kept = new Set(keepPaths);
    for (const f of byPath.values()) {
      if (kept.has(f.path) || keepDirs.some((d) => isInside(f.path, d))) continue;
      del.run(f.id);
      res.removed++;
    }

    renumberRoot(rootId, rootPath);
  })();

  return res;
}

/** Re-sort a root's files into recursion order (order_index 1..n). */
export function renumberRoot(rootId: number, rootPath: string): void {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, path, order_index FROM files WHERE root_id = ?')
    .all(rootId) as { id: number; path: string; order_index: number }[];
  const keyed = rows.map((r) => ({ ...r, key: relSegments(rootPath, r.path) }));
  keyed.sort((a, b) => compareRecursion(a.key, b.key));
  const upd = db.prepare('UPDATE files SET order_index = ? WHERE id = ?');
  db.transaction(() => {
    keyed.forEach((r, i) => {
      if (r.order_index !== i + 1) upd.run(i + 1, r.id);
    });
  })();
}

export function scoresByRoot(): RootScore[] {
  return getDb()
    .prepare(
      `SELECT r.id AS rootId,
              COUNT(f.id) AS total,
              COALESCE(SUM(f.status = 'keep'), 0) AS ok,
              COALESCE(SUM(f.status = 'delete'), 0) AS tbd,
              COALESCE(SUM(f.status IN ('pending', 'later')), 0) AS pr
         FROM roots r LEFT JOIN files f ON f.root_id = r.id
        GROUP BY r.id ORDER BY r.position`,
    )
    .all() as RootScore[];
}

/**
 * A new file made from `afterId` (crop/trim copy): inserted directly after it,
 * Pending Review. The next rescan re-sorts it into its natural position.
 */
export function insertAfter(afterId: number, filePath: string, size: number, mtime: number): FileEntry | null {
  const db = getDb();
  return db.transaction(() => {
    const orig = db.prepare('SELECT root_id, order_index FROM files WHERE id = ?').get(afterId) as
      | { root_id: number; order_index: number }
      | undefined;
    if (!orig) return null;
    const next = db
      .prepare('SELECT MIN(order_index) AS n FROM files WHERE root_id = ? AND order_index > ?')
      .get(orig.root_id, orig.order_index) as { n: number | null };
    const order = next.n === null ? orig.order_index + 1 : (orig.order_index + next.n) / 2;
    const res = db
      .prepare(
        "INSERT OR IGNORE INTO files (root_id, path, order_index, size, mtime, status, tag_id, kind) VALUES (?, ?, ?, ?, ?, 'pending', NULL, 'file')",
      )
      .run(orig.root_id, filePath, order, size, Math.trunc(mtime));
    if (res.changes === 0) return null;
    return getFile(Number(res.lastInsertRowid));
  })();
}
