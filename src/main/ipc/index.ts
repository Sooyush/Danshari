import { BrowserWindow, dialog, ipcMain } from 'electron';
import { IPC, type Decision, type SessionSettings } from '../../shared/types';
import { getSession, setLastFile, updateSettings } from '../db/session';
import { decide, listTags, nextUndecided, undecidedCount, undo } from '../review';
import { addRoot, countDecisions, listRoots, removeRoot } from '../db/roots';
import { countFiles, getFile, indexOfFile, listFiles, scoresByRoot } from '../db/files';
import { applyThemeSetting, isDark } from '../theme';
import { scanner } from '../scan';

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

  scanner.onStatus((status) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IPC.scanStatusEvent, status);
    }
  });
}
