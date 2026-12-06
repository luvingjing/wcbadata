-- Per-IP administrator login rate limits, cooldowns, and 30-day audit history.
-- The legacy account-wide lockout columns from migration 0010 are retained but no longer used.
CREATE TABLE IF NOT EXISTS admin_login_ip_state (
  ip_hash TEXT PRIMARY KEY,
  request_1_at INTEGER,
  request_2_at INTEGER,
  request_3_at INTEGER,
  request_4_at INTEGER,
  request_5_at INTEGER,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  cooldown_until INTEGER NOT NULL DEFAULT 0,
  banned_until INTEGER NOT NULL DEFAULT 0,
  decision TEXT NOT NULL DEFAULT 'allowed',
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_admin_login_ip_state_updated
  ON admin_login_ip_state(updated_at);

CREATE TABLE IF NOT EXISTS admin_login_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip_hash TEXT NOT NULL,
  event_type TEXT NOT NULL,
  username_hash TEXT,
  created_at INTEGER NOT NULL,
  detail_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_admin_login_events_created
  ON admin_login_events(created_at);
