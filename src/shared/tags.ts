import type { Tag } from './types';

export interface TagInput {
  label: string;
  shortcut: string;
  folder: string;
}

export type TagErrors = Partial<Record<keyof TagInput, string>>;

/** Reserved in the review (Z: undo); arrows and Esc aren't letters or digits anyway. */
const RESERVED = new Set(['z']);

/** Absolute path on Windows (C:\…, \\server\share) or macOS/Linux (/…). */
export function isAbsolutePath(p: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(p) || /^\\\\[^\\]+\\[^\\]+/.test(p) || p.startsWith('/');
}

/**
 * Tag rules: all three fields required; shortcut a single letter or digit,
 * unique (case-insensitive) and not reserved; folder a full path.
 */
export function validateTag(input: TagInput, others: Tag[], selfId: number | null): TagErrors {
  const errors: TagErrors = {};
  const label = input.label.trim();
  const shortcut = input.shortcut.trim().toLowerCase();
  const folder = input.folder.trim();
  if (!label) errors.label = 'Required';
  else if (label.length > 60) errors.label = 'Too long';

  if (!shortcut) errors.shortcut = 'Required';
  else if (!/^[a-z0-9]$/.test(shortcut)) errors.shortcut = 'One letter or digit';
  else if (RESERVED.has(shortcut)) errors.shortcut = `${shortcut.toUpperCase()} is reserved for undo`;
  else {
    const used = others.find((t) => t.id !== selfId && t.shortcut.toLowerCase() === shortcut);
    if (used) errors.shortcut = `Used by "${used.label}"`;
  }

  if (!folder) errors.folder = 'Required';
  else if (!isAbsolutePath(folder)) errors.folder = 'Enter a full path, or Browse';
  return errors;
}

export const hasErrors = (e: TagErrors) => Object.keys(e).length > 0;
