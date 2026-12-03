import type { DanshariApi, FileEntry, MediaInfo } from '../../shared/types';
import { h, icon } from '../ui/dom';

export type ViewerMode = 'view' | 'crop' | 'trim' | 'ocr';

/** What a viewer needs from the review screen. */
export interface ViewerHost {
  api: DanshariApi;
  /** Crop and trim modes take over the keys (arrows don't decide). */
  setMode(mode: ViewerMode): void;
  notify(text: string, warn?: boolean): void;
  /** Dimensions / duration learned while showing (e.g. from the video element). */
  onMeta(meta: { width?: number; height?: number; duration?: number }): void;
}

export interface ViewerPart {
  el: HTMLElement;
  destroy(): void;
  /** Keys while this part is shown. Returns true if used. */
  handleKey?(e: KeyboardEvent): boolean;
}

/** Open file (primary) + Open file folder (secondary). */
export function openButtons(api: DanshariApi, f: FileEntry, host?: ViewerHost): HTMLElement[] {
  return [
    h(
      'button',
      {
        class: 'primary',
        onclick: async () => {
          const err = await api.shell.openFile(f.id);
          if (err) host?.notify(`Couldn't open: ${err}`, true);
        },
      },
      icon('external-link'),
      'Open file',
    ),
    h('button', { class: 'secondary', onclick: () => void api.shell.showFile(f.id) }, icon('folder'), 'Open file folder'),
  ];
}

/** "Can't preview this file": detected type + reason, path, open buttons. Arrow keys still work. */
export function cantPreview(host: ViewerHost, f: FileEntry, info: MediaInfo | null, reason: string): ViewerPart {
  const detected = info ? `Detected: ${info.sniffed.label}` : 'Unknown type';
  const el = h(
    'div',
    { class: 'cant-preview' },
    icon('file-off', 'cant-icon t2'),
    h('div', { class: 'cant-title' }, 'Can’t preview this file'),
    h('div', { class: 't2' }, `${detected} · ${reason}`),
    h('div', { class: 't3 mono cant-path', title: f.path }, f.path),
    h('div', { class: 'cant-actions' }, openButtons(host.api, f, host)),
    h('div', { class: 't3' }, 'Arrow keys still work.'),
  );
  return { el, destroy() {} };
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 02:31.0 or 1:02:31.0 */
export function clock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = (sec % 60).toFixed(1).padStart(4, '0');
  return h > 0 ? `${h}:${pad2(m)}:${s}` : `${pad2(m)}:${s}`;
}

/** 57.4 s / 3 min 12 s / 1 h 4 min */
export function durationText(sec: number): string {
  if (sec < 60) return `${sec.toFixed(1)} s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m} min ${Math.round(sec % 60)} s`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}
