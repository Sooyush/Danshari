import type { Root, RootScore } from '../../shared/types';
import { acceptFolderDrop, type Ctx, type View } from '../app';
import { confirmDialog } from '../ui/dialog';
import { h, icon, replaceChildren } from '../ui/dom';
import { ltr, num, plural } from '../ui/format';
import { scanningIndicator, settingsButton, titleBar } from '../ui/titlebar';

function scoreLine(s: RootScore | undefined, scanning: boolean): string {
  if (!s || s.total === 0) return scanning ? 'Scanning…' : 'No files';
  const reviewed = s.ok + s.tbd;
  if (reviewed === 0) return `Not started · ${plural(s.total, 'file')}`;
  return `${num(reviewed)} / ${num(s.total)} · OK ${num(s.ok)} · TBD ${num(s.tbd)} · PR ${num(s.pr)}`;
}

/** Roots in the order added, with per-root score; add / remove; begin review. */
export function foldersView(ctx: Ctx): View {
  let roots: Root[] = [];
  let scores = new Map<number, RootScore>();
  let started = false;

  const notices = h('div', { class: 'notices' });
  const list = h('div', { class: 'root-list' });
  const allLine = h('span', { class: 't2 spacer' });
  const scanSlot = h('span');
  const beginBtn = h('button', { class: 'primary', onclick: () => ctx.go('review') });

  const renderNotices = () => {
    replaceChildren(
      notices,
      ctx.notices.map((n) =>
        h(
          'div',
          { class: `notice ${n.kind}`, role: 'status' },
          icon('info-circle'),
          h('span', { class: 'spacer' }, n.text),
          h(
            'button',
            {
              class: 'icon-btn',
              'aria-label': 'Dismiss',
              onclick: () => {
                ctx.dismissNotice(n.id);
                renderNotices();
              },
            },
            icon('x'),
          ),
        ),
      ),
    );
  };

  const remove = async (root: Root) => {
    const lost = await ctx.api.roots.decisionCount(root.id);
    const ok = await confirmDialog({
      title: 'Remove folder?',
      body: [
        h('div', { class: 'mono' }, root.path),
        h(
          'p',
          null,
          lost > 0
            ? `${plural(lost, 'decision')} for files in this folder will be lost.`
            : 'No decisions have been made in this folder yet.',
        ),
        h('p', { class: 't2' }, 'Nothing on disk is touched. Adding it again later starts fresh.'),
      ],
      confirmLabel: 'Remove',
    });
    if (!ok) return;
    await ctx.api.roots.remove(root.id);
    await refresh();
  };

  const render = () => {
    const scanning = ctx.scan.scanning;
    replaceChildren(scanSlot, scanning ? scanningIndicator() : null);

    if (roots.length === 0) {
      replaceChildren(
        list,
        h('div', { class: 'root-empty t2' }, 'No folders yet. Add a folder or drop one here.'),
      );
    } else {
      replaceChildren(
        list,
        roots.map((r) => {
          const s = scores.get(r.id);
          const pct = s && s.total > 0 ? ((s.ok + s.tbd) / s.total) * 100 : 0;
          return h(
            'div',
            { class: 'root-row' },
            icon('folder'),
            h(
              'div',
              { class: 'root-info' },
              h('div', { class: 'root-path path-start mono', title: r.path }, ltr(r.path)),
              h('div', { class: 'root-score t2' }, scoreLine(s, scanning)),
            ),
            h(
              'div',
              { class: 'progress', role: 'progressbar', 'aria-valuenow': Math.round(pct), 'aria-valuemin': 0, 'aria-valuemax': 100 },
              h('div', { style: `width:${pct}%` }),
            ),
            h(
              'button',
              { class: 'small', 'aria-label': `Remove ${r.path}`, title: 'Remove folder', onclick: () => remove(r) },
              icon('x'),
            ),
          );
        }),
      );
    }

    const all = [...scores.values()].reduce(
      (a, s) => ({ total: a.total + s.total, reviewed: a.reviewed + s.ok + s.tbd }),
      { total: 0, reviewed: 0 },
    );
    allLine.textContent = `All · ${num(all.reviewed)} / ${scanning ? '?' : num(all.total)} reviewed`;

    started ||= [...scores.values()].some((s) => s.ok + s.tbd > 0);
    replaceChildren(beginBtn, started ? 'Continue review' : 'Begin review', icon('arrow-right'));
    beginBtn.disabled = roots.length === 0;
  };

  const refresh = async () => {
    const [r, s, session] = await Promise.all([
      ctx.api.roots.list(),
      ctx.api.roots.scores(),
      ctx.api.session.get(),
    ]);
    roots = r;
    scores = new Map(s.map((x) => [x.rootId, x]));
    started = session.lastFileId !== null;
    render();
  };

  const addFolder = async () => {
    const p = await ctx.api.roots.pickFolder();
    if (!p) return;
    await ctx.addFolders([p]);
    renderNotices();
    await refresh();
  };

  const content = h(
    'main',
    { class: 'content' },
    h(
      'div',
      { class: 'folders' },
      h(
        'div',
        { class: 'folders-head' },
        h('h2', { class: 'spacer' }, 'Folders to review'),
        h('button', { onclick: addFolder }, icon('plus'), 'Add folder'),
      ),
      notices,
      list,
      h(
        'div',
        { class: 'folders-foot' },
        allLine,
        h('button', { onclick: () => ctx.go('summary') }, 'Summary'),
        beginBtn,
      ),
    ),
  );
  acceptFolderDrop(content, ctx, async () => {
    renderNotices();
    await refresh();
  });

  const el = h(
    'div',
    { class: 'view' },
    titleBar(
      h('span', { class: 'title' }, 'Danshari'),
      h('span', { class: 'spacer' }),
      scanSlot,
      settingsButton(() => ctx.go('settings')),
    ),
    content,
  );

  renderNotices();
  render();
  void refresh();
  const off = ctx.onScan(() => void refresh());
  return { el, destroy: off };
}
