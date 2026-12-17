-- Migration: character change history / backups.
-- Every save snapshots the previous version, and every delete snapshots the final version, so owners
-- can view, restore, or download earlier versions and recover deleted characters.
-- Additive only (new table + indexes). Apply:
--   npx wrangler d1 migrations apply 5etools-characters --remote

CREATE TABLE IF NOT EXISTS character_versions (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	character_id TEXT NOT NULL,
	user_id INTEGER NOT NULL,
	character_name TEXT NOT NULL,
	character_level INTEGER,
	character_class TEXT,
	character_data TEXT NOT NULL,
	reason TEXT NOT NULL DEFAULT 'update', -- 'update' (state before a save) | 'delete' (state before deletion)
	version_updated_at TEXT, -- updated_at of the snapshotted version
	created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_character_versions_char ON character_versions (character_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_character_versions_user ON character_versions (user_id, reason);
