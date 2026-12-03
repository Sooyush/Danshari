import { BrowserWindow, nativeTheme } from 'electron';
import { IPC, type ThemeSetting } from '../shared/types';

export const TITLE_BAR_HEIGHT = 38;

// Title bar overlay (Windows) uses --win-bg and --text-2 from the theme tokens.
const BAR = {
  light: { color: '#F1EFE8', symbolColor: '#5F5E5A' },
  dark: { color: '#2C2C2A', symbolColor: '#B4B2A9' },
};

export function isDark(): boolean {
  return nativeTheme.shouldUseDarkColors;
}

export function windowColors(): { color: string; symbolColor: string } {
  return isDark() ? BAR.dark : BAR.light;
}

function broadcast(): void {
  const dark = isDark();
  for (const win of BrowserWindow.getAllWindows()) {
    win.setBackgroundColor(windowColors().color);
    if (process.platform !== 'darwin') {
      win.setTitleBarOverlay({ ...windowColors(), height: TITLE_BAR_HEIGHT });
    }
    win.webContents.send(IPC.themeChanged, dark);
  }
}

/** Appearance setting → nativeTheme; System follows the OS. */
export function applyThemeSetting(setting: ThemeSetting): void {
  nativeTheme.themeSource = setting;
  broadcast();
}

export function initTheme(setting: ThemeSetting): void {
  nativeTheme.themeSource = setting;
  nativeTheme.on('updated', broadcast);
}
