import fs from 'node:fs/promises';
import path from 'node:path';
import { app, protocol, shell } from 'electron';
import sharp from 'sharp';
import { IMAGE_EXT, THUMB_PX, THUMB_SCHEME, VIDEO_EXT, extOf } from '../../shared/media';
import type { CacheInfo, FileEntry } from '../../shared/types';
import { getFile } from '../db/files';
import { getDb } from '../db/index';
import { grabFrame } from './ffmpeg';
import { fileKey } from './keys';

let cacheDir = '';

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

const SQUARE = `scale=${THUMB_PX}:${THUMB_PX}:force_original_aspect_ratio=increase,crop=${THUMB_PX}:${THUMB_PX}`;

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
      const png = await grabFrame(f.path, null, SQUARE);
      return png ? toWebp(png) : null;
    }
  }
  if (VIDEO_EXT.has(ext)) {
    // A second in avoids black lead-in frames; very short clips fall back to the first frame.
    const png = (await grabFrame(f.path, 1, SQUARE)) ?? (await grabFrame(f.path, null, SQUARE));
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

  const key = fileKey(f);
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

async function dirInfo(dir: string): Promise<CacheInfo> {
  let files = 0;
  let bytes = 0;
  try {
    for (const name of await fs.readdir(dir)) {
      const st = await fs.stat(path.join(dir, name)).catch(() => null);
      if (st?.isFile()) {
        files++;
        bytes += st.size;
      }
    }
  } catch {
    // no cache yet
  }
  return { files, bytes };
}

export function thumbCacheInfo(): Promise<CacheInfo> {
  return dirInfo(cacheDir);
}

/**
 * Clear the thumbnail cache: the folder goes to the Trash (never deleted
 * outright), then an empty one is made. Thumbnails regenerate when shown.
 */
export async function clearThumbCache(): Promise<CacheInfo> {
  const { files } = await dirInfo(cacheDir);
  if (files > 0) await shell.trashItem(cacheDir);
  await fs.mkdir(cacheDir, { recursive: true });
  getDb().prepare('DELETE FROM thumbnails').run();
  failed.clear();
  return dirInfo(cacheDir);
}
