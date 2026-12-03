import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type DanshariApi, type ScanStatus } from './shared/types';

const api: DanshariApi = {
  session: {
    get: () => ipcRenderer.invoke(IPC.sessionGet),
    updateSettings: (patch) => ipcRenderer.invoke(IPC.sessionUpdateSettings, patch),
  },
  roots: {
    list: () => ipcRenderer.invoke(IPC.rootsList),
    add: (p) => ipcRenderer.invoke(IPC.rootsAdd, p),
    decisionCount: (id) => ipcRenderer.invoke(IPC.rootsDecisionCount, id),
    remove: (id) => ipcRenderer.invoke(IPC.rootsRemove, id),
    pickFolder: () => ipcRenderer.invoke(IPC.rootsPickFolder),
  },
  files: {
    count: () => ipcRenderer.invoke(IPC.filesCount),
    list: (offset, limit) => ipcRenderer.invoke(IPC.filesList, offset, limit),
    get: (id) => ipcRenderer.invoke(IPC.filesGet, id),
    indexOf: (id) => ipcRenderer.invoke(IPC.filesIndexOf, id),
  },
  scan: {
    status: () => ipcRenderer.invoke(IPC.scanStatus),
    rescanFolderOf: (id) => ipcRenderer.invoke(IPC.scanRescanFolderOf, id),
    rescanAll: () => ipcRenderer.invoke(IPC.scanRescanAll),
    onStatus: (cb) => {
      const handler = (_e: Electron.IpcRendererEvent, s: ScanStatus) => cb(s);
      ipcRenderer.on(IPC.scanStatusEvent, handler);
      return () => ipcRenderer.removeListener(IPC.scanStatusEvent, handler);
    },
  },
};

contextBridge.exposeInMainWorld('danshari', api);
