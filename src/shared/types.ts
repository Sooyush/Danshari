// Types shared by main, preload and renderer.

export type FileStatus = 'pending' | 'delete' | 'keep' | 'later';

/** What the arrow keys record (Left / Right / Up). */
export type Decision = 'delete' | 'keep' | 'later';

export type UndoResult =
  | { kind: 'undone'; file: FileEntry; remaining: number }
  /** 5 steps already undone. */
  | { kind: 'limit' }
  | { kind: 'empty' };

/** How an entry is listed. Links are never followed. */
export type FileKind = 'file' | 'symlink' | 'shortcut';

export interface FileEntry {
  id: number;
  rootId: number;
  path: string;
  name: string;
  size: number;
  /** Modified time, ms since epoch (integer). */
  mtime: number;
  status: FileStatus;
  tagId: number | null;
  kind: FileKind;
}

export interface ScanStatus {
  /** True while any scan is running: counter shows "x / ?". */
  scanning: boolean;
  /** Files currently in the session. */
  total: number;
}

export type ThemeSetting = 'system' | 'light' | 'dark';

export interface SessionSettings {
  theme: ThemeSetting;
}

export interface SessionState {
  settings: SessionSettings;
  /** False until the first root has ever been added (Start screen shown). */
  onboarded: boolean;
  lastFileId: number | null;
}

export interface Root {
  id: number;
  path: string;
  position: number;
}

export interface Tag {
  id: number;
  label: string;
  shortcut: string;
  folder: string;
}

export type AddRootResult =
  | { kind: 'added'; root: Root; replaced: Root[] }
  | { kind: 'nested'; path: string; parent: Root }
  | { kind: 'duplicate'; existing: Root }
  | { kind: 'invalid'; reason: string };

/** Review score: OK = kept (plain or tagged), TBD = to delete, PR = pending + later. */
export interface Score {
  total: number;
  ok: number;
  tbd: number;
  pr: number;
}

export interface RootScore extends Score {
  rootId: number;
}

export interface RemoveRootResult {
  removed: boolean;
  decisionsLost: number;
}

/** API exposed on window.danshari by the preload script. */
export interface DanshariApi {
  app: {
    platform: NodeJS.Platform;
  };
  theme: {
    /** Effective theme right now (sync, for first paint). */
    isDark(): boolean;
    onChange(cb: (dark: boolean) => void): () => void;
  };
  paths: {
    /** Absolute path of a dropped File. */
    forFile(file: File): string;
  };
  session: {
    get(): Promise<SessionState>;
    updateSettings(patch: Partial<SessionSettings>): Promise<SessionSettings>;
    /** Remember the current file so the review resumes there. */
    setLastFile(fileId: number | null): Promise<void>;
  };
  tags: {
    list(): Promise<Tag[]>;
  };
  review: {
    decide(fileId: number, decision: Decision, tagId: number | null): Promise<FileEntry | null>;
    undo(): Promise<UndoResult>;
    /** First Pending/Later file after this one in review order; null = from the start. */
    nextUndecided(afterFileId: number | null): Promise<FileEntry | null>;
    undecidedCount(): Promise<number>;
  };
  roots: {
    list(): Promise<Root[]>;
    add(path: string): Promise<AddRootResult>;
    /** Number of decisions that removing this root would discard. */
    decisionCount(id: number): Promise<number>;
    remove(id: number): Promise<RemoveRootResult>;
    pickFolder(): Promise<string | null>;
    scores(): Promise<RootScore[]>;
  };
  files: {
    count(): Promise<number>;
    /** Files in review order (roots in order added, then recursion order). */
    list(offset: number, limit: number): Promise<FileEntry[]>;
    get(id: number): Promise<FileEntry | null>;
    /** 0-based position in review order, or -1. */
    indexOf(id: number): Promise<number>;
  };
  scan: {
    status(): Promise<ScanStatus>;
    /** Rescan the folder containing this file, and its subfolders. */
    rescanFolderOf(fileId: number): Promise<void>;
    rescanAll(): Promise<void>;
    /** Fires on scan progress and whenever the file list changes. */
    onStatus(cb: (s: ScanStatus) => void): () => void;
  };
}

export const IPC = {
  sessionGet: 'session:get',
  sessionUpdateSettings: 'session:updateSettings',
  rootsList: 'roots:list',
  rootsAdd: 'roots:add',
  rootsDecisionCount: 'roots:decisionCount',
  rootsRemove: 'roots:remove',
  rootsPickFolder: 'roots:pickFolder',
  rootsScores: 'roots:scores',
  sessionSetLastFile: 'session:setLastFile',
  tagsList: 'tags:list',
  reviewDecide: 'review:decide',
  reviewUndo: 'review:undo',
  reviewNextUndecided: 'review:nextUndecided',
  reviewUndecidedCount: 'review:undecidedCount',
  themeIsDarkSync: 'theme:isDarkSync',
  /** main to renderer event */
  themeChanged: 'theme:changed',
  filesCount: 'files:count',
  filesList: 'files:list',
  filesGet: 'files:get',
  filesIndexOf: 'files:indexOf',
  scanStatus: 'scan:status',
  scanRescanFolderOf: 'scan:rescanFolderOf',
  scanRescanAll: 'scan:rescanAll',
  /** main to renderer event */
  scanStatusEvent: 'scan:statusEvent',
} as const;
