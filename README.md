# Danshari 断捨離

**Declutter your digital life, one file at a time.**

*Danshari* is the Japanese art of decluttering, built from three characters:

- **断 Dan** (refuse): stop letting clutter in
- **捨 Sha** (discard): let go of what you don't need
- **離 Ri** (separate): free yourself from attachment to things

Danshari brings that philosophy to your PC. It's a keyboard-driven file cleaner
for Windows and macOS, inspired by swipe-to-clean phone apps like Sponge, but
built for your whole computer, not just your photo gallery. Point it at your
messy folders and decide the fate of each file with a single keystroke.

| Key | Action |
|-----|--------|
| ← | **Sha**: let it go (mark for delete) |
| → | Keep it, then press a tag key to give it a home |
| ↑ | Not ready to decide? Skip for later |
| Ctrl/Cmd + Z | Undo |

## Why Danshari?

- **Nothing happens until you say so.** Reviewing only records your decisions.
  Files are moved or deleted only when you confirm at the end, and deletes go
  to the Recycle Bin / Trash, never permanently.
- **Never overwrites.** Name clashes are shown to you file by file, with
  "keep both" or "skip".
- **Everything gets a home.** Create tags like `Work`, `Family` or `Receipts`,
  give each one a shortcut key and a target folder, and Danshari files
  everything away in one go.
- **Declutter at your own pace.** Progress is saved, so a 10,000-file cleanup
  can happen over a week of coffee breaks.
- **Look before you let go.** Preview images, text and video in place. Pull
  text out of screenshots with OCR, crop images, or trim videos (both are
  saved as copies; originals stay untouched).
- **100% offline.** No account, no cloud, no telemetry. Your files never leave
  your machine. (The only network use is optional: extra OCR languages,
  downloaded once from Settings when you ask for them.)

## Works great with

Run a duplicate finder like [Krokiet / Czkawka](https://github.com/qarmin/czkawka)
first to clear out exact copies, then use Danshari for everything that needs a
human decision.

## Run it

You need [Node.js](https://nodejs.org/) 22.13 or newer (developed on 24) and npm.

```sh
npm install     # also fetches the FFmpeg binary and sharp's prebuilt libvips
npm start       # dev build with hot reload
```

On first launch, drop folders onto the window (or use **Add folder**), then
press **Begin review**.

## Build installers

```sh
npm run make
```

Output goes to `out/make/`:

| Platform | Output |
|----------|--------|
| Windows | Squirrel installer (`.exe`) |
| macOS | `.zip` of `Danshari.app` |
| Linux | `.deb` and `.rpm` |

Build on the platform you're targeting: the native modules (better-sqlite3,
sharp) and the FFmpeg binary are platform-specific. `npm run package` builds
the app folder without an installer.

After changing `assets/icons/icon-*.svg`, regenerate `.ico` / `.icns` / `.png`
with `npm run icons`.

## Develop

| Command | What it does |
|---------|--------------|
| `npm start` | Run in development |
| `npm run typecheck` | `tsc --noEmit`; run before every commit |
| `npm run lint` | oxlint + oxfmt check |
| `npm run lint:fix` | Fix lint and formatting |

Layout:

```
src/main        main process: db (SQLite), scan, review, media (thumbnails,
                previews, OCR, crop/trim), actions (trash, move), ipc
src/preload.ts  the only bridge to the renderer (window.danshari)
src/renderer    views, viewers, seeker bar, theme
src/shared      types and rules used by both sides
assets          icons, bundled English OCR data, hidden-file knowledge base
docs/SPEC.md    full behaviour spec
```

Ground rules the code follows:

- **No permanent deletes.** Everything that leaves goes through
  `shell.trashItem`.
- **No overwrites.** New files are written with exclusive flags (`wx`,
  `COPYFILE_EXCL`, `ffmpeg -n`); moves check the target first.
- **Renderer is sandboxed.** contextIsolation on, nodeIntegration off; all
  file access is in the main process, over IPC.
- **Native code is not bundled.** better-sqlite3, sharp, FFmpeg and
  tesseract.js are webpack externals, copied into the package at build time.

Where data lives:

- Database, thumbnail cache and downloaded OCR languages: the app's user data
  folder (`%APPDATA%\Danshari` on Windows, `~/Library/Application Support/Danshari`
  on macOS).
- Converted previews and work files: `danshari-previews` and `danshari-work`
  in the system temp folder.

## License

MIT. Bundled FFmpeg binaries are licensed under the GPL; see
[THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES).
