CREATE TABLE files (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  type TEXT NOT NULL,
  size INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  thumb TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX files_newest ON files (created_at DESC, id DESC);

-- Large files on their way through R2. The row moves to `files` once Bunny has the bytes.
CREATE TABLE uploads (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  type TEXT NOT NULL,
  size INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  thumb TEXT,
  created_at INTEGER NOT NULL,
  r2_upload_id TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'copying', 'failed'))
);

CREATE TABLE credentials (
  id TEXT PRIMARY KEY,
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL,
  transports TEXT NOT NULL,
  label TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER NOT NULL
);

-- Tokens and codes are stored only as SHA-256 hashes.
CREATE TABLE sessions (
  hash TEXT PRIMARY KEY,
  credential_id TEXT NOT NULL REFERENCES credentials (id) ON DELETE CASCADE,
  -- The sign-in challenge that made this session: unique, so none can be replayed.
  challenge TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_credential ON sessions (credential_id);

CREATE TABLE invites (
  hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
