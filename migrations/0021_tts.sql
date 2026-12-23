CREATE TABLE tts_services (
  id TEXT PRIMARY KEY,
  revision TEXT NOT NULL,
  name TEXT NOT NULL,
  provider TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  model TEXT NOT NULL,
  voice TEXT NOT NULL,
  models TEXT NOT NULL,
  voices TEXT NOT NULL,
  languages TEXT NOT NULL,
  capabilities TEXT NOT NULL,
  secret TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  tested_at INTEGER
);

CREATE TABLE tts_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  active_id TEXT REFERENCES tts_services(id),
  enabled INTEGER NOT NULL DEFAULT 0,
  daily_request_limit INTEGER NOT NULL DEFAULT 200,
  daily_char_limit INTEGER NOT NULL DEFAULT 100000
);

INSERT INTO tts_settings (id, active_id, enabled, daily_request_limit, daily_char_limit)
VALUES (1, NULL, 0, 200, 100000);

CREATE TABLE tts_usage (
  request_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  characters INTEGER NOT NULL,
  response_format TEXT NOT NULL,
  duration_ms INTEGER,
  cache_hit INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  estimated_cost REAL,
  estimated INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX tts_usage_user_time ON tts_usage (user_id, created_at);
CREATE INDEX tts_usage_status ON tts_usage (status, updated_at);
