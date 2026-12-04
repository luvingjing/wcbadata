CREATE TABLE IF NOT EXISTS wcba_collection_tasks (
  id TEXT PRIMARY KEY,
  run_id INTEGER NOT NULL,
  season_id TEXT NOT NULL,
  phase_id TEXT NOT NULL DEFAULT '',
  player_ids_json TEXT NOT NULL,
  schedule_games_json TEXT NOT NULL DEFAULT '[]',
  next_match_offset INTEGER NOT NULL DEFAULT 0,
  total_matches INTEGER NOT NULL DEFAULT 0,
  matches_completed INTEGER NOT NULL DEFAULT 0,
  failed_matches INTEGER NOT NULL DEFAULT 0,
  current_match_attempts INTEGER NOT NULL DEFAULT 0,
  next_offset INTEGER NOT NULL DEFAULT 0,
  total_players INTEGER NOT NULL DEFAULT 0,
  profiles_completed INTEGER NOT NULL DEFAULT 0,
  profiles_upserted INTEGER NOT NULL DEFAULT 0,
  statistics_completed INTEGER NOT NULL DEFAULT 0,
  stats_rows_written INTEGER NOT NULL DEFAULT 0,
  snapshots_saved INTEGER NOT NULL DEFAULT 0,
  snapshots_reused INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  failed_players INTEGER NOT NULL DEFAULT 0,
  current_player_attempts INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'running',
  lease_until INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  initial_warning TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_wcba_collection_tasks_status
  ON wcba_collection_tasks(status, updated_at);

-- Only one WCBA season collection may be active at a time.
CREATE UNIQUE INDEX IF NOT EXISTS ux_wcba_collection_tasks_single_active
  ON wcba_collection_tasks((1))
  WHERE status IN ('initializing', 'running', 'paused', 'matches');
