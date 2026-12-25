-- ZAPTV D1 Schema (Cloudflare Free Tier SQLite)

CREATE TABLE IF NOT EXISTS official_channels (
  channel_number INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS official_videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_number INTEGER NOT NULL,
  youtube_video_id TEXT NOT NULL,
  source_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  duration INTEGER NOT NULL,
  aspect_ratio REAL NOT NULL DEFAULT 1.778,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(channel_number, youtube_video_id),
  FOREIGN KEY (channel_number) REFERENCES official_channels(channel_number) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_official_videos_ch ON official_videos(channel_number, enabled);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  handle TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS invite_codes (
  code TEXT PRIMARY KEY,
  created_by TEXT,
  used_by TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  used_at INTEGER
);

CREATE TABLE IF NOT EXISTS user_channels (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  channel_number INTEGER NOT NULL,
  name TEXT NOT NULL,
  gradient TEXT NOT NULL DEFAULT 'linear-gradient(135deg, #111827 0%, #374151 100%)',
  aspect_ratio REAL NOT NULL DEFAULT 1.778,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_channels_user ON user_channels(user_id, channel_number);

CREATE TABLE IF NOT EXISTS channel_sources (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  youtube_channel_id TEXT NOT NULL,
  title TEXT NOT NULL,
  handle TEXT NOT NULL DEFAULT '',
  thumbnail_url TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(channel_id, youtube_channel_id),
  FOREIGN KEY (channel_id) REFERENCES user_channels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS channel_videos (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  youtube_video_id TEXT NOT NULL,
  source_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  duration INTEGER NOT NULL DEFAULT 600,
  aspect_ratio REAL NOT NULL DEFAULT 1.778,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(channel_id, youtube_video_id),
  FOREIGN KEY (channel_id) REFERENCES user_channels(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_channel_videos_ch ON channel_videos(channel_id);

CREATE TABLE IF NOT EXISTS sync_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
