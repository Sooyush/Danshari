import type { FileEntry, MediaInfo } from '../../shared/types';
import { h, icon } from '../ui/dom';
import { num } from '../ui/format';
import { cantPreview, type ViewerHost, type ViewerPart } from './common';

/** First 1,000 characters, detected encoding, Open file. */
export function textViewer(host: ViewerHost, f: FileEntry, info: MediaInfo): ViewerPart {
  let destroyed = false;
  const pre = h('pre', { class: 'tv-text mono' });
  const note = h('span', { class: 't3' }, 'Reading…');
  const el = h(
    'div',
    { class: 'tv' },
    h('div', { class: 'tv-head' }, h('span', { class: 'spacer' }), h('span', { class: 'pill' }, `Detected: ${info.sniffed.label.replace(/^\w/, (c) => c.toLowerCase())}`)),
    pre,
    h(
      'div',
      { class: 'tv-foot' },
      note,
      h('span', { class: 'spacer' }),
      h(
        'button',
        {
          onclick: async () => {
            const err = await host.api.shell.openFile(f.id);
            if (err) host.notify(`Couldn't open: ${err}`, true);
          },
        },
        icon('external-link'),
        'Open file',
      ),
    ),
  );

  void host.api.media.text(f.id).then((t) => {
    if (destroyed) return;
    if (!t) {
      el.replaceWith(cantPreview(host, f, info, 'The text could not be read').el);
      return;
    }
    pre.textContent = t.text;
    note.textContent =
      t.total > t.text.length
        ? `Showing first ${num(t.text.length)} of ${num(t.total)} characters`
        : `${num(t.total)} characters`;
  });

  return {
    el,
    destroy() {
      destroyed = true;
    },
  };
}
