import fs from 'node:fs';
import { hasErrors, validateTag, type TagErrors, type TagInput } from '../../shared/tags';
import type { Tag, TagSaveResult } from '../../shared/types';
import { listTags } from '../review';
import { getDb } from './index';

function clean(input: TagInput): TagInput {
  return { label: input.label.trim(), shortcut: input.shortcut.trim().toLowerCase(), folder: input.folder.trim() };
}

/** Shared rules plus what only the main process can check (the folder on disk). */
function check(input: TagInput, selfId: number | null): TagErrors {
  const errors = validateTag(input, listTags(), selfId);
  if (!errors.folder) {
    try {
      if (!fs.statSync(input.folder).isDirectory()) errors.folder = 'This is a file, not a folder';
    } catch {
      // Doesn't exist yet: Move creates it.
    }
  }
  return errors;
}

export function createTag(raw: TagInput): TagSaveResult {
  const input = clean(raw);
  const errors = check(input, null);
  if (hasErrors(errors)) return { ok: false, errors };
  const res = getDb()
    .prepare('INSERT INTO tags (label, shortcut, folder) VALUES (?, ?, ?)')
    .run(input.label, input.shortcut, input.folder);
  return { ok: true, tag: { id: Number(res.lastInsertRowid), ...input } };
}

/** Files reference the tag by id, so the change applies to all of them. */
export function updateTag(id: number, raw: TagInput): TagSaveResult {
  const input = clean(raw);
  const errors = check(input, id);
  if (hasErrors(errors)) return { ok: false, errors };
  const res = getDb()
    .prepare('UPDATE tags SET label = ?, shortcut = ?, folder = ? WHERE id = ?')
    .run(input.label, input.shortcut, input.folder, id);
  if (res.changes === 0) return { ok: false, errors: { label: 'This tag no longer exists' } };
  return { ok: true, tag: { id, ...input } as Tag };
}

export function tagUsage(id: number): number {
  return (getDb().prepare('SELECT COUNT(*) AS n FROM files WHERE tag_id = ?').get(id) as { n: number }).n;
}

/**
 * Delete a tag: its files become plain keep (no tag, no move, count as OK).
 * Not undoable and not added to the undo history; undo steps that would
 * restore it fall back to plain keep. The folder is not touched.
 */
export function deleteTag(id: number): number {
  const db = getDb();
  return db.transaction(() => {
    const n = db.prepare('UPDATE files SET tag_id = NULL WHERE tag_id = ?').run(id).changes;
    db.prepare('DELETE FROM tags WHERE id = ?').run(id);
    return n;
  })();
}
