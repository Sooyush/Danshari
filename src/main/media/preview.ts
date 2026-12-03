import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { app, BrowserWindow, protocol } from 'electron';
import sharp from 'sharp';
import { CROPPABLE_FORMATS, MEDIA_SCHEME, NATIVE_IMAGE_FORMATS, TEXT_PREVIEW_CHARS } from '../../shared/media';
import {
  IPC,
  type FileEntry,
  type MediaInfo,
  type MediaProgress,
  type PreviewResult,
  type Sniffed,
  type TextPreview,
} from '../../shared/types';
import { getFile } from '../db/files';
import { getRoot } from '../db/roots';
import { grabFrame, probe, runFfmpeg, type Probe } from './ffmpeg';
import { hiddenInfo } from './hidden';
import { fileKey } from './keys';
import { sniff } from './sniff';

/** Longest edge of converted image previews. */
const PREVIEW_MAX = 4096;
/** Longest edge of transcoded video previews. */
const TRANSCODE_MAX = 1280;

let previewDir = '';

const MIME: Record<string, string> = {
  JPEG: 'image/jpeg', PNG: 'image/png', GIF: 'image/gif', WEBP: 'image/webp', AVIF: 'image/avif',
  BMP: 'image/bmp', ICO: 'image/x-icon', SVG: 'image/svg+xml',
  MP4: 'video/mp4', M4V: 'video/mp4', MOV: 'video/quicktime', WEBM: 'video/webm', OGV: 'video/ogg',
  M4A: 'audio/mp4', MP3: 'audio/mpeg', WAV: 'audio/wav', FLAC: 'audio/flac', OGG: 'audio/ogg',
  OPUS: 'audio/ogg', AAC: 'audio/aac',
};

/** Containers / codecs Chromium plays. HEVC depends on the machine: tried, with transcode as fallback. */
const NATIVE_CONTAINERS = new Set(['MP4', 'M4V', 'MOV', 'WEBM', 'OGV', 'M4A', 'MP3', 'WAV', 'FLAC', 'OGG', 'OPUS', 'AAC']);
const NATIVE_VIDEO = new Set(['h264', 'vp8', 'vp9', 'av1', 'theora', 'hevc']);
const NATIVE_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);

const NO_PREVIEW: Partial<Record<Sniffed['category'], string>> = {
  pdf: 'No preview for PDF documents',
  document: 'No preview for this document type',
  archive: 'Archives are not previewed',
  executable: 'Programs are not previewed',
  font: 'Fonts are not previewed',
  database: 'Databases are not previewed',
  binary: 'Unknown binary format',
  empty: 'The file is empty',
};

interface Cached {
  key: string;
  info: MediaInfo;
  probe: Probe | null;
}
/** Per file id; dropped when the file's path/size/mtime changes. */
const infos = new Map<number, Cached>();
/** Ready preview files per file id. */
const previews = new Map<number, { key: string; file: string; mime: string }>();
const jobs = new Map<string, Promise<PreviewResult>>();
const aborts = new Map<number, AbortController>();

function nativeMedia(sn: Sniffed, p: Probe): boolean {
  if (!NATIVE_CONTAINERS.has(sn.format)) return false;
  if (p.video && !NATIVE_VIDEO.has(p.video.codec)) return false;
  if (p.audio && !NATIVE_AUDIO.has(p.audio.codec) && !p.audio.codec.startsWith('pcm_')) return false;
  return !!(p.video || p.audio);
}

async function imageSize(file: string): Promise<{ width?: number; height?: number }> {
  try {
    const m = await sharp(file, { failOn: 'none' }).metadata();
    const o = m.autoOrient ?? { width: m.width, height: m.height };
    return { width: o.width, height: o.height };
  } catch {
    return {};
  }
}

async function buildInfo(f: FileEntry): Promise<Cached> {
  const key = fileKey(f);
  const root = getRoot(f.rootId);
  const hidden = root ? hiddenInfo(f.path, root.path) : null;
  const base = { fileId: f.id, croppable: false, trimmable: false, hidden };

  if (f.kind !== 'file') {
    // Links are never followed, so not read either.
    const label = f.kind === 'shortcut' ? 'Windows shortcut' : 'Symbolic link';
    return {
      key,
      probe: null,
      info: {
        ...base,
        sniffed: { category: 'binary', format: f.kind === 'shortcut' ? 'LNK' : 'LINK', label },
        presentation: 'none',
        reason: 'Links are listed, never followed',
      },
    };
  }

  const sn = await sniff(f.path, f.name);
  const info: MediaInfo = { ...base, sniffed: sn, presentation: 'none' };
  let pr: Probe | null = null;

  if (sn.category === 'image') {
    info.presentation = NATIVE_IMAGE_FORMATS.has(sn.format) ? 'image' : 'image-preview';
    Object.assign(info, await imageSize(f.path));
    if (!info.width) {
      pr = await probe(f.path);
      if (pr?.video) Object.assign(info, { width: pr.video.width, height: pr.video.height });
    }
    info.croppable = CROPPABLE_FORMATS.has(sn.format);
  } else if (sn.category === 'video' || sn.category === 'audio') {
    pr = await probe(f.path);
    if (!pr || (!pr.video && !pr.audio)) {
      info.reason = 'ffmpeg could not read this file';
    } else {
      info.presentation = nativeMedia(sn, pr) ? 'media' : 'media-transcode';
      info.duration = pr.duration;
      if (pr.video) Object.assign(info, { width: pr.video.width, height: pr.video.height });
      info.trimmable = !!pr.video && (pr.duration ?? 0) > 0;
    }
  } else if (sn.category === 'text') {
    info.presentation = 'text';
  } else {
    const unknown = sn.category === 'binary' && (sn.label === 'Binary data' || sn.label.endsWith('(binary)'));
    info.reason =
      sn.category === 'unreadable'
        ? sn.label
        : sn.category === 'binary' && !unknown
          ? 'No preview for this type'
          : (NO_PREVIEW[sn.category] ?? 'No preview for this type');
  }
  return { key, info, probe: pr };
}

async function cached(fileId: number): Promise<{ f: FileEntry; c: Cached } | null> {
  const f = getFile(fileId);
  if (!f) return null;
  let c = infos.get(fileId);
  if (!c || c.key !== fileKey(f)) {
    c = await buildInfo(f);
    infos.set(fileId, c);
  }
  return { f, c };
}

export async function mediaInfo(fileId: number): Promise<MediaInfo | null> {
  return (await cached(fileId))?.c.info ?? null;
}

function sendProgress(p: MediaProgress): void {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(IPC.mediaProgress, p);
}

/** Write next to its final name, then move into place; the final name is never overwritten. */
async function exists(p: string): Promise<boolean> {
  return fs.access(p).then(
    () => true,
    () => false,
  );
}

async function convertImage(f: FileEntry, sn: Sniffed, out: string): Promise<PreviewResult> {
  let data: Buffer | null = null;
  try {
    data = await sharp(f.path, { failOn: 'none' })
      .rotate()
      .resize(PREVIEW_MAX, PREVIEW_MAX, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 90 })
      .toBuffer();
  } catch {
    const vf = `scale=w='min(${PREVIEW_MAX},iw)':h='min(${PREVIEW_MAX},ih)':force_original_aspect_ratio=decrease`;
    const png = await grabFrame(f.path, null, vf, 60_000);
    if (png) data = await sharp(png).webp({ quality: 90 }).toBuffer().catch(() => null);
  }
  if (!data) return { ok: false, reason: `Couldn't decode this ${sn.format} image` };
  try {
    await fs.writeFile(out, data, { flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
  return { ok: true, url: '', transcoded: false };
}

async function transcode(f: FileEntry, c: Cached, out: string): Promise<PreviewResult> {
  const ctl = new AbortController();
  aborts.get(f.id)?.abort();
  aborts.set(f.id, ctl);
  const part = `${out}.${randomBytes(4).toString('hex')}.part.mp4`;
  const duration = c.probe?.duration ?? c.info.duration ?? 0;
  const hasVideo = !!c.probe?.video;
  const args = [
    '-loglevel', 'error', '-progress', 'pipe:2', '-n',
    '-i', f.path,
    ...(hasVideo
      ? ['-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
         '-vf', `scale='trunc(min(${TRANSCODE_MAX},iw)/2)*2':-2`]
      : ['-map', '0:a:0', '-vn']),
    '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
    '-movflags', '+faststart',
    part,
  ];
  sendProgress({ fileId: f.id, op: 'transcode', ratio: duration > 0 ? 0 : -1 });
  const r = await runFfmpeg(args, {
    signal: ctl.signal,
    onTime: (t) => duration > 0 && sendProgress({ fileId: f.id, op: 'transcode', ratio: Math.min(1, t / duration) }),
  });
  if (aborts.get(f.id) === ctl) aborts.delete(f.id);
  // A cancelled or failed part file stays in the app's temp folder (never deleted outright).
  if (r.aborted) return { ok: false, reason: 'cancelled' };
  if (r.code !== 0) {
    const last = r.stderr.trim().split('\n').filter((l) => !/=/.test(l)).pop();
    return { ok: false, reason: last ? `ffmpeg: ${last}` : 'Transcoding failed' };
  }
  if (!(await exists(out))) await fs.rename(part, out);
  sendProgress({ fileId: f.id, op: 'transcode', ratio: 1 });
  return { ok: true, url: '', transcoded: true };
}

/** Converted image or transcoded media for the viewer. */
export async function preparePreview(fileId: number): Promise<PreviewResult> {
  const got = await cached(fileId);
  if (!got) return { ok: false, reason: 'File is no longer in the session' };
  const { f, c } = got;
  const isImage = c.info.sniffed.category === 'image';
  if (!isImage && !c.probe) return { ok: false, reason: c.info.reason ?? 'No preview for this type' };

  const out = path.join(previewDir, `${c.key}.${isImage ? 'webp' : 'mp4'}`);
  const url = `${MEDIA_SCHEME}://p/${fileId}?v=${c.key}`;
  const mime = isImage ? 'image/webp' : 'video/mp4';
  if (await exists(out)) {
    previews.set(fileId, { key: c.key, file: out, mime });
    return { ok: true, url, transcoded: !isImage };
  }
  let job = jobs.get(out);
  if (!job) {
    job = (isImage ? convertImage(f, c.info.sniffed, out) : transcode(f, c, out))
      .catch((err: Error): PreviewResult => ({ ok: false, reason: err.message }))
      .finally(() => jobs.delete(out));
    jobs.set(out, job);
  }
  const res = await job;
  if (!res.ok) return res;
  previews.set(fileId, { key: c.key, file: out, mime });
  return { ok: true, url, transcoded: res.transcoded };
}

export function cancelPreview(fileId: number): void {
  aborts.get(fileId)?.abort();
}

export async function textPreview(fileId: number): Promise<TextPreview | null> {
  const got = await cached(fileId);
  if (!got || got.c.info.presentation !== 'text') return null;
  const enc = got.c.info.sniffed.encoding ?? 'UTF-8';
  const label = enc === 'ASCII' ? 'utf-8' : enc.toLowerCase();
  const decoder = new TextDecoder(label);
  let head = '';
  let total = 0;
  for await (const chunk of createReadStream(got.f.path, { highWaterMark: 1 << 20 })) {
    const s = decoder.decode(chunk as Buffer, { stream: true });
    if (head.length < TEXT_PREVIEW_CHARS + 1) head += s.slice(0, TEXT_PREVIEW_CHARS + 1 - head.length);
    total += s.length;
  }
  const tail = decoder.decode();
  total += tail.length;
  if (head.length < TEXT_PREVIEW_CHARS + 1) head += tail;
  let text = head.slice(0, TEXT_PREVIEW_CHARS);
  // Don't split a surrogate pair.
  if (/[\uD800-\uDBFF]$/.test(text)) text = text.slice(0, -1);
  return { text, encoding: enc, total };
}

/** Small frames spread along a video, as PNG data URLs. */
export async function videoFrames(fileId: number, count: number): Promise<string[]> {
  const got = await cached(fileId);
  const duration = got?.c.probe?.duration ?? 0;
  if (!got || !got.c.probe?.video || duration <= 0) return [];
  const n = Math.max(1, Math.min(count, 16));
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const png = await grabFrame(got.f.path, (duration * (i + 0.5)) / n, 'scale=-2:56', 15_000);
    out.push(png ? `data:image/png;base64,${png.toString('base64')}` : '');
  }
  return out;
}

/** Serve a file with HTTP range support (video seeking). */
async function serveFile(file: string, mime: string, req: Request): Promise<Response> {
  const st = await fs.stat(file);
  const headers: Record<string, string> = { 'content-type': mime, 'accept-ranges': 'bytes', 'cache-control': 'no-cache' };
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') ?? '');
  if (range && st.size > 0) {
    let start = range[1] ? Number(range[1]) : st.size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : st.size - 1;
    start = Math.max(0, start);
    end = Math.min(end, st.size - 1);
    if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${st.size}` } });
    const body = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
    return new Response(body, {
      status: 206,
      headers: { ...headers, 'content-range': `bytes ${start}-${end}/${st.size}`, 'content-length': String(end - start + 1) },
    });
  }
  const body = Readable.toWeb(createReadStream(file)) as ReadableStream;
  return new Response(body, { status: 200, headers: { ...headers, 'content-length': String(st.size) } });
}

/**
 * media://f/<id>: the original (only for files the viewer shows natively).
 * media://p/<id>: its converted preview, once prepared. Ids only; never paths.
 */
export async function initPreviews(): Promise<void> {
  previewDir = path.join(app.getPath('temp'), 'danshari-previews');
  await fs.mkdir(previewDir, { recursive: true });

  protocol.handle(MEDIA_SCHEME, async (req) => {
    const url = new URL(req.url);
    const id = Number(url.pathname.slice(1));
    if (!Number.isInteger(id) || id < 0) return new Response(null, { status: 400 });
    try {
      if (url.hostname === 'f') {
        const got = await cached(id);
        const p = got?.c.info.presentation;
        if (!got || (p !== 'image' && p !== 'media' && p !== 'media-transcode')) return new Response(null, { status: 404 });
        return await serveFile(got.f.path, MIME[got.c.info.sniffed.format] ?? 'application/octet-stream', req);
      }
      if (url.hostname === 'p') {
        const pv = previews.get(id);
        if (!pv) return new Response(null, { status: 404 });
        return await serveFile(pv.file, pv.mime, req);
      }
    } catch {
      return new Response(null, { status: 404 });
    }
    return new Response(null, { status: 400 });
  });
}

/** Path of a prepared preview file, if any. */
export function previewFile(fileId: number): string | null {
  return previews.get(fileId)?.file ?? null;
}
