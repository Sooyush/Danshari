import { randomBytes } from 'node:crypto';
import { constants as fsc } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { app, BrowserWindow } from 'electron';
import sharp from 'sharp';
import { extOf } from '../../shared/media';
import { IPC, type CopyKind, type CopyName, type CropRect, type SaveCopyResult } from '../../shared/types';
import { getFile, insertAfter } from '../db/files';
import { scanner } from '../scan';
import { runFfmpeg } from './ffmpeg';
import { mediaInfo } from './preview';

const exists = (p: string) =>
  fs.access(p).then(
    () => true,
    () => false,
  );

function splitName(name: string): { stem: string; ext: string } {
  const e = extOf(name);
  return e ? { stem: name.slice(0, -(e.length + 1)), ext: name.slice(-(e.length + 1)) } : { stem: name, ext: '' };
}

/** First free "<stem> (n)<ext>" in dir, counting up from 1. */
async function nextFree(dir: string, name: string): Promise<string> {
  const { stem, ext } = splitName(name);
  const base = stem.replace(/ \(\d+\)$/, '');
  for (let n = 1; ; n++) {
    const candidate = `${base} (${n})${ext}`;
    if (!(await exists(path.join(dir, candidate)))) return candidate;
  }
}

export async function copyName(fileId: number, kind: CopyKind): Promise<CopyName | null> {
  const f = getFile(fileId);
  if (!f) return null;
  const { stem, ext } = splitName(f.name);
  const name = `${stem}_${kind}${ext}`;
  const dir = path.dirname(f.path);
  const taken = await exists(path.join(dir, name));
  return { name, exists: taken, suggestion: taken ? await nextFree(dir, name) : name };
}

/** A plain file name in the same folder, keeping the original's extension. */
function checkName(name: string, original: string): string | null {
  const n = name.trim();
  if (!n) return 'Enter a file name.';
  const control = [...n].some((c) => c.charCodeAt(0) < 0x20);
  if (control || /[\\/:*?"<>|]/.test(n) || n === '.' || n === '..') return 'The name contains characters that are not allowed.';
  if (n.length > 255) return 'The name is too long.';
  if (extOf(n) !== extOf(original)) return `Keep the .${extOf(original)} extension.`;
  return null;
}

async function target(fileId: number, name: string) {
  const f = getFile(fileId);
  if (!f) return { error: { kind: 'failed', reason: 'File is no longer in the session' } as SaveCopyResult };
  const bad = checkName(name, f.name);
  if (bad) return { error: { kind: 'invalid', reason: bad } as SaveCopyResult };
  const dir = path.dirname(f.path);
  const out = path.join(dir, name.trim());
  if (await exists(out)) {
    return { error: { kind: 'exists', name: name.trim(), suggestion: await nextFree(dir, name.trim()) } as SaveCopyResult };
  }
  return { f, out };
}

async function finish(afterId: number, out: string): Promise<SaveCopyResult> {
  const st = await fs.stat(out);
  const file = insertAfter(afterId, out, st.size, st.mtimeMs);
  scanner.emit();
  return file ? { kind: 'saved', file } : { kind: 'failed', reason: 'Saved, but could not add it to the list. Rescan to see it.' };
}

const clashed = async (dir: string, name: string): Promise<SaveCopyResult> => ({
  kind: 'exists',
  name,
  suggestion: await nextFree(dir, name),
});

/** Crop copy with sharp; same format as the original. Never overwrites. */
export async function cropCopy(fileId: number, rect: CropRect, name: string): Promise<SaveCopyResult> {
  const info = await mediaInfo(fileId);
  if (!info?.croppable) return { kind: 'invalid', reason: `This format (${info?.sniffed.format ?? '?'}) can't be cropped.` };
  const t = await target(fileId, name);
  if ('error' in t) return t.error!;
  const { f, out } = t;

  try {
    const img = sharp(f.path, { failOn: 'none' });
    const m = await img.metadata();
    const W = m.autoOrient?.width ?? m.width ?? 0;
    const H = m.autoOrient?.height ?? m.height ?? 0;
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    const left = Math.round(clamp(rect.x) * W);
    const top = Math.round(clamp(rect.y) * H);
    const width = Math.min(W - left, Math.round(clamp(rect.width) * W));
    const height = Math.min(H - top, Math.round(clamp(rect.height) * H));
    if (width < 1 || height < 1) return { kind: 'invalid', reason: 'The crop area is empty.' };

    let pipe = img.rotate().extract({ left, top, width, height }).keepIccProfile();
    switch (info.sniffed.format) {
      case 'JPEG': pipe = pipe.jpeg({ quality: 92, mozjpeg: true }); break;
      case 'PNG': pipe = pipe.png(); break;
      case 'WEBP': pipe = pipe.webp({ quality: 92 }); break;
      case 'AVIF': pipe = pipe.avif({ quality: 70 }); break;
      case 'TIFF': pipe = pipe.tiff(); break;
      case 'GIF': pipe = pipe.gif(); break;
    }
    const data = await pipe.toBuffer();
    // 'wx': fails if the name was taken meanwhile; never overwrites.
    await fs.writeFile(out, data, { flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return clashed(path.dirname(out), path.basename(out));
    return { kind: 'failed', reason: (err as Error).message };
  }
  return finish(fileId, out);
}

/** Encoder settings by container, so the copy keeps the original's extension. */
function codecArgs(ext: string): string[] {
  const x264 = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18'];
  switch (ext) {
    case 'mp4': case 'm4v': case 'mov': case '3gp': case 'mkv': case 'flv': case 'ts': case 'm2ts': case 'mts':
      return [...x264, '-c:a', 'aac', '-b:a', '192k'];
    case 'avi':
      return [...x264, '-c:a', 'libmp3lame', '-b:a', '192k'];
    case 'webm':
      return ['-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-row-mt', '1', '-c:a', 'libopus'];
    case 'ogv':
      return ['-c:v', 'libtheora', '-q:v', '7', '-c:a', 'libvorbis'];
    case 'wmv': case 'asf':
      return ['-c:v', 'wmv2', '-b:v', '6M', '-c:a', 'wmav2'];
    case 'mpg': case 'mpeg':
      return ['-c:v', 'mpeg2video', '-q:v', '2', '-c:a', 'mp2'];
    default:
      return [];
  }
}

/**
 * Accurate trim (re-encode) to a new copy next to the original. ffmpeg writes
 * to the app's temp folder; the result is then copied in with COPYFILE_EXCL,
 * so an existing file is never overwritten and a failed run leaves nothing
 * in the user's folder.
 */
export async function trimCopy(fileId: number, start: number, end: number, name: string): Promise<SaveCopyResult> {
  const info = await mediaInfo(fileId);
  if (!info?.trimmable) return { kind: 'invalid', reason: "This file can't be trimmed." };
  const dur = info.duration ?? 0;
  if (!(start >= 0 && end > start && end <= dur + 0.5)) return { kind: 'invalid', reason: 'Set an in point before the out point.' };
  const t = await target(fileId, name);
  if ('error' in t) return t.error!;
  const { f, out } = t;

  const workDir = path.join(app.getPath('temp'), 'danshari-work');
  await fs.mkdir(workDir, { recursive: true });
  const ext = extOf(f.name);
  const tmp = path.join(workDir, `${randomBytes(6).toString('hex')}.${ext}`);
  const length = end - start;
  const progress = (ratio: number) => {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send(IPC.mediaProgress, { fileId, op: 'trim', ratio });
  };
  progress(0);
  const r = await runFfmpeg(
    [
      '-loglevel', 'error', '-progress', 'pipe:2', '-n',
      '-ss', start.toFixed(3), '-i', f.path, '-t', length.toFixed(3),
      '-map', '0:v:0', '-map', '0:a?',
      ...codecArgs(ext),
      tmp,
    ],
    { onTime: (s) => progress(Math.min(1, s / length)) },
  );
  if (r.code !== 0) {
    const last = r.stderr.trim().split('\n').filter((l) => !/=/.test(l)).pop();
    return { kind: 'failed', reason: last ? `ffmpeg: ${last}` : 'Trimming failed' };
  }
  try {
    await fs.copyFile(tmp, out, fsc.COPYFILE_EXCL);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return clashed(path.dirname(out), path.basename(out));
    return { kind: 'failed', reason: (err as Error).message };
  }
  progress(1);
  return finish(fileId, out);
}
