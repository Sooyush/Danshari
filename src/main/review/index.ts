import type { Decision, FileEntry, FileStatus, Tag, UndoResult } from '../../shared/types';
import { getFile } from '../db/files';
import { getDb } from '../db/index';

export const UNDO_STEPS = 5;

// True once a decision has been pushed out of the 5-step history, so an empty
// history means "limit reached" rather than "nothing to undo".
let overflowed = false;

export function listTags(): Tag[] {
  return getDb().prepare('SELECT id, label, shortcut, folder FROM tags ORDER BY label COLLATE NOCASE').all() as Tag[];
}

function tagExists(id: number): boolean {
  return !!getDb().prepare('SELECT 1 FROM tags WHERE id = ?').get(id);
}

/**
 * Record a decision for a file. Only DB state changes; nothing on disk.
 * Every actual change is added to the undo history (last 5 kept).
 */
export function decide(fileId: number, decision: Decision, tagId: number | null): FileEntry | null {
  const db = getDb();
  const status: FileStatus = decision;
  const tag = status === 'keep' && tagId !== null && tagExists(tagId) ? tagId : null;

  return db.transaction(() => {
    const cur = db.prepare('SELECT status, tag_id FROM files WHERE id = ?').get(fileId) as
      | { status: FileStatus; tag_id: number | null }
      | undefined;
    if (!cur) return null;
    if (cur.status === status && cur.tag_id === tag) return getFile(fileId);

    db.prepare('INSERT INTO history (file_id, prev_status, prev_tag_id, created_at) VALUES (?, ?, ?, ?)').run(
      fileId,
      cur.status,
      cur.tag_id,
      Date.now(),
    );
    db.prepare('UPDATE files SET status = ?, tag_id = ? WHERE id = ?').run(status, tag, fileId);

    const trimmed = db
      .prepare(`DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY id DESC LIMIT ${UNDO_STEPS})`)
      .run().changes;
    if (trimmed > 0) overflowed = true;
    return getFile(fileId);
  })();
}

export function undoCount(): number {
  return (getDb().prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n;
}

/** Undo the most recent decision change: restore previous status and tag. */
export function undo(): UndoResult {
  const db = getDb();
  return db.transaction((): UndoResult => {
    const last = db
      .prepare('SELECT id, file_id, prev_status, prev_tag_id FROM history ORDER BY id DESC LIMIT 1')
      .get() as { id: number; file_id: number; prev_status: FileStatus; prev_tag_id: number | null } | undefined;
    if (!last) return { kind: overflowed ? 'limit' : 'empty' };

    // A tag deleted since then falls back to plain keep.
    const tag = last.prev_tag_id !== null && tagExists(last.prev_tag_id) ? last.prev_tag_id : null;
    db.prepare('UPDATE files SET status = ?, tag_id = ? WHERE id = ?').run(last.prev_status, tag, last.file_id);
    db.prepare('DELETE FROM history WHERE id = ?').run(last.id);

    const file = getFile(last.file_id);
    if (!file) return { kind: 'empty' };
    return { kind: 'undone', file, remaining: undoCount() };
  })();
}

const UNDECIDED = "f.status IN ('pending', 'later')";

/** First undecided file strictly after `afterFileId` in review order (or from the start). */
export function nextUndecided(afterFileId: number | null): FileEntry | null {
  const db = getDb();
  let row: { id: number } | undefined;
  if (afterFileId === null) {
    row = db
      .prepare(
        `SELECT f.id FROM files f JOIN roots r ON r.id = f.root_id WHERE ${UNDECIDED} ORDER BY r.position, f.order_index LIMIT 1`,
      )
      .get() as { id: number } | undefined;
  } else {
    const key = db
      .prepare('SELECT r.position AS pos, f.order_index AS ord FROM files f JOIN roots r ON r.id = f.root_id WHERE f.id = ?')
      .get(afterFileId) as { pos: number; ord: number } | undefined;
    if (!key) return nextUndecided(null);
    row = db
      .prepare(
        `SELECT f.id FROM files f JOIN roots r ON r.id = f.root_id
          WHERE ${UNDECIDED} AND (r.position, f.order_index) > (?, ?)
          ORDER BY r.position, f.order_index LIMIT 1`,
      )
      .get(key.pos, key.ord) as { id: number } | undefined;
  }
  return row ? getFile(row.id) : null;
}

export function undecidedCount(): number {
  return (
    getDb().prepare(`SELECT COUNT(*) AS n FROM files f WHERE ${UNDECIDED}`).get() as { n: number }
  ).n;
}
