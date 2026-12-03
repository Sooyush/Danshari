import fs from 'node:fs';
import type { FileEntry, SummaryGroup, SummaryTotals, Tag, TagGroup } from '../../shared/types';
import { COLS, toEntry, type FileRow } from '../db/files';
import { getDb } from '../db/index';

const WHERE: Record<SummaryGroup, string> = {
  delete: "f.status = 'delete'",
  tagged: "f.status = 'keep' AND f.tag_id IS NOT NULL",
  keep: "f.status = 'keep' AND f.tag_id IS NULL",
  skipped: "f.status IN ('later', 'pending')",
};

export function summaryTotals(): SummaryTotals {
  const db = getDb();
  const r = db
    .prepare(
      `SELECT
         SUM(status = 'delete') AS del, COALESCE(SUM(CASE WHEN status = 'delete' THEN size END), 0) AS delBytes,
         SUM(status = 'keep' AND tag_id IS NOT NULL) AS tagged,
         COUNT(DISTINCT CASE WHEN status = 'keep' THEN tag_id END) AS tags,
         SUM(status = 'keep' AND tag_id IS NULL) AS keep,
         SUM(status = 'later') AS later,
         SUM(status = 'pending') AS pending
       FROM files`,
    )
    .get() as Record<string, number | null>;
  const n = (k: string) => r[k] ?? 0;
  return {
    delete: { count: n('del'), bytes: n('delBytes') },
    tagged: { count: n('tagged'), tags: n('tags') },
    keep: n('keep'),
    later: n('later'),
    pending: n('pending'),
  };
}

/** Files of one section, in review order. */
export function summaryList(group: SummaryGroup, offset: number, limit: number): FileEntry[] {
  const rows = getDb()
    .prepare(
      `SELECT ${COLS} FROM files f JOIN roots r ON r.id = f.root_id
        WHERE ${WHERE[group]} ORDER BY r.position, f.order_index LIMIT ? OFFSET ?`,
    )
    .all(limit, offset) as FileRow[];
  return rows.map(toEntry);
}

/** Tags in use by kept files, with counts; flags target folders Move would create. */
export function tagGroups(): TagGroup[] {
  const rows = getDb()
    .prepare(
      `SELECT t.id, t.label, t.shortcut, t.folder, COUNT(f.id) AS n
         FROM tags t JOIN files f ON f.tag_id = t.id AND f.status = 'keep'
        GROUP BY t.id ORDER BY t.label COLLATE NOCASE`,
    )
    .all() as (Tag & { n: number })[];
  return rows.map(({ n, ...tag }) => ({ tag, count: n, newFolder: !fs.existsSync(tag.folder) }));
}

/** Summary unmark: back to Pending Review, tag cleared. Not undoable, so its undo steps go too. */
export function unmark(fileId: number): void {
  const db = getDb();
  db.transaction(() => {
    db.prepare("UPDATE files SET status = 'pending', tag_id = NULL WHERE id = ?").run(fileId);
    db.prepare('DELETE FROM history WHERE file_id = ?').run(fileId);
  })();
}
