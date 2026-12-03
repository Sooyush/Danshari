import type { ThemeSetting } from '../../shared/types';
import type { Ctx, View } from '../app';
import { h, icon } from '../ui/dom';
import { titleBar } from '../ui/titlebar';

const THEMES: { value: ThemeSetting; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/** Settings. Appearance now; Tags and OCR arrive in stage 8. */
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
      ),
    ),
  );
  return { el };
}
