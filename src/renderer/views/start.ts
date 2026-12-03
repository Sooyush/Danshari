import { acceptFolderDrop, type Ctx, type View } from '../app';
import { appIcon } from '../ui/app-icon';
import { h, icon, replaceChildren } from '../ui/dom';
import { settingsButton, titleBar } from '../ui/titlebar';

/** First launch only: "Choose what to tidy". */
export function startView(ctx: Ctx): View {
  const errors = h('div', { class: 'start-errors' });

  const after = (added: number) => {
    if (added > 0) {
      ctx.go('folders');
      return;
    }
    replaceChildren(
      errors,
      ctx.notices.map((n) => h('div', { class: `notice ${n.kind}` }, icon('info-circle'), n.text)),
    );
    ctx.notices = [];
  };

  const pick = async () => {
    const p = await ctx.api.roots.pickFolder();
    if (p) after(await ctx.addFolders([p]));
  };

  const drop = h(
    'div',
    { class: 'dropzone' },
    icon('folder-plus'),
    h('span', null, 'Drop folders here'),
    h('button', { class: 'primary', onclick: pick }, 'Add folder'),
  );
  acceptFolderDrop(drop, ctx, after);

  const el = h(
    'div',
    { class: 'view' },
    titleBar(h('span', { class: 'title' }, 'Danshari'), h('span', { class: 'spacer' }), settingsButton(() => ctx.go('settings'))),
    h(
      'main',
      { class: 'content start' },
      appIcon(72),
      h('h1', null, 'Choose what to tidy'),
      h('p', null, 'Add one or more folders. Nothing is moved or deleted until you confirm at the end.'),
      drop,
      errors,
    ),
  );
  return { el };
}
