import type { DanshariApi, Decision, FileEntry, FileStatus } from '../../../shared/types';

export type Toast =
  | { kind: 'undo'; name: string; status: FileStatus; tagged: boolean; remaining: number }
  | { kind: 'limit' }
  | { kind: 'empty' }
  /** Stays until the next key. */
  | { kind: 'end'; left: number }
  /** Stays until more files arrive or the scan ends. */
  | { kind: 'waiting' }
  /** Viewer messages (saved copy, copied text, errors). */
  | { kind: 'info'; text: string; warn: boolean };

export interface ReviewUi {
  render(): void;
  toast(t: Toast | null): void;
  isScanning(): boolean;
}

/**
 * The review loop. One file at a time; decisions are recorded in the DB only.
 * Sequential mode walks review order; after the end of the list it switches to
 * undecided mode (Pending/Later only), starting from the first one.
 * All actions run one after another, in key order.
 */
export class ReviewController {
  file: FileEntry | null = null;
  index = -1;
  mode: 'sequential' | 'undecided' = 'sequential';
  private waitingForMore = false;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private api: DanshariApi,
    private ui: ReviewUi,
  ) {}

  private run(fn: () => Promise<void>): Promise<void> {
    this.chain = this.chain.then(fn).catch((err) => console.error('[review]', err));
    return this.chain;
  }

  private async show(f: FileEntry | null): Promise<void> {
    this.file = f;
    this.index = f ? await this.api.files.indexOf(f.id) : -1;
    await this.api.session.setLastFile(f?.id ?? null);
    this.ui.render();
  }

  /** Resume where the review was left, or start at the first file. */
  load(): Promise<void> {
    return this.run(async () => {
      const s = await this.api.session.get();
      let f = s.lastFileId !== null ? await this.api.files.get(s.lastFileId) : null;
      f ??= (await this.api.files.list(0, 1))[0] ?? null;
      await this.show(f);
    });
  }

  /** Free browsing: move to any file without deciding. */
  goTo(fileId: number): Promise<void> {
    return this.run(async () => {
      const f = await this.api.files.get(fileId);
      if (!f) return;
      if (this.waitingForMore) {
        this.waitingForMore = false;
        this.ui.toast(null);
      }
      await this.show(f);
    });
  }

  /** Record a decision for the current file, then move on. */
  decide(decision: Decision, tagId: number | null = null): Promise<void> {
    return this.run(async () => {
      if (!this.file) return;
      this.file = (await this.api.review.decide(this.file.id, decision, tagId)) ?? this.file;
      await this.advance();
    });
  }

  undo(): Promise<void> {
    return this.run(async () => {
      const res = await this.api.review.undo();
      if (res.kind !== 'undone') {
        this.ui.toast({ kind: res.kind });
        return;
      }
      await this.show(res.file);
      this.ui.toast({
        kind: 'undo',
        name: res.file.name,
        status: res.file.status,
        tagged: res.file.tagId !== null,
        remaining: res.remaining,
      });
    });
  }

  private async advance(): Promise<void> {
    if (!this.file) return;
    if (this.mode === 'sequential') {
      const next = (await this.api.files.list(this.index + 1, 1))[0];
      if (next) return this.show(next);
      if (this.ui.isScanning()) {
        // Progressive loading: more files may still come.
        this.waitingForMore = true;
        this.ui.toast({ kind: 'waiting' });
        this.ui.render();
        return;
      }
    } else {
      const next = await this.api.review.nextUndecided(this.file.id);
      if (next) return this.show(next);
    }
    await this.endOfQueue();
  }

  /** End of list: back to the first undecided file; undecided files only from now on. */
  private async endOfQueue(): Promise<void> {
    this.mode = 'undecided';
    const [first, left] = await Promise.all([
      this.api.review.nextUndecided(null),
      this.api.review.undecidedCount(),
    ]);
    this.ui.toast({ kind: 'end', left });
    if (first) await this.show(first);
    else this.ui.render();
  }

  /** Files were added/removed/changed (scan or decision elsewhere). */
  refresh(): Promise<void> {
    return this.run(async () => {
      if (this.waitingForMore) {
        const next = this.index >= 0 ? (await this.api.files.list(this.index + 1, 1))[0] : undefined;
        if (next || !this.ui.isScanning()) {
          this.waitingForMore = false;
          this.ui.toast(null);
          if (next) return this.show(next);
          return this.endOfQueue();
        }
      }
      if (!this.file) {
        const first = (await this.api.files.list(0, 1))[0] ?? null;
        if (first) await this.show(first);
        else this.ui.render();
        return;
      }
      const f = await this.api.files.get(this.file.id);
      if (f) {
        this.file = f;
        this.index = await this.api.files.indexOf(f.id);
        this.ui.render();
        return;
      }
      // Current file left the session: take whatever is now at its position.
      const total = await this.api.files.count();
      const at = total > 0 ? (await this.api.files.list(Math.max(0, Math.min(this.index, total - 1)), 1))[0] : null;
      await this.show(at ?? null);
    });
  }
}
