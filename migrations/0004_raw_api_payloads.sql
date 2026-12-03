ALTER TABLE raw_api_snapshots ADD COLUMN raw_json TEXT;
CREATE INDEX IF NOT EXISTS idx_raw_snapshots_hash ON raw_api_snapshots(response_sha256);
