-- Add independent task categories and durable diagnostic context without rewriting
-- existing collection rows. Legacy runs are retained as the original combined task.
ALTER TABLE wcba_collection_tasks ADD COLUMN task_type TEXT NOT NULL DEFAULT 'season_full';
ALTER TABLE wcba_collection_tasks ADD COLUMN cursor_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE wcba_collection_tasks ADD COLUMN progress_done INTEGER NOT NULL DEFAULT 0;
ALTER TABLE wcba_collection_tasks ADD COLUMN progress_total INTEGER NOT NULL DEFAULT 0;
ALTER TABLE wcba_collection_tasks ADD COLUMN request_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE wcba_collection_tasks ADD COLUMN success_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE wcba_collection_tasks ADD COLUMN error_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE wcba_collection_tasks ADD COLUMN snapshot_count INTEGER NOT NULL DEFAULT 0;
UPDATE wcba_collection_tasks
SET task_type='season_full',
    progress_done=next_offset,
    progress_total=total_players,
    cursor_json=json_object('next_offset',next_offset,'total_players',total_players);

ALTER TABLE wcba_collection_logs ADD COLUMN task_type TEXT NOT NULL DEFAULT 'season_full';
ALTER TABLE wcba_collection_logs ADD COLUMN request_id TEXT;
ALTER TABLE wcba_collection_logs ADD COLUMN request_url TEXT;
ALTER TABLE wcba_collection_logs ADD COLUMN request_method TEXT NOT NULL DEFAULT 'GET';
ALTER TABLE wcba_collection_logs ADD COLUMN response_bytes INTEGER;
ALTER TABLE wcba_collection_logs ADD COLUMN response_sha256 TEXT;
ALTER TABLE wcba_collection_logs ADD COLUMN error_type TEXT;
ALTER TABLE wcba_collection_logs ADD COLUMN error_message TEXT;
ALTER TABLE wcba_collection_logs ADD COLUMN stack_trace TEXT;
ALTER TABLE wcba_collection_logs ADD COLUMN duration_ms INTEGER;
ALTER TABLE wcba_collection_logs ADD COLUMN attempt_no INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_wcba_collection_tasks_type_status
  ON wcba_collection_tasks(task_type,status,updated_at);
CREATE INDEX IF NOT EXISTS idx_wcba_collection_logs_type_run
  ON wcba_collection_logs(task_type,run_id,id);
CREATE INDEX IF NOT EXISTS idx_wcba_collection_logs_request
  ON wcba_collection_logs(request_id,id);
