PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS seasons (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  competition_id TEXT,
  official_season_id TEXT,
  start_date TEXT,
  end_date TEXT,
  is_current INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(competition_id, official_season_id)
);

CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY,
  official_team_id TEXT UNIQUE,
  name TEXT NOT NULL,
  short_name TEXT,
  city TEXT,
  logo_key TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS players (
  id INTEGER PRIMARY KEY,
  official_player_id TEXT UNIQUE,
  name TEXT NOT NULL,
  jersey_number TEXT,
  position TEXT,
  height_cm REAL,
  weight_kg REAL,
  birthday TEXT,
  nationality TEXT,
  photo_key TEXT,
  current_team_id INTEGER REFERENCES teams(id),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS team_seasons (
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  team_id INTEGER NOT NULL REFERENCES teams(id),
  PRIMARY KEY (season_id, team_id)
);

CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY,
  official_match_id TEXT UNIQUE,
  official_game_id TEXT,
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  phase_id TEXT,
  round_id TEXT,
  match_date TEXT,
  status TEXT,
  home_team_id INTEGER REFERENCES teams(id),
  away_team_id INTEGER REFERENCES teams(id),
  home_score INTEGER,
  away_score INTEGER,
  venue TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS match_period_scores (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  home_score INTEGER,
  away_score INTEGER,
  PRIMARY KEY (match_id, period)
);

CREATE TABLE IF NOT EXISTS team_match_stats (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  team_id INTEGER NOT NULL REFERENCES teams(id),
  stats_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (match_id, team_id)
);

CREATE TABLE IF NOT EXISTS player_match_stats (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id),
  team_id INTEGER REFERENCES teams(id),
  stats_json TEXT NOT NULL DEFAULT '{}',
  source_status TEXT NOT NULL DEFAULT 'unverified',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (match_id, player_id)
);

CREATE TABLE IF NOT EXISTS player_season_stats (
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  player_id INTEGER NOT NULL REFERENCES players(id),
  team_id INTEGER REFERENCES teams(id),
  phase_id TEXT,
  count_type TEXT NOT NULL DEFAULT 'average',
  stats_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (season_id, player_id, phase_id, count_type)
);

CREATE TABLE IF NOT EXISTS player_split_stats (
  id INTEGER PRIMARY KEY,
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  player_id INTEGER NOT NULL REFERENCES players(id),
  split_type TEXT NOT NULL,
  split_value TEXT NOT NULL,
  count_type TEXT,
  stats_json TEXT NOT NULL DEFAULT '{}',
  UNIQUE(season_id, player_id, split_type, split_value, count_type)
);

CREATE TABLE IF NOT EXISTS team_standings (
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  phase_id TEXT,
  team_id INTEGER NOT NULL REFERENCES teams(id),
  rank INTEGER,
  wins INTEGER,
  losses INTEGER,
  stats_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (season_id, phase_id, team_id)
);

CREATE TABLE IF NOT EXISTS player_rankings (
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  phase_id TEXT,
  category TEXT NOT NULL,
  player_id INTEGER NOT NULL REFERENCES players(id),
  rank INTEGER,
  value REAL,
  stats_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (season_id, phase_id, category, player_id)
);

CREATE TABLE IF NOT EXISTS data_sources (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'pending',
  notes TEXT,
  checked_at TEXT
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY,
  source_name TEXT NOT NULL,
  season_id INTEGER REFERENCES seasons(id),
  status TEXT NOT NULL,
  records_read INTEGER NOT NULL DEFAULT 0,
  records_written INTEGER NOT NULL DEFAULT 0,
  message TEXT,
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_matches_season_date ON matches(season_id, match_date);
CREATE INDEX IF NOT EXISTS idx_matches_home_team ON matches(season_id, home_team_id);
CREATE INDEX IF NOT EXISTS idx_matches_away_team ON matches(season_id, away_team_id);
CREATE INDEX IF NOT EXISTS idx_player_season_stats_player ON player_season_stats(season_id, player_id);
CREATE INDEX IF NOT EXISTS idx_player_rankings_category ON player_rankings(season_id, category, rank);
CREATE INDEX IF NOT EXISTS idx_players_name ON players(name);
CREATE INDEX IF NOT EXISTS idx_sync_runs_season ON sync_runs(season_id, started_at);
