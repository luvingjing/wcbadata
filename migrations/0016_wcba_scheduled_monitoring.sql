-- Persist scheduled WCBA monitoring runs and detected change events.
CREATE TABLE IF NOT EXISTS wcba_monitor_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_key TEXT NOT NULL UNIQUE,
  season_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT,
  discovered_run_id INTEGER,
  changes_json TEXT NOT NULL DEFAULT '{}',
  tasks_created INTEGER NOT NULL DEFAULT 0,
  request_id TEXT,
  error_message TEXT
);

CREATE TABLE IF NOT EXISTS wcba_monitor_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  monitor_run_id INTEGER NOT NULL,
  season_id INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  entity_key TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_wcba_monitor_runs_season
  ON wcba_monitor_runs(season_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_wcba_monitor_runs_status
  ON wcba_monitor_runs(status, started_at);
CREATE INDEX IF NOT EXISTS idx_wcba_monitor_events_run
  ON wcba_monitor_events(monitor_run_id, id);
CREATE INDEX IF NOT EXISTS idx_wcba_monitor_events_season
  ON wcba_monitor_events(season_id, created_at DESC);
