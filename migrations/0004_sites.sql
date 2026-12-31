-- Websites. Publishing uploads every file under a new version, then switches the site to it at once.
CREATE TABLE sites (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  -- The version being served. Null until the first one is complete.
  version TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE site_versions (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE INDEX site_versions_site ON site_versions (site_id);
-- Stored under their number, so a path may hold any character.
CREATE TABLE site_files (
  version_id TEXT NOT NULL REFERENCES site_versions (id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  number INTEGER NOT NULL,
  size INTEGER NOT NULL,
  PRIMARY KEY (version_id, path)
) WITHOUT ROWID;
