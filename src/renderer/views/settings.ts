import type { CacheInfo, ThemeSetting } from '../../shared/types';
import type { Ctx, View } from '../app';
import { h, icon } from '../ui/dom';
import { confirmDialog } from '../ui/dialog';
import { bytes, plural } from '../ui/format';
import { titleBar } from '../ui/titlebar';

const THEMES: { value: ThemeSetting; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/** Settings. Appearance and thumbnail cache now; Tags and OCR arrive in stage 8. */
export function settingsView(ctx: Ctx): View {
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
    'div',
    { class: 'view' },
    titleBar(
      h('button', { onclick: () => ctx.back() }, icon('arrow-left'), 'Back'),
      h('span', { class: 'title' }, 'Settings'),
      h('span', { class: 'spacer' }),
    ),
    h(
      'main',
      { class: 'content' },
      h(
        'div',
        { class: 'page' },
        h(
          'section',
          { class: 'settings-section' },
          h('h2', null, 'Appearance'),
          h('div', { class: 'field' }, h('span', { class: 'label' }, 'Theme'), seg),
        ),
        h(
          'section',
          { class: 'settings-section' },
          h('h2', null, 'Thumbnails'),
          h('div', { class: 'field' }, h('span', { class: 'label' }, 'Cache'), cacheLine, clearBtn),
        ),
      ),
    ),
  );
  return { el };
}
