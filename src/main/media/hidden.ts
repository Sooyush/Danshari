import path from 'node:path';
import knowledge from '../../../assets/knowledge/hidden-files.json';
import type { HiddenInfo } from '../../shared/types';

interface Entry {
  match: { name?: string; glob?: string; folder?: string };
  title: string;
  recommendation: 'keep' | 'delete';
  plain: string;
  technical: string;
}

interface Knowledge {
  generic: Omit<Entry, 'match'>;
  entries: Entry[];
}

const kb = knowledge as unknown as Knowledge;

/** Case-insensitive glob: * any run, ? one character. */
function globRe(glob: string): RegExp {
  const body = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${body}$`, 'is');
}

const compiled = kb.entries.map((e) => {
  const { name, glob, folder } = e.match;
  let test: (file: string, parents: string[]) => boolean;
  if (name !== undefined) {
    const n = name.toLowerCase();
    test = (file) => file.toLowerCase() === n;
  } else if (glob !== undefined) {
    const re = globRe(glob);
    test = (file) => re.test(file);
  } else if (folder !== undefined) {
    const re = globRe(folder);
    test = (_file, parents) => parents.some((p) => re.test(p));
  } else {
    test = () => false;
  }
  return { entry: e, test };
});

const info = (e: Omit<Entry, 'match'>, known: boolean): HiddenInfo => ({
  title: e.title,
  recommendation: e.recommendation,
  plain: e.plain,
  technical: e.technical,
  known,
});

/**
 * Hidden/system file info from the bundled knowledge file. First match wins;
 * other dot-files get the generic explanation (recommendation Keep).
 * Returns null for ordinary files.
 */
export function hiddenInfo(filePath: string, rootPath: string): HiddenInfo | null {
  const name = path.basename(filePath);
  const rel = path.relative(rootPath, path.dirname(filePath));
  const parents = rel && !rel.startsWith('..') ? rel.split(path.sep) : [];
  for (const c of compiled) if (c.test(name, parents)) return info(c.entry, true);
  if (name.startsWith('.') || parents.some((p) => p.startsWith('.'))) return info(kb.generic, false);
  return null;
}
