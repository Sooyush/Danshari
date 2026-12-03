import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type DanshariApi } from './shared/types';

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
};

contextBridge.exposeInMainWorld('danshari', api);
