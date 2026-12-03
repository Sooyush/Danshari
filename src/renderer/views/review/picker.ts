import type { Tag } from '../../../shared/types';
import { h } from '../../ui/dom';

/**
 * "Keep as…" tag picker. Tag shortcut → that tag; Esc → plain keep.
 * Shortcuts are only active while the picker is open.
 */
export class TagPicker {
  readonly el: HTMLElement;
  private open = false;

  constructor(
    private tags: Tag[],
    private onPick: (tagId: number | null) => void,
  ) {
    this.el = h(
      'div',
      { class: 'tag-picker', role: 'menu', 'aria-label': 'Keep as', hidden: true },
      h('div', { class: 'tag-picker-title t3' }, 'Keep as…'),
      tags.map((t) =>
        h(
          'button',
          { class: 'tag-option', role: 'menuitem', onclick: () => this.pick(t.id) },
          h('kbd', null, t.shortcut.toUpperCase()),
          h('span', { class: 'spacer' }, t.label),
          h('span', { class: 'tag-folder mono t3', title: t.folder }, t.folder),
        ),
      ),
      h(
        'button',
        { class: 'tag-option plain t2', role: 'menuitem', onclick: () => this.pick(null) },
        h('kbd', null, 'Esc'),
        h('span', null, 'Keep, no tag'),
      ),
    );
  }

  get isOpen(): boolean {
    return this.open;
  }

  show(): void {
    this.open = true;
    this.el.hidden = false;
  }

  close(): void {
    this.open = false;
    this.el.hidden = true;
  }

  private pick(tagId: number | null): void {
    this.close();
    this.onPick(tagId);
  }

  /** Handle a key while open. Returns true if the key was used. */
  handleKey(e: KeyboardEvent): boolean {
    if (!this.open) return false;
    if (e.key === 'Escape') {
      this.pick(null);
      return true;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const tag = this.tags.find((t) => t.shortcut.toLowerCase() === e.key.toLowerCase());
      if (tag) {
        this.pick(tag.id);
        return true;
      }
    }
    return false;
  }
}
