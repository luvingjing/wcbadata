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
  const slot = await db.prepare("UPDATE wcba_request_control SET next_request_at=MAX(next_request_at,unixepoch(),CASE WHEN requests_in_window>=60 AND window_started_at>unixepoch()-60 THEN window_started_at+60 ELSE 0 END)+1,requests_in_window=CASE WHEN window_started_at<=unixepoch()-60 THEN 1 ELSE requests_in_window+1 END,window_started_at=CASE WHEN window_started_at<=unixepoch()-60 THEN unixepoch() ELSE window_started_at END WHERE id=1 RETURNING next_request_at").first();
  const waitMs = Math.max(0, Number(slot?.next_request_at||0)*1000-Date.now());
  if (waitMs) await sleep(waitMs);
  state = await db.prepare("SELECT paused_until FROM wcba_request_control WHERE id=1").first();
  if (Number(state?.paused_until||0) > Math.floor(Date.now()/1000)) {
    const error = new Error("其他采集请求触发了官方接口保护，当前请求停止");
    error.code = "WCBA_PAUSED";
    throw error;
  }
}

async function recordWcbaRequestResult(db, status) {
  if (!db) return false;
  if (status >= 200 && status < 400) {
    await db.prepare("UPDATE wcba_request_control SET consecutive_failures=0 WHERE id=1").run();
    return false;
  }
  if (status === 429) {
    await db.prepare("UPDATE wcba_request_control SET consecutive_failures=consecutive_failures+1,paused_until=MAX(paused_until,unixepoch()+300) WHERE id=1").run();
    return true;
  }
  if (status === 403) {
    await db.prepare("UPDATE wcba_request_control SET consecutive_failures=consecutive_failures+1,paused_until=MAX(paused_until,unixepoch()+1800) WHERE id=1").run();
    return true;
  }
  if (status >= 500) {
    const row = await db.prepare("UPDATE wcba_request_control SET consecutive_failures=consecutive_failures+1,paused_until=CASE WHEN consecutive_failures+1>=3 THEN MAX(paused_until,unixepoch()+60) ELSE paused_until END RETURNING consecutive_failures").first();
    return Number(row?.consecutive_failures||0) >= 3;
  }
  return false;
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
  if (!query.has("seasonId") && !["match_scores","match_team_data","match_score_process"].includes(key)) {
    const pageSeason = page.searchParams.get("seasonId");
    if (pageSeason) query.set("seasonId", pageSeason);
  }
  const target = new URL(WCBA_API_BASE + spec.path);
  target.search = query.toString();
  let response, body, attemptCount = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    attemptCount = attempt + 1;
    await reserveWcbaRequestSlot(db);
    response = await fetch(target.toString(), {
      method: "GET",
      headers: { "Accept": "application/json, text/plain, */*", "Referer": page.origin + page.pathname + page.search }
    });
    const paused = await recordWcbaRequestResult(db, response.status);
    if (response.status >= 500 && attempt < 2 && !paused) {
      await response.body?.cancel().catch(()=>{});
      await sleep(2000 * (attempt + 1));
      continue;
    }
    if (paused) {
      const message = response.status===429 ? "WCBA 返回 HTTP 429，已暂停请求 5 分钟" : response.status===403 ? "WCBA 返回 HTTP 403，疑似访问限制，已暂停请求 30 分钟" : "连续 3 次 HTTP 5xx，已暂停请求 1 分钟";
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
