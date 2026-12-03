import { constants as fsc, existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BrowserWindow, shell } from 'electron';
import {
  IPC,
  type ActionFailure,
  type ActionProgress,
  type ActionResult,
  type ClashChoice,
  type FileEntry,
  type MoveClash,
  type MovePlan,
  type Tag,
} from '../../shared/types';
import { COLS, toEntry, type FileRow } from '../db/files';
import { getDb } from '../db/index';
import { isInside, listRoots, samePath } from '../db/roots';
import { scanner } from '../scan';

let busy = false;

function progress(p: ActionProgress): void {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(IPC.actionsProgress, p);
}

/** Progress at most ~20 times a second. */
function progressFn(kind: ActionProgress['kind'], total: number) {
  let last = 0;
  return (done: number) => {
    const now = Date.now();
    if (done === total || now - last > 50) {
      last = now;
      progress({ kind, done, total });
    }
  };
}

/** Plain-language reason for a failed file operation. */
function reason(err: unknown): string {
  const e = err as NodeJS.ErrnoException;
  switch (e.code) {
    case 'EBUSY':
      return 'In use by another app';
    case 'EPERM':
    case 'EACCES':
      return 'No permission (or in use by another app)';
    case 'ENOENT':
      return 'File is missing';
    case 'ENOSPC':
      return 'Not enough space on the target drive';
    case 'EROFS':
      return 'The drive is read-only';
    case 'ENAMETOOLONG':
      return 'Path is too long';
    default:
      return e.message || 'Unknown error';
  }
}

function exists(p: string): Promise<boolean> {
  return fs.lstat(p).then(
    () => true,
    () => false,
  );
}

function guard<T>(fn: () => Promise<T>): Promise<T> {
  if (busy) return Promise.reject(new Error('Another action is running.'));
  busy = true;
  return fn().finally(() => {
    busy = false;
  });
}

// ---------------------------------------------------------------- delete

/**
 * Move every To-be-deleted file to the Recycle Bin / Trash (shell.trashItem;
 * never a permanent delete). A file changed on disk since it was reviewed is
 * left alone. The rescan afterwards removes trashed files from the session.
 */
export function trashTbd(): Promise<ActionResult> {
  return guard(async () => {
    const files = (
      getDb()
        .prepare(`SELECT ${COLS} FROM files f JOIN roots r ON r.id = f.root_id WHERE f.status = 'delete' ORDER BY r.position, f.order_index`)
        .all() as FileRow[]
    ).map(toEntry);
    const tick = progressFn('trash', files.length);
    const failed: ActionFailure[] = [];
    let done = 0;
    tick(0);
    for (const [i, f] of files.entries()) {
      try {
        const st = await fs.lstat(f.path);
        if (st.size !== f.size || Math.floor(st.mtimeMs) !== f.mtime) {
          failed.push({ path: f.path, reason: 'Changed since you reviewed it (it will be back as Pending after the rescan)' });
        } else {
          await shell.trashItem(f.path);
          done++;
        }
      } catch (err) {
        failed.push({ path: f.path, reason: reason(err) });
      }
      tick(i + 1);
    }
    void scanner.scanAll();
    return { kind: 'trash', done, skipped: 0, failed };
  });
}

// ---------------------------------------------------------------- move

interface Tagged {
  f: FileEntry;
  tag: Tag;
  dir: string;
}

function taggedFiles(): Tagged[] {
  const rows = getDb()
    .prepare(
      `SELECT ${COLS}, t.label AS t_label, t.shortcut AS t_shortcut, t.folder AS t_folder
         FROM files f JOIN roots r ON r.id = f.root_id JOIN tags t ON t.id = f.tag_id
        WHERE f.status = 'keep' ORDER BY r.position, f.order_index`,
    )
    .all() as (FileRow & { t_label: string; t_shortcut: string; t_folder: string })[];
  return rows
    .map((r) => ({
      f: toEntry(r),
      tag: { id: r.tag_id!, label: r.t_label, shortcut: r.t_shortcut, folder: r.t_folder },
      // A relative folder is never resolved against the app's working folder.
      dir: path.isAbsolute(r.t_folder) ? path.normalize(r.t_folder) : '',
    }))
    .filter((t) => !t.dir || !samePath(path.dirname(t.f.path), t.dir)); // already in its folder
}

function split(name: string): { stem: string; ext: string } {
  const i = name.lastIndexOf('.');
  return i > 0 ? { stem: name.slice(0, i), ext: name.slice(i) } : { stem: name, ext: '' };
}

const key = (p: string) => (process.platform === 'linux' ? p : p.toLowerCase());

/** First free "name (n).ext" in dir, avoiding names already claimed in this run. */
function freeName(dir: string, name: string, claimed: Set<string>): string {
  const { stem, ext } = split(name);
  for (let n = 1; ; n++) {
    const candidate = `${stem} (${n})${ext}`;
    const p = path.join(dir, candidate);
    if (!claimed.has(key(p)) && !existsSync(p)) return candidate;
  }
}

/** What Move would do: count, name clashes (with the "(n)" name Keep both would use), new folders. */
export function planMove(): MovePlan {
  const items = taggedFiles();
  const claimed = new Set<string>();
  const clashes: MoveClash[] = [];
  const newFolders = new Set<string>();
  for (const { f, tag, dir } of items) {
    if (!dir) continue; // reported as a failure when moving
    if (!existsSync(dir)) newFolders.add(dir);
    const target = path.join(dir, f.name);
    if (claimed.has(key(target)) || existsSync(target)) {
      const suggestion = freeName(dir, f.name, claimed);
      claimed.add(key(path.join(dir, suggestion)));
      clashes.push({ fileId: f.id, name: f.name, path: f.path, targetDir: dir, tagLabel: tag.label, suggestion });
    } else {
      claimed.add(key(target));
    }
  }
  return { total: items.length, clashes, newFolders: [...newFolders] };
}

/**
 * Move one file without ever overwriting. Same drive: rename (the target is
 * checked to be free first). Across drives: copy with COPYFILE_EXCL, keep the
 * timestamps, then the original goes to the Trash (never deleted outright).
 */
async function moveOne(f: FileEntry, dst: string): Promise<void> {
  if (await exists(dst)) throw Object.assign(new Error('A file with this name appeared in the target folder'), { code: 'EEXIST' });
  try {
    await fs.rename(f.path, dst);
    return;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
  }
  if (f.kind !== 'file') throw new Error("Links can't be moved to another drive");
  const st = await fs.stat(f.path);
  await fs.copyFile(f.path, dst, fsc.COPYFILE_EXCL);
  await fs.utimes(dst, st.atime, st.mtime);
  const copied = await fs.stat(dst);
  if (copied.size !== st.size) throw new Error('The copy is incomplete; the original was left in place');
  try {
    await shell.trashItem(f.path);
  } catch (err) {
    throw new Error(`Copied to the target folder, but the original could not be moved to the Trash: ${reason(err)}`);
  }
}

/** After a move: inside a root → keeps tag and status there; outside all roots → leaves the session. */
function updateMoved(f: FileEntry, dst: string, mtime: number): void {
  const db = getDb();
  const root = listRoots().find((r) => isInside(dst, r.path));
  if (!root) {
    db.prepare('DELETE FROM files WHERE id = ?').run(f.id);
    return;
  }
  const { last } = db.prepare('SELECT COALESCE(MAX(order_index), 0) AS last FROM files WHERE root_id = ?').get(root.id) as {
    last: number;
  };
  // Placed last for now; the rescan sorts it into its natural position.
  db.prepare('UPDATE files SET path = ?, root_id = ?, order_index = ?, mtime = ? WHERE id = ?').run(dst, root.id, last + 1, mtime, f.id);
}

export function moveTagged(choices: Record<number, ClashChoice>): Promise<ActionResult> {
  return guard(async () => {
    const items = taggedFiles();
    const tick = progressFn('move', items.length);
    const failed: ActionFailure[] = [];
    const claimed = new Set<string>();
    let done = 0;
    let skipped = 0;
    tick(0);
    for (const [i, { f, dir }] of items.entries()) {
      tick(i);
      if (!dir) {
        failed.push({ path: f.path, reason: 'The tag folder is not a full path' });
        continue;
      }
      let name = f.name;
      const target = path.join(dir, name);
      if (claimed.has(key(target)) || (await exists(target))) {
        if (choices[f.id] !== 'keep-both') {
          skipped++;
          continue;
        }
        name = freeName(dir, f.name, claimed);
      }
      const dst = path.join(dir, name);
      try {
        await fs.mkdir(dir, { recursive: true });
        await moveOne(f, dst);
        claimed.add(key(dst));
        const st = await fs.lstat(dst);
        updateMoved(f, dst, Math.floor(st.mtimeMs));
        done++;
      } catch (err) {
        failed.push({ path: f.path, reason: reason(err) });
      }
    }
    tick(items.length);
    scanner.emit();
    void scanner.scanAll();
    return { kind: 'move', done, skipped, failed };
  });
}
