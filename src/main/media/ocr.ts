import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import sharp from 'sharp';
import { createWorker, type Worker } from 'tesseract.js';
import type { OcrLanguage, OcrResult } from '../../shared/types';
import { getFile } from '../db/files';
import { preparePreview, mediaInfo, previewFile } from './preview';

/** Language names for the picker (Tesseract codes). Others show their code. */
const NAMES: Record<string, string> = {
  eng: 'English', jpn: 'Japanese', jpn_vert: 'Japanese (vertical)', chi_sim: 'Chinese (simplified)',
  chi_tra: 'Chinese (traditional)', kor: 'Korean', deu: 'German', fra: 'French', spa: 'Spanish', ita: 'Italian',
  por: 'Portuguese', nld: 'Dutch', swe: 'Swedish', nor: 'Norwegian', dan: 'Danish', fin: 'Finnish', pol: 'Polish',
  ces: 'Czech', rus: 'Russian', ukr: 'Ukrainian', tur: 'Turkish', ell: 'Greek', ara: 'Arabic', heb: 'Hebrew',
  hin: 'Hindi', tha: 'Thai', vie: 'Vietnamese', ind: 'Indonesian',
};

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
    .map((code) => ({ code, name: NAMES[code] ?? code }))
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
