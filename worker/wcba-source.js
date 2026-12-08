// WCBA official-page API adapter. Paths and query keys were extracted from the five
// user-provided MHT page sources. The page provenance must remain a /wcba URL.
export const WCBA_API_BASE = "https://www.cba.net.cn/datahub";

export const WCBA_ENDPOINTS = Object.freeze({
  player_basic: { path: "/cbamatch/dc/playerbasicpage", params: ["competitionId","seasonId","phaseId","teamId","foreign","position","roundSta","roundEnd","countType","page","size","sort"], needsCompetition: true },
  match_lastly: { path: "/cbamatch/games/lastlymatch", params: ["competitionId","seasonId"], needsCompetition: true },
  match_menus: { path: "/cbamatch/games/matchmenus", params: ["competitionId","seasonId","phaseId"], needsCompetition: true },
  match_lastly_schedule: { path: "/cbamatch/games/lastlymatchschedule", params: ["competitionId","seasonId"], needsCompetition: true },
  match_phase_menus: { path: "/cbamatch/games/phasemenus", params: ["seasonId"], needsCompetition: false },
  schedule_menus: { path: "/cbamatch/games/matchmenusschedule", params: ["competitionId","seasonId","phaseId"], needsCompetition: true },
  schedules: { path: "/cbamatch/games/matchschedules", params: ["competitionId","seasonId","phaseId","roundId","teamId"], needsCompetition: true },
  team_items: { path: "/cbamatch/team/teamitems", params: ["seasonId"], needsCompetition: false },
  team_rank_wcba: { path: "/cbamatch/rank/teamrankfirstwcba", params: ["competitionId","seasonId","round"], needsCompetition: true },
  team_rank_extra: { path: "/cbamatch/rank/teamoutrank", params: ["seasonId"], needsCompetition: false },
  team_rank_home: { path: "/cbamatch/home/matchoutrank", params: ["competitionId","seasonId"], needsCompetition: true },
  player_header: { path: "/cbamatch/player/playerheader", params: ["seasonId","playerId"], needsCompetition: false },
  player_statistics: { path: "/cbamatch/player/playerstatistics", params: ["seasonId","phaseId","playerId","dataType","countType"], needsCompetition: false },
  match_scores: { path: "/cbamatch/games/matchinfoscores", params: ["matchId","gameId"], needsCompetition: false },
  match_team_data: { path: "/cbamatch/games/team/teamdata", params: ["gameId"], needsCompetition: false },
  match_player_data: { path: "/cbamatch/games/player/playerdata", params: ["gameId"], needsCompetition: false },
  match_player_max_item: { path: "/cbamatch/games/player/playermaxitem", params: ["gameId"], needsCompetition: false },
  match_score_process: { path: "/cbamatch/games/team/scoreprocess", params: ["gameId"], needsCompetition: false }
});

const allowedPage = (raw) => {
  let u;
  try { u = new URL(raw); } catch { throw new Error("必须提供来源 WCBA 页面 URL"); }
  if (u.protocol !== "https:" || !["www.cba.net.cn","cba.net.cn"].includes(u.hostname.toLowerCase()) ||
      !u.pathname.toLowerCase().startsWith("/wcba") || u.searchParams.get("competitionId") !== "56") {
    throw new Error("来源页面必须是 cba.net.cn/wcba 页面且 competitionId=56");
  }
  return u;
};

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function reserveWcbaRequestSlot(db) {
  if (!db) return;
  await db.prepare("INSERT OR IGNORE INTO wcba_request_control(id,next_request_at,paused_until,consecutive_failures,requests_in_window,window_started_at) VALUES(1,0,0,0,0,0)").run();
  let state = await db.prepare("SELECT paused_until FROM wcba_request_control WHERE id=1").first();
  if (Number(state?.paused_until||0) > Math.floor(Date.now()/1000)) {
    const error = new Error("WCBA 官方接口保护暂停中，稍后再继续采集");
    error.code = "WCBA_PAUSED";
    throw error;
  }
  // One shared, atomic D1 reservation: experiment at 2 requests/second.
  // Store slot/window timestamps in milliseconds; legacy second-based values
  // are automatically superseded/reset by the current millisecond timestamp.
  const nowMs = Date.now();
  const slot = await db.prepare(
    "UPDATE wcba_request_control SET " +
    "next_request_at=MAX(next_request_at,?,CASE WHEN requests_in_window>=120 AND window_started_at>?-60000 THEN window_started_at+60000 ELSE 0 END)+500," +
    "requests_in_window=CASE WHEN window_started_at<=?-60000 THEN 1 ELSE requests_in_window+1 END," +
    "window_started_at=CASE WHEN window_started_at<=?-60000 THEN ? ELSE window_started_at END " +
    "WHERE id=1 RETURNING next_request_at"
  ).bind(nowMs,nowMs,nowMs,nowMs,nowMs).first();
  const waitMs = Math.max(0, Number(slot?.next_request_at||0)-Date.now());
  if (waitMs) await sleep(waitMs);
  state = await db.prepare("SELECT paused_until FROM wcba_request_control WHERE id=1").first();
  if (Number(state?.paused_until||0) > Math.floor(Date.now()/1000)) {
    const error = new Error("其他采集请求触发了官方接口保护，当前请求停止");
    error.code = "WCBA_PAUSED";
    throw error;
  }
}

function retryAfterMilliseconds(value) {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
}

async function recordWcbaRequestResult(db, status, retryAfterMs = 0) {
  if (!db) return { paused:false, pauseSeconds:0 };
  if (status >= 200 && status < 400) {
    await db.prepare("UPDATE wcba_request_control SET consecutive_failures=0 WHERE id=1").run();
    return { paused:false, pauseSeconds:0 };
  }
  if (status === 429) {
    const pauseSeconds = Math.max(300, Math.ceil(retryAfterMs / 1000));
    await db.prepare("UPDATE wcba_request_control SET consecutive_failures=consecutive_failures+1,paused_until=MAX(paused_until,unixepoch()+?) WHERE id=1").bind(pauseSeconds).run();
    return { paused:true, pauseSeconds };
  }
  if (status === 403) {
    const pauseSeconds = Math.max(1800, Math.ceil(retryAfterMs / 1000));
    await db.prepare("UPDATE wcba_request_control SET consecutive_failures=consecutive_failures+1,paused_until=MAX(paused_until,unixepoch()+?) WHERE id=1").bind(pauseSeconds).run();
    return { paused:true, pauseSeconds };
  }
  if (status === 408 || status === 425 || status >= 500) {
    const row = await db.prepare("UPDATE wcba_request_control SET consecutive_failures=consecutive_failures+1,paused_until=CASE WHEN consecutive_failures+1>=3 THEN MAX(paused_until,unixepoch()+MIN(900,60*(1 << MIN(consecutive_failures-2,4)))) ELSE paused_until END RETURNING consecutive_failures,paused_until-unixepoch() AS pause_seconds").first();
    const failures = Number(row?.consecutive_failures || 0);
    return { paused:failures >= 3, pauseSeconds:failures >= 3 ? Math.max(60, Number(row?.pause_seconds || 60)) : 0 };
  }
  return { paused:false, pauseSeconds:0 };
}

export async function probeWcbaEndpoint({ key, params = {}, sourcePage, db = null }) {
  const page = allowedPage(sourcePage);
  const spec = WCBA_ENDPOINTS[key];
  if (!spec) throw new Error("未登记的 WCBA 接口");
  if (!params || typeof params !== "object" || Array.isArray(params)) throw new Error("params 必须是对象");
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (!spec.params.includes(name)) throw new Error("接口 " + key + " 不接受参数 " + name);
    // jQuery $.getJSON 会把空字符串参数也序列化为 name=。
    // WCBA playerbasicpage 页面源码明确发送 position/roundSta/roundEnd，
    // 即使值为空也必须保留，避免与官方请求参数集合不一致。
    if (value !== null && value !== undefined &&
        (String(value) !== "" || (key === "schedules" && name === "teamId") ||
         (key === "player_basic" && ["position","roundSta","roundEnd"].includes(name)))) {
      query.set(name, String(value));
    }
  }
  if (spec.needsCompetition) {
    const supplied = query.get("competitionId");
    if (supplied && supplied !== "56") throw new Error("competitionId 必须固定为 56");
    query.set("competitionId", "56");
  }
  // The official CBA match player pages request both playerdata and
  // playermaxitem with gameId only. Do not append seasonId from the Referer page.
  if (!query.has("seasonId") && !["match_scores","match_team_data","match_score_process","match_player_data","match_player_max_item"].includes(key)) {
    const pageSeason = page.searchParams.get("seasonId");
    if (pageSeason) query.set("seasonId", pageSeason);
  }
  const target = new URL(WCBA_API_BASE + spec.path);
  target.search = query.toString();
  let response, body, attemptCount = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    attemptCount = attempt + 1;
    await reserveWcbaRequestSlot(db);
    try {
      response = await fetch(target.toString(), {
        method: "GET",
        headers: { "Accept": "application/json, text/plain, */*", "Referer": page.origin + page.pathname + page.search },
        signal: AbortSignal.timeout(15000)
      });
    } catch (fetchError) {
      // Network failures and timeouts are treated like transient upstream errors.
      // Retries still reserve a fresh slot from the shared D1 limiter.
      const pause = await recordWcbaRequestResult(db, 599);
      if (attempt < 2 && !pause.paused) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      if (pause.paused) {
        const error = new Error("WCBA 请求连续网络失败，已暂停请求 " + pause.pauseSeconds + " 秒");
        error.code = "WCBA_PAUSED";
        throw error;
      }
      throw fetchError;
    }
    const retryAfterMs = retryAfterMilliseconds(response.headers.get("Retry-After"));
    const pause = await recordWcbaRequestResult(db, response.status, retryAfterMs);
    const transient = response.status === 408 || response.status === 425 || response.status >= 500;
    if (transient && attempt < 2 && !pause.paused) {
      await response.body?.cancel().catch(()=>{});
      // Keep retries slow and bounded; retries also use the shared 2-requests-per-second limiter.
      await sleep(Math.max(2000 * (attempt + 1), retryAfterMs));
      continue;
    }
    if (pause.paused) {
      const message = response.status===429
        ? "WCBA 返回 HTTP 429，已按 Retry-After 至少暂停 " + Math.ceil(pause.pauseSeconds/60) + " 分钟"
        : response.status===403
          ? "WCBA 返回 HTTP 403，疑似访问限制，已暂停请求 30 分钟"
          : "WCBA 连续出现临时服务错误，已暂停请求 " + pause.pauseSeconds + " 秒";
      const error = new Error(message);
      error.code = "WCBA_PAUSED";
      throw error;
    }
    body = await response.text();
    break;
  }
  if (body.length > 2_000_000) throw new Error("接口响应超过 2 MB，拒绝在 Pages Functions 中保存");
  let data = null;
  let jsonValid = true;
  try { data = JSON.parse(body); } catch { jsonValid = false; }
  return {
    ok: response.ok && jsonValid && (data?.status === undefined || data.status === 0),
    httpStatus: response.status,
    jsonValid,
    rawBody: body,
    endpointKey: key,
    endpoint: target.toString(),
    sourcePage: page.toString(),
    attemptCount,
    competitionId: "56",
    data
  };
}
