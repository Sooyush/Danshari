import { spawn } from 'node:child_process';
import path from 'node:path';
import ffmpegStatic from 'ffmpeg-static';

/** ffmpeg binary; unpacked from the asar archive when packaged. */
export function ffmpegPath(): string | null {
  const p = ffmpegStatic;
  return p ? p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`) : null;
}

export interface RunOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Called with seconds of output written so far (needs '-progress pipe:2'). */
  onTime?: (seconds: number) => void;
  /** Collect stdout (e.g. an image piped out). */
  stdout?: boolean;
}

export interface RunResult {
  code: number | null;
  stdout: Buffer;
  stderr: string;
  aborted: boolean;
}

export function runFfmpeg(args: string[], opts: RunOptions = {}): Promise<RunResult> {
  const bin = ffmpegPath();
  if (!bin) return Promise.resolve({ code: null, stdout: Buffer.alloc(0), stderr: 'ffmpeg not available', aborted: false });
  return new Promise((resolve) => {
    const proc = spawn(bin, ['-hide_banner', '-nostdin', ...args], {
      windowsHide: true,
      stdio: ['ignore', opts.stdout ? 'pipe' : 'ignore', 'pipe'],
    });
    const out: Buffer[] = [];
    let err = '';
    let aborted = false;
    const kill = () => {
      aborted = true;
      proc.kill();
    };
    const timer = opts.timeoutMs ? setTimeout(kill, opts.timeoutMs) : null;
    opts.signal?.addEventListener('abort', kill, { once: true });
    proc.stdout?.on('data', (c: Buffer) => out.push(c));
    proc.stderr?.on('data', (c: Buffer) => {
      const text = c.toString();
      // Keep the tail only; long transcodes print a lot.
      err = (err + text).slice(-20000);
      if (opts.onTime) {
        const m = /out_time_us=(\d+)/.exec(text) ?? /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
        if (m) opts.onTime(m.length === 2 ? Number(m[1]) / 1e6 : Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]));
      }
    });
    const done = (code: number | null) => {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener('abort', kill);
      resolve({ code, stdout: Buffer.concat(out), stderr: err, aborted });
    };
    proc.on('error', () => done(null));
    proc.on('close', done);
  });
}

export interface Probe {
  duration?: number;
  container?: string;
  video?: { codec: string; width: number; height: number };
  audio?: { codec: string };
}

/** Stream info from `ffmpeg -i` (no ffprobe in ffmpeg-static). */
export async function probe(file: string): Promise<Probe | null> {
  const { stderr } = await runFfmpeg(['-i', file], { timeoutMs: 15_000 });
  if (!/Input #0/.test(stderr)) return null;
  const p: Probe = {};
  const container = /Input #0, ([^,]+)/.exec(stderr);
  if (container) p.container = container[1];
  const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  if (d) p.duration = Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]);
  // Skip attached cover art ("(attached pic)") when looking for the video stream.
  for (const line of stderr.split('\n')) {
    if (!p.video && /Stream #.*: Video: /.test(line) && !/attached pic/.test(line)) {
      const codec = /Video: (\w+)/.exec(line)?.[1] ?? '';
      const size = /, (\d{2,5})x(\d{2,5})/.exec(line);
      p.video = { codec, width: size ? Number(size[1]) : 0, height: size ? Number(size[2]) : 0 };
    }
    if (!p.audio && /Stream #.*: Audio: /.test(line)) p.audio = { codec: /Audio: (\w+)/.exec(line)?.[1] ?? '' };
  }
  return p;
}

/** One video frame as PNG, filtered by `vf`. Null if none could be read. */
export async function grabFrame(file: string, seek: number | null, vf: string, timeoutMs = 20_000): Promise<Buffer | null> {
  const r = await runFfmpeg(
    [
      '-loglevel', 'error',
      ...(seek !== null ? ['-ss', seek.toFixed(3)] : []),
      '-i', file,
      '-frames:v', '1', '-an', '-vf', vf,
      '-f', 'image2pipe', '-c:v', 'png', '-',
    ],
    { timeoutMs, stdout: true },
  );
  return r.stdout.length > 0 ? r.stdout : null;
}
