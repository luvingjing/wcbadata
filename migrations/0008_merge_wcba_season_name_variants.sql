-- Consolidate duplicate WCBA season rows under one canonical row per season name,
-- preferring the official competition_id=56 identity and preserving child data.
CREATE TABLE IF NOT EXISTS _season_merge_map (
  old_id INTEGER PRIMARY KEY,
  keep_id INTEGER NOT NULL
);

INSERT OR REPLACE INTO _season_merge_map(old_id, keep_id)
SELECT duplicate.id, canonical.id
FROM seasons duplicate
JOIN seasons canonical
  ON canonical.id = (
    SELECT candidate.id
    FROM seasons candidate
    WHERE TRIM(REPLACE(candidate.name, '赛季', '')) = TRIM(REPLACE(duplicate.name, '赛季', ''))
      AND candidate.official_season_id = duplicate.official_season_id
      AND candidate.competition_id IN ('wcba','56')
    ORDER BY
      CASE WHEN candidate.competition_id = '56'
             AND candidate.official_season_id = '2286' THEN 0 ELSE 1 END,
      candidate.id ASC
    LIMIT 1
  )
WHERE duplicate.competition_id IN ('wcba','56')
  AND duplicate.name <> ''
  AND duplicate.id <> canonical.id;

INSERT OR IGNORE INTO team_seasons(season_id, team_id)
SELECT map.keep_id, child.team_id
FROM team_seasons child JOIN _season_merge_map map ON map.old_id = child.season_id;

INSERT INTO player_season_stats(season_id, player_id, team_id, phase_id, count_type, stats_json, updated_at)
SELECT map.keep_id, child.player_id, child.team_id, child.phase_id, child.count_type, child.stats_json, child.updated_at
FROM player_season_stats child JOIN _season_merge_map map ON map.old_id = child.season_id
WHERE 1
ON CONFLICT(season_id, player_id, phase_id, count_type) DO UPDATE SET
  team_id = COALESCE(excluded.team_id, player_season_stats.team_id),
  stats_json = json_patch(player_season_stats.stats_json, excluded.stats_json),
  updated_at = MAX(player_season_stats.updated_at, excluded.updated_at);

INSERT INTO player_split_stats(season_id, player_id, split_type, split_value, count_type, stats_json)
SELECT map.keep_id, child.player_id, child.split_type, child.split_value, child.count_type, child.stats_json
FROM player_split_stats child JOIN _season_merge_map map ON map.old_id = child.season_id
WHERE 1
ON CONFLICT(season_id, player_id, split_type, split_value, count_type) DO UPDATE SET
  stats_json = json_patch(player_split_stats.stats_json, excluded.stats_json);

INSERT INTO team_standings(season_id, phase_id, team_id, rank, wins, losses, stats_json, updated_at)
SELECT map.keep_id, child.phase_id, child.team_id, child.rank, child.wins, child.losses, child.stats_json, child.updated_at
FROM team_standings child JOIN _season_merge_map map ON map.old_id = child.season_id
WHERE 1
ON CONFLICT(season_id, phase_id, team_id) DO UPDATE SET
  rank = COALESCE(excluded.rank, team_standings.rank),
  wins = COALESCE(excluded.wins, team_standings.wins),
  losses = COALESCE(excluded.losses, team_standings.losses),
  stats_json = json_patch(team_standings.stats_json, excluded.stats_json),
  updated_at = MAX(team_standings.updated_at, excluded.updated_at);

INSERT INTO player_rankings(season_id, phase_id, category, player_id, rank, value, stats_json, updated_at)
SELECT map.keep_id, child.phase_id, child.category, child.player_id, child.rank, child.value, child.stats_json, child.updated_at
FROM player_rankings child JOIN _season_merge_map map ON map.old_id = child.season_id
WHERE 1
ON CONFLICT(season_id, phase_id, category, player_id) DO UPDATE SET
  rank = COALESCE(excluded.rank, player_rankings.rank),
  value = COALESCE(excluded.value, player_rankings.value),
  stats_json = json_patch(player_rankings.stats_json, excluded.stats_json),
  updated_at = MAX(player_rankings.updated_at, excluded.updated_at);

UPDATE matches SET season_id = (SELECT keep_id FROM _season_merge_map WHERE old_id = matches.season_id)
WHERE season_id IN (SELECT old_id FROM _season_merge_map);
UPDATE sync_runs SET season_id = (SELECT keep_id FROM _season_merge_map WHERE old_id = sync_runs.season_id)
WHERE season_id IN (SELECT old_id FROM _season_merge_map);
UPDATE import_jobs SET season_id = (SELECT keep_id FROM _season_merge_map WHERE old_id = import_jobs.season_id)
WHERE season_id IN (SELECT old_id FROM _season_merge_map);

DELETE FROM team_seasons WHERE season_id IN (SELECT old_id FROM _season_merge_map);
DELETE FROM player_season_stats WHERE season_id IN (SELECT old_id FROM _season_merge_map);
DELETE FROM player_split_stats WHERE season_id IN (SELECT old_id FROM _season_merge_map);
DELETE FROM team_standings WHERE season_id IN (SELECT old_id FROM _season_merge_map);
DELETE FROM player_rankings WHERE season_id IN (SELECT old_id FROM _season_merge_map);
DELETE FROM seasons WHERE id IN (SELECT old_id FROM _season_merge_map);

DROP TABLE _season_merge_map;

-- A WCBA season name may exist only once, even if an older writer uses
-- the legacy competition_id='wcba' instead of the official ID '56'.
CREATE UNIQUE INDEX IF NOT EXISTS uq_wcba_season_name_normalized
ON seasons(TRIM(REPLACE(name, '赛季', '')))
WHERE competition_id IN ('wcba','56');
