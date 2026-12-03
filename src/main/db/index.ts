import Database from 'better-sqlite3';
import path from 'node:path';

export type DB = Database.Database;

let db: DB | null = null;

// Each entry migrates from schema version (index) to (index + 1).
const MIGRATIONS: string[] = [
  `
  CREATE TABLE roots (
    id        INTEGER PRIMARY KEY,
    path      TEXT    NOT NULL UNIQUE,
    position  INTEGER NOT NULL
  );

  CREATE TABLE tags (
    id        INTEGER PRIMARY KEY,
    label     TEXT NOT NULL,
    shortcut  TEXT NOT NULL,
    folder    TEXT NOT NULL
  );
  CREATE UNIQUE INDEX tags_shortcut ON tags (lower(shortcut));

  CREATE TABLE files (
    id           INTEGER PRIMARY KEY,
    root_id      INTEGER NOT NULL REFERENCES roots(id) ON DELETE CASCADE,
    path         TEXT    NOT NULL UNIQUE,
    order_index  REAL    NOT NULL,
    size         INTEGER NOT NULL,
    mtime        INTEGER NOT NULL,
    status       TEXT    NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'delete', 'keep', 'later')),
    tag_id       INTEGER REFERENCES tags(id) ON DELETE SET NULL
  );
  CREATE INDEX files_root_order ON files (root_id, order_index);
  CREATE INDEX files_status ON files (status);

  CREATE TABLE session (
    id            INTEGER PRIMARY KEY CHECK (id = 1),
    settings      TEXT    NOT NULL DEFAULT '{}',
    onboarded     INTEGER NOT NULL DEFAULT 0,
    last_file_id  INTEGER REFERENCES files(id) ON DELETE SET NULL
  );
  INSERT INTO session (id) VALUES (1);

  CREATE TABLE history (
    id           INTEGER PRIMARY KEY,
    file_id      INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    prev_status  TEXT    NOT NULL,
    prev_tag_id  INTEGER,
    created_at   INTEGER NOT NULL
  );

  CREATE TABLE thumbnails (
    key         TEXT PRIMARY KEY,
    file        TEXT NOT NULL,
    created_at  INTEGER NOT NULL
  );
  `,
  // v2: entry kind (symlinks / shortcuts are listed, never followed).
  `
  ALTER TABLE files ADD COLUMN kind TEXT NOT NULL DEFAULT 'file'
    CHECK (kind IN ('file', 'symlink', 'shortcut'));
  `,
];

function migrate(conn: DB): void {
  const current = conn.pragma('user_version', { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    conn.transaction(() => {
      conn.exec(MIGRATIONS[v]);
      conn.pragma(`user_version = ${v + 1}`);
    })();
  }
}

export function openDb(userDataDir: string): DB {
  if (db) return db;
  const conn = new Database(path.join(userDataDir, 'danshari.db'));
  conn.pragma('journal_mode = WAL');
  conn.pragma('foreign_keys = ON');
  migrate(conn);
  db = conn;
  return conn;
}

export function getDb(): DB {
  if (!db) throw new Error('Database not opened');
  return db;
}

export function closeDb(): void {
  db?.close();
  db = null;
}
