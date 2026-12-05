-- A WCBA matchId can be shared by multiple games in a round.
-- gameId is the per-game identity; preserve matchId as non-unique source metadata.
-- Rebuild the parent and dependent tables together so all match detail rows survive.
PRAGMA defer_foreign_keys = ON;

ALTER TABLE match_period_scores RENAME TO match_period_scores_legacy;
ALTER TABLE team_match_stats RENAME TO team_match_stats_legacy;
ALTER TABLE player_match_stats RENAME TO player_match_stats_legacy;
ALTER TABLE match_score_events RENAME TO match_score_events_legacy;
ALTER TABLE matches RENAME TO matches_legacy;

CREATE TABLE matches (
  id INTEGER PRIMARY KEY,
  official_match_id TEXT,
  official_game_id TEXT UNIQUE,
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
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  round_label TEXT,
  source_updated_at TEXT
);

INSERT INTO matches(
  id,official_match_id,official_game_id,season_id,phase_id,round_id,
  match_date,status,home_team_id,away_team_id,home_score,away_score,
  venue,updated_at,round_label,source_updated_at
)
SELECT
  id,official_match_id,official_game_id,season_id,phase_id,round_id,
  match_date,status,home_team_id,away_team_id,home_score,away_score,
  venue,updated_at,round_label,source_updated_at
FROM matches_legacy;

CREATE TABLE match_period_scores (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  home_score INTEGER,
  away_score INTEGER,
  PRIMARY KEY (match_id, period)
);
INSERT INTO match_period_scores(match_id,period,home_score,away_score)
SELECT match_id,period,home_score,away_score FROM match_period_scores_legacy;

CREATE TABLE team_match_stats (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  team_id INTEGER NOT NULL REFERENCES teams(id),
  stats_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (match_id, team_id)
);
INSERT INTO team_match_stats(match_id,team_id,stats_json,updated_at)
SELECT match_id,team_id,stats_json,updated_at FROM team_match_stats_legacy;

CREATE TABLE player_match_stats (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id),
  team_id INTEGER REFERENCES teams(id),
  stats_json TEXT NOT NULL DEFAULT '{}',
  source_status TEXT NOT NULL DEFAULT 'unverified',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (match_id, player_id)
);
INSERT INTO player_match_stats(match_id,player_id,team_id,stats_json,source_status,updated_at)
SELECT match_id,player_id,team_id,stats_json,source_status,updated_at FROM player_match_stats_legacy;

CREATE TABLE match_score_events (
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  event_index INTEGER NOT NULL,
  lead_score REAL,
  event_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (match_id, event_index)
);
INSERT INTO match_score_events(match_id,event_index,lead_score,event_json)
SELECT match_id,event_index,lead_score,event_json FROM match_score_events_legacy;

DROP TABLE match_period_scores_legacy;
DROP TABLE team_match_stats_legacy;
DROP TABLE player_match_stats_legacy;
DROP TABLE match_score_events_legacy;
DROP TABLE matches_legacy;

CREATE INDEX idx_matches_season_date ON matches(season_id, match_date);
CREATE INDEX idx_matches_home_team ON matches(season_id, home_team_id);
CREATE INDEX idx_matches_away_team ON matches(season_id, away_team_id);
CREATE INDEX idx_matches_season_date_label ON matches(season_id, match_date, round_label);
CREATE INDEX idx_matches_official_match_id ON matches(official_match_id);
CREATE INDEX idx_match_score_events_match ON match_score_events(match_id, event_index);
