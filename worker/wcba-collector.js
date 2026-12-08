import { normalizeRomanizedName, normalizeForeignChineseName } from "./name-normalizer.js";
import { normalizePosition } from "./position-normalizer.js";
import { probeWcbaEndpoint } from "./wcba-source.js";
import { wcbaHasRecentOrUndatedGame } from "./wcba-time.js";

const SEASON_ID = "2286";
const COMPETITION_ID = "56";
const SCHEDULE_PAGE = "https://www.cba.net.cn/wcbascsg/index.jhtml?competitionId=56&seasonId=2286";
const PLAYER_PAGE = "https://www.cba.net.cn/wcbasjzx/index.jhtml?competitionId=56&seasonId=2286";
const RANK_PAGE = "https://www.cba.net.cn/wcbapxb/index.jhtml?competitionId=56&seasonId=2286";

const asData = (r) => r?.data ?? null;
async function writeWcbaCollectionLog(db,row) {
  const values=[row.runId,row.seasonId,row.stage,row.key,row.label,row.playerExternalId||null,JSON.stringify(row.requestParams||{}),Number.isFinite(row.httpStatus)?row.httpStatus:null,row.apiStatus===undefined||row.apiStatus===null?null:String(row.apiStatus),Number.isFinite(row.snapshotId)?row.snapshotId:null,row.outcome,JSON.stringify(row.detail||{}).slice(0,12000),row.taskType||"season_full",row.requestId||null,row.requestUrl||null,row.requestMethod||"GET",Number.isFinite(row.responseBytes)?row.responseBytes:null,row.responseSha256||null,row.errorType||null,row.errorMessage||null,row.stackTrace||null,Number.isFinite(row.durationMs)?row.durationMs:null,Number.isFinite(row.attemptNo)?row.attemptNo:1];
  try {
    await db.prepare("INSERT INTO wcba_collection_logs(run_id,season_id,stage,endpoint_key,label,player_external_id,request_params,http_status,api_status,snapshot_id,outcome,detail_json,task_type,request_id,request_url,request_method,response_bytes,response_sha256,error_type,error_message,stack_trace,duration_ms,attempt_no) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(...values).run();
  } catch (e) {
    if (!/no such column|has no column named/i.test(String(e?.message||e))) throw e;
    await db.prepare("INSERT INTO wcba_collection_logs(run_id,season_id,stage,endpoint_key,label,player_external_id,request_params,http_status,api_status,snapshot_id,outcome,detail_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").bind(...values.slice(0,12)).run();
  }
}

async function upsertWcbaPlayerProfile(db, payload, seasonId = SEASON_ID, seasonName = "2026-2027") {
  const info = payload?.data?.info ?? payload?.info ?? null;
  if (!info || !info.playerId || !String(info.playerName || "").trim()) throw new Error("player_header 缺少 playerId/playerName");
  const externalId = String(info.playerId);
  await db.prepare("INSERT INTO seasons(name,competition_id,official_season_id,is_current) VALUES(?,?,?,?) ON CONFLICT(competition_id,official_season_id) DO UPDATE SET name=excluded.name").bind(seasonName,"56",String(seasonId),String(seasonId)===SEASON_ID?1:0).run();
  const rawPlayerName = String(info.playerName).trim();
  const rawNameZh = /[\u3400-\u9fff]/.test(rawPlayerName) ? rawPlayerName : "";
  const latinRaw = String(info.playerNameEn || "").trim();
  const countryName = String(info.countryName || "").trim();
  const isChinesePlayer = /中国|china|chinese|香港|澳门|澳門|台湾|臺灣|hong\s*kong|macao|macau|taiwan/i.test(countryName) || (!countryName && !!rawNameZh);
  const nameZh = isChinesePlayer ? rawNameZh : normalizeForeignChineseName(rawNameZh, latinRaw);
  const latin = normalizeRomanizedName(latinRaw || nameZh, isChinesePlayer) || null;
  const position = normalizePosition(info.position);
  const height = Number(info.height), weight = Number(info.weight);
  const heightCm = Number.isFinite(height) && height > 0 ? height : null;
  const weightKg = Number.isFinite(weight) && weight > 0 ? weight : null;
  const birthday = /^\d{4}-\d{2}-\d{2}$/.test(String(info.birthday || "")) ? info.birthday : null;
  const nationality = String(info.countryName || "").trim() || null;
  const season = await db.prepare("SELECT id,is_current FROM seasons WHERE competition_id='56' AND official_season_id=?").bind(String(seasonId)).first();
  if (!season) throw new Error("WCBA 赛季登记后无法读取：" + String(seasonId));
  let teamId = null;
  if (info.teamId && info.teamName) {
    await db.prepare("INSERT INTO teams(official_team_id,name,logo_key) VALUES(?,?,NULL) ON CONFLICT(official_team_id) DO UPDATE SET name=excluded.name")
      .bind(String(info.teamId), String(info.teamName).trim()).run();
    const team = await db.prepare("SELECT id FROM teams WHERE official_team_id=?").bind(String(info.teamId)).first();
    teamId = team?.id ?? null;
    if (teamId) await db.prepare("INSERT OR IGNORE INTO team_seasons(season_id,team_id) VALUES(?,?)").bind(season.id,teamId).run();
  }
  const isCurrentSeason = Number(season.is_current) === 1;
  await db.prepare("INSERT INTO players(official_player_id,name,name_zh,name_latin,profile_status,jersey_number,position,height_cm,weight_kg,birthday,nationality,photo_key,current_team_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(official_player_id) DO UPDATE SET name=CASE WHEN EXISTS(SELECT 1 FROM player_name_alignment a WHERE a.player_id=players.id AND a.manual_name IS NOT NULL) THEN players.name WHEN ?=1 THEN excluded.name ELSE players.name END,name_zh=CASE WHEN ?=1 THEN excluded.name_zh ELSE players.name_zh END,name_latin=CASE WHEN EXISTS(SELECT 1 FROM player_name_alignment a WHERE a.player_id=players.id AND a.manual_name IS NOT NULL) THEN players.name_latin WHEN ?=1 THEN COALESCE(NULLIF(excluded.name_latin,''),players.name_latin) ELSE players.name_latin END,profile_status=CASE WHEN ?=1 THEN 'complete' ELSE players.profile_status END,jersey_number=CASE WHEN ?=1 THEN COALESCE(excluded.jersey_number,players.jersey_number) ELSE players.jersey_number END,position=CASE WHEN ?=1 THEN COALESCE(excluded.position,players.position) ELSE players.position END,height_cm=CASE WHEN ?=1 THEN COALESCE(excluded.height_cm,players.height_cm) ELSE players.height_cm END,weight_kg=CASE WHEN ?=1 THEN COALESCE(excluded.weight_kg,players.weight_kg) ELSE players.weight_kg END,birthday=CASE WHEN ?=1 THEN COALESCE(excluded.birthday,players.birthday) ELSE players.birthday END,nationality=CASE WHEN ?=1 THEN COALESCE(excluded.nationality,players.nationality) ELSE players.nationality END,current_team_id=CASE WHEN ?=1 THEN COALESCE(excluded.current_team_id,players.current_team_id) ELSE players.current_team_id END,updated_at=CURRENT_TIMESTAMP")
    .bind(externalId,nameZh||latin||rawPlayerName,nameZh||null,latin,"complete",isCurrentSeason?(String(info.jersey || "").trim() || null):null,position,heightCm,weightKg,birthday,nationality,null,isCurrentSeason?teamId:null,...Array(11).fill(isCurrentSeason?1:0)).run();
  const player = await db.prepare("SELECT id FROM players WHERE official_player_id=?").bind(externalId).first();
  if (!player) throw new Error("球员正式记录写入后无法读取：" + externalId);
  await db.prepare("INSERT INTO player_name_alignment(player_id,original_name,suggested_name,review_status,updated_at) VALUES(?,?,?,'pending',CURRENT_TIMESTAMP) ON CONFLICT(player_id) DO UPDATE SET original_name=COALESCE(player_name_alignment.original_name,excluded.original_name),suggested_name=CASE WHEN player_name_alignment.manual_name IS NULL THEN excluded.suggested_name ELSE player_name_alignment.suggested_name END,updated_at=CURRENT_TIMESTAMP")
    .bind(player.id,latinRaw||null,latin||null).run();
  await db.prepare("INSERT INTO player_external_ids(player_id,source,external_id) VALUES(?,'wcba',?) ON CONFLICT(source,external_id) DO UPDATE SET last_seen=CURRENT_TIMESTAMP")
    .bind(player.id,externalId).run();
  if (teamId) {
    await db.prepare("INSERT INTO player_team_seasons(season_id,player_id,team_id,official_player_id,jersey_number,source,raw_json,updated_at) VALUES(?,?,?,?,?,'wcba',?,CURRENT_TIMESTAMP) ON CONFLICT(season_id,player_id) DO UPDATE SET team_id=excluded.team_id,official_player_id=excluded.official_player_id,jersey_number=excluded.jersey_number,source=excluded.source,raw_json=excluded.raw_json,updated_at=CURRENT_TIMESTAMP")
      .bind(season.id,player.id,teamId,externalId,String(info.jersey || "").trim() || null,JSON.stringify(info)).run();
  }
  return { playerId: player.id, officialPlayerId: externalId, name: nameZh };
}

export async function backfillWcbaPlayerProfiles(db, limit = 200) {
  const safeLimit = Math.max(1, Math.min(500, Number(limit) || 200));
  const rows = await db.prepare("SELECT id,raw_json FROM raw_api_snapshots WHERE endpoint LIKE 'https://www.cba.net.cn/datahub/cbamatch/player/playerheader%' AND raw_json IS NOT NULL ORDER BY id ASC LIMIT ?").bind(safeLimit).all();
  let imported = 0, skipped = 0;
  const errors = [];
  for (const row of rows.results || []) {
    try {
      await upsertWcbaPlayerProfile(db, JSON.parse(row.raw_json));
      imported++;
      await db.prepare("UPDATE raw_api_snapshots SET parse_message='球员档案已写入 players 正式表' WHERE id=?").bind(row.id).run();
    } catch (e) {
      skipped++;
      errors.push({ snapshotId: row.id, error: String(e?.message || e).slice(0,180) });
    }
  }
  const existingNames = await db.prepare("SELECT p.id,p.name,p.name_zh,p.name_latin,p.nationality,p.position FROM players p WHERE EXISTS(SELECT 1 FROM player_external_ids e WHERE e.player_id=p.id AND e.source='wcba') AND (COALESCE(p.name_latin,'')<>'' OR COALESCE(p.name_zh,'')<>'') AND NOT EXISTS(SELECT 1 FROM player_name_alignment a WHERE a.player_id=p.id AND a.manual_name IS NOT NULL)").all();
  let namesNormalized = 0;
  for (const p of existingNames.results || []) {
    const isChinesePlayer = /中国|china|chinese|香港|澳门|澳門|台湾|臺灣|hong\s*kong|macao|macau|taiwan/i.test(String(p.nationality || "")) || (!p.nationality && !!p.name_zh);
    const latin = normalizeRomanizedName(p.name_latin || p.name_zh, isChinesePlayer);
    const normalizedNameZh = isChinesePlayer ? p.name_zh : normalizeForeignChineseName(p.name_zh, p.name_latin);
    const display = normalizedNameZh || latin;
    const position = normalizePosition(p.position);
    if (latin !== p.name_latin || normalizedNameZh !== p.name_zh || (display && display !== p.name) || (position && position !== p.position)) {
      await db.prepare("UPDATE players SET name_latin=?,name_zh=?,name=?,position=COALESCE(?,position),updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(latin,normalizedNameZh,display,position,p.id).run();
      namesNormalized++;
    }
  }
  const positionRows = await db.prepare("SELECT p.id,p.position FROM players p WHERE EXISTS(SELECT 1 FROM player_external_ids e WHERE e.player_id=p.id AND e.source='wcba') AND COALESCE(p.position,'')<>''").all();
  let positionsNormalized = 0;
  for (const p of positionRows.results || []) {
    const position = normalizePosition(p.position);
    if (position && position !== p.position) {
      await db.prepare("UPDATE players SET position=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(position,p.id).run();
      positionsNormalized++;
    }
  }
  const total = await db.prepare("SELECT COUNT(*) count FROM players WHERE official_player_id IN (SELECT external_id FROM player_external_ids WHERE source='wcba')").first();
  return { scanned: (rows.results || []).length, imported, skipped, namesNormalized, positionsNormalized, wcbaPlayersInDb: Number(total?.count || 0), errors };
}

const asArray = (v) => Array.isArray(v) ? v : [];
// Accept a response that is itself an array, or an array stored under
// one of the explicitly requested property names. Do not treat unrelated
// nested arrays as the target dataset.
const findArray = (v, keys, depth=0) => {
  if (depth > 8 || v == null || typeof v !== "object") return [];
  // Some WCBA endpoints return the records array directly (not { data: [...] }).
  if (Array.isArray(v)) return depth === 0 ? v : [];
  for (const k of keys) if (Array.isArray(v[k])) return v[k];
  for (const x of Object.values(v)) {
    // Recurse through objects only; arrays are accepted only at the root or
    // through an explicitly named key above.
    if (x && typeof x === "object" && !Array.isArray(x)) {
      const got = findArray(x, keys, depth+1);
      if (got.length) return got;
    }
  }
  return [];
};

// WCBA schedule responses are grouped by date; each date group contains
// its actual fixtures in a "games" array. Flatten every date group so the
// match-detail collection loop receives game records, not date containers.
const pickMatchDate = (value, fallback = null) => {
  if (!value || typeof value !== "object") return fallback;
  const dateKeys = ["matchDate","gameDate","startDate","scheduleDate","match_date","game_date","match_start_date","game_start_date","date","dateStr","matchDateStr","gameDateStr"];
  const timeKeys = ["matchTime","gameTime","startTime","beginTime","scheduleTime","time","timeStr","matchTimeStr","gameTimeStr","startTimeStr","matchStartTimeStr","start_time","begin_time","match_start_time","game_start_time"];
  const fullKeys = ["matchDateTime","gameDateTime","startDateTime","matchStartDateTime","matchStartTime","gameStartTime","startAt","beginAt","dateTime","datetime","match_datetime","game_datetime"];
  const nonempty = keys => keys.map(key => value[key]).find(v => v !== undefined && v !== null && String(v).trim() !== "");
  const isFull = v => typeof v === "string" && /^\d{4}[-/]\d{1,2}[-/]\d{1,2}[T ]\d{1,2}:\d{2}(?::\d{2})?/.test(v.trim());
  const full = nonempty(fullKeys);
  if (isFull(full)) return full;
  if (isFull(fallback)) return fallback;
  const date = nonempty(dateKeys) ?? fallback;
  const time = nonempty(timeKeys);
  if (isFull(date)) return date;
  if (isFull(time)) return time;
  if (date && time && /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(String(date).trim()) && /^\d{1,2}:\d{2}(?::\d{2})?$/.test(String(time).trim())) {
    return String(date).trim() + " " + String(time).trim();
  }
  if (date && /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(String(date).trim())) return date;
  if (full !== undefined && full !== null) return full;
  return date ?? time ?? fallback;
};
const extractScheduleGames = (payload) => {
  const groups = findArray(payload, ["list","rows","records","matches","matchList","data"]);
  if (!groups.length) return [];
  return groups.flatMap(group =>
    group && typeof group === "object" && Array.isArray(group.games)
      ? group.games.map(game => ({ ...game, _scheduleDate: pickMatchDate(group, group.date ?? group.matchDate ?? group.gameDate ?? null) }))
      : [group]
  );
};

async function hasRecentPlayerStatsWindow(db, seasonId, phaseId) {
  const endpointPrefix = "https://www.cba.net.cn/datahub/cbamatch/games/matchschedules?competitionId=56";
  const rows = await db.prepare(
    "SELECT raw_json,request_params FROM raw_api_snapshots WHERE endpoint COLLATE NOCASE >= ? AND endpoint COLLATE NOCASE < ? AND instr(endpoint, ?) > 0 ORDER BY id DESC"
  ).bind(endpointPrefix, endpointPrefix + "\uffff", "seasonId=" + String(seasonId)).all();
  const games = [];
  for (const row of rows.results || []) {
    let params = {}, payload = null;
    try { params = JSON.parse(row.request_params || "{}"); payload = JSON.parse(row.raw_json || "null"); } catch { continue; }
    if (String(params.phaseId ?? "") !== String(phaseId)) continue;
    games.push(...extractScheduleGames(payload?.data ?? payload));
  }
  // No schedule for this phase means the season/phase has not entered its
  // playable window. Unknown dates remain eligible rather than being guessed.
  return games.length > 0 && wcbaHasRecentOrUndatedGame(games);
}
const findValue = (v, keys, depth=0) => {
  if (depth > 5 || v == null || typeof v !== "object") return undefined;
  for (const k of keys) if (v[k] !== undefined && v[k] !== null && v[k] !== "") return v[k];
  for (const x of Object.values(v)) {
    const got = findValue(x, keys, depth+1);
    if (got !== undefined) return got;
  }
  return undefined;
};
const countArrays = (v, depth=0) => {
  if (depth > 6 || v == null) return 0;
  if (Array.isArray(v)) return v.length;
  if (typeof v !== "object") return 0;
  let n=0;
  for (const x of Object.values(v)) n += countArrays(x,depth+1);
  return n;
};
const sha256 = async (value) => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,"0")).join("");
};

// Persist the WCBA first-team ranking response. The official page renders
// res.data as groups with {matchAreaId, area, datas}; each datas row carries
// teamId/teamName/rank/wins/loses. Store the selected round in a namespaced
// phase_id because the existing standings key is season + phase + team.
export async function upsertWcbaTeamStandings(db, payload, round, seasonId = SEASON_ID) {
  if (payload?.status !== 0) throw new Error("team_rank_wcba 业务状态不是 0");
  if (!Array.isArray(payload?.data)) throw new Error("team_rank_wcba 缺少 data 分组数组");
  const season = await db.prepare(
    "SELECT id FROM seasons WHERE competition_id='56' AND official_season_id=?"
  ).bind(String(seasonId)).first();
  if (!season) throw new Error("WCBA 赛季尚未初始化，无法写入球队排名");
  const roundKey = "round:" + String(round);
  let rowsWritten = 0;
  for (const group of payload.data) {
    if (!Array.isArray(group?.datas)) continue;
    for (const row of group.datas) {
      if (row?.teamId === undefined || row?.teamId === null || !String(row.teamName || "").trim()) continue;
      const officialTeamId = String(row.teamId);
      await db.prepare(
        "INSERT INTO teams(official_team_id,name,logo_key) VALUES(?,?,NULL) ON CONFLICT(official_team_id) DO UPDATE SET name=excluded.name"
      ).bind(officialTeamId, String(row.teamName).trim()).run();
      const team = await db.prepare("SELECT id FROM teams WHERE official_team_id=?").bind(officialTeamId).first();
      if (!team) throw new Error("球队写入后无法读取：" + officialTeamId);
      await db.prepare(
        "INSERT OR IGNORE INTO team_seasons(season_id,team_id) VALUES(?,?)"
      ).bind(season.id, team.id).run();
      const rank = Number(row.rank), wins = Number(row.wins), losses = Number(row.loses);
      await db.prepare(
        "INSERT INTO team_standings(season_id,phase_id,team_id,rank,wins,losses,stats_json) VALUES(?,?,?,?,?,?,?) ON CONFLICT(season_id,phase_id,team_id) DO UPDATE SET rank=excluded.rank,wins=excluded.wins,losses=excluded.losses,stats_json=excluded.stats_json,updated_at=CURRENT_TIMESTAMP"
      ).bind(
        season.id, roundKey, team.id,
        Number.isFinite(rank) ? rank : null,
        Number.isFinite(wins) ? wins : null,
        Number.isFinite(losses) ? losses : null,
        JSON.stringify({ round: String(round), area: group.area ?? null, matchAreaId: group.matchAreaId ?? null, source: row })
      ).run();
      rowsWritten++;
    }
  }
  return { rows: rowsWritten, roundKey };
}

// Persist the official home-page standings response. Unlike team_rank_wcba,
// this endpoint returns phase/group-labelled rows and does not require a round.
// Keep each official phase + group as a separate internal phase_id so A/B groups
// cannot overwrite or visually merge with one another.
export function normalizeWcbaStandingsPhase(row) {
  const rawPhaseName = String(row?.phaseName ?? "").trim();
  const rawGroupName = String(row?.groupName ?? "").trim();
  const groupMatch = [rawGroupName, rawPhaseName]
    .map(value => value.match(/(?:^|[^A-Z])([AB])\s*组/i))
    .find(Boolean);
  // A/B is a team-group classification, not a competition phase.
  // Only the official phase field may define a competition stage.
  const phaseName = rawPhaseName.replace(/\s*[AB]\s*组\s*$/i, "").trim();
  return {
    phaseName,
    groupName: groupMatch ? groupMatch[1].toUpperCase() + "组" : "",
    rawPhaseName: rawPhaseName || null,
    rawGroupName: rawGroupName || null
  };
}

export async function upsertWcbaHomeTeamStandings(db, payload, seasonId = SEASON_ID) {
  if (payload?.status !== 0) throw new Error("team_rank_home 业务状态不是 0");
  if (!Array.isArray(payload?.data?.ranks)) throw new Error("team_rank_home 缺少 data.ranks 数组");
  const season = await db.prepare(
    "SELECT id FROM seasons WHERE competition_id='56' AND official_season_id=?"
  ).bind(String(seasonId)).first();
  if (!season) throw new Error("WCBA 赛季尚未初始化，无法写入球队排名");

  const seen = new Set();
  const normalizedRows = [];
  const teamNames = new Map();
  for (const row of payload.data.ranks) {
    if (row?.teamId === undefined || row?.teamId === null || !String(row.teamName || "").trim()) continue;
    const officialPhaseId = String(row.phaseId ?? "").trim();
    const normalized = normalizeWcbaStandingsPhase(row);
    if (!officialPhaseId) {
      throw new Error("team_rank_home 排名记录缺少官方 phaseId；停止写入以避免分类错误");
    }
    const phaseKey = "phase:" + officialPhaseId +
      ":stage:" + encodeURIComponent(normalized.phaseName) +
      ":group:" + encodeURIComponent(normalized.groupName || "all");
    const officialTeamId = String(row.teamId);
    const rowKey = phaseKey + ":" + officialTeamId;
    if (seen.has(rowKey)) continue;
    seen.add(rowKey);

    const teamName = String(row.teamName).trim();
    teamNames.set(officialTeamId, teamName);
    const rank = Number(row.rank), wins = Number(row.wins), losses = Number(row.loses);
    const officialPct = Number(row.winsPct);
    const stats = {
      win_pct: Number.isFinite(officialPct) ? String(officialPct) + "%" : null,
      official_phase_id: officialPhaseId,
      phase_name: normalized.phaseName,
      group_name: normalized.groupName || null,
      official_phase_name: normalized.rawPhaseName,
      official_group_id: row.groupId ?? null,
      official_group_name: normalized.rawGroupName,
      points: row.points ?? null,
      pts: row.pts ?? null,
      lose_pts: row.losePts ?? null,
      goal_difference: row.goalDifference ?? null,
      game_behind: row.gameBehind ?? null,
      last10_win: row.last10Win ?? null,
      last10_loses: row.last10Loses ?? null,
      home_win: row.homeWin ?? null,
      home_loses: row.homeLoses ?? null,
      away_win: row.awayWin ?? null,
      away_loses: row.awayLoses ?? null,
      source: row
    };
    normalizedRows.push({
      officialTeamId, phaseKey,
      rank: Number.isFinite(rank) ? rank : null,
      wins: Number.isFinite(wins) ? wins : null,
      losses: Number.isFinite(losses) ? losses : null,
      statsJson: JSON.stringify(stats)
    });
  }
  if (!normalizedRows.length) throw new Error("team_rank_home 没有可写入的球队排名记录");

  const teamUpserts = [...teamNames].map(([officialTeamId, teamName]) =>
    db.prepare(
      "INSERT INTO teams(official_team_id,name,logo_key) VALUES(?,?,NULL) ON CONFLICT(official_team_id) DO UPDATE SET name=excluded.name"
    ).bind(officialTeamId, teamName)
  );
  await db.batch(teamUpserts);

  const officialIds = [...teamNames.keys()];
  const placeholders = officialIds.map(() => "?").join(",");
  const teamRows = await db.prepare(
    "SELECT id,official_team_id FROM teams WHERE official_team_id IN (" + placeholders + ")"
  ).bind(...officialIds).all();
  const teamIdByOfficialId = new Map((teamRows.results || []).map(row => [String(row.official_team_id), row.id]));
  const missingId = officialIds.find(id => !teamIdByOfficialId.has(id));
  if (missingId !== undefined) throw new Error("球队批量写入后无法读取：" + missingId);

  const memberships = officialIds.map(officialTeamId =>
    db.prepare("INSERT OR IGNORE INTO team_seasons(season_id,team_id) VALUES(?,?)")
      .bind(season.id, teamIdByOfficialId.get(officialTeamId))
  );
  const standings = normalizedRows.map(row =>
    db.prepare(
      "INSERT INTO team_standings(season_id,phase_id,team_id,rank,wins,losses,stats_json) VALUES(?,?,?,?,?,?,?) ON CONFLICT(season_id,phase_id,team_id) DO UPDATE SET rank=excluded.rank,wins=excluded.wins,losses=excluded.losses,stats_json=excluded.stats_json,updated_at=CURRENT_TIMESTAMP"
    ).bind(
      season.id, row.phaseKey, teamIdByOfficialId.get(row.officialTeamId),
      row.rank, row.wins, row.losses, row.statsJson
    )
  );
  await db.batch([...memberships, ...standings]);
  return { rows:normalizedRows.length };
}
// Persist a fixture and its match-detail payloads into the relational tables.
// The official match page reads matchinfoscores.data.home/away (teamScore,
// periods), teamdata.data as [home, away], and scoreprocess.data as leadScore
// events. Keep complete team/event objects in JSON rather than guessing metric names.
export async function persistWcbaMatchDetails(db, seasonId, phaseId, game, scoresPayload, teamPayload, processPayload) {
  if (scoresPayload?.status !== 0 || !scoresPayload?.data || typeof scoresPayload.data !== "object") {
    throw new Error("matchinfoscores 缺少有效的 data 比赛详情对象");
  }
  const detail = scoresPayload.data;
  const teamRows = Array.isArray(teamPayload?.data) ? teamPayload.data : [];
  const homeStats = teamRows[0] && typeof teamRows[0] === "object" ? teamRows[0] : null;
  const awayStats = teamRows[1] && typeof teamRows[1] === "object" ? teamRows[1] : null;
  const home = detail.home && typeof detail.home === "object" ? detail.home : {};
  const away = detail.away && typeof detail.away === "object" ? detail.away : {};
  // Resolve both teams together instead of issuing several D1 round trips per side.
  const teamCandidates = [
    { id:home.teamId ?? homeStats?.teamId, name:home.teamName ?? home.teamAbbr ?? homeStats?.teamName ?? homeStats?.teamAbbr },
    { id:away.teamId ?? awayStats?.teamId, name:away.teamName ?? away.teamAbbr ?? awayStats?.teamName ?? awayStats?.teamAbbr }
  ].filter(item => item.id !== undefined && item.id !== null && String(item.id) !== "");
  const uniqueTeamIds = [...new Set(teamCandidates.map(item => String(item.id)))];
  const teamUpserts = teamCandidates.filter(item => item.name).map(item =>
    db.prepare("INSERT INTO teams(official_team_id,name,logo_key) VALUES(?,?,NULL) ON CONFLICT(official_team_id) DO UPDATE SET name=excluded.name")
      .bind(String(item.id),String(item.name))
  );
  if (teamUpserts.length) await db.batch(teamUpserts);
  const teamIdByOfficialId = new Map();
  if (uniqueTeamIds.length) {
    const teamRows = await db.prepare(
      "SELECT id,official_team_id FROM teams WHERE official_team_id IN (" + uniqueTeamIds.map(() => "?").join(",") + ")"
    ).bind(...uniqueTeamIds).all();
    for (const row of teamRows.results || []) teamIdByOfficialId.set(String(row.official_team_id), row.id);
  }
  const homeTeamId = home.teamId ?? homeStats?.teamId
    ? teamIdByOfficialId.get(String(home.teamId ?? homeStats?.teamId)) ?? null : null;
  const awayTeamId = away.teamId ?? awayStats?.teamId
    ? teamIdByOfficialId.get(String(away.teamId ?? awayStats?.teamId)) ?? null : null;
  const membershipStatements = [...new Set([homeTeamId,awayTeamId].filter(Boolean))].map(teamId =>
    db.prepare("INSERT OR IGNORE INTO team_seasons(season_id,team_id) VALUES(?,?)").bind(seasonId,teamId)
  );
  if (membershipStatements.length) await db.batch(membershipStatements);
  const officialMatchId = String(game.matchId ?? game.id ?? "");
  const officialGameId = String(game.gameId ?? "");
  if (!officialMatchId || !officialGameId) throw new Error("赛程缺少 matchId/gameId");
  const homeScoreRaw = home.teamScore;
  const awayScoreRaw = away.teamScore;
  const homeScore = homeScoreRaw === undefined || homeScoreRaw === null || homeScoreRaw === "" ? null : Number(homeScoreRaw);
  const awayScore = awayScoreRaw === undefined || awayScoreRaw === null || awayScoreRaw === "" ? null : Number(awayScoreRaw);
  const matchDate = pickMatchDate(detail, pickMatchDate(game, game._scheduleDate ?? null));
  const match = await db.prepare(
    "INSERT INTO matches(official_match_id,official_game_id,season_id,phase_id,round_id,match_date,status,home_team_id,away_team_id,home_score,away_score,venue) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(official_game_id) DO UPDATE SET official_match_id=excluded.official_match_id,season_id=excluded.season_id,phase_id=excluded.phase_id,round_id=excluded.round_id,match_date=COALESCE(excluded.match_date,matches.match_date),status=excluded.status,home_team_id=COALESCE(excluded.home_team_id,matches.home_team_id),away_team_id=COALESCE(excluded.away_team_id,matches.away_team_id),home_score=excluded.home_score,away_score=excluded.away_score,updated_at=CURRENT_TIMESTAMP RETURNING id"
  ).bind(
    officialMatchId,officialGameId,seasonId,String(phaseId || ""),String(game.roundId ?? ""),
    matchDate ? String(matchDate) : null,
    detail.gameStatus === undefined ? null : String(detail.gameStatus),
    homeTeamId,awayTeamId,
    Number.isFinite(homeScore) ? homeScore : null,
    Number.isFinite(awayScore) ? awayScore : null,
    detail.venue ?? detail.gymnasium ?? null
  ).first();
  if (!match) throw new Error("比赛记录写入后无法读取：" + officialMatchId);
  const homePeriods = Array.isArray(home.periods) ? home.periods : [];
  const awayPeriods = Array.isArray(away.periods) ? away.periods : [];
  const statements = [];
  for (let i=0; i<Math.max(homePeriods.length,awayPeriods.length); i++) {
    const hs = homePeriods[i] === undefined || homePeriods[i] === null || homePeriods[i] === "" ? null : Number(homePeriods[i]);
    const as = awayPeriods[i] === undefined || awayPeriods[i] === null || awayPeriods[i] === "" ? null : Number(awayPeriods[i]);
    statements.push(db.prepare(
      "INSERT INTO match_period_scores(match_id,period,home_score,away_score) VALUES(?,?,?,?) ON CONFLICT(match_id,period) DO UPDATE SET home_score=excluded.home_score,away_score=excluded.away_score"
    ).bind(match.id,i<4 ? "Q"+(i+1) : "OT"+(i-3),Number.isFinite(hs)?hs:null,Number.isFinite(as)?as:null));
  }
  let teamStatsWritten = 0;
  for (const [stats,teamId] of [[homeStats,homeTeamId],[awayStats,awayTeamId]]) {
    if (!stats || !teamId) continue;
    statements.push(db.prepare(
      "INSERT INTO team_match_stats(match_id,team_id,stats_json) VALUES(?,?,?) ON CONFLICT(match_id,team_id) DO UPDATE SET stats_json=excluded.stats_json,updated_at=CURRENT_TIMESTAMP"
    ).bind(match.id,teamId,JSON.stringify(stats)));
    teamStatsWritten++;
  }
  const hasFreshScoreProcess = processPayload?.status === 0 && Array.isArray(processPayload.data);
  const scoreProcess = hasFreshScoreProcess ? processPayload.data : [];
  let scoreEventsWritten = 0;
  // Replace the event stream only after a valid official response. This also
  // removes stale tail events when the corrected feed contains fewer events.
  if (hasFreshScoreProcess) statements.push(
    db.prepare("DELETE FROM match_score_events WHERE match_id=?").bind(match.id)
  );
  for (let i = 0; i < scoreProcess.length; i++) {
    const event = scoreProcess[i];
    const leadScoreRaw = event?.leadScore;
    const leadScore = leadScoreRaw === undefined || leadScoreRaw === null || leadScoreRaw === "" ? null : Number(leadScoreRaw);
    statements.push(db.prepare(
      "INSERT INTO match_score_events(match_id,event_index,lead_score,event_json) VALUES(?,?,?,?) ON CONFLICT(match_id,event_index) DO UPDATE SET lead_score=excluded.lead_score,event_json=excluded.event_json"
    ).bind(match.id,i,Number.isFinite(leadScore)?leadScore:null,JSON.stringify(event)));
    scoreEventsWritten++;
  }
  // One D1 batch replaces one network round trip per period/team/event row.
  if (statements.length) await db.batch(statements);
  return { matchId:match.id, periodsWritten:Math.max(homePeriods.length,awayPeriods.length), teamStatsWritten, scoreProcessEvents:scoreProcess.length, scoreEventsWritten };
}


// Persist the two-team player box score returned by the official match page.
// The page source binds res.data[0/1].teamPlayerData to the two team tables.
// Keep every official row intact in stats_json; only resolve stable internal IDs.
export async function persistWcbaPlayerMatchStats(db, matchId, payload) {
  if (payload?.status !== 0 || payload?.data == null) {
    throw new Error("playerdata 未返回成功的数据体");
  }
  // The official endpoint can successfully return data:[] while box-score
  // statistics are not yet available. Treat this as pending data, not a parser
  // failure; the season collector will revisit matches whose player stats are absent.
  if (Array.isArray(payload.data) && payload.data.length === 0) {
    return { rowsWritten:0, teams:0, officialPlayerIds:[], pending:true, reason:"官方接口暂未提供球员数据" };
  }
  // Official responses have appeared as either data:[team,team] or a nested
  // object containing the two teamPlayerData groups. Locate the actual groups
  // by structure rather than assuming a fixed wrapper.
  const groups=[];
  const scan=(value,depth=0)=>{if(depth>7||value==null||typeof value!=="object")return;
    if(!Array.isArray(value)&&Array.isArray(value.teamPlayerData)){groups.push(value);return}
    for(const child of Array.isArray(value)?value:Object.values(value))scan(child,depth+1);
  };
  scan(payload.data);
  const uniqueGroups=[...new Map(groups.map(group=>[String(group.teamId??group.team_id??group.officialTeamId??group.official_team_id??""),group])).values()];
  if(uniqueGroups.length<2)throw new Error("playerdata 未找到双方球队的 teamPlayerData 数据组");

  const players = [];
  const officialTeamIds = [];
  for (const group of uniqueGroups) {
    const officialTeamId = group.teamId ?? group.team_id ?? group.officialTeamId ?? group.official_team_id ?? null;
    if (officialTeamId === null || officialTeamId === "") throw new Error("playerdata 球队分组缺少 teamId");
    officialTeamIds.push(String(officialTeamId));
    for (const row of group.teamPlayerData) {
      if (!row || typeof row !== "object") continue;
      const officialPlayerId = row.playerId ?? row.player_id ?? row.officialPlayerId ?? row.official_player_id ?? row.id ?? null;
      if (officialPlayerId === null || officialPlayerId === "") throw new Error("playerdata 球员记录缺少 playerId");
      players.push({ officialPlayerId:String(officialPlayerId), officialTeamId:String(officialTeamId), row });
    }
  }
  if (!players.length) throw new Error("playerdata 双方球队均没有可入库的球员记录");
  const uniquePlayerIds = [...new Set(players.map(row => row.officialPlayerId))];
  const uniqueTeamIds = [...new Set(officialTeamIds)];
  // Match box scores can arrive before the season player directory has been
  // imported. Create missing player identities from the official box-score rows
  // so valid single-game stats are not discarded for lack of a pre-existing map.
  const playerRows = await db.prepare(
    "SELECT p.id,e.external_id FROM players p JOIN player_external_ids e ON e.player_id=p.id WHERE e.source='wcba' AND e.external_id IN (" + uniquePlayerIds.map(() => "?").join(",") + ")"
  ).bind(...uniquePlayerIds).all();
  const playerIdByOfficial = new Map((playerRows.results || []).map(row => [String(row.external_id), Number(row.id)]));
  for (const item of players) {
    if (playerIdByOfficial.has(item.officialPlayerId)) continue;
    const row = item.row || {};
    const name = String(row.playerName ?? row.name ?? row.player_name ?? row.athleteName ?? ("WCBA球员 " + item.officialPlayerId)).trim();
    const jersey = row.number ?? row.jerseyNumber ?? row.jersey_number ?? null;
    const ins = await db.prepare(
      "INSERT INTO players(official_player_id,name,name_zh,jersey_number) VALUES(?,?,?,?) ON CONFLICT(official_player_id) DO UPDATE SET name=CASE WHEN players.name='' THEN excluded.name ELSE players.name END RETURNING id"
    ).bind(item.officialPlayerId,name,/^[\\u3400-\\u9fff]/.test(name)?name:null,jersey===null?null:String(jersey)).first();
    let playerId = ins?.id ?? null;
    if (!playerId) {
      const existing = await db.prepare("SELECT id FROM players WHERE official_player_id=?").bind(item.officialPlayerId).first();
      playerId = existing?.id ?? null;
    }
    if (!playerId) throw new Error("无法建立球员身份：" + item.officialPlayerId);
    await db.prepare("INSERT INTO player_external_ids(player_id,source,external_id) VALUES(?,'wcba',?) ON CONFLICT(source,external_id) DO UPDATE SET player_id=excluded.player_id,last_seen=CURRENT_TIMESTAMP").bind(playerId,item.officialPlayerId).run();
    playerIdByOfficial.set(item.officialPlayerId,Number(playerId));
  }
  const teamRows = await db.prepare(
    "SELECT id,official_team_id FROM teams WHERE official_team_id IN (" + uniqueTeamIds.map(() => "?").join(",") + ")"
  ).bind(...uniqueTeamIds).all();
  const teamIdByOfficial = new Map((teamRows.results || []).map(row => [String(row.official_team_id), Number(row.id)]));
  const unresolvedPlayers = uniquePlayerIds.filter(id => !playerIdByOfficial.has(id));
  const unresolvedTeams = uniqueTeamIds.filter(id => !teamIdByOfficial.has(id));
  if (unresolvedPlayers.length || unresolvedTeams.length) {
    throw new Error("playerdata 外键尚未映射；未写入部分数据。缺失球员=" + unresolvedPlayers.slice(0,20).join(",") + "；缺失球队=" + unresolvedTeams.join(","));
  }
  const tableInfo = await db.prepare("PRAGMA table_info(player_match_stats)").all();
  const schema = tableInfo.results || [];
  if (!schema.length) throw new Error("player_match_stats 表不存在或无法读取结构");
  const columns = new Set(schema.map(column => String(column.name)));
  if (!columns.has("match_id") || !columns.has("player_id") || !columns.has("team_id") || !columns.has("stats_json")) {
    throw new Error("player_match_stats 缺少 match_id/player_id/team_id/stats_json 核心字段，拒绝猜测写入");
  }
  const insertStatements = [];
  const seen = new Set();
  for (const item of players) {
    const playerId = playerIdByOfficial.get(item.officialPlayerId);
    const teamId = teamIdByOfficial.get(item.officialTeamId);
    if (seen.has(String(playerId))) throw new Error("playerdata 同一比赛重复出现球员 ID：" + item.officialPlayerId);
    seen.add(String(playerId));
    const values = {
      match_id:matchId, player_id:playerId, team_id:teamId,
      official_player_id:item.officialPlayerId, player_external_id:item.officialPlayerId,
      stats_json:JSON.stringify(item.row), raw_json:JSON.stringify(item.row),
      minutes:item.row.minutes ?? null, points:item.row.points ?? null,
      jersey_number:item.row.number ?? null, player_name:item.row.playerName ?? item.row.name ?? null
    };
    const selected = schema.filter(column => values[column.name] !== undefined);
    const missingRequired = schema.filter(column =>
      Number(column.notnull) === 1 && Number(column.pk) !== 1 &&
      (column.dflt_value === null || column.dflt_value === undefined) &&
      values[column.name] === undefined
    );
    if (missingRequired.length) throw new Error("player_match_stats 存在未映射必填字段：" + missingRequired.map(column => column.name).join(","));
    const names = selected.map(column => column.name);
    insertStatements.push(db.prepare(
      "INSERT OR REPLACE INTO player_match_stats(" + names.join(",") + ") VALUES(" + names.map(() => "?").join(",") + ")"
    ).bind(...names.map(name => values[name])));
  }
  await db.batch([
    db.prepare("DELETE FROM player_match_stats WHERE match_id=?").bind(matchId),
    ...insertStatements
  ]);
  return { rowsWritten:players.length, teams:uniqueGroups.length, officialPlayerIds:uniquePlayerIds.length };
}

export async function collectWcbaSeason(db, { seasonId = SEASON_ID, seasonName = "2026-2027", requestId = "" } = {}) {
  seasonId = String(seasonId);
  const season = {name:seasonName,competition_id:COMPETITION_ID,official_season_id:seasonId};
  await db.prepare("INSERT INTO seasons(name,competition_id,official_season_id,is_current) VALUES(?,?,?,?) ON CONFLICT(competition_id,official_season_id) DO UPDATE SET name=excluded.name")
    .bind(season.name,season.competition_id,season.official_season_id,seasonId===SEASON_ID?1:0).run();
  const seasonRow = await db.prepare("SELECT id FROM seasons WHERE competition_id=? AND official_season_id=?").bind(COMPETITION_ID,seasonId).first();
  const run = await db.prepare("INSERT INTO sync_runs(source_name,season_id,status,message) VALUES('WCBA official API',?,'running','按 WCBA 页面源码依赖顺序采集原始接口')")
    .bind(seasonRow.id).run();
  const runId = run.meta?.last_row_id;
  const results = [];
  let recordsDetected=0, snapshotsSaved=0, duplicates=0, errors=0, requestsPaused=false;
  async function persistRunLogs() {
    for (const item of results) {
      await writeWcbaCollectionLog(db,{runId:Number(runId),seasonId:seasonRow.id,stage:"season_initialization",key:item.key,label:item.label,requestParams:item.requestParams,httpStatus:item.httpStatus,apiStatus:item.apiStatus,snapshotId:item.snapshotId,outcome:item.ok?(item.duplicate?"reused":"success"):item.paused?"paused":"failed",detail:item,taskType:item.key==="schedules"?"schedules":item.key==="match_scores"||item.key==="match_team_data"||item.key==="match_score_process"?"matches":item.key==="team_rank_wcba"||item.key==="team_rank_extra"||item.key==="team_rank_home"?"teams":item.key==="player_basic"?"players":"season_phase",requestId,requestUrl:item.endpoint,requestMethod:"GET",responseBytes:item.responseBytes,responseSha256:item.responseSha256,errorType:item.errorType,errorMessage:item.errorMessage||item.error,stackTrace:item.stackTrace,durationMs:item.durationMs,attemptNo:item.attemptCount});
    }
  }

  async function capture(label,key,sourcePage,params={}) {
    const p = {...params};
    if (!["match_scores","match_team_data","match_score_process","match_player_data","match_player_max_item"].includes(key) && p.seasonId === undefined) p.seasonId=seasonId;
    const requestStartedAt = Date.now();
    const result = await probeWcbaEndpoint({key,params:p,sourcePage,db});
    const raw = result.jsonValid ? JSON.stringify(result.data) : JSON.stringify({nonJsonResponse:result.rawBody.slice(0,100000)});
    if (raw.length > 900000) throw new Error("响应超过 D1 单条安全存储限制，未保存");
    const digest = await sha256(raw);
    const requestJson = JSON.stringify(p);
    const existing = await db.prepare("SELECT id FROM raw_api_snapshots WHERE endpoint=? AND request_params=? AND response_sha256=? LIMIT 1")
      .bind(result.endpoint,requestJson,digest).first();
    let snapshotId = existing?.id ?? null;
    if (existing) duplicates++;
    else {
      const parseStatus = result.ok ? "captured" : "http_error";
      const message = result.ok ? "WCBA 原始响应已保存；待字段映射" : "HTTP "+result.httpStatus+"；业务状态="+String(result.data?.status)+"；响应已保存供诊断";
      const ins = await db.prepare("INSERT INTO raw_api_snapshots(endpoint,request_params,object_key,response_sha256,parse_status,parse_message,raw_json) VALUES(?,?,?,?,?,?,?)")
        .bind(result.endpoint,requestJson,"d1-json:"+label,digest,parseStatus,message,raw).run();
      snapshotId=ins.meta?.last_row_id;
      snapshotsSaved++;
    }
    const count = result.ok ? countArrays(result.data) : 0;
    recordsDetected += count;
    const item = {label,key,ok:result.ok,httpStatus:result.httpStatus,apiStatus:result.data?.status,jsonValid:result.jsonValid,responseBytes:result.rawBody?.length||0,responseSha256:digest,attemptCount:result.attemptCount,endpoint:result.endpoint,requestParams:p,durationMs:Date.now()-requestStartedAt,recordsDetected:count,snapshotId,duplicate:!!existing};
    if (!result.ok) {
      errors++;
      item.error = "接口未成功；HTTP "+result.httpStatus+"；JSON="+result.jsonValid+
        "；业务状态="+String(result.data?.status)+"；"+(result.data?.message || result.rawBody.slice(0,700) || "无响应正文");
    }
    results.push(item);
    return { ...result, snapshotId, count };
  }

  async function safeCapture(label,key,page,params) {
    if (requestsPaused) return null;
    try { return await capture(label,key,page,params); }
    catch(e) {
      if (e?.code === "WCBA_PAUSED") {
        requestsPaused = true;
        results.push({label,key,requestParams:params||{},ok:false,paused:true,error:String(e?.message||e).slice(0,300),errorType:String(e?.name||"Error"),errorMessage:String(e?.message||e).slice(0,500),stackTrace:String(e?.stack||"").slice(0,1800)});
        return null;
      }
      errors++;
      results.push({label,key,requestParams:params||{},ok:false,error:String(e?.message||e).slice(0,300),errorType:String(e?.name||"Error"),errorMessage:String(e?.message||e).slice(0,500),stackTrace:String(e?.stack||"").slice(0,1800)});
      return null;
    }
  }

  // 1. 官方赛段与当前轮次信息。
  const phaseRes = await safeCapture("phase_menus","match_phase_menus",SCHEDULE_PAGE.replace("seasonId=2286","seasonId="+encodeURIComponent(seasonId)),{});
  const latestSchedule = await safeCapture("latest_match_schedule","match_lastly_schedule",SCHEDULE_PAGE.replace("seasonId=2286","seasonId="+encodeURIComponent(seasonId)),{competitionId:COMPETITION_ID});
  const latestPlayer = await safeCapture("player_latest_match","match_lastly",PLAYER_PAGE.replace("seasonId=2286","seasonId="+encodeURIComponent(seasonId)),{competitionId:COMPETITION_ID});
  const latestRank = await safeCapture("latest_match","match_lastly",RANK_PAGE.replace("seasonId=2286","seasonId="+encodeURIComponent(seasonId)),{competitionId:COMPETITION_ID});
  if (requestsPaused) {
    await persistRunLogs();
    await db.prepare("UPDATE sync_runs SET status='paused',records_read=?,records_written=?,message=?,finished_at=NULL WHERE id=?")
       .bind(recordsDetected,snapshotsSaved,JSON.stringify({results,requestsPaused:true}).slice(0,4000),runId).run();
    return {season,runId,status:"partial",recordsDetected,snapshotsSaved,duplicates,errors,requestsPaused:true,phaseId:"",currentRound:null,scheduleRoundsCollected:0,matchesFound:0,playerIdsCollected:0,playerIds:[],results};
  }
  const phaseIdValue =
    findValue(asData(latestPlayer),["currentPhaseId","phaseId"]) ??
    findValue(asData(latestSchedule),["currentPhaseId","phaseId"]) ??
    findValue(asData(latestRank),["currentPhaseId","phaseId"]) ??
    findValue(asData(phaseRes),["phaseId","id"]);
  // Do not invent a phase ID when the official response does not provide one.
  const phaseId = phaseIdValue === undefined || phaseIdValue === null ? "" : String(phaseIdValue);
  // Inspect both independent responses. A non-empty schedule payload must not mask
  // currentMatchRound in the latest-rank payload.
  const currentRound =
    findValue(asData(latestSchedule),["currentMatchRound"]) ??
    findValue(asData(latestRank),["currentMatchRound"]);

  // Schedule fixtures, team records and match details are collected by their own task types.
  // Discovery only retains the official phase context and the player ID list needed by dependent tasks.
  const rounds = [];
  const scheduleResults = [];

  // 3. 按 WCBA 球员页面源码复现初始化顺序：
  // lastlymatch -> matchmenus -> rounds 首尾 roundId -> playerbasicpage。
  // 官方源码在 handleRounds('init') 中将第一轮和最后一轮分别作为 roundSta/roundEnd。
  const playerMenus = await safeCapture("player_match_menus","match_menus",PLAYER_PAGE.replace("seasonId=2286","seasonId="+encodeURIComponent(seasonId)),{
    competitionId:COMPETITION_ID,seasonId,...(phaseId ? {phaseId} : {})
  });
  const playerMenuData = asData(playerMenus);
  const playerRounds = findArray(playerMenuData,["rounds"]);
  // 官方源码将接口 res.data.rounds 中的 roundId 复制为页面内部 id。
  const roundIds = playerRounds
    .map(round => round?.roundId)
    .filter(id => id !== undefined && id !== null && String(id) !== "")
    .map(String);
  const roundSta = roundIds.length ? roundIds[0] : "";
  const roundEnd = roundIds.length ? roundIds[roundIds.length-1] : "";
  const playerMenuKeys = playerMenuData && typeof playerMenuData === "object" && !Array.isArray(playerMenuData)
    ? Object.keys(playerMenuData).slice(0,30) : [];
  if (!requestsPaused) results.push({label:"player_round_range",key:"match_menus",ok:roundIds.length>0,
    httpStatus:playerMenus?.httpStatus,jsonValid:playerMenus?.jsonValid,apiStatus:playerMenus?.data?.status,
    dataKeys:playerMenuKeys,roundCount:playerRounds.length,
    roundSample:playerRounds.slice(0,3),roundSta,roundEnd,
    ...(roundIds.length ? {} : {error:"matchmenus 响应中未找到非空 rounds 数组；请依据本项 dataKeys/roundSample 核对原始结构，不猜测轮次"})});

  // 4. WCBA 球员列表。参数及调用顺序按上传的官方 /wcbasjzx 页面源码。
  // 若菜单没有返回真实轮次，保留空值并记录，不猜测轮次。
  let playerPageSize = 100;
  let playerPageLimit = 20;
  let playerRows = [];
  let usedFallbackPageSize = false;
  for (let pass = 0; pass < 2; pass++) {
    playerRows = [];
    const seenPlayerPages = new Set();
    let restartWithSmallPages = false;
    for (let page = 1; page <= playerPageLimit; page++) {
      if (requestsPaused) break;
      if (!phaseId) {
        errors++;
        results.push({label:"player_basic",key:"player_basic",ok:false,error:"官方响应未提供可验证的 phaseId；为避免使用猜测参数，跳过球员列表请求"});
        break;
      }
      const playersRes = await safeCapture("players_page_"+page+"_size_"+playerPageSize,"player_basic",PLAYER_PAGE.replace("seasonId=2286","seasonId="+encodeURIComponent(seasonId)),{
        competitionId:COMPETITION_ID,seasonId,phaseId,teamId:"0",foreign:"0",
        position:"",roundSta,roundEnd,countType:"1",
        page:String(page),size:String(playerPageSize),sort:"pts"
      });
      if (!playersRes?.ok) break;
      const payload = asData(playersRes);
      const rows = findArray(payload,["list","rows","records","players","data"]);
      if (!rows.length) break;
      const signature = JSON.stringify(rows.map(x=>x.playerId ?? x.id ?? null));
      if (seenPlayerPages.has(signature)) {
        errors++;
        results.push({label:"players_page_"+page,key:"player_basic",ok:false,error:"分页响应与前一页重复，停止以避免重复采集"});
        break;
      }
      seenPlayerPages.add(signature);
      playerRows.push(...rows);
      const totalValue = findValue(payload,["total","totalCount","recordsTotal","totalRecords"]);
      const reportedTotal = Number(totalValue);
      if (!usedFallbackPageSize && pass === 0 && playerPageSize === 100 &&
          rows.length < 100 && Number.isFinite(reportedTotal) && reportedTotal > rows.length) {
        restartWithSmallPages = true;
        break;
      }
      if (rows.length < playerPageSize) {
        // Some versions of the API silently cap size=100 and omit total metadata.
        // Probe page 2 only in that ambiguous case. If it contains rows, restart
        // with the conservative size=10 pagination; if it is empty, page 1 was
        // the complete result and we avoid an unnecessary full fallback.
        const totalIsKnown = totalValue !== undefined && totalValue !== null && String(totalValue).trim() !== "" && Number.isFinite(reportedTotal);
        if (!usedFallbackPageSize && pass === 0 && playerPageSize === 100 &&
            page === 1 && !totalIsKnown) {
          const probeRes = await safeCapture("players_page_2_size_100_probe","player_basic",
            PLAYER_PAGE.replace("seasonId=2286","seasonId="+encodeURIComponent(seasonId)),{
              competitionId:COMPETITION_ID,seasonId,phaseId,teamId:"0",foreign:"0",
              position:"",roundSta,roundEnd,countType:"1",
              page:"2",size:"100",sort:"pts"
            });
          const probePayload = asData(probeRes);
          const probeRows = probeRes?.ok ? findArray(probePayload,["list","rows","records","players","data"]) : [];
          if (probeRows.length) {
            restartWithSmallPages = true;
            break;
          }
        }
        break;
      }
    }
    if (!restartWithSmallPages) break;
    // The server may cap/ignore a large page size. Restart using the known
    // conservative page size rather than silently losing players.
    usedFallbackPageSize = true;
    playerPageSize = 10;
    playerPageLimit = 200;
  }
  const playerIds = [...new Set(playerRows.map(x=>x.playerId ?? x.id).filter(x=>x!==undefined && x!==null).map(String))];

  // Discovery stores the verified player IDs. Player profiles and statistics are processed by separate durable tasks.
  const successfulSnapshots = snapshotsSaved + duplicates;
  // A discovery run is complete only after it has found the official player IDs.
  // Schedule fixtures and match details belong to their own independent tasks.
  const collectionIncomplete = playerIds.length === 0;
  const status = successfulSnapshots === 0
    ? "failed"
    : (errors > 0 || collectionIncomplete)
      ? "partial"
      : "running";
  await persistRunLogs();
  await db.prepare("UPDATE sync_runs SET status=?,records_read=?,records_written=?,message=?,finished_at=CURRENT_TIMESTAMP WHERE id=?")
    .bind(status,recordsDetected,snapshotsSaved,JSON.stringify({results,duplicates,phaseId,currentRound,scheduleRounds:rounds.length,playerIds}).slice(0,4000),runId).run();
  return {season,runId,status,recordsDetected,snapshotsSaved,duplicates,errors,requestsPaused,phaseId,currentRound,
    scheduleRoundsCollected:rounds.length,
    matchesFound:scheduleResults.length,
    playerIdsCollected:playerIds.length,
    playerIds,
    results};
}


// Persist the season-level player statistics shape used by the official WCBA
// player page. Its source code reads res.data.seaons[0] (official spelling).
// Keep the source selectors and the original metric object intact; do not
// invent metric names or reinterpret the official values.
async function upsertWcbaPlayerSeasonStats(db, externalPlayerId, payload, phaseId, dataType, countType, context) {
  if (payload?.status !== 0) throw new Error("player_statistics 业务状态不是 0");
  const seasonRows = payload?.data?.seaons;
  if (!Array.isArray(seasonRows)) throw new Error("player_statistics 缺少官方页面使用的 data.seaons 数组");
  if (!seasonRows.length) return { rows: 0, empty: true };
  if (!context?.seasonId || !context?.playerId) {
    throw new Error("球员统计批量映射缺少 seasonId/playerId：" + String(externalPlayerId));
  }

  // IDs and season membership are preloaded once for the whole player batch.
  // The official dataType/countType selectors and raw metric object stay unchanged.
  const sourceCountType = String(dataType) + ":" + String(countType);
  const metrics = seasonRows[0];
  if (!metrics || typeof metrics !== "object" || Array.isArray(metrics)) {
    throw new Error("player_statistics data.seaons[0] 不是统计对象");
  }
  await db.prepare(
    "INSERT INTO player_season_stats(season_id,player_id,team_id,phase_id,count_type,stats_json) VALUES(?,?,?,?,?,?) ON CONFLICT(season_id,player_id,phase_id,count_type) DO UPDATE SET team_id=excluded.team_id,stats_json=excluded.stats_json,updated_at=CURRENT_TIMESTAMP"
  ).bind(
    context.seasonId, context.playerId, context.teamId ?? null, String(phaseId),
    sourceCountType, JSON.stringify({ dataType: String(dataType), countType: String(countType), metrics })
  ).run();
  return { rows: 1, empty: false };
}

/**
 * Process a bounded player batch in its own Pages Function invocation.
 * Successful snapshots are reused; failed/missing requests are retried.
 */
export async function collectWcbaPlayerBatch(db, { playerIds, offset = 0, runId, batchSize = 5, phaseId = "", seasonId = SEASON_ID, seasonName = "2026-2027", requestId = "", collectionMode = "all" }) {
  if (!["all","player_profiles","player_statistics"].includes(collectionMode)) throw new Error("不支持的球员采集任务类型");
  seasonId = String(seasonId);
  if (!Array.isArray(playerIds) || !playerIds.length) throw new Error("player_ids 必须是非空数组");
  // 球员基本资料接口 player_header 不依赖 phaseId；缺少 phaseId 时仍完成资料采集，
  // 仅跳过依赖赛段的统计接口，避免赛程参数问题阻断球员档案。
  const verifiedPhaseId = phaseId === undefined || phaseId === null ? "" : String(phaseId).trim();
  if (!Number.isInteger(offset) || offset < 0 || offset >= playerIds.length) throw new Error("offset 超出球员列表范围");
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 5) throw new Error("batch_size 必须为 1–5");
  if (!Number.isInteger(Number(runId)) || Number(runId) <= 0) throw new Error("run_id 无效");
  const ids = [...new Set(playerIds.map(x => String(x)).filter(Boolean))];
  const batch = ids.slice(offset, offset + batchSize);
  const results = [];
  let snapshotsSaved = 0, reused = 0, errors = 0, recordsDetected = 0, profilesCompleted = 0, profilesUpserted = 0, statisticsCompleted = 0, statsRowsWritten = 0, requestsPaused = false, requestsCancelled = false;

  // Resolve the season and every player in this invocation with bounded queries,
  // rather than repeating the same lookups for each of the up to four stat types.
  const seasonRow = await db.prepare("SELECT id FROM seasons WHERE competition_id='56' AND official_season_id=?").bind(seasonId).first();
  if (!seasonRow) throw new Error("WCBA 赛季尚未初始化，无法采集球员数据");
  const placeholders = batch.map(() => "?").join(",");
  const playerRows = await db.prepare(
    "SELECT p.id,p.profile_status,e.external_id,pts.player_id AS season_member_id,pts.team_id FROM players p JOIN player_external_ids e ON e.player_id=p.id LEFT JOIN player_team_seasons pts ON pts.season_id=? AND pts.player_id=p.id WHERE e.source='wcba' AND e.external_id IN (" + placeholders + ")"
  ).bind(seasonRow.id,...batch).all();
  const playerByExternalId = new Map((playerRows.results || []).map(row => [String(row.external_id), {
    id:row.id, profileComplete:String(row.profile_status || "") === "complete", hasSeasonMembership:row.season_member_id !== null && row.season_member_id !== undefined, teamId:row.team_id ?? null
  }]));
  const statsWindowActive = verifiedPhaseId ? await hasRecentPlayerStatsWindow(db, seasonId, verifiedPhaseId) : false;

  for (const playerId of batch) {
    // Existing profile and stat completeness is checked from the batch-level maps.
    const existingPlayer = playerByExternalId.get(playerId) || null;
    const existingSeasonMembership = existingPlayer?.hasSeasonMembership ? true : null;
    let playerContext = existingPlayer ? { seasonId:seasonRow.id, playerId:existingPlayer.id, teamId:existingPlayer.teamId } : null;
    const sourcePage = "https://www.cba.net.cn/wcbaqyzhsj/index.jhtml?competitionId=56&seasonId=" + encodeURIComponent(seasonId) + "&playerId=" + encodeURIComponent(playerId);
    const requests = [];
    if (collectionMode !== "player_statistics") {
      if (!existingPlayer || !existingSeasonMembership || !existingPlayer.profileComplete) {
        requests.push({key:"player_header",params:{seasonId,playerId},label:"player_header_"+playerId});
      } else {
        profilesCompleted++;
        results.push({label:"player_header_"+playerId,key:"player_header",ok:true,skipped:true,reason:"球员档案及该赛季球队归属均已存在"});
      }
    }
    if (collectionMode === "player_statistics" && !existingPlayer) {
      errors++;
      results.push({label:"player_stats_"+playerId,key:"player_statistics",ok:false,error:"球员档案尚未入库；请先完成球员资料采集任务"});
      continue;
    }
    if (collectionMode !== "player_profiles" && verifiedPhaseId && !statsWindowActive) {
      results.push({label:"player_stats_"+playerId,key:"player_statistics",ok:true,skipped:true,reason:"该赛段没有今天至过去三天内的比赛；按北京时间复用已有统计"});
    }
    if (collectionMode !== "player_profiles" && verifiedPhaseId && statsWindowActive) {
      for (const dataType of ["1","2"]) {
        const countTypes = dataType === "1" ? ["0","1","2"] : ["1"];
        for (const countType of countTypes) {
          const sourceCountType = dataType + ":" + countType;
          // Season statistics can change after every game. Existing rows are
          // updated from a fresh official response on each new statistics task.
          requests.push({
            key:"player_statistics",params:{seasonId,phaseId:verifiedPhaseId,playerId,dataType,countType},
            label:"player_stats_"+playerId+"_d"+dataType+"_c"+countType
          });
        }
      }
    }
    for (const req of requests) {
      if (requestsPaused || requestsCancelled) break;
      try {
        const currentTask = await db.prepare("SELECT status FROM wcba_collection_tasks WHERE run_id=?").bind(Number(runId)).first();
        if (currentTask?.status === "cancelled") { requestsCancelled = true; break; }
        const requestJson = JSON.stringify(req.params);
        const endpointPrefix = req.key === "player_header" ? "https://www.cba.net.cn/datahub/cbamatch/player/playerheader" : "https://www.cba.net.cn/datahub/cbamatch/player/playerstatistics";
        const endpointUpperBound = endpointPrefix + "\uffff";
        const prior = await db.prepare("SELECT id,parse_status,raw_json FROM raw_api_snapshots WHERE endpoint COLLATE NOCASE >= ? AND endpoint COLLATE NOCASE < ? AND request_params=? ORDER BY id DESC LIMIT 1")
          .bind(endpointPrefix, endpointUpperBound, requestJson).first();
        if (prior?.parse_status === "captured" && req.key !== "player_statistics") {
          reused++;
          if (req.key === "player_header") {
            profilesCompleted++;
            try { const profile = await upsertWcbaPlayerProfile(db, JSON.parse(prior.raw_json), seasonId, seasonName); playerContext = { seasonId:seasonRow.id, playerId:profile.playerId, teamId:null }; const membership = await db.prepare("SELECT team_id FROM player_team_seasons WHERE season_id=? AND player_id=?").bind(seasonRow.id,profile.playerId).first(); playerContext.teamId = membership?.team_id ?? null; profilesUpserted++; }
            catch (e) { errors++; results.push({label:req.label,key:req.key,ok:false,reused:true,snapshotId:prior.id,error:"正式入库失败："+String(e?.message||e).slice(0,200)}); continue; }
          } else {
            const savedPayload = JSON.parse(prior.raw_json);
            const persisted = await upsertWcbaPlayerSeasonStats(db, playerId, savedPayload, verifiedPhaseId, req.params.dataType, req.params.countType, playerContext);
            statisticsCompleted++;
            statsRowsWritten += persisted.rows;
          }
          results.push({label:req.label,key:req.key,ok:true,reused:true,snapshotId:prior.id,recordsDetected:0,...(req.key==="player_header"?{imported:true}:req.key==="player_statistics"?{normalized:true}:{})});
          continue;
        }
        const requestStartedAt = Date.now();
        const result = await probeWcbaEndpoint({key:req.key,params:req.params,sourcePage,db});
        const raw = result.jsonValid ? JSON.stringify(result.data) : JSON.stringify({nonJsonResponse:result.rawBody.slice(0,100000)});
        if (raw.length > 900000) throw new Error("响应超过 D1 单条安全存储限制，未保存");
        const digest = await sha256(raw);
        const duplicate = await db.prepare("SELECT id FROM raw_api_snapshots WHERE endpoint=? AND request_params=? AND response_sha256=? LIMIT 1")
          .bind(result.endpoint,requestJson,digest).first();
        let snapshotId = duplicate?.id ?? null;
        if (duplicate) reused++;
        else {
          const status = result.ok ? "captured" : "http_error";
          const message = result.ok ? "WCBA 原始响应已保存；待字段映射" : "HTTP "+result.httpStatus+"；业务状态="+String(result.data?.status)+"；响应已保存供诊断";
          const ins = await db.prepare("INSERT INTO raw_api_snapshots(endpoint,request_params,object_key,response_sha256,parse_status,parse_message,raw_json) VALUES(?,?,?,?,?,?,?)")
            .bind(result.endpoint,requestJson,"d1-json:"+req.label,digest,status,message,raw).run();
          snapshotId = ins.meta?.last_row_id;
          snapshotsSaved++;
        }
        const count = result.ok ? countArrays(result.data) : 0;
        recordsDetected += count;
        if (!result.ok) errors++;
        else if (req.key === "player_header") {
          profilesCompleted++;
          try { const profile = await upsertWcbaPlayerProfile(db, result.data, seasonId, seasonName); playerContext = { seasonId:seasonRow.id, playerId:profile.playerId, teamId:null }; const membership = await db.prepare("SELECT team_id FROM player_team_seasons WHERE season_id=? AND player_id=?").bind(seasonRow.id,profile.playerId).first(); playerContext.teamId = membership?.team_id ?? null; profilesUpserted++; }
          catch (e) { errors++; results.push({label:req.label,key:req.key,ok:false,httpStatus:result.httpStatus,snapshotId,recordsDetected:count,error:"正式入库失败："+String(e?.message||e).slice(0,200)}); continue; }
        } else {
          const persisted = await upsertWcbaPlayerSeasonStats(db, playerId, result.data, verifiedPhaseId, req.params.dataType, req.params.countType, playerContext);
          statisticsCompleted++;
          statsRowsWritten += persisted.rows;
        }
        results.push({label:req.label,key:req.key,ok:result.ok,httpStatus:result.httpStatus,apiStatus:result.data?.status,snapshotId,recordsDetected:count,requestUrl:result.endpoint,responseBytes:result.rawBody?.length||0,responseSha256:digest,durationMs:Date.now()-requestStartedAt,attemptCount:result.attemptCount,...(req.key==="player_header"?{imported:true}:req.key==="player_statistics"?{normalized:true}:{ }),...(!result.ok?{error:"接口未成功；HTTP "+result.httpStatus+"；业务状态="+String(result.data?.status)}:{})});
      } catch (e) {
        if (e?.code === "WCBA_PAUSED") {
          requestsPaused = true;
          results.push({label:req.label,key:req.key,ok:false,paused:true,error:String(e?.message||e).slice(0,300),errorType:String(e?.name||"Error"),errorMessage:String(e?.message||e).slice(0,500),stackTrace:String(e?.stack||"").slice(0,1800)});
          break;
        }
        errors++;
        results.push({label:req.label,key:req.key,ok:false,error:String(e?.message||e).slice(0,300),errorType:String(e?.name||"Error"),errorMessage:String(e?.message||e).slice(0,500),stackTrace:String(e?.stack||"").slice(0,1800)});
      }
    }
    if (requestsPaused || requestsCancelled) break;
  }
  if (!verifiedPhaseId && collectionMode !== "player_profiles") results.push({label:"player_statistics",key:"player_statistics",ok:false,skipped:true,error:"未识别到官方 phaseId；球员统计任务暂缓"});
  const nextOffset = requestsPaused ? offset : offset + batch.length;
  const done = !requestsPaused && nextOffset >= ids.length;
  const priorRun = await db.prepare("SELECT status FROM sync_runs WHERE id=?").bind(Number(runId)).first();
  const finalStatus = priorRun?.status === "cancelled" || requestsCancelled ? "cancelled" : requestsPaused ? "partial" : done ? (errors > 0 || priorRun?.status === "partial" ? "partial" : "completed") : "running";
  await db.prepare("UPDATE sync_runs SET records_read=COALESCE(records_read,0)+?,records_written=COALESCE(records_written,0)+?,message=?,status=?,finished_at=CASE WHEN ?=1 THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id=?")
    .bind(recordsDetected,snapshotsSaved,JSON.stringify({playerBatch:{offset,nextOffset,total:ids.length,errors}}).slice(0,4000),finalStatus,done?1:0,Number(runId)).run();
  const logSeason = await db.prepare("SELECT id FROM seasons WHERE competition_id='56' AND official_season_id=?").bind(seasonId).first();
  for (const item of results) {
    const label = String(item.label || "unknown");
    const playerMatch = label.match(/_(\d+)(?:_|$)/);
    const statMatch = label.match(/^player_stats_(\d+)_d(\d+)_c(\d+)$/);
    const headerMatch = label.match(/^player_header_(\d+)$/);
    const requestParams = statMatch
      ? {seasonId,phaseId:verifiedPhaseId,playerId:statMatch[1],dataType:statMatch[2],countType:statMatch[3]}
      : headerMatch ? {seasonId,playerId:headerMatch[1]} : {};
    await writeWcbaCollectionLog(db,{runId:Number(runId),seasonId:logSeason?.id??null,stage:"player_batch",key:item.key,label,playerExternalId:statMatch?.[1]||headerMatch?.[1]||playerMatch?.[1]||null,requestParams,httpStatus:item.httpStatus,apiStatus:item.apiStatus,snapshotId:item.snapshotId,outcome:item.ok?(item.skipped?"skipped":item.reused?"reused":"success"):item.paused?"paused":"failed",detail:item,taskType:collectionMode==="all"?(item.key==="player_header"?"players":"player_statistics"):collectionMode,requestId,requestUrl:item.requestUrl,requestMethod:"GET",responseBytes:item.responseBytes,responseSha256:item.responseSha256,errorType:item.errorType,errorMessage:item.errorMessage||item.error,stackTrace:item.stackTrace,durationMs:item.durationMs,attemptNo:item.attemptCount});
  }
  return {runId:Number(runId),offset,nextOffset,total:ids.length,batchSize:batch.length,done,status:finalStatus,requestsPaused,snapshotsSaved,reused,recordsDetected,profilesCompleted,profilesUpserted,statisticsCompleted,statsRowsWritten,statisticsSkipped:!verifiedPhaseId,errors,results};
}
