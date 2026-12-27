CREATE TABLE folders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
-- Null is the library itself. Deleting a folder puts its files back there.
ALTER TABLE files ADD COLUMN folder_id TEXT REFERENCES folders (id) ON DELETE SET NULL;
ALTER TABLE uploads ADD COLUMN folder_id TEXT REFERENCES folders (id) ON DELETE SET NULL;
CREATE INDEX files_folder ON files (folder_id, created_at DESC, id DESC);

-- A public page. It shows exactly what `share_items` lists, and what is in the listed folders at the time.
CREATE TABLE shares (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE share_items (
  share_id TEXT NOT NULL REFERENCES shares (id) ON DELETE CASCADE,
  file_id TEXT REFERENCES files (id) ON DELETE CASCADE,
  folder_id TEXT REFERENCES folders (id) ON DELETE CASCADE,
  CHECK ((file_id IS NULL) <> (folder_id IS NULL)),
  UNIQUE (share_id, file_id),
  UNIQUE (share_id, folder_id)
);
CREATE INDEX share_items_file ON share_items (file_id);
CREATE INDEX share_items_folder ON share_items (folder_id);
