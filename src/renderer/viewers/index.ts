import type { FileEntry, MediaInfo } from '../../shared/types';
import { h, icon } from '../ui/dom';
import { cantPreview, type ViewerHost, type ViewerPart } from './common';
import { imageViewer } from './image';
import { textViewer } from './text';
import { videoViewer } from './video';

export type { ViewerHost, ViewerMode } from './common';

/**
 * Picks the viewer for the current file by detected content type and keeps
 * it while only the file's status changes.
 */
export class Viewer {
  readonly el = h('div', { class: 'viewer-stage' });
  info: MediaInfo | null = null;
  private part: ViewerPart | null = null;
  private shownKey = '';
  private token = 0;

  constructor(private host: ViewerHost & { onInfo(info: MediaInfo | null): void }) {}

  async show(f: FileEntry | null, emptyText: string): Promise<void> {
    const key = f ? `${f.id}|${f.size}|${f.mtime}` : '';
    if (key && key === this.shownKey) return;
    this.shownKey = key;
    const token = ++this.token;
    this.clear();
    if (!f) {
      this.el.replaceChildren(h('div', { class: 'placeholder t2' }, emptyText));
      this.host.onInfo(null);
      return;
    }
    // Only show a loading state if detection takes a moment.
    const slow = window.setTimeout(() => {
      if (token === this.token) this.el.replaceChildren(h('div', { class: 'placeholder t2' }, icon('loader-2', 'spin'), ' Loading…'));
    }, 150);
    const info = await this.host.api.media.info(f.id).catch(() => null);
    window.clearTimeout(slow);
    if (token !== this.token) return;
    this.info = info;
    this.host.onInfo(info);
    this.part = await this.build(f, info, token);
    if (token !== this.token || !this.part) return;
    this.el.replaceChildren(this.part.el);
  }

  private async build(f: FileEntry, info: MediaInfo | null, token: number): Promise<ViewerPart | null> {
    const { host } = this;
    if (!info) return cantPreview(host, f, null, 'The file is no longer in the session');
    switch (info.presentation) {
      case 'image':
        return imageViewer(host, f, info, host.api.media.url(f.id));
      case 'image-preview': {
        this.el.replaceChildren(h('div', { class: 'placeholder t2' }, icon('loader-2', 'spin'), ' Making a preview…'));
        const r = await host.api.media.preview(f.id);
        if (token !== this.token) return null;
        return r.ok ? imageViewer(host, f, info, r.url) : cantPreview(host, f, info, r.reason);
      }
      case 'media':
      case 'media-transcode':
        return videoViewer(host, f, info);
      case 'text':
        return textViewer(host, f, info);
      default:
        return cantPreview(host, f, info, info.reason ?? 'No preview for this type');
    }
  }

  /** Force a rebuild next time (e.g. after a rescan changed the file). */
  reset(): void {
    this.shownKey = '';
  }

  handleKey(e: KeyboardEvent): boolean {
    return this.part?.handleKey?.(e) ?? false;
  }

  private clear(): void {
    this.part?.destroy();
    this.part = null;
    this.info = null;
    this.host.setMode('view');
  }

  destroy(): void {
    this.token++;
    this.clear();
  }
}
