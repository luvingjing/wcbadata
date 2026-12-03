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
};  for (const [label,key,sourcePage,params] of SOURCES) {
    const pageLimit = key==="player_basic" ? 20 : 1;
    for (let page=1; page<=pageLimit; page++) {
      try {
        const requestParams = key==="player_basic" ? {...params,page} : params;
        const result = await probeWcbaEndpoint({key,params:{seasonId:"2286",...requestParams},sourcePage});
        const raw = JSON.stringify(result.data);
        if (raw.length > 900000) throw new Error("响应超过 D1 单条安全存储限制，暂未保存");
        const digest = await sha256(raw);
        const ins = await db.prepare("INSERT INTO raw_api_snapshots(endpoint,request_params,object_key,response_sha256,parse_status,parse_message,raw_json) VALUES(?,?,?,?,?,?,?)")
          .bind(result.endpoint,JSON.stringify(requestParams), "d1-json:"+label+(key==="player_basic"?":page:"+page:""), digest, "captured", "2026-2027 WCBA 原始响应已保存；待字段映射", raw).run();
        const id = ins.meta?.last_row_id;
        const count = detectArrayCount(result.data);
        read += count; written++;
        results.push({key,label,page:key==="player_basic"?page:undefined,ok:true,httpStatus:result.httpStatus,recordsDetected:count,snapshotId:id,bytes:raw.length});
        if (key!=="player_basic" || count===0 || count<100) break;
      } catch (e) {
        errors++;
        results.push({key,label,page:key==="player_basic"?page:undefined,ok:false,error:String(e?.message||e).slice(0,300)});
        break;
      }
    }
  }
