-- Shared throttle state for all WCBA official API requests across Pages Function invocations.
CREATE TABLE IF NOT EXISTS wcba_request_control (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  next_request_at INTEGER NOT NULL DEFAULT 0,
  paused_until INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  requests_in_window INTEGER NOT NULL DEFAULT 0,
  window_started_at INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO wcba_request_control(id,next_request_at,paused_until,consecutive_failures)
VALUES(1,0,0,0);
