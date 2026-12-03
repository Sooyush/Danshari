import { appIcon } from './app-icon';
import { h, icon, type Child } from './dom';

/**
 * Custom title bar: draggable; buttons inside stay clickable. Space is left for
 * the macOS traffic lights (left) and the Windows caption buttons (right).
 */
export function titleBar(...children: (Child | Child[])[]): HTMLElement {
  return h('header', { class: 'titlebar' }, appIcon(16), ...children);
}

export function settingsButton(onclick: () => void): HTMLButtonElement {
  return h(
    'button',
    { class: 'icon-btn', title: 'Settings', 'aria-label': 'Settings', onclick },
    icon('settings'),
  );
}

export function scanningIndicator(): HTMLElement {
  return h(
    'span',
    { class: 'scanning', role: 'status' },
    icon('loader-2', 'spin'),
    'scanning…',
  );
}
