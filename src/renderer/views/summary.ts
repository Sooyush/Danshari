import type {
  ActionResult,
  ClashChoice,
  FileEntry,
  MoveClash,
  Root,
  SummaryGroup,
  SummaryTotals,
  Tag,
  TagGroup,
} from '../../shared/types';
import type { Ctx, View } from '../app';
import { confirmDialog } from '../ui/dialog';
import { h, icon, replaceChildren, type Child } from '../ui/dom';
import { bytes, ltr, num, plural, relativeLabel } from '../ui/format';
import { scanningIndicator, titleBar } from '../ui/titlebar';

/** Rows shown before a list is expanded, then loaded per click. */
const FIRST_ROWS = 5;
const PAGE = 100;

function segmented<T extends string>(
  label: string,
  options: { value: T; label: string }[],
  value: T | null,
  onPick: (v: T) => void,
): HTMLElement {
  return h(
    'div',
    { class: 'segmented small', role: 'radiogroup', 'aria-label': label },
    options.map((o) =>
      h('button', { role: 'radio', 'aria-checked': String(o.value === value), onclick: () => onPick(o.value) }, o.label),
    ),
  );
}

/**
 * End of review: totals, one section per group (lists collapsed after a few
 * rows, per-row unmark), Delete (to Trash) and Move (to tag folders) with
 * name-clash resolution, then a results report. Reachable at any time.
 */
export function summaryView(ctx: Ctx): View {
  const { api } = ctx;
  const isMac = api.app.platform === 'darwin';
  const trashName = isMac ? 'Trash' : 'Recycle Bin';
  let roots: Root[] = [];
  let tags = new Map<number, Tag>();
  let totals: SummaryTotals | null = null;
  let groups: TagGroup[] = [];
  /** Tagged files not yet in their tag's folder. */
  let toMove = 0;
  /** Rows loaded per section; more on "+ N more". */
  const loaded: Record<SummaryGroup, FileEntry[]> = { delete: [], tagged: [], keep: [], skipped: [] };
  const open: Record<SummaryGroup, boolean> = { delete: true, tagged: true, keep: false, skipped: false };
  let screen: 'summary' | 'clashes' | 'running' | 'results' = 'summary';

  const main = h('main', { class: 'content' });
  const scanSlot = h('span');
  const el = h(
    'div',
    { class: 'view' },
    titleBar(
      h('span', { class: 'title' }, 'Summary'),
      scanSlot,
      h('span', { class: 'spacer' }),
      h('button', { onclick: () => ctx.back() }, icon('arrow-left'), 'Back to review'),
    ),
    main,
  );

  const rel = (f: FileEntry) => {
    const root = roots.find((r) => r.id === f.rootId);
    return root ? relativeLabel(f.path, root.path) : f.path;
  };
  const count = (g: SummaryGroup) =>
    !totals ? 0 : g === 'delete' ? totals.delete.count : g === 'tagged' ? totals.tagged.count : g === 'keep' ? totals.keep : totals.later + totals.pending;

  // ---------------------------------------------------------------- data

  const load = async () => {
    const [r, t, tot, tg, plan] = await Promise.all([
      api.roots.list(),
      api.tags.list(),
      api.summary.totals(),
      api.summary.tagGroups(),
      api.actions.planMove(),
    ]);
    toMove = plan.total;
    roots = r;
    tags = new Map(t.map((x) => [x.id, x]));
    totals = tot;
    groups = tg;
    await Promise.all(
      (Object.keys(loaded) as SummaryGroup[]).map(async (g) => {
        const n = Math.max(FIRST_ROWS, loaded[g].length);
        loaded[g] = open[g] ? await api.summary.list(g, 0, n) : [];
      }),
    );
    if (screen === 'summary') render();
  };

  const more = async (g: SummaryGroup) => {
    const rows = await api.summary.list(g, loaded[g].length, loaded[g].length < FIRST_ROWS ? FIRST_ROWS : PAGE);
    loaded[g] = [...loaded[g], ...rows];
    render();
  };

  const collapse = (g: SummaryGroup) => {
    loaded[g] = loaded[g].slice(0, FIRST_ROWS);
    render();
  };

  const toggle = async (g: SummaryGroup) => {
    open[g] = !open[g];
    loaded[g] = open[g] ? await api.summary.list(g, 0, FIRST_ROWS) : [];
    render();
  };

  // ---------------------------------------------------------------- summary screen

  const stat = (label: string, n: number, sub: string, cls: string) =>
    h('div', { class: 'stat' }, h('div', { class: 't2' }, label), h('div', { class: `stat-n ${cls}` }, num(n)), h('div', { class: 't3' }, sub));

  const fileRow = (f: FileEntry) => {
    const tag = f.tagId !== null ? tags.get(f.tagId) : undefined;
    return h(
      'div',
      { class: 'sum-row' },
      h('span', { class: 'mono sum-path path-start', title: f.path }, ltr(rel(f))),
      tag ? h('span', { class: 'sum-tag t2' }, icon('tag'), tag.label) : null,
      f.status === 'later' ? h('span', { class: 'sum-tag t2' }, icon('clock'), 'Later') : null,
      h('span', { class: 't3 sum-size' }, bytes(f.size)),
      f.status !== 'pending'
        ? h(
            'button',
            {
              class: 'icon-btn',
              title: 'Back to Pending Review. Can’t be undone.',
              'aria-label': `Unmark ${f.name}. Can't be undone.`,
              onclick: async () => {
                await api.summary.unmark(f.id);
                await load();
              },
            },
            icon('arrow-back-up'),
          )
        : h('span', { class: 'icon-spacer' }),
    );
  };

  const list = (g: SummaryGroup) => {
    if (!open[g]) return null;
    const rows = loaded[g];
    const rest = count(g) - rows.length;
    return h(
      'div',
      { class: 'sum-list' },
      rows.map(fileRow),
      rest > 0 ? h('button', { class: 'link-btn t3', onclick: () => void more(g) }, `+ ${num(rest)} more ▾`) : null,
      rows.length > FIRST_ROWS ? h('button', { class: 'link-btn t3', onclick: () => collapse(g) }, 'Show less ▴') : null,
    );
  };

  const section = (g: SummaryGroup, head: Child[], extra?: Child) =>
    h('section', { class: 'sum-sec' }, h('div', { class: 'sum-head' }, head), extra ?? null, list(g));

  const collapsible = (g: SummaryGroup, iconName: string, cls: string, label: string) =>
    section(g, [
      h(
        'button',
        { class: 'sum-toggle', 'aria-expanded': String(open[g]), onclick: () => void toggle(g) },
        icon(iconName, cls),
        h('span', { class: 'sum-title' }, `${label} · ${num(count(g))}`),
        h('span', { class: 'spacer' }),
        h('span', { class: 't3' }, open[g] ? '▾' : '▸'),
      ),
    ]);

  const render = () => {
    replaceChildren(scanSlot, ctx.scan.scanning ? scanningIndicator() : null);
    if (screen !== 'summary' || !totals) return;
    const t = totals;
    const nDel = t.delete.count;
    const nTag = t.tagged.count;
    replaceChildren(
      main,
      h(
        'div',
        { class: 'page wide' },
        h(
          'div',
          { class: 'stats' },
          stat('To be deleted', nDel, bytes(t.delete.bytes), 'st-delete'),
          stat('Tagged', nTag, plural(t.tagged.tags, 'tag'), 'st-tag'),
          stat('Plain keep', t.keep, 'stay in place', 'st-keep'),
          stat('Skipped / pending', t.later + t.pending, `${num(t.later)} later · ${num(t.pending)} pending`, ''),
        ),
        section('delete', [
          icon('trash', 'st-delete'),
          h('span', { class: 'sum-title' }, `To be deleted · ${num(nDel)}`),
          h('span', { class: 'spacer' }),
          h('span', { class: 't3' }, `Moved to ${trashName}, not erased`),
          h('button', { class: 'danger', disabled: nDel === 0, onclick: () => void runTrash() }, icon('trash'), `Move ${num(nDel)} to ${trashName}`),
        ]),
        section(
          'tagged',
          [
            icon('tag', 'st-tag'),
            h('span', { class: 'sum-title' }, `Tagged · ${num(nTag)}`),
            h('span', { class: 'spacer' }),
            nTag > 0 && toMove === 0
              ? h('span', { class: 't3' }, 'All in their tag folders')
              : h('button', { class: 'primary', disabled: toMove === 0, onclick: () => void runMove() }, icon('folder-share'), `Move ${num(toMove)} to tag folders`),
          ],
          groups.length
            ? h(
                'div',
                { class: 'sum-tags' },
                groups.map((g) =>
                  h(
                    'div',
                    { class: 'sum-row' },
                    h(
                      'span',
                      { class: 'spacer' },
                      h('b', null, g.tag.label),
                      ' ',
                      h('span', { class: 't3' }, '→ ', h('span', { class: 'mono' }, g.tag.folder), g.newFolder ? ' · new folder' : ''),
                    ),
                    h('span', { class: 't2' }, num(g.count)),
                  ),
                ),
              )
            : null,
        ),
        h(
          'div',
          { class: 'sum-pair' },
          collapsible('keep', 'check', 'st-keep', 'Plain keep'),
          collapsible('skipped', 'clock', 'st-later', 'Skipped / pending'),
        ),
      ),
    );
  };

  // ---------------------------------------------------------------- actions

  const progressLine = h('div', { class: 't2' });
  const offProgress = api.actions.onProgress((p) => {
    progressLine.textContent = `${p.kind === 'trash' ? `Moving to ${trashName}` : 'Moving'}… ${num(p.done)} / ${num(p.total)}`;
  });

  const running = (title: string) => {
    screen = 'running';
    progressLine.textContent = '';
    replaceChildren(main, h('div', { class: 'page' }, h('div', { class: 'running' }, icon('loader-2', 'spin'), h('b', null, title), progressLine)));
  };

  const finish = async (res: Promise<ActionResult>) => {
    try {
      showResults(await res);
    } catch (err) {
      showResults({ kind: 'move', done: 0, skipped: 0, failed: [{ path: '', reason: (err as Error).message }] });
    }
  };

  const runTrash = async () => {
    if (!totals) return;
    const { count: n, bytes: size } = totals.delete;
    const ok = await confirmDialog({
      title: `Move ${plural(n, 'file')} to ${trashName}?`,
      body: h('p', { class: 't2' }, `${bytes(size)}. You can restore them from the ${trashName}. Nothing is erased permanently.`),
      confirmLabel: `Move to ${trashName}`,
      role: 'danger',
    });
    if (!ok) return;
    running(`Moving ${plural(n, 'file')} to ${trashName}`);
    await finish(api.actions.trash());
  };

  const runMove = async () => {
    if (!totals) return;
    const plan = await api.actions.planMove();
    if (plan.total === 0) {
      showResults({ kind: 'move', done: 0, skipped: 0, failed: [] });
      return;
    }
    const ok = await confirmDialog({
      title: `Move ${plural(plan.total, 'file')} to tag folders?`,
      body: [
        h(
          'div',
          { class: 'sum-confirm-tags' },
          groups.map((g) =>
            h('div', null, h('b', null, g.tag.label), ' → ', h('span', { class: 'mono' }, g.tag.folder), g.newFolder ? h('span', { class: 't3' }, ' · new folder') : null),
          ),
        ),
        plan.newFolders.length ? h('p', { class: 't2' }, `${plural(plan.newFolders.length, 'folder')} will be created.`) : null,
        plan.clashes.length ? h('p', { class: 't2' }, `${plural(plan.clashes.length, 'name clash', 'name clashes')}: you choose for each next. Nothing is overwritten.`) : null,
      ],
      confirmLabel: plan.clashes.length ? 'Next' : 'Move',
    });
    if (!ok) return;
    if (plan.clashes.length) showClashes(plan.clashes);
    else {
      running(`Moving ${plural(plan.total, 'file')}`);
      await finish(api.actions.move({}));
    }
  };

  /** Name clashes: per file Keep both ("name (1).ext") or Skip; bulk toggle sets every row. */
  const showClashes = (clashes: MoveClash[]) => {
    screen = 'clashes';
    const choice = new Map<number, ClashChoice>(clashes.map((c) => [c.fileId, 'keep-both']));
    const draw = () => {
      const all = [...choice.values()];
      const bulk: ClashChoice | null = all.every((v) => v === 'keep-both') ? 'keep-both' : all.every((v) => v === 'skip') ? 'skip' : null;
      const opts = [
        { value: 'keep-both' as const, label: 'Keep both' },
        { value: 'skip' as const, label: 'Skip' },
      ];
      replaceChildren(
        main,
        h(
          'div',
          { class: 'page wide' },
          h(
            'div',
            { class: 'clash-head' },
            h('span', { class: 'sum-title' }, `Name clashes · ${num(clashes.length)}`),
            h('span', { class: 't3' }, 'Nothing is overwritten. Choose per file.'),
            h('span', { class: 'spacer' }),
            h('span', { class: 't3' }, 'All:'),
            segmented('All clashes', opts, bulk, (v) => {
              for (const c of clashes) choice.set(c.fileId, v);
              draw();
            }),
          ),
          clashes.map((c) =>
            h(
              'div',
              { class: 'sum-sec clash-row' },
              h(
                'div',
                { class: 'clash-info' },
                h('div', { class: 'mono' }, c.name),
                h(
                  'div',
                  { class: 't3' },
                  `${c.tagLabel} → `,
                  h('span', { class: 'mono' }, c.targetDir),
                  choice.get(c.fileId) === 'keep-both' ? [' · would be ', h('span', { class: 'mono' }, c.suggestion)] : ' · stays where it is',
                ),
              ),
              h('button', { class: 'secondary', onclick: () => void api.shell.showFile(c.fileId) }, icon('folder'), 'Current'),
              h('button', { class: 'secondary', onclick: () => void api.shell.openTagFolder(c.fileId) }, icon('folder'), 'Target'),
              segmented(`Clash for ${c.name}`, opts, choice.get(c.fileId) ?? null, (v) => {
                choice.set(c.fileId, v);
                draw();
              }),
            ),
          ),
          h(
            'div',
            { class: 'actions-row' },
            h(
              'button',
              {
                onclick: () => {
                  screen = 'summary';
                  void load();
                },
              },
              'Cancel move',
            ),
            h(
              'button',
              {
                class: 'primary',
                onclick: async () => {
                  running('Moving files');
                  await finish(api.actions.move(Object.fromEntries(choice)));
                },
              },
              'Continue move',
            ),
          ),
        ),
      );
    };
    draw();
  };

  const showResults = (r: ActionResult) => {
    screen = 'results';
    const scanning = h('span', { class: 't2' });
    const drawScan = () => replaceChildren(scanning, ctx.scan.scanning ? [icon('loader-2', 'spin'), ' Rescanning to confirm…'] : [icon('check'), ' Rescan done']);
    drawScan();
    resultsScan = drawScan;
    const failText = r.failed.map((f) => `${f.path}\t${f.reason}`).join('\n');
    replaceChildren(
      main,
      h(
        'div',
        { class: 'page wide' },
        h('div', { class: 'clash-head' }, h('span', { class: 'sum-title' }, 'Results'), h('span', { class: 'spacer' }), scanning),
        h(
          'div',
          { class: 'result-counts' },
          h('span', { class: 'st-keep' }, icon('check'), ` ${num(r.done)} ${r.kind === 'trash' ? `moved to ${trashName}` : 'moved'}`),
          r.kind === 'move' ? h('span', { class: 't2' }, `${num(r.skipped)} skipped by you`) : null,
          h('span', { class: r.failed.length ? 'st-later' : 't2' }, r.failed.length ? icon('alert-triangle') : null, ` ${num(r.failed.length)} failed`),
        ),
        r.failed.length
          ? h(
              'div',
              { class: 'sum-sec' },
              r.failed.map((f) =>
                h('div', { class: 'sum-row' }, h('span', { class: 'mono sum-path', title: f.path }, f.path), h('span', { class: 'st-later' }, f.reason)),
              ),
            )
          : null,
        h(
          'div',
          { class: 'actions-row' },
          r.failed.length
            ? h(
                'button',
                {
                  onclick: async (e: MouseEvent) => {
                    await api.shell.copyText(failText);
                    (e.currentTarget as HTMLButtonElement).textContent = 'Copied';
                  },
                },
                icon('copy'),
                'Copy list',
              )
            : null,
          h(
            'button',
            {
              class: 'primary',
              onclick: () => {
                screen = 'summary';
                resultsScan = null;
                void load();
              },
            },
            'Done',
          ),
        ),
      ),
    );
  };

  let resultsScan: (() => void) | null = null;
  const offScan = ctx.onScan(() => {
    resultsScan?.();
    if (screen === 'summary') void load();
    else replaceChildren(scanSlot, ctx.scan.scanning ? scanningIndicator() : null);
  });

  void load();
  return {
    el,
    destroy() {
      offProgress();
      offScan();
    },
  };
}
