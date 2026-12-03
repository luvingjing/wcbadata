ALTER TABLE matches ADD COLUMN source_updated_at TEXT;
ALTER TABLE matches ADD COLUMN source_payload_key TEXT;
ALTER TABLE teams ADD COLUMN source_payload_key TEXT;
ALTER TABLE players ADD COLUMN source_payload_key TEXT;
CREATE TABLE IF NOT EXISTS raw_api_snapshots (
 id INTEGER PRIMARY KEY, endpoint TEXT NOT NULL, request_params TEXT NOT NULL DEFAULT '{}',
 object_key TEXT NOT NULL, response_sha256 TEXT, fetched_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 parse_status TEXT NOT NULL DEFAULT 'pending', parse_message TEXT
);
CREATE INDEX IF NOT EXISTS idx_raw_snapshots_endpoint_time ON raw_api_snapshots(endpoint,fetched_at DESC);
CREATE TABLE IF NOT EXISTS import_jobs (
 id INTEGER PRIMARY KEY, season_id INTEGER REFERENCES seasons(id), job_type TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'queued', cursor TEXT, processed INTEGER NOT NULL DEFAULT 0,
 errors INTEGER NOT NULL DEFAULT 0, started_at TEXT, finished_at TEXT, message TEXT
);
CREATE INDEX IF NOT EXISTS idx_import_jobs_status ON import_jobs(status,started_at);
