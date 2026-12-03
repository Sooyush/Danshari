import type { AddRootResult, DanshariApi, ScanStatus } from '../shared/types';
import { baseName, plural, relativeLabel } from './ui/format';

export type ViewName = 'start' | 'folders' | 'review' | 'settings' | 'summary';

export interface View {
  el: HTMLElement;
  destroy?(): void;
}

export interface Notice {
  id: number;
  kind: 'warn' | 'error';
  text: string;
}

export interface Ctx {
  api: DanshariApi;
  go(view: ViewName): void;
  /** Return to the view before the current one (Settings, Summary). */
  back(): void;
  scan: ScanStatus;
  onScan(cb: (s: ScanStatus) => void): () => void;
  /** Inline notices for the Folders view (nested roots etc.), dismissible. */
  notices: Notice[];
  dismissNotice(id: number): void;
  /** Add folders in order; returns how many were added. */
  addFolders(paths: string[]): Promise<number>;
}

type ViewFactory = (ctx: Ctx) => View;

export function createApp(
  mount: HTMLElement,
  api: DanshariApi,
  views: Record<ViewName, ViewFactory>,
  initialScan: ScanStatus,
): Ctx {
  let current: { name: ViewName; view: View } | null = null;
  const stack: ViewName[] = [];
  const scanListeners = new Set<(s: ScanStatus) => void>();
  let noticeId = 0;

  const show = (name: ViewName) => {
    current?.view.destroy?.();
    const view = views[name](ctx);
    current = { name, view };
    mount.replaceChildren(view.el);
  };

  const noticeFor = (input: string, r: AddRootResult): Notice | null => {
    const id = ++noticeId;
    switch (r.kind) {
      case 'added':
        return r.replaced.length === 0
          ? null
          : {
              id,
              kind: 'warn',
              text:
                `${baseName(r.root.path)} contains ${plural(r.replaced.length, 'folder')} ` +
                `already in the list (${r.replaced.map((x) => relativeLabel(x.path, r.root.path)).join(', ')}). ` +
                'They were merged into it; their decisions are kept.',
            };
      case 'nested':
        return {
          id,
          kind: 'warn',
          text: `${relativeLabel(r.path, r.parent.path)} is already inside ${baseName(r.parent.path)}, so it wasn't added.`,
        };
      case 'duplicate':
        return { id, kind: 'warn', text: `${baseName(r.existing.path)} is already in the list.` };
      case 'invalid':
        return { id, kind: 'error', text: `${input}: ${r.reason}` };
    }
  };

  const ctx: Ctx = {
    api,
    scan: initialScan,
    notices: [],
    go(name) {
      if (current && (name === 'settings' || name === 'summary') && current.name !== name) {
        stack.push(current.name);
      } else if (name !== 'settings' && name !== 'summary') {
        stack.length = 0;
      }
      show(name);
    },
    back() {
      show(stack.pop() ?? 'folders');
    },
    onScan(cb) {
      scanListeners.add(cb);
      return () => scanListeners.delete(cb);
    },
    dismissNotice(id) {
      ctx.notices = ctx.notices.filter((n) => n.id !== id);
    },
    async addFolders(paths) {
      let added = 0;
      for (const p of paths) {
        const r = await api.roots.add(p);
        if (r.kind === 'added') added++;
        const n = noticeFor(p, r);
        if (n) ctx.notices.push(n);
      }
      return added;
    },
  };

  api.scan.onStatus((s) => {
    ctx.scan = s;
    for (const cb of scanListeners) cb(s);
  });

  return ctx;
}

/** Make an element accept dropped folders. */
export function acceptFolderDrop(el: HTMLElement, ctx: Ctx, after: (added: number) => void): void {
  el.addEventListener('dragover', (e) => {
    e.preventDefault();
    el.classList.add('drag-over');
  });
  el.addEventListener('dragleave', (e) => {
    if (!el.contains(e.relatedTarget as Node | null)) el.classList.remove('drag-over');
  });
  el.addEventListener('drop', async (e) => {
    e.preventDefault();
    el.classList.remove('drag-over');
    const files = Array.from(e.dataTransfer?.files ?? []);
    const paths = files.map((f) => ctx.api.paths.forFile(f)).filter(Boolean);
    if (paths.length) after(await ctx.addFolders(paths));
  });
}
