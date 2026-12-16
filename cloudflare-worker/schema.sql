-- D1 schema for 5etools-characters, exported from production (2026-12-16).
-- Recreate a local dev database with:
--   npx wrangler d1 execute 5etools-characters --local --file=schema.sql

CREATE TABLE sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT sources_name_unique UNIQUE (name)
);
CREATE TABLE characters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    character_id TEXT NOT NULL UNIQUE, -- The user-facing character ID (name-source format)
    source_name TEXT NOT NULL,
    character_name TEXT NOT NULL,
    character_data TEXT NOT NULL, -- JSON blob of the full character data
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, user_id INTEGER REFERENCES users(id), character_level INTEGER DEFAULT 1, character_race TEXT, character_background TEXT, character_class TEXT,
    FOREIGN KEY (source_name) REFERENCES sources (name) ON DELETE CASCADE,
    CONSTRAINT characters_id_unique UNIQUE (character_id)
);
CREATE TABLE character_sync_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    character_id TEXT NOT NULL,
    event_type TEXT NOT NULL, -- 'created', 'updated', 'deleted'
    user_id TEXT, -- WebSocket user ID if available
    sync_data TEXT, -- JSON data for the sync event
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER update_sources_timestamp
    AFTER UPDATE ON sources
BEGIN
    UPDATE sources SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;
CREATE TRIGGER update_characters_timestamp
    AFTER UPDATE ON characters
BEGIN
    UPDATE characters SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;
CREATE VIEW character_list AS
SELECT 
    c.character_id,
    c.character_name,
    c.source_name,
    c.created_at,
    c.updated_at,
    LENGTH(c.character_data) as data_size
FROM characters c
ORDER BY c.updated_at DESC;
CREATE VIEW source_stats AS
SELECT 
    s.name as source_name,
    s.created_at as source_created,
    COUNT(c.id) as character_count,
    MAX(c.updated_at) as last_character_update
FROM sources s
LEFT JOIN characters c ON s.name = c.source_name
GROUP BY s.name, s.created_at
ORDER BY character_count DESC;
CREATE INDEX idx_characters_source ON characters (source_name);
CREATE INDEX idx_characters_name ON characters (character_name);
CREATE INDEX idx_characters_updated ON characters (updated_at);
CREATE INDEX idx_sync_character ON character_sync_events (character_id);
CREATE INDEX idx_sync_created ON character_sync_events (created_at);
CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    email TEXT UNIQUE,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_login DATETIME,
    CONSTRAINT users_username_unique UNIQUE (username)
);
CREATE TABLE user_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    session_token TEXT NOT NULL UNIQUE,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT sessions_token_unique UNIQUE (session_token)
);
CREATE TRIGGER update_users_timestamp
    AFTER UPDATE ON users
BEGIN
    UPDATE users SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;
CREATE TRIGGER cleanup_expired_sessions
    AFTER INSERT ON user_sessions
BEGIN
    DELETE FROM user_sessions WHERE expires_at < CURRENT_TIMESTAMP;
END;
CREATE VIEW user_stats AS
SELECT 
    u.username,
    u.created_at as user_created,
    u.last_login,
    COUNT(c.id) as character_count,
    MAX(c.updated_at) as last_character_update
FROM users u
LEFT JOIN characters c ON u.id = c.user_id
GROUP BY u.id, u.username, u.created_at, u.last_login
ORDER BY character_count DESC;
