const nf = new Intl.NumberFormat();

/** Left-to-right mark. */
const LRM = String.fromCharCode(0x200e);

export function num(n: number): string {
  return nf.format(n);
}

export function plural(n: number, one: string, many = one + 's'): string {
  return `${num(n)} ${n === 1 ? one : many}`;
}

/**
 * Wrap a path for start-truncated display (`.path-start` CSS): LRM marks keep
 * an LTR path intact inside the RTL box, so the ellipsis lands at the start.
 */
export function ltr(p: string): string {
  return LRM + p + LRM;
}

/** Last path segment, for either separator. */
export function baseName(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, '');
  const i = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  return i >= 0 ? trimmed.slice(i + 1) || trimmed : trimmed;
}

/** `child` shown relative to `parent`'s name, e.g. "Photos/2019". */
export function relativeLabel(child: string, parent: string): string {
  const rest = child.slice(parent.replace(/[\\/]+$/, '').length).replace(/^[\\/]+/, '');
  return `${baseName(parent)}/${rest.replace(/\\/g, '/')}`;
}

const UNITS = ['KB', 'MB', 'GB', 'TB'];

/** Human file size: 512 B, 3.2 MB, 14 GB. */
export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${UNITS[i]}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** YYYY-MM-DD in local time. */
export function isoDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
