# Danshari — build spec (v1.3)

Desktop app for Windows and macOS to review, tag, move and delete files.
The project is already scaffolded with Electron Forge (webpack-typescript template)
in this repo. Do not re-scaffold. App name: Danshari.

## STACK
- Electron + Electron Forge (makers: Windows .exe, macOS .dmg).
- TypeScript. contextIsolation on, nodeIntegration off. All file system access in the
  main process via IPC through a preload script.
- SQLite via better-sqlite3, database in app.getPath('userData').
- OCR: tesseract.js. Crop: cropperjs (UI) + sharp (saving). Video: ffmpeg-static +
  fluent-ffmpeg. Scanning: custom recursive fs.promises.opendir (no dependency), yielding files
  progressively in recursion order.
- HEIC/HEIF and camera RAW previews: prebuilt sharp cannot read these. Try ffmpeg;
  if that fails too, show the can't-decode state (Open file opens it in the default
  app). No dedicated HEIC/RAW decoder.
- Native modules (better-sqlite3, sharp) and the ffmpeg binary must be excluded from
  the webpack bundle and packaged correctly.

## THEME & ICON
- Theme CSS (light/dark tokens) and icon SVGs (light/dark) are supplied separately.
  Use them as-is.
- Theme follows the Appearance setting (System / Light / Dark; default System via
  nativeTheme). The in-app icon switches with the theme.
- Button roles:
  - Primary: main action of a view (Begin/Continue review, Save, Move, Open file).
  - Secondary "open": Open file folder, Current/Target folder, Browse, Download.
  - Destructive: Move to Trash, Delete tag.
- Status is always shown as color + icon (kept, tagged, to be deleted, later;
  pending has no icon).
- Window: custom title bar (macOS titleBarStyle 'hiddenInset', Windows
  titleBarOverlay). Min size 960×640.
- App icon exports from the supplied master: .icns (macOS) and .ico
  (16/24/32/48/256).
- Set theme from main: `nativeTheme.shouldUseDarkColors` → `document.documentElement.dataset.theme`.

## SCREENS
- Start (first launch only): icon, "Choose what to tidy", drop zone + Add folder.
- Folders view (from review title bar): roots in the order added, per-root score +
  progress bar, Add folder, remove, Summary, Begin/Continue review.
  Nested-root rule shown as a dismissible inline notice.
- Review: title bar (icon, current path, scanning indicator, counter, Rescan,
  Folders, Summary, Settings) → score row (current root, All) → viewer + side
  panel → seeker bar → key hints (OS-specific undo key).
- Summary, Settings: see sections below.

## SESSION & ROOTS
- The app has exactly ONE session. It persists and resumes automatically on launch,
  exactly as it was left (straight into review; Start screen only on first launch).
- The user can add or remove root folders at any time (Folders view).
- Roots are kept strictly in the order they were added; no reordering.
- Removing a root discards all decisions for its files (confirm first, showing the
  number of decisions lost). Re-adding it later starts fresh, appended at the end.
- Nested roots: if an added root is inside an existing root, ignore it (with a message).
  If an added root contains existing roots, remove those sub-roots from the list.
- On launch/resume, rescan all roots:
  - New files → inserted at their recursion position as Pending Review.
  - Files no longer on disk → removed from the session.
  - Changed files (size or modified time differs) → reset to Pending Review and
    their tag is cleared.

## SCANNING & ORDER
- Recursion order: depth-first from each root; a folder's own files come before its
  subfolders. Roots in the order they were added.
- Sorting within a folder: natural sort (file2 before file10), case-insensitive.
- Read each folder fully, natural-sort its entries, emit files first, then recurse
  into subfolders.
- Include hidden and system files (see HIDDEN & SYSTEM FILES).
- Symlinks, Windows shortcuts (.lnk) and macOS aliases: never followed. Listed as a
  file and shown with info (type and target path).
- Progressive loading: on "Begin Review", show the first file immediately and keep
  scanning in the background.
- Counter shows "x / ?" while scanning (x = current position), then "x / total" when
  done. Show a visible "scanning…" indicator while the background scan runs.
- Rescan button: rescans only the folder containing the current file (and its
  subfolders), applying the same new/removed/changed rules.

## REVIEW FLOW
- One file at a time in the viewer.
- Keys:
  - Left arrow: mark To Be Deleted, go to next file.
  - Right arrow: keep. Opens tag picker ("Keep as…") listing each tag with its
    shortcut, label and target folder.
    - Tag shortcut → assign tag, next file.
    - Esc → plain keep (no tag), next file.
    - No tags defined → Right arrow = plain keep directly.
  - Up arrow: skip / later.
  - Ctrl+Z (Cmd+Z on Mac): undo last decision.
- Undo:
  - Covers every decision change made in the review, including direct changes made
    while free browsing. (Exceptions: tag deletion and Summary unmark.)
  - Each undo restores the previous status and tag, and jumps to that file.
  - Max 5 undo steps; a 6th shows a message and does nothing.
- One tag per file maximum.
- Free browsing: the user can move to any file via the seeker bar without deciding,
  and can change any file's decision directly.
- End of queue: when the last file is reached, jump back to the first undecided file
  (Pending or Later) in recursion order, and continue through undecided files only.
- No file is moved or deleted during review; decisions are only recorded in the DB.
- "Summary" button is always available and opens the end-of-review screen at any time.
- Notices (toasts in the viewer):
  - Undo: "Undone · <file> back to <status>", with remaining undo steps. Auto-hide ~3 s.
  - Undo limit: "Undo limit reached (5 steps)."
  - End of queue: "End of list. Back to the first undecided file · N left" + Summary
    button. Stays until the next key.

## HIDDEN & SYSTEM FILES
- Shown in the review like any other file, with an info panel (side panel) containing:
  - Recommended action: Keep or Delete.
  - Plain-language explanation for a general user.
  - Technical explanation.
  - Note: "You still decide with the arrow keys."
- Info comes from a bundled JSON knowledge file (name or pattern → technical text,
  plain text, recommendation), e.g. .DS_Store, Thumbs.db, desktop.ini, ._* files.
  Keep it easy to extend.
- Unknown hidden/system files: generic explanation, recommendation Keep.
- The recommendation is display only. The user decides with the normal arrow keys.

## SEEKER BAR
- Horizontal strip of 48×48 thumbnails, one per file, in recursion order.
- Images and videos: real thumbnails (sharp for images, a frame via ffmpeg for video).
- All other files: generic icon labelled with the file extension (e.g. "PDF", "ZIP").
- Each thumbnail shows its status (bar + corner icon). Current file highlighted.
- Must stay fast with tens of thousands of files: virtualize the strip (render only
  visible thumbnails), generate thumbnails lazily, cache them in userData keyed by
  path + size + modified time.
- Click a thumbnail to jump to that file.

## VIEWERS
- Every file: "Open file" (shell.openPath) and "Open file folder"
  (shell.showItemInFolder; reveals the actual containing folder even if deeply
  nested).
- Side panel: file name, detected type, size, dimensions/duration, modified date,
  current status.
- File type detection: by content sniffing (magic bytes / text detection), not by
  extension alone.
- Can't decode (any type): "Can't preview this file", detected type + reason, path,
  Open file + Open file folder. Arrow keys still work.
- Images: all image formats should be viewable. Formats Chromium shows natively are
  displayed directly; others are converted to a preview (sharp, then ffmpeg).
  If a format still can't be decoded (e.g. HEIC/RAW ffmpeg can't read), use the
  can't-decode state; Open file opens it in the default app, like any other type.
  - OCR button: split view (image | text). Text editable/selectable, Copy button,
    language picker. English bundled with the app (works offline). Settings offer
    downloading additional languages. OCR works from the preview, so it is
    available for every viewable image.
  - Crop: only for formats sharp can write (JPEG, PNG, WebP, AVIF, TIFF, GIF),
    checked by detected format. Same extension kept. For all other formats the Crop
    button is disabled and shows "This format (<FMT>) can't be cropped."
  - Crop UI: free / 1:1 / 4:3 / 16:9 presets, orientation swap, rule-of-thirds
    grid, output size readout, target file name shown before saving.
    Saves a new copy next to the original as "<name>_crop.<ext>".
- Video: all video formats should be playable with seek. Formats Chromium can't play
  (e.g. MKV, AVI) are transcoded with ffmpeg to a temporary preview file; a badge
  shows "preview transcoded". If a file can't be decoded, use the can't-decode state.
  - Trim: accurate (re-encode), saves a new copy next to the original as
    "<name>_trim.<ext>". Trim strip with in/out handles and in/out/duration
    readout. Keys (trim mode only): I = set in, O = set out, Space = play/pause.
- Text files (detected by content): show the first 1000 characters only, with the
  detected encoding and "Showing first 1,000 of N characters" + Open file.
- Crop/trim copies: if the target name exists, warn and never overwrite. Dialog offers
  an editable name pre-filled as "<name>_crop (1).<ext>" etc. (incrementing until
  free), "Show existing", Cancel, Save copy. The name is re-checked on save. The new
  file is inserted into the list directly after the original, as Pending Review. On
  the next rescan it is re-sorted into its natural position.

## REVIEW SCORE
- Always visible, per root and overall: "n / total" plus counts:
  - OK = kept (plain or tagged)
  - TBD = to be deleted
  - PR = pending review (pending + later)
- A fully finished folder reads: OK = total, TBD = 0, PR = 0.
- Shown in the review score row and per root in the Folders view.

## END OF REVIEW
- Summary screen: totals (to be deleted + size, tagged + tag count, plain keep,
  skipped/pending split into later + pending), then one section per group with its
  file list (collapsed after the first few rows). "Back to review" button.
- Per-row unmark: resets a listed file to Pending Review (tag cleared). Not
  undoable; not added to undo history. Tooltip: "Can't be undone."
- Two separate actions, each inside its section and confirmed first:
  - Delete: move TBD files to Recycle Bin / Trash (shell.trashItem). Never
    permanently delete. Confirm states count + size and that files can be restored.
  - Move: move each tagged file into its tag's target folder. Create the target
    folder if it does not exist (flagged "new folder" in the tagged section).
- Name clashes during Move: never overwrite, ever. List clashing files, each with
  links to open its current folder and the target folder. Per-file options:
  - Keep both: rename with a number suffix "name (1).ext", incrementing until free
    (resulting name previewed).
  - Skip: leave the file where it is.
  - Bulk toggle "All: Keep both / Skip" sets every row; rows can still be changed
    individually afterwards.
- After a successful move, update the file's path in the DB:
  - Target folder inside a root → the file keeps its tag and status at its new
    position.
  - Target folder outside all roots → the file leaves the session.
- Failures (file in use, no permission, missing): skip that file, continue, and show
  a results screen: moved / skipped by user / failed counts, and a list of failed
  files with reasons. "Copy list" copies the failures (path + reason) as plain text.
- After actions, rescan to confirm (indicator on results screen): deleted files are
  removed from the session; changed files reappear as Pending Review.

## SETTINGS — TAGS
- Table: label, key, target folder, edit, delete. "New tag" opens an inline editor row.
- Fields: label, shortcut, target folder. All three are required; Save stays disabled
  until valid, with inline errors (missing field, shortcut already used by <tag>).
- Shortcut: single letter or digit only, unique, case-insensitive. Active only inside
  the tag picker.
- Target folder: typed path or Browse button (dialog.showOpenDialog).
- Editing a tag's label, shortcut or folder applies to all files with that tag
  automatically (files reference the tag by id only).
- Deleting a tag: not undoable. Confirm states the number of files affected, that
  they become plain keep, that the folder is not touched, and "This can't be
  undone." Files that had it become plain keep (no tag, no move, count as OK).
  Not added to undo history.

## SETTINGS — OCR
- English bundled. Other languages listed with size and state: available (Download),
  downloading (progress + Cancel), installed (Remove). Search field.
- Downloaded languages work offline.

## SETTINGS — THUMBNAILS
- Shows the thumbnail cache size. "Clear thumbnails" (confirmed) moves the cache
  folder to the Trash; thumbnails are made again when shown.

## SETTINGS — APPEARANCE
- Theme: System / Light / Dark (default System). Applies immediately. Persisted in
  session settings.

## DATABASE
- session: single row (settings incl. theme, last position).
- roots: id, path, order.
- files: id, root_id, path, order_index, size, mtime, status
  (pending / delete / keep / later), tag_id (nullable).
- tags: id, label, shortcut, folder.
- history: last 5 decision changes for undo (file id, previous status, previous tag).
- thumbnail cache index (or file-based cache in userData).

## DELIVERY (in order, commit-sized stages)
1. Database layer + single session + roots (add/remove, nested-root rules,
   discard on remove, order added).
2. Scanner: recursion order, natural sort, hidden/system files, symlinks/shortcuts,
   progressive loading, background scan, x/? counter, rescan rules (launch, rescan
   button, after actions).
3. App shell: supplied theme CSS + icons wired in, theme switching, custom title
   bar, .icns/.ico, Start screen, Folders view.
4. Core review loop: keys, decisions, tag picker, 5-step undo with jump-back, free
   browsing, end-of-queue jump to undecided files, notices, Summary button.
5. Seeker bar with thumbnails + review score.
6. Viewers: content sniffing, image (+ preview conversion, HEIC/RAW decode), OCR,
   crop (+ format limit), text, video (+ transcode preview), trim, can't-decode
   state, open file / open folder, hidden/system info panel with bundled JSON.
7. End-of-review: summary (+ per-row unmark), delete to trash, move with folder
   creation and clash handling (+ bulk toggle), path updates, results/failure
   screen (+ Copy list), post-action rescan.
8. Settings: tags (incl. validation, delete → plain keep, not undoable),
   OCR languages, thumbnail cache, Appearance.
9. README with run and build commands.

Keep the code modular per feature:
src/main (db, scan, review, media, actions, ipc), src/preload,
src/renderer (views, viewers, seeker, theme), src/shared (types).