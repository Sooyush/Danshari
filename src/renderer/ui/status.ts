import type { FileEntry, FileStatus, Tag } from '../../shared/types';
import { h, icon } from './dom';

/** Visual status: color + icon (pending has no icon). Tagged is a kind of keep. */
export type StatusKey = 'keep' | 'tag' | 'delete' | 'later' | 'pending';

export interface StatusInfo {
  key: StatusKey;
  label: string;
  icon: string | null;
}

const BASE: Record<FileStatus, StatusInfo> = {
  keep: { key: 'keep', label: 'Kept', icon: 'check' },
  delete: { key: 'delete', label: 'To be deleted', icon: 'trash' },
  later: { key: 'later', label: 'Later', icon: 'clock' },
  pending: { key: 'pending', label: 'Pending', icon: null },
};

export function statusOf(f: Pick<FileEntry, 'status' | 'tagId'>, tags: Map<number, Tag>): StatusInfo {
  if (f.status === 'keep' && f.tagId !== null) {
    const tag = tags.get(f.tagId);
    return { key: 'tag', label: tag ? `Tagged · ${tag.label}` : 'Tagged', icon: 'tag' };
  }
  return BASE[f.status];
}

export function statusPill(info: StatusInfo): HTMLElement {
  return h('span', { class: 'pill status-pill', 'data-status': info.key }, info.icon ? icon(info.icon) : null, info.label);
}
