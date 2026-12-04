CREATE TABLE IF NOT EXISTS wcba_collection_logs (
  id INTEGER PRIMARY KEY,
  run_id INTEGER,
  season_id INTEGER,
  stage TEXT NOT NULL,
  endpoint_key TEXT,
  label TEXT,
  player_external_id TEXT,
  request_params TEXT NOT NULL DEFAULT '{}',
  http_status INTEGER,
  api_status TEXT,
  snapshot_id INTEGER,
  outcome TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_wcba_collection_logs_run ON wcba_collection_logs(run_id,id);
CREATE INDEX IF NOT EXISTS idx_wcba_collection_logs_season ON wcba_collection_logs(season_id,id);
CREATE INDEX IF NOT EXISTS idx_wcba_collection_logs_outcome ON wcba_collection_logs(outcome,id);
