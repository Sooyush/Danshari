import { randomBytes } from 'node:crypto';
import { constants as fsc } from 'node:fs';
import fs from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { app, BrowserWindow, net, shell } from 'electron';
import sharp from 'sharp';
import { createWorker, type Worker } from 'tesseract.js';
import { OCR_CATALOG, OCR_DATA_URL, ocrLanguageName } from '../../shared/ocr-langs';
import { IPC, type OcrDownloadEvent, type OcrLangInfo, type OcrLanguage, type OcrResult } from '../../shared/types';
import { getFile } from '../db/files';
import { preparePreview, mediaInfo, previewFile } from './preview';

/** English, bundled with the app. */
export function bundledLangDir(): string {
  return app.isPackaged ? path.join(process.resourcesPath, 'tessdata') : path.join(app.getAppPath(), 'assets', 'tessdata');
}

/** Languages downloaded in Settings. */
export function userLangDir(): string {
  return path.join(app.getPath('userData'), 'tessdata');
}

async function codesIn(dir: string): Promise<string[]> {
  try {
    return (await fs.readdir(dir)).filter((n) => n.endsWith('.traineddata.gz')).map((n) => n.slice(0, -'.traineddata.gz'.length));
  } catch {
    return [];
  }
}

export async function ocrLanguages(): Promise<OcrLanguage[]> {
  const codes = new Set([...(await codesIn(bundledLangDir())), ...(await codesIn(userLangDir()))]);
  return [...codes]
    .map((code) => ({ code, name: ocrLanguageName(code) }))
    .sort((a, b) => (a.code === 'eng' ? -1 : b.code === 'eng' ? 1 : a.name.localeCompare(b.name)));
}

const workers = new Map<string, Promise<Worker>>();

async function worker(lang: string): Promise<Worker> {
  let w = workers.get(lang);
  if (!w) {
    const dir = (await codesIn(bundledLangDir())).includes(lang) ? bundledLangDir() : userLangDir();
    // Local language data only (works offline); nothing is cached or written.
    w = createWorker(lang, 1, { langPath: dir, gzip: true, cacheMethod: 'none' });
    w.catch(() => workers.delete(lang));
    workers.set(lang, w);
  }
  return w;
}

/** OCR from the image (or its converted preview), upright. */
export async function recognize(fileId: number, lang: string): Promise<OcrResult> {
  const f = getFile(fileId);
  const info = await mediaInfo(fileId);
  if (!f || !info || (info.presentation !== 'image' && info.presentation !== 'image-preview')) {
    return { ok: false, reason: 'OCR works on images only.' };
  }
  if (!(await ocrLanguages()).some((l) => l.code === lang)) return { ok: false, reason: `Language "${lang}" is not installed.` };
  try {
    let src = f.path;
    if (info.presentation === 'image-preview') {
      const pv = await preparePreview(fileId);
      if (!pv.ok) return { ok: false, reason: pv.reason };
      src = previewFile(fileId) ?? src;
    }
    const png = await sharp(src, { failOn: 'none' })
      .rotate()
      .resize(5000, 5000, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .png()
      .toBuffer();
    const t0 = Date.now();
    const w = await worker(lang);
    const { data } = await w.recognize(png);
    return { ok: true, text: data.text.trim(), ms: Date.now() - t0 };
  } catch (err) {
    return { ok: false, reason: (err as Error).message || 'OCR failed' };
  }
}

export async function stopOcr(): Promise<void> {
  const all = [...workers.values()];
  workers.clear();
  await Promise.all(all.map((w) => w.then((x) => x.terminate()).catch(() => undefined)));
}

// ---------------------------------------------------------------- downloads (Settings)

const downloads = new Map<string, { ctl: AbortController; progress: number }>();

function sendDownload(e: OcrDownloadEvent): void {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(IPC.ocrDownloadEvent, e);
}

export async function ocrCatalog(): Promise<OcrLangInfo[]> {
  const bundled = new Set(await codesIn(bundledLangDir()));
  const installed = new Set(await codesIn(userLangDir()));
  return OCR_CATALOG.map((l) => {
    const d = downloads.get(l.code);
    const state = bundled.has(l.code) ? 'bundled' : installed.has(l.code) ? 'installed' : d ? 'downloading' : 'available';
    return { ...l, state, ...(d ? { progress: d.progress } : {}) };
  });
}

/**
 * Download a language once; it then works offline. Written to the app's temp
 * folder first and checked (complete gzip), then copied in without
 * overwriting. A cancelled or failed part stays in temp (never deleted outright).
 */
export async function downloadLanguage(code: string): Promise<void> {
  if (!OCR_CATALOG.some((l) => l.code === code) || downloads.has(code)) return;
  const final = path.join(userLangDir(), `${code}.traineddata.gz`);
  if ((await codesIn(userLangDir())).includes(code) || (await codesIn(bundledLangDir())).includes(code)) return;
  const ctl = new AbortController();
  const entry = { ctl, progress: 0 };
  downloads.set(code, entry);
  sendDownload({ code, state: 'downloading', progress: 0 });
  const workDir = path.join(app.getPath('temp'), 'danshari-work');
  const part = path.join(workDir, `${code}.${randomBytes(4).toString('hex')}.part`);
  try {
    await fs.mkdir(workDir, { recursive: true });
    await fs.mkdir(userLangDir(), { recursive: true });
    const res = await net.fetch(OCR_DATA_URL(code), { signal: ctl.signal });
    if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status})`);
    const total = Number(res.headers.get('content-length')) || OCR_CATALOG.find((l) => l.code === code)!.bytes;
    const chunks: Uint8Array[] = [];
    let received = 0;
    let lastSent = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      entry.progress = Math.min(1, received / total);
      if (Date.now() - lastSent > 100) {
        lastSent = Date.now();
        sendDownload({ code, state: 'downloading', progress: entry.progress });
      }
    }
    const data = Buffer.concat(chunks);
    gunzipSync(data); // throws if incomplete or corrupt
    await fs.writeFile(part, data, { flag: 'wx' });
    await fs.copyFile(part, final, fsc.COPYFILE_EXCL);
    sendDownload({ code, state: 'installed' });
  } catch (err) {
    const cancelled = ctl.signal.aborted;
    sendDownload({ code, state: 'available', ...(cancelled ? {} : { error: (err as Error).message || 'Download failed' }) });
  } finally {
    downloads.delete(code);
  }
}

export function cancelDownload(code: string): void {
  downloads.get(code)?.ctl.abort();
}

/** Remove a downloaded language: its file goes to the Trash. The bundled one stays. */
export async function removeLanguage(code: string): Promise<void> {
  if (!OCR_CATALOG.some((l) => l.code === code)) return;
  const file = path.join(userLangDir(), `${code}.traineddata.gz`);
  const w = workers.get(code);
  workers.delete(code);
  await w?.then((x) => x.terminate()).catch(() => undefined);
  try {
    await fs.access(file);
  } catch {
    return;
  }
  await shell.trashItem(file);
  sendDownload({ code, state: 'available' });
}
