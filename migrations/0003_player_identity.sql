-- Player identity, bilingual profile, and manual duplicate review.
ALTER TABLE players ADD COLUMN name_zh TEXT;
ALTER TABLE players ADD COLUMN name_latin TEXT;
ALTER TABLE players ADD COLUMN profile_status TEXT NOT NULL DEFAULT 'incomplete';
CREATE INDEX IF NOT EXISTS idx_players_birthday ON players(birthday);
CREATE INDEX IF NOT EXISTS idx_players_name_latin ON players(name_latin);

CREATE TABLE IF NOT EXISTS player_external_ids (
  id INTEGER PRIMARY KEY,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  first_seen TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(source, external_id),
  UNIQUE(player_id, source, external_id)
);
CREATE INDEX IF NOT EXISTS idx_player_external_ids_player ON player_external_ids(player_id);

CREATE TABLE IF NOT EXISTS player_identity_reviews (
  id INTEGER PRIMARY KEY,
  player_a_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  player_b_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  match_reasons TEXT NOT NULL DEFAULT '[]',
  risk_level TEXT NOT NULL DEFAULT 'possible',
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_at TEXT,
  review_note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK(player_a_id < player_b_id),
  UNIQUE(player_a_id, player_b_id)
);
CREATE INDEX IF NOT EXISTS idx_player_identity_reviews_status ON player_identity_reviews(status, risk_level);

ALTER TABLE players ADD COLUMN merged_into_player_id INTEGER REFERENCES players(id);
ALTER TABLE players ADD COLUMN identity_status TEXT NOT NULL DEFAULT 'active';
CREATE INDEX IF NOT EXISTS idx_players_identity_status ON players(identity_status);
