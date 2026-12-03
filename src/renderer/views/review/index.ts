import type { Tag } from '../../../shared/types';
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

/**
 * Review screen: title bar → viewer + side panel → key hints.
 * (Score row and seeker bar: stage 5. Real viewers: stage 6.)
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
  const stage = h('div', { class: 'viewer-stage' });
  const pickerSlot = h('div');
  const toastSlot = h('div', { class: 'toast-slot', 'aria-live': 'polite' });
  const side = h('aside', { class: 'side-panel' });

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
      case 'waiting':
        el = h('div', { class: 'toast' }, icon('loader-2', 'spin'), h('span', { class: 'spacer' }, 'Waiting for more files… still scanning.'));
        stickyToast = true;
        break;
    }
    toastSlot.replaceChildren(el);
    if (!stickyToast) toastTimer = window.setTimeout(() => toastSlot.replaceChildren(), toastMs());
  };

  const render = () => {
    const f = ctrl.file;
    const scanning = ctx.scan.scanning;
    pathEl.textContent = f ? ltr(f.path) : '';
    pathEl.title = f?.path ?? '';
    replaceChildren(scanSlot, scanning ? scanningIndicator() : null);
    counter.textContent = `${f ? num(ctrl.index + 1) : 0} / ${scanning ? '?' : num(ctx.scan.total)}`;
    rescanBtn.disabled = !f;

    if (!f) {
      replaceChildren(stage, h('div', { class: 'placeholder t2' }, scanning ? 'Looking for files…' : 'No files to review.'));
      replaceChildren(side);
      return;
    }
    const ext = f.name.includes('.') ? f.name.slice(f.name.lastIndexOf('.') + 1).toUpperCase() : '';
    replaceChildren(
      stage,
      h(
        'div',
        { class: 'file-card t2' },
        icon(f.kind === 'file' ? 'file' : 'link', 'file-card-icon'),
        h('span', { class: 'mono' }, f.name),
        h('span', { class: 't3' }, [ext, bytes(f.size)].filter(Boolean).join(' · ')),
      ),
    );
    replaceChildren(
      side,
      h('div', { class: 'side-name', title: f.name }, f.name),
      h('div', { class: 't2' }, bytes(f.size), h('br'), `Modified ${isoDate(f.mtime)}`),
      statusPill(statusOf(f, tags)),
    );
  };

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
    h('div', { class: 'review-main' }, h('section', { class: 'viewer' }, stage, pickerSlot, toastSlot), side),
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
    },
  };
}
