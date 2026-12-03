import type { FileEntry, SaveCopyResult } from '../../shared/types';
import { h, icon } from '../ui/dom';
import type { ViewerHost } from './common';

/**
 * Name-clash dialog: the existing file is never overwritten. Editable name
 * pre-filled with the first free "<name> (n).<ext>", Show existing, Cancel,
 * Save copy. The name is checked again on save.
 */
function clashDialog(
  host: ViewerHost,
  f: FileEntry,
  existing: string,
  suggestion: string,
  save: (name: string) => Promise<SaveCopyResult>,
): Promise<SaveCopyResult | null> {
  return new Promise((resolve) => {
    let busy = false;
    const msg = h('span', { class: 't2' });
    const err = h('div', { class: 'field-error', role: 'alert' });
    const input = h('input', { class: 'mono', type: 'text', value: suggestion, spellcheck: 'false', 'aria-label': 'Save as' });
    let shown = existing;
    const setExisting = (name: string) => {
      shown = name;
      msg.replaceChildren(h('span', { class: 'mono' }, name), ' is already in this folder. It won’t be overwritten.');
    };
    setExisting(existing);

    const close = (r: SaveCopyResult | null) => {
      document.removeEventListener('keydown', onKey, true);
      backdrop.remove();
      resolve(r);
    };
    const submit = async () => {
      if (busy) return;
      busy = true;
      saveBtn.disabled = true;
      err.textContent = '';
      const r = await save(input.value);
      busy = false;
      saveBtn.disabled = false;
      if (r.kind === 'exists') {
        setExisting(r.name);
        input.value = r.suggestion;
        input.select();
      } else if (r.kind === 'invalid') {
        err.textContent = r.reason;
        input.focus();
      } else {
        close(r);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(null);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        void submit();
      }
    };
    const saveBtn = h('button', { class: 'primary', onclick: () => void submit() }, 'Save copy');
    const backdrop = h(
      'div',
      { class: 'modal-backdrop' },
      h(
        'div',
        { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'A file with this name exists' },
        h('h3', { class: 'modal-title-warn' }, icon('alert-triangle'), 'A file with this name exists'),
        h('div', { class: 'modal-body' }, msg, h('label', { class: 'field-stack t2' }, 'Save as', input), err),
        h(
          'div',
          { class: 'actions' },
          h('button', { class: 'secondary', onclick: () => void host.api.shell.showSibling(f.id, shown) }, icon('folder'), 'Show existing'),
          h('span', { class: 'spacer' }),
          h('button', { onclick: () => close(null) }, 'Cancel'),
          saveBtn,
        ),
      ),
    );
    document.addEventListener('keydown', onKey, true);
    document.body.append(backdrop);
    input.focus();
    // Select the name part, not the extension.
    const dot = suggestion.lastIndexOf('.');
    input.setSelectionRange(0, dot > 0 ? dot : suggestion.length);
  });
}

/** Save a crop/trim copy under `name`, resolving name clashes with the user. True when saved. */
export async function saveCopy(
  host: ViewerHost,
  f: FileEntry,
  name: string,
  save: (name: string) => Promise<SaveCopyResult>,
): Promise<boolean> {
  let r: SaveCopyResult | null = await save(name);
  if (r.kind === 'exists') r = await clashDialog(host, f, r.name, r.suggestion, save);
  if (!r) return false;
  if (r.kind === 'saved') {
    host.notify(`Saved ${r.file.name} · added after the original as Pending`);
    return true;
  }
  host.notify(r.kind === 'exists' ? `${r.name} already exists.` : r.reason, true);
  return false;
}
