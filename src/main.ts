import { app, BrowserWindow } from 'electron';
import started from 'electron-squirrel-startup';
import { closeDb, openDb } from './main/db';
import { getSession } from './main/db/session';
import { registerIpc } from './main/ipc';
import { initThumbnails, registerThumbScheme } from './main/media/thumbs';
import { scanner } from './main/scan';
import { initTheme } from './main/theme';
import { createMainWindow } from './main/window';

declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (started) {
  app.quit();
}

const createWindow = () =>
  createMainWindow(MAIN_WINDOW_WEBPACK_ENTRY, MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY);

registerThumbScheme();

app.whenReady().then(async () => {
  openDb(app.getPath('userData'));
  await initThumbnails();
  initTheme(getSession().settings.theme);
  registerIpc();
  createWindow();
  // Resume: rescan every root in the background (new / removed / changed).
  void scanner.scanAll();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  closeDb();
});
