// Types shared by main, preload and renderer.

export type FileStatus = 'pending' | 'delete' | 'keep' | 'later';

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
  | { kind: 'nested'; parent: Root }
  | { kind: 'duplicate'; existing: Root }
  | { kind: 'invalid'; reason: string };

export interface RemoveRootResult {
  removed: boolean;
  decisionsLost: number;
}

/** API exposed on window.danshari by the preload script. */
export interface DanshariApi {
  session: {
    get(): Promise<SessionState>;
    updateSettings(patch: Partial<SessionSettings>): Promise<SessionSettings>;
  };
  roots: {
    list(): Promise<Root[]>;
    add(path: string): Promise<AddRootResult>;
    /** Number of decisions that removing this root would discard. */
    decisionCount(id: number): Promise<number>;
    remove(id: number): Promise<RemoveRootResult>;
    pickFolder(): Promise<string | null>;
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
} as const;
