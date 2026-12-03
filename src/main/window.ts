import { app, BrowserWindow } from 'electron';
import path from 'node:path';
import { TITLE_BAR_HEIGHT, windowColors } from './theme';

export function createMainWindow(entry: string, preload: string): BrowserWindow {
  const colors = windowColors();
  const isMac = process.platform === 'darwin';

  const win = new BrowserWindow({
    title: 'Danshari',
    width: 1200,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: colors.color,
    ...(isMac
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 13, y: 13 } }
      : {
          titleBarStyle: 'hidden' as const,
          titleBarOverlay: { ...colors, height: TITLE_BAR_HEIGHT },
        }),
    // Packaged builds take the icon from the executable / bundle.
    icon: app.isPackaged ? undefined : path.join(app.getAppPath(), 'assets', 'icons', 'icon.png'),
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      // Dev only: Forge injects the HMR client into the preload, which needs
      // Node's `events`; the sandboxed preload doesn't provide it.
      sandbox: app.isPackaged,
    },
  });

  win.once('ready-to-show', () => win.show());
  win.loadURL(entry);

  if (!app.isPackaged) {
    // Surface renderer errors in the terminal during development.
    win.webContents.on('console-message', (e) => {
      if (e.level === 'warning' || e.level === 'error') {
        console.log(`[renderer:${e.level}] ${e.message} (${e.sourceId}:${e.lineNumber})`);
      }
    });
  }
  return win;
}
