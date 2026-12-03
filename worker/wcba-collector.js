import { probeWcbaEndpoint } from "./wcba-source.js";

const SOURCES = [
  ["phase_menus","match_phase_menus","https://www.cba.net.cn/wcbasjzx/index.jhtml?competitionId=56&seasonId=2286",{}],
  ["match_menus","match_menus","https://www.cba.net.cn/wcbascsg/index.jhtml?competitionId=56&seasonId=2286",{}],
  ["latest_matches","match_lastly","https://www.cba.net.cn/wcbascsg/index.jhtml?competitionId=56&seasonId=2286",{}],
  ["schedule_latest","match_lastly_schedule","https://www.cba.net.cn/wcbascsg/index.jhtml?competitionId=56&seasonId=2286",{}],
  ["schedules","schedules","https://www.cba.net.cn/wcbascsg/index.jhtml?competitionId=56&seasonId=2286",{}],
  ["players","player_basic","https://www.cba.net.cn/wcbasjzx/index.jhtml?competitionId=56&seasonId=2286",{size:100}],
  ["team_standings","team_rank_wcba","https://www.cba.net.cn/wcbapxb/index.jhtml?competitionId=56&seasonId=2286",{}],
  ["team_rank_extra","team_rank_extra","https://www.cba.net.cn/wcbapxb/index.jhtml?competitionId=56&seasonId=2286",{}],
  ["home_rank","team_rank_home","https://www.cba.net.cn/wcbasy/index.jhtml?competitionId=56&seasonId=2286",{}]
];

const detectArrayCount = (value, depth=0) => {
  if (depth>6 || value==null) return 0;
  if (Array.isArray(value)) return value.length;
  if (typeof value!=="object") return 0;
  let best=0;
  for (const [key,item] of Object.entries(value)) {
    if (["list","rows","records","result","data","items","playerList","matchList"].includes(key) || Array.isArray(item)) best=Math.max(best,detectArrayCount(item,depth+1));
    else if (item && typeof item==="object") best=Math.max(best,detectArrayCount(item,depth+1));
  }
  return best;
};

const sha256 = async (value) => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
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
  let read=0, written=0, errors=0, duplicates=0;

  for (const [label,key,sourcePage,params] of SOURCES) {
    const pageLimit = key==="player_basic" ? 20 : 1;
    for (let page=1; page<=pageLimit; page++) {
      const requestParams = key==="player_basic" ? {...params,page} : params;
      try {
        const result = await probeWcbaEndpoint({key,params:{seasonId:"2286",...requestParams},sourcePage});
        const raw = result.jsonValid ? JSON.stringify(result.data) : JSON.stringify({nonJsonResponse:result.rawBody.slice(0,100000)});
        if (raw.length>900000) throw new Error("响应超过 D1 单条安全存储限制，未保存");
        const digest = await sha256(raw);
        const requestJson = JSON.stringify({seasonId:"2286",...requestParams});
        const existing = await db.prepare("SELECT id FROM raw_api_snapshots WHERE endpoint=? AND request_params=? AND response_sha256=? LIMIT 1")
          .bind(result.endpoint,requestJson,digest).first();
        let snapshotId = existing?.id ?? null;
        if (existing) {
          duplicates++;
        } else {
          const parseStatus = result.ok ? "captured" : "http_error";
          const message = result.ok
            ? "WCBA 原始响应已保存；待字段映射"
            : "HTTP "+result.httpStatus+"；JSON有效="+result.jsonValid+"；已保存响应供诊断";
          const ins = await db.prepare("INSERT INTO raw_api_snapshots(endpoint,request_params,object_key,response_sha256,parse_status,parse_message,raw_json) VALUES(?,?,?,?,?,?,?)")
            .bind(result.endpoint,requestJson,"d1-json:"+label+(key==="player_basic"?":page:"+page:""),digest,parseStatus,message,raw).run();
          snapshotId = ins.meta?.last_row_id;
          written++;
        }
        if (!result.ok) {
          errors++;
          results.push({key,label,page:key==="player_basic"?page:undefined,ok:false,httpStatus:result.httpStatus,jsonValid:result.jsonValid,error:"官方接口 HTTP "+result.httpStatus+"；响应已保存用于诊断",snapshotId,duplicate:!!existing,responsePreview:result.rawBody.slice(0,500)});
          break;
        }
        const count = detectArrayCount(result.data);
        read += count;
        results.push({key,label,page:key==="player_basic"?page:undefined,ok:true,httpStatus:result.httpStatus,recordsDetected:count,snapshotId,duplicate:!!existing,bytes:raw.length});
        if (key!=="player_basic" || count===0 || count<100) break;
      } catch (e) {
        errors++;
        results.push({key,label,page:key==="player_basic"?page:undefined,ok:false,error:String(e?.message||e).slice(0,300)});
        break;
      }
    }
  }
  const status=errors===0?"completed":written>0?"partial":"failed";
  await db.prepare("UPDATE sync_runs SET status=?,records_read=?,records_written=?,message=?,finished_at=CURRENT_TIMESTAMP WHERE id=?")
    .bind(status,read,written,JSON.stringify({results,duplicates}).slice(0,4000),runId).run();
  return {season,runId,status,recordsDetected:read,snapshotsSaved:written,duplicates,errors,results};
}
