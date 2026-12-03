import type { FileEntry, MediaInfo } from '../../shared/types';
import { h, icon } from '../ui/dom';
import { cantPreview, clock, durationText, type ViewerHost, type ViewerPart } from './common';
import { saveCopy } from './save-copy';

const FRAMES = 8;

/**
 * Video / audio with seek. Formats Chromium can't play are transcoded to a
 * temporary preview first (badge "preview transcoded"). Trim mode for video.
 */
export function videoViewer(host: ViewerHost, f: FileEntry, info: MediaInfo): ViewerPart {
  const { api } = host;
  let destroyed = false;
  let transcoding = false;
  let transcoded = false;
  let trim: TrimMode | null = null;
  const isAudio = info.sniffed.category === 'audio' || !info.width;

  const video = h('video', { class: 'vv-video', preload: 'metadata', playsinline: true });
  const badge = h('span', { class: 'pill vv-badge', hidden: true });
  const overlay = h('div', { class: 'vv-overlay', hidden: true });
  const audioArt = isAudio ? h('div', { class: 'vv-audio-art t2' }, icon('music'), h('span', { class: 'mono' }, f.name)) : null;
  const screen = h('div', { class: 'vv-screen' }, video, audioArt, overlay, badge);

  // ---------- controls ----------
  const playBtn = h('button', { class: 'icon-btn', 'aria-label': 'Play', onclick: () => toggle() }, icon('player-play'));
  const timeEl = h('span', { class: 'mono' }, clock(0));
  const seek = h('input', { type: 'range', class: 'vv-seek', min: '0', max: '1000', value: '0', step: '1', 'aria-label': 'Seek' });
  const durEl = h('span', { class: 'mono t2' }, clock(info.duration ?? 0));
  const muteBtn = h('button', { class: 'icon-btn', 'aria-label': 'Mute', onclick: () => (video.muted = !video.muted) }, icon('volume'));
  const controls = h('div', { class: 'vv-controls' }, playBtn, timeEl, seek, durEl, muteBtn);
  const tools = h('div', { class: 'viewer-tools vv-tools' });
  const trimSlot = h('div', { class: 'trim-slot' });
  const el = h('div', { class: 'vv' }, screen, controls, trimSlot, tools);

  const duration = () => (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : (info.duration ?? 0));
  const toggle = () => (video.paused ? void video.play().catch(() => undefined) : video.pause());
  let seeking = false;
  const syncTime = () => {
    timeEl.textContent = clock(video.currentTime);
    if (!seeking && duration() > 0) seek.value = String(Math.round((video.currentTime / duration()) * 1000));
    trim?.onTime(video.currentTime);
  };
  video.addEventListener('timeupdate', syncTime);
  video.addEventListener('play', () => playBtn.replaceChildren(icon('player-pause')));
  video.addEventListener('pause', () => playBtn.replaceChildren(icon('player-play')));
  video.addEventListener('volumechange', () => muteBtn.replaceChildren(icon(video.muted ? 'volume-off' : 'volume')));
  video.addEventListener('click', toggle);
  seek.addEventListener('input', () => {
    seeking = true;
    video.currentTime = (Number(seek.value) / 1000) * duration();
  });
  seek.addEventListener('change', () => (seeking = false));
  video.addEventListener('loadedmetadata', () => {
    durEl.textContent = clock(duration());
    host.onMeta({ duration: duration(), ...(video.videoWidth ? { width: info.width ?? video.videoWidth, height: info.height ?? video.videoHeight } : {}) });
    // Decoder missing (e.g. HEVC without hardware support): picture stays empty.
    if (!transcoded && !isAudio && video.videoWidth === 0) void useTranscode();
  });

  const fail = (reason: string) => {
    if (destroyed) return;
    trim?.close();
    el.replaceWith(cantPreview(host, f, info, reason).el);
  };

  video.addEventListener('error', () => {
    if (destroyed) return;
    if (!transcoded) void useTranscode();
    else fail('The transcoded preview could not be played');
  });

  const offProgress = api.media.onProgress((p) => {
    if (p.fileId !== f.id || p.op !== 'transcode' || !transcoding) return;
    overlay.replaceChildren(
      icon('loader-2', 'spin'),
      h('span', null, 'Making a playable preview…'),
      h('span', { class: 'mono' }, p.ratio >= 0 ? `${Math.round(p.ratio * 100)}%` : ''),
    );
  });

  async function useTranscode(): Promise<void> {
    if (transcoding || transcoded || destroyed) return;
    transcoding = true;
    video.removeAttribute('src');
    video.load();
    overlay.hidden = false;
    overlay.replaceChildren(icon('loader-2', 'spin'), h('span', null, 'Making a playable preview…'));
    const r = await api.media.preview(f.id);
    transcoding = false;
    if (destroyed) return;
    if (!r.ok) return fail(r.reason === 'cancelled' ? 'Preview cancelled' : r.reason);
    transcoded = true;
    overlay.hidden = true;
    badge.hidden = false;
    badge.replaceChildren(icon('transform'), `${info.sniffed.format} · preview transcoded`);
    video.src = r.url;
  }

  if (info.presentation === 'media') video.src = api.media.url(f.id);
  else void useTranscode();

  // ---------- trim ----------
  if (info.trimmable) {
    tools.append(h('button', { onclick: () => void openTrim() }, icon('scissors'), 'Trim'));
  }

  interface TrimMode {
    onTime(t: number): void;
    close(): void;
    handleKey(e: KeyboardEvent): boolean;
  }

  async function openTrim(): Promise<void> {
    if (trim || destroyed) return;
    const copy = await api.media.copyName(f.id, 'trim');
    if (!copy || destroyed) return;
    // Default name; if it exists, saving opens the name-clash dialog.
    const name = copy.name;
    const total = duration();
    let tin = 0;
    let tout = total;

    const frames = h('div', { class: 'trim-frames' });
    const shadeL = h('div', { class: 'trim-shade' });
    const shadeR = h('div', { class: 'trim-shade' });
    const box = h('div', { class: 'trim-box' });
    const hIn = h('span', { class: 'trim-handle', role: 'slider', 'aria-label': 'In point' });
    const hOut = h('span', { class: 'trim-handle', role: 'slider', 'aria-label': 'Out point' });
    const head = h('span', { class: 'trim-playhead' });
    const strip = h('div', { class: 'trim-strip' }, frames, shadeL, shadeR, box, head, hIn, hOut);
    const readout = h('span', { class: 't2' });
    const saveBtn = h('button', { class: 'primary', onclick: () => void save() }, icon('scissors'), 'Save copy');
    const bar = h(
      'div',
      { class: 'trim-bar' },
      readout,
      h('span', { class: 'spacer' }),
      h('span', { class: 't3' }, 'Saves as ', h('span', { class: 'mono' }, name), ' · re-encoded'),
      h('button', { onclick: () => close() }, 'Cancel'),
      saveBtn,
    );
    const keys = h(
      'div',
      { class: 't3 trim-keys' },
      h('kbd', null, 'I'), ' set in · ', h('kbd', null, 'O'), ' set out · ', h('kbd', null, 'Space'), ' play',
    );
    trimSlot.replaceChildren(h('div', { class: 'trim' }, strip, bar, keys));
    tools.hidden = true;
    host.setMode('trim');

    const pct = (t: number) => `${(Math.min(Math.max(t / total, 0), 1) * 100).toFixed(3)}%`;
    const layout = () => {
      shadeL.style.left = '0';
      shadeL.style.width = pct(tin);
      shadeR.style.left = pct(tout);
      shadeR.style.right = '0';
      box.style.left = pct(tin);
      box.style.width = `calc(${pct(tout)} - ${pct(tin)})`;
      hIn.style.left = pct(tin);
      hOut.style.left = pct(tout);
      readout.replaceChildren(
        'In ', h('span', { class: 'mono' }, clock(tin)),
        ' · Out ', h('span', { class: 'mono' }, clock(tout)),
        ' · ', h('span', { class: 'mono' }, durationText(tout - tin)),
      );
      saveBtn.disabled = !(tout - tin > 0.05);
    };
    layout();

    void api.media.frames(f.id, FRAMES).then((urls) => {
      if (!trim) return;
      frames.replaceChildren(...urls.map((u) => (u ? h('img', { src: u, alt: '', draggable: 'false' }) : h('span'))));
    });

    const timeAt = (clientX: number) => {
      const r = strip.getBoundingClientRect();
      return Math.min(Math.max((clientX - r.left) / r.width, 0), 1) * total;
    };
    let drag: 'in' | 'out' | 'seek' | null = null;
    strip.addEventListener('pointerdown', (e) => {
      drag = e.target === hIn ? 'in' : e.target === hOut ? 'out' : 'seek';
      strip.setPointerCapture(e.pointerId);
      move(e);
    });
    const move = (e: PointerEvent) => {
      if (!drag) return;
      const t = timeAt(e.clientX);
      if (drag === 'in') tin = Math.min(t, tout - 0.1);
      else if (drag === 'out') tout = Math.max(t, tin + 0.1);
      video.currentTime = drag === 'seek' ? t : drag === 'in' ? tin : tout;
      layout();
    };
    strip.addEventListener('pointermove', move);
    strip.addEventListener('pointerup', () => (drag = null));
    strip.addEventListener('pointercancel', () => (drag = null));

    const offSave = api.media.onProgress((p) => {
      if (p.fileId === f.id && p.op === 'trim' && saveBtn.disabled && p.ratio < 1) {
        saveBtn.replaceChildren(icon('loader-2', 'spin'), `Saving… ${Math.round(p.ratio * 100)}%`);
      }
    });
    const save = async () => {
      saveBtn.disabled = true;
      video.pause();
      const ok = await saveCopy(host, f, name, (n) => api.media.trim(f.id, tin, tout, n));
      saveBtn.disabled = false;
      saveBtn.replaceChildren(icon('scissors'), 'Save copy');
      if (ok) close();
    };
    const close = () => {
      offSave();
      trimSlot.replaceChildren();
      tools.hidden = false;
      trim = null;
      if (!destroyed) host.setMode('view');
    };

    trim = {
      onTime(t) {
        head.style.left = pct(t);
        if (!video.paused && t >= tout) video.pause();
      },
      close,
      handleKey(e) {
        const k = e.key.toLowerCase();
        if (k === 'i') {
          tin = Math.min(video.currentTime, tout - 0.1);
          layout();
          return true;
        }
        if (k === 'o') {
          tout = Math.max(video.currentTime, tin + 0.1);
          layout();
          return true;
        }
        if (e.key === ' ') {
          if (video.paused && (video.currentTime >= tout || video.currentTime < tin)) video.currentTime = tin;
          toggle();
          return true;
        }
        if (e.key === 'Escape') {
          close();
          return true;
        }
        return false;
      },
    };
  }

  return {
    el,
    destroy() {
      destroyed = true;
      offProgress();
      if (transcoding) void api.media.cancel(f.id);
      trim?.close();
      video.pause();
      video.removeAttribute('src');
      video.load();
    },
    handleKey(e) {
      return trim ? trim.handleKey(e) : false;
    },
  };
}
