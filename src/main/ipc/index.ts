import { BrowserWindow, dialog, ipcMain } from 'electron';
import { IPC, type SessionSettings } from '../../shared/types';
import { getSession, updateSettings } from '../db/session';
import { addRoot, countDecisions, listRoots, removeRoot } from '../db/roots';

function assertString(v: unknown, name: string): string {
  if (typeof v !== 'string' || v.length === 0) throw new TypeError(`${name} must be a string`);
  return v;
}

function assertId(v: unknown): number {
  if (!Number.isInteger(v)) throw new TypeError('id must be an integer');
  return v as number;
}

export function registerIpc(): void {
  ipcMain.handle(IPC.sessionGet, () => getSession());
  ipcMain.handle(IPC.sessionUpdateSettings, (_e, patch: unknown) =>
    updateSettings((patch ?? {}) as Partial<SessionSettings>),
  );

  ipcMain.handle(IPC.rootsList, () => listRoots());
  ipcMain.handle(IPC.rootsAdd, (_e, p: unknown) => addRoot(assertString(p, 'path')));
  ipcMain.handle(IPC.rootsDecisionCount, (_e, id: unknown) => countDecisions(assertId(id)));
  ipcMain.handle(IPC.rootsRemove, (_e, id: unknown) => removeRoot(assertId(id)));
  ipcMain.handle(IPC.rootsPickFolder, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const opts: Electron.OpenDialogOptions = { properties: ['openDirectory'] };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0];
  });
}
