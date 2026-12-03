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
