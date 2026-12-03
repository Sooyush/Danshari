import type { MediaInfo, Root, RootScore, Score, Tag } from '../../../shared/types';
import { Viewer, type ViewerMode } from '../../viewers';
import { durationText } from '../../viewers/common';
import { Seeker } from '../../seeker';
import type { Ctx, View } from '../../app';
import { h, icon, replaceChildren } from '../../ui/dom';
import { bytes, isoDate, ltr, num } from '../../ui/format';
import { statusOf, statusPill } from '../../ui/status';
import { scanningIndicator, settingsButton, titleBar } from '../../ui/titlebar';
import { ReviewController, type Toast } from './controller';
import { TagPicker } from './picker';

const STATUS_WORD = { pending: 'Pending', later: 'Later', delete: 'To be deleted', keep: 'Kept' } as const;

function toastMs(): number {
  const v = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--toast-ms'), 10);
  return Number.isFinite(v) && v > 0 ? v : 3000;
}

function isTyping(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
}

/** "n / total" then OK / TBD / PR; n = decided (kept or to be deleted). */
function scoreParts(s: Score, total: string): HTMLElement[] {
  return [
    h('span', { class: 'mono' }, `${num(s.ok + s.tbd)} / ${total}`),
    h('span', { class: 'score-ok' }, `OK ${num(s.ok)}`),
    h('span', { class: 'score-tbd' }, `TBD ${num(s.tbd)}`),
    h('span', { class: 't2' }, `PR ${num(s.pr)}`),
  ];
}

/**
 * Review screen: title bar → score row → viewer + side panel → seeker bar → key hints.
 */
export function reviewView(ctx: Ctx): View {
  const isMac = ctx.api.app.platform === 'darwin';
  let tags = new Map<number, Tag>();
  let picker: TagPicker | null = null;
  let toastTimer: number | undefined;
  let stickyToast = false;

  const pathEl = h('span', { class: 'path path-start' });
  const scanSlot = h('span');
  const counter = h('span', { class: 'counter' });
  const pickerSlot = h('div');
  const toastSlot = h('div', { class: 'toast-slot', 'aria-live': 'polite' });
  const side = h('aside', { class: 'side-panel' });
  const scoreRow = h('div', { class: 'score-row' });
  let roots = new Map<number, Root>();
  let scores: RootScore[] = [];
  let scoreReq = 0;

  const rescanBtn = h(
    'button',
    {
      title: 'Rescan this file’s folder',
      onclick: () => {
        if (ctrl.file) void ctx.api.scan.rescanFolderOf(ctrl.file.id);
      },
    },
    icon('refresh'),
    'Rescan',
  );

  const showToast = (t: Toast | null) => {
    window.clearTimeout(toastTimer);
    stickyToast = false;
    if (!t) {
      toastSlot.replaceChildren();
      return;
    }
    let el: HTMLElement;
    switch (t.kind) {
      case 'undo': {
        const word = t.status === 'keep' && t.tagged ? 'Tagged' : STATUS_WORD[t.status];
        el = h(
          'div',
          { class: 'toast' },
          icon('arrow-back-up'),
          h('span', { class: 'spacer' }, 'Undone · ', h('span', { class: 'mono' }, t.name), ' back to ', h('b', null, word)),
          h('span', { class: 't3' }, `${t.remaining} left`),
        );
        break;
      }
      case 'limit':
        el = h('div', { class: 'toast warn' }, icon('alert-circle'), h('span', { class: 'spacer' }, 'Undo limit reached (5 steps).'));
        break;
      case 'empty':
        el = h('div', { class: 'toast' }, icon('arrow-back-up'), h('span', { class: 'spacer' }, 'Nothing to undo.'));
        break;
      case 'end':
        el = h(
          'div',
          { class: 'toast' },
          icon('rotate-clockwise'),
          h(
            'span',
            { class: 'spacer' },
            t.left > 0
              ? ['End of list. Back to the first undecided file · ', h('b', null, num(t.left)), ' left']
              : 'End of list. No undecided files left.',
          ),
          h('button', { onclick: () => ctx.go('summary') }, 'Summary'),
        );
        stickyToast = true;
        break;
      case 'info':
        el = h('div', { class: t.warn ? 'toast warn' : 'toast' }, icon(t.warn ? 'alert-circle' : 'info-circle'), h('span', { class: 'spacer' }, t.text));
        break;
      case 'waiting':
        el = h('div', { class: 'toast' }, icon('loader-2', 'spin'), h('span', { class: 'spacer' }, 'Waiting for more files… still scanning.'));
        stickyToast = true;
        break;
    }
    toastSlot.replaceChildren(el);
    if (!stickyToast) toastTimer = window.setTimeout(() => toastSlot.replaceChildren(), toastMs());
  };

  const renderScores = () => {
    const f = ctrl.file;
    const root = f ? roots.get(f.rootId) : undefined;
    const rs = f ? scores.find((s) => s.rootId === f.rootId) : undefined;
    const all = scores.reduce<Score>(
      (a, s) => ({ total: a.total + s.total, ok: a.ok + s.ok, tbd: a.tbd + s.tbd, pr: a.pr + s.pr }),
      { total: 0, ok: 0, tbd: 0, pr: 0 },
    );
    replaceChildren(
      scoreRow,
      root && rs
        ? [
            h('span', { class: 'score-root path-start', title: root.path }, ltr(root.path)),
            ...scoreParts(rs, num(rs.total)),
          ]
        : null,
      h('span', { class: 'spacer' }),
      h('span', { class: 't3' }, 'All'),
      ...scoreParts(all, ctx.scan.scanning ? '?' : num(all.total)),
    );
  };

  /** Latest request wins. */
  const refreshScores = async () => {
    const req = ++scoreReq;
    const [r, s] = await Promise.all([ctx.api.roots.list(), ctx.api.roots.scores()]);
    if (req !== scoreReq) return;
    roots = new Map(r.map((x) => [x.id, x]));
    scores = s;
    renderScores();
  };

  const render = () => {
    const f = ctrl.file;
    seeker.update(ctx.scan.total, ctrl.index);
    seeker.invalidate();
    void refreshScores();
    const scanning = ctx.scan.scanning;
    pathEl.textContent = f ? ltr(f.path) : '';
    pathEl.title = f?.path ?? '';
    replaceChildren(scanSlot, scanning ? scanningIndicator() : null);
    counter.textContent = `${f ? num(ctrl.index + 1) : 0} / ${scanning ? '?' : num(ctx.scan.total)}`;
    rescanBtn.disabled = !f;

    void viewer.show(f, scanning ? 'Looking for files…' : 'No files to review.');
    renderSide();
  };

  let mode: ViewerMode = 'view';
  let meta: { width?: number; height?: number; duration?: number } = {};
  const viewer = new Viewer({
    api: ctx.api,
    setMode: (m) => {
      mode = m;
      if (m !== 'view') picker?.close();
    },
    notify: (text, warn = false) => showToast({ kind: 'info', text, warn }),
    onMeta: (m) => {
      meta = { ...meta, ...m };
      renderSide();
    },
    onInfo: (info) => {
      meta = {};
      renderSide(info);
    },
  });

  const renderSide = (info: MediaInfo | null = viewer.info) => {
    const f = ctrl.file;
    if (!f) {
      replaceChildren(side);
      return;
    }
    const w = info?.width ?? meta.width;
    const hgt = info?.height ?? meta.height;
    const dur = info?.duration ?? meta.duration;
    const details: (string | HTMLElement)[] = [];
    const line = (t: string) => {
      if (details.length) details.push(h('br'));
      details.push(t);
    };
    if (info) line(info.sniffed.label);
    line(bytes(f.size));
    if (w && hgt) line(`${num(w)} × ${num(hgt)}`);
    if (dur) line(durationText(dur));
    line(`Modified ${isoDate(f.mtime)}`);

    const hidden = info?.hidden;
    replaceChildren(
      side,
      h('div', { class: 'side-name', title: f.name }, f.name),
      h('div', { class: 't2' }, details),
      statusPill(statusOf(f, tags)),
      hidden
        ? h(
            'section',
            { class: 'about' },
            h('div', { class: 'about-title' }, hidden.known ? `About this file · ${hidden.title}` : 'About this file'),
            h(
              'span',
              { class: `pill rec rec-${hidden.recommendation}` },
              icon(hidden.recommendation === 'delete' ? 'trash' : 'check'),
              `Recommended: ${hidden.recommendation === 'delete' ? 'Delete' : 'Keep'}`,
            ),
            h('div', null, h('b', null, 'In plain words'), h('div', { class: 't2' }, hidden.plain)),
            h('div', null, h('b', null, 'Technical'), h('div', { class: 't2' }, hidden.technical)),
            h('div', { class: 't3 about-note' }, 'You still decide with the arrow keys.'),
          )
        : null,
      h('span', { class: 'spacer' }),
      h(
        'button',
        {
          class: 'side-btn',
          onclick: async () => {
            const err = await ctx.api.shell.openFile(f.id);
            if (err) showToast({ kind: 'info', text: `Couldn't open: ${err}`, warn: true });
          },
        },
        icon('external-link'),
        'Open file',
      ),
      h('button', { class: 'side-btn secondary', onclick: () => void ctx.api.shell.showFile(f.id) }, icon('folder'), 'Open file folder'),
    );
  };

  const seeker = new Seeker(ctx.api, {
    onPick: (id) => {
      picker?.close();
      if (stickyToast) showToast(null);
      void ctrl.goTo(id);
    },
    tags: () => tags,
  });

  const ctrl = new ReviewController(ctx.api, {
    render,
    toast: showToast,
    isScanning: () => ctx.scan.scanning,
  });

  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector('.modal-backdrop') || isTyping(e.target)) return;
    const undoKey =
      (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) &&
      !e.shiftKey &&
      !e.altKey &&
      e.key.toLowerCase() === 'z';

    if (picker?.isOpen) {
      if (undoKey) {
        e.preventDefault();
        picker.close();
        void ctrl.undo();
      } else if (picker.handleKey(e)) {
        e.preventDefault();
      }
      return;
    }

    // Crop / trim / OCR keys (I, O, Space, Esc) come first.
    if (viewer.handleKey(e)) {
      e.preventDefault();
      return;
    }
    // While cropping or trimming, the arrows belong to that tool.
    if (mode === 'crop' || mode === 'trim') return;

    const isAction = undoKey || ['ArrowLeft', 'ArrowRight', 'ArrowUp'].includes(e.key);
    if (!isAction) return;
    e.preventDefault();
    if (e.repeat && !undoKey) return; // no bulk decisions by holding a key
    if (stickyToast) showToast(null); // end-of-list notice stays until the next key

    if (undoKey) void ctrl.undo();
    else if (e.key === 'ArrowLeft') void ctrl.decide('delete');
    else if (e.key === 'ArrowUp') void ctrl.decide('later');
    else if (e.key === 'ArrowRight') {
      if (!ctrl.file) return;
      if (picker && tags.size > 0) picker.show();
      else void ctrl.decide('keep');
    }
  };

  const undoLabel = isMac ? '⌘Z' : 'Ctrl Z';
  const el = h(
    'div',
    { class: 'view' },
    titleBar(
      pathEl,
      scanSlot,
      counter,
      rescanBtn,
      h('button', { onclick: () => ctx.go('folders') }, icon('folders'), 'Folders'),
      h('button', { class: 'primary', onclick: () => ctx.go('summary') }, 'Summary'),
      settingsButton(() => ctx.go('settings')),
    ),
    scoreRow,
    h('div', { class: 'review-main' }, h('section', { class: 'viewer' }, viewer.el, pickerSlot, toastSlot), side),
    seeker.el,
    h(
      'footer',
      { class: 'key-hints t2' },
      h('span', null, h('kbd', null, '←'), ' delete'),
      h('span', null, h('kbd', null, '↑'), ' later'),
      h('span', null, h('kbd', null, '→'), ' keep / tag'),
      h('span', null, h('kbd', null, undoLabel), ' undo'),
    ),
  );

  void ctx.api.tags.list().then((list) => {
    tags = new Map(list.map((t) => [t.id, t]));
    picker = new TagPicker(list, (tagId) => void ctrl.decide('keep', tagId));
    pickerSlot.replaceChildren(picker.el);
    render();
  });

  document.addEventListener('keydown', onKey);
  const offScan = ctx.onScan(() => void ctrl.refresh());
  render();
  void ctrl.load();

  return {
    el,
    destroy() {
      document.removeEventListener('keydown', onKey);
      window.clearTimeout(toastTimer);
      offScan();
      seeker.destroy();
      viewer.destroy();
    },
  };
}
