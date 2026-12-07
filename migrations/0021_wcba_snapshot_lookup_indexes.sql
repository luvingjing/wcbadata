-- Accelerate the hot snapshot lookups used by resumable player and match collectors.
-- Endpoint prefixes are anchored in code so SQLite can use the left-most index column.
CREATE INDEX IF NOT EXISTS idx_raw_snapshots_endpoint_params_status_id
  ON raw_api_snapshots(endpoint COLLATE NOCASE, request_params, parse_status, id DESC);

CREATE INDEX IF NOT EXISTS idx_raw_snapshots_endpoint_params_hash
  ON raw_api_snapshots(endpoint COLLATE NOCASE, request_params, response_sha256);
