import { probeWcbaEndpoint } from "./wcba-source.js";

const SOURCES = [
  ["phase_menus","match_phase_menus","https://www.cba.net.cn/wcbasjzx/index.jhtml?competitionId=56&seasonId=2286",{}],
  ["match_menus","match_menus","https://www.cba.net.cn/wcbascsg/index.jhtml?competitionId=56&seasonId=2286",{}],
  ["latest_matches","match_lastly","https://www.cba.net.cn/wcbascsg/index.jhtml?competitionId=56&seasonId=2286",{}],
  ["schedule_latest","match_lastly_schedule","https://www.cba.net.cn/wcbascsg/index.jhtml?competitionId=56&seasonId=2286",{}],
  ["schedules","schedules","https://www.cba.net.cn/wcbascsg/index.jhtml?competitionId=56&seasonId=2286",{}],
  ["players","player_basic","https://www.cba.net.cn/wcbasjzx/index.jhtml?competitionId=56&seasonId=2286",{page:1,size:100}],
  ["team_standings","team_rank_wcba","https://www.cba.net.cn/wcbapxb/index.jhtml?competitionId=56&seasonId=2286",{}],
  ["team_rank_extra","team_rank_extra","https://www.cba.net.cn/wcbapxb/index.jhtml?competitionId=56&seasonId=2286",{}],
  ["home_rank","team_rank_home","https://www.cba.net.cn/wcbasy/index.jhtml?competitionId=56&seasonId=2286",{}]
];

const detectArrayCount = (value, depth=0) => {\n  if (depth>6 || value==null) return 0;\n  if (Array.isArray(value)) return value.length;\n  if (typeof value!=="object") return 0;\n  let best=0;\n  for (const [key,item] of Object.entries(value)) {\n    if (["list","rows","records","result","data","items","playerList","matchList"].includes(key) || Array.isArray(item)) best=Math.max(best,detectArrayCount(item,depth+1));\n    else if (item && typeof item==="object") best=Math.max(best,detectArrayCount(item,depth+1));\n  }\n  return best;\n};\n\nconst sha256 = async (text) => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,"0")).join("");
};

export async function collectWcbaSeason(db) {
  const season = {name:"2026-2027赛季",competition_id:"wcba",official_season_id:"2286"};
  await db.prepare("INSERT INTO seasons(name,competition_id,official_season_id,is_current) VALUES(?,?,?,1) ON CONFLICT(competition_id,official_season_id) DO UPDATE SET name=excluded.name,is_current=1")
    .bind(season.name,season.competition_id,season.official_season_id).run();
  const seasonRow = await db.prepare("SELECT id FROM seasons WHERE competition_id='wcba' AND official_season_id='2286'").first();
  const run = await db.prepare("INSERT INTO sync_runs(source_name,season_id,status,message) VALUES('WCBA official API',?,'running','开始采集 2026-2027 赛季原始接口响应')")
    .bind(seasonRow.id).run();
  const runId = run.meta?.last_row_id;
  const results = [];
  let read = 0, written = 0, errors = 0;
  for (const [label,key,sourcePage,params] of SOURCES) {
    try {
      const result = await probeWcbaEndpoint({key,params:{seasonId:"2286",...params},sourcePage});
      const raw = JSON.stringify(result.data);
      if (raw.length > 900000) throw new Error("响应超过 D1 单条安全存储限制，暂未保存");
      const digest = await sha256(raw);
      const ins = await db.prepare("INSERT INTO raw_api_snapshots(endpoint,request_params,object_key,response_sha256,parse_status,parse_message,raw_json) VALUES(?,?,?,?,?,?,?)")
        .bind(result.endpoint,JSON.stringify(params), "d1-json:"+label, digest, "captured", "2026-2027 WCBA 原始响应已保存；待字段映射", raw).run();
      const id = ins.meta?.last_row_id;
      const count = Array.isArray(result.data) ? result.data.length :
        Array.isArray(result.data?.data) ? result.data.data.length :
        Array.isArray(result.data?.rows) ? result.data.rows.length :
        Array.isArray(result.data?.list) ? result.data.list.length : 0;
      read += count; written++;
      results.push({key,label,ok:true,httpStatus:result.httpStatus,recordsDetected:count,snapshotId:id,bytes:raw.length});
    } catch (e) {
      errors++;
      results.push({key,label,ok:false,error:String(e?.message||e).slice(0,300)});
    }
  }
  const status = errors===0 ? "completed" : written>0 ? "partial" : "failed";
  await db.prepare("UPDATE sync_runs SET status=?,records_read=?,records_written=?,message=?,finished_at=CURRENT_TIMESTAMP WHERE id=?")
    .bind(status,read,written,JSON.stringify(results).slice(0,4000),runId).run();
  return {season,runId,status,recordsDetected:read,snapshotsSaved:written,errors,results};
}
