CREATE TABLE IF NOT EXISTS match_score_events (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  event_index INTEGER NOT NULL,
  lead_score REAL,
  event_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (match_id, event_index)
);

CREATE INDEX IF NOT EXISTS idx_match_score_events_match
  ON match_score_events(match_id, event_index);
