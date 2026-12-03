-- Human-managed display round. Official API round_id remains optional technical metadata.
ALTER TABLE matches ADD COLUMN round_label TEXT;
CREATE INDEX IF NOT EXISTS idx_matches_season_date_label ON matches(season_id, match_date, round_label);
