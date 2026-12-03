import fs from 'node:fs/promises';
import path from 'node:path';
import type { ScanStatus } from '../../shared/types';
import { appendScanned, applyScan, countFiles, getFile, renumberRoot } from '../db/files';
import { getRoot, isInside, listRoots, rootHasFiles, samePath } from '../db/roots';
import { walk, type ScannedEntry } from './walk';

interface Job {
  rootId: number;
  /** Folder to rescan (with subfolders); null = whole root. */
  scope: string | null;
  done: Promise<void>;
  resolve: () => void;
}

type Listener = (s: ScanStatus) => void;

const EMIT_INTERVAL_MS = 200;

/**
 * Serial background scan queue. Scans never block review: a root that has no
 * files yet is filled progressively folder by folder; a root that already has
 * files is walked first and then reconciled in one transaction.
 */
class Scanner {
  private queue: Job[] = [];
  private running = false;
  private listeners = new Set<Listener>();
  private lastEmit = 0;
  private emitTimer: NodeJS.Timeout | null = null;

  onStatus(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  status(): ScanStatus {
    return { scanning: this.running || this.queue.length > 0, total: countFiles() };
  }

  /** Emit now, or coalesce to at most one emit per interval. */
  emit(throttled = false): void {
    const fire = () => {
      this.emitTimer = null;
      this.lastEmit = Date.now();
      const s = this.status();
      for (const fn of this.listeners) fn(s);
    };
    if (!throttled) {
      if (this.emitTimer) clearTimeout(this.emitTimer);
      fire();
      return;
    }
    if (this.emitTimer) return;
    const wait = Math.max(0, EMIT_INTERVAL_MS - (Date.now() - this.lastEmit));
    this.emitTimer = setTimeout(fire, wait);
  }

  scanRoot(rootId: number): Promise<void> {
    return this.enqueue(rootId, null);
  }

  /** Launch / after actions: rescan every root, in the order added. */
  scanAll(): Promise<void> {
    return Promise.all(listRoots().map((r) => this.scanRoot(r.id))).then(() => undefined);
  }

  /** Rescan button: the folder containing the file, and its subfolders. */
  rescanFolderOf(fileId: number): Promise<void> {
    const file = getFile(fileId);
    if (!file) return Promise.resolve();
    return this.enqueue(file.rootId, path.dirname(file.path));
  }

  private enqueue(rootId: number, scope: string | null): Promise<void> {
    // A pending job that already covers this request makes it redundant.
    const covering = this.queue.find(
      (j) =>
        j.rootId === rootId &&
        (j.scope === null ||
          (scope !== null && (samePath(j.scope, scope) || isInside(scope, j.scope)))),
    );
    if (covering) return covering.done;

    let resolve!: () => void;
    const done = new Promise<void>((r) => (resolve = r));
    this.queue.push({ rootId, scope, done, resolve });
    this.emit();
    void this.pump();
    return done;
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length > 0) {
        const job = this.queue.shift() as Job;
        try {
          await this.run(job);
        } catch (err) {
          console.error('[scan] failed', job.rootId, job.scope, err);
        } finally {
          job.resolve();
        }
      }
    } finally {
      this.running = false;
      this.emit();
    }
  }

  private async run(job: Job): Promise<void> {
    const root = getRoot(job.rootId);
    if (!root) return;
    // Root itself unreachable (e.g. drive unplugged): keep the session as is.
    try {
      if (!(await fs.stat(root.path)).isDirectory()) return;
    } catch {
      return;
    }

    const scope = job.scope ?? root.path;
    const cancelled = () => getRoot(root.id) === null;

    if (!rootHasFiles(root.id)) {
      // First scan: show files as soon as each folder is read.
      await walk(
        root.path,
        (batch) => {
          appendScanned(root.id, batch.files);
          this.emit(true);
        },
        cancelled,
      );
      if (!cancelled()) renumberRoot(root.id, root.path);
      return;
    }

    const entries: ScannedEntry[] = [];
    const result = await walk(
      scope,
      (batch) => {
        for (const f of batch.files) entries.push(f);
      },
      cancelled,
    );
    if (cancelled()) return;
    applyScan(root.id, root.path, scope, entries, result.unreadableDirs, result.unreadablePaths);
    this.emit();
  }
}

export const scanner = new Scanner();
