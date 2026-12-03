// Export app icons from the master icon (docs/design/icon.html).
// Writes assets/icons/: icon-dark.svg, icon-light.svg, icon.png (512),
// icon.ico (16/24/32/48/256) and icon.icns (installer / executable / bundle),
// plus icon-dark.png and icon-light.png (256) that the running app switches
// between with the theme (window, taskbar, dock). Run: node scripts/make-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const OUT = path.resolve('assets/icons');

const variant = ({ bg, fg, ac, hairline }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">
  <rect x="0.25" y="0.25" width="31.5" height="31.5" rx="7" fill="${bg}"${hairline ? ` stroke="${hairline}" stroke-width="0.5"` : ''}/>
  <g fill="${fg}">
    <path d="M6 29 H26 L24 24 H8 Z"/>
    <rect x="10" y="20" width="12" height="4"/>
    <path d="M6 20 H26 L22.5 16 H9.5 Z"/>
    <rect x="12" y="13" width="8" height="3"/>
    <path d="M9 13 H16 V10 H12 Z"/>
    <path d="M16.5 8.5 H23 L20.5 5.5 H16.5 Z"/>
    <rect x="3" y="12" width="3" height="3"/>
    <rect x="25.75" y="12" width="3.5" height="3"/>
    <path d="M4 9 H7.5 L6.75 7.5 H4.75 Z"/>
    <path d="M28 9 H24.5 L25.25 7.5 H27.25 Z"/>
  </g>
  <rect x="14" y="2" width="4" height="2" fill="${ac}"/>
  <g stroke="${fg}" stroke-width="0.8" stroke-linecap="round" opacity="0.5">
    <path d="M0.9 13.5 H2"/><path d="M30.1 13.5 H31.1"/>
    <path d="M3.4 6.6 L2.5 5.7"/><path d="M28.6 6.6 L29.5 5.7"/>
  </g>
</svg>
`;

const DARK = variant({ bg: '#2C2C2A', fg: '#F1EFE8', ac: '#D85A30' });
const LIGHT = variant({ bg: '#F1EFE8', fg: '#2C2C2A', ac: '#D85A30', hairline: '#D3D1C7' });
// App icon (.ico/.icns/.png) uses the dark variant.
const MASTER = DARK;

const png = (size, svg = MASTER) =>
  sharp(Buffer.from(svg), { density: (72 * size) / 32 })
    .resize(size, size)
    .png()
    .toBuffer();

function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt8(0, e + 2);
    header.writeUInt8(0, e + 3);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(data.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((i) => i.data)]);
}

function icns(entries) {
  const chunks = entries.map(({ type, data }) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  });
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii');
  head.writeUInt32BE(8 + chunks.reduce((n, c) => n + c.length, 0), 4);
  return Buffer.concat([head, ...chunks]);
}

/** Write a new file; refuse to overwrite one that differs. */
function writeNew(file, data) {
  if (fs.existsSync(file)) {
    if (Buffer.compare(fs.readFileSync(file), Buffer.from(data)) === 0) return;
    throw new Error(`${file} exists and differs; move it away first.`);
  }
  fs.writeFileSync(file, data, { flag: 'wx' });
  console.log('wrote', path.relative(process.cwd(), file));
}

fs.mkdirSync(OUT, { recursive: true });
const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const bySize = Object.fromEntries(await Promise.all(sizes.map(async (s) => [s, await png(s)])));

writeNew(path.join(OUT, 'icon-dark.svg'), DARK);
writeNew(path.join(OUT, 'icon-light.svg'), LIGHT);
writeNew(path.join(OUT, 'icon.png'), bySize[512]);
writeNew(path.join(OUT, 'icon-dark.png'), bySize[256]);
writeNew(path.join(OUT, 'icon-light.png'), await png(256, LIGHT));
writeNew(
  path.join(OUT, 'icon.ico'),
  ico([16, 24, 32, 48, 256].map((size) => ({ size, data: bySize[size] }))),
);
writeNew(
  path.join(OUT, 'icon.icns'),
  icns([
    { type: 'icp4', data: bySize[16] },
    { type: 'icp5', data: bySize[32] },
    { type: 'icp6', data: bySize[64] },
    { type: 'ic07', data: bySize[128] },
    { type: 'ic08', data: bySize[256] },
    { type: 'ic09', data: bySize[512] },
    { type: 'ic10', data: bySize[1024] },
    { type: 'ic11', data: bySize[32] },
    { type: 'ic12', data: bySize[64] },
    { type: 'ic13', data: bySize[256] },
    { type: 'ic14', data: bySize[512] },
  ]),
);
