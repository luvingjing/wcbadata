import { probeWcbaEndpoint } from "./wcba-source.js";
import { upsertWcbaTeamStandings, persistWcbaMatchDetails } from "./wcba-collector.js";

const COMPETITION_ID = "56";
const SCHEDULE_PAGE = "https://www.cba.net.cn/wcbascsg/index.jhtml?competitionId=56&seasonId=2286";
const PLAYER_PAGE = "https://www.cba.net.cn/wcbasjzx/index.jhtml?competitionId=56&seasonId=2286";
const RANK_PAGE = "https://www.cba.net.cn/wcbapxb/index.jhtml?competitionId=56&seasonId=2286";

const findArray = (v, keys, depth = 0) => {
  if (depth > 8 || v == null || typeof v !== "object") return [];
  if (Array.isArray(v)) return depth === 0 ? v : [];
  for (const key of keys) if (Array.isArray(v[key])) return v[key];
  for (const child of Object.values(v)) {
    if (child && typeof child === "object" && !Array.isArray(child)) {
      const found = findArray(child, keys, depth + 1);
      if (found.length) return found;
    }
  }
  return [];
};
const findValue = (v, keys, depth = 0) => {
  if (depth > 6 || v == null || typeof v !== "object") return undefined;
  for (const key of keys) if (v[key] !== undefined && v[key] !== null && v[key] !== "") return v[key];
  for (const child of Object.values(v)) {
    const found = findValue(child, keys, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
};
const extractGames = payload => findArray(payload, ["list","rows","records","matches","matchList","data"]).flatMap(group =>
  group && typeof group === "object" && Array.isArray(group.games)
    ? group.games.map(game => ({ ...game, _scheduleDate: group.date ?? null }))
    : [group]
);
const sha256 = async value => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, "0")).join("");
};
const pageFor = (key, seasonId) => {
  const base = key === "phase" || key === "schedules" || key === "schedule_menus" || key.startsWith("match_") ? SCHEDULE_PAGE : key.startsWith("team_") ? RANK_PAGE : PLAYER_PAGE;
  return base.replace("seasonId=2286", "seasonId=" + encodeURIComponent(String(seasonId)));
};

async function writeLog(db, task, requestId, key, label, params, result, snapshotId, startedAt, error = null) {
  const detail = { endpointKey:key, requestParams:params, snapshotId, ...(error ? { error:String(error.message || error), stack:String(error.stack || "").slice(0,1800) } : {}) };
  await db.prepare(
    "INSERT INTO wcba_collection_logs(run_id,season_id,stage,endpoint_key,label,request_params,http_status,api_status,snapshot_id,outcome,detail_json,task_type,request_id,request_url,request_method,response_bytes,response_sha256,error_type,error_message,stack_trace,duration_ms,attempt_no) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
  ).bind(
    task.run_id, task.season_id, "independent_" + task.task_type, key, label, JSON.stringify(params || {}),
    Number.isFinite(result?.httpStatus) ? result.httpStatus : null,
    result?.data?.status === undefined ? null : String(result.data.status),
    snapshotId, error ? "failed" : result?.ok ? "success" : "failed", JSON.stringify(detail).slice(0,12000),
    task.task_type, requestId, result?.endpoint || null, "GET",
    Number.isFinite(result?.rawBody?.length) ? result.rawBody.length : null,
    result?.responseSha256 || null, error?.name || null, error ? String(error.message || error).slice(0,1000) : (!result?.ok ? String(result?.data?.message || "接口返回失败").slice(0,1000) : null),
    error ? String(error.stack || "").slice(0,3000) : null,
    Date.now() - startedAt, Number(result?.attemptCount || 1)
  ).run();
}

async function capture(db, task, requestId, key, label, page, params) {
  const startedAt = Date.now();
  let result = null;
  try {
    result = await probeWcbaEndpoint({ key, params, sourcePage:page, db });
    const raw = result.jsonValid ? JSON.stringify(result.data) : JSON.stringify({ nonJsonResponse:result.rawBody.slice(0,100000) });
    if (raw.length > 900000) throw new Error("响应超过 D1 单条安全存储限制，未保存");
    const digest = await sha256(raw);
    result.responseSha256 = digest;
    const requestJson = JSON.stringify(params || {});
    const existing = await db.prepare("SELECT id FROM raw_api_snapshots WHERE endpoint=? AND request_params=? AND response_sha256=? LIMIT 1")
      .bind(result.endpoint, requestJson, digest).first();
    let snapshotId = existing?.id ?? null;
    if (!existing) {
      const inserted = await db.prepare("INSERT INTO raw_api_snapshots(endpoint,request_params,object_key,response_sha256,parse_status,parse_message,raw_json) VALUES(?,?,?,?,?,?,?)")
        .bind(result.endpoint, requestJson, "d1-json:" + label, digest, result.ok ? "captured" : "http_error",
          result.ok ? "独立采集响应已保存" : "HTTP " + result.httpStatus + "；业务状态=" + String(result.data?.status), raw).run();
      snapshotId = inserted.meta?.last_row_id ?? null;
    }
    await writeLog(db, task, requestId, key, label, params, result, snapshotId, startedAt);
    return { ...result, snapshotId, responseSha256:digest };
  } catch (error) {
    await writeLog(db, task, requestId, key, label, params, result, null, startedAt, error).catch(() => {});
    throw error;
  }
}

async function currentRound(db, task, requestId) {
  const seasonId = task.official_season_id;
  const latestSchedule = await capture(db, task, requestId, "match_lastly_schedule", "latest_match_schedule", pageFor("schedules", seasonId), { competitionId:COMPETITION_ID });
  const latestRank = await capture(db, task, requestId, "match_lastly", "latest_match", pageFor("team_rank_wcba", seasonId), { competitionId:COMPETITION_ID });
  return findValue(latestSchedule.data, ["currentMatchRound"]) ?? findValue(latestRank.data, ["currentMatchRound"]);
}

async function saveTeamProfiles(db, seasonDbId, payload) {
  if (payload?.status !== 0 || !Array.isArray(payload.data)) throw new Error("球队资料响应缺少官方 data 分组数组");
  let written = 0;
  for (const group of payload.data) {
    if (!Array.isArray(group?.datas)) continue;
    for (const row of group.datas) {
      if (row?.teamId === undefined || row?.teamId === null || !String(row.teamName || "").trim()) continue;
      await db.prepare("INSERT INTO teams(official_team_id,name,logo_key) VALUES(?,?,NULL) ON CONFLICT(official_team_id) DO UPDATE SET name=excluded.name")
        .bind(String(row.teamId), String(row.teamName).trim()).run();
      const team = await db.prepare("SELECT id FROM teams WHERE official_team_id=?").bind(String(row.teamId)).first();
      if (!team) throw new Error("球队写入后无法读取：" + row.teamId);
      await db.prepare("INSERT OR IGNORE INTO team_seasons(season_id,team_id) VALUES(?,?)").bind(seasonDbId, team.id).run();
      written++;
    }
  }
  return written;
}

async function scheduleFixtures(db, seasonId) {
  const rows = await db.prepare("SELECT raw_json FROM raw_api_snapshots WHERE endpoint LIKE ? AND endpoint LIKE ? ORDER BY id ASC")
    .bind("%/matchschedules%", "%seasonId=" + String(seasonId) + "%").all();
  const seen = new Set();
  const games = [];
  for (const row of rows.results || []) {
    let payload;
    try { payload = JSON.parse(row.raw_json || "null"); } catch { continue; }
    for (const game of extractGames(payload?.data ?? payload)) {
      const id = String(game?.gameId ?? game?.matchId ?? game?.id ?? "");
      if (!id || seen.has(id)) continue;
      seen.add(id);
      games.push(game);
    }
  }
  return games;
}

export async function runWcbaDomainTask(db, task, requestId) {
  const seasonId = String(task.official_season_id);
  const seasonDbId = Number(task.season_id);
  const cursor = (() => { try { return JSON.parse(task.cursor_json || "{}"); } catch { return {}; } })();
  let requestCount = 0, successCount = 0, errorCount = 0, snapshotCount = 0, requestsPaused = false;
  const errorMessages = [];
  const runCapture = async (...args) => {
    requestCount++;
    try {
      const result = await capture(db, task, requestId, ...args);
      successCount += result.ok ? 1 : 0;
      snapshotCount += result.snapshotId ? 1 : 0;
      if (!result.ok) {
        const error = new Error("接口 " + result.endpointKey + " 返回失败；HTTP " + result.httpStatus + "；业务状态=" + String(result.data?.status));
        error.wcbaCounted = true;
        errorCount++;
        errorMessages.push(error.message);
        throw error;
      }
      return result;
    } catch (error) {
      if (error?.code === "WCBA_PAUSED") requestsPaused = true;
      if (!error?.wcbaCounted) {
        errorCount++;
        errorMessages.push(String(error?.message || error));
      }
      throw error;
    }
  };

  if (task.task_type === "season_phase") {
    const phase = await runCapture("match_phase_menus", "phase_menus", pageFor("phase", seasonId), {});
    const latestSchedule = await runCapture("match_lastly_schedule", "latest_match_schedule", pageFor("schedules", seasonId), { competitionId:COMPETITION_ID });
    const latestPlayer = await runCapture("match_lastly", "player_latest_match", pageFor("player", seasonId), { competitionId:COMPETITION_ID });
    const latestRank = await runCapture("match_lastly", "latest_match", pageFor("team_rank_wcba", seasonId), { competitionId:COMPETITION_ID });
    const phaseId = findValue(latestPlayer.data, ["currentPhaseId","phaseId"]) ??
      findValue(latestSchedule.data, ["currentPhaseId","phaseId"]) ??
      findValue(latestRank.data, ["currentPhaseId","phaseId"]) ??
      findValue(phase.data, ["phaseId","id"]) ?? task.phase_id ?? "";
    const round = findValue(latestSchedule.data, ["currentMatchRound"]) ?? findValue(latestRank.data, ["currentMatchRound"]) ?? null;
    return { done:true, nextOffset:1, total:1, cursor:{ phase_id:String(phaseId || ""), current_round:round }, phaseId:String(phaseId || ""), currentRound:round, requestCount, successCount, errorCount, snapshotCount, requestsPaused };
  }

  if (task.task_type === "schedules") {
    let rounds = Array.isArray(cursor.rounds) ? cursor.rounds : [];
    let index = Number(cursor.round_index || 0);
    if (!rounds.length) {
      const menus = await runCapture("schedule_menus", "schedule_menus", pageFor("schedules", seasonId), {
        competitionId:COMPETITION_ID, ...(task.phase_id ? { phaseId:task.phase_id } : {})
      });
      rounds = findArray(menus.data?.data ?? menus.data, ["rounds"]).map(x => x?.roundId).filter(x => x !== undefined && x !== null && String(x) !== "").map(String);
      if (!rounds.length) throw new Error("官方赛程菜单没有返回可用 roundId；未猜测轮次");
    }
    if (index < rounds.length) {
      const roundId = rounds[index];
      await runCapture("schedules", "schedule_round_" + roundId, pageFor("schedules", seasonId), {
        competitionId:COMPETITION_ID, ...(task.phase_id ? { phaseId:task.phase_id } : {}), roundId, teamId:""
      });
      index++;
    }
    return { done:index >= rounds.length, nextOffset:index, total:rounds.length, cursor:{ rounds, round_index:index }, requestCount, successCount, errorCount, snapshotCount };
  }

  if (task.task_type === "matches") {
    const games = await scheduleFixtures(db, seasonId);
    if (!games.length) throw new Error("未找到本赛季赛程原始快照；请先完成赛程采集任务");
    const index = Number(task.next_offset || 0);
    if (index >= games.length) return { done:true, nextOffset:index, total:games.length, cursor:{ match_count:games.length }, requestCount, successCount, errorCount, snapshotCount };
    const game = games[index];
    const matchId = game.matchId ?? game.id, gameId = game.gameId;
    if (matchId === undefined || gameId === undefined) throw new Error("赛程记录缺少官方 matchId/gameId，不能猜测");
    const detailPage = "https://www.cba.net.cn/wcbascsgqdsj/index.jhtml?gameId=" + encodeURIComponent(gameId) +
      "&matchId=" + encodeURIComponent(matchId) + "&seasonId=" + encodeURIComponent(seasonId) + "&competitionId=56";
    const scores = await runCapture("match_scores", "match_scores_" + gameId, detailPage, { matchId:String(matchId), gameId:String(gameId) });
    let team = null, process = null;
    try { team = await runCapture("match_team_data", "match_team_data_" + gameId, detailPage, { gameId:String(gameId) }); } catch (e) { /* retain the score result and full failure log */ }
    try { process = await runCapture("match_score_process", "match_score_process_" + gameId, detailPage, { gameId:String(gameId) }); } catch (e) { /* retain the score result and full failure log */ }
    const persisted = await persistWcbaMatchDetails(db, seasonDbId, task.phase_id, game, scores.data, team?.data ?? null, process?.data ?? null);
    const nextOffset = errorCount ? index : index + 1;
    return { done:nextOffset >= games.length, nextOffset, total:games.length, cursor:{ match_count:games.length }, persisted, requestCount, successCount, errorCount, errorMessage:errorMessages.join("; "), snapshotCount, requestsPaused };
  }

  if (task.task_type === "team_profiles" || task.task_type === "team_statistics") {
    const round = await currentRound(db, task, requestId);
    if (round === undefined || round === null || String(round) === "") throw new Error("官方响应没有 currentMatchRound；未猜测排名轮次");
    const standings = await runCapture("team_rank_wcba", "team_standings", RANK_PAGE.replace("seasonId=2286", "seasonId=" + encodeURIComponent(seasonId)), {
      competitionId:COMPETITION_ID, round:String(round)
    });
    let rowsWritten = 0;
    if (task.task_type === "team_profiles") rowsWritten = await saveTeamProfiles(db, seasonDbId, standings.data);
    else rowsWritten = (await upsertWcbaTeamStandings(db, standings.data, round, seasonId)).rows;
    return { done:true, nextOffset:1, total:1, cursor:{ current_round:String(round), rows_written:rowsWritten }, rowsWritten, currentRound:round, requestCount, successCount, errorCount, snapshotCount };
  }

  throw new Error("不支持的独立采集任务类型：" + task.task_type);
}
