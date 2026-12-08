import { probeWcbaEndpoint } from "./wcba-source.js";
import { wcbaGameDayDelta, wcbaGameHasStarted, wcbaHasRecentOrUndatedGame } from "./wcba-time.js";
import { upsertWcbaHomeTeamStandings, persistWcbaMatchDetails, persistWcbaPlayerMatchStats } from "./wcba-collector.js";

const COMPETITION_ID = "56";
const SCHEDULE_PAGE = "https://www.cba.net.cn/wcbascsg/index.jhtml?competitionId=56&seasonId=2286";
const PLAYER_PAGE = "https://www.cba.net.cn/wcbasjzx/index.jhtml?competitionId=56&seasonId=2286";
const RANK_PAGE = "https://www.cba.net.cn/wcbapxb/index.jhtml?competitionId=56&seasonId=2286";
const TEAM_PAGE = "https://www.cba.net.cn/wcbaqd/index.jhtml?competitionId=56&seasonId=2286";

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
    ? group.games.map(game => ({
        ...game,
        roundId:game.roundId ?? game.round_id ?? group.roundId ?? group.round_id ?? null,
        _scheduleDate:game._scheduleDate ?? group.date ?? group.matchDate ?? group.gameDate ?? group.scheduleDate ?? null
      }))
    : [group]
);
const sha256 = async value => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, "0")).join("");
};
const pageFor = (key, seasonId) => {
  const base = key === "team_items" ? TEAM_PAGE : key === "phase" || key === "schedules" || key === "schedule_menus" || key.startsWith("match_") ? SCHEDULE_PAGE : key.startsWith("team_") ? RANK_PAGE : PLAYER_PAGE;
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

function inspectScheduleMenuPayload(payload) {
  const roundArrays = [];
  const roundLikeObjects = [];
  const visit = (value, path = "$", depth = 0) => {
    if (depth > 9 || value == null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.slice(0, 8).forEach((item, index) => visit(item, path + "[" + index + "]", depth + 1));
      return;
    }
    if (Array.isArray(value.rounds)) {
      roundArrays.push({
        path: path + ".rounds",
        count: value.rounds.length,
        sample: value.rounds.slice(0, 5).map(row => ({
          keys: row && typeof row === "object" ? Object.keys(row).slice(0, 20) : [],
          roundId: row?.roundId ?? null,
          id: row?.id ?? null,
          roundName: row?.roundName ?? null,
          name: row?.name ?? null
        }))
      });
    }
    if (value.roundId !== undefined || value.roundName !== undefined) {
      roundLikeObjects.push({
        path,
        keys: Object.keys(value).slice(0, 20),
        roundId: value.roundId ?? null,
        id: value.id ?? null,
        roundName: value.roundName ?? null,
        name: value.name ?? null
      });
    }
    for (const [key, child] of Object.entries(value)) {
      if (child && typeof child === "object") visit(child, path + "." + key, depth + 1);
    }
  };
  visit(payload);
  const data = payload?.data;
  return {
    payloadType: Array.isArray(payload) ? "array" : payload === null ? "null" : typeof payload,
    rootKeys: payload && typeof payload === "object" && !Array.isArray(payload) ? Object.keys(payload).slice(0, 40) : [],
    dataType: Array.isArray(data) ? "array" : data === null || data === undefined ? String(data) : typeof data,
    dataKeys: data && typeof data === "object" && !Array.isArray(data) ? Object.keys(data).slice(0, 40) : [],
    roundArrays,
    roundLikeObjects: roundLikeObjects.slice(0, 12)
  };
}

async function writeScheduleMenuParseLog(db, task, requestId, phase, result, diagnostics, rounds) {
  const usableRoundCount = rounds.length;
  const outcome = usableRoundCount > 0 ? "success" : "failed";
  const detail = {
    diagnosticType: "schedule_menu_parse",
    phaseId: String(phase.phase_id || ""),
    phaseName: String(phase.phase_name || ""),
    parserExpression: "findArray(menus.data?.data ?? menus.data, [\"rounds\"])",
    parsedRoundCount: usableRoundCount,
    parsedRounds: rounds.slice(0, 80),
    responseDiagnostics: diagnostics,
    note: usableRoundCount > 0 ? "已解析出官方轮次 ID" : "接口请求成功，但解析结果中没有可用 roundId"
  };
  await db.prepare(
    "INSERT INTO wcba_collection_logs(run_id,season_id,stage,endpoint_key,label,request_params,http_status,api_status,snapshot_id,outcome,detail_json,task_type,request_id,request_url,request_method,response_bytes,response_sha256,error_type,error_message,stack_trace,duration_ms,attempt_no) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
  ).bind(
    task.run_id, task.season_id, "independent_" + task.task_type, "schedule_menus_parse",
    "schedule_menus_parse_" + String(phase.phase_id || "unknown"),
    JSON.stringify({ competitionId:COMPETITION_ID, seasonId:String(task.official_season_id), phaseId:String(phase.phase_id || "") }),
    Number.isFinite(result?.httpStatus) ? result.httpStatus : null,
    result?.data?.status === undefined ? null : String(result.data.status),
    result?.snapshotId ?? null, outcome, JSON.stringify(detail).slice(0, 12000),
    task.task_type, requestId, result?.endpoint || null, "GET",
    Number.isFinite(result?.rawBody?.length) ? result.rawBody.length : null,
    result?.responseSha256 || null,
    usableRoundCount > 0 ? null : "ScheduleMenuParseError",
    usableRoundCount > 0 ? null : "官方轮次菜单请求成功，但未解析出可用 roundId；请检查 detail_json.responseDiagnostics",
    null, 0, Number(result?.attemptCount || 1)
  ).run();
}

async function capture(db, task, requestId, key, label, page, params) {
  const startedAt = Date.now();
  let result = null;
  try {
    const currentTask = await db.prepare("SELECT status FROM wcba_collection_tasks WHERE run_id=?").bind(task.run_id).first();
    if (currentTask?.status === "cancelled") {
      const stopped = new Error("任务已结束；已停止后续接口请求");
      stopped.code = "WCBA_CANCELLED";
      throw stopped;
    }
    // Match details are mutable during and after a game (score corrections,
    // delayed play-by-play events, and final box-score adjustments). Always
    // refresh these three endpoints on a newly started collection task.
    // Identical payloads remain deduplicated by response hash below.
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
    if (error?.code !== "WCBA_CANCELLED") {
      await writeLog(db, task, requestId, key, label, params, result, null, startedAt, error).catch(() => {});
    }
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
  if (payload?.status !== 0 || !Array.isArray(payload.data)) {
    throw new Error("球队资料响应缺少官方 data 数组，或接口 status 不为 0");
  }

  const validRows = [];
  const teamNames = new Map();
  for (const row of payload.data) {
    if (row?.teamId === undefined || row?.teamId === null || !String(row.teamName || "").trim()) continue;
    const officialTeamId = String(row.teamId);
    const teamName = String(row.teamName).trim();
    validRows.push({ officialTeamId, teamName });
    teamNames.set(officialTeamId, teamName);
  }
  if (!validRows.length) throw new Error("官方球队资料 data 数组中没有可写入的 teamId/teamName 记录");

  const teamUpserts = [...teamNames].map(([officialTeamId, teamName]) =>
    db.prepare("INSERT INTO teams(official_team_id,name,logo_key) VALUES(?,?,NULL) ON CONFLICT(official_team_id) DO UPDATE SET name=excluded.name")
      .bind(officialTeamId, teamName)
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

  const memberships = [...new Set(validRows.map(row => row.officialTeamId))].map(officialTeamId =>
    db.prepare("INSERT OR IGNORE INTO team_seasons(season_id,team_id) VALUES(?,?)")
      .bind(seasonDbId, teamIdByOfficialId.get(officialTeamId))
  );
  await db.batch(memberships);
  return validRows.length;
}
async function scheduleFixtures(db, seasonId) {
  const endpointPrefix = "https://www.cba.net.cn/datahub/cbamatch/games/matchschedules?competitionId=56";
  const rows = await db.prepare("SELECT raw_json,request_params FROM raw_api_snapshots WHERE endpoint COLLATE NOCASE >= ? AND endpoint COLLATE NOCASE < ? AND instr(endpoint, ?) > 0 ORDER BY id DESC")
    .bind(endpointPrefix, endpointPrefix + "\uffff", "seasonId=" + String(seasonId)).all();
  const seen = new Map();
  const games = [];
  for (const row of rows.results || []) {
    let payload, params = {};
    try { payload = JSON.parse(row.raw_json || "null"); } catch { continue; }
    try { params = JSON.parse(row.request_params || "{}"); } catch {}
    const phaseId = params.phaseId === undefined || params.phaseId === null ? "" : String(params.phaseId);
    for (const game of extractGames(payload?.data ?? payload)) {
      const id = String(game?.gameId ?? game?.matchId ?? game?.id ?? "");
      if (!id) continue;
      const candidate = { ...game, _wcbaPhaseId:phaseId };
      const priorIndex = seen.get(id);
      if (priorIndex === undefined) {
        seen.set(id, games.length);
        games.push(candidate);
        continue;
      }
      const prior = games[priorIndex];
      // When the same official game appears in an older unscoped snapshot and a
      // newer phase-scoped snapshot, retain the scoped record and its phase ID.
      if (!prior._wcbaPhaseId && phaseId) {
        games[priorIndex] = candidate;
        continue;
      }
      if (prior._wcbaPhaseId && !phaseId) continue;
      if (prior._wcbaPhaseId === phaseId) continue;
      // Preserve genuinely phase-scoped records separately if an official game ID
      // is ever reused across distinct phases; never collapse two explicit phases.
      const scopedKey = phaseId + ":" + id;
      if (phaseId && !seen.has(scopedKey)) {
        seen.set(scopedKey, games.length);
        games.push(candidate);
      }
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
      if (error?.code === "WCBA_CANCELLED") { requestCount--; throw error; }
      if (!error?.wcbaCounted) {
        errorCount++;
        errorMessages.push(String(error?.message || error));
      }
      throw error;
    }
  };

  if (task.task_type === "season_phase") {
    const phase = await runCapture("match_phase_menus", "phase_menus", pageFor("phase", seasonId), {});
    const phaseRows = findArray(phase.data, ["data","phases","phaseList","phaseMenus"]);
    const phases = phaseRows.map(row => ({
      phase_id:String(row?.phaseId ?? row?.id ?? "").trim(),
      phase_name:String(row?.phaseName ?? row?.name ?? "").trim()
    })).filter(row => row.phase_id);
    const latestSchedule = await runCapture("match_lastly_schedule", "latest_match_schedule", pageFor("schedules", seasonId), { competitionId:COMPETITION_ID });
    const latestPlayer = await runCapture("match_lastly", "player_latest_match", pageFor("player", seasonId), { competitionId:COMPETITION_ID });
    const latestRank = await runCapture("match_lastly", "latest_match", pageFor("team_rank_wcba", seasonId), { competitionId:COMPETITION_ID });
    const validPhaseIds = new Set(phases.map(item => String(item.phase_id)));
    const phaseCandidates = [
      findValue(latestPlayer.data, ["currentPhaseId","phaseId"]),
      findValue(latestSchedule.data, ["currentPhaseId","phaseId"]),
      findValue(latestRank.data, ["currentPhaseId","phaseId"])
    ].filter(value => value !== undefined && value !== null && String(value).trim() !== "").map(String);
    // Official "phaseId" fields on latest-match endpoints can describe a phase type
    // (for example 1 = regular season), not one of the concrete phase-menu IDs.
    // Accept a current phase only when it exists in the official phase menu.
    const phaseId = phaseCandidates.find(value => validPhaseIds.has(value)) ?? phases[0]?.phase_id ?? "";
    const round = findValue(latestSchedule.data, ["currentMatchRound"]) ?? findValue(latestRank.data, ["currentMatchRound"]) ?? null;
    if (!phases.length) throw new Error("官方 phasemenus 响应没有返回可识别的 phaseId 清单；未使用单个 currentPhaseId 代替全部赛段");
    return { done:true, nextOffset:phases.length, total:phases.length, cursor:{ phase_id:String(phaseId || ""), current_round:round, phases, phase_count:phases.length }, phaseId:String(phaseId || ""), currentRound:round, phases, requestCount, successCount, errorCount, snapshotCount, requestsPaused };
  }

  if (task.task_type === "schedules") {
    let phases = Array.isArray(cursor.phases) ? cursor.phases : [];
    let phaseIndex = Math.max(0, Number(cursor.phase_index || 0));
    // Do not carry next_offset forward from an ambiguous legacy flat-round cursor.
    // Its rounds have no phase ownership, so rediscovery starts progress at zero.
    const legacyPhaseId = String(task.phase_id || cursor.phase_id || "").trim();
    const hasExplicitPhaseCursor = phases.length > 0 || (Array.isArray(cursor.rounds) && !!legacyPhaseId);
    let completedRounds = Math.max(0, Number(cursor.completed_rounds ?? (hasExplicitPhaseCursor ? task.next_offset : 0)));
    let current = phases[phaseIndex] || null;

    // Backward compatibility: resume an older single-phase cursor only when its phase ID is explicit.
    // A legacy cursor without phaseId is ambiguous; rediscover official phases instead of issuing an unscoped request.
    if (!phases.length && Array.isArray(cursor.rounds)) {
      if (legacyPhaseId) {
        phases = [{ phase_id:legacyPhaseId, phase_name:"旧任务赛段", rounds:Array.isArray(cursor.rounds) ? cursor.rounds.map(x => typeof x === "object" ? x : ({ round_id:String(x), round_name:"" })) : [], round_index:Number(cursor.round_index || 0) }];
        current = phases[0];
      }
    }
    if (!phases.length) {
      const phaseResult = await runCapture("match_phase_menus", "phase_menus", pageFor("phase", seasonId), {});
      const phaseRows = findArray(phaseResult.data, ["data","phases","phaseList","phaseMenus"]);
      phases = phaseRows.map(row => ({
        phase_id:String(row?.phaseId ?? row?.id ?? "").trim(),
        phase_name:String(row?.phaseName ?? row?.name ?? "").trim(),
        rounds:[],
        round_index:0
      })).filter(row => row.phase_id);
      if (!phases.length) throw new Error("官方 phasemenus 没有返回可用 phaseId；赛程任务停止，未猜测赛段");
      phaseIndex = 0;
      current = phases[0];
    }

    if (phases.some(item => !String(item?.phase_id || "").trim())) {
      throw new Error("赛程游标中存在缺少 phase_id 的赛段；已停止请求，避免采集到错误赛段");
    }
    if (phaseIndex >= phases.length) {
      return { done:true, nextOffset:completedRounds, total:completedRounds, cursor:{ phases, phase_index:phaseIndex, completed_rounds:completedRounds }, requestCount, successCount, errorCount, snapshotCount };
    }
    // Process several official rounds per HTTP invocation. The source-facing
    // request limiter remains authoritative; batching only removes invocation/polling overhead.
    const maxRoundsPerInvocation = 5;
    let roundsProcessed = 0;
    while (phaseIndex < phases.length && roundsProcessed < maxRoundsPerInvocation) {
      current = phases[phaseIndex];
      if (!Array.isArray(current.rounds) || !current.rounds.length) {
        const menus = await runCapture("schedule_menus", "schedule_menus_" + current.phase_id, pageFor("schedules", seasonId), {
          competitionId:COMPETITION_ID, phaseId:current.phase_id
        });
        const menuPayload = menus.data?.data ?? menus.data;
        const menuDiagnostics = inspectScheduleMenuPayload(menuPayload);
        const roundRows = findArray(menuPayload, ["rounds"]);
        current.rounds = roundRows.map(row => ({
          round_id:String(row?.roundId ?? "").trim(),
          round_name:String(row?.roundName ?? row?.name ?? "").trim()
        })).filter(row => row.round_id);
        current.round_index = 0;
        await writeScheduleMenuParseLog(db, task, requestId, current, menus, menuDiagnostics, current.rounds)
          .catch(() => {});
        if (!current.rounds.length) {
          throw new Error("官方赛段 " + current.phase_name + "（" + current.phase_id + "）没有解析出可用 roundId；轮次菜单快照 ID=" + String(menus.snapshotId ?? "未知") + "；请查看 schedule_menus_parse 日志的 responseDiagnostics");
        }
      }

      // First try one phase-wide schedule request (omit roundId). Accept it only
      // when the returned rows explicitly cover every menu round; otherwise fall
      // back to the existing one-request-per-round path to avoid silent omissions.
      if (!current.batch_attempted && Number(current.round_index || 0) === 0) {
        current.batch_attempted = true;
        let batchAccepted = false;
        requestCount++;
        try {
          const batchResult = await capture(db, task, requestId, "schedules",
            "schedule_" + current.phase_id + "_all_rounds",
            pageFor("schedules", seasonId),
            { competitionId:COMPETITION_ID, phaseId:current.phase_id, teamId:"" });
          successCount += batchResult.ok ? 1 : 0;
          snapshotCount += batchResult.snapshotId ? 1 : 0;
          if (batchResult.ok) {
            const rows = extractGames(batchResult.data);
            const returnedRoundIds = new Set(rows.map(row =>
              String(row?.roundId ?? row?.round_id ?? row?.matchRoundId ?? "").trim()
            ).filter(Boolean));
            const expectedRoundIds = current.rounds.map(row => String(row.round_id));
            const gameIds = rows.map(row => String(row?.gameId ?? "").trim());
            const uniqueGameIds = new Set(gameIds.filter(Boolean));
            // If the batch response exposes a total, it must agree with the
            // number of returned fixtures. A page-truncated response can still
            // contain at least one fixture from every round, so round coverage
            // alone is not a sufficient completeness check.
            const reportedTotalRaw = findValue(batchResult.data,
              ["total","totalCount","recordsTotal","totalRecords","recordCount"]);
            const reportedTotal = Number(reportedTotalRaw);
            const totalIsConsistent = reportedTotalRaw === undefined ||
              !Number.isFinite(reportedTotal) || reportedTotal <= 0 ||
              reportedTotal === rows.length;
            const fixtureIdsAreComplete = rows.length > 0 &&
              gameIds.every(Boolean) && uniqueGameIds.size === rows.length;
            batchAccepted = expectedRoundIds.length > 0 &&
              expectedRoundIds.every(id => returnedRoundIds.has(id)) &&
              fixtureIdsAreComplete && totalIsConsistent;
          }
        } catch (batchError) {
          if (batchError?.code === "WCBA_PAUSED") requestsPaused = true;
          if (batchError?.code === "WCBA_CANCELLED") throw batchError;
          // Batch is an optimization probe, not a fatal error: use round requests.
        }
        if (batchAccepted) {
          completedRounds += current.rounds.length;
          roundsProcessed += current.rounds.length;
          current.round_index = current.rounds.length;
          phaseIndex++;
          if (phaseIndex >= phases.length || roundsProcessed >= maxRoundsPerInvocation) break;
          continue;
        }
        if (requestsPaused) break;
      }

      const roundIndex = Math.max(0, Number(current.round_index || 0));
      if (roundIndex >= current.rounds.length) {
        phaseIndex++;
        continue;
      }
      const round = current.rounds[roundIndex];
      await runCapture("schedules", "schedule_" + current.phase_id + "_round_" + round.round_id, pageFor("schedules", seasonId), {
        competitionId:COMPETITION_ID, phaseId:current.phase_id, roundId:round.round_id, teamId:""
      });
      current.round_index = roundIndex + 1;
      completedRounds++;
      roundsProcessed++;
      if (current.round_index >= current.rounds.length) phaseIndex++;
    }
    const done = phaseIndex >= phases.length;
    const totalRoundsKnown = phases.reduce((sum, item) => sum + (Array.isArray(item.rounds) ? item.rounds.length : 0), 0);
    return {
      done, nextOffset:completedRounds, total:Math.max(completedRounds, totalRoundsKnown),
      cursor:{ phases, phase_index:phaseIndex, completed_rounds:completedRounds },
      phaseId:phases[Math.min(phaseIndex, phases.length - 1)]?.phase_id || current?.phase_id || "",
      requestCount, successCount, errorCount, snapshotCount
    };
  }

  if (task.task_type === "player_match_data") {
    const games = await scheduleFixtures(db, seasonId);
    if (!games.length) throw new Error("未找到本赛季赛程原始快照；请先完成赛程采集任务");
    const index = Number(task.next_offset || 0);
    if (index >= games.length) return { done:true, nextOffset:index, total:games.length, cursor:{ match_count:games.length } };
    const maxMatchesPerInvocation = 5;
    let processedMatches = 0, rowsWritten = 0;
    while (index + processedMatches < games.length && processedMatches < maxMatchesPerInvocation) {
      const game = games[index + processedMatches];
      const gameId = game.gameId;
      if (gameId === undefined || gameId === null || String(gameId).trim() === "") throw new Error("赛程记录缺少官方 gameId，不能猜测");
      if (!wcbaGameHasStarted(game)) { processedMatches++; continue; }
      const match = await db.prepare("SELECT id FROM matches WHERE official_game_id=? ORDER BY id DESC LIMIT 1").bind(String(gameId)).first();
      if (!match?.id) throw new Error("比赛尚未建立内部比赛记录，无法关联球员数据；请先完成比赛数据采集。gameId=" + gameId);
      const matchId = game.matchId ?? game.id ?? "";
      const detailPage = "https://www.cba.net.cn/wcbascsgqysj/index.jhtml?gameId=" + encodeURIComponent(String(gameId)) +
        "&matchId=" + encodeURIComponent(String(matchId)) + "&seasonId=" + encodeURIComponent(seasonId) + "&competitionId=56";
      const playerData = await runCapture("match_player_data", "match_player_data_" + gameId, detailPage, { gameId:String(gameId) });
      const persisted = await persistWcbaPlayerMatchStats(db, match.id, playerData.data);
      if (persisted?.pending || !Number(persisted?.rowsWritten || 0)) {
        errorCount++;
        errorMessages.push("球员接口未返回可入库数据 gameId=" + gameId);
        break;
      }
      rowsWritten += Number(persisted.rowsWritten || 0);
      processedMatches++;
    }
    const nextOffset = index + processedMatches;
    return {
      done:nextOffset >= games.length, nextOffset, total:games.length,
      cursor:{ match_count:games.length }, processedMatches, rowsWritten,
      requestCount, successCount, errorCount, errorMessage:errorMessages.join("; "),
      snapshotCount, requestsPaused
    };
  }

  if (task.task_type === "matches") {
    const games = await scheduleFixtures(db, seasonId);
    if (!games.length) throw new Error("未找到本赛季赛程原始快照；请先完成赛程采集任务");
    const index = Number(task.next_offset || 0);
    let previousCursor = {};
    try { previousCursor = JSON.parse(task.cursor_json || "{}"); } catch {}
    const startedMatches = games.filter(game => wcbaGameHasStarted(game)).length;
    let completedMatches = Math.max(0, Number(previousCursor.completed_matches || 0));
    if (index >= games.length) return { done:true, nextOffset:index, total:games.length, startedMatches, completedMatches, cursor:{ match_count:games.length, started_matches:startedMatches, completed_matches:completedMatches }, requestCount, successCount, errorCount, snapshotCount };
    // A small bounded batch amortizes HTTP invocation and GitHub polling overhead.
    // Every official request still passes through reserveWcbaRequestSlot().
    const maxMatchesPerInvocation = 5;
    let processedMatches = 0;
    const persistedTotals = { matches:0, periodsWritten:0, teamStatsWritten:0, playerStatsWritten:0, playerMaxSnapshots:0, scoreProcessEvents:0, scoreEventsWritten:0 };
    while (index + processedMatches < games.length && processedMatches < maxMatchesPerInvocation) {
      const game = games[index + processedMatches];
      const errorsBeforeMatch = errorCount;
      const matchId = game.matchId ?? game.id, gameId = game.gameId;
      if (matchId === undefined || gameId === undefined) throw new Error("赛程记录缺少官方 matchId/gameId，不能猜测");
      const gameDayDelta = wcbaGameDayDelta(game);
      // Fail closed: without a reliable schedule date/time, or before Beijing
      // kickoff, do not request match, player, or team box-score endpoints.
      if (!wcbaGameHasStarted(game)) {
        processedMatches++;
        continue;
      }
      // Historical matches with complete relational details are reused. Matches
      // on the current Beijing date are refreshed after kickoff to capture live
      // score changes and final box-score corrections.
      const existingMatch = await db.prepare("SELECT id FROM matches WHERE official_game_id=?").bind(String(gameId)).first();
      let detailsComplete = false;
      if (existingMatch?.id) {
        const [periods, teamStats, events, playerStats] = await Promise.all([
          db.prepare("SELECT COUNT(*) AS n FROM match_period_scores WHERE match_id=?").bind(existingMatch.id).first(),
          db.prepare("SELECT COUNT(*) AS n FROM team_match_stats WHERE match_id=?").bind(existingMatch.id).first(),
          db.prepare("SELECT COUNT(*) AS n FROM match_score_events WHERE match_id=?").bind(existingMatch.id).first(),
          db.prepare("SELECT COUNT(*) AS n,COUNT(DISTINCT team_id) AS teams FROM player_match_stats WHERE match_id=?").bind(existingMatch.id).first()
        ]);
        detailsComplete = Number(periods?.n || 0) > 0 && Number(teamStats?.n || 0) >= 2 && Number(events?.n || 0) > 0 && Number(playerStats?.n || 0) > 0 && Number(playerStats?.teams || 0) >= 2;
      }
      // Backfill historical completed matches whenever any detail table is incomplete.
      if (gameDayDelta !== null && gameDayDelta < 0 && detailsComplete) {
        completedMatches++;
        processedMatches++;
        continue;
      }
      const detailPage = "https://www.cba.net.cn/wcbascsgqysj/index.jhtml?gameId=" + encodeURIComponent(gameId) +
        "&matchId=" + encodeURIComponent(matchId) + "&seasonId=" + encodeURIComponent(seasonId) + "&competitionId=56";
      const scores = await runCapture("match_scores", "match_scores_" + gameId, detailPage, { matchId:String(matchId), gameId:String(gameId) });
      let team = null, process = null, playerData = null, playerMaxItem = null, playerStats = null;
      try { team = await runCapture("match_team_data", "match_team_data_" + gameId, detailPage, { gameId:String(gameId) }); } catch (e) { /* retain the score result and full failure log */ }
      if (!requestsPaused) {
        try { playerData = await runCapture("match_player_data", "match_player_data_" + gameId, detailPage, { gameId:String(gameId) }); } catch (e) { /* retain playerdata failure in collection logs */ }
      }
      if (!requestsPaused) {
        try { playerMaxItem = await runCapture("match_player_max_item", "match_player_max_item_" + gameId, detailPage, { gameId:String(gameId) }); }
        catch (e) {
          // This endpoint is supplementary. Keep its failed request log, but do not
          // block persistence of the full player box score or the match cursor.
          if (errorCount > errorsBeforeMatch) { errorCount--; errorMessages.pop(); }
        }
      }
      if (!requestsPaused) {
        try { process = await runCapture("match_score_process", "match_score_process_" + gameId, detailPage, { gameId:String(gameId) }); } catch (e) { /* retain the score result and full failure log */ }
      }
      const matchPhaseId = String(game._wcbaPhaseId || task.phase_id || "");
      const persisted = await persistWcbaMatchDetails(db, seasonDbId, matchPhaseId, game, scores.data, team?.data ?? null, process?.data ?? null);
      if (playerData?.ok) {
        try {
          playerStats = await persistWcbaPlayerMatchStats(db, persisted.matchId, playerData.data);
        } catch (playerPersistError) {
          errorCount++;
          errorMessages.push("playerdata 入库失败 gameId=" + gameId + "：" + String(playerPersistError?.message || playerPersistError));
        }
      }
      if (errorCount === errorsBeforeMatch && !requestsPaused) {
        processedMatches++;
        completedMatches++;
        persistedTotals.matches++;
        persistedTotals.periodsWritten += Number(persisted.periodsWritten || 0);
        persistedTotals.teamStatsWritten += Number(persisted.teamStatsWritten || 0);
        persistedTotals.playerStatsWritten += Number(playerStats?.rowsWritten || 0);
        persistedTotals.playerMaxSnapshots += playerMaxItem?.ok ? 1 : 0;
        persistedTotals.scoreProcessEvents += Number(persisted.scoreProcessEvents || 0);
        persistedTotals.scoreEventsWritten += Number(persisted.scoreEventsWritten || 0);
      } else {
        break;
      }
    }
    const nextOffset = index + processedMatches;
    return {
      done:nextOffset >= games.length, nextOffset, total:games.length,
      cursor:{ match_count:games.length, started_matches:startedMatches, completed_matches:completedMatches },
      startedMatches, completedMatches, persisted:persistedTotals,
      processedMatches, requestCount, successCount, errorCount,
      errorMessage:errorMessages.join("; "), snapshotCount, requestsPaused
    };
  }

  if (task.task_type === "team_profiles") {
    const profiles = await runCapture("team_items", "team_profiles", pageFor("team_items", seasonId), { seasonId });
    const rowsWritten = await saveTeamProfiles(db, seasonDbId, profiles.data);
    return { done:true, nextOffset:1, total:1, cursor:{ rows_written:rowsWritten }, rowsWritten, requestCount, successCount, errorCount, snapshotCount };
  }

  if (task.task_type === "team_statistics") {
    const scheduledGames = await scheduleFixtures(db, seasonId);
    if (!scheduledGames.length || !wcbaHasRecentOrUndatedGame(scheduledGames)) {
      return { done:true, nextOffset:1, total:1, cursor:{ skipped:true, reason:"赛程中没有今天至过去三天内的比赛；按北京时间复用已有球队统计" }, skipped:true, requestCount, successCount, errorCount, snapshotCount };
    }
    const standings = await runCapture("team_rank_home", "team_standings", pageFor("team_rank_home", seasonId), {
      competitionId:COMPETITION_ID, seasonId
    });
    const rowsWritten = (await upsertWcbaHomeTeamStandings(db, standings.data, seasonId)).rows;
    return {
      done:true, nextOffset:1, total:1,
      cursor:{ rows_written:rowsWritten, source:"team_rank_home" },
      rowsWritten, requestCount, successCount, errorCount, snapshotCount
    };
  }

  throw new Error("不支持的独立采集任务类型：" + task.task_type);
}
