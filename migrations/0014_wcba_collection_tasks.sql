CREATE TABLE IF NOT EXISTS wcba_collection_tasks (
  run_id INTEGER PRIMARY KEY REFERENCES sync_runs(id) ON DELETE CASCADE,
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  official_season_id TEXT NOT NULL,
  season_name TEXT NOT NULL,
  phase_id TEXT NOT NULL DEFAULT '',
  player_ids_json TEXT NOT NULL DEFAULT '[]',
  next_offset INTEGER NOT NULL DEFAULT 0,
  total_players INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'queued',
  last_error TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_wcba_collection_tasks_status ON wcba_collection_tasks(status, updated_at);
