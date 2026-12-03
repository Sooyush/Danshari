import type { CacheInfo, OcrDownloadEvent, OcrLangInfo, Tag, ThemeSetting } from '../../shared/types';
import { hasErrors, validateTag, type TagErrors, type TagInput } from '../../shared/tags';
import type { Ctx, View } from '../app';
import { h, icon } from '../ui/dom';
import { confirmDialog } from '../ui/dialog';
import { bytes, ltr, plural } from '../ui/format';
import { titleBar } from '../ui/titlebar';

type Section = 'tags' | 'ocr' | 'appearance' | 'thumbnails';

const NAV: { id: Section; label: string; icon: string }[] = [
  { id: 'tags', label: 'Tags', icon: 'tag' },
  { id: 'ocr', label: 'OCR', icon: 'text-scan-2' },
  { id: 'appearance', label: 'Appearance', icon: 'palette' },
  { id: 'thumbnails', label: 'Thumbnails', icon: 'photo' },
];

const THEMES: { value: ThemeSetting; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

let lastSection: Section = 'tags';

/** Settings: Tags, OCR languages, Appearance, Thumbnail cache. */
export function settingsView(ctx: Ctx): View {
  const pane = h('div', { class: 'settings-pane' });
  const nav = h('nav', { class: 'settings-nav', 'aria-label': 'Settings sections' });
  const cleanups: (() => void)[] = [];
  let sectionCleanup: (() => void) | null = null;

  const select = (id: Section) => {
    lastSection = id;
    sectionCleanup?.();
    sectionCleanup = null;
    nav.replaceChildren(
      ...NAV.map((n) =>
        h(
          'button',
          { class: n.id === id ? 'on' : '', 'aria-current': n.id === id ? 'page' : 'false', onclick: () => select(n.id) },
          icon(n.icon),
          n.label,
        ),
      ),
    );
    const s =
      id === 'tags' ? tagsSection(ctx) : id === 'ocr' ? ocrSection(ctx) : id === 'appearance' ? appearanceSection(ctx) : thumbsSection(ctx);
    sectionCleanup = s.destroy ?? null;
    pane.replaceChildren(s.el);
  };
  select(lastSection);
  cleanups.push(() => sectionCleanup?.());

  const el = h(
    'div',
    { class: 'view' },
    titleBar(
      h('span', { class: 'title' }, 'Settings'),
      h('span', { class: 'spacer' }),
      h('button', { onclick: () => ctx.back() }, icon('x'), 'Close'),
    ),
    h('main', { class: 'settings-layout' }, nav, pane),
  );
  return { el, destroy: () => cleanups.forEach((f) => f()) };
}

// ---------------------------------------------------------------- tags

function tagsSection(ctx: Ctx): View {
  let tags: Tag[] = [];
  /** Row being edited: a tag id, 'new', or none. */
  let editing: number | 'new' | null = null;
  const table = h('div', { class: 'tbl tag-tbl' });
  const newBtn = h('button', { class: 'primary', onclick: () => edit('new') }, icon('plus'), 'New tag');

  const load = async () => {
    tags = await ctx.api.tags.list();
    render();
  };

  const edit = (which: number | 'new' | null) => {
    editing = which;
    render();
  };

  const render = () => {
    newBtn.disabled = editing === 'new';
    const head = h('div', { class: 'tag-row t3 head' }, h('span', null, 'Label'), h('span', null, 'Key'), h('span', null, 'Target folder'), h('span'));
    const rows: HTMLElement[] = tags.map((t) => (editing === t.id ? editorRow(t) : tagRow(t)));
    if (editing === 'new') rows.push(editorRow(null));
    if (rows.length === 0) rows.push(h('div', { class: 'tbl-empty t2' }, 'No tags yet. Tags send kept files to a folder when you run Move.'));
    table.replaceChildren(head, ...rows);
    table.querySelector<HTMLInputElement>('.tag-editor input')?.focus();
  };

  const tagRow = (t: Tag) =>
    h(
      'div',
      { class: 'tag-row' },
      h('span', { class: 'ellipsis', title: t.label }, t.label),
      h('span', null, h('kbd', null, t.shortcut.toUpperCase())),
      h('span', { class: 'mono t2 ellipsis path-start', title: t.folder }, ltr(t.folder)),
      h(
        'span',
        { class: 'row-actions' },
        h('button', { class: 'small', 'aria-label': `Edit tag ${t.label}`, title: 'Edit', disabled: editing !== null, onclick: () => edit(t.id) }, icon('pencil')),
        h('button', { class: 'small', 'aria-label': `Delete tag ${t.label}`, title: 'Delete', disabled: editing !== null, onclick: () => void remove(t) }, icon('trash')),
      ),
    );

  const editorRow = (t: Tag | null) => {
    const label = h('input', { value: t?.label ?? '', 'aria-label': 'Label', placeholder: 'Label', maxlength: '60' });
    const shortcut = h('input', { class: 'mono key-input', value: t?.shortcut.toUpperCase() ?? '', 'aria-label': 'Shortcut', maxlength: '1' });
    const folder = h('input', { class: 'mono', value: t?.folder ?? '', 'aria-label': 'Target folder', placeholder: 'Choose a folder' });
    const errs = { label: h('div', { class: 'err' }), shortcut: h('div', { class: 'err' }), folder: h('div', { class: 'err' }) };
    const save = h('button', { class: 'primary', onclick: () => void doSave() }, 'Save');
    const cancel = h('button', { onclick: () => edit(null) }, 'Cancel');
    // Errors show once a field has been touched (or after a Save attempt), Save stays disabled until valid.
    const touched = new Set<keyof TagInput>(t ? ['label', 'shortcut', 'folder'] : []);
    let serverErrors: TagErrors = {};

    const input = (): TagInput => ({ label: label.value, shortcut: shortcut.value, folder: folder.value });
    const check = () => {
      const local = validateTag(input(), tags, t?.id ?? null);
      const all: TagErrors = { ...serverErrors, ...local };
      for (const [k, el] of [
        ['label', label],
        ['shortcut', shortcut],
        ['folder', folder],
      ] as const) {
        const msg = touched.has(k) ? all[k] : undefined;
        errs[k].textContent = msg ?? '';
        el.classList.toggle('bad', !!msg);
      }
      save.disabled = hasErrors(all);
    };
    for (const [k, el] of [
      ['label', label],
      ['shortcut', shortcut],
      ['folder', folder],
    ] as const) {
      el.addEventListener('input', () => {
        touched.add(k);
        delete serverErrors[k];
        if (k === 'shortcut') shortcut.value = shortcut.value.toUpperCase();
        check();
      });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !save.disabled) void doSave();
        else if (e.key === 'Escape') edit(null);
      });
    }
    shortcut.addEventListener('focus', () => shortcut.select());

    const browse = h(
      'button',
      {
        class: 'secondary',
        onclick: async () => {
          const p = await ctx.api.tags.pickFolder();
          if (p) {
            folder.value = p;
            touched.add('folder');
            delete serverErrors.folder;
            check();
          }
        },
      },
      'Browse',
    );

    const doSave = async () => {
      touched.add('label').add('shortcut').add('folder');
      check();
      if (save.disabled) return;
      save.disabled = true;
      const res = t ? await ctx.api.tags.update(t.id, input()) : await ctx.api.tags.create(input());
      if (res.ok) {
        editing = null;
        await load();
      } else {
        serverErrors = res.errors;
        check();
      }
    };

    queueMicrotask(check);
    return h(
      'div',
      { class: 'tag-row tag-editor' },
      h('span', null, label, errs.label),
      h('span', null, shortcut, errs.shortcut),
      h('span', null, h('div', { class: 'folder-input' }, folder, browse), errs.folder),
      h('span', { class: 'editor-actions' }, save, cancel),
    );
  };

  const remove = async (t: Tag) => {
    const n = await ctx.api.tags.usage(t.id);
    const ok = await confirmDialog({
      title: `Delete tag "${t.label}"?`,
      body: [
        h(
          'p',
          null,
          n === 0
            ? 'No files have this tag.'
            : `${plural(n, 'file')} ${n === 1 ? 'has' : 'have'} this tag. They'll become plain keep: they stay where they are and count as OK.`,
        ),
        h('p', { class: 't3' }, 'The folder ', h('span', { class: 'mono' }, ltr(t.folder)), ' is not touched.'),
        h('p', { class: 't3' }, "This can't be undone."),
      ],
      confirmLabel: 'Delete tag',
      role: 'danger',
    });
    if (!ok) return;
    await ctx.api.tags.remove(t.id);
    await load();
  };

  void load();
  const el = h(
    'section',
    { class: 'settings-section' },
    h('div', { class: 'section-head' }, h('h2', null, 'Tags'), h('span', { class: 'spacer' }), newBtn),
    h('p', { class: 't2' }, "Tagged files move to the tag's folder when you run Move. One tag per file."),
    table,
    h('p', { class: 't3' }, 'Shortcut: one letter or digit, not case-sensitive. Arrow keys, Esc and Z are reserved.'),
  );
  return { el };
}

// ---------------------------------------------------------------- OCR

function ocrSection(ctx: Ctx): View {
  let langs: OcrLangInfo[] = [];
  const errors = new Map<string, string>();
  const list = h('div', { class: 'tbl' });
  const search = h('input', { type: 'search', placeholder: 'Search languages…', 'aria-label': 'Search languages' });
  search.addEventListener('input', () => render());

  const rowEls = new Map<string, HTMLElement>();

  const row = (l: OcrLangInfo): HTMLElement => {
    const size = h('span', { class: 't3 lang-size' }, bytes(l.bytes));
    const err = errors.get(l.code);
    const parts: (HTMLElement | null)[] = [h('span', { class: 'lang-name' }, l.name, err ? h('span', { class: 'err' }, err) : null)];
    switch (l.state) {
      case 'bundled':
        parts.push(h('span', { class: 't3' }, 'Bundled'), icon('check', 'st-keep'));
        break;
      case 'installed':
        parts.push(size, h('span', { class: 'st-keep' }, 'Installed'), h('button', { class: 'small', onclick: () => void ctx.api.ocr.remove(l.code).then(load) }, 'Remove'));
        break;
      case 'downloading':
        parts.push(
          size,
          h('div', { class: 'progress' }, h('div', { style: `width:${Math.round((l.progress ?? 0) * 100)}%` })),
          h('button', { class: 'small', onclick: () => void ctx.api.ocr.cancelDownload(l.code) }, 'Cancel'),
        );
        break;
      default:
        parts.push(
          size,
          h(
            'button',
            {
              class: 'small secondary',
              onclick: () => {
                errors.delete(l.code);
                void ctx.api.ocr.download(l.code);
              },
            },
            icon('download'),
            'Download',
          ),
        );
    }
    return h('div', { class: 'lang-row' }, ...parts);
  };

  const render = () => {
    const q = search.value.trim().toLowerCase();
    const shown = langs.filter((l) => !q || l.name.toLowerCase().includes(q) || l.code.includes(q));
    // Bundled and installed first, then the rest by name.
    const rank = (l: OcrLangInfo) => (l.state === 'bundled' ? 0 : l.state === 'installed' ? 1 : l.state === 'downloading' ? 2 : 3);
    shown.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    rowEls.clear();
    const rows = shown.map((l) => {
      const r = row(l);
      rowEls.set(l.code, r);
      return r;
    });
    list.replaceChildren(...(rows.length ? rows : [h('div', { class: 'tbl-empty t2' }, 'No language matches.')]));
  };

  const load = async () => {
    langs = await ctx.api.ocr.catalog();
    render();
  };

  const onEvent = (e: OcrDownloadEvent) => {
    const l = langs.find((x) => x.code === e.code);
    if (!l) return;
    const stateChanged = l.state !== e.state;
    l.state = e.state;
    l.progress = e.progress;
    if (e.error) errors.set(e.code, e.error);
    if (stateChanged || e.error) {
      render();
    } else {
      // Progress only: update the bar in place (no re-sort, no flicker).
      const bar = rowEls.get(e.code)?.querySelector<HTMLElement>('.progress > div');
      if (bar) bar.style.width = `${Math.round((e.progress ?? 0) * 100)}%`;
    }
  };
  const off = ctx.api.ocr.onDownload(onEvent);

  void load();
  const el = h(
    'section',
    { class: 'settings-section' },
    h('h2', null, 'OCR languages'),
    h('p', { class: 't2' }, 'English works offline. Other languages download once, then work offline too.'),
    search,
    list,
  );
  return { el, destroy: off };
}

// ---------------------------------------------------------------- appearance

function appearanceSection(ctx: Ctx): View {
  const seg = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Theme' });
  const render = (current: ThemeSetting) => {
    seg.replaceChildren(
      ...THEMES.map((t) =>
        h(
          'button',
          {
            role: 'radio',
            'aria-checked': String(t.value === current),
            onclick: async () => render((await ctx.api.session.updateSettings({ theme: t.value })).theme),
          },
          t.label,
        ),
      ),
    );
  };
  void ctx.api.session.get().then((s) => render(s.settings.theme));
  const el = h(
    'section',
    { class: 'settings-section' },
    h('h2', null, 'Appearance'),
    h('div', { class: 'field' }, h('span', { class: 'label' }, 'Theme'), seg),
  );
  return { el };
}

// ---------------------------------------------------------------- thumbnails

function thumbsSection(ctx: Ctx): View {
  // Thumbnail cache: size + clear (folder goes to the Trash; thumbnails regenerate when shown).
  const cacheLine = h('span', { class: 't2 spacer' }, '…');
  const clearBtn = h('button', { onclick: () => void clear() }, icon('trash'), 'Clear thumbnails');
  const showCache = (c: CacheInfo) => {
    cacheLine.textContent = c.files > 0 ? `${plural(c.files, 'thumbnail')} · ${bytes(c.bytes)}` : 'Empty';
    clearBtn.disabled = c.files === 0;
  };
  const clear = async () => {
    const ok = await confirmDialog({
      title: 'Clear thumbnails?',
      body: h('p', null, 'The thumbnail cache folder moves to the Trash. Thumbnails are made again when shown. Your files are not touched.'),
      confirmLabel: 'Clear thumbnails',
    });
    if (!ok) return;
    clearBtn.disabled = true;
    showCache(await ctx.api.thumbs.clearCache());
  };
  void ctx.api.thumbs.cacheInfo().then(showCache);
  const el = h(
    'section',
    { class: 'settings-section' },
    h('h2', null, 'Thumbnails'),
    h('div', { class: 'field' }, h('span', { class: 'label' }, 'Cache'), cacheLine, clearBtn),
  );
  return { el };
}
