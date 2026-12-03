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

// ---------- media (viewers) ----------

export type MediaCategory =
  | 'image'
  | 'video'
  | 'audio'
  | 'text'
  | 'pdf'
  | 'archive'
  | 'document'
  | 'executable'
  | 'font'
  | 'database'
  | 'binary'
  | 'empty'
  | 'unreadable';

/** What a file is, by content (magic bytes / text detection), not extension. */
export interface Sniffed {
  category: MediaCategory;
  /** Short format name: "JPEG", "MKV", "HEIC", "UTF-8". */
  format: string;
  /** Human label: "JPEG image", "Plain text (UTF-8)". */
  label: string;
  /** Text only: detected encoding. */
  encoding?: string;
}

/** How the viewer can show the file. */
export type Presentation =
  /** Image Chromium shows natively, served as-is. */
  | 'image'
  /** Image converted to a preview first (TIFF, HEIC, RAW…). */
  | 'image-preview'
  /** Video/audio Chromium plays (may still fall back to transcode on error). */
  | 'media'
  /** Video/audio that needs a transcoded preview. */
  | 'media-transcode'
  | 'text'
  | 'none';

export interface MediaInfo {
  fileId: number;
  sniffed: Sniffed;
  presentation: Presentation;
  /** Pixels (images: after EXIF orientation; video: coded size). */
  width?: number;
  height?: number;
  /** Seconds. */
  duration?: number;
  /** Why it can't be shown, when presentation is 'none'. */
  reason?: string;
  /** Crop: only for formats sharp can write; else the format name for the warning. */
  croppable: boolean;
  /** Trim: video only. */
  trimmable: boolean;
  /** Hidden/system file info panel, when it applies. */
  hidden: HiddenInfo | null;
}

export interface HiddenInfo {
  title: string;
  recommendation: 'keep' | 'delete';
  plain: string;
  technical: string;
  /** False for the generic explanation of an unknown hidden file. */
  known: boolean;
}

export type PreviewResult = { ok: true; url: string; transcoded: boolean } | { ok: false; reason: string };

export interface TextPreview {
  text: string;
  encoding: string;
  /** Characters in the whole file. */
  total: number;
}

export interface MediaProgress {
  fileId: number;
  op: 'transcode' | 'trim';
  /** 0..1, or -1 when unknown. */
  ratio: number;
}

/** Crop rectangle as fractions (0..1) of the upright image. */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CopyKind = 'crop' | 'trim';

export interface CopyName {
  /** Default name: "<name>_crop.<ext>". */
  name: string;
  exists: boolean;
  /** First free "<name>_crop (n).<ext>". */
  suggestion: string;
}

export type SaveCopyResult =
  | { kind: 'saved'; file: FileEntry }
  /** Never overwritten: pick another name. */
  | { kind: 'exists'; name: string; suggestion: string }
  | { kind: 'invalid'; reason: string }
  | { kind: 'failed'; reason: string };

export interface OcrLanguage {
  code: string;
  name: string;
}

export type OcrResult = { ok: true; text: string; ms: number } | { ok: false; reason: string };

export interface CacheInfo {
  files: number;
  bytes: number;
}

// ---------- end of review ----------

export interface SummaryTotals {
  delete: { count: number; bytes: number };
  tagged: { count: number; tags: number };
  keep: number;
  later: number;
  pending: number;
}

/** Summary sections; 'skipped' = later + pending. */
export type SummaryGroup = 'delete' | 'tagged' | 'keep' | 'skipped';

export interface TagGroup {
  tag: Tag;
  count: number;
  /** Target folder doesn't exist yet: Move creates it ("new folder"). */
  newFolder: boolean;
}

export interface MoveClash {
  fileId: number;
  name: string;
  path: string;
  targetDir: string;
  tagLabel: string;
  /** "name (1).ext" etc., first free name in the target folder. */
  suggestion: string;
}

export interface MovePlan {
  /** Tagged files that would move (already in their folder: not counted). */
  total: number;
  clashes: MoveClash[];
  newFolders: string[];
}

export type ClashChoice = 'keep-both' | 'skip';

export interface ActionFailure {
  path: string;
  reason: string;
}

export interface ActionResult {
  kind: 'trash' | 'move';
  done: number;
  /** Skipped by the user (move clashes). */
  skipped: number;
  failed: ActionFailure[];
}

export interface ActionProgress {
  kind: 'trash' | 'move';
  done: number;
  total: number;
}

// ---------- settings ----------

export type TagSaveResult =
  | { ok: true; tag: Tag }
  | { ok: false; errors: Partial<Record<'label' | 'shortcut' | 'folder', string>> };

export type OcrLangState = 'bundled' | 'installed' | 'available' | 'downloading';

export interface OcrLangInfo {
  code: string;
  name: string;
  bytes: number;
  state: OcrLangState;
  /** 0..1 while downloading. */
  progress?: number;
}

export interface OcrDownloadEvent {
  code: string;
  state: OcrLangState;
  progress?: number;
  /** Set when a download failed (not when cancelled). */
  error?: string;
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
    create(input: { label: string; shortcut: string; folder: string }): Promise<TagSaveResult>;
    /** Applies to all files with the tag (they reference it by id). */
    update(id: number, input: { label: string; shortcut: string; folder: string }): Promise<TagSaveResult>;
    /** Files with this tag. */
    usage(id: number): Promise<number>;
    /** Files with it become plain keep. Not undoable; not in the undo history. */
    remove(id: number): Promise<number>;
    pickFolder(): Promise<string | null>;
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
  media: {
    info(fileId: number): Promise<MediaInfo | null>;
    /** Original file URL (images shown natively, playable media). */
    url(fileId: number): string;
    /** Converted image preview or transcoded media; may take a while (progress events). */
    preview(fileId: number): Promise<PreviewResult>;
    /** Stop a running transcode for this file (e.g. moved on). */
    cancel(fileId: number): Promise<void>;
    text(fileId: number): Promise<TextPreview | null>;
    /** Small frames along a video, for the trim strip (data URLs). */
    frames(fileId: number, count: number): Promise<string[]>;
    copyName(fileId: number, kind: CopyKind): Promise<CopyName | null>;
    crop(fileId: number, rect: CropRect, name: string): Promise<SaveCopyResult>;
    trim(fileId: number, start: number, end: number, name: string): Promise<SaveCopyResult>;
    onProgress(cb: (p: MediaProgress) => void): () => void;
  };
  ocr: {
    /** Installed languages (for the OCR picker). */
    languages(): Promise<OcrLanguage[]>;
    /** Every language with size and state (Settings). */
    catalog(): Promise<OcrLangInfo[]>;
    download(code: string): Promise<void>;
    cancelDownload(code: string): Promise<void>;
    /** Downloaded language file goes to the Trash. */
    remove(code: string): Promise<void>;
    onDownload(cb: (e: OcrDownloadEvent) => void): () => void;
    recognize(fileId: number, lang: string): Promise<OcrResult>;
  };
  shell: {
    openFile(fileId: number): Promise<string>;
    showFile(fileId: number): Promise<void>;
    /** Reveal a sibling of this file by name (e.g. an existing crop copy). */
    showSibling(fileId: number, name: string): Promise<void>;
    copyText(text: string): Promise<void>;
    /** Open the target folder of this file's tag (Move clash list). */
    openTagFolder(fileId: number): Promise<void>;
  };
  summary: {
    totals(): Promise<SummaryTotals>;
    /** Files of a section in review order. */
    list(group: SummaryGroup, offset: number, limit: number): Promise<FileEntry[]>;
    tagGroups(): Promise<TagGroup[]>;
    /** Back to Pending Review, tag cleared. Not undoable; not in the undo history. */
    unmark(fileId: number): Promise<void>;
  };
  actions: {
    /** Move every To-be-deleted file to the Recycle Bin / Trash. */
    trash(): Promise<ActionResult>;
    planMove(): Promise<MovePlan>;
    /** Choices for clashing files by file id (default: skip). */
    move(choices: Record<number, ClashChoice>): Promise<ActionResult>;
    onProgress(cb: (p: ActionProgress) => void): () => void;
  };
  thumbs: {
    cacheInfo(): Promise<CacheInfo>;
    /** Moves the thumbnail cache folder to the Trash. */
    clearCache(): Promise<CacheInfo>;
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
  tagsCreate: 'tags:create',
  tagsUpdate: 'tags:update',
  tagsUsage: 'tags:usage',
  tagsRemove: 'tags:remove',
  tagsPickFolder: 'tags:pickFolder',
  ocrCatalog: 'ocr:catalog',
  ocrDownload: 'ocr:download',
  ocrCancelDownload: 'ocr:cancelDownload',
  ocrRemove: 'ocr:remove',
  /** main to renderer event */
  ocrDownloadEvent: 'ocr:downloadEvent',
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
  mediaInfo: 'media:info',
  mediaPreview: 'media:preview',
  mediaCancel: 'media:cancel',
  mediaText: 'media:text',
  mediaFrames: 'media:frames',
  mediaCopyName: 'media:copyName',
  mediaCrop: 'media:crop',
  mediaTrim: 'media:trim',
  /** main to renderer event */
  mediaProgress: 'media:progress',
  ocrLanguages: 'ocr:languages',
  ocrRecognize: 'ocr:recognize',
  shellOpenFile: 'shell:openFile',
  shellShowFile: 'shell:showFile',
  shellShowSibling: 'shell:showSibling',
  shellCopyText: 'shell:copyText',
  shellOpenTagFolder: 'shell:openTagFolder',
  thumbsCacheInfo: 'thumbs:cacheInfo',
  thumbsClearCache: 'thumbs:clearCache',
  summaryTotals: 'summary:totals',
  summaryList: 'summary:list',
  summaryTagGroups: 'summary:tagGroups',
  summaryUnmark: 'summary:unmark',
  actionsTrash: 'actions:trash',
  actionsPlanMove: 'actions:planMove',
  actionsMove: 'actions:move',
  /** main to renderer event */
  actionsProgress: 'actions:progress',
} as const;
