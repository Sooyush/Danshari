import Cropper, { type CropperImage, type CropperSelection } from 'cropperjs';
import type { FileEntry, MediaInfo } from '../../shared/types';
import { h, icon } from '../ui/dom';
import { num } from '../ui/format';
import { cantPreview, type ViewerHost, type ViewerPart } from './common';
import { saveCopy } from './save-copy';

const ACCENT = '#D85A30';

const CROP_TEMPLATE =
  '<cropper-canvas>' +
  '<cropper-image initial-center-size="contain"></cropper-image>' +
  '<cropper-shade hidden></cropper-shade>' +
  '<cropper-selection movable resizable outlined theme-color="rgba(241, 239, 232, 0.95)">' +
  '<cropper-grid role="grid" rows="3" columns="3" bordered covered theme-color="rgba(241, 239, 232, 0.55)"></cropper-grid>' +
  '<cropper-handle action="move" theme-color="rgba(255, 255, 255, 0.2)"></cropper-handle>' +
  ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw']
    .map((d) => `<cropper-handle action="${d}-resize" theme-color="${ACCENT}"></cropper-handle>`)
    .join('') +
  '</cropper-selection>' +
  '</cropper-canvas>';

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const PRESETS: { label: string; ratio: number }[] = [
  { label: 'Free', ratio: NaN },
  { label: '1:1', ratio: 1 },
  { label: '4:3', ratio: 4 / 3 },
  { label: '16:9', ratio: 16 / 9 },
];

/** Image (native or converted preview) with OCR and Crop. */
export function imageViewer(host: ViewerHost, f: FileEntry, info: MediaInfo, url: string): ViewerPart {
  const { api } = host;
  let destroyed = false;
  let mode: 'view' | 'crop' | 'ocr' = 'view';
  let cropper: Cropper | null = null;
  let cropCleanup: (() => void) | null = null;

  const img = h('img', { class: 'iv-img', alt: f.name, draggable: 'false', src: url });
  const stage = h('div', { class: 'iv-stage' }, img);
  const tools = h('div', { class: 'viewer-tools' });
  const ocrPanel = h('aside', { class: 'ocr-panel', hidden: true });
  const cropBar = h('div', { class: 'crop-bar', hidden: true });
  const el = h('div', { class: 'iv' }, h('div', { class: 'iv-main' }, stage, tools, cropBar), ocrPanel);

  img.addEventListener('load', () => host.onMeta(info.width ? {} : { width: img.naturalWidth, height: img.naturalHeight }));
  img.addEventListener(
    'error',
    () => {
      if (destroyed) return;
      const cant = cantPreview(host, f, info, 'The image data is damaged or this variant is not supported');
      el.replaceWith(cant.el);
    },
    { once: true },
  );

  // ---------- toolbar ----------
  const ocrBtn = h('button', { onclick: () => openOcr() }, icon('text-scan-2'), 'OCR');
  const cropBtn = h('button', { onclick: () => void openCrop(), disabled: !info.croppable }, icon('crop'), 'Crop');
  tools.append(ocrBtn, cropBtn);
  if (!info.croppable) {
    const msg = `This format (${info.sniffed.format}) can't be cropped.`;
    cropBtn.title = msg;
    tools.append(h('div', { class: 'warn-inline' }, icon('alert-triangle'), h('span', null, 'This format (', h('span', { class: 'mono' }, info.sniffed.format), ') can’t be cropped.')));
  }

  const setMode = (m: typeof mode) => {
    mode = m;
    el.classList.toggle('ocr-open', m === 'ocr');
    tools.hidden = m === 'crop';
    host.setMode(m);
  };

  // ---------- OCR ----------
  let ocrRun = 0;
  const openOcr = async () => {
    if (mode === 'crop') return;
    setMode('ocr');
    const status = h('span', { class: 'pill ocr-status' });
    const text = h('textarea', { class: 'mono ocr-text', spellcheck: 'false', 'aria-label': 'Recognized text' });
    const select = h('select', { 'aria-label': 'OCR language' });
    const run = async () => {
      const token = ++ocrRun;
      status.replaceChildren(icon('loader-2', 'spin'), 'Reading…');
      text.value = '';
      text.disabled = true;
      const r = await api.ocr.recognize(f.id, select.value || 'eng');
      if (token !== ocrRun || destroyed) return;
      text.disabled = false;
      if (r.ok) {
        text.value = r.text;
        status.replaceChildren(icon('check'), `Done · ${(r.ms / 1000).toFixed(1)} s`);
        if (!r.text) text.placeholder = 'No text found.';
      } else {
        status.replaceChildren(icon('alert-circle'), 'Failed');
        text.placeholder = r.reason;
      }
    };
    select.addEventListener('change', () => void run());
    ocrPanel.replaceChildren(
      h(
        'div',
        { class: 'ocr-head' },
        select,
        status,
        h('span', { class: 'spacer' }),
        h(
          'button',
          {
            onclick: async () => {
              await api.shell.copyText(text.value);
              host.notify('Text copied.');
            },
          },
          icon('copy'),
          'Copy',
        ),
        h('button', { class: 'icon-btn', 'aria-label': 'Close OCR', onclick: () => closeOcr() }, icon('x')),
      ),
      text,
      h('span', { class: 't3' }, 'Select text or Copy all. More languages in Settings.'),
    );
    ocrPanel.hidden = false;
    const langs = await api.ocr.languages();
    if (destroyed || mode !== 'ocr') return;
    select.replaceChildren(...langs.map((l) => h('option', { value: l.code }, l.name)));
    void run();
  };
  const closeOcr = () => {
    ocrRun++;
    ocrPanel.hidden = true;
    ocrPanel.replaceChildren();
    setMode('view');
  };

  // ---------- Crop ----------
  const openCrop = async () => {
    if (!info.croppable || mode === 'crop') return;
    if (mode === 'ocr') closeOcr();
    const copy = await api.media.copyName(f.id, 'crop');
    if (!copy || destroyed) return;
    setMode('crop');

    const host$ = h('div', { class: 'crop-host' });
    stage.replaceChildren(host$);
    const cimg = new Image();
    cimg.src = url;
    cropper = new Cropper(cimg, { container: host$, template: CROP_TEMPLATE });
    const canvas = cropper.getCropperCanvas()!;
    const cimgEl = cropper.getCropperImage() as CropperImage;
    const sel = cropper.getCropperSelection() as CropperSelection;

    const bounds = (): Box => {
      const c = canvas.getBoundingClientRect();
      const i = cimgEl.getBoundingClientRect();
      return { x: i.left - c.left, y: i.top - c.top, width: i.width, height: i.height };
    };
    const inside = (b: Box, s: Box) =>
      s.x >= b.x - 0.5 && s.y >= b.y - 0.5 && s.x + s.width <= b.x + b.width + 0.5 && s.y + s.height <= b.y + b.height + 0.5;

    let ratio = NaN;
    const sizeEl = h('span', { class: 'mono t2' });
    const fraction = () => {
      const b = bounds();
      return {
        x: (sel.x - b.x) / b.width,
        y: (sel.y - b.y) / b.height,
        width: sel.width / b.width,
        height: sel.height / b.height,
      };
    };
    const readout = () => {
      const fr = fraction();
      const W = info.width ?? img.naturalWidth;
      const H = info.height ?? img.naturalHeight;
      sizeEl.textContent = `${num(Math.round(fr.width * W))} × ${num(Math.round(fr.height * H))}`;
    };
    /** Largest box with the ratio, centered on the image (whole image when free). */
    const fit = () => {
      const b = bounds();
      let w = b.width;
      let hgt = b.height;
      if (Number.isFinite(ratio)) {
        if (w / hgt > ratio) w = hgt * ratio;
        else hgt = w / ratio;
      }
      sel.aspectRatio = ratio;
      sel.$change(b.x + (b.width - w) / 2, b.y + (b.height - hgt) / 2, w, hgt);
      readout();
    };
    const onChange = (e: Event) => {
      const d = (e as CustomEvent<Box>).detail;
      if (!inside(bounds(), d)) e.preventDefault();
      else requestAnimationFrame(readout);
    };
    sel.addEventListener('change', onChange);

    const presetBtns = PRESETS.map((p) =>
      h(
        'button',
        {
          class: Number.isNaN(p.ratio) ? 'on' : '',
          onclick: () => {
            ratio = p.ratio;
            presetBtns.forEach((b) => b.classList.toggle('on', b === presetBtns[PRESETS.indexOf(p)]));
            fit();
          },
        },
        p.label,
      ),
    );
    const swap = () => {
      if (Number.isFinite(ratio)) {
        ratio = 1 / ratio;
        fit();
        return;
      }
      // Free: swap the selection's width and height around its center, within the image.
      const b = bounds();
      const w = Math.min(sel.height, b.width);
      const hgt = Math.min(sel.width, b.height);
      const cx = Math.min(Math.max(sel.x + sel.width / 2, b.x + w / 2), b.x + b.width - w / 2);
      const cy = Math.min(Math.max(sel.y + sel.height / 2, b.y + hgt / 2), b.y + b.height - hgt / 2);
      sel.aspectRatio = NaN;
      sel.$change(cx - w / 2, cy - hgt / 2, w, hgt);
      readout();
    };
    const saveBtn = h('button', { class: 'primary', onclick: () => void save() }, icon('crop'), 'Save copy');
    const save = async () => {
      saveBtn.disabled = true;
      const rect = fraction();
      const ok = await saveCopy(host, f, copy.name, (name) => api.media.crop(f.id, rect, name));
      saveBtn.disabled = false;
      if (ok) closeCrop();
    };
    cropBar.replaceChildren(
      ...presetBtns,
      h('button', { 'aria-label': 'Swap orientation', title: 'Swap orientation', onclick: swap }, icon('rotate-rectangle')),
      sizeEl,
      h('span', { class: 'spacer' }),
      h('span', { class: 't3' }, 'Saves as ', h('span', { class: 'mono' }, copy.name)),
      h('button', { onclick: () => closeCrop() }, 'Cancel'),
      saveBtn,
    );
    cropBar.hidden = false;

    const onResize = () => fit();
    const ro = new ResizeObserver(() => requestAnimationFrame(onResize));
    cropCleanup = () => {
      ro.disconnect();
      sel.removeEventListener('change', onChange);
    };
    await cimgEl.$ready();
    if (destroyed || (mode as string) !== 'crop') return;
    // Wait a frame so the image is laid out before measuring.
    requestAnimationFrame(() => {
      fit();
      ro.observe(host$);
    });
  };

  const closeCrop = () => {
    cropCleanup?.();
    cropCleanup = null;
    cropper?.destroy();
    cropper = null;
    stage.replaceChildren(img);
    cropBar.hidden = true;
    cropBar.replaceChildren();
    setMode('view');
  };

  return {
    el,
    destroy() {
      destroyed = true;
      ocrRun++;
      if (mode === 'crop') closeCrop();
      if (mode !== 'view') host.setMode('view');
    },
    handleKey(e) {
      if (e.key === 'Escape') {
        if (mode === 'crop') {
          closeCrop();
          return true;
        }
        if (mode === 'ocr') {
          closeOcr();
          return true;
        }
      }
      return false;
    },
  };
}
