-- Migration: passkey-only authentication; remove passwords and the legacy `sources` system.
--
-- BEFORE APPLYING TO PRODUCTION, back up:
--   npx wrangler d1 export 5etools-characters --remote --output=backup-before-passkeys.sql
-- NOTE: `d1 export` output is NOT directly restorable (it creates `characters` before the `users`
-- table it references). Prefer D1 Time Travel, which restores to any point in the last 30 days:
--   npx wrangler d1 time-travel restore 5etools-characters --timestamp=<ISO time before migrating>
--
-- Apply:
--   npx wrangler d1 migrations apply 5etools-characters --remote
--
-- Effects:
--   * users: password_hash/salt dropped, dummy emails cleared, username made
--     case-insensitively unique, random WebAuthn user handle added
--   * characters: rebuilt without the FOREIGN KEY to `sources` (users without a sources row
--     could not save); timestamps normalised to ISO-8601 UTC; updated_at trigger removed
--     (the worker sets updated_at itself and returns the stored value)
--   * sources table + legacy views/triggers dropped
--   * all existing (password-created) sessions revoked
--   * new tables: passkey_credentials, auth_challenges, account_setup_codes

-- Table rebuilds drop+rename tables that are referenced by foreign keys; defer FK checks to commit.
PRAGMA defer_foreign_keys = true;

-- ---------------------------------------------------------------- legacy views & triggers
DROP VIEW IF EXISTS source_stats;
DROP VIEW IF EXISTS character_list;
DROP VIEW IF EXISTS user_stats;
DROP TRIGGER IF EXISTS update_sources_timestamp;
DROP TRIGGER IF EXISTS update_characters_timestamp;
DROP TRIGGER IF EXISTS update_users_timestamp;
DROP TRIGGER IF EXISTS cleanup_expired_sessions;

-- ---------------------------------------------------------------- sessions: full cut-off
DELETE FROM user_sessions;

-- ---------------------------------------------------------------- characters (drop FK to sources)
CREATE TABLE characters_new (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	character_id TEXT NOT NULL UNIQUE,
	user_id INTEGER REFERENCES users (id),
	source_name TEXT NOT NULL, -- owner's username (kept for 5etools `source` compatibility)
	character_name TEXT NOT NULL,
	character_data TEXT NOT NULL,
	character_level INTEGER DEFAULT 1,
	character_race TEXT,
	character_background TEXT,
	character_class TEXT,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO characters_new (
	id, character_id, user_id, source_name, character_name, character_data,
	character_level, character_race, character_background, character_class, created_at, updated_at
)
SELECT
	id, character_id, user_id, source_name, character_name, character_data,
	character_level, character_race, character_background, character_class,
	COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', created_at), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
FROM characters;

DROP TABLE characters;
ALTER TABLE characters_new RENAME TO characters;

CREATE INDEX idx_characters_source ON characters (source_name);
CREATE INDEX idx_characters_name ON characters (character_name);
CREATE INDEX idx_characters_updated ON characters (updated_at);
CREATE INDEX idx_characters_user ON characters (user_id);

DROP TABLE IF EXISTS sources;

-- ---------------------------------------------------------------- users (remove passwords)
-- Altered in place: D1 rejects DROP TABLE on `users` while other tables reference it.
ALTER TABLE users DROP COLUMN password_hash;
ALTER TABLE users DROP COLUMN salt;
-- email was always a dummy "<name>@example.com"; the column has a UNIQUE constraint so it can't be
-- dropped in place — clear it instead (no longer read or written).
UPDATE users SET email = NULL;
-- Random opaque WebAuthn user handle (ALTER can't add UNIQUE; enforced by the index below)
ALTER TABLE users ADD COLUMN webauthn_user_id TEXT;
UPDATE users SET webauthn_user_id = lower(hex(randomblob(32)));
CREATE UNIQUE INDEX idx_users_webauthn_user_id ON users (webauthn_user_id);
-- Usernames are compared case-insensitively by the client; prevent "sam" vs "Sam" lookalikes
CREATE UNIQUE INDEX idx_users_username_nocase ON users (username COLLATE NOCASE);

-- ---------------------------------------------------------------- passkeys
CREATE TABLE passkey_credentials (
	id TEXT PRIMARY KEY, -- credential ID (base64url)
	user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	public_key TEXT NOT NULL, -- COSE public key (base64url)
	counter INTEGER NOT NULL DEFAULT 0,
	transports TEXT, -- JSON array
	device_type TEXT, -- "singleDevice" | "multiDevice"
	backed_up INTEGER NOT NULL DEFAULT 0,
	name TEXT,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	last_used_at TEXT
);
CREATE INDEX idx_passkey_user ON passkey_credentials (user_id);

-- Short-lived WebAuthn challenges (single use)
CREATE TABLE auth_challenges (
	id TEXT PRIMARY KEY,
	challenge TEXT NOT NULL,
	purpose TEXT NOT NULL, -- "register" | "login" | "add" | "setup"
	user_id INTEGER,
	username TEXT, -- requested username (register)
	user_handle TEXT, -- WebAuthn user handle issued with the options (register)
	setup_code_hash TEXT,
	expires_at TEXT NOT NULL
);
CREATE INDEX idx_auth_challenges_expires ON auth_challenges (expires_at);

-- Admin-issued, single-use links to attach a passkey to an existing account (conversion/recovery)
CREATE TABLE account_setup_codes (
	code_hash TEXT PRIMARY KEY, -- SHA-256 of the code; the code itself is never stored
	user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	expires_at TEXT NOT NULL,
	used_at TEXT,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
