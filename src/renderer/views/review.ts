import type { FileEntry } from '../../shared/types';
import type { Ctx, View } from '../app';
import { h, icon, replaceChildren } from '../ui/dom';
import { ltr, num } from '../ui/format';
import { scanningIndicator, settingsButton, titleBar } from '../ui/titlebar';

/**
 * Review screen shell: title bar (path, scanning indicator, counter, Rescan,
 * Folders, Summary, Settings). The review loop itself is stage 4.
 */
export function reviewView(ctx: Ctx): View {
  let file: FileEntry | null = null;
  let index = -1;

  const pathEl = h('span', { class: 'path path-start' });
  const scanSlot = h('span');
  const counter = h('span', { class: 'counter' });
  const body = h('main', { class: 'content review-body' });

  const rescanBtn = h(
    'button',
    {
      onclick: async () => {
        if (file) await ctx.api.scan.rescanFolderOf(file.id);
      },
      title: 'Rescan this file’s folder',
    },
    icon('refresh'),
    'Rescan',
  );

  const render = () => {
    const scanning = ctx.scan.scanning;
    pathEl.textContent = file ? ltr(file.path) : '';
    pathEl.title = file?.path ?? '';
    replaceChildren(scanSlot, scanning ? scanningIndicator() : null);
    const total = scanning ? '?' : num(ctx.scan.total);
    counter.textContent = `${file ? num(index + 1) : 0} / ${total}`;
    rescanBtn.disabled = !file;
    replaceChildren(
      body,
      file
        ? h('div', { class: 'placeholder t2' }, h('div', { class: 'mono' }, file.name))
        : h('div', { class: 'placeholder t2' }, scanning ? 'Looking for files…' : 'No files to review.'),
    );
  };

  const load = async () => {
    const session = await ctx.api.session.get();
    let f = session.lastFileId !== null ? await ctx.api.files.get(session.lastFileId) : null;
    if (!f) f = (await ctx.api.files.list(0, 1))[0] ?? null;
    file = f;
    index = f ? await ctx.api.files.indexOf(f.id) : -1;
    render();
  };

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
    body,
  );

  render();
  void load();
  const off = ctx.onScan(() => void load());
  return { el, destroy: off };
}
