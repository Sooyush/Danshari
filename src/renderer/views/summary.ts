import type { Ctx, View } from '../app';
import { h, icon } from '../ui/dom';
import { titleBar } from '../ui/titlebar';

/** End-of-review summary (stage 7). Reachable at any time. */
export function summaryView(ctx: Ctx): View {
  const el = h(
    'div',
    { class: 'view' },
    titleBar(
      h('button', { onclick: () => ctx.back() }, icon('arrow-left'), 'Back'),
      h('span', { class: 'title' }, 'Summary'),
      h('span', { class: 'spacer' }),
    ),
    h('main', { class: 'content' }, h('div', { class: 'placeholder t2' }, 'Summary arrives in a later stage.')),
  );
  return { el };
}
