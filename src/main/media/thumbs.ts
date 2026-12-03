import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { app, protocol } from 'electron';
import ffmpegStatic from 'ffmpeg-static';
import sharp from 'sharp';
import { IMAGE_EXT, THUMB_PX, THUMB_SCHEME, VIDEO_EXT, extOf } from '../../shared/media';
import type { FileEntry } from '../../shared/types';
import { getFile } from '../db/files';
import { getDb } from '../db/index';

/** Must run before app ready. */
export function registerThumbScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: THUMB_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

let cacheDir = '';

/** ffmpeg binary; unpacked from the asar archive when packaged. */
export function ffmpegPath(): string | null {
  const p = ffmpegStatic;
  return p ? p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`) : null;
}

/** Cache key: path + size + modified time. A changed file gets a new thumbnail. */
function cacheKey(f: FileEntry): string {
  return createHash('sha1').update(`${f.path}\0${f.size}\0${f.mtime}`).digest('hex');
}

// --- work queue: newest request first, so the tiles in view load before ones scrolled past ---
const MAX_JOBS = 3;
const queue: (() => Promise<void>)[] = [];
let running = 0;

function pump(): void {
  while (running < MAX_JOBS && queue.length > 0) {
    const job = queue.pop()!;
    running++;
    void job().finally(() => {
      running--;
      pump();
    });
  }
}

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    queue.push(() => fn().then(resolve, reject));
    pump();
  });
}

const inFlight = new Map<string, Promise<Buffer | null>>();
/** Keys that could not be decoded this run; not retried. */
const failed = new Set<string>();

function runFfmpeg(args: string[], timeoutMs = 20_000): Promise<Buffer | null> {
  const bin = ffmpegPath();
  if (!bin) return Promise.resolve(null);
  return new Promise((resolve) => {
    const proc = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => proc.kill(), timeoutMs);
    proc.stdout.on('data', (c: Buffer) => chunks.push(c));
    proc.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    proc.on('close', () => {
      clearTimeout(timer);
      const out = Buffer.concat(chunks);
      resolve(out.length > 0 ? out : null);
    });
  });
}

/** One frame as PNG, scaled and cropped to a square. */
function ffmpegFrame(file: string, seek: string | null): Promise<Buffer | null> {
  const vf = `scale=${THUMB_PX}:${THUMB_PX}:force_original_aspect_ratio=increase,crop=${THUMB_PX}:${THUMB_PX}`;
  return runFfmpeg([
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    ...(seek ? ['-ss', seek] : []),
    '-i', file,
    '-frames:v', '1', '-an', '-vf', vf,
    '-f', 'image2pipe', '-c:v', 'png', '-',
  ]);
}

const toWebp = (input: Buffer | string) =>
  sharp(input, { failOn: 'none', animated: false })
    .rotate()
    .resize(THUMB_PX, THUMB_PX, { fit: 'cover' })
    .webp({ quality: 72 })
    .toBuffer();

async function render(f: FileEntry): Promise<Buffer | null> {
  const ext = extOf(f.name);
  if (IMAGE_EXT.has(ext)) {
    try {
      return await toWebp(f.path);
    } catch {
      // e.g. HEIC: not in sharp's prebuilt decoders; ffmpeg may manage.
      const png = await ffmpegFrame(f.path, null);
      return png ? toWebp(png) : null;
    }
  }
  if (VIDEO_EXT.has(ext)) {
    // A second in avoids black lead-in frames; very short clips fall back to the first frame.
    const png = (await ffmpegFrame(f.path, '1')) ?? (await ffmpegFrame(f.path, null));
    return png ? toWebp(png) : null;
  }
  return null;
}

async function cached(key: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(path.join(cacheDir, `${key}.webp`));
  } catch {
    return null;
  }
}

async function store(key: string, data: Buffer): Promise<void> {
  const file = `${key}.webp`;
  try {
    // 'wx': never overwrite; if it already exists it holds the same thumbnail.
    await fs.writeFile(path.join(cacheDir, file), data, { flag: 'wx' });
    getDb()
      .prepare('INSERT OR IGNORE INTO thumbnails (key, file, created_at) VALUES (?, ?, ?)')
      .run(key, file, Date.now());
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') console.warn('[thumbs] cache write failed', err);
  }
}

/** Thumbnail bytes (WebP) for a file in the session, or null if it has none. */
export async function thumbnailFor(fileId: number): Promise<Buffer | null> {
  const f = getFile(fileId);
  // Links are never followed.
  if (!f || f.kind !== 'file') return null;
  const ext = extOf(f.name);
  if (!IMAGE_EXT.has(ext) && !VIDEO_EXT.has(ext)) return null;

  const key = cacheKey(f);
  if (failed.has(key)) return null;
  const hit = await cached(key);
  if (hit) return hit;

  let job = inFlight.get(key);
  if (!job) {
    job = enqueue(async () => {
      const data = await render(f).catch(() => null);
      if (data) await store(key, data);
      else failed.add(key);
      return data;
    }).finally(() => inFlight.delete(key));
    inFlight.set(key, job);
  }
  return job;
}

/** Serve thumb://f/<fileId>. The query string only busts the renderer's cache. */
export async function initThumbnails(): Promise<void> {
  cacheDir = path.join(app.getPath('userData'), 'thumbs');
  await fs.mkdir(cacheDir, { recursive: true });

  protocol.handle(THUMB_SCHEME, async (req) => {
    const url = new URL(req.url);
    const id = Number(url.pathname.slice(1));
    if (url.hostname !== 'f' || !Number.isInteger(id) || id < 0) return new Response(null, { status: 400 });
    const data = await thumbnailFor(id);
    if (!data) return new Response(null, { status: 404 });
    return new Response(new Uint8Array(data), {
      headers: { 'content-type': 'image/webp', 'cache-control': 'max-age=31536000, immutable' },
    });
  });
}
