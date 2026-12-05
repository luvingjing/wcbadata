-- WCBA player-to-team membership scoped to a season.
-- Keep players.current_team_id as the shared current-profile field; historical
-- roster membership belongs here and must not overwrite that shared field.
CREATE TABLE IF NOT EXISTS player_team_seasons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id INTEGER NOT NULL,
  player_id INTEGER NOT NULL,
  team_id INTEGER NOT NULL,
  official_player_id TEXT,
  jersey_number TEXT,
  source TEXT NOT NULL DEFAULT 'wcba',
  raw_json TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (season_id) REFERENCES seasons(id) ON DELETE CASCADE,
  FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE,
  FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE RESTRICT,
  UNIQUE (season_id, player_id)
);

CREATE INDEX IF NOT EXISTS idx_player_team_seasons_season_team
  ON player_team_seasons(season_id, team_id);

CREATE INDEX IF NOT EXISTS idx_player_team_seasons_player
  ON player_team_seasons(player_id);

CREATE INDEX IF NOT EXISTS idx_player_team_seasons_official
  ON player_team_seasons(official_player_id);
