import fs from 'node:fs/promises';
import { extOf } from '../../shared/media';
import type { MediaCategory, Sniffed } from '../../shared/types';

const SAMPLE = 8192;

/** Read the first bytes of a file. */
export async function readHead(file: string, n = SAMPLE): Promise<Buffer> {
  const fh = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(n);
    const { bytesRead } = await fh.read(buf, 0, n, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

const s = (category: MediaCategory, format: string, label: string): Sniffed => ({ category, format, label });

const ascii = (b: Buffer, at: number, len: number) => b.toString('latin1', at, at + len);
const starts = (b: Buffer, bytes: number[], at = 0) => bytes.every((v, i) => b[at + i] === v);

/** TIFF-based camera RAW formats, told apart by extension. */
const TIFF_RAW: Record<string, string> = {
  nef: 'NEF', nrw: 'NRW', cr2: 'CR2', arw: 'ARW', srf: 'SRF', sr2: 'SR2', dng: 'DNG', orf: 'ORF',
  pef: 'PEF', srw: 'SRW', '3fr': '3FR', erf: 'ERF', kdc: 'KDC', dcr: 'DCR', mos: 'MOS', iiq: 'IIQ',
};

const ZIP_DOCS: Record<string, string> = {
  docx: 'Word document', xlsx: 'Excel workbook', pptx: 'PowerPoint presentation', odt: 'OpenDocument text',
  ods: 'OpenDocument spreadsheet', odp: 'OpenDocument presentation', epub: 'EPUB book', pages: 'Pages document',
  numbers: 'Numbers spreadsheet', key: 'Keynote presentation', xps: 'XPS document',
};
const ZIP_OTHER: Record<string, string> = { jar: 'Java archive', apk: 'Android app', ipa: 'iOS app', xpi: 'Browser extension' };

const OLE_DOCS: Record<string, string> = {
  doc: 'Word document (legacy)', xls: 'Excel workbook (legacy)', ppt: 'PowerPoint presentation (legacy)',
  msg: 'Outlook message', msi: 'Windows installer',
};

function isoBmff(b: Buffer, ext: string): Sniffed | null {
  if (ascii(b, 4, 4) !== 'ftyp') return null;
  const major = ascii(b, 8, 4).trim();
  const size = Math.min(b.readUInt32BE(0), b.length);
  const brands: string[] = [major];
  for (let i = 16; i + 4 <= size; i += 4) brands.push(ascii(b, i, 4).trim());
  const has = (...x: string[]) => brands.some((br) => x.includes(br));

  if (has('avif', 'avis')) return s('image', 'AVIF', 'AVIF image');
  if (has('heic', 'heix', 'hevc', 'hevx', 'heim', 'heis')) return s('image', 'HEIC', 'HEIC image');
  if (has('mif1', 'msf1')) return s('image', 'HEIF', 'HEIF image');
  if (major === 'crx') return s('image', 'CR3', 'Canon RAW image (CR3)');
  if (major === 'qt') return s('video', 'MOV', 'QuickTime video');
  if (major === 'M4A' || major === 'M4B' || major === 'M4P') return s('audio', 'M4A', 'MPEG-4 audio');
  if (major.startsWith('3g')) return s('video', '3GP', '3GP video');
  if (major === 'M4V' || ext === 'm4v') return s('video', 'M4V', 'MPEG-4 video');
  return s('video', 'MP4', 'MPEG-4 video');
}

function riff(b: Buffer): Sniffed | null {
  if (ascii(b, 0, 4) !== 'RIFF') return null;
  const kind = ascii(b, 8, 4);
  if (kind === 'WEBP') return s('image', 'WEBP', 'WebP image');
  if (kind === 'AVI ') return s('video', 'AVI', 'AVI video');
  if (kind === 'WAVE') return s('audio', 'WAV', 'WAV audio');
  return s('binary', 'RIFF', 'RIFF data');
}

function magic(b: Buffer, ext: string): Sniffed | null {
  if (b.length < 4) return null;
  // images
  if (starts(b, [0xff, 0xd8, 0xff])) return s('image', 'JPEG', 'JPEG image');
  if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return s('image', 'PNG', 'PNG image');
  if (ascii(b, 0, 4) === 'GIF8') return s('image', 'GIF', 'GIF image');
  if (ascii(b, 0, 2) === 'BM' && b.length > 14 && b.readUInt32LE(2) > 0) return s('image', 'BMP', 'BMP image');
  if (starts(b, [0x00, 0x00, 0x01, 0x00]) && ext === 'ico') return s('image', 'ICO', 'Icon image');
  if (ascii(b, 0, 4) === '8BPS') return s('image', 'PSD', 'Photoshop image');
  if (starts(b, [0xff, 0x0a]) || starts(b, [0, 0, 0, 0x0c, 0x4a, 0x58, 0x4c, 0x20])) return s('image', 'JXL', 'JPEG XL image');
  if (ascii(b, 0, 15) === 'FUJIFILMCCD-RAW') return s('image', 'RAF', 'Fujifilm RAW image (RAF)');
  if (starts(b, [0x49, 0x49, 0x55, 0x00])) return s('image', 'RW2', 'Panasonic RAW image (RW2)');
  if (starts(b, [0x49, 0x49, 0x2a, 0x00]) || starts(b, [0x4d, 0x4d, 0x00, 0x2a])) {
    const raw = TIFF_RAW[ext];
    return raw ? s('image', raw, `Camera RAW image (${raw})`) : s('image', 'TIFF', 'TIFF image');
  }
  const bmff = isoBmff(b, ext);
  if (bmff) return bmff;
  const r = riff(b);
  if (r) return r;

  // video / audio
  if (starts(b, [0x1a, 0x45, 0xdf, 0xa3])) {
    return b.subarray(0, 64).includes('webm') ? s('video', 'WEBM', 'WebM video') : s('video', 'MKV', 'Matroska video');
  }
  if (ascii(b, 0, 4) === 'OggS') {
    const head = b.subarray(0, 256);
    if (head.includes('theora')) return s('video', 'OGV', 'Ogg video');
    if (head.includes('OpusHead')) return s('audio', 'OPUS', 'Opus audio');
    return s('audio', 'OGG', 'Ogg audio');
  }
  if (ascii(b, 0, 3) === 'FLV') return s('video', 'FLV', 'Flash video');
  if (starts(b, [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11])) {
    return ext === 'wma' ? s('audio', 'WMA', 'Windows Media audio') : s('video', 'WMV', 'Windows Media video');
  }
  if (starts(b, [0x00, 0x00, 0x01, 0xba])) return s('video', 'MPG', 'MPEG video');
  if (b[0] === 0x47 && b.length > 188 && b[188] === 0x47) return s('video', 'TS', 'MPEG transport stream');
  if (b.length > 196 && b[4] === 0x47 && b[196] === 0x47) return s('video', 'M2TS', 'MPEG-2 transport stream (Blu-ray)');
  if (ascii(b, 0, 4) === 'fLaC') return s('audio', 'FLAC', 'FLAC audio');
  if (ascii(b, 0, 3) === 'ID3') return s('audio', 'MP3', 'MP3 audio');
  if (ascii(b, 0, 4) === 'FORM' && ['AIFF', 'AIFC'].includes(ascii(b, 8, 4))) return s('audio', 'AIFF', 'AIFF audio');
  if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return s('audio', 'AAC', 'AAC audio');
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && ext === 'mp3') return s('audio', 'MP3', 'MP3 audio');

  // documents, archives, programs
  if (ascii(b, 0, 5) === '%PDF-') return s('pdf', 'PDF', 'PDF document');
  if (starts(b, [0x50, 0x4b, 0x03, 0x04]) || starts(b, [0x50, 0x4b, 0x05, 0x06])) {
    if (ZIP_DOCS[ext]) return s('document', ext.toUpperCase(), ZIP_DOCS[ext]);
    if (ZIP_OTHER[ext]) return s('archive', ext.toUpperCase(), ZIP_OTHER[ext]);
    return s('archive', 'ZIP', 'ZIP archive');
  }
  if (starts(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    if (OLE_DOCS[ext]) return s('document', ext.toUpperCase(), OLE_DOCS[ext]);
    return s('binary', 'OLE', 'Compound file (OLE)');
  }
  if (starts(b, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return s('archive', '7Z', '7-Zip archive');
  if (ascii(b, 0, 4) === 'Rar!') return s('archive', 'RAR', 'RAR archive');
  if (starts(b, [0x1f, 0x8b])) return s('archive', 'GZ', 'Gzip archive');
  if (ascii(b, 0, 3) === 'BZh') return s('archive', 'BZ2', 'Bzip2 archive');
  if (starts(b, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) return s('archive', 'XZ', 'XZ archive');
  if (starts(b, [0x28, 0xb5, 0x2f, 0xfd])) return s('archive', 'ZST', 'Zstandard archive');
  if (b.length > 262 && ascii(b, 257, 5) === 'ustar') return s('archive', 'TAR', 'TAR archive');
  if (ascii(b, 0, 16) === 'SQLite format 3\0') return s('database', 'SQLITE', 'SQLite database');
  if (ascii(b, 0, 2) === 'MZ') return s('executable', 'EXE', 'Windows program');
  if (starts(b, [0x7f, 0x45, 0x4c, 0x46])) return s('executable', 'ELF', 'Linux program');
  if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(b.readUInt32BE(0))) {
    return s('executable', 'MACH-O', 'Mac program');
  }
  if (b.readUInt32BE(0) === 0xcafebabe) return s('executable', 'CLASS', 'Java class or Mac universal program');
  if (starts(b, [0x4c, 0x00, 0x00, 0x00, 0x01, 0x14, 0x02, 0x00])) return s('binary', 'LNK', 'Windows shortcut');
  if (starts(b, [0x00, 0x00, 0x00, 0x01]) && ascii(b, 4, 4) === 'Bud1') return s('binary', 'DS_STORE', 'Finder folder settings');
  if (ascii(b, 0, 4) === 'OTTO') return s('font', 'OTF', 'OpenType font');
  if (starts(b, [0x00, 0x01, 0x00, 0x00, 0x00])) return s('font', 'TTF', 'TrueType font');
  if (ascii(b, 0, 4) === 'wOFF') return s('font', 'WOFF', 'Web font');
  if (ascii(b, 0, 4) === 'wOF2') return s('font', 'WOFF2', 'Web font');
  if (ascii(b, 0, 4) === 'ttcf') return s('font', 'TTC', 'Font collection');
  return null;
}

/** Text detection: BOMs, valid UTF-8, or a single-byte encoding with few control characters. */
export function detectText(b: Buffer): string | null {
  if (starts(b, [0xef, 0xbb, 0xbf])) return 'UTF-8';
  if (starts(b, [0xff, 0xfe])) return 'UTF-16LE';
  if (starts(b, [0xfe, 0xff])) return 'UTF-16BE';
  if (b.includes(0)) return null;
  // A multibyte character may be cut at the end of the sample.
  let end = b.length;
  for (let i = 1; i <= 3 && end - i >= 0; i++) {
    const c = b[end - i];
    if ((c & 0xc0) === 0xc0) {
      end -= i;
      break;
    }
    if ((c & 0x80) === 0) break;
  }
  const body = b.subarray(0, end);
  let control = 0;
  let high = false;
  for (const c of body) {
    if (c < 0x20 && c !== 9 && c !== 10 && c !== 13 && c !== 12 && c !== 27) control++;
    if (c >= 0x80) high = true;
  }
  if (control > body.length * 0.02) return null;
  if (!high) return 'ASCII';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(body);
    return 'UTF-8';
  } catch {
    return 'Windows-1252';
  }
}

function textKind(b: Buffer, ext: string, encoding: string): Sniffed {
  const head = b.toString('utf8', 0, Math.min(b.length, 1024)).trimStart().toLowerCase();
  if (head.includes('<svg') && (head.startsWith('<svg') || head.startsWith('<?xml') || head.startsWith('<!--') || head.startsWith('<!doctype svg'))) {
    return s('image', 'SVG', 'SVG image');
  }
  let kind = 'Plain text';
  if (head.startsWith('<!doctype html') || head.startsWith('<html')) kind = 'HTML';
  else if (head.startsWith('<?xml')) kind = 'XML';
  else if (head.startsWith('{') || head.startsWith('[')) kind = ext === 'json' ? 'JSON' : 'Plain text';
  else if (head.startsWith('#!')) kind = 'Script';
  return { category: 'text', format: encoding, label: `${kind} (${encoding})`, encoding };
}

export async function sniff(file: string, name: string): Promise<Sniffed> {
  let b: Buffer;
  try {
    b = await readHead(file);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return s('unreadable', 'UNREADABLE', code === 'EACCES' || code === 'EPERM' ? 'No permission to read' : 'Could not read the file');
  }
  if (b.length === 0) return s('empty', 'EMPTY', 'Empty file');
  const ext = extOf(name);
  const m = magic(b, ext);
  if (m) return m;
  const enc = detectText(b);
  if (enc) return textKind(b, ext, enc);
  return s('binary', ext ? ext.toUpperCase() : 'DATA', ext ? `${ext.toUpperCase()} file (binary)` : 'Binary data');
}
