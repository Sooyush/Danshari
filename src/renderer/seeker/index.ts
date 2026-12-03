import { THUMB_SCHEME, extOf, hasThumbnail } from '../../shared/media';
import type { DanshariApi, FileEntry, Tag } from '../../shared/types';
import { h, icon } from '../ui/dom';
import { statusOf } from '../ui/status';

const PAGE = 200;
/** Extra tiles rendered on each side of the visible ones. */
const OVERSCAN = 12;

function cssPx(name: string, fallback: number): number {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return Number.isFinite(v) ? v : fallback;
}

/** Short label for files without a thumbnail: "PDF", "ZIP"; ".DS_Store" → "DS". */
export function tileLabel(name: string): string {
  const ext = extOf(name);
  if (ext) return ext.slice(0, 4).toUpperCase();
  const m = /^\.([a-z0-9]+)/i.exec(name);
  return m ? m[1].slice(0, 4).toUpperCase() : '';
}

interface Tile {
  el: HTMLElement;
  /** What the tile currently shows; rebuilt when it changes. */
  sig: string;
}

export interface SeekerOptions {
  onPick(fileId: number): void;
  tags(): Map<number, Tag>;
}

/**
 * Seeker bar: one 48×48 tile per file in review order. Virtualized: only the
 * tiles in view (plus a margin) exist; file rows are fetched in pages and
 * thumbnails load lazily from the main process (thumb://f/<id>).
 */
export class Seeker {
  readonly el: HTMLElement;
  private track: HTMLElement;
  private total = 0;
  private current = -1;
  private step = 52;
  private pages = new Map<number, FileEntry[]>();
  private loading = new Set<number>();
  /** Bumped on invalidate: late page replies from before it are dropped. */
  private gen = 0;
  private tiles = new Map<number, Tile>();
  private frame = 0;
  private resize: ResizeObserver;

  constructor(
    private api: DanshariApi,
    private opts: SeekerOptions,
  ) {
    this.track = h('div', { class: 'seeker-track' });
    this.el = h('nav', { class: 'seeker', 'aria-label': 'Files' }, this.track);
    this.el.addEventListener('scroll', () => this.schedule(), { passive: true });
    this.el.addEventListener(
      'wheel',
      (e) => {
        // Vertical wheel scrolls the strip sideways.
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          this.el.scrollLeft += e.deltaY;
          e.preventDefault();
        }
      },
      { passive: false },
    );
    this.track.addEventListener('click', (e) => {
      const tile = (e.target as HTMLElement).closest<HTMLElement>('.seek-tile');
      const id = Number(tile?.dataset.id);
      if (tile && Number.isInteger(id)) this.opts.onPick(id);
    });
    this.resize = new ResizeObserver(() => this.schedule());
    this.resize.observe(this.el);
  }

  destroy(): void {
    this.resize.disconnect();
    cancelAnimationFrame(this.frame);
  }

  /** Total files and the current position (0-based, -1 for none). */
  update(total: number, current: number): void {
    const moved = current !== this.current;
    this.total = total;
    this.current = current;
    this.step = cssPx('--thumb', 48) + cssPx('--thumb-gap', 4);
    this.track.style.width = `${total * this.step}px`;
    if (moved) this.reveal(current);
    this.render();
  }

  /** File list or decisions changed: refetch what is in view. Tiles stay until replaced. */
  invalidate(): void {
    this.gen++;
    this.pages.clear();
    this.loading.clear();
    this.schedule();
  }

  /** Scroll so the tile is in view (centered when it was out of view). */
  private reveal(i: number): void {
    if (i < 0) return;
    const left = this.track.offsetLeft + i * this.step;
    const { scrollLeft, clientWidth } = this.el;
    if (left < scrollLeft || left + this.step > scrollLeft + clientWidth) {
      this.el.scrollLeft = Math.max(0, left - (clientWidth - this.step) / 2);
    }
  }

  private schedule(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  }

  private fileAt(i: number): FileEntry | undefined {
    const p = Math.floor(i / PAGE);
    const page = this.pages.get(p);
    if (page) return page[i % PAGE];
    if (!this.loading.has(p)) {
      this.loading.add(p);
      const gen = this.gen;
      void this.api.files.list(p * PAGE, PAGE).then(
        (rows) => {
          if (gen !== this.gen) return;
          this.loading.delete(p);
          this.pages.set(p, rows);
          this.schedule();
        },
        () => gen === this.gen && this.loading.delete(p),
      );
    }
    return undefined;
  }

  private render(): void {
    const scrollLeft = this.el.scrollLeft - this.track.offsetLeft;
    const { clientWidth } = this.el;
    const first = Math.max(0, Math.floor(scrollLeft / this.step) - OVERSCAN);
    const last = Math.min(this.total - 1, Math.ceil((scrollLeft + clientWidth) / this.step) + OVERSCAN);

    for (const [i, t] of this.tiles) {
      if (i < first || i > last) {
        t.el.remove();
        this.tiles.delete(i);
      }
    }
    const tags = this.opts.tags();
    for (let i = first; i <= last; i++) {
      const f = this.fileAt(i);
      let tile = this.tiles.get(i);
      if (!tile) {
        tile = { el: h('div', { class: 'thumb seek-tile loading' }), sig: '' };
        tile.el.style.left = `${i * this.step}px`;
        this.tiles.set(i, tile);
        this.track.append(tile.el);
      }
      if (f) this.fill(tile, f, tags);
      tile.el.classList.toggle('current', i === this.current);
    }
  }

  private fill(tile: Tile, f: FileEntry, tags: Map<number, Tag>): void {
    const st = statusOf(f, tags);
    const sig = `${f.id}|${f.size}|${f.mtime}|${st.key}|${st.label}`;
    if (tile.sig === sig) return;
    const sameFile = tile.sig.split('|', 3).join('|') === sig.split('|', 3).join('|');
    tile.sig = sig;

    const el = tile.el;
    el.classList.remove('loading');
    el.dataset.id = String(f.id);
    el.dataset.status = st.key;
    el.title = `${f.name} · ${st.label}`;

    // Keep a loaded thumbnail when only the status changed.
    const media = sameFile ? el.querySelector('.seek-media') : null;
    const corner = st.icon ? h('span', { class: 'seek-corner' }, icon(st.icon)) : null;
    el.replaceChildren(media ?? this.media(f), ...(corner ? [corner] : []));
  }

  private media(f: FileEntry): HTMLElement {
    const label = () =>
      h(
        'span',
        { class: 'seek-media seek-label' },
        icon(f.kind === 'file' ? 'file' : 'link'),
        h('span', null, tileLabel(f.name)),
      );
    if (f.kind !== 'file' || !hasThumbnail(f.name)) return label();
    const img = h('img', {
      class: 'seek-media',
      alt: '',
      draggable: 'false',
      decoding: 'async',
      src: `${THUMB_SCHEME}://f/${f.id}?v=${f.size}-${f.mtime}`,
    });
    img.addEventListener('error', () => img.replaceWith(label()), { once: true });
    return img;
  }
}
