import { BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron';
import path from 'node:path';
import { IPC, type Decision, type SessionSettings } from '../../shared/types';
import { getSession, setLastFile, updateSettings } from '../db/session';
import { decide, listTags, nextUndecided, undecidedCount, undo } from '../review';
import { addRoot, countDecisions, listRoots, removeRoot } from '../db/roots';
import { countFiles, getFile, indexOfFile, listFiles, scoresByRoot } from '../db/files';
import { applyThemeSetting, isDark } from '../theme';
import { scanner } from '../scan';
import { copyName, cropCopy, trimCopy } from '../media/edit';
import { cancelDownload, downloadLanguage, ocrCatalog, ocrLanguages, recognize, removeLanguage } from '../media/ocr';
import { createTag, deleteTag, tagUsage, updateTag } from '../db/tags';
import type { TagInput } from '../../shared/tags';
import { cancelPreview, mediaInfo, preparePreview, textPreview, videoFrames } from '../media/preview';
import { clearThumbCache, thumbCacheInfo } from '../media/thumbs';
import type { ClashChoice, CopyKind, CropRect, SummaryGroup } from '../../shared/types';
import { summaryList, summaryTotals, tagGroups, unmark } from '../actions/summary';
import { moveTagged, planMove, trashTbd } from '../actions/run';

function assertString(v: unknown, name: string): string {
  if (typeof v !== 'string' || v.length === 0) throw new TypeError(`${name} must be a string`);
  return v;
}

function assertInt(v: unknown, name = 'id'): number {
  if (!Number.isInteger(v) || (v as number) < 0) {
    throw new TypeError(`${name} must be a non-negative integer`);
  }
  return v as number;
}

const MAX_PAGE = 5000;
const DECISIONS: Decision[] = ['delete', 'keep', 'later'];

function assertDecision(v: unknown): Decision {
  if (!DECISIONS.includes(v as Decision)) throw new TypeError('invalid decision');
  return v as Decision;
}

function assertNum(v: unknown, name = 'value'): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`${name} must be a number`);
  return v;
}

function assertRect(v: unknown): CropRect {
  const r = (v ?? {}) as Record<string, unknown>;
  return { x: assertNum(r.x, 'x'), y: assertNum(r.y, 'y'), width: assertNum(r.width, 'width'), height: assertNum(r.height, 'height') };
}

function assertTagInput(v: unknown): TagInput {
  const o = (v ?? {}) as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === 'string' ? x : '');
  return { label: str(o.label), shortcut: str(o.shortcut), folder: str(o.folder) };
}

function optionalId(v: unknown): number | null {
  return v === null || v === undefined ? null : assertInt(v);
}

export function registerIpc(): void {
  ipcMain.handle(IPC.sessionGet, () => getSession());
  ipcMain.handle(IPC.sessionUpdateSettings, (_e, patch: unknown) => {
    const next = updateSettings((patch ?? {}) as Partial<SessionSettings>);
    applyThemeSetting(next.theme);
    return next;
  });
  ipcMain.handle(IPC.sessionSetLastFile, (_e, id: unknown) => setLastFile(optionalId(id)));

  ipcMain.handle(IPC.tagsList, () => listTags());
  ipcMain.handle(IPC.tagsCreate, (_e, input: unknown) => createTag(assertTagInput(input)));
  ipcMain.handle(IPC.tagsUpdate, (_e, id: unknown, input: unknown) => updateTag(assertInt(id), assertTagInput(input)));
  ipcMain.handle(IPC.tagsUsage, (_e, id: unknown) => tagUsage(assertInt(id)));
  ipcMain.handle(IPC.tagsRemove, (_e, id: unknown) => {
    const n = deleteTag(assertInt(id));
    scanner.emit(); // scores and seeker colours change
    return n;
  });
  ipcMain.handle(IPC.tagsPickFolder, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const opts: Electron.OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'] };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0];
  });
  ipcMain.handle(IPC.ocrCatalog, () => ocrCatalog());
  ipcMain.handle(IPC.ocrDownload, (_e, code: unknown) => downloadLanguage(assertString(code, 'code')));
  ipcMain.handle(IPC.ocrCancelDownload, (_e, code: unknown) => cancelDownload(assertString(code, 'code')));
  ipcMain.handle(IPC.ocrRemove, (_e, code: unknown) => removeLanguage(assertString(code, 'code')));
  ipcMain.handle(IPC.reviewDecide, (_e, id: unknown, decision: unknown, tagId: unknown) => {
    const file = decide(assertInt(id), assertDecision(decision), optionalId(tagId));
    scanner.emit(true); // scores changed
    return file;
  });
  ipcMain.handle(IPC.reviewUndo, () => {
    const res = undo();
    scanner.emit(true);
    return res;
  });
  ipcMain.handle(IPC.reviewNextUndecided, (_e, after: unknown) => nextUndecided(optionalId(after)));
  ipcMain.handle(IPC.reviewUndecidedCount, () => undecidedCount());

  ipcMain.on(IPC.themeIsDarkSync, (e) => {
    e.returnValue = isDark();
  });

  ipcMain.handle(IPC.rootsList, () => listRoots());
  ipcMain.handle(IPC.rootsAdd, (_e, p: unknown) => {
    const res = addRoot(assertString(p, 'path'));
    if (res.kind === 'added') void scanner.scanRoot(res.root.id);
    return res;
  });
  ipcMain.handle(IPC.rootsDecisionCount, (_e, id: unknown) => countDecisions(assertInt(id)));
  ipcMain.handle(IPC.rootsRemove, (_e, id: unknown) => {
    const res = removeRoot(assertInt(id));
    scanner.emit();
    return res;
  });
  ipcMain.handle(IPC.rootsPickFolder, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const opts: Electron.OpenDialogOptions = { properties: ['openDirectory'] };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0];
  });

  ipcMain.handle(IPC.rootsScores, () => scoresByRoot());

  ipcMain.handle(IPC.filesCount, () => countFiles());
  ipcMain.handle(IPC.filesList, (_e, offset: unknown, limit: unknown) =>
    listFiles(assertInt(offset, 'offset'), Math.min(assertInt(limit, 'limit'), MAX_PAGE)),
  );
  ipcMain.handle(IPC.filesGet, (_e, id: unknown) => getFile(assertInt(id)));
  ipcMain.handle(IPC.filesIndexOf, (_e, id: unknown) => indexOfFile(assertInt(id)));

  ipcMain.handle(IPC.scanStatus, () => scanner.status());
  ipcMain.handle(IPC.scanRescanFolderOf, (_e, id: unknown) =>
    scanner.rescanFolderOf(assertInt(id)),
  );
  ipcMain.handle(IPC.scanRescanAll, () => scanner.scanAll());

  // ---- media / viewers ----
  ipcMain.handle(IPC.mediaInfo, (_e, id: unknown) => mediaInfo(assertInt(id)));
  ipcMain.handle(IPC.mediaPreview, (_e, id: unknown) => preparePreview(assertInt(id)));
  ipcMain.handle(IPC.mediaCancel, (_e, id: unknown) => cancelPreview(assertInt(id)));
  ipcMain.handle(IPC.mediaText, (_e, id: unknown) => textPreview(assertInt(id)));
  ipcMain.handle(IPC.mediaFrames, (_e, id: unknown, count: unknown) => videoFrames(assertInt(id), assertInt(count, 'count')));
  ipcMain.handle(IPC.mediaCopyName, (_e, id: unknown, kind: unknown) => {
    if (kind !== 'crop' && kind !== 'trim') throw new TypeError('invalid kind');
    return copyName(assertInt(id), kind as CopyKind);
  });
  ipcMain.handle(IPC.mediaCrop, (_e, id: unknown, rect: unknown, name: unknown) =>
    cropCopy(assertInt(id), assertRect(rect), assertString(name, 'name')),
  );
  ipcMain.handle(IPC.mediaTrim, (_e, id: unknown, start: unknown, end: unknown, name: unknown) =>
    trimCopy(assertInt(id), assertNum(start), assertNum(end), assertString(name, 'name')),
  );
  ipcMain.handle(IPC.ocrLanguages, () => ocrLanguages());
  ipcMain.handle(IPC.ocrRecognize, (_e, id: unknown, lang: unknown) => recognize(assertInt(id), assertString(lang, 'lang')));

  // ---- shell: only files in the session, by id ----
  ipcMain.handle(IPC.shellOpenFile, (_e, id: unknown) => {
    const f = getFile(assertInt(id));
    return f ? shell.openPath(f.path) : 'File is no longer in the session';
  });
  ipcMain.handle(IPC.shellShowFile, (_e, id: unknown) => {
    const f = getFile(assertInt(id));
    if (f) shell.showItemInFolder(f.path);
  });
  ipcMain.handle(IPC.shellShowSibling, (_e, id: unknown, name: unknown) => {
    const f = getFile(assertInt(id));
    const n = path.basename(assertString(name, 'name'));
    if (f) shell.showItemInFolder(path.join(path.dirname(f.path), n));
  });
  ipcMain.handle(IPC.shellCopyText, (_e, text: unknown) => {
    if (typeof text === 'string') clipboard.writeText(text);
  });
  ipcMain.handle(IPC.shellOpenTagFolder, async (_e, id: unknown) => {
    const f = getFile(assertInt(id));
    const tag = f?.tagId != null ? listTags().find((t) => t.id === f.tagId) : undefined;
    if (tag && path.isAbsolute(tag.folder)) await shell.openPath(tag.folder);
  });
  ipcMain.handle(IPC.thumbsCacheInfo, () => thumbCacheInfo());
  ipcMain.handle(IPC.thumbsClearCache, () => clearThumbCache());

  // ---- end of review ----
  ipcMain.handle(IPC.summaryTotals, () => summaryTotals());
  ipcMain.handle(IPC.summaryList, (_e, group: unknown, offset: unknown, limit: unknown) => {
    if (!['delete', 'tagged', 'keep', 'skipped'].includes(group as string)) throw new TypeError('invalid group');
    return summaryList(group as SummaryGroup, assertInt(offset, 'offset'), Math.min(assertInt(limit, 'limit'), MAX_PAGE));
  });
  ipcMain.handle(IPC.summaryTagGroups, () => tagGroups());
  ipcMain.handle(IPC.summaryUnmark, (_e, id: unknown) => {
    unmark(assertInt(id));
    scanner.emit();
  });
  ipcMain.handle(IPC.actionsTrash, () => trashTbd());
  ipcMain.handle(IPC.actionsPlanMove, () => planMove());
  ipcMain.handle(IPC.actionsMove, (_e, choices: unknown) => {
    const out: Record<number, ClashChoice> = {};
    for (const [k, v] of Object.entries((choices ?? {}) as Record<string, unknown>)) {
      if (v === 'keep-both' || v === 'skip') out[assertInt(Number(k))] = v;
    }
    return moveTagged(out);
  });

  scanner.onStatus((status) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IPC.scanStatusEvent, status);
    }
  });
}
