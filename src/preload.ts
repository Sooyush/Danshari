import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { MEDIA_SCHEME } from './shared/media';
import { IPC, type ActionProgress, type DanshariApi, type MediaProgress, type OcrDownloadEvent, type ScanStatus } from './shared/types';

const api: DanshariApi = {
  app: {
    platform: process.platform,
  },
  theme: {
    isDark: () => ipcRenderer.sendSync(IPC.themeIsDarkSync) as boolean,
    onChange: (cb) => {
      const handler = (_e: Electron.IpcRendererEvent, dark: boolean) => cb(dark);
      ipcRenderer.on(IPC.themeChanged, handler);
      return () => ipcRenderer.removeListener(IPC.themeChanged, handler);
    },
  },
  paths: {
    forFile: (file) => webUtils.getPathForFile(file),
  },
  session: {
    get: () => ipcRenderer.invoke(IPC.sessionGet),
    updateSettings: (patch) => ipcRenderer.invoke(IPC.sessionUpdateSettings, patch),
    setLastFile: (id) => ipcRenderer.invoke(IPC.sessionSetLastFile, id),
  },
  tags: {
    list: () => ipcRenderer.invoke(IPC.tagsList),
    create: (input) => ipcRenderer.invoke(IPC.tagsCreate, input),
    update: (id, input) => ipcRenderer.invoke(IPC.tagsUpdate, id, input),
    usage: (id) => ipcRenderer.invoke(IPC.tagsUsage, id),
    remove: (id) => ipcRenderer.invoke(IPC.tagsRemove, id),
    pickFolder: () => ipcRenderer.invoke(IPC.tagsPickFolder),
  },
  review: {
    decide: (id, decision, tagId) => ipcRenderer.invoke(IPC.reviewDecide, id, decision, tagId),
    undo: () => ipcRenderer.invoke(IPC.reviewUndo),
    nextUndecided: (after) => ipcRenderer.invoke(IPC.reviewNextUndecided, after),
    undecidedCount: () => ipcRenderer.invoke(IPC.reviewUndecidedCount),
  },
  roots: {
    list: () => ipcRenderer.invoke(IPC.rootsList),
    add: (p) => ipcRenderer.invoke(IPC.rootsAdd, p),
    decisionCount: (id) => ipcRenderer.invoke(IPC.rootsDecisionCount, id),
    remove: (id) => ipcRenderer.invoke(IPC.rootsRemove, id),
    pickFolder: () => ipcRenderer.invoke(IPC.rootsPickFolder),
    scores: () => ipcRenderer.invoke(IPC.rootsScores),
  },
  files: {
    count: () => ipcRenderer.invoke(IPC.filesCount),
    list: (offset, limit) => ipcRenderer.invoke(IPC.filesList, offset, limit),
    get: (id) => ipcRenderer.invoke(IPC.filesGet, id),
    indexOf: (id) => ipcRenderer.invoke(IPC.filesIndexOf, id),
  },
  media: {
    info: (id) => ipcRenderer.invoke(IPC.mediaInfo, id),
    url: (id) => `${MEDIA_SCHEME}://f/${id}`,
    preview: (id) => ipcRenderer.invoke(IPC.mediaPreview, id),
    cancel: (id) => ipcRenderer.invoke(IPC.mediaCancel, id),
    text: (id) => ipcRenderer.invoke(IPC.mediaText, id),
    frames: (id, count) => ipcRenderer.invoke(IPC.mediaFrames, id, count),
    copyName: (id, kind) => ipcRenderer.invoke(IPC.mediaCopyName, id, kind),
    crop: (id, rect, name) => ipcRenderer.invoke(IPC.mediaCrop, id, rect, name),
    trim: (id, start, end, name) => ipcRenderer.invoke(IPC.mediaTrim, id, start, end, name),
    onProgress: (cb) => {
      const handler = (_e: Electron.IpcRendererEvent, p: MediaProgress) => cb(p);
      ipcRenderer.on(IPC.mediaProgress, handler);
      return () => ipcRenderer.removeListener(IPC.mediaProgress, handler);
    },
  },
  ocr: {
    languages: () => ipcRenderer.invoke(IPC.ocrLanguages),
    catalog: () => ipcRenderer.invoke(IPC.ocrCatalog),
    download: (code) => ipcRenderer.invoke(IPC.ocrDownload, code),
    cancelDownload: (code) => ipcRenderer.invoke(IPC.ocrCancelDownload, code),
    remove: (code) => ipcRenderer.invoke(IPC.ocrRemove, code),
    onDownload: (cb) => {
      const handler = (_e: Electron.IpcRendererEvent, ev: OcrDownloadEvent) => cb(ev);
      ipcRenderer.on(IPC.ocrDownloadEvent, handler);
      return () => ipcRenderer.removeListener(IPC.ocrDownloadEvent, handler);
    },
    recognize: (id, lang) => ipcRenderer.invoke(IPC.ocrRecognize, id, lang),
  },
  shell: {
    openFile: (id) => ipcRenderer.invoke(IPC.shellOpenFile, id),
    showFile: (id) => ipcRenderer.invoke(IPC.shellShowFile, id),
    showSibling: (id, name) => ipcRenderer.invoke(IPC.shellShowSibling, id, name),
    copyText: (text) => ipcRenderer.invoke(IPC.shellCopyText, text),
    openTagFolder: (id) => ipcRenderer.invoke(IPC.shellOpenTagFolder, id),
  },
  summary: {
    totals: () => ipcRenderer.invoke(IPC.summaryTotals),
    list: (group, offset, limit) => ipcRenderer.invoke(IPC.summaryList, group, offset, limit),
    tagGroups: () => ipcRenderer.invoke(IPC.summaryTagGroups),
    unmark: (id) => ipcRenderer.invoke(IPC.summaryUnmark, id),
  },
  actions: {
    trash: () => ipcRenderer.invoke(IPC.actionsTrash),
    planMove: () => ipcRenderer.invoke(IPC.actionsPlanMove),
    move: (choices) => ipcRenderer.invoke(IPC.actionsMove, choices),
    onProgress: (cb) => {
      const handler = (_e: Electron.IpcRendererEvent, p: ActionProgress) => cb(p);
      ipcRenderer.on(IPC.actionsProgress, handler);
      return () => ipcRenderer.removeListener(IPC.actionsProgress, handler);
    },
  },
  thumbs: {
    cacheInfo: () => ipcRenderer.invoke(IPC.thumbsCacheInfo),
    clearCache: () => ipcRenderer.invoke(IPC.thumbsClearCache),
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
