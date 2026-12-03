# Danshari
Electron Forge (webpack-typescript) desktop app. Already scaffolded — never re-scaffold.

## Source of truth
- Full spec: `docs/SPEC.md` — read the relevant section before each stage.
- Design: `docs/design/` (theme, icons, mockups). Use as-is.

## Commands
- Dev: `npm start`
- Build: `npm run make`
- Typecheck: `npx tsc --noEmit` — run before every commit.

## Hard rules
- Never permanently delete. Only shell.trashItem.
- Never overwrite a file. Ever.
- All fs access in main process via IPC. contextIsolation on, nodeIntegration off.
- better-sqlite3, sharp, ffmpeg: externals, not bundled.

## Workflow
- One delivery stage per session (see SPEC.md DELIVERY). Commit at end of stage.
- Layout: src/main (db, scan, review, media, actions, ipc), src/preload,
  src/renderer (views, viewers, seeker, theme), src/shared (types).