import type { SessionSettings, SessionState, ThemeSetting } from '../../shared/types';
import { getDb } from './index';

const DEFAULT_SETTINGS: SessionSettings = { theme: 'system' };
const THEMES: ThemeSetting[] = ['system', 'light', 'dark'];

interface SessionRow {
  settings: string;
  onboarded: number;
  last_file_id: number | null;
}

function parseSettings(raw: string): SessionSettings {
  let parsed: Partial<SessionSettings> = {};
  try {
    parsed = JSON.parse(raw) as Partial<SessionSettings>;
  } catch {
    // Corrupt settings fall back to defaults.
  }
  return {
    theme: THEMES.includes(parsed.theme as ThemeSetting)
      ? (parsed.theme as ThemeSetting)
      : DEFAULT_SETTINGS.theme,
  };
}

export function getSession(): SessionState {
  const row = getDb()
    .prepare('SELECT settings, onboarded, last_file_id FROM session WHERE id = 1')
    .get() as SessionRow;
  return {
    settings: parseSettings(row.settings),
    onboarded: row.onboarded === 1,
    lastFileId: row.last_file_id,
  };
}

export function updateSettings(patch: Partial<SessionSettings>): SessionSettings {
  const next = parseSettings(JSON.stringify({ ...getSession().settings, ...patch }));
  getDb().prepare('UPDATE session SET settings = ? WHERE id = 1').run(JSON.stringify(next));
  return next;
}

export function setOnboarded(): void {
  getDb().prepare('UPDATE session SET onboarded = 1 WHERE id = 1').run();
}

export function setLastFile(fileId: number | null): void {
  getDb().prepare('UPDATE session SET last_file_id = ? WHERE id = 1').run(fileId);
}
