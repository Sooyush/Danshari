import { h, type Child } from './dom';

export interface ConfirmOptions {
  title: string;
  body: Child | Child[];
  confirmLabel: string;
  cancelLabel?: string;
  /** Button role for the confirm action. */
  role?: 'primary' | 'danger';
}

/** Modal confirm. Enter confirms, Esc cancels. Resolves true on confirm. */
export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement as HTMLElement | null;
    const close = (result: boolean) => {
      document.removeEventListener('keydown', onKey, true);
      backdrop.remove();
      prevFocus?.focus();
      resolve(result);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        close(true);
      }
    };

    const ok = h(
      'button',
      { class: opts.role ?? 'primary', onclick: () => close(true) },
      opts.confirmLabel,
    );
    const backdrop = h(
      'div',
      { class: 'modal-backdrop', onmousedown: (e: MouseEvent) => e.target === backdrop && close(false) },
      h(
        'div',
        { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title },
        h('h3', null, opts.title),
        h('div', { class: 'modal-body' }, opts.body),
        h(
          'div',
          { class: 'actions' },
          h('button', { onclick: () => close(false) }, opts.cancelLabel ?? 'Cancel'),
          ok,
        ),
      ),
    );
    document.addEventListener('keydown', onKey, true);
    document.body.append(backdrop);
    ok.focus();
  });
}
