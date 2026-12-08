import { WCBA_ENDPOINTS, probeWcbaEndpoint } from "./wcba-source.js";
import { evaluateChinesePlayerName } from "./chinese-name-alignment.js";
import { collectWcbaSeason, collectWcbaPlayerBatch, backfillWcbaPlayerProfiles } from "./wcba-collector.js";
import { runWcbaDomainTask } from "./wcba-domain-collector.js";
import { persistWcbaPlayerMatchStats } from "./wcba-collector.js";
import { normalizeRomanizedName, normalizeForeignChineseName, prepareForeignNameForTransliteration, prepareForeignChineseNameCleanup } from "./name-normalizer.js";
import { normalizePosition } from "./position-normalizer.js";
import {
  getCloudflareClientIp, hashClientIp, recordLoginRequest, getLoginCooldown,
  recordLoginFailure, clearLoginFailures, recordLoginEvent
} from "./admin-login-security.js";
// WCBA Stats API and protected ingestion endpoint.
const json=(data,status=200,headers={})=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...headers}});
const PUBLIC_CACHE_TTLS=new Map([["/api/seasons",21600],["/api/summary",600],["/api/schedule",300],["/api/standings",600],["/api/rankings",600],["/api/sync-status",30],["/api/phases",600]]);
const publicCacheKey=req=>{const u=new URL(req.url);const origin=req.headers.get("Origin")||"";u.searchParams.set("__wcba_cache_origin",origin);return new Request(u.toString(),{method:"GET"})};
const readPublicCache=async(req)=>{if(req.method!=="GET"||!PUBLIC_CACHE_TTLS.has(new URL(req.url).pathname)||!globalThis.caches?.default)return null;try{return await caches.default.match(publicCacheKey(req))||null}catch{return null}};
const writePublicCache=async(req,response)=>{const ttl=PUBLIC_CACHE_TTLS.get(new URL(req.url).pathname);if(req.method!=="GET"||!ttl||response.status!==200||!globalThis.caches?.default)return response;const headers=new Headers(response.headers);headers.set("cache-control","public, max-age="+ttl);headers.append("vary","Origin");const cached=new Response(response.clone().body,{status:response.status,statusText:response.statusText,headers});try{await caches.default.put(publicCacheKey(req),cached.clone())}catch{}return new Response(response.body,{status:response.status,statusText:response.statusText,headers})};

const ADMIN_ORIGIN="https://wcbadata.pages.dev";
const cors=(req,env)=>{const h=new Headers({"access-control-allow-methods":"GET,HEAD,POST,OPTIONS","access-control-allow-headers":"Content-Type,Authorization","access-control-max-age":"86400","vary":"Origin"});if(req.headers.get("Origin")===ADMIN_ORIGIN)h.set("access-control-allow-origin",ADMIN_ORIGIN);return h};
const withCors=(r,req,env)=>{const h=new Headers(r.headers);for(const [k,v] of cors(req,env))h.set(k,v);return new Response(r.body,{status:r.status,headers:h})};
const all=async(db,sql,args=[])=>{const s=db.prepare(sql);const r=args.length?await s.bind(...args).all():await s.all();return {data:r.results||[],count:r.results?.length||0}};
const first=(db,sql,args=[])=>db.prepare(sql).bind(...args).first();
const sid=u=>{const n=Number(u.searchParams.get("seasonId"));return Number.isSafeInteger(n)&&n>0?n:-1};
const str=(v,max=200)=>typeof v==="string"?v.trim().slice(0,max):"";
const arr=(v)=>Array.isArray(v)?v:[];
const pickMatchDate=(value,fallback=null)=>{
 if(!value||typeof value!=="object")return fallback;
 const dateKeys=["matchDate","gameDate","startDate","scheduleDate","match_date","game_date","match_start_date","game_start_date","date","dateStr","matchDateStr","gameDateStr"];
 const timeKeys=["matchTime","gameTime","startTime","beginTime","scheduleTime","time","timeStr","matchTimeStr","gameTimeStr","startTimeStr","matchStartTimeStr","start_time","begin_time","match_start_time","game_start_time"];
 const fullKeys=["matchDateTime","gameDateTime","startDateTime","matchStartDateTime","matchStartTime","gameStartTime","startAt","beginAt","dateTime","datetime","match_datetime","game_datetime"];
 const nonempty=keys=>keys.map(key=>value[key]).find(v=>v!==undefined&&v!==null&&String(v).trim()!=="");
 const isFull=v=>typeof v==="string"&&/^\d{4}[-/]\d{1,2}[-/]\d{1,2}[T ]\d{1,2}:\d{2}(?::\d{2})?/.test(v.trim());
 const full=nonempty(fullKeys);
 if(isFull(full))return full;
 if(isFull(fallback))return fallback;
 const date=nonempty(dateKeys)??fallback;
 const time=nonempty(timeKeys);
 if(isFull(date))return date;
 if(isFull(time))return time;
 if(date&&time&&/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(String(date).trim())&&/^\d{1,2}:\d{2}(?::\d{2})?$/.test(String(time).trim()))return String(date).trim()+" "+String(time).trim();
 if(date&&/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(String(date).trim()))return date;
 if(full!==undefined&&full!==null)return full;
 return date??time??fallback;
};
const extractScheduleSnapshotRows=(payload)=>{
 const rows=[];
 const visit=(value,dateHint=null,depth=0)=>{
  if(depth>12||value==null||typeof value!=="object")return;
  if(Array.isArray(value)){for(const item of value)visit(item,dateHint,depth+1);return}
  const date=pickMatchDate(value,dateHint);
  if(value.gameId!==undefined||value.matchId!==undefined){rows.push({...value,_scheduleDate:date});return}
  const ownDate=date??dateHint;
  for(const [key,child] of Object.entries(value)){
   if(child&&typeof child==="object"){
    const carriesDate=["games","list","matches","rows","records","matchList","matchSchedules","scheduleList","data"].includes(key);
    visit(child,carriesDate?ownDate:null,depth+1);
   }
  }
 };
 visit(payload?.data??payload);
 return rows;
};
const extractScheduleRoundNames=(payload)=>{
 const map=new Map();
 const visit=(value,depth=0)=>{
  if(depth>8||value==null||typeof value!=="object")return;
  if(Array.isArray(value)){for(const item of value)visit(item,depth+1);return}
  if(Array.isArray(value.rounds))for(const row of value.rounds){const id=row?.roundId??row?.id,name=row?.roundName??row?.name;if(id!==undefined&&name)map.set(String(id),String(name))}
  for(const child of Object.values(value))if(child&&typeof child==="object")visit(child,depth+1);
 };
 visit(payload?.data??payload);
 return map;
};
const safeJson=v=>JSON.stringify(v??{});
const mediaKeyError=(table,record,existing={})=>{
 const config=table==="players"?{field:"photo_key",id:"official_player_id",folder:"players"}:table==="teams"?{field:"logo_key",id:"official_team_id",folder:"teams"}:null;
 if(!config||!Object.prototype.hasOwnProperty.call(record,config.field))return null;
 const value=record[config.field];
 if(value===null||value==="")return null;
 const officialId=str(record[config.id]||existing[config.id],100);
 const expected="assets/images/"+config.folder+"/"+officialId+".webp";
 return officialId&&value===expected?null:config.field+" 必须使用官方 ID 对应路径："+expected;
};

const normName=v=>str(v,120).toLowerCase().replace(/[\s·•.\-']/g,"");
const CHINESE_NATIONALITY_RE=/中国|china|chinese|香港|hong\s*kong|澳门|澳門|macao|macau|台湾|臺灣|taiwan|中华台北|chinese\s*taipei/i;
const UNKNOWN_NATIONALITY_RE=/^(?:无国籍(?:人士)?|无|未知|unknown|none|null|stateless|n\/?a|not\s*available|未记录|未填写|未提供|暂无|不详|不明|-+|—)$/i;
const classifyPlayerNationality=value=>{const n=str(value,100);if(!n||UNKNOWN_NATIONALITY_RE.test(n))return "unknown";return CHINESE_NATIONALITY_RE.test(n)?"chinese":"foreign"};


const cookieValue=(req,name)=>{const raw=req.headers.get("Cookie")||"";for(const part of raw.split(";")){const i=part.indexOf("=");if(i>0&&part.slice(0,i).trim()===name)return decodeURIComponent(part.slice(i+1).trim())}return ""};
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
const sha256=async value=>hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));
const passwordHash=async(password,salt,iterations=100000)=>{const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);return hex(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:new Uint8Array(salt.match(/../g).map(x=>parseInt(x,16))),iterations},key,256))};
const randomHex=(n=32)=>hex(crypto.getRandomValues(new Uint8Array(n)));
const sessionCookie=(token,maxAge)=>"wcba_admin_session="+encodeURIComponent(token)+"; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age="+maxAge;
const sameOrigin=req=>req.headers.get("Origin")===ADMIN_ORIGIN;
const sessionAdmin=async(req,env)=>{const token=cookieValue(req,"wcba_admin_session");if(!token)return false;const row=await first(env.DB,"SELECT u.id FROM admin_sessions s JOIN admin_users u ON u.id=s.admin_user_id WHERE s.token_hash=? AND s.expires_at>? AND u.is_active=1",[await sha256(token),new Date().toISOString()]);return !!row};
const monitorTokenMatches=(req,env)=>{const expected=String(env.MONITOR_TOKEN||""),supplied=String(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");if(!expected||expected.length!==supplied.length)return false;let diff=0;for(let i=0;i<expected.length;i++)diff|=expected.charCodeAt(i)^supplied.charCodeAt(i);return diff===0};

function validateImport(p){
 if(!p||p.schema_version!==1||!p.season||!str(p.season.name)||!str(p.season.competition_id)||!str(p.season.official_season_id))throw new Error("schema_version 必须为 1，且 season.name、competition_id、official_season_id 必填");
 const sourceCode=str(p.source?.code);
 const sourceEndpoint=str(p.source?.endpoint,1000);
 let sourceUrl;
 try{sourceUrl=new URL(sourceEndpoint)}catch{throw new Error("数据来源必须提供可验证的 WCBA 官网网址")}
 if(sourceCode!=="wcba"||!["wcba","56"].includes(str(p.season.competition_id).toLowerCase())||sourceUrl.protocol!=="https:"||sourceUrl.hostname.toLowerCase()!=="www.cba.net.cn"&&sourceUrl.hostname.toLowerCase()!=="cba.net.cn"||!sourceUrl.pathname.toLowerCase().startsWith("/wcba")||sourceUrl.searchParams.has("competitionId")&&sourceUrl.searchParams.get("competitionId")!=="56")throw new Error("数据来源不符合 WCBA 白名单：仅允许 HTTPS cba.net.cn/wcba 路径、WCBA competitionId=56 和 competition_id=wcba 或 56；NBL/CBA 其他赛事禁止导入");
 for(const k of ["teams","players","matches","player_season_stats","standings","rankings"])if(p[k]!==undefined&&!Array.isArray(p[k]))throw new Error(k+" 必须是数组");
 if(arr(p.teams).length>100||arr(p.players).length>3000||arr(p.matches).length>1000||arr(p.player_season_stats).length>10000||arr(p.standings).length>100||arr(p.rankings).length>10000)throw new Error("记录数量超过单次导入限制");
 for(const [i,x] of arr(p.teams).entries())if(!str(x.official_team_id)||!str(x.name))throw new Error("teams["+i+"] 缺少 official_team_id 或 name");
 for(const [i,x] of arr(p.players).entries())if(!str(x.official_player_id)||!(str(x.name_zh)||str(x.name)))throw new Error("players["+i+"] 缺少 official_player_id 或中文姓名");
 for(const [i,x] of arr(p.matches).entries())if(!str(x.official_match_id)||!str(x.official_game_id)||!str(x.home_official_team_id)||!str(x.away_official_team_id))throw new Error("matches["+i+"] 缺少比赛 ID 或主客队官方 ID");
}
async function buildImportStatements(db,p){
 const season=p.season, competitionId=str(season.competition_id).toLowerCase()==="wcba"?"56":str(season.competition_id), stmts=[];
 const add=(sql,...args)=>{if(stmts.length>=10000)throw new Error("单次导入 SQL 操作超过 10000 条，请按赛季阶段拆分");stmts.push(db.prepare(sql).bind(...args))};
 add("INSERT INTO seasons(name,competition_id,official_season_id,start_date,end_date,is_current) VALUES(?,?,?,?,?,?) ON CONFLICT(competition_id,official_season_id) DO UPDATE SET name=excluded.name,start_date=excluded.start_date,end_date=excluded.end_date,is_current=excluded.is_current",str(season.name),competitionId,str(season.official_season_id),str(season.start_date)||null,str(season.end_date)||null,season.is_current?1:0);
 const seasonId="(SELECT id FROM seasons WHERE competition_id=? AND official_season_id=?)";
 const sargs=[competitionId,str(season.official_season_id)];
 for(const t of arr(p.teams)){add("INSERT INTO teams(official_team_id,name,short_name,city,logo_key) VALUES(?,?,?,?,NULL) ON CONFLICT(official_team_id) DO UPDATE SET name=excluded.name,short_name=excluded.short_name,city=excluded.city",str(t.official_team_id),str(t.name),str(t.short_name)||null,str(t.city)||null);add("INSERT OR IGNORE INTO team_seasons(season_id,team_id) VALUES("+seasonId+",(SELECT id FROM teams WHERE official_team_id=?))",...sargs,str(t.official_team_id))}
 const sourceCode=str(p.source?.code)||"wcba";
 const playerIdMap=new Map();
 // Resolve external IDs before creating stats. Existing reviewed mappings are authoritative.
 for(const p1 of arr(p.players)){
  const externalId=str(p1.official_player_id);
  const mapped=await first(db,"SELECT player_id FROM player_external_ids WHERE source=? AND external_id=?",[sourceCode,externalId]);
  let playerId=mapped?.player_id;
  if(!playerId){
   const existing=await first(db,"SELECT id FROM players WHERE official_player_id=?",[externalId]);
   if(existing)playerId=existing.id;
   else{
    const rawName=str(p1.name),zhRaw=str(p1.name_zh)||(/[\u3400-\u9fff]/.test(rawName)?rawName:"");
    const latinRaw=str(p1.name_latin),isChinesePlayer=/中国|china|chinese|香港|澳门|澳門|台湾|臺灣|hong\s*kong|macao|macau|taiwan/i.test(str(p1.nationality))||(!str(p1.nationality)&&!!zhRaw),zh=isChinesePlayer?zhRaw:normalizeForeignChineseName(zhRaw,latinRaw),latin=normalizeRomanizedName(latinRaw,isChinesePlayer),display=zh||latin||rawName,pos=normalizePosition(p1.position);
    await db.prepare("INSERT INTO players(official_player_id,name,name_zh,name_latin,profile_status,jersey_number,position,height_cm,weight_kg,birthday,nationality,photo_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(official_player_id) DO NOTHING")
     .bind(externalId,display,zh||null,latin||null,latin?"complete":"incomplete",str(p1.jersey_number)||null,pos,Number.isFinite(p1.height_cm)?p1.height_cm:null,Number.isFinite(p1.weight_kg)?p1.weight_kg:null,str(p1.birthday)||null,str(p1.nationality)||null,null).run();
    const created=await first(db,"SELECT id FROM players WHERE official_player_id=?",[externalId]);
    if(!created)throw new Error("无法解析球员内部 ID："+externalId);
    playerId=created.id;
   }
   await db.prepare("INSERT OR IGNORE INTO player_external_ids(player_id,source,external_id) VALUES(?,?,?)").bind(playerId,sourceCode,externalId).run();
   const confirmed=await first(db,"SELECT player_id FROM player_external_ids WHERE source=? AND external_id=?",[sourceCode,externalId]);
   if(!confirmed||confirmed.player_id!==playerId)throw new Error("球员外部 ID 映射冲突，已暂停导入："+externalId);
   playerId=confirmed.player_id;
  }
  playerIdMap.set(externalId,playerId);
  await db.prepare("INSERT INTO player_name_alignment(player_id,original_name,suggested_name,review_status,updated_at) VALUES(?,?,?,'pending',CURRENT_TIMESTAMP) ON CONFLICT(player_id) DO UPDATE SET original_name=COALESCE(player_name_alignment.original_name,excluded.original_name),suggested_name=CASE WHEN player_name_alignment.manual_name IS NULL THEN excluded.suggested_name ELSE player_name_alignment.suggested_name END,updated_at=CURRENT_TIMESTAMP")
   .bind(playerId,latinRaw||null,latin||null).run();
  const rawName=str(p1.name),zhRaw=str(p1.name_zh)||(/[\u3400-\u9fff]/.test(rawName)?rawName:""),latinRaw=str(p1.name_latin),isChinesePlayer=/中国|china|chinese|香港|澳门|澳門|台湾|臺灣|hong\s*kong|macao|macau|taiwan/i.test(str(p1.nationality))||(!str(p1.nationality)&&!!zhRaw),zh=isChinesePlayer?zhRaw:normalizeForeignChineseName(zhRaw,latinRaw),latin=normalizeRomanizedName(latinRaw,isChinesePlayer),pos=normalizePosition(p1.position);
  await db.prepare("UPDATE players SET name=CASE WHEN EXISTS(SELECT 1 FROM player_name_alignment a WHERE a.player_id=players.id AND a.manual_name IS NOT NULL) THEN name WHEN ?=0 AND COALESCE(TRIM(name_zh),'')<>'' THEN name ELSE COALESCE(?,name) END,name_zh=CASE WHEN ?=1 OR COALESCE(TRIM(name_zh),'')='' THEN COALESCE(?,name_zh) ELSE name_zh END,name_latin=CASE WHEN EXISTS(SELECT 1 FROM player_name_alignment a WHERE a.player_id=players.id AND a.manual_name IS NOT NULL) THEN name_latin ELSE COALESCE(?,name_latin) END,profile_status=CASE WHEN COALESCE(?,name_latin,'')<>'' THEN 'complete' ELSE profile_status END,jersey_number=COALESCE(?,jersey_number),position=COALESCE(?,position),height_cm=COALESCE(?,height_cm),weight_kg=COALESCE(?,weight_kg),birthday=COALESCE(?,birthday),nationality=COALESCE(?,nationality),updated_at=CURRENT_TIMESTAMP WHERE id=? AND NOT EXISTS(SELECT 1 FROM player_external_ids manual WHERE manual.player_id=players.id AND manual.source='admin_manual')")
   .bind(isChinesePlayer?1:0,zh||latin||null,isChinesePlayer?1:0,zh||null,latin||null,latin||null,str(p1.jersey_number)||null,pos,Number.isFinite(p1.height_cm)?p1.height_cm:null,Number.isFinite(p1.weight_kg)?p1.weight_kg:null,str(p1.birthday)||null,str(p1.nationality)||null,playerId).run();
 }
 for(const m of arr(p.matches)){add("INSERT INTO matches(official_match_id,official_game_id,season_id,phase_id,round_id,match_date,status,home_team_id,away_team_id,home_score,away_score,venue,source_updated_at) VALUES(?,?,"+seasonId+",?,?,?,?,(SELECT id FROM teams WHERE official_team_id=?),(SELECT id FROM teams WHERE official_team_id=?),?,?,?,?) ON CONFLICT(official_game_id) DO UPDATE SET official_match_id=excluded.official_match_id,season_id=excluded.season_id,phase_id=excluded.phase_id,round_id=excluded.round_id,match_date=excluded.match_date,status=excluded.status,home_team_id=excluded.home_team_id,away_team_id=excluded.away_team_id,home_score=excluded.home_score,away_score=excluded.away_score,venue=excluded.venue,source_updated_at=excluded.source_updated_at,updated_at=CURRENT_TIMESTAMP",str(m.official_match_id),str(m.official_game_id)||null,...sargs,str(m.phase_id)||null,str(m.round_id)||null,str(m.match_date)||null,str(m.status)||null,str(m.home_official_team_id),str(m.away_official_team_id),Number.isFinite(m.home_score)?m.home_score:null,Number.isFinite(m.away_score)?m.away_score:null,str(m.venue)||null,str(m.source_updated_at)||null);
  for(const q of arr(m.periods))add("INSERT INTO match_period_scores(match_id,period,home_score,away_score) SELECT id,?,?,? FROM matches WHERE official_game_id=? ON CONFLICT(match_id,period) DO UPDATE SET home_score=excluded.home_score,away_score=excluded.away_score",str(q.period,20),Number.isFinite(q.home_score)?q.home_score:null,Number.isFinite(q.away_score)?q.away_score:null,str(m.official_game_id));
  for(const q of arr(m.team_stats))add("INSERT INTO team_match_stats(match_id,team_id,stats_json) SELECT m.id,t.id,? FROM matches m JOIN teams t ON t.official_team_id=? WHERE m.official_game_id=? ON CONFLICT(match_id,team_id) DO UPDATE SET stats_json=excluded.stats_json,updated_at=CURRENT_TIMESTAMP",safeJson(q.stats),str(q.official_team_id),str(m.official_game_id));
  for(const q of arr(m.player_stats)){const pid=playerIdMap.get(str(q.official_player_id));if(!pid)throw new Error("比赛球员统计缺少已解析球员："+str(q.official_player_id));add("INSERT INTO player_match_stats(match_id,player_id,team_id,stats_json,source_status) SELECT m.id,?,t.id,?,? FROM matches m LEFT JOIN teams t ON t.official_team_id=? WHERE m.official_game_id=? ON CONFLICT(match_id,player_id) DO UPDATE SET team_id=excluded.team_id,stats_json=excluded.stats_json,source_status=excluded.source_status,updated_at=CURRENT_TIMESTAMP",pid,safeJson(q.stats),str(q.source_status)||"verified",str(q.official_team_id)||"",str(m.official_game_id))}}
 for(const q of arr(p.player_season_stats)){const pid=playerIdMap.get(str(q.official_player_id));if(!pid)throw new Error("赛季球员统计缺少已解析球员："+str(q.official_player_id));add("INSERT INTO player_season_stats(season_id,player_id,team_id,phase_id,count_type,stats_json) VALUES("+seasonId+",?,(SELECT id FROM teams WHERE official_team_id=?),?,?,?) ON CONFLICT(season_id,player_id,phase_id,count_type) DO UPDATE SET team_id=excluded.team_id,stats_json=excluded.stats_json,updated_at=CURRENT_TIMESTAMP",...sargs,pid,str(q.official_team_id)||"",str(q.phase_id)||"",str(q.count_type)||"average",safeJson(q.stats))}
 for(const q of arr(p.standings))add("INSERT INTO team_standings(season_id,phase_id,team_id,rank,wins,losses,stats_json) SELECT "+seasonId+",?,id,?,?,?,? FROM teams WHERE official_team_id=? ON CONFLICT(season_id,phase_id,team_id) DO UPDATE SET rank=excluded.rank,wins=excluded.wins,losses=excluded.losses,stats_json=excluded.stats_json,updated_at=CURRENT_TIMESTAMP",...sargs,str(q.phase_id)||"",Number.isFinite(q.rank)?q.rank:null,Number.isFinite(q.wins)?q.wins:null,Number.isFinite(q.losses)?q.losses:null,safeJson(q.stats),str(q.official_team_id));
 for(const q of arr(p.rankings)){const pid=playerIdMap.get(str(q.official_player_id));if(!pid)throw new Error("球员排行榜缺少已解析球员："+str(q.official_player_id));add("INSERT INTO player_rankings(season_id,phase_id,category,player_id,rank,value,stats_json) VALUES("+seasonId+",?,?,?,?,?,?) ON CONFLICT(season_id,phase_id,category,player_id) DO UPDATE SET rank=excluded.rank,value=excluded.value,stats_json=excluded.stats_json,updated_at=CURRENT_TIMESTAMP",...sargs,str(q.phase_id)||"",str(q.category)||"unknown",pid,Number.isFinite(q.rank)?q.rank:null,Number.isFinite(q.value)?q.value:null,safeJson(q.stats))};
 return stmts;
}

const LINSHI_HTML = String.raw`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WCBA 临时球员数据采集器</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f3f5f8;color:#172033;font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}.wrap{max-width:1100px;margin:28px auto;padding:0 18px}.card{background:#fff;border:1px solid #e1e6ee;border-radius:14px;padding:20px;margin:16px 0;box-shadow:0 3px 14px #15223808}h1{font-size:24px;margin:0 0 6px}.muted{color:#667085}.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}label{display:block;font-weight:600;font-size:13px}input{width:100%;padding:11px;border:1px solid #cbd3df;border-radius:8px;margin-top:6px;font:inherit}button{border:0;border-radius:8px;padding:10px 15px;background:#175cd3;color:white;font-weight:650;cursor:pointer}button.secondary{background:#e9eef6;color:#24324a}button:disabled{opacity:.5;cursor:wait}.actions{display:flex;gap:9px;align-items:center;margin-top:14px;flex-wrap:wrap}.status{margin-left:4px;color:#475467}.log{border:1px solid #dce3ed;border-radius:10px;margin:12px 0;overflow:hidden}.loghead{display:flex;justify-content:space-between;gap:10px;align-items:center;background:#f8fafc;padding:10px 12px}.logbody{padding:12px;overflow:auto;max-height:600px;background:#101828;color:#e6edf7;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.5 ui-monospace,monospace}.small{font-size:12px}@media(max-width:700px){.grid{grid-template-columns:1fr}.wrap{margin:14px auto}.card{padding:15px}}
</style></head><body><main class="wrap"><section class="card" id="loginCard"><h1>管理员登录</h1><p class="muted">请使用 WCBA DATA 管理员账户登录后进入临时采集器。</p><div class="grid" style="margin-top:14px"><label>管理员用户名<input id="loginUsername" autocomplete="username"></label><label>管理员密码<input id="loginPassword" type="password" autocomplete="current-password"></label></div><div class="actions"><button id="loginButton">登录</button><span class="status" id="loginStatus"></span></div></section><div id="collectorApp" hidden><section class="card"><div class="actions" style="justify-content:space-between;margin-top:0"><h1>WCBA 临时球员比赛数据采集器</h1><button class="secondary" id="logoutButton">退出登录</button></div><div class="muted">单场测试工具：只请求官方 playerdata 接口。可选将结果写入现有比赛的 player_match_stats；每次请求、响应原文和入库结果都会完整留档。</div>
<div class="grid" style="margin-top:18px"><label>官方 gameId（必填）<input id="gameId" placeholder="例如 1106563" inputmode="numeric"></label><label>官方 matchId（选填）<input id="matchId" placeholder="可从官方比赛详情页获取"></label><label>赛季 official seasonId（选填）<input id="seasonId" placeholder="例如 2092"></label></div>
<div class="actions"><label style="display:flex;gap:8px;align-items:center;font-weight:500"><input id="persist" type="checkbox" checked style="width:auto;margin:0"> 若数据库已有该场比赛，则写入球员技术统计</label></div>
<div class="actions"><button id="run">开始采集一场</button><button class="secondary" id="refresh">刷新日志</button><span class="status" id="status">等待操作</span></div></section>
</section><section class="card"><h2 style="font-size:18px;margin:0 0 8px">完整采集日志</h2><div class="muted small">保留完整请求参数、官方响应原文、解析结果、入库结果和错误堆栈；日志不做截断。每条日志均可单独复制，也可复制全部日志。</div><div class="actions"><button class="secondary" id="copyAll">复制全部日志</button></div><div id="logs"></div></section></main>
<script>
const $=id=>document.getElementById(id);let currentLogs=[];
function showCollector(){ $('loginCard').hidden=true; $('collectorApp').hidden=false; loadLogs().catch(e=>$('status').textContent=e.message) }
async function checkSession(){try{const r=await fetch('/api/auth/me',{cache:'no-store',credentials:'same-origin'});const j=await r.json();if(j.authenticated)showCollector()}catch{}}
$('loginButton').onclick=async()=>{const b=$('loginButton');b.disabled=true;$('loginStatus').textContent='正在登录…';try{const r=await fetch('/api/auth/login',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({username:$('loginUsername').value.trim(),password:$('loginPassword').value})});const j=await r.json();if(!r.ok)throw Error(j.error||'登录失败');$('loginPassword').value='';showCollector()}catch(e){$('loginStatus').textContent=e.message}finally{b.disabled=false}};
$('loginPassword').addEventListener('keydown',e=>{if(e.key==='Enter')$('loginButton').click()});
$('logoutButton').onclick=async()=>{await fetch('/api/auth/logout',{method:'POST',credentials:'same-origin'});$('collectorApp').hidden=true;$('loginCard').hidden=false;$('loginStatus').textContent='已退出登录'};
checkSession();
const pretty=x=>JSON.stringify(x,null,2);
async function loadLogs(){const r=await fetch('/admin/linshi/api/logs',{cache:'no-store'});const j=await r.json();if(!r.ok)throw Error(j.error||'读取日志失败');currentLogs=j.data||[];renderLogs()}
function renderLogs(){const root=$('logs');root.innerHTML='';if(!currentLogs.length){root.textContent='暂无采集日志';return}for(const item of currentLogs){const box=document.createElement('div');box.className='log';const head=document.createElement('div');head.className='loghead';const title=document.createElement('strong');title.textContent='#'+item.id+' · '+item.game_id+' · '+item.outcome+' · '+item.created_at;const copy=document.createElement('button');copy.className='secondary';copy.textContent='复制本条日志';copy.onclick=()=>copyText(pretty(item));head.append(title,copy);const body=document.createElement('pre');body.className='logbody';body.textContent=pretty(item);box.append(head,body);root.append(box)}}
async function copyText(text){try{await navigator.clipboard.writeText(text);$('status').textContent='已复制到剪贴板'}catch(e){const t=document.createElement('textarea');t.value=text;document.body.append(t);t.select();document.execCommand('copy');t.remove();$('status').textContent='已复制到剪贴板'}}
$('run').onclick=async()=>{const gameId=$('gameId').value.trim();if(!gameId){$('status').textContent='请填写 gameId';return}const button=$('run');button.disabled=true;$('status').textContent='正在请求官方接口，请稍候…';try{const r=await fetch('/admin/linshi/api/run',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({gameId,matchId:$('matchId').value.trim(),seasonId:$('seasonId').value.trim(),persist:$('persist').checked})});const j=await r.json();if(!r.ok)throw Error(j.error||'采集失败');$('status').textContent='采集完成：接口 '+(j.apiOk?'成功':'失败')+'；球员记录 '+(j.playerCount??0)+'；入库 '+(j.persistedRows??'未执行')+' 条';await loadLogs()}catch(e){$('status').textContent='失败：'+e.message;await loadLogs().catch(()=>{})}finally{button.disabled=false}};
$('refresh').onclick=()=>loadLogs().catch(e=>$('status').textContent=e.message);
$('copyAll').onclick=()=>copyText(pretty(currentLogs));
loadLogs().catch(e=>$('status').textContent=e.message);
</script></body></html>`;

async function ensureLinshiLogTable(db){
 await db.prepare("CREATE TABLE IF NOT EXISTS wcba_linshi_capture_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, game_id TEXT NOT NULL, match_id TEXT, season_id TEXT, outcome TEXT NOT NULL, request_json TEXT NOT NULL, endpoint_url TEXT, http_status INTEGER, api_ok INTEGER, response_body TEXT, response_json TEXT, player_count INTEGER, persisted_rows INTEGER, persisted_match_id INTEGER, persist_result_json TEXT, error_message TEXT, error_stack TEXT, duration_ms INTEGER)").run();
}
async function handleLinshi(req,env,u){
 if(u.pathname==="/linshi"||u.pathname==="/linshi/"){
  if(req.method!=="GET"&&req.method!=="HEAD")return json({error:"Method not allowed"},405);
  return new Response(LINSHI_HTML,{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store"}});
 }
 if(u.pathname==="/linshi/api/logs"&&req.method==="GET"){
  await ensureLinshiLogTable(env.DB);
  const rows=await all(env.DB,"SELECT * FROM wcba_linshi_capture_logs ORDER BY id DESC LIMIT 30");
  return json({data:rows.data});
 }
 if(u.pathname==="/linshi/api/run"&&req.method==="POST"){
  const origin=req.headers.get("Origin");if(!origin||new URL(origin).origin!==u.origin)return json({error:"请求来源校验失败"},403);
  const body=await req.json().catch(()=>({}));
  const gameId=str(String(body.gameId||""),40),matchId=str(String(body.matchId||""),40),seasonId=str(String(body.seasonId||""),40);
  if(!/^\d+$/.test(gameId))return json({error:"gameId 必须是数字"},400);
  const page="https://www.cba.net.cn/wcbascsgqysj/index.jhtml?competitionId=56&gameId="+encodeURIComponent(gameId)+(matchId?"&matchId="+encodeURIComponent(matchId):"")+(seasonId?"&seasonId="+encodeURIComponent(seasonId):"");
  const request={endpointKey:"match_player_data",params:{gameId},sourcePage:page,persist:body.persist!==false};
  await ensureLinshiLogTable(env.DB);
  const started=Date.now();let result=null,persistResult=null,match=null,error=null;
  try{
   result=await probeWcbaEndpoint({key:"match_player_data",params:{gameId},sourcePage:page,db:env.DB});
   if(result.ok&&body.persist!==false){
    match=await first(env.DB,"SELECT id,season_id,official_game_id,official_match_id FROM matches WHERE CAST(official_game_id AS TEXT)=? OR CAST(official_match_id AS TEXT)=? ORDER BY id DESC LIMIT 1",[gameId,matchId||gameId]);
    if(match)persistResult=await persistWcbaPlayerMatchStats(env.DB,match.id,result.data);
   }
  }catch(e){error=e}
  const rawBody=String(result?.rawBody??"");
  const responseJson=result?.data===undefined?null:JSON.stringify(result.data);
  const playerCount=Array.isArray(result?.data?.data)?result.data.data.reduce((n,g)=>n+(Array.isArray(g?.teamPlayerData)?g.teamPlayerData.length:0),0):0;
  const outcome=error?"error":!result?.ok?"api_failed":persistResult?.pending?"empty_data":persistResult?"persisted":"captured";
  const errorMessage=error?String(error.message||error):null,errorStack=error?String(error.stack||""):null;
  const ins=await env.DB.prepare("INSERT INTO wcba_linshi_capture_logs(game_id,match_id,season_id,outcome,request_json,endpoint_url,http_status,api_ok,response_body,response_json,player_count,persisted_rows,persisted_match_id,persist_result_json,error_message,error_stack,duration_ms) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
   .bind(gameId,matchId||null,seasonId||null,outcome,JSON.stringify(request),result?.endpoint||null,Number.isFinite(result?.httpStatus)?result.httpStatus:null,result?.ok?1:0,rawBody,responseJson,playerCount,persistResult?.rowsWritten??null,match?.id??null,persistResult?JSON.stringify(persistResult):null,errorMessage,errorStack,Date.now()-started).run();
  const logId=ins.meta?.last_row_id??null;
  if(error)return json({ok:false,error:errorMessage,logId,apiOk:!!result?.ok,playerCount,persistedRows:null},500);
  return json({ok:true,logId,apiOk:!!result?.ok,playerCount,persistedRows:persistResult?.rowsWritten??null,pending:!!persistResult?.pending,matchedDatabaseGame:!!match});
 }
 return json({error:"Not found"},404);
}

export default {async fetch(req,env){
 const u=new URL(req.url);if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors(req,env)});const cachedResponse=await readPublicCache(req);
 if(u.pathname==="/admin/linshi"||u.pathname==="/admin/linshi/"||u.pathname.startsWith("/admin/linshi/api/")){try{return await handleLinshi(req,env,u)}catch(e){return json({error:String(e?.message||e),stack:String(e?.stack||"")},500)}}if(cachedResponse)return withCors(cachedResponse,req,env);
 try{
  if(u.pathname.startsWith("/api/auth/")){
   if(u.pathname==="/api/auth/status"&&req.method==="GET"){const row=await first(env.DB,"SELECT COUNT(*) count FROM admin_users");return withCors(json({setupRequired:!Number(row?.count||0)}),req,env)}
   if(!["GET","HEAD","OPTIONS"].includes(req.method)&&!sameOrigin(req))return withCors(json({error:"请求来源校验失败"},403),req,env);
   if(u.pathname==="/api/auth/setup"&&req.method==="POST"){
    const count=await first(env.DB,"SELECT COUNT(*) count FROM admin_users");
    if(Number(count?.count||0)>0)return withCors(json({error:"管理员账户已初始化"},409),req,env);
    const b=await req.json().catch(()=>({})),bootstrap=str(b.bootstrap_key,300),username=str(b.username,40),password=typeof b.password==="string"?b.password:"";
    if(!env.ADMIN_BOOTSTRAP_KEY||bootstrap!==env.ADMIN_BOOTSTRAP_KEY)return withCors(json({error:"初始化密钥不正确"},401),req,env);
    if(!/^[a-zA-Z0-9_]{4,40}$/.test(username)||password.length<12||password.length>128)return withCors(json({error:"用户名需为 4–40 位字母、数字或下划线，密码需为 12–128 位"},400),req,env);
    const salt=randomHex(16),hash=await passwordHash(password,salt);
    try{await env.DB.prepare("INSERT INTO admin_users(username,password_hash,password_salt,password_iterations) VALUES(?,?,?,100000)").bind(username,hash,salt).run()}catch{return withCors(json({error:"管理员账户初始化失败，可能已被创建"},409),req,env)}
    return withCors(json({ok:true}),req,env)
   }
   if(u.pathname==="/api/auth/login"&&req.method==="POST"){
    const ip=getCloudflareClientIp(req);
    if(!ip)return withCors(json({error:"无法确认客户端 IP，登录请求已拒绝"},503),req,env);
    const ipHash=await hashClientIp(ip,env),now=Math.floor(Date.now()/1000);
    const rate=await recordLoginRequest(env.DB,ipHash,now);
    if(rate.decision!=="allowed"){
     const eventType=rate.decision==="banned"?"ip_banned":"ip_minute_limited";
     await recordLoginEvent(env.DB,{ipHash,eventType,nowSeconds:now,detail:{retryAfter:rate.retryAfter}});
     const message=rate.decision==="banned"?"当前 IP 已触发登录保护，暂时禁止登录。":"当前 IP 登录请求过于频繁，请稍后再试。";
     return withCors(json({error:message},429,{"retry-after":String(rate.retryAfter)}),req,env);
    }
    const cooldown=await getLoginCooldown(env.DB,ipHash,now);
    if(cooldown>0){
     await recordLoginEvent(env.DB,{ipHash,eventType:"login_cooldown",nowSeconds:now,detail:{retryAfter:cooldown}});
     return withCors(json({error:"登录失败冷却中，请稍后再试。"},429,{"retry-after":String(cooldown)}),req,env);
    }
    const b=await req.json().catch(()=>({})),username=str(b.username,40),password=typeof b.password==="string"?b.password:"";
    const user=await first(env.DB,"SELECT * FROM admin_users WHERE username=? COLLATE NOCASE AND is_active=1",[username]);
    const candidate=user?await passwordHash(password,user.password_salt,user.password_iterations):await passwordHash(password,"00000000000000000000000000000000");
    if(!user||candidate!==user.password_hash){
     const state=await recordLoginFailure(env.DB,ipHash,now);
     const retryAfter=Math.max(1,Number(state.cooldown_until)-now);
     await recordLoginEvent(env.DB,{ipHash,eventType:"login_failed",username,nowSeconds:now,detail:{failureCount:Number(state.failed_attempts),retryAfter}});
     return withCors(json({error:"用户名或密码不正确；请等待 "+retryAfter+" 秒后再试。"},401,{"retry-after":String(retryAfter)}),req,env);
    }
    const token=randomHex(32),expires=new Date(Date.now()+7*86400000).toISOString();
    await env.DB.prepare("INSERT INTO admin_sessions(admin_user_id,token_hash,expires_at) VALUES(?,?,?)").bind(user.id,await sha256(token),expires).run();
    await env.DB.prepare("UPDATE admin_users SET last_login_at=CURRENT_TIMESTAMP,failed_login_attempts=0,locked_until=NULL WHERE id=?").bind(user.id).run();
    await clearLoginFailures(env.DB,ipHash,now);
    await recordLoginEvent(env.DB,{ipHash,eventType:"login_success",username,nowSeconds:now});
    const response=withCors(json({ok:true,username:user.username}),req,env);response.headers.set("Set-Cookie",sessionCookie(token,604800));return response
   }
   if(u.pathname==="/api/auth/logout"&&req.method==="POST"){
    const token=cookieValue(req,"wcba_admin_session");if(token)await env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash=?").bind(await sha256(token)).run();
    const response=withCors(json({ok:true}),req,env);response.headers.set("Set-Cookie",sessionCookie("",0));return response
   }
   if(u.pathname==="/api/auth/me"&&req.method==="GET"){
    const token=cookieValue(req,"wcba_admin_session"),user=token?await first(env.DB,"SELECT u.username FROM admin_sessions s JOIN admin_users u ON u.id=s.admin_user_id WHERE s.token_hash=? AND s.expires_at>? AND u.is_active=1",[await sha256(token),new Date().toISOString()]):null;
    return withCors(json({authenticated:!!user,username:user?.username||null}),req,env)
   }
   return withCors(json({error:"Not found"},404),req,env)
  }
  if(u.pathname==="/api/internal/trash/purge"&&req.method==="POST"){
   const expected=String(env.WCBA_TRASH_PURGE_TOKEN||"");
   const supplied=String(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
   if(!expected||supplied.length!==expected.length||supplied!==expected)return withCors(json({error:"Unauthorized"},401),req,env);
   const result=await env.DB.prepare("DELETE FROM admin_trash WHERE purge_after<=CURRENT_TIMESTAMP").run();
   return withCors(json({ok:true,purged:Number(result.meta?.changes||0),at:new Date().toISOString()}),req,env)
  }
  if(u.pathname==="/api/monitor/wcba"&&req.method==="POST"){
   const expected=String(env.MONITOR_TOKEN||""),supplied=String(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
   let authorized=expected.length>0&&expected.length===supplied.length;
   if(authorized){let diff=0;for(let i=0;i<expected.length;i++)diff|=expected.charCodeAt(i)^supplied.charCodeAt(i);authorized=diff===0}
   if(!authorized)return withCors(json({error:"Unauthorized"},401),req,env);
   const body=await req.json().catch(()=>({})),runKey=str(body.run_key,160)||randomHex(16);
   try{
    const schema=await first(env.DB,"SELECT name FROM sqlite_master WHERE type='table' AND name='wcba_monitor_runs'");
    if(!schema)return withCors(json({error:"自动监测数据库迁移 0016 尚未应用",migrationRequired:true},503),req,env);
    const existing=await first(env.DB,"SELECT id,status,discovered_run_id,changes_json,tasks_created FROM wcba_monitor_runs WHERE run_key=?",[runKey]);
    if(existing)return withCors(json({ok:true,duplicate:true,monitorRunId:existing.id,status:existing.status,discoveryRunId:existing.discovered_run_id,changes:JSON.parse(existing.changes_json||"{}"),tasksCreated:existing.tasks_created||0}),req,env);
    const season=await first(env.DB,"SELECT id,name,official_season_id FROM seasons WHERE competition_id='56' ORDER BY is_current DESC,CAST(substr(name,1,4) AS INTEGER) DESC,id DESC LIMIT 1");
    if(!season)return withCors(json({error:"数据库中没有已登记的 WCBA 赛季；请先在后台同步官方赛季列表"},409),req,env);
    const ins=await env.DB.prepare("INSERT INTO wcba_monitor_runs(run_key,season_id,status,started_at) VALUES(?,?,'running',CURRENT_TIMESTAMP)").bind(runKey,season.id).run();
    const monitorRunId=Number(ins.meta?.last_row_id||0),requestId=randomHex(8);
    const previousMonitor=await first(env.DB,"SELECT started_at,changes_json FROM wcba_monitor_runs WHERE season_id=? AND id<? AND status IN ('completed','partial','skipped') ORDER BY id DESC LIMIT 1",[season.id,monitorRunId]);
    let previousMonitorChanges={};try{previousMonitorChanges=JSON.parse(previousMonitor?.changes_json||"{}")}catch{}
    const previousMonitorAge=previousMonitor?.started_at?Math.max(0,(Date.now()-Date.parse(previousMonitor.started_at+"Z"))/3600000):Infinity;
    if(previousMonitorChanges.seasonMode==="quiet"&&previousMonitorAge<24){
     const queued=await all(env.DB,"SELECT run_id,task_type FROM wcba_collection_tasks WHERE season_id=? AND status='queued' AND cursor_json LIKE '%monitor_run_id%' ORDER BY CASE task_type WHEN 'player_profiles' THEN 1 WHEN 'season_phase' THEN 2 WHEN 'schedules' THEN 3 WHEN 'team_profiles' THEN 4 WHEN 'player_statistics' THEN 5 WHEN 'matches' THEN 6 WHEN 'team_statistics' THEN 7 ELSE 8 END,run_id",[season.id]);
     const skippedChanges={...previousMonitorChanges,skipped:true,skipReason:"官方接口上次未提供当前轮次且关键发现接口正常，休赛期按每日频率复查。"};
     await env.DB.prepare("UPDATE wcba_monitor_runs SET status='skipped',changes_json=?,finished_at=CURRENT_TIMESTAMP,request_id=? WHERE id=?").bind(JSON.stringify(skippedChanges),requestId,monitorRunId).run();
     return withCors(json({ok:true,monitorRunId,status:"skipped",changes:skippedChanges,tasksCreated:0,tasks:queued.data.map(x=>({runId:x.run_id,taskType:x.task_type})),requestId}),req,env);
    }
    try{
     const result=await collectWcbaSeason(env.DB,{seasonId:season.official_season_id,seasonName:season.name,requestId});
     if(!result.runId)throw new Error("赛季发现未生成来源任务");
     const discoveryStatus=result.requestsPaused?"paused":result.playerIds?.length?"completed":"partial";
     await env.DB.prepare("INSERT INTO wcba_collection_tasks(run_id,season_id,official_season_id,season_name,phase_id,player_ids_json,next_offset,total_players,status,last_error,task_type,cursor_json,progress_done,progress_total,request_count,success_count,error_count,snapshot_count) VALUES(?,?,?,?,?,?,0,?,?,?,?,?,0,?,0,0,?,?)")
      .bind(result.runId,season.id,String(season.official_season_id),season.name,String(result.phaseId||""),JSON.stringify(result.playerIds||[]),Number(result.playerIds?.length||0),discoveryStatus,result.errors?JSON.stringify((result.results||[]).filter(x=>!x.ok)).slice(0,3000):null,"season_discovery",JSON.stringify({monitor_run_id:monitorRunId}),Number(result.playerIds?.length||0),Number(result.errors||0),Number(result.snapshotsSaved||0)).run();
     await env.DB.prepare("UPDATE sync_runs SET status=?,finished_at=CASE WHEN ?='paused' THEN NULL ELSE CURRENT_TIMESTAMP END WHERE id=?").bind(discoveryStatus,discoveryStatus,result.runId).run();
     const previous=await first(env.DB,"SELECT t.player_ids_json,t.phase_id FROM wcba_monitor_runs m JOIN wcba_collection_tasks t ON t.run_id=m.discovered_run_id WHERE m.season_id=? AND m.status='completed' AND m.id<? ORDER BY m.id DESC LIMIT 1",[season.id,monitorRunId]);
     const oldIds=previous?JSON.parse(previous.player_ids_json||"[]").map(String).sort():[];
     const newIds=(result.playerIds||[]).map(String).sort();
     const playerIdsChanged=!previous||JSON.stringify(oldIds)!==JSON.stringify(newIds);
     const phaseChanged=!previous||String(previous.phase_id||"")!==String(result.phaseId||"");
     const endpointChanged=(label)=>{const item=(result.results||[]).find(x=>x.label===label);return !!item&&item.ok&&!item.duplicate};
     const scheduleChanged=endpointChanged("latest_match_schedule")||endpointChanged("phase_menus");
     const requiredDiscoveryOk=["phase_menus","latest_match_schedule","latest_match"].every(label=>(result.results||[]).some(x=>x.label===label&&x.ok));
     const roundAvailable=result.currentRound!==null&&result.currentRound!==undefined&&String(result.currentRound).trim()!=="";
     const seasonMode=roundAvailable?"active":requiredDiscoveryOk?"quiet":"unknown";
     const changes={playerIdsChanged,phaseChanged,scheduleChanged,firstObservation:!previous,playerCount:newIds.length,phaseId:String(result.phaseId||""),currentRound:result.currentRound??null,seasonMode,officialSeasonId:String(season.official_season_id)};
     const now=Date.now(),quietMode=seasonMode==="quiet";
     const intervals={player_profiles:quietMode?72:24,player_statistics:quietMode?72:12,team_profiles:quietMode?72:24,season_phase:quietMode?72:24,schedules:quietMode?24:6,matches:quietMode?24:6,team_statistics:quietMode?72:12};
     const candidates=[];
     if(playerIdsChanged){candidates.push("player_profiles");candidates.push("player_statistics");}
     if(phaseChanged){candidates.push("season_phase");candidates.push("player_statistics");}
     if(scheduleChanged){candidates.push("schedules");candidates.push("matches");candidates.push("player_statistics");candidates.push("team_statistics");}
     for(const type of Object.keys(intervals)){
      const last=await first(env.DB,"SELECT r.started_at,t.status FROM wcba_collection_tasks t JOIN sync_runs r ON r.id=t.run_id WHERE t.season_id=? AND t.task_type=? ORDER BY t.run_id DESC LIMIT 1",[season.id,type]);
      const age=last?.started_at?Math.max(0,(now-Date.parse(last.started_at+"Z"))/3600000):Infinity;
      const active=await first(env.DB,"SELECT run_id FROM wcba_collection_tasks WHERE season_id=? AND task_type=? AND status IN ('queued','running','paused') LIMIT 1",[season.id,type]);
      if(!active&&age>=intervals[type]&&!candidates.includes(type))candidates.push(type);
     }
     const uniqueTypes=[...new Set(candidates)],created=[];
     for(const type of uniqueTypes){
      const active=await first(env.DB,"SELECT run_id FROM wcba_collection_tasks WHERE season_id=? AND task_type=? AND status IN ('queued','running','paused') LIMIT 1",[season.id,type]);
      if(active)continue;
      const needsPlayers=["player_profiles","player_statistics"].includes(type);
      if(needsPlayers&&!newIds.length)continue;
      if(type==="player_statistics"&&!String(result.phaseId||"").trim())continue;
      const total=needsPlayers?newIds.length:1;
      const run=await env.DB.prepare("INSERT INTO sync_runs(source_name,season_id,status,message) VALUES(?,?,'queued',?)").bind("WCBA monitor queue: "+type,season.id,"自动监测入队；来源发现任务 #"+result.runId+"；监测记录 #"+monitorRunId).run();
      const taskRunId=Number(run.meta?.last_row_id||0);
      await env.DB.prepare("INSERT INTO wcba_collection_tasks(run_id,season_id,official_season_id,season_name,phase_id,player_ids_json,next_offset,total_players,status,last_error,task_type,cursor_json,progress_done,progress_total,request_count,success_count,error_count,snapshot_count) VALUES(?,?,?,?,?,?,0,?,'queued',NULL,?,?,0,?,0,0,0,0)")
       .bind(taskRunId,season.id,String(season.official_season_id),season.name,String(result.phaseId||""),JSON.stringify(needsPlayers?newIds:[]),total,type,JSON.stringify({next_offset:0,source_run_id:result.runId,monitor_run_id:monitorRunId}),total).run();
      created.push({runId:taskRunId,taskType:type});
     }
     const events=[];
     for(const [type,changed] of [["player_ids",playerIdsChanged],["phase",phaseChanged],["schedule",scheduleChanged]])if(changed){
      await env.DB.prepare("INSERT INTO wcba_monitor_events(monitor_run_id,season_id,event_type,entity_key,details_json) VALUES(?,?,?,?,?)").bind(monitorRunId,season.id,type,String(season.official_season_id),JSON.stringify(changes)).run();
      events.push(type);
     }
     await env.DB.prepare("UPDATE wcba_monitor_runs SET status=?,discovered_run_id=?,changes_json=?,tasks_created=?,finished_at=CURRENT_TIMESTAMP,request_id=? WHERE id=?")
      .bind(discoveryStatus, result.runId,JSON.stringify(changes),created.length,requestId,monitorRunId).run();
     const queued=await all(env.DB,"SELECT run_id,task_type FROM wcba_collection_tasks WHERE season_id=? AND status='queued' AND cursor_json LIKE '%\"monitor_run_id\"%' ORDER BY CASE task_type WHEN 'player_profiles' THEN 1 WHEN 'season_phase' THEN 2 WHEN 'schedules' THEN 3 WHEN 'team_profiles' THEN 4 WHEN 'player_statistics' THEN 5 WHEN 'matches' THEN 6 WHEN 'team_statistics' THEN 7 ELSE 8 END,run_id",[season.id]);
     return withCors(json({ok:discoveryStatus!=="failed",monitorRunId,status:discoveryStatus,discoveryRunId:result.runId,changes,events,tasksCreated:created.length,tasks:queued.data.map(x=>({runId:x.run_id,taskType:x.task_type})),requests:result.results?.length||0,snapshotsSaved:result.snapshotsSaved||0,errors:result.errors||0,requestId}),req,env);
    }catch(error){
     await env.DB.prepare("UPDATE wcba_monitor_runs SET status='failed',error_message=?,finished_at=CURRENT_TIMESTAMP WHERE id=?").bind(str(error?.message||error,3000),monitorRunId).run().catch(()=>{});
     throw error;
    }
   }catch(e){return withCors(json({ok:false,error:str(e?.message||e,1200),errorType:str(e?.name||"Error",100)},500),req,env)}
  }
  if(u.pathname.startsWith("/api/admin/")){
   const hasAdminSession=await sessionAdmin(req,env),hasMonitorToken=monitorTokenMatches(req,env);
   const monitorScoped=hasMonitorToken&&!hasAdminSession;
   const monitorTaskRoute=req.method==="POST"&&["/api/admin/tasks/action","/api/admin/wcba/tasks/run"].includes(u.pathname);
   if(!monitorScoped&&!["GET","HEAD","OPTIONS"].includes(req.method)&&!sameOrigin(req))return withCors(json({error:"请求来源校验失败"},403),req,env);
   if(!hasAdminSession&&!(monitorScoped&&monitorTaskRoute))return withCors(json({error:"Unauthorized"},401),req,env);
   if(u.pathname==="/api/admin/wcba/monitor/history"&&req.method==="GET"){
    const rows=await all(env.DB,"SELECT m.id,m.season_id,m.status,m.started_at,m.finished_at,m.discovered_run_id,m.changes_json,m.tasks_created,m.error_message,m.request_id,s.name AS season_name,s.official_season_id FROM wcba_monitor_runs m JOIN seasons s ON s.id=m.season_id ORDER BY m.id DESC LIMIT 30");
    return withCors(json({data:rows.data.map(x=>({...x,changes:JSON.parse(x.changes_json||"{}")}))}),req,env)
   }
   if(u.pathname==="/api/admin/wcba/player-stats-audit"&&req.method==="GET"){
    const [totals,seasons,samples]=await Promise.all([
     first(env.DB,"SELECT COUNT(*) AS rows_total,COUNT(DISTINCT match_id) AS matches_with_stats,COUNT(DISTINCT player_id) AS players_with_stats FROM player_match_stats"),
     all(env.DB,"SELECT s.id season_id,s.name season,COUNT(p.match_id) AS rows_total,COUNT(DISTINCT p.match_id) AS matches_with_stats,COUNT(DISTINCT p.player_id) AS players_with_stats FROM seasons s LEFT JOIN matches m ON m.season_id=s.id LEFT JOIN player_match_stats p ON p.match_id=m.id WHERE s.competition_id IN ('56','wcba') GROUP BY s.id,s.name ORDER BY s.id DESC"),
     all(env.DB,"SELECT m.id match_id,m.official_game_id,m.match_date,s.name season,COUNT(p.match_id) AS player_rows,COUNT(DISTINCT p.team_id) AS player_teams,COUNT(DISTINCT p.player_id) AS players FROM matches m LEFT JOIN seasons s ON s.id=m.season_id LEFT JOIN player_match_stats p ON p.match_id=m.id GROUP BY m.id,m.official_game_id,m.match_date,s.name HAVING COUNT(p.match_id)>0 ORDER BY m.match_date DESC,m.id DESC LIMIT 20")
    ]);
    const targetSeason = await first(env.DB,"SELECT id FROM seasons WHERE name LIKE '2025-2026%' AND competition_id IN ('56','wcba') ORDER BY CASE WHEN competition_id='56' THEN 0 ELSE 1 END,id LIMIT 1");
    const recentPlayerRequests = await all(env.DB,
     "SELECT l.id,l.run_id,l.season_id,l.stage,l.label,l.request_params,l.http_status,l.api_status,l.outcome,l.detail_json,l.snapshot_id,l.created_at,r.raw_json FROM wcba_collection_logs l LEFT JOIN raw_api_snapshots r ON r.id=l.snapshot_id WHERE l.endpoint_key='match_player_data' AND l.season_id=? ORDER BY l.id DESC LIMIT 100",
     [Number(targetSeason?.id||-1)]
    );
    // Do not rely on collection-log season_id: legacy collectors may have saved
    // playerdata snapshots without a season-scoped log. Match snapshots directly
    // to this season's official game IDs from request_params.gameId.
    const matchPlayerSnapshots = await all(env.DB,
     "SELECT m.id AS match_id,m.official_game_id,m.match_date,m.status,"+
     "COUNT(r.id) AS snapshot_count,MAX(r.id) AS latest_snapshot_id,"+

     "(SELECT r2.parse_status FROM raw_api_snapshots r2 WHERE instr(lower(r2.endpoint),'/cbamatch/games/player/playerdata')>0 AND CAST(json_extract(r2.request_params,'$.gameId') AS TEXT)=CAST(m.official_game_id AS TEXT) ORDER BY r2.id DESC LIMIT 1) AS parse_status,"+
     "(SELECT r2.endpoint FROM raw_api_snapshots r2 WHERE instr(lower(r2.endpoint),'/cbamatch/games/player/playerdata')>0 AND CAST(json_extract(r2.request_params,'$.gameId') AS TEXT)=CAST(m.official_game_id AS TEXT) ORDER BY r2.id DESC LIMIT 1) AS endpoint,"+
     "(SELECT r2.raw_json FROM raw_api_snapshots r2 WHERE instr(lower(r2.endpoint),'/cbamatch/games/player/playerdata')>0 AND CAST(json_extract(r2.request_params,'$.gameId') AS TEXT)=CAST(m.official_game_id AS TEXT) ORDER BY r2.id DESC LIMIT 1) AS raw_json "+
     "FROM matches m LEFT JOIN raw_api_snapshots r "+
     "ON instr(lower(r.endpoint),'/cbamatch/games/player/playerdata')>0 "+
     "AND CAST(json_extract(r.request_params,'$.gameId') AS TEXT)=CAST(m.official_game_id AS TEXT) "+
     "WHERE m.season_id=? GROUP BY m.id,m.official_game_id,m.match_date,m.status "+
     "ORDER BY m.match_date DESC,m.id DESC LIMIT 300",
     [Number(targetSeason?.id||-1)]
    );
    const matchPlayerSnapshotDiagnostics = matchPlayerSnapshots.data.map(row=>{
     let payload=null;
     try{payload=JSON.parse(row.raw_json||"null")}catch{}
     const data=payload?.data;
     const groups=[];
     const visit=(value,depth=0)=>{
      if(depth>7||value==null||typeof value!=="object")return;
      if(!Array.isArray(value)&&Array.isArray(value.teamPlayerData)){
       groups.push({teamId:value.teamId??value.team_id??value.officialTeamId??value.official_team_id??null,players:value.teamPlayerData.length});
       return;
      }
      for(const child of Array.isArray(value)?value:Object.values(value))visit(child,depth+1);
     };
     visit(data);
     return {match_id:row.match_id,game_id:row.official_game_id,match_date:row.match_date,match_status:row.status,snapshot_count:row.snapshot_count,latest_snapshot_id:row.latest_snapshot_id,latest_snapshot_at:row.latest_snapshot_at,parse_status:row.parse_status,endpoint:row.endpoint,payload_status:payload?.status??null,data_type:Array.isArray(data)?"array":typeof data,data_count:Array.isArray(data)?data.length:null,team_groups:groups.length,groups};
    });
    const playerRequestDiagnostics = recentPlayerRequests.data.map(row=>{
     let payload=null,detail={};
     try{payload=JSON.parse(row.raw_json||"null")}catch{}
     try{detail=JSON.parse(row.detail_json||"{}")}catch{}
     const groups=[];
     const visit=(value,depth=0)=>{
      if(depth>7||value==null||typeof value!=="object")return;
      if(!Array.isArray(value)&&Array.isArray(value.teamPlayerData)){
       groups.push({keys:Object.keys(value).slice(0,24),teamId:value.teamId??value.team_id??value.officialTeamId??value.official_team_id??null,players:value.teamPlayerData.length});
       return;
      }
      for(const child of Array.isArray(value)?value:Object.values(value))visit(child,depth+1);
     };
     visit(payload?.data??payload);
     return {log_id:row.id,run_id:row.run_id,season_id:row.season_id,stage:row.stage,label:row.label,request_params:row.request_params,http_status:row.http_status,api_status:row.api_status,outcome:row.outcome,snapshot_id:row.snapshot_id,created_at:row.created_at,error:detail.error||null,payload_status:payload?.status??null,data_type:Array.isArray(payload?.data)?"array":typeof payload?.data,data_count:Array.isArray(payload?.data)?payload.data.length:null,team_groups:groups.length,groups};
    });
    return withCors(json({totals:totals||{rows_total:0,matches_with_stats:0,players_with_stats:0},seasons:seasons.data,sample_matches:samples.data,player_request_diagnostics:playerRequestDiagnostics,match_player_snapshot_diagnostics:matchPlayerSnapshotDiagnostics,match_player_snapshot_summary:{season_id:Number(targetSeason?.id||0),matches_checked:matchPlayerSnapshotDiagnostics.length,matches_with_snapshots:matchPlayerSnapshotDiagnostics.filter(x=>x.snapshot_count>0).length,snapshots_total:matchPlayerSnapshotDiagnostics.reduce((n,x)=>n+Number(x.snapshot_count||0),0)},checked_at:new Date().toISOString()}),req,env)
   }
   if(u.pathname==="/api/admin/wcba/data-status"&&req.method==="GET"){
    const nowBeijing=new Date(Date.now()+8*60*60*1000).toISOString().slice(0,16).replace("T"," ");
    const seasons=await all(env.DB,"SELECT id,name,official_season_id,is_current FROM (SELECT id,name,official_season_id,is_current,ROW_NUMBER() OVER (PARTITION BY TRIM(REPLACE(name,'赛季',''))||':'||COALESCE(official_season_id,'') ORDER BY CASE WHEN competition_id='56' THEN 0 ELSE 1 END,id ASC) AS season_rank FROM seasons WHERE competition_id IN ('56','wcba')) WHERE season_rank=1 ORDER BY CAST(substr(TRIM(REPLACE(name,'赛季','')),1,4) AS INTEGER) DESC,id DESC");
    const data=[];
    for(const season of seasons.data){
     const sid=Number(season.id);
     const counts=await env.DB.prepare(`SELECT
      (SELECT COUNT(*) FROM matches WHERE season_id=?) AS matches,
      (SELECT COUNT(DISTINCT player_id) FROM player_match_stats x JOIN matches m ON m.id=x.match_id WHERE m.season_id=?) AS match_players,
      (SELECT COUNT(DISTINCT player_id) FROM player_season_stats WHERE season_id=?) AS season_stat_players,
      (SELECT COUNT(*) FROM team_seasons WHERE season_id=?) AS teams,
      (SELECT COUNT(*) FROM player_match_stats x JOIN matches m ON m.id=x.match_id WHERE m.season_id=?) AS player_stat_rows,
      (SELECT COUNT(*) FROM team_match_stats x JOIN matches m ON m.id=x.match_id WHERE m.season_id=?) AS team_stat_rows,
      (SELECT COUNT(DISTINCT x.match_id) FROM player_match_stats x JOIN matches m ON m.id=x.match_id WHERE m.season_id=?) AS player_stat_matches,
      (SELECT COUNT(DISTINCT x.match_id) FROM team_match_stats x JOIN matches m ON m.id=x.match_id WHERE m.season_id=?) AS team_stat_matches,
      (SELECT COUNT(DISTINCT x.match_id) FROM match_period_scores x JOIN matches m ON m.id=x.match_id WHERE m.season_id=?) AS period_matches,
      (SELECT COUNT(DISTINCT x.match_id) FROM match_score_events x JOIN matches m ON m.id=x.match_id WHERE m.season_id=?) AS event_matches
     `).bind(sid,sid,sid,sid,sid,sid,sid,sid,sid,sid).first();
     const discovery=await first(env.DB,"SELECT run_id,player_ids_json FROM wcba_collection_tasks WHERE season_id=? AND task_type='season_discovery' AND status='completed' ORDER BY run_id DESC LIMIT 1",[sid]);
     let rosterExpected=0,rosterMapped=0,sourceRunId=0;
     if(discovery){
      sourceRunId=Number(discovery.run_id||0);
      let ids=[];try{ids=JSON.parse(discovery.player_ids_json||"[]").map(String).filter(Boolean)}catch{}
      rosterExpected=ids.length;
      if(ids.length){
       for(let offset=0;offset<ids.length;offset+=50){
        const batch=ids.slice(offset,offset+50);
        const placeholders=batch.map(()=>"?").join(",");
        const mapped=await first(env.DB,"SELECT COUNT(DISTINCT external_id) AS total FROM player_external_ids WHERE source='wcba' AND external_id IN ("+placeholders+")",batch);
        rosterMapped+=Number(mapped?.total||0);
       }
      }
     }
     const eligible=(await first(env.DB,"SELECT COUNT(*) AS total FROM matches WHERE season_id=? AND COALESCE(match_date,'')<>'' AND substr(match_date,1,16)<=?",[sid,nowBeijing]));
     const eligibleCount=Number(eligible?.total||0);
     const missingPlayers=await first(env.DB,"SELECT COUNT(*) AS total FROM matches m WHERE m.season_id=? AND COALESCE(m.match_date,'')<>'' AND substr(m.match_date,1,16)<=? AND NOT EXISTS(SELECT 1 FROM player_match_stats x WHERE x.match_id=m.id GROUP BY x.match_id HAVING COUNT(DISTINCT x.team_id)>=2)",[sid,nowBeijing]);
     const missingTeams=await first(env.DB,"SELECT COUNT(*) AS total FROM matches m WHERE m.season_id=? AND COALESCE(m.match_date,'')<>'' AND substr(m.match_date,1,16)<=? AND (SELECT COUNT(DISTINCT x.team_id) FROM team_match_stats x WHERE x.match_id=m.id)<2",[sid,nowBeijing]);
     const missingPeriods=await first(env.DB,"SELECT COUNT(*) AS total FROM matches m WHERE m.season_id=? AND COALESCE(m.match_date,'')<>'' AND substr(m.match_date,1,16)<=? AND NOT EXISTS(SELECT 1 FROM match_period_scores x WHERE x.match_id=m.id)",[sid,nowBeijing]);
     const missingEvents=await first(env.DB,"SELECT COUNT(*) AS total FROM matches m WHERE m.season_id=? AND COALESCE(m.match_date,'')<>'' AND substr(m.match_date,1,16)<=? AND NOT EXISTS(SELECT 1 FROM match_score_events x WHERE x.match_id=m.id)",[sid,nowBeijing]);
     const detail=await all(env.DB,"SELECT m.id,m.official_game_id,m.match_date,m.status,ht.name home_team,at.name away_team,COALESCE((SELECT COUNT(*) FROM player_match_stats x WHERE x.match_id=m.id),0) player_rows,COALESCE((SELECT COUNT(DISTINCT x.team_id) FROM player_match_stats x WHERE x.match_id=m.id),0) player_teams,COALESCE((SELECT COUNT(*) FROM team_match_stats x WHERE x.match_id=m.id),0) team_rows,COALESCE((SELECT COUNT(*) FROM match_period_scores x WHERE x.match_id=m.id),0) period_rows,COALESCE((SELECT COUNT(*) FROM match_score_events x WHERE x.match_id=m.id),0) event_rows FROM matches m LEFT JOIN teams ht ON ht.id=m.home_team_id LEFT JOIN teams at ON at.id=m.away_team_id WHERE m.season_id=? AND COALESCE(m.match_date,'')<>'' AND substr(m.match_date,1,16)<=? AND (NOT EXISTS(SELECT 1 FROM player_match_stats x WHERE x.match_id=m.id GROUP BY x.match_id HAVING COUNT(DISTINCT x.team_id)>=2) OR (SELECT COUNT(DISTINCT x.team_id) FROM team_match_stats x WHERE x.match_id=m.id)<2 OR NOT EXISTS(SELECT 1 FROM match_period_scores x WHERE x.match_id=m.id) OR NOT EXISTS(SELECT 1 FROM match_score_events x WHERE x.match_id=m.id)) ORDER BY m.match_date DESC LIMIT 100",[sid,nowBeijing]);
     const c=counts||{};
     data.push({id:sid,name:season.name,official_season_id:season.official_season_id,is_current:!!season.is_current,source_run_id:sourceRunId,roster_expected:rosterExpected,roster_mapped:rosterMapped,matches:Number(c.matches||0),eligible_matches:eligibleCount,players:Number(c.match_players||0),season_stat_players:Number(c.season_stat_players||0),teams:Number(c.teams||0),player_stat_rows:Number(c.player_stat_rows||0),team_stat_rows:Number(c.team_stat_rows||0),player_stat_matches:Number(c.player_stat_matches||0),team_stat_matches:Number(c.team_stat_matches||0),period_matches:Number(c.period_matches||0),event_matches:Number(c.event_matches||0),missing_player_matches:Number(missingPlayers?.total||0),missing_team_matches:Number(missingTeams?.total||0),missing_period_matches:Number(missingPeriods?.total||0),missing_event_matches:Number(missingEvents?.total||0),missing_details:detail.data});
    }
    return withCors(json({data,checked_at:new Date().toISOString(),beijing_now:nowBeijing}),req,env)
   }
   if(u.pathname==="/api/admin/seasons"&&req.method==="GET"){
    const rows=await all(env.DB,"SELECT id,name,competition_id,official_season_id,start_date,end_date,is_current FROM seasons WHERE competition_id='56' AND CAST(substr(name,1,4) AS INTEGER)>=2014 ORDER BY CAST(substr(name,1,4) AS INTEGER) DESC,id DESC");
    return withCors(json({data:rows.data}),req,env)
   }
   if(u.pathname==="/api/admin/wcba/seasons/discover"&&req.method==="POST"){
    try{
     const knownSeasons=[
      {officialId:"428",name:"2020-2021",isCurrent:0},
      {officialId:"873",name:"2021-2022",isCurrent:0},
      {officialId:"1108",name:"2022-2023",isCurrent:0},
      {officialId:"1470",name:"2023-2024",isCurrent:0},
      {officialId:"1767",name:"2024-2025",isCurrent:0},
      {officialId:"2092",name:"2025-2026",isCurrent:0},
      {officialId:"2286",name:"2026-2027",isCurrent:1}
     ];
     const found=new Map(knownSeasons.map(item=>[item.officialId,item]));
     let htmlBytes=0,officialPageStatus=null,officialPageWarning=null;
     try{
      const response=await fetch("https://www.cba.net.cn/wcbasjzx/index.jhtml?competitionId=56&seasonId=2286",{headers:{"Accept":"text/html,application/xhtml+xml","User-Agent":"Mozilla/5.0 WCBAStats season discovery"}});
      officialPageStatus=response.status;
      if(response.ok){
       const html=(await response.text()).slice(0,3000000);htmlBytes=html.length;
       const optionRe=/<option\b[^>]*value\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/option>/gi;
       for(const match of html.matchAll(optionRe)){
        const officialId=String(match[1]||"").trim();
        const label=String(match[2]||"").replace(/<[^>]*>/g," ").replace(/&nbsp;|&#160;/gi," ").replace(/&amp;/gi,"&").replace(/\s+/g," ").trim();
        const year=label.match(/(20\d{2})\s*[-—–至]\s*(20\d{2})/);
        if(!year||Number(year[1])<2014||Number(year[2])>2035||!/^\d+$/.test(officialId)||found.has(officialId))continue;
        found.set(officialId,{officialId,name:year[1]+"-"+year[2],isCurrent:0});
       }
      }else officialPageWarning="官方赛季页面请求失败，已使用已核实的赛季 ID；HTTP "+response.status;
     }catch(e){officialPageWarning="官方赛季页面暂时无法访问，已使用已核实的赛季 ID："+str(e?.message||e,300)}
     let inserted=0;
     for(const item of found.values()){
      const prior=await first(env.DB,"SELECT id FROM seasons WHERE competition_id='56' AND official_season_id=?",[item.officialId]);
      await env.DB.prepare("INSERT INTO seasons(name,competition_id,official_season_id,is_current) VALUES(?,'56',?,?) ON CONFLICT(competition_id,official_season_id) DO UPDATE SET name=excluded.name")
       .bind(item.name,item.officialId,item.isCurrent).run();
      if(!prior)inserted++;
     }
     const rows=await all(env.DB,"SELECT id,name,official_season_id,is_current FROM seasons WHERE competition_id='56' AND CAST(substr(name,1,4) AS INTEGER)>=2014 ORDER BY CAST(substr(name,1,4) AS INTEGER) DESC,id DESC");
     return withCors(json({ok:true,source:officialPageWarning?"verified_mapping_with_official_page_fallback":"verified_mapping_plus_official_page",officialPageStatus,officialPageWarning,htmlBytes,discovered:found.size,inserted,seasons:rows.data}),req,env)
    }catch(e){return withCors(json({error:"WCBA 赛季登记失败",message:str(e?.message||e,800)},502),req,env)}
   }
   if(u.pathname==="/api/admin/wcba/season-progress"&&req.method==="GET"){
    const seasons=await all(env.DB,"SELECT id,name,official_season_id,is_current FROM seasons WHERE competition_id='56' AND CAST(substr(name,1,4) AS INTEGER)>=2014 ORDER BY CAST(substr(name,1,4) AS INTEGER) DESC,id DESC");
    const tasks=await all(env.DB,"SELECT t.run_id,t.season_id,t.official_season_id,t.season_name,t.task_type,t.status,r.started_at,r.finished_at,t.phase_id,t.next_offset,t.total_players,t.progress_done,t.progress_total,t.request_count,t.success_count,t.error_count,t.snapshot_count,t.last_error FROM wcba_collection_tasks t LEFT JOIN sync_runs r ON r.id=t.run_id WHERE t.task_type IN ('season_discovery','season_full','player_profiles','player_statistics','team_profiles','season_phase','schedules','matches','team_statistics') ORDER BY t.run_id DESC LIMIT 3000");
    return withCors(json({seasons:seasons.data,tasks:tasks.data}),req,env)
   }
   if(u.pathname==="/api/admin/tasks"&&req.method==="GET"){
    let runs;try{runs=await all(env.DB,"SELECT r.id,r.source_name,r.season_id,COALESCE(t.status,r.status) AS status,r.records_read,r.records_written,r.message,r.started_at,r.finished_at,t.official_season_id,t.season_name,t.phase_id,t.next_offset,t.total_players,t.last_error,t.task_type,t.progress_done,t.progress_total,t.request_count,t.success_count,t.error_count,t.snapshot_count FROM sync_runs r LEFT JOIN wcba_collection_tasks t ON t.run_id=r.id ORDER BY r.id DESC LIMIT 3000")}catch(e){if(!/no such column/i.test(String(e?.message||e)))throw e;runs=await all(env.DB,"SELECT r.id,r.source_name,r.season_id,COALESCE(t.status,r.status) AS status,r.records_read,r.records_written,r.message,r.started_at,r.finished_at,t.official_season_id,t.season_name,t.phase_id,t.next_offset,t.total_players,t.last_error FROM sync_runs r LEFT JOIN wcba_collection_tasks t ON t.run_id=r.id ORDER BY r.id DESC LIMIT 3000")}
    const jobs=await all(env.DB,"SELECT id,job_type,season_id,status,processed,errors,message,started_at,finished_at FROM import_jobs ORDER BY id DESC LIMIT 100");
    return withCors(json({runs:runs.data,jobs:jobs.data}),req,env)
   }
   if(u.pathname==="/api/admin/tasks/action"&&req.method==="POST"){
    const body=await req.json().catch(()=>({}));
    const runId=Number(body.run_id),action=String(body.action||"");
    if(!Number.isInteger(runId)||runId<1||!["pause","start","resume","retry","cancel"].includes(action))return withCors(json({error:"任务编号或操作无效"},400),req,env);
    const task=await first(env.DB,"SELECT * FROM wcba_collection_tasks WHERE run_id=?",[runId]);
    if(!task)return withCors(json({error:"任务不存在或尚无可续采的持久化进度"},404),req,env);
    if(monitorScoped){let cursor={};try{cursor=JSON.parse(task.cursor_json||"{}")}catch{}if(!cursor.monitor_run_id)return withCors(json({error:"监测令牌只能操作自动监测创建的任务"},403),req,env);}
    if(action==="start"){
     if(task.status!=="queued")return withCors(json({error:"只有排队中的任务可以启动",status:task.status},409),req,env);
     if(task.task_type==="matches"){
      const dependency=await first(env.DB,"SELECT run_id FROM wcba_collection_tasks WHERE season_id=? AND task_type='schedules' AND status='completed' ORDER BY run_id DESC LIMIT 1",[task.season_id]);
      if(!dependency)return withCors(json({error:"比赛数据任务等待赛程采集完成"},409),req,env);
     }
     if(task.task_type==="player_statistics"){
      const dependency=await first(env.DB,"SELECT run_id FROM wcba_collection_tasks WHERE season_id=? AND task_type='player_profiles' AND status='completed' ORDER BY run_id DESC LIMIT 1",[task.season_id]);
      if(!dependency)return withCors(json({error:"球员统计任务等待球员资料采集完成"},409),req,env);
     }
     await env.DB.prepare("UPDATE wcba_collection_tasks SET status='running',last_error=NULL,updated_at=CURRENT_TIMESTAMP WHERE run_id=?").bind(runId).run();
     await env.DB.prepare("UPDATE sync_runs SET status='running',finished_at=NULL WHERE id=?").bind(runId).run();
    }else if(action==="pause"){
     if(!["running","queued"].includes(task.status))return withCors(json({error:"只有运行中的任务可以暂停",status:task.status},409),req,env);
     await env.DB.prepare("UPDATE wcba_collection_tasks SET status='paused',updated_at=CURRENT_TIMESTAMP WHERE run_id=?").bind(runId).run();
     await env.DB.prepare("UPDATE sync_runs SET status='paused',finished_at=NULL WHERE id=?").bind(runId).run();
    }else if(action==="cancel"){
     if(!["queued","running","paused","failed","partial"].includes(task.status))return withCors(json({error:"当前任务状态不可结束",status:task.status},409),req,env);
     await env.DB.prepare("UPDATE wcba_collection_tasks SET status='cancelled',last_error=NULL,updated_at=CURRENT_TIMESTAMP WHERE run_id=?").bind(runId).run();
     await env.DB.prepare("UPDATE sync_runs SET status='cancelled',message=CASE WHEN COALESCE(message,'')='' THEN '管理员已结束任务' ELSE message || '；管理员已结束任务' END,finished_at=CURRENT_TIMESTAMP WHERE id=?").bind(runId).run();
    }else{
     if(action==="resume"&&!["paused"].includes(task.status))return withCors(json({error:"任务当前不是暂停状态，请使用失败重试",status:task.status},409),req,env);
     if(action==="retry"&&!["failed","partial","paused"].includes(task.status))return withCors(json({error:"当前任务状态不支持重试",status:task.status},409),req,env);
     await env.DB.prepare("UPDATE wcba_collection_tasks SET status=CASE WHEN task_type='schedules' THEN 'running' WHEN next_offset>=total_players THEN 'completed' ELSE 'running' END,last_error=NULL,updated_at=CURRENT_TIMESTAMP WHERE run_id=?").bind(runId).run();
     await env.DB.prepare("UPDATE sync_runs SET status=(SELECT status FROM wcba_collection_tasks WHERE run_id=?),finished_at=CASE WHEN (SELECT status FROM wcba_collection_tasks WHERE run_id=?)='completed' THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id=?").bind(runId,runId,runId).run();
    }
    let updated;try{updated=await first(env.DB,"SELECT run_id,season_id,official_season_id,season_name,phase_id,player_ids_json,next_offset,total_players,status,last_error,task_type FROM wcba_collection_tasks WHERE run_id=?",[runId])}catch(e){if(!/no such column/i.test(String(e?.message||e)))throw e;updated=await first(env.DB,"SELECT run_id,season_id,official_season_id,season_name,phase_id,player_ids_json,next_offset,total_players,status,last_error FROM wcba_collection_tasks WHERE run_id=?",[runId])}
    return withCors(json({ok:true,task:{...updated,player_ids:JSON.parse(updated.player_ids_json||"[]")}}),req,env)
   }
   if(u.pathname==="/api/admin/quality/repair"&&req.method==="POST"){
    const body=await req.json().catch(()=>({}));
    if(body.type!=="player_official_id_from_mapping")return withCors(json({error:"不支持的自动修复类型；仅允许从 WCBA 官方 ID 映射表回填"},400),req,env);
    const result=await env.DB.prepare("UPDATE players SET official_player_id=(SELECT e.external_id FROM player_external_ids e WHERE e.player_id=players.id AND e.source='wcba' ORDER BY e.id LIMIT 1),updated_at=CURRENT_TIMESTAMP WHERE COALESCE(official_player_id,'')='' AND EXISTS(SELECT 1 FROM player_external_ids e WHERE e.player_id=players.id AND e.source='wcba')").run();
    return withCors(json({ok:true,type:body.type,updated:Number(result.meta?.changes||0),message:"仅从已有 WCBA 官方 ID 映射回填，没有推断或修改球员姓名、位置。"}),req,env)
   }
   if(u.pathname==="/api/admin/quality"&&req.method==="GET"){
    const checks=[
     ["球员缺少官方 ID","SELECT id,name FROM players WHERE COALESCE(official_player_id,'')='' LIMIT 200"],
     ["球员缺少位置","SELECT id,name FROM players WHERE COALESCE(position,'')='' AND identity_status='active' LIMIT 200"],
     ["球员统计 JSON 异常","SELECT season_id,player_id,phase_id,count_type FROM player_season_stats WHERE json_valid(stats_json)=0 LIMIT 200"],
     ["比赛缺少主客队","SELECT id,official_match_id FROM matches WHERE home_team_id IS NULL OR away_team_id IS NULL LIMIT 200"],
     ["比赛比分不完整","SELECT id,official_match_id FROM matches WHERE (home_score IS NULL)<>(away_score IS NULL) LIMIT 200"],
     ["疑似重复球员姓名","SELECT lower(trim(name)) name_key,COUNT(*) total,GROUP_CONCAT(id) ids FROM players WHERE identity_status='active' GROUP BY lower(trim(name)) HAVING COUNT(*)>1 LIMIT 200"],
     ["球员身高疑似异常（仅提示，不自动改值）","SELECT id,name,height_cm FROM players WHERE height_cm IS NOT NULL AND (height_cm<130 OR height_cm>230) LIMIT 200"],
     ["球员体重疑似异常（仅提示，不自动改值）","SELECT id,name,weight_kg FROM players WHERE weight_kg IS NOT NULL AND (weight_kg<30 OR weight_kg>180) LIMIT 200"]
    ];
    const results=[];for(const [title,sql] of checks){const rows=await all(env.DB,sql);results.push({title,count:rows.count,rows:rows.data})}
    return withCors(json({checks:results,checkedAt:new Date().toISOString()}),req,env)
   }
   if(u.pathname==="/api/admin/data"&&req.method==="GET"){
    const schemas={players:["id","official_player_id","name","name_zh","name_latin","jersey_number","position","height_cm","weight_kg","birthday","nationality","photo_key","current_team_id","profile_status","identity_status"],teams:["id","official_team_id","name","short_name","city","logo_key"],matches:["id","official_match_id","official_game_id","season_id","phase_id","round_label","match_date","status","home_team_id","away_team_id","home_score","away_score","venue"],seasons:["id","name","competition_id","official_season_id","start_date","end_date","is_current"],player_season_stats:["season_id","player_id","team_id","phase_id","count_type","stats_json"],team_standings:["season_id","phase_id","team_id","rank","wins","losses","stats_json"],player_rankings:["season_id","phase_id","category","player_id","rank","value","stats_json"],player_split_stats:["id","season_id","player_id","split_type","split_value","count_type","stats_json"],team_seasons:["season_id","team_id"],match_period_scores:["match_id","period","home_score","away_score"],team_match_stats:["match_id","team_id","stats_json","updated_at"],player_match_stats:["match_id","player_id","team_id","stats_json","source_status","updated_at"],match_score_events:["match_id","event_index","lead_score","event_json"],data_sources:["id","name","endpoint","verification_status","notes","checked_at"]};
    const table=str(u.searchParams.get("table"),40),q=str(u.searchParams.get("q"),100),seasonId=Number(u.searchParams.get("season_id")||0),cols=schemas[table];
    if(!cols)return withCors(json({error:"不支持的数据表",tables:Object.keys(schemas)},400),req,env);
    const where=[],args=[];if(q&&["players","teams","matches","seasons","data_sources"].includes(table)){const searchable={players:"name LIKE ? OR name_zh LIKE ? OR name_latin LIKE ? OR official_player_id LIKE ?",teams:"name LIKE ? OR short_name LIKE ? OR official_team_id LIKE ?",matches:"official_match_id LIKE ? OR round_label LIKE ?",seasons:"name LIKE ? OR official_season_id LIKE ?",data_sources:"name LIKE ? OR endpoint LIKE ?"}[table];where.push("("+searchable+")");for(const _ of searchable.match(/\?/g))args.push("%"+q+"%")}
    if(seasonId>0&&["matches","player_season_stats","team_standings","player_rankings"].includes(table)){where.push("season_id=?");args.push(seasonId)}
    const sql="SELECT "+cols.join(",")+" FROM "+table+(where.length?" WHERE "+where.join(" AND "):"")+" ORDER BY "+(cols.includes("id")?"id DESC":"rowid DESC")+" LIMIT 300";
    const rows=await all(env.DB,sql,args);return withCors(json({table,columns:cols,data:rows.data,count:rows.count}),req,env)
   }
   if(u.pathname==="/api/admin/trash"&&req.method==="GET"){
    const rows=await all(env.DB,"SELECT id,table_name,record_id,deleted_at,purge_after FROM admin_trash WHERE purge_after>CURRENT_TIMESTAMP ORDER BY id DESC LIMIT 300");
    return withCors(json({data:rows.data}),req,env)
   }
   if(u.pathname==="/api/admin/data"&&(req.method==="POST"||req.method==="PUT"||req.method==="DELETE")){
    const schemas={players:["official_player_id","name","name_zh","name_latin","jersey_number","position","height_cm","weight_kg","birthday","nationality","photo_key","current_team_id","profile_status","identity_status"],teams:["official_team_id","name","short_name","city","logo_key"],matches:["official_match_id","official_game_id","season_id","phase_id","round_label","match_date","status","home_team_id","away_team_id","home_score","away_score","venue"],seasons:["name","competition_id","official_season_id","start_date","end_date","is_current"],data_sources:["name","endpoint","verification_status","notes","checked_at"],player_season_stats:["season_id","player_id","team_id","phase_id","count_type","stats_json"],team_standings:["season_id","phase_id","team_id","rank","wins","losses","stats_json"],player_rankings:["season_id","phase_id","category","player_id","rank","value","stats_json"],player_split_stats:["season_id","player_id","split_type","split_value","count_type","stats_json"],team_seasons:["season_id","team_id"],match_period_scores:["match_id","period","home_score","away_score"],team_match_stats:["match_id","team_id","stats_json"],player_match_stats:["match_id","player_id","team_id","stats_json","source_status"],match_score_events:["match_id","event_index","lead_score","event_json"]};
    const keyFields={player_season_stats:["season_id","player_id","phase_id","count_type"],team_standings:["season_id","phase_id","team_id"],player_rankings:["season_id","phase_id","category","player_id"],team_seasons:["season_id","team_id"],match_period_scores:["match_id","period"],team_match_stats:["match_id","team_id"],player_match_stats:["match_id","player_id"],match_score_events:["match_id","event_index"]};
    const body=await req.json().catch(()=>({})),table=str(body.table,40),cols=schemas[table];if(!cols)return withCors(json({error:"不支持的数据表"},400),req,env);
    const record=body.record&&typeof body.record==="object"?body.record:{},keys=cols.filter(k=>Object.prototype.hasOwnProperty.call(record,k));
    if(req.method==="POST"){if(!keys.length)return withCors(json({error:"没有可写入字段"},400),req,env);const mediaError=mediaKeyError(table,record);if(mediaError)return withCors(json({error:mediaError},400),req,env);if(table==="players"){const cat=classifyPlayerNationality(record.nationality),zh=str(record.name_zh,120),latin=str(record.name_latin,160);if(!str(record.name,160)&&!zh&&!latin)return withCors(json({error:"请至少填写中文姓名或英文姓名"},400),req,env);if(cat==="chinese"&&!zh)return withCors(json({error:"中国籍球员必须填写中文姓名"},400),req,env);if(cat==="foreign"&&!latin)return withCors(json({error:"外国籍球员必须填写完整英文原名"},400),req,env);if(cat==="foreign"&&zh&&!/^[\u3400-\u9fff]+·[\u3400-\u9fff]+$/u.test(zh))return withCors(json({error:"外国籍中文译名须由两个部分以·连接；无法确定时请留空并进入人工核验"},400),req,env);if(cat==="foreign"&&latin)record.name_latin=normalizeRomanizedName(latin,false);if(!record.name)record.name=zh||record.name_latin};const r=await env.DB.prepare("INSERT INTO "+table+"("+keys.join(",")+") VALUES("+keys.map(()=>"?").join(",")+")").bind(...keys.map(k=>record[k])).run();const newId=Number(r.meta?.last_row_id||0);if(table==="players"&&newId){await env.DB.prepare("INSERT OR IGNORE INTO player_external_ids(player_id,source,external_id) VALUES(?,?,?)").bind(newId,"admin_manual","admin-manual:"+newId).run();await env.DB.prepare("INSERT OR IGNORE INTO player_external_ids(player_id,source,external_id) VALUES(?,?,?)").bind(newId,"wcba",str(record.official_player_id,80)||"manual:"+newId).run();const cat=classifyPlayerNationality(record.nationality),note=cat==="unknown"?"国籍缺失或无法识别，先人工确认国籍":cat==="foreign"&&!record.name_zh?"外籍球员缺少中文译名，需人工填写":"人工新增档案，等待按国籍规则检测";await env.DB.prepare("INSERT INTO player_name_alignment(player_id,original_name,suggested_name,alignment_status,spacing_status,review_status,review_note,updated_at) VALUES(?,?,?,'pending','unchecked','pending',?,CURRENT_TIMESTAMP) ON CONFLICT(player_id) DO UPDATE SET review_status='pending',review_note=excluded.review_note,updated_at=CURRENT_TIMESTAMP").bind(newId,record.name_latin||null,record.name_latin||null,note).run()}return withCors(json({ok:true,id:newId}),req,env)}
    const composite=keyFields[table]||null;
    let whereSql="",whereValues=[],recordId=0;
    if(composite){const key=body.key&&typeof body.key==="object"?body.key:{};if(!composite.every(k=>key[k]!==undefined&&key[k]!==null))return withCors(json({error:"复合主键不完整："+composite.join(", ")},400),req,env);whereSql=composite.map(k=>k+"=?").join(" AND ");whereValues=composite.map(k=>key[k])}
    else {recordId=Number(body.id);if(!Number.isSafeInteger(recordId)||recordId<=0)return withCors(json({error:"记录 ID 无效"},400),req,env);whereSql="id=?";whereValues=[recordId]}
    const row=await first(env.DB,"SELECT * FROM "+table+" WHERE "+whereSql,whereValues);if(!row)return withCors(json({error:"记录不存在"},404),req,env);
    if(req.method==="PUT"){const mediaError=mediaKeyError(table,record,row);if(mediaError)return withCors(json({error:mediaError},400),req,env);const updateKeys=keys.filter(k=>!composite?.includes(k));if(!updateKeys.length)return withCors(json({error:"没有可更新字段"},400),req,env);if(table==="players"){const merged={...row,...record},cat=classifyPlayerNationality(merged.nationality),zh=str(merged.name_zh,120),latin=str(merged.name_latin,160);if(cat==="chinese"&&!zh)return withCors(json({error:"中国籍球员必须填写中文姓名"},400),req,env);if(cat==="foreign"&&!latin)return withCors(json({error:"外国籍球员必须填写完整英文原名"},400),req,env);if(cat==="foreign"&&zh&&!/^[\u3400-\u9fff]+·[\u3400-\u9fff]+$/u.test(zh))return withCors(json({error:"外国籍中文译名须由两个部分以·连接；无法确定时请留空"},400),req,env);if(cat==="foreign"&&record.name_latin)record.name_latin=normalizeRomanizedName(latin,false);if(!record.name&&(record.name_zh||record.name_latin))record.name=record.name_zh||record.name_latin}await env.DB.prepare("UPDATE "+table+" SET "+updateKeys.map(k=>k+"=?").join(",")+" WHERE "+whereSql).bind(...updateKeys.map(k=>record[k]),...whereValues).run();if(table==="players"){const id=Number(row.id);await env.DB.prepare("INSERT OR IGNORE INTO player_external_ids(player_id,source,external_id) VALUES(?,?,?)").bind(id,"admin_manual","admin-manual:"+id).run();if(record.official_player_id){await env.DB.prepare("UPDATE player_external_ids SET external_id=? WHERE player_id=? AND source='wcba' AND external_id LIKE 'manual:%'").bind(str(record.official_player_id,80),id).run();await env.DB.prepare("INSERT OR IGNORE INTO player_external_ids(player_id,source,external_id) VALUES(?,?,?)").bind(id,"wcba",str(record.official_player_id,80)).run()}const merged={...row,...record},cat=classifyPlayerNationality(merged.nationality),note=cat==="unknown"?"国籍缺失或无法识别，先人工确认国籍":cat==="foreign"&&!merged.name_zh?"外籍球员缺少中文译名，需人工填写":"管理员人工修改档案，等待按国籍规则检测";await env.DB.prepare("INSERT INTO player_name_alignment(player_id,original_name,suggested_name,alignment_status,spacing_status,review_status,review_note,updated_at) VALUES(?,?,?,'pending','unchecked','pending',?,CURRENT_TIMESTAMP) ON CONFLICT(player_id) DO UPDATE SET review_status='pending',review_note=excluded.review_note,updated_at=CURRENT_TIMESTAMP").bind(id,merged.name_latin||null,merged.name_latin||null,note).run()}return withCors(json({ok:true}),req,env)}
    const dependencies={players:[["player_external_ids","player_id"],["player_identity_reviews","player_a_id"],["player_identity_reviews","player_b_id"],["player_match_stats","player_id"],["player_season_stats","player_id"],["player_split_stats","player_id"],["player_rankings","player_id"]],teams:[["team_seasons","team_id"],["matches","home_team_id"],["matches","away_team_id"],["player_match_stats","team_id"],["player_season_stats","team_id"],["team_standings","team_id"]],matches:[["match_period_scores","match_id"],["team_match_stats","match_id"],["player_match_stats","match_id"]],seasons:[["team_seasons","season_id"],["matches","season_id"],["player_season_stats","season_id"],["player_split_stats","season_id"],["team_standings","season_id"],["player_rankings","season_id"]]};
    for(const [child,column] of dependencies[table]||[]){const exists=table==="players"&&child==="player_external_ids"?await first(env.DB,"SELECT 1 AS found FROM player_external_ids WHERE player_id=? AND source<>'admin_manual' AND external_id NOT LIKE 'manual:%' LIMIT 1",[recordId]):await first(env.DB,"SELECT 1 AS found FROM "+child+" WHERE "+column+"=? LIMIT 1",[recordId]);if(exists)return withCors(json({error:"该记录仍有关联数据（"+child+"），为避免删除后无法完整恢复，请先处理关联记录。"},409),req,env)}
    const trashKey=composite?JSON.stringify(Object.fromEntries(composite.map(k=>[k,row[k]]))):String(row.id);
    const trashInsert=await env.DB.prepare("INSERT INTO admin_trash(table_name,record_id,record_json,purge_after) VALUES(?,?,?,datetime('now','+30 days'))").bind(table,trashKey,JSON.stringify(row)).run();
    try{if(table==="players")await env.DB.prepare("DELETE FROM player_external_ids WHERE player_id=? AND (source='admin_manual' OR (source='wcba' AND external_id LIKE 'manual:%'))").bind(recordId).run();await env.DB.prepare("DELETE FROM "+table+" WHERE "+whereSql).bind(...whereValues).run()}catch(e){if(table==="players"){await env.DB.prepare("INSERT OR IGNORE INTO player_external_ids(player_id,source,external_id) VALUES(?,?,?)").bind(recordId,"admin_manual","admin-manual:"+recordId).run();await env.DB.prepare("INSERT OR IGNORE INTO player_external_ids(player_id,source,external_id) VALUES(?,?,?)").bind(recordId,"wcba","manual:"+recordId).run();}await env.DB.prepare("DELETE FROM admin_trash WHERE id=?").bind(trashInsert.meta?.last_row_id).run();return withCors(json({error:"该记录仍被其他数据引用，未删除；请先处理关联数据。",detail:str(e.message,300)},409),req,env)}
    return withCors(json({ok:true,trashDays:30}),req,env)
   }
   if(u.pathname==="/api/admin/trash/restore"&&req.method==="POST"){
    const body=await req.json().catch(()=>({})),id=Number(body.id);if(!Number.isSafeInteger(id)||id<=0)return withCors(json({error:"回收站记录 ID 无效"},400),req,env);
    const item=await first(env.DB,"SELECT * FROM admin_trash WHERE id=? AND purge_after>CURRENT_TIMESTAMP",[id]);if(!item)return withCors(json({error:"记录不存在或已超过30天恢复期限"},404),req,env);
    const allowed={players:["id","official_player_id","name","name_zh","name_latin","jersey_number","position","height_cm","weight_kg","birthday","nationality","photo_key","current_team_id","profile_status","identity_status","merged_into_player_id","updated_at"],teams:["id","official_team_id","name","short_name","city","logo_key"],matches:["id","official_match_id","official_game_id","season_id","phase_id","round_id","round_label","match_date","status","home_team_id","away_team_id","home_score","away_score","venue","updated_at"],seasons:["id","name","competition_id","official_season_id","start_date","end_date","is_current","created_at"],data_sources:["id","name","endpoint","verification_status","notes","checked_at"],player_season_stats:["season_id","player_id","team_id","phase_id","count_type","stats_json","updated_at"],team_standings:["season_id","phase_id","team_id","rank","wins","losses","stats_json"],player_rankings:["season_id","phase_id","category","player_id","rank","value","stats_json"],player_split_stats:["id","season_id","player_id","split_type","split_value","count_type","stats_json"],team_seasons:["season_id","team_id"],match_period_scores:["match_id","period","home_score","away_score"],team_match_stats:["match_id","team_id","stats_json","updated_at"],player_match_stats:["match_id","player_id","team_id","stats_json","source_status","updated_at"],match_score_events:["match_id","event_index","lead_score","event_json"]};
    const cols=allowed[item.table_name];if(!cols)return withCors(json({error:"该类型暂不支持恢复"},400),req,env);
    const record=JSON.parse(item.record_json),keys=cols.filter(k=>Object.prototype.hasOwnProperty.call(record,k));await env.DB.prepare("INSERT INTO "+item.table_name+"("+keys.join(",")+") VALUES("+keys.map(()=>"?").join(",")+")").bind(...keys.map(k=>record[k])).run();await env.DB.prepare("DELETE FROM admin_trash WHERE id=?").bind(id).run();return withCors(json({ok:true}),req,env)
   }
   if(u.pathname==="/api/admin/players/suspects"&&req.method==="GET"){
    const rows=await all(env.DB,`SELECT r.id review_id,r.risk_level,r.match_reasons,r.status,
      a.id player_a_id,a.name player_a_name,a.name_zh player_a_name_zh,a.name_latin player_a_name_latin,a.birthday player_a_birthday,a.position player_a_position,a.nationality player_a_nationality,a.official_player_id player_a_official_id,
      b.id player_b_id,b.name player_b_name,b.name_zh player_b_name_zh,b.name_latin player_b_name_latin,b.birthday player_b_birthday,b.position player_b_position,b.nationality player_b_nationality,b.official_player_id player_b_official_id
      FROM player_identity_reviews r JOIN players a ON a.id=r.player_a_id JOIN players b ON b.id=r.player_b_id
      WHERE r.status='pending' ORDER BY CASE r.risk_level WHEN 'high' THEN 0 ELSE 1 END,r.id DESC LIMIT 300`);
    return withCors(json({data:rows.data}),req,env)
   }
   if(u.pathname==="/api/admin/players/foreign-name-review"&&req.method==="GET"){
    const rows=await all(env.DB,`SELECT p.id,p.name,p.name_zh,p.name_latin,p.nationality,p.official_player_id,e.external_id wcba_external_id
      FROM players p JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba'
      WHERE p.identity_status='active' AND COALESCE(TRIM(p.name_zh),'')='' AND COALESCE(TRIM(p.name_latin),'')<>''
      AND COALESCE(TRIM(p.nationality),'')<>''
      AND lower(COALESCE(p.nationality,'')) NOT LIKE '%中国%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%china%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%chinese%'
      AND lower(COALESCE(p.nationality,'')) NOT LIKE '%香港%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%hong kong%'
      AND lower(COALESCE(p.nationality,'')) NOT LIKE '%澳门%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%澳門%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%macao%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%macau%'
      AND lower(COALESCE(p.nationality,'')) NOT LIKE '%台湾%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%臺灣%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%taiwan%'
      AND lower(COALESCE(p.nationality,'')) NOT LIKE '%中华台北%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%chinese taipei%'
      ORDER BY p.name LIMIT 100`);
    return withCors(json({count:rows.count,data:rows.data.map(p=>{const transliteration=prepareForeignNameForTransliteration(p.name_latin);return {...p,needsTranslation:true,transliteration,transliterationStatus:transliteration.status==="ready"?"可提取首末词":"需人工检查姓名结构",reviewStatus:"待管理员填写中文译名"}})}),req,env)
   }

   if(u.pathname==="/api/admin/players/foreign-name-cleanup"&&req.method==="GET"){
    const rows=await all(env.DB,`SELECT p.id,p.name,p.name_zh,p.name_latin,p.nationality,p.official_player_id,e.external_id wcba_external_id
      FROM players p JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba'
      WHERE p.identity_status='active' AND COALESCE(TRIM(p.name_zh),'')<>''
      AND COALESCE(TRIM(p.name_latin),'')<>''
      AND COALESCE(TRIM(p.nationality),'')<>''
      AND lower(COALESCE(p.nationality,'')) NOT LIKE '%中国%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%china%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%chinese%'
      AND lower(COALESCE(p.nationality,'')) NOT LIKE '%香港%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%hong kong%'
      AND lower(COALESCE(p.nationality,'')) NOT LIKE '%澳门%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%澳門%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%macao%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%macau%'
      AND lower(COALESCE(p.nationality,'')) NOT LIKE '%台湾%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%臺灣%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%taiwan%'
      AND lower(COALESCE(p.nationality,'')) NOT LIKE '%中华台北%' AND lower(COALESCE(p.nationality,'')) NOT LIKE '%chinese taipei%'
      ORDER BY p.name LIMIT 300`);
    const data=rows.data.map(p=>({...p,cleanup:prepareForeignChineseNameCleanup(p.name_latin,p.name_zh)})).filter(p=>{const name=String(p.name_zh||"").trim();const alreadyNormalized=/^[\u3400-\u9fff]+·[\u3400-\u9fff]+$/u.test(name);return !alreadyNormalized&&(p.cleanup.status!=="ready"||p.cleanup.suggested!==name)});
    return withCors(json({count:data.length,readyCount:data.filter(p=>p.cleanup.status==="ready").length,data}),req,env)
   }
   if(u.pathname==="/api/admin/players/foreign-name-cleanup/save"&&req.method==="POST"){
    const b=await req.json().catch(()=>({})),id=Number(b.id),expected=str(b.expected_name_zh,120),zh=str(b.name_zh,120);
    if(!Number.isSafeInteger(id)||id<=0||!expected||!zh||! /^[\u3400-\u9fff]+·[\u3400-\u9fff]+$/u.test(zh))return withCors(json({error:"请提供球员 ID、原中文名和由两个汉字部分组成的居中点译名"},400),req,env);
    const player=await first(env.DB,"SELECT p.id,p.name_zh,p.nationality,p.name_latin FROM players p JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba' WHERE p.id=? AND p.identity_status='active'",[id]);
    if(!player||player.name_zh!==expected)return withCors(json({error:"球员不存在，或中文名已被其他操作修改，请刷新名单"},409),req,env);
    if(/中国|china|chinese|香港|hong\s*kong|澳门|澳門|macao|macau|台湾|臺灣|taiwan|chinese taipei/i.test(player.nationality||""))return withCors(json({error:"中国籍（含港澳台）球员不适用外援姓名规则"},400),req,env);
    // This is an administrator-confirmed manual edit; do not block saving just because the Latin source name has an unusual structure.
    const result=await env.DB.prepare("UPDATE players SET name=?,name_zh=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND name_zh=?").bind(zh,zh,id,expected).run();
    if(!result.meta?.changes)return withCors(json({error:"保存冲突，请刷新名单后重试"},409),req,env);
    return withCors(json({ok:true}),req,env)
   }
   if(u.pathname==="/api/admin/players/foreign-name-review/save"&&req.method==="POST"){
    const b=await req.json().catch(()=>({})),id=Number(b.id),zh=str(b.name_zh,120);
    if(!Number.isSafeInteger(id)||id<=0||!zh||! /^[\u3400-\u9fff]+·[\u3400-\u9fff]+$/u.test(zh))return withCors(json({error:"中文译名必须包含两个部分，并使用一个居中点（·）连接"},400),req,env);
    const result=await env.DB.prepare("UPDATE players SET name=?,name_zh=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND COALESCE(TRIM(name_zh),'')='' AND EXISTS(SELECT 1 FROM player_external_ids e WHERE e.player_id=players.id AND e.source='wcba')").bind(zh,zh,id).run();
    if(!result.meta?.changes)return withCors(json({error:"球员不存在、已有中文名或不属于 WCBA"},409),req,env);
    return withCors(json({ok:true}),req,env)
   }
   if(u.pathname==="/api/admin/players/incomplete"&&req.method==="GET"){const rows=await all(env.DB,"SELECT id,name,name_zh,name_latin,birthday,position,official_player_id FROM players WHERE identity_status='active' AND (COALESCE(name_latin,'')='' OR (COALESCE(name_zh,'')='' AND lower(COALESCE(nationality,'')) IN ('中国','中国籍','china','chinese'))) ORDER BY name LIMIT 300");return withCors(json({data:rows.data}),req,env)}
   if(u.pathname==="/api/admin/players/scan"&&req.method==="POST"){
    const candidates=await all(env.DB,`SELECT a.id a_id,b.id b_id,
      CASE WHEN COALESCE(NULLIF(a.name_zh,''),'')<>'' AND lower(trim(a.name_zh))=lower(trim(COALESCE(b.name_zh,'')))
        AND COALESCE(NULLIF(a.name_latin,''),'')<>'' AND lower(trim(a.name_latin))=lower(trim(COALESCE(b.name_latin,''))) THEN 'high' ELSE 'possible' END risk,
      json_array(
        CASE WHEN lower(trim(COALESCE(a.name_zh,a.name)))=lower(trim(COALESCE(b.name_zh,b.name))) THEN '中文姓名相同' END,
        CASE WHEN lower(trim(COALESCE(a.name_latin,'')))<>'' AND lower(trim(a.name_latin))=lower(trim(b.name_latin)) THEN '拼音/罗马字母姓名相同' END,
        CASE WHEN COALESCE(NULLIF(a.birthday,''),'')<>'' AND a.birthday=b.birthday THEN '出生日期相同' END
      ) reasons
      FROM players a JOIN players b ON a.id<b.id
      WHERE a.identity_status='active' AND b.identity_status='active' AND (lower(trim(COALESCE(a.name_zh,a.name)))=lower(trim(COALESCE(b.name_zh,b.name)))
        OR (COALESCE(a.name_latin,'')<>'' AND lower(trim(a.name_latin))=lower(trim(b.name_latin)))
        OR (COALESCE(NULLIF(a.birthday,''),'')<>'' AND a.birthday=b.birthday))
      AND ((CASE WHEN COALESCE(NULLIF(a.name_zh,''),'')<>'' AND lower(trim(a.name_zh))=lower(trim(COALESCE(b.name_zh,''))) THEN 1 ELSE 0 END)
        +(CASE WHEN COALESCE(NULLIF(a.name_latin,''),'')<>'' AND lower(trim(a.name_latin))=lower(trim(COALESCE(b.name_latin,''))) THEN 1 ELSE 0 END)
        +(CASE WHEN COALESCE(NULLIF(a.birthday,''),'')<>'' AND a.birthday=b.birthday THEN 1 ELSE 0 END)) >= 2
      AND NOT EXISTS(SELECT 1 FROM player_identity_reviews r WHERE r.player_a_id=a.id AND r.player_b_id=b.id AND r.status IN ('same','different')) LIMIT 1000`);
    let created=0;
    for(const c of candidates.data){const reasons=JSON.stringify(JSON.parse(c.reasons).filter(Boolean));const r=await env.DB.prepare("INSERT OR IGNORE INTO player_identity_reviews(player_a_id,player_b_id,match_reasons,risk_level) VALUES(?,?,?,?)").bind(c.a_id,c.b_id,reasons,c.risk).run();created+=r.meta?.changes||0}
    return withCors(json({ok:true,scanned:candidates.count,created}),req,env)
   }
   if(u.pathname==="/api/admin/players/review"&&req.method==="POST"){
    const body=await req.json();const reviewId=Number(body.review_id);const decision=str(body.decision,20);const note=str(body.note,500);
    if(!Number.isInteger(reviewId)||!["same","different","pending"].includes(decision))return withCors(json({error:"审核参数无效"},400),req,env);
    const review=await first(env.DB,"SELECT * FROM player_identity_reviews WHERE id=? AND status='pending'",[reviewId]);
    if(!review)return withCors(json({error:"审核记录不存在或已处理"},404),req,env);
    if(decision==="same"){
      const keep=Math.min(Number(review.player_a_id),Number(review.player_b_id)),remove=Math.max(Number(review.player_a_id),Number(review.player_b_id));
      const statements=[
       env.DB.prepare("INSERT INTO player_match_stats(match_id,player_id,team_id,stats_json,source_status,updated_at) SELECT match_id,?,team_id,stats_json,source_status,CURRENT_TIMESTAMP FROM player_match_stats WHERE player_id=? ON CONFLICT(match_id,player_id) DO UPDATE SET team_id=COALESCE(excluded.team_id,player_match_stats.team_id),stats_json=json_patch(player_match_stats.stats_json,excluded.stats_json)").bind(keep,remove),
       env.DB.prepare("DELETE FROM player_match_stats WHERE player_id=?").bind(remove),
       env.DB.prepare("INSERT INTO player_season_stats(season_id,player_id,team_id,phase_id,count_type,stats_json,updated_at) SELECT season_id,?,team_id,phase_id,count_type,stats_json,CURRENT_TIMESTAMP FROM player_season_stats WHERE player_id=? ON CONFLICT(season_id,player_id,phase_id,count_type) DO UPDATE SET team_id=COALESCE(excluded.team_id,player_season_stats.team_id),stats_json=json_patch(player_season_stats.stats_json,excluded.stats_json)").bind(keep,remove),
       env.DB.prepare("DELETE FROM player_season_stats WHERE player_id=?").bind(remove),
       env.DB.prepare("INSERT INTO player_split_stats(season_id,player_id,split_type,split_value,count_type,stats_json) SELECT season_id,?,split_type,split_value,count_type,stats_json FROM player_split_stats WHERE player_id=? ON CONFLICT(season_id,player_id,split_type,split_value,count_type) DO UPDATE SET stats_json=json_patch(player_split_stats.stats_json,excluded.stats_json)").bind(keep,remove),
       env.DB.prepare("DELETE FROM player_split_stats WHERE player_id=?").bind(remove),
       env.DB.prepare("INSERT INTO player_rankings(season_id,phase_id,category,player_id,rank,value,stats_json,updated_at) SELECT season_id,phase_id,category,?,rank,value,stats_json,CURRENT_TIMESTAMP FROM player_rankings WHERE player_id=? ON CONFLICT(season_id,phase_id,category,player_id) DO UPDATE SET rank=COALESCE(player_rankings.rank,excluded.rank),value=COALESCE(player_rankings.value,excluded.value),stats_json=json_patch(player_rankings.stats_json,excluded.stats_json)").bind(keep,remove),
       env.DB.prepare("DELETE FROM player_rankings WHERE player_id=?").bind(remove),
       env.DB.prepare("UPDATE player_external_ids SET player_id=? WHERE player_id=? AND NOT EXISTS(SELECT 1 FROM player_external_ids x WHERE x.player_id=? AND x.source=player_external_ids.source AND x.external_id=player_external_ids.external_id)").bind(keep,remove,keep),
       env.DB.prepare("DELETE FROM player_external_ids WHERE player_id=?").bind(remove),
       env.DB.prepare("UPDATE players SET name_zh=COALESCE(name_zh,(SELECT name_zh FROM players WHERE id=?)),name_latin=COALESCE(name_latin,(SELECT name_latin FROM players WHERE id=?)),birthday=COALESCE(birthday,(SELECT birthday FROM players WHERE id=?)),photo_key=COALESCE(photo_key,(SELECT photo_key FROM players WHERE id=?)),profile_status=CASE WHEN COALESCE(name_latin,(SELECT name_latin FROM players WHERE id=?)) IS NOT NULL THEN 'complete' ELSE profile_status END WHERE id=?").bind(remove,remove,remove,remove,remove,keep),
       env.DB.prepare("UPDATE players SET merged_into_player_id=?,identity_status='merged',updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(keep,remove),
       env.DB.prepare("UPDATE player_identity_reviews SET status='same',reviewed_at=CURRENT_TIMESTAMP,review_note=? WHERE id=?").bind(note||('合并至球员 ID '+keep),reviewId),
       env.DB.prepare("UPDATE player_identity_reviews SET status='same',reviewed_at=CURRENT_TIMESTAMP,review_note='随主球员合并' WHERE (player_a_id=? OR player_b_id=?) AND status='pending'").bind(remove,remove)
      ];
      await env.DB.batch(statements);
    }else{
      await env.DB.prepare("UPDATE player_identity_reviews SET status=?,reviewed_at=CURRENT_TIMESTAMP,review_note=? WHERE id=?").bind(decision,note,reviewId).run()
    }
    return withCors(json({ok:true,decision}),req,env)
   }
   if(u.pathname==="/api/admin/players/update"&&req.method==="POST"){
    const b=await req.json(),id=Number(b.id),zh=str(b.name_zh,120),latinRaw=str(b.name_latin,120),latin=normalizeRomanizedName(latinRaw,!!zh&&latinRaw.split(/\s+/).length>=3),pos=normalizePosition(b.position),birthday=str(b.birthday,20)||null;
    if(!Number.isInteger(id)||!latin)return withCors(json({error:"球员 ID 和拼音/罗马字母姓名必填"},400),req,env);
    if(b.position&&!pos)return withCors(json({error:"位置格式无效；支持控球后卫、得分后卫、控卫/分卫、小前锋、大前锋、大/小前锋、中锋及对应官方代码"},400),req,env);
    await env.DB.prepare("INSERT INTO player_name_alignment(player_id,original_name,manual_name,suggested_name,alignment_status,spacing_status,review_status,review_note,updated_at) VALUES(?,(SELECT name_latin FROM players WHERE id=?),?,?, 'manual','ok','manual','管理员通过球员资料编辑保存',CURRENT_TIMESTAMP) ON CONFLICT(player_id) DO UPDATE SET manual_name=excluded.manual_name,review_status='manual',alignment_status='manual',spacing_status='ok',review_note='管理员通过球员资料编辑保存',updated_at=CURRENT_TIMESTAMP").bind(id,id,latin,latin).run();await env.DB.prepare("UPDATE players SET name=?,name_zh=?,name_latin=?,birthday=?,position=?,profile_status='complete',updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(zh||latin,zh||null,latin,birthday,pos,id).run();
    return withCors(json({ok:true}),req,env)
   }
   if(u.pathname==="/api/admin/matches"&&req.method==="GET"){
    const officialSeasonId=str(u.searchParams.get("officialSeasonId"),30)||"2286";
    const seasonRow=await first(env.DB,"SELECT id FROM seasons WHERE competition_id='56' AND official_season_id=?",[officialSeasonId]);
    if(!seasonRow)return withCors(json({error:"找不到该 WCBA 赛季"},404),req,env);
    const rows=await all(env.DB,"SELECT m.id,m.official_match_id,m.match_date,m.round_label,m.status,m.home_score,m.away_score,h.name home_team,a.name away_team FROM matches m LEFT JOIN teams h ON h.id=m.home_team_id LEFT JOIN teams a ON a.id=m.away_team_id WHERE m.season_id=? ORDER BY m.match_date ASC,m.id ASC LIMIT 500",[seasonRow.id]);
    return withCors(json(rows),req,env)
   }
   if(u.pathname==="/api/admin/matches/round"&&req.method==="POST"){
    const body=await req.json().catch(()=>({}));
    const ids=Array.isArray(body.match_ids)?[...new Set(body.match_ids.map(Number).filter(x=>Number.isSafeInteger(x)&&x>0))]:[];
    const label=body.round_label===null||body.round_label===""?null:str(body.round_label,40);
    if(!ids.length||ids.length>200)return withCors(json({error:"请选择 1 至 200 场比赛"},400),req,env);
    if(body.round_label!==null&&body.round_label!==""&&!label)return withCors(json({error:"轮次名称无效"},400),req,env);
    const placeholders=ids.map(()=>"?").join(",");
    const found=await first(env.DB,"SELECT COUNT(*) count FROM matches WHERE id IN ("+placeholders+")",ids);
    if(Number(found?.count||0)!==ids.length)return withCors(json({error:"部分比赛不存在，未执行修改"},404),req,env);
    const statements=ids.map(id=>env.DB.prepare("UPDATE matches SET round_label=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(label,id));
    await env.DB.batch(statements);
    return withCors(json({ok:true,updated:ids.length,round_label:label}),req,env)
   }
   if(u.pathname==="/api/admin/wcba/logs"&&req.method==="GET"){
    const runId=Number(u.searchParams.get("run_id")||0),seasonId=Number(u.searchParams.get("season_id")||0),limit=Math.min(1000,Math.max(1,Number(u.searchParams.get("limit")||500))),offset=Math.max(0,Number(u.searchParams.get("offset")||0)),latest=u.searchParams.get("latest")==="1";
    let sql="SELECT l.id,l.run_id,l.season_id,l.stage,l.endpoint_key,l.label,l.player_external_id,l.request_params,l.http_status,l.api_status,l.snapshot_id,l.outcome,l.detail_json,l.task_type,l.request_id,l.request_url,l.request_method,l.response_bytes,l.response_sha256,l.error_type,l.error_message,l.stack_trace,l.duration_ms,l.attempt_no,l.created_at,s.endpoint AS snapshot_endpoint,s.parse_status AS snapshot_parse_status,s.parse_message AS snapshot_parse_message,s.response_sha256 AS snapshot_response_sha256,length(s.raw_json) AS snapshot_response_bytes FROM wcba_collection_logs l LEFT JOIN raw_api_snapshots s ON s.id=l.snapshot_id WHERE 1=1",args=[];
    if(runId>0){sql+=" AND l.run_id=?";args.push(runId)}if(seasonId>0){sql+=" AND l.season_id=?";args.push(seasonId)}
    sql+=latest?" ORDER BY l.id DESC LIMIT ?":" ORDER BY l.id ASC LIMIT ? OFFSET ?";args.push(limit);if(!latest)args.push(offset);let rows;try{rows=await all(env.DB,sql,args)}catch(e){if(!/no such column/i.test(String(e?.message||e)))throw e;let legacy="SELECT id,run_id,season_id,stage,endpoint_key,label,player_external_id,request_params,http_status,api_status,snapshot_id,outcome,detail_json,created_at FROM wcba_collection_logs WHERE 1=1",legacyArgs=[];if(runId>0){legacy+=" AND run_id=?";legacyArgs.push(runId)}if(seasonId>0){legacy+=" AND season_id=?";legacyArgs.push(seasonId)}legacy+=latest?" ORDER BY id DESC LIMIT ?":" ORDER BY id ASC LIMIT ? OFFSET ?";legacyArgs.push(limit);if(!latest)legacyArgs.push(offset);rows=await all(env.DB,legacy,legacyArgs)}return withCors(json({data:rows.data,count:rows.count}),req,env)
   }
   if(u.pathname==="/api/admin/status"&&req.method==="GET"){
const [jobs,sources,snaps]=await Promise.all([all(env.DB,"SELECT id,job_type,status,processed,errors,message,started_at,finished_at FROM import_jobs ORDER BY id DESC LIMIT 20"),all(env.DB,"SELECT id,name,endpoint,verification_status,checked_at,notes FROM data_sources ORDER BY id DESC"),all(env.DB,"SELECT id,endpoint,object_key,fetched_at,parse_status,parse_message FROM raw_api_snapshots ORDER BY id DESC LIMIT 20")]);return withCors(json({jobs:jobs.data,sources:sources.data,snapshots:snaps.data}),req,env)}
   if(u.pathname==="/api/admin/wcba/snapshots"&&req.method==="GET"){
    const key=str(u.searchParams.get("key"),80);
    const spec=WCBA_ENDPOINTS[key];
    if(!spec)return withCors(json({error:"必须提供已登记的 WCBA 接口 key"},400),req,env);
    const limit=Math.min(50,Math.max(1,Number(u.searchParams.get("limit")||20)));
    const rows=await all(env.DB,"SELECT id,endpoint,request_params,fetched_at,parse_status,parse_message,response_sha256 FROM raw_api_snapshots WHERE endpoint LIKE ? ORDER BY id DESC LIMIT "+limit,["%"+spec.path+"%"]);
    return withCors(json({data:rows.data}),req,env)
   }
   if(u.pathname==="/api/admin/wcba/snapshot"&&req.method==="GET"){
    const id=Number(u.searchParams.get("id"));
    if(!Number.isSafeInteger(id)||id<=0)return withCors(json({error:"snapshot id 无效"},400),req,env);
    const row=await first(env.DB,"SELECT id,endpoint,request_params,fetched_at,parse_status,parse_message,response_sha256,raw_json FROM raw_api_snapshots WHERE id=?",[id]);
    if(!row)return withCors(json({error:"快照不存在"},404),req,env);
    if(!row.endpoint.includes("/cbamatch/"))return withCors(json({error:"该快照不属于 WCBA 官方接口"},403),req,env);
    return withCors(json({data:row}),req,env)
   }
   if(u.pathname==="/api/admin/wcba/endpoints"&&req.method==="GET"){
    const endpoints=Object.entries(WCBA_ENDPOINTS).map(([key,value])=>({key,path:value.path,params:value.params,needsCompetition:value.needsCompetition}));
    return withCors(json({competitionId:"56",apiBase:"https://www.cba.net.cn/datahub",endpoints}),req,env)
   }
   if(u.pathname==="/api/admin/wcba/probe"&&req.method==="POST"){
    const body=await req.json();
    const result=await probeWcbaEndpoint({key:str(body.key,80),params:body.params||{},sourcePage:str(body.source_page,1000),db:env.DB});
    return withCors(json(result),req,env)
   }
   if(u.pathname==="/api/admin/players/name-alignment"&&req.method==="GET"){
    const sourceRows=await all(env.DB,"SELECT p.id,p.name,p.name_zh,p.name_latin,p.nationality,a.original_name,a.suggested_name,a.manual_name,a.surname_pinyin,a.alignment_status,a.spacing_status,a.review_status,a.review_note FROM players p LEFT JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba' LEFT JOIN player_external_ids manual ON manual.player_id=p.id AND manual.source='admin_manual' LEFT JOIN player_name_alignment a ON a.player_id=p.id WHERE p.identity_status='active' AND (e.player_id IS NOT NULL OR manual.player_id IS NOT NULL) GROUP BY p.id ORDER BY p.name LIMIT 3000");
    let autoFixed=0,reviewQueued=0;
    for(const p of sourceRows.data){
     if(p.manual_name||p.review_status==="manual")continue;
     const category=classifyPlayerNationality(p.nationality);
     let result;
     if(category==="unknown"){
      result={suggested:p.name_latin||"",surnamePinyin:"",alignment:"pending",spacing:"unchecked",review:"pending",note:"国籍缺失或无法识别，必须先人工确认国籍；暂不执行姓名规则"};
     }else if(category==="chinese"){
      result=evaluateChinesePlayerName({nameZh:p.name_zh,originalLatin:p.original_name??p.name_latin,nationality:p.nationality});
     }else{
      const parsed=prepareForeignNameForTransliteration(p.name_latin||"");
      const cleanup=prepareForeignChineseNameCleanup(p.name_latin,p.name_zh);
      if(!p.name_zh||!String(p.name_zh).trim()){
       result={suggested:"",surnamePinyin:"",alignment:"pending",spacing:"not_applicable",review:"pending",note:parsed.status==="ready"?"外籍球员缺少中文译名，需按英文原名首尾词人工填写":"英文姓名结构无法可靠识别，需人工核验后填写中文译名；"+parsed.reason};
      }else if(cleanup.status!=="ready"){
       result={suggested:"",surnamePinyin:"",alignment:"pending",spacing:"not_applicable",review:"pending",note:cleanup.reason+"；请人工核验中文译名"};
      }else{
       const valid=/^[\u3400-\u9fff]+·[\u3400-\u9fff]+$/u.test(cleanup.suggested);
       result={suggested:cleanup.suggested,surnamePinyin:"",alignment:cleanup.suggested===p.name_zh&&valid?"ok":"corrected",spacing:"not_applicable",review:valid&&cleanup.suggested===p.name_zh?"normal":"auto_corrected",note:cleanup.reason};
       if(parsed.status!=="ready"){result.review="pending";result.alignment="pending";result.note="英文姓名结构无法可靠识别，需人工核验；"+parsed.reason}
       else if(result.review==="auto_corrected"){
        await env.DB.prepare("UPDATE players SET name=?,name_zh=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND name_zh=?").bind(cleanup.suggested,cleanup.suggested,p.id,p.name_zh).run();
        autoFixed++;
       }
      }
     }
     await env.DB.prepare("INSERT INTO player_name_alignment(player_id,original_name,suggested_name,surname_pinyin,alignment_status,spacing_status,review_status,review_note,updated_at) VALUES(?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(player_id) DO UPDATE SET original_name=COALESCE(player_name_alignment.original_name,excluded.original_name),suggested_name=excluded.suggested_name,surname_pinyin=excluded.surname_pinyin,alignment_status=excluded.alignment_status,spacing_status=excluded.spacing_status,review_status=excluded.review_status,review_note=excluded.review_note,updated_at=CURRENT_TIMESTAMP")
      .bind(p.id,p.original_name||p.name_latin||null,result.suggested||null,result.surnamePinyin||null,result.alignment,result.spacing,result.review,result.note).run();
     if(result.review==="pending")reviewQueued++;
    }
    const refreshed=await all(env.DB,"SELECT p.id,p.name,p.name_zh,p.name_latin,p.nationality,a.original_name,a.suggested_name,a.manual_name,a.surname_pinyin,a.alignment_status,a.spacing_status,a.review_status,a.review_note FROM player_name_alignment a JOIN players p ON p.id=a.player_id LEFT JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba' LEFT JOIN player_external_ids manual ON manual.player_id=p.id AND manual.source='admin_manual' WHERE p.identity_status='active' AND (e.player_id IS NOT NULL OR manual.player_id IS NOT NULL) ORDER BY CASE a.review_status WHEN 'pending' THEN 0 WHEN 'auto_corrected' THEN 1 WHEN 'manual' THEN 2 ELSE 3 END,p.name LIMIT 3000");
    const data=refreshed.data.map(p=>({...p,player_type:classifyPlayerNationality(p.nationality)}));
    return withCors(json({data,scanned:sourceRows.count,autoFixed,reviewQueued}),req,env)
   }
   if(u.pathname==="/api/admin/players/name-alignment/save"&&req.method==="POST"){
    const b=await req.json().catch(()=>({})),id=Number(b.id);
    if(!Number.isSafeInteger(id)||id<=0)return withCors(json({error:"球员 ID 无效"},400),req,env);
    const player=await first(env.DB,"SELECT p.id,p.name_zh,p.name_latin,p.nationality FROM players p WHERE p.id=? AND EXISTS(SELECT 1 FROM player_external_ids e WHERE e.player_id=p.id AND e.source IN ('wcba','admin_manual'))",[id]);
    if(!player)return withCors(json({error:"球员不存在或不属于 WCBA"},404),req,env);
    const category=classifyPlayerNationality(player.nationality);
    if(category==="unknown"){
     const nationality=str(b.nationality,100);
     if(!nationality||classifyPlayerNationality(nationality)==="unknown")return withCors(json({error:"请先填写可识别的国籍"},400),req,env);
     await env.DB.prepare("UPDATE players SET nationality=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(nationality,id).run();
     await env.DB.prepare("INSERT INTO player_name_alignment(player_id,original_name,suggested_name,alignment_status,spacing_status,review_status,review_note,updated_at) VALUES(?,?,?,'pending','unchecked','pending','管理员补充了国籍，等待按对应国籍规则重新检测',CURRENT_TIMESTAMP) ON CONFLICT(player_id) DO UPDATE SET review_status='pending',review_note='管理员补充了国籍，等待按对应国籍规则重新检测',updated_at=CURRENT_TIMESTAMP").bind(id,player.name_latin||null,player.name_latin||null).run();
     return withCors(json({ok:true,nationalityUpdated:true}),req,env)
    }
    if(category==="chinese"){
     const latin=str(b.name_latin,120);
     if(!latin||!/[A-Za-z]/.test(latin)||! /\s/.test(latin))return withCors(json({error:"请填写姓在前、姓与名之间有空格的有效拼音姓名"},400),req,env);
     await env.DB.prepare("INSERT INTO player_name_alignment(player_id,original_name,manual_name,suggested_name,alignment_status,spacing_status,review_status,review_note,updated_at) VALUES(?,(SELECT name_latin FROM players WHERE id=?),?,?, 'manual','ok','manual','管理员人工核验',CURRENT_TIMESTAMP) ON CONFLICT(player_id) DO UPDATE SET manual_name=excluded.manual_name,review_status='manual',alignment_status='manual',spacing_status='ok',review_note='管理员人工核验',updated_at=CURRENT_TIMESTAMP").bind(id,id,latin,latin).run();
     await env.DB.prepare("UPDATE players SET name_latin=?,name=?,profile_status='complete',updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(latin,player.name_zh||latin,id).run();
     return withCors(json({ok:true,manual_name:latin}),req,env)
    }
    const zh=str(b.name_zh,120);
    if(!zh||! /^[\u3400-\u9fff]+·[\u3400-\u9fff]+$/u.test(zh))return withCors(json({error:"外国球员中文译名必须由两个汉字部分组成，并使用一个居中点（·）连接"},400),req,env);
    await env.DB.prepare("UPDATE players SET name=?,name_zh=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(zh,zh,id).run();
    await env.DB.prepare("INSERT INTO player_name_alignment(player_id,original_name,suggested_name,alignment_status,spacing_status,review_status,review_note,updated_at) VALUES(?,?,?,'manual','not_applicable','manual','管理员人工核验外国球员中文译名',CURRENT_TIMESTAMP) ON CONFLICT(player_id) DO UPDATE SET suggested_name=excluded.suggested_name,alignment_status='manual',spacing_status='not_applicable',review_status='manual',review_note='管理员人工核验外国球员中文译名',updated_at=CURRENT_TIMESTAMP").bind(id,player.name_latin||null,zh).run();
    return withCors(json({ok:true,name_zh:zh}),req,env)
   }
   if(u.pathname==="/api/admin/players/normalize-names"&&req.method==="POST"){
    const rows=await all(env.DB,"SELECT p.id,p.name,p.name_zh,p.name_latin,p.nationality FROM players p WHERE EXISTS(SELECT 1 FROM player_external_ids e WHERE e.player_id=p.id AND e.source='wcba') AND (COALESCE(p.name_latin,'')<>'' OR COALESCE(p.name_zh,'')<>'') AND NOT EXISTS(SELECT 1 FROM player_name_alignment a WHERE a.player_id=p.id AND a.manual_name IS NOT NULL)");
    let updated=0;
    for(const p of rows.data){
      const isChinesePlayer=/中国|china|chinese/i.test(String(p.nationality||""))||(!p.nationality&&!!p.name_zh);
      const latin=normalizeRomanizedName(p.name_latin||p.name_zh,isChinesePlayer);
      const display=p.name_zh||latin;
      if(latin!==p.name_latin||(display&&display!==p.name)){
        await env.DB.prepare("UPDATE players SET name_latin=?,name=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(latin,display,p.id).run();
        updated++;
      }
    }
    return withCors(json({ok:true,scanned:rows.count,updated}),req,env)
   }
   if(u.pathname==="/api/admin/wcba/backfill-players"&&req.method==="POST"){
    const body=await req.json().catch(()=>({}));
    const result=await backfillWcbaPlayerProfiles(env.DB,body.limit||200);
    return withCors(json(result),req,env)
   }
   if(u.pathname==="/api/admin/wcba/tasks/start"&&req.method==="POST"){
    const body=await req.json().catch(()=>({}));
    const taskType=str(body.task_type,40),sourceRunId=Number(body.source_run_id);
    const supported=["player_profiles","player_statistics","team_profiles","season_phase","schedules","matches","team_statistics"];
    if(!supported.includes(taskType)||!Number.isInteger(sourceRunId)||sourceRunId<1)return withCors(json({error:"任务类型或来源任务编号无效"},400),req,env);
    const source=await first(env.DB,"SELECT * FROM wcba_collection_tasks WHERE run_id=?",[sourceRunId]);
    if(!source)return withCors(json({error:"来源任务不存在；请先运行一次赛季发现任务"},404),req,env);
    if(!["season_discovery","season_full"].includes(source.task_type)||source.status!=="completed")return withCors(json({error:"来源任务必须是已完成的赛季发现任务"},409),req,env);
    const playerIds=["player_profiles","player_statistics"].includes(taskType)?[...new Set(JSON.parse(source.player_ids_json||"[]").map(x=>String(x)).filter(Boolean))]:[];
    if(["player_profiles","player_statistics"].includes(taskType)&&!playerIds.length)return withCors(json({error:"来源任务没有可用的球员 ID 列表"},404),req,env);
    let statisticsPhases=[];
    if(taskType==="player_statistics"){
     const phaseTask=await first(env.DB,"SELECT cursor_json FROM wcba_collection_tasks WHERE season_id=? AND task_type='season_phase' AND status='completed' ORDER BY run_id DESC LIMIT 1",[source.season_id]);
     if(!phaseTask)return withCors(json({error:"球员统计依赖已完成的赛季与赛段发现任务；请先运行 season_phase"},409),req,env);
     let phaseCursor={};try{phaseCursor=JSON.parse(phaseTask.cursor_json||"{}")}catch{}
     statisticsPhases=Array.isArray(phaseCursor.phases)?phaseCursor.phases.map(x=>({phase_id:String(x?.phase_id||"").trim(),phase_name:String(x?.phase_name||"")})).filter(x=>x.phase_id):[];
     if(!statisticsPhases.length)return withCors(json({error:"已完成的赛段发现任务没有保存有效 phaseId 清单，不能启动球员统计"},409),req,env);
     for(const playerId of playerIds){
      const exists=await first(env.DB,"SELECT 1 AS found FROM players p JOIN player_external_ids e ON e.player_id=p.id WHERE e.source='wcba' AND e.external_id=?",[playerId]);
      if(!exists)return withCors(json({error:"球员统计依赖球员资料，请先完成球员资料采集；缺少球员官方 ID："+playerId},409),req,env);
     }
    }
    if(taskType==="matches"){
     const scheduleTask=await first(env.DB,"SELECT run_id FROM wcba_collection_tasks WHERE season_id=? AND task_type='schedules' AND status='completed' ORDER BY run_id DESC LIMIT 1",[source.season_id]);
     if(!scheduleTask)return withCors(json({error:"比赛数据采集依赖已完成的赛程采集任务，请先完成赛程采集"},409),req,env);
    }
    try{
     await first(env.DB,"SELECT task_type FROM wcba_collection_tasks LIMIT 1");
     if(["player_profiles","player_statistics"].includes(taskType))await first(env.DB,"SELECT season_id FROM player_team_seasons LIMIT 1");
    }catch(e){return withCors(json({error:"球员赛季球队归属功能需要先应用数据库迁移 0017（并确保 0015 已执行）",migrationRequired:true},503),req,env)}
    const active=await first(env.DB,"SELECT run_id FROM wcba_collection_tasks WHERE season_id=? AND task_type=? AND status IN ('queued','running','paused') LIMIT 1",[source.season_id,taskType]);
    if(active)return withCors(json({error:"该赛季已有同类型未结束任务",run_id:active.run_id},409),req,env);
    const initialTotal=playerIds.length||1;
    const initialPhaseId=taskType==="player_statistics"?statisticsPhases[0].phase_id:source.phase_id;
    const initialCursor={next_offset:0,source_run_id:sourceRunId,...(taskType==="player_statistics"?{phases:statisticsPhases,phase_index:0,player_offset:0}:{})};
    const deferred=body.defer_start===true;
    const initialStatus=deferred?"queued":"running";
    const run=await env.DB.prepare("INSERT INTO sync_runs(source_name,season_id,status,message) VALUES(?,?,?,?)").bind("WCBA independent: "+taskType,source.season_id,initialStatus,"独立采集任务，来源发现任务 #"+sourceRunId+(deferred?"；等待调度器分配执行通道":"")).run();
    const runId=Number(run.meta?.last_row_id||0);
    try{
     await env.DB.prepare("INSERT INTO wcba_collection_tasks(run_id,season_id,official_season_id,season_name,phase_id,player_ids_json,next_offset,total_players,status,last_error,task_type,cursor_json,progress_done,progress_total,request_count,success_count,error_count,snapshot_count) VALUES(?,?,?,?,?,?,0,?,?,NULL,?,?,0,?,0,0,0,0)").bind(runId,source.season_id,source.official_season_id,source.season_name,initialPhaseId,JSON.stringify(playerIds),initialTotal,initialStatus,taskType,JSON.stringify(initialCursor),initialTotal).run();
    }catch(e){
     await env.DB.prepare("UPDATE sync_runs SET status='failed',message=?,finished_at=CURRENT_TIMESTAMP WHERE id=?").bind("独立任务表结构尚未迁移："+str(e.message,300),runId).run();
     return withCors(json({error:"独立采集任务需要先应用数据库迁移 0015",migrationRequired:true,run_id:runId},503),req,env);
    }
    return withCors(json({ok:true,run_id:runId,task_type:taskType,total_players:initialTotal,phase_id:source.phase_id,status:initialStatus}),req,env);
   }
   if(u.pathname==="/api/admin/wcba/tasks/run"&&req.method==="POST"){
    const body=await req.json().catch(()=>({})),runId=Number(body.run_id),requestId=randomHex(8);
    if(!Number.isInteger(runId)||runId<1)return withCors(json({error:"任务编号无效"},400),req,env);
    const task=await first(env.DB,"SELECT * FROM wcba_collection_tasks WHERE run_id=?",[runId]);
    const supported=["player_profiles","player_statistics","team_profiles","season_phase","schedules","matches","team_statistics"];
    if(!task||!supported.includes(task.task_type))return withCors(json({error:"独立采集任务不存在或类型不支持"},404),req,env);
    if(monitorScoped){let cursor={};try{cursor=JSON.parse(task.cursor_json||"{}")}catch{}if(!cursor.monitor_run_id)return withCors(json({error:"监测令牌只能执行自动监测创建的任务"},403),req,env);}
    if(task.status==="paused")return withCors(json({runId,status:"paused",nextOffset:task.next_offset,total:task.total_players,done:false}),req,env);
    if(task.status!=="running")return withCors(json({error:"任务当前不可执行",status:task.status},409),req,env);
    try{
     let result;
     if(["player_profiles","player_statistics"].includes(task.task_type)){
      const playerIds=JSON.parse(task.player_ids_json||"[]"),offset=Number(task.next_offset||0);
      if(task.task_type==="player_statistics"){
       let taskCursor={};try{taskCursor=JSON.parse(task.cursor_json||"{}")}catch{}
       const phases=Array.isArray(taskCursor.phases)?taskCursor.phases:[];
       const phaseIndex=Math.max(0,Number(taskCursor.phase_index||0));
       if(!phases.length||phaseIndex>=phases.length)throw new Error("球员统计任务缺少有效赛段游标；请重新创建统计任务");
       const phaseId=String(phases[phaseIndex].phase_id||"").trim();
       if(!phaseId)throw new Error("球员统计任务当前赛段缺少官方 phaseId；已停止请求");
       const pr=await collectWcbaPlayerBatch(env.DB,{playerIds,offset,runId,batchSize:4,phaseId,seasonId:task.official_season_id,seasonName:task.season_name,requestId,collectionMode:task.task_type});
       let nextOffset=pr.requestsPaused||pr.errors>0?offset:pr.nextOffset;
       let nextPhaseIndex=phaseIndex;
       let allPhasesDone=false;
       if(!pr.errors&&!pr.requestsPaused&&pr.done){
        if(phaseIndex+1<phases.length){nextPhaseIndex=phaseIndex+1;nextOffset=0;}
        else allPhasesDone=true;
       }
       result={...pr,nextOffset,total:playerIds.length,phaseId,phaseIndex:nextPhaseIndex,phaseCount:phases.length,cursor:{...taskCursor,phase_index:nextPhaseIndex,player_offset:nextOffset},phaseId:phases[nextPhaseIndex]?.phase_id||phaseId,requestCount:pr.results.length,successCount:pr.results.filter(x=>x.ok).length,errorCount:pr.errors,snapshotCount:pr.snapshotsSaved||0,done:allPhasesDone&&!pr.errors&&!pr.requestsPaused};
      }else{
       if(offset>=playerIds.length)return withCors(json({runId,status:"completed",nextOffset:offset,total:playerIds.length,done:true}),req,env);
       const pr=await collectWcbaPlayerBatch(env.DB,{playerIds,offset,runId,batchSize:4,phaseId:"",seasonId:task.official_season_id,seasonName:task.season_name,requestId,collectionMode:task.task_type});
       result={...pr,nextOffset:pr.requestsPaused||pr.errors>0?offset:pr.nextOffset,total:playerIds.length,requestCount:pr.results.length,successCount:pr.results.filter(x=>x.ok).length,errorCount:pr.errors,snapshotCount:pr.snapshotsSaved||0,done:pr.done&&!pr.errors&&!pr.requestsPaused};
      }
     }else{
      result=await runWcbaDomainTask(env.DB,task,requestId);
     }
     const latest=await first(env.DB,"SELECT status FROM wcba_collection_tasks WHERE run_id=?",[runId]);
     const cancelRequested=latest?.status==="cancelled";
     const pauseRequested=latest?.status==="paused";
     const status=cancelRequested?"cancelled":pauseRequested?"paused":result.requestsPaused?"paused":result.errorCount>0?"failed":result.done?"completed":"running";
     const nextOffset=Number(result.nextOffset??task.next_offset??0),total=Number(result.total??task.total_players??1);
     const cursor=result.cursor??{next_offset:nextOffset};
     await env.DB.prepare("UPDATE wcba_collection_tasks SET next_offset=?,total_players=?,status=?,last_error=?,progress_done=?,progress_total=?,cursor_json=?,phase_id=CASE WHEN ?<>'' THEN ? ELSE phase_id END,request_count=request_count+?,success_count=success_count+?,error_count=error_count+?,snapshot_count=snapshot_count+?,updated_at=CURRENT_TIMESTAMP WHERE run_id=?")
      .bind(nextOffset,total,status,status==="failed"?str(result.errorMessage||JSON.stringify(result.results?.filter(x=>!x.ok)||[]),3000):null,nextOffset,total,JSON.stringify(cursor),String(result.phaseId||""),String(result.phaseId||""),Number(result.requestCount||0),Number(result.successCount||0),Number(result.errorCount||0),Number(result.snapshotCount||0),runId).run();
     if(task.task_type==="season_phase"&&result.phaseId){let sourceRunId=0;try{sourceRunId=Number(JSON.parse(task.cursor_json||"{}").source_run_id||0)}catch{}if(sourceRunId>0)await env.DB.prepare("UPDATE wcba_collection_tasks SET phase_id=?,updated_at=CURRENT_TIMESTAMP WHERE run_id=?").bind(String(result.phaseId),sourceRunId).run();}
     await env.DB.prepare("UPDATE sync_runs SET status=?,message=CASE WHEN ?='failed' THEN ? ELSE NULL END,records_written=records_written+?,finished_at=CASE WHEN ? IN ('completed','failed','cancelled') THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id=?")
      .bind(status,status,str(result.errorMessage||JSON.stringify(result.results?.filter(x=>!x.ok)||[]),3000),Number(result.rowsWritten||result.persisted?.periodsWritten||0),status,runId).run();
     let retryAfterSeconds=0;
     if(status==="paused"&&result.requestsPaused){
      const control=await first(env.DB,"SELECT MAX(0,paused_until-unixepoch()) AS retry_after_seconds FROM wcba_request_control WHERE id=1");
      retryAfterSeconds=Math.max(1,Number(control?.retry_after_seconds||30));
     }
     return withCors(json({...result,runId,nextOffset,total,status,retryAfterSeconds,done:status==="completed",requestId}),req,env);
    }catch(e){
     const latest=await first(env.DB,"SELECT status FROM wcba_collection_tasks WHERE run_id=?",[runId]);
     const status=latest?.status==="cancelled"||e?.code==="WCBA_CANCELLED"?"cancelled":latest?.status==="paused"||e?.code==="WCBA_PAUSED"?"paused":"failed";
     const failure=status==="failed";
     await env.DB.prepare("UPDATE wcba_collection_tasks SET status=?,last_error=?,error_count=error_count+?,updated_at=CURRENT_TIMESTAMP WHERE run_id=?").bind(status,failure?str(e?.message||e,3000):null,failure?1:0,runId).run();
     await env.DB.prepare("UPDATE sync_runs SET status=?,message=?,finished_at=CASE WHEN ? IN ('failed','cancelled') THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id=?").bind(status,status==="cancelled"?"管理员已结束任务":str(e?.message||e,3000),status,runId).run();
     let retryAfterSeconds=0;
     if(status==="paused"&&e?.code==="WCBA_PAUSED"){
      const control=await first(env.DB,"SELECT MAX(0,paused_until-unixepoch()) AS retry_after_seconds FROM wcba_request_control WHERE id=1");
      retryAfterSeconds=Math.max(1,Number(control?.retry_after_seconds||30));
     }
     return withCors(json({ok:false,runId,status,error:str(e?.message||e,1200),errorType:str(e?.name||"Error",100),stack:str(e?.stack||"",2400),requestId,nextOffset:task.next_offset,total:task.total_players,retryAfterSeconds,done:false}),req,env);
    }
   }
   if(u.pathname==="/api/admin/wcba/collect"&&req.method==="POST"){
    const requestId=randomHex(8),startedAt=new Date().toISOString();
    let stage="读取采集请求";
    try {
     const body=await req.json().catch(()=>({}));
     const seasonId=String(body.season_id||"2286");
     const selectedSeason=await first(env.DB,"SELECT id,name,official_season_id FROM seasons WHERE competition_id='56' AND official_season_id=?",[seasonId]);
     if(!selectedSeason)return withCors(json({error:"所选赛季尚未登记官方 seasonId，不能猜测或启动采集",season_id:seasonId,stage,requestId,startedAt},400),req,env);
     if(body.run_id!==undefined) {
      const runId=Number(body.run_id);
      const task=await first(env.DB,"SELECT * FROM wcba_collection_tasks WHERE run_id=?",[runId]);
      if(!task||String(task.official_season_id)!==seasonId)return withCors(json({error:"找不到该赛季的持久化采集任务"},404),req,env);
      if(task.status==="paused")return withCors(json({runId,status:"paused",nextOffset:task.next_offset,total:task.total_players,done:false}),req,env);
      if(task.status!=="running")return withCors(json({error:"任务当前不可执行",status:task.status},409),req,env);
      const playerIds=JSON.parse(task.player_ids_json||"[]");
      const offset=Number(task.next_offset||0);
      if(offset>=playerIds.length){
       await env.DB.prepare("UPDATE wcba_collection_tasks SET status='completed',updated_at=CURRENT_TIMESTAMP WHERE run_id=?").bind(runId).run();
       return withCors(json({runId,status:"completed",nextOffset:offset,total:playerIds.length,done:true}),req,env)
      }
      stage="采集球员详情批次 offset="+offset;
      const result=await collectWcbaPlayerBatch(env.DB,{playerIds,offset,runId,batchSize:4,phaseId:task.phase_id,seasonId,seasonName:task.season_name,requestId});
      const latestTask=await first(env.DB,"SELECT status FROM wcba_collection_tasks WHERE run_id=?",[runId]);
      const pauseRequested=latestTask?.status==="paused";
      const nextOffset=result.requestsPaused||result.errors>0?offset:result.nextOffset;
      const taskStatus=pauseRequested||result.requestsPaused?"paused":result.errors>0?"failed":result.done?"completed":"running";
      await env.DB.prepare("UPDATE wcba_collection_tasks SET next_offset=?,status=?,last_error=?,updated_at=CURRENT_TIMESTAMP WHERE run_id=?")
       .bind(nextOffset,taskStatus,result.errors>0?JSON.stringify(result.results.filter(x=>!x.ok)).slice(0,3000):null,runId).run();
      if(taskStatus==="paused"||taskStatus==="failed")await env.DB.prepare("UPDATE sync_runs SET status=?,finished_at=NULL WHERE id=?").bind(taskStatus,runId).run();
      return withCors(json({...result,nextOffset,status:taskStatus,done:taskStatus==="completed",requestId,startedAt,stage}),req,env)
     }
     stage="采集赛季基础数据（赛段、赛程、球员列表、球队排名）";
     const active=await first(env.DB,"SELECT r.id FROM sync_runs r LEFT JOIN wcba_collection_tasks t ON t.run_id=r.id WHERE r.season_id=? AND r.source_name='WCBA official API' AND (r.status IN ('running','queued','paused') OR t.status IN ('running','queued','paused')) ORDER BY r.id DESC LIMIT 1",[selectedSeason.id]);
     if(active)return withCors(json({error:"该赛季已有未结束的采集任务",run_id:active.id},409),req,env);
     const result=await collectWcbaSeason(env.DB,{seasonId,seasonName:selectedSeason.name,requestId});
     if(result.runId){
      const taskStatus=result.requestsPaused?"paused":result.playerIds?.length?"completed":"failed";
      await env.DB.prepare("INSERT INTO wcba_collection_tasks(run_id,season_id,official_season_id,season_name,phase_id,player_ids_json,next_offset,total_players,status,last_error) VALUES(?,?,?,?,?,?,0,?,?,?)")
       .bind(result.runId,selectedSeason.id,seasonId,selectedSeason.name,String(result.phaseId||""),JSON.stringify(result.playerIds||[]),Number(result.playerIds?.length||0),taskStatus,result.errors>0?JSON.stringify((result.results||[]).filter(x=>!x.ok)).slice(0,3000):null).run();
      try{await env.DB.prepare("UPDATE wcba_collection_tasks SET task_type='season_discovery',progress_done=total_players,progress_total=total_players,cursor_json=? WHERE run_id=?").bind(JSON.stringify({player_ids_discovered:result.playerIds?.length||0}),result.runId).run()}catch(e){if(!/no such column/i.test(String(e?.message||e)))throw e}
      await env.DB.prepare("UPDATE sync_runs SET status=?,finished_at=CASE WHEN ?='paused' THEN NULL ELSE CURRENT_TIMESTAMP END WHERE id=?").bind(taskStatus,taskStatus,result.runId).run();
     }
     return withCors(json({...result,taskStatus:result.runId?(result.requestsPaused?"paused":result.playerIds?.length?"completed":"failed"):null,requestId,startedAt,stage}),req,env)
    } catch(e) {
     return withCors(json({ok:false,error:"WCBA_COLLECT_FAILED",message:str(e?.message||e,1200),errorType:str(e?.name||"Error",100),stage,requestId,startedAt,stack:str(e?.stack||"",1800)},500),req,env)
    }
   }
   if(u.pathname==="/api/admin/import"&&req.method==="POST"){
    const length=Number(req.headers.get("Content-Length")||0);if(length>1048576)return withCors(json({error:"JSON 文件最大 1 MiB"},413),req,env);
    const raw=await req.text();if(raw.length>1048576)return withCors(json({error:"JSON 文件最大 1 MiB"},413),req,env);
    let payload;try{payload=JSON.parse(raw)}catch{return withCors(json({error:"JSON 格式错误"},400),req,env)}
    validateImport(payload);const source=str(payload.source?.name)||"manual-json";
    const job=await env.DB.prepare("INSERT INTO import_jobs(season_id,job_type,status,started_at,message) VALUES((SELECT id FROM seasons WHERE competition_id=? AND official_season_id=?),'normalized-json','running',CURRENT_TIMESTAMP,?)").bind(str(payload.season.competition_id).toLowerCase()==="wcba"?"56":str(payload.season.competition_id),str(payload.season.official_season_id),source).run();
    const jobId=Number(job.meta?.last_row_id||0);if(!jobId)throw new Error("无法创建导入任务记录");
    try{const statements=await buildImportStatements(env.DB,payload);const processed=statements.length;for(let i=0;i<statements.length;i+=100){await env.DB.batch(statements.slice(i,i+100));await env.DB.prepare("UPDATE import_jobs SET processed=? WHERE id=?").bind(Math.min(i+100,processed),jobId).run()}await env.DB.prepare("UPDATE import_jobs SET status='completed',finished_at=CURRENT_TIMESTAMP,message=? WHERE id=?").bind("GitHub Pages media paths assigned by official names",jobId).run();return withCors(json({ok:true,mediaStorage:"github-pages",statements:processed,batches:Math.ceil(processed/100)}),req,env)}
    catch(e){await env.DB.prepare("UPDATE import_jobs SET status='failed',errors=1,finished_at=CURRENT_TIMESTAMP,message=? WHERE id=?").bind(str(e.message,500),jobId).run().catch(()=>{});throw e}
   }
   return withCors(json({error:"Not found"},404),req,env);
  }
    if(!u.pathname.startsWith("/api/"))return withCors(json({error:"Not found"},404),req,env);
  if(!["GET","HEAD"].includes(req.method))return withCors(json({error:"Method not allowed"},405),req,env);
  let r;
  if(u.pathname==="/api/health"){let ready=false;if(env.DB){const q=await all(env.DB,"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('seasons','teams','players','matches','player_season_stats','player_external_ids','player_identity_reviews','import_jobs','wcba_request_control')");ready=q.count===9}r=json({ok:ready,service:"wcba-api",database:!!env.DB,migrationsReady:ready,adminConfigured:!!env.ADMIN_TOKEN,mediaStorage:"github-pages"},ready?200:503)}
  else if(u.pathname==="/api/seasons")r=json(await all(env.DB,"SELECT id,name,competition_id,official_season_id,start_date,end_date,is_current FROM (SELECT id,name,competition_id,official_season_id,start_date,end_date,is_current,ROW_NUMBER() OVER (PARTITION BY CASE WHEN competition_id IN ('wcba','56') THEN 'wcba:'||TRIM(REPLACE(name,'赛季',''))||':'||COALESCE(official_season_id,'') ELSE competition_id||':'||COALESCE(official_season_id,'') END ORDER BY CASE WHEN competition_id='56' THEN 0 ELSE 1 END,id ASC) AS season_rank FROM seasons) WHERE season_rank=1 ORDER BY CAST(substr(TRIM(REPLACE(name,'赛季','')),1,4) AS INTEGER) DESC,id DESC"));
  else if(u.pathname==="/api/sync-status"){const season=sid(u);const [run,tasks]=await Promise.all([first(env.DB,"SELECT id,status,records_read,records_written,message,started_at,finished_at FROM sync_runs WHERE season_id=? ORDER BY id DESC LIMIT 1",[season]),all(env.DB,"SELECT run_id,task_type,status,progress_done,progress_total,request_count,success_count,error_count,snapshot_count,last_error,updated_at FROM wcba_collection_tasks WHERE season_id=? ORDER BY updated_at DESC LIMIT 7",[season])]);r=json({data:{latestRun:run||null,tasks:tasks.data}})}
  else if(u.pathname==="/api/teams")r=json(await all(env.DB,"SELECT DISTINCT t.id,t.name,t.short_name,t.city,t.logo_key FROM teams t JOIN team_seasons ts ON ts.team_id=t.id WHERE ts.season_id=? ORDER BY t.name",[sid(u)]))
  else if(u.pathname==="/api/summary"){const season=sid(u);const [m,t,p,x,matchRows,seasonRow]=await Promise.all([first(env.DB,"SELECT COUNT(*) count FROM matches WHERE season_id=?",[season]),first(env.DB,"SELECT COUNT(DISTINCT team_id) count FROM team_seasons WHERE season_id=?",[season]),first(env.DB,"SELECT COUNT(DISTINCT player_id) count FROM (SELECT player_id FROM player_team_seasons WHERE season_id=? UNION SELECT player_id FROM player_season_stats WHERE season_id=?)",[season,season]),first(env.DB,"SELECT MAX(updated_at) updated_at FROM (SELECT updated_at FROM matches WHERE season_id=? UNION ALL SELECT updated_at FROM player_season_stats WHERE season_id=? UNION ALL SELECT updated_at FROM player_team_seasons WHERE season_id=?)",[season,season,season]),all(env.DB,"SELECT official_match_id,official_game_id FROM matches WHERE season_id=?",[season]),first(env.DB,"SELECT official_season_id FROM seasons WHERE id=?",[season])]);const matchIds=new Set(matchRows.data.map(x=>String(x.official_game_id||x.official_match_id||"")).filter(Boolean));const officialId=String(seasonRow?.official_season_id||"");if(officialId){const snapshots=await all(env.DB,"SELECT raw_json FROM raw_api_snapshots WHERE endpoint LIKE '%/matchschedules%' AND (request_params LIKE ? OR endpoint LIKE ?) ORDER BY id DESC",["%"+officialId+"%","%"+officialId+"%"]);for(const snap of snapshots.data){try{for(const game of extractScheduleSnapshotRows(JSON.parse(snap.raw_json||"null"))){const id=String(game.gameId??game.matchId??game.id??"");if(id)matchIds.add(id)}}catch{}}}r=json({data:{matches:Math.max(Number(m?.count||0),matchIds.size),teams:t?.count||0,players:p?.count||0,updated_at:x?.updated_at||null}})}
  else if(u.pathname==="/api/schedule"){const season=sid(u),d=u.searchParams.get("date"),teamId=Number(u.searchParams.get("teamId")||0);if(u.searchParams.get("home")==="1"){const rows=await all(env.DB,"SELECT m.id,m.official_match_id,m.official_game_id,m.match_date,m.round_label,m.phase_id,m.status,m.home_score,m.away_score,m.home_team_id,m.away_team_id,h.name home_team,h.logo_key home_logo,a.name away_team,a.logo_key away_logo,m.venue FROM matches m LEFT JOIN teams h ON h.id=m.home_team_id LEFT JOIN teams a ON a.id=m.away_team_id WHERE m.season_id=? AND date(m.match_date)>=date('now','+8 hours','-7 days') ORDER BY CASE WHEN date(m.match_date)>=date('now','+8 hours') THEN 0 ELSE 1 END,CASE WHEN date(m.match_date)>=date('now','+8 hours') THEN m.match_date END ASC,CASE WHEN date(m.match_date)<date('now','+8 hours') THEN m.match_date END DESC LIMIT 12",[season]);r=json(rows)}else{let q="SELECT m.id,m.official_match_id,m.official_game_id,m.match_date,m.round_label,m.round_id,m.phase_id,m.status,m.home_score,m.away_score,m.home_team_id,m.away_team_id,h.name home_team,h.logo_key home_logo,a.name away_team,a.logo_key away_logo,m.venue FROM matches m LEFT JOIN teams h ON h.id=m.home_team_id LEFT JOIN teams a ON a.id=m.away_team_id WHERE m.season_id=?";const args=[season];if(d){q+=" AND substr(m.match_date,1,10)=?";args.push(d)}if(teamId>0){q+=" AND (m.home_team_id=? OR m.away_team_id=?)";args.push(teamId,teamId)}const stored=await all(env.DB,q+" ORDER BY m.match_date DESC LIMIT 500",args);const storedIds=new Set(stored.data.map(x=>String(x.official_game_id||x.official_match_id||"")).filter(Boolean));{const seasonRow=await first(env.DB,"SELECT official_season_id FROM seasons WHERE id=?",[season]);const officialId=String(seasonRow?.official_season_id||"");const snapshots=officialId?await all(env.DB,"SELECT raw_json,request_params FROM raw_api_snapshots WHERE endpoint LIKE '%/matchschedules%' AND endpoint LIKE ? ORDER BY id DESC",["%seasonId="+officialId+"%"]):{data:[]};const roundSnapshots=officialId?await all(env.DB,"SELECT raw_json FROM raw_api_snapshots WHERE endpoint LIKE '%/matchmenusschedule%' AND endpoint LIKE ? ORDER BY id DESC",["%seasonId="+officialId+"%"]):{data:[]};const phaseSnapshots=officialId?await all(env.DB,"SELECT raw_json FROM raw_api_snapshots WHERE lower(endpoint) LIKE '%phase%' AND endpoint LIKE ? ORDER BY id DESC",["%seasonId="+officialId+"%"]):{data:[]};const phaseNames=new Map();const addPhase=(id,name)=>{const key=String(id??"").trim(),value=String(name??"").trim();if(key&&value&&!phaseNames.has(key))phaseNames.set(key,value)};for(const snap of phaseSnapshots.data){try{const visit=(v,depth=0)=>{if(depth>8||v==null||typeof v!=="object")return;if(Array.isArray(v)){for(const x of v)visit(x,depth+1);return}const id=v.phaseId??v.phase_id??v.id??v.value,name=v.phaseName??v.phase_name??v.name??v.label??v.text;addPhase(id,name);for(const x of Object.values(v))if(x&&typeof x==="object")visit(x,depth+1)};visit(JSON.parse(snap.raw_json||"null"))}catch{}}const phaseTasks=await all(env.DB,"SELECT cursor_json FROM wcba_collection_tasks WHERE season_id=? AND task_type IN ('season_phase','schedules') ORDER BY updated_at DESC LIMIT 30",[season]);for(const taskRow of phaseTasks.data){try{const cursor=JSON.parse(taskRow.cursor_json||"{}");const visit=(v,depth=0)=>{if(depth>8||v==null||typeof v!=="object")return;if(Array.isArray(v)){for(const x of v)visit(x,depth+1);return}if(v.phase_id!==undefined||v.phaseId!==undefined)addPhase(v.phase_id??v.phaseId,v.phase_name??v.phaseName??v.name);for(const x of Object.values(v))if(x&&typeof x==="object")visit(x,depth+1)};visit(cursor)}catch{}}const roundNames=new Map();for(const snap of roundSnapshots.data){try{for(const [id,name] of extractScheduleRoundNames(JSON.parse(snap.raw_json||"null")))if(!roundNames.has(id))roundNames.set(id,name)}catch{}}const teamRows=await all(env.DB,"SELECT id,official_team_id,name,logo_key FROM teams");const teamByOfficialId=new Map(teamRows.data.filter(x=>x.official_team_id).map(x=>[String(x.official_team_id),x]));const teamByNormalizedName=new Map(teamRows.data.map(x=>[normName(x.name),x]));const teamStandings=await all(env.DB,"SELECT t.name,t.official_team_id,s.stats_json,s.phase_id FROM team_standings s JOIN teams t ON t.id=s.team_id WHERE s.season_id=?",[season]);for(const item of teamStandings.data){try{const stats=JSON.parse(item.stats_json||"{}");const phaseParts=String(item.phase_id||"").split(":");const keyId=phaseParts[0]==="phase"?phaseParts[1]:null;let keyStage="";if(keyId&&phaseParts[2]==="stage")keyStage=decodeURIComponent(phaseParts[3]||"");const officialId=stats.official_phase_id??stats.source?.phaseId??keyId;const name=stats.phase_name??stats.source?.phaseName??(stats.official_phase_name?String(stats.official_phase_name).replace(/\\s*[AB]\\s*组\\s*$/i,"").trim():keyStage);if(officialId!==undefined&&name&&!phaseNames.has(String(officialId)))phaseNames.set(String(officialId),String(name))}catch{}}const teamGroupsByName=new Map(),teamGroupsByOfficialId=new Map();for(const item of teamStandings.data){let stats={};try{stats=JSON.parse(item.stats_json||"{}")}catch{}const source=stats.source&&typeof stats.source==="object"?stats.source:{};const phaseParts=String(item.phase_id||"").split(":");const keyGroup=phaseParts[4]==="group"?decodeURIComponent(phaseParts.slice(5).join(":")):"";const labels=[stats.official_group_name,stats.group_name,source.groupName,keyGroup].filter(Boolean);for(const label of labels){const match=String(label).match(/(?:^|[^A-Z])([AB])\s*组/i);if(match){const group=match[1].toUpperCase()+"组",name=normName(item.name),officialId=String(item.official_team_id||"");if(!teamGroupsByName.has(name))teamGroupsByName.set(name,new Set());teamGroupsByName.get(name).add(group);if(officialId){if(!teamGroupsByOfficialId.has(officialId))teamGroupsByOfficialId.set(officialId,new Set());teamGroupsByOfficialId.get(officialId).add(group)}break}}}const uniqueGroupMap=map=>new Map([...map].filter(([,groups])=>groups.size===1).map(([key,groups])=>[key,[...groups][0]]));const teamGroupByName=uniqueGroupMap(teamGroupsByName),teamGroupByOfficialId=uniqueGroupMap(teamGroupsByOfficialId);const games=[],seen=new Map(),groupByMatch=new Map(),filterTeam=teamId>0?await first(env.DB,"SELECT id,official_team_id,name FROM teams WHERE id=?",[teamId]):null;for(const snap of snapshots.data){let payload;try{payload=JSON.parse(snap.raw_json||"null")}catch{continue}let params={};try{params=JSON.parse(snap.request_params||"{}")}catch{}for(const game of extractScheduleSnapshotRows(payload)){const officialMatchId=String(game.gameId??game.matchId??game.id??"");if(!officialMatchId)continue;const scopedPhaseId=params.phaseId??game.phaseId??null;const priorIndex=seen.get(officialMatchId);if(priorIndex!==undefined){const prior=games[priorIndex];if(prior?.phase_id||!scopedPhaseId)continue;}const date=pickMatchDate(game,game._scheduleDate??null);const homeId=String(game.homeTeamId??game.hostTeamId??game.teamAId??game.homeId??"");const awayId=String(game.awayTeamId??game.guestTeamId??game.teamBId??game.awayId??"");const homeName=game.homeTeamName??game.hostTeamName??game.teamAName??game.homeName??game.homeAbbr??null;const awayName=game.awayTeamName??game.guestTeamName??game.teamBName??game.awayName??game.awayAbbr??null;const home=teamByOfficialId.get(homeId)||teamByNormalizedName.get(normName(homeName))|| (homeName?{name:homeName}:null);const away=teamByOfficialId.get(awayId)||teamByNormalizedName.get(normName(awayName))|| (awayName?{name:awayName}:null);const roundId=game.roundId??params.roundId??null;const rawRound=game.roundName??game.roundLabel??(roundId===null?null:roundNames.get(String(roundId)))??null;const round=rawRound;const officialGroupValues=[game.groupName,game.group_name,game.groupLabel,game.teamGroupName].filter(Boolean);const officialGroup=officialGroupValues.map(value=>String(value).match(/(?:^|[^A-Z])([AB])\s*组/i)).find(Boolean);const homeGroup=teamGroupByOfficialId.get(homeId)||teamGroupByName.get(normName(home?.name??homeName??""))||null;const awayGroup=teamGroupByOfficialId.get(awayId)||teamGroupByName.get(normName(away?.name??awayName??""))||null;const teamGroup=homeGroup&&awayGroup?(homeGroup===awayGroup?homeGroup:null):(homeGroup||awayGroup);const groupName=officialGroup?officialGroup[1].toUpperCase()+"组":teamGroup;const row={id:null,official_match_id:game.matchId??game.id??null,official_game_id:game.gameId??null,match_date:date,group_name:groupName===null?null:String(groupName),round_label:round===null?null:String(round),round_id:roundId,phase_id:scopedPhaseId,phase_name:phaseNames.get(String(scopedPhaseId??""))||null,status:game.status??game.matchStatus??null,home_score:game.homeScore??game.hostScore??null,away_score:game.awayScore??game.guestScore??null,home_team_id:home?.id??null,away_team_id:away?.id??null,home_official_team_id:homeId||null,away_official_team_id:awayId||null,home_team:home?.name??homeName??"待定",home_logo:home?.logo_key??null,away_team:away?.name??awayName??"待定",away_logo:away?.logo_key??null,venue:game.venue??game.stadium??null};if(d&&String(date||"").slice(0,10)!==d)continue;if(teamId>0){const selectedOfficialId=String(filterTeam?.official_team_id||"");const selectedName=normName(filterTeam?.name);const matchesHome=(selectedOfficialId&&homeId===selectedOfficialId)||(home?.id&&home.id===filterTeam?.id)||(!homeId&&normName(homeName)===selectedName);const matchesAway=(selectedOfficialId&&awayId===selectedOfficialId)||(away?.id&&away.id===filterTeam?.id)||(!awayId&&normName(awayName)===selectedName);if(!filterTeam||(!matchesHome&&!matchesAway))continue;}if(priorIndex!==undefined){games[priorIndex]=row}else{seen.set(officialMatchId,games.length);games.push(row)}if(row.group_name)groupByMatch.set(officialMatchId,row.group_name)}}const officialById=new Map(games.map(game=>[String(game.official_game_id||game.official_match_id||""),game]));const merged=stored.data.map(row=>{const official=officialById.get(String(row.official_game_id||row.official_match_id||""));return {...row,match_date:(official?.match_date&&/\\d{1,2}:\\d{2}/.test(String(official.match_date)))?official.match_date:((row.match_date&&/\\d{1,2}:\\d{2}/.test(String(row.match_date)))?row.match_date:(official?.match_date||row.match_date)),round_label:official?.round_label||row.round_label,round_id:official?.round_id??row.round_id,phase_id:official?.phase_id||row.phase_id,phase_name:official?.phase_name||phaseNames.get(String(official?.phase_id||row.phase_id||""))||null,group_name:official?.group_name||groupByMatch.get(String(row.official_game_id||row.official_match_id||""))||(String(row.group_name||"").match(/(?:^|[^A-Z])([AB])\s*组/i)?.[1]?.toUpperCase()+"组")||null}});for(const game of games){const id=String(game.official_game_id||game.official_match_id||"");if(!id||!storedIds.has(id)){merged.push(game);if(id)storedIds.add(id)}}const dateFiltered=d?merged.filter(row=>String(row.match_date||"").slice(0,10)===d):merged;dateFiltered.sort((a,b)=>String(a.match_date||"").localeCompare(String(b.match_date||"")));const limit=Math.min(500,Math.max(1,Number(u.searchParams.get("limit")||500)));r=json({data:dateFiltered.slice(0,limit),count:dateFiltered.length,source:stored.count?"matches+official_schedule_snapshots":"official_schedule_snapshots"})}}}
  else if(u.pathname==="/api/phases"){const season=sid(u);if(u.searchParams.get("kind")==="team")r=json(await all(env.DB,"SELECT DISTINCT phase_id,stats_json FROM team_standings WHERE season_id=? AND phase_id IS NOT NULL ORDER BY phase_id",[season]));else r=json(await all(env.DB,"SELECT phase_id FROM team_standings WHERE season_id=? AND phase_id IS NOT NULL UNION SELECT phase_id FROM player_rankings WHERE season_id=? AND phase_id IS NOT NULL UNION SELECT phase_id FROM player_season_stats WHERE season_id=? AND phase_id IS NOT NULL ORDER BY phase_id",[season,season,season]))}
  else if(u.pathname==="/api/standings"){const season=sid(u),phase=str(u.searchParams.get("phaseId"),80);let q="SELECT s.rank,t.id team_id,t.name team,t.logo_key,s.wins,s.losses,s.stats_json,s.phase_id FROM team_standings s JOIN teams t ON t.id=s.team_id WHERE s.season_id=?";const args=[season];if(phase){q+=" AND s.phase_id=?";args.push(phase)}else{q+=" AND (s.phase_id NOT LIKE 'round:%' OR NOT EXISTS(SELECT 1 FROM team_standings phase_rows WHERE phase_rows.season_id=s.season_id AND phase_rows.phase_id LIKE 'phase:%'))"}const official=await all(env.DB,q+" ORDER BY s.phase_id,s.rank",args);if(official.count){r=json(official)}else{let matchFilter="m.season_id=? AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL",matchArgs=[season];if(phase){if(phase.startsWith("round:")){matchFilter+=" AND m.round_id=?";matchArgs.push(phase.slice(6))}else{matchFilter+=" AND m.phase_id=?";matchArgs.push(phase)}}const derived=await all(env.DB,"SELECT t.id team_id,t.name team,t.logo_key,SUM(x.won) wins,SUM(x.lost) losses,COUNT(*) played FROM (SELECT home_team_id team_id,CASE WHEN home_score>away_score THEN 1 ELSE 0 END won,CASE WHEN home_score<away_score THEN 1 ELSE 0 END lost FROM matches m WHERE "+matchFilter+" UNION ALL SELECT away_team_id team_id,CASE WHEN away_score>home_score THEN 1 ELSE 0 END won,CASE WHEN away_score<home_score THEN 1 ELSE 0 END lost FROM matches m WHERE "+matchFilter+") x JOIN teams t ON t.id=x.team_id GROUP BY t.id,t.name,t.logo_key ORDER BY wins DESC,CAST(wins AS REAL)/NULLIF(played,0) DESC,team",[...matchArgs,...matchArgs]);const rows=derived.data.map((x,i)=>({...x,rank:i+1,phase_id:phase||"derived:matches",stats_json:JSON.stringify({played:x.played,win_pct:x.played?Math.round(1000*x.wins/x.played)/10+"%":null,source:"由已入库比赛比分计算"})}));r=json({data:rows,count:rows.length,source:"match_results"})}}
   else if(u.pathname==="/api/players"){
    const q=(u.searchParams.get("q")||"").trim().slice(0,80),season=sid(u),teamId=Number(u.searchParams.get("teamId")||0),position=str(u.searchParams.get("position"),20),sort=str(u.searchParams.get("sort"),30),limit=Math.min(9999,Math.max(1,Number(u.searchParams.get("limit")||10))),offset=Math.min(999999,Math.max(0,Number(u.searchParams.get("offset")||0)));
    const conditions=["(?='' OR p.name LIKE ? OR COALESCE(p.name_zh,'') LIKE ? OR COALESCE(p.name_latin,'') LIKE ?)"],filterArgs=[q,"%"+q+"%","%"+q+"%","%"+q+"%"];
    if(season>0){conditions.push("(EXISTS(SELECT 1 FROM player_team_seasons ptsf WHERE ptsf.player_id=p.id AND ptsf.season_id=?) OR EXISTS(SELECT 1 FROM player_season_stats psf WHERE psf.player_id=p.id AND psf.season_id=?))");filterArgs.push(season,season)}
    if(teamId>0){conditions.push("(EXISTS(SELECT 1 FROM player_team_seasons ptsf WHERE ptsf.player_id=p.id AND ptsf.season_id=? AND ptsf.team_id=?) OR EXISTS(SELECT 1 FROM player_season_stats psf WHERE psf.player_id=p.id AND psf.season_id=? AND psf.team_id=?))");filterArgs.push(season,teamId,season,teamId)}
    if(position){conditions.push("(CASE WHEN UPPER(REPLACE(COALESCE(p.position,''),' ','')) IN ('PG','POINTGUARD') OR p.position IN ('组织后卫','控球后卫','控卫') THEN 'PG' WHEN UPPER(REPLACE(COALESCE(p.position,''),' ','')) IN ('SG','SHOOTINGGUARD') OR p.position IN ('得分后卫','分卫') THEN 'SG' WHEN UPPER(REPLACE(COALESCE(p.position,''),' ','')) IN ('SF','SMALLFORWARD') OR p.position='小前锋' THEN 'SF' WHEN UPPER(REPLACE(COALESCE(p.position,''),' ','')) IN ('PF','POWERFORWARD') OR p.position='大前锋' THEN 'PF' WHEN UPPER(REPLACE(COALESCE(p.position,''),' ','')) IN ('C','CENTER') OR p.position='中锋' THEN 'CENTER' ELSE '' END)=?");filterArgs.push(position)}
    const where=conditions.join(" AND "),countRow=await first(env.DB,"SELECT COUNT(DISTINCT p.id) total FROM players p JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba' WHERE "+where,filterArgs),totalCount=Number(countRow?.total||0);
    const orderMap={age_asc:"CASE WHEN p.birthday IS NULL OR p.birthday='' THEN 1 ELSE 0 END, p.birthday DESC",age_desc:"CASE WHEN p.birthday IS NULL OR p.birthday='' THEN 1 ELSE 0 END, p.birthday ASC",height_desc:"CASE WHEN p.height_cm IS NULL THEN 1 ELSE 0 END, p.height_cm DESC",height_asc:"CASE WHEN p.height_cm IS NULL THEN 1 ELSE 0 END, p.height_cm ASC",weight_desc:"CASE WHEN p.weight_kg IS NULL THEN 1 ELSE 0 END, p.weight_kg DESC",weight_asc:"CASE WHEN p.weight_kg IS NULL THEN 1 ELSE 0 END, p.weight_kg ASC"};
    const orderBy=orderMap[sort]||"COALESCE((SELECT MIN(r.rank) FROM player_rankings r WHERE r.player_id=p.id AND r.category='pts' AND r.season_id=CASE WHEN ?=-1 THEN (SELECT MAX(id) FROM seasons WHERE competition_id='56') ELSE ? END),999999),p.name",orderArgs=orderMap[sort]?[]:[season,season];
    const rows=await all(env.DB,"SELECT p.id,e.external_id official_player_id,p.name,p.name_zh,p.name_latin,p.nationality,COALESCE(pts.jersey_number,p.jersey_number) jersey_number,p.position,p.height_cm,p.weight_kg,p.birthday,p.photo_key,t.name team FROM players p JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba' LEFT JOIN player_team_seasons pts ON pts.player_id=p.id AND pts.season_id=? LEFT JOIN teams t ON t.id=COALESCE(pts.team_id,(SELECT ps.team_id FROM player_season_stats ps WHERE ps.player_id=p.id AND ps.season_id=? LIMIT 1),p.current_team_id) WHERE "+where+" ORDER BY "+orderBy+" LIMIT "+limit+" OFFSET "+offset,[season,season,...filterArgs,...orderArgs]);
    for(const p of rows.data){const isChinese=/中国|china|chinese/i.test(String(p.nationality||""))||(!p.nationality&&!!p.name_zh);p.name_latin=normalizeRomanizedName(p.name_latin||p.name_zh,isChinese);p.position=normalizePosition(p.position)||p.position}
    r=json({...rows,limit,offset,totalCount,hasMore:offset+rows.count<totalCount})
   }
  else if(u.pathname==="/api/rankings"){const season=sid(u),c=(u.searchParams.get("category")||"pts").slice(0,40),phase=str(u.searchParams.get("phaseId"),80),average=u.searchParams.get("average")==="1",requestedCountType=str(u.searchParams.get("countType"),1);const metricKeys=new Set(["pts","reb","ast","stl","blk","tov","fgm","fga","fgp","tpm","tpa","tpp","ftm","fta","ftp","min","games","gp","dd2","td3"]);if(!metricKeys.has(c)){r=json({data:[],count:0})}else{let q="SELECT r.rank,r.value,r.stats_json,r.phase_id,p.id player_id,e.external_id official_player_id,p.name,p.name_zh,p.photo_key,t.name team FROM player_rankings r JOIN players p ON p.id=r.player_id LEFT JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba' LEFT JOIN player_team_seasons pts ON pts.player_id=p.id AND pts.season_id=r.season_id LEFT JOIN teams t ON t.id=COALESCE(pts.team_id,(SELECT ps.team_id FROM player_season_stats ps WHERE ps.season_id=r.season_id AND ps.player_id=p.id LIMIT 1)) WHERE r.season_id=? AND r.category=?";const args=[season,c];if(phase){q+=" AND r.phase_id=?";args.push(phase)}const official=await all(env.DB,q+" ORDER BY r.rank LIMIT 100",args);if(official.count&&!average&&!requestedCountType){r=json(official)}else{let sql="SELECT ps.phase_id,ps.count_type,ps.stats_json,ps.player_id,ps.team_id,p.name,p.name_zh,p.photo_key,e.external_id official_player_id,t.name team,pts.team_id membership_team_id FROM player_season_stats ps JOIN players p ON p.id=ps.player_id LEFT JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba' LEFT JOIN player_team_seasons pts ON pts.player_id=ps.player_id AND pts.season_id=ps.season_id LEFT JOIN teams t ON t.id=COALESCE(pts.team_id,ps.team_id) WHERE ps.season_id=?";const statArgs=[season];if(phase){sql+=" AND ps.phase_id=?";statArgs.push(phase)}const sourceRows=await all(env.DB,sql+" ORDER BY ps.updated_at DESC",statArgs);const parsed=sourceRows.data.map(x=>{let raw={};try{raw=JSON.parse(x.stats_json||"{}")}catch{}const metrics=raw.metrics&&typeof raw.metrics==="object"?raw.metrics:{};const value=metrics[c];return {...x,metricValue:value===undefined||value===null||value===""?null:parseFloat(String(value).replace(/%$/,"")),sourceCountType:x.count_type,dataType:String(raw.dataType??"")}}).filter(x=>x.dataType==="1"&&Number.isFinite(x.metricValue));const preference=requestedCountType?["1:"+requestedCountType]:average?["1:1"]:["1:0","1:1","1:2"];const chosenType=preference.find(type=>parsed.some(x=>x.sourceCountType===type))||(!average&&!requestedCountType?parsed[0]?.sourceCountType:undefined);const chosen=parsed.filter(x=>x.sourceCountType===chosenType);const byPlayer=new Map();for(const x of chosen){const key=String(x.phase_id||"")+"|"+String(x.player_id);if(!byPlayer.has(key))byPlayer.set(key,x)}const rows=[...byPlayer.values()].sort((a,b)=>b.metricValue-a.metricValue||String(a.name||"").localeCompare(String(b.name||"")));const result=rows.slice(0,100).map((x,i)=>({rank:i+1,value:x.metricValue,stats_json:x.stats_json,phase_id:x.phase_id,player_id:x.player_id,official_player_id:x.official_player_id,name:x.name,name_zh:x.name_zh,photo_key:x.photo_key,team:x.team,source:"player_season_stats",source_count_type:x.sourceCountType}));r=json({data:result,count:result.length,source:"player_season_stats",source_count_type:chosenType||null})}}}
  else if(/^\/api\/matches\/(?:official\/)?[A-Za-z0-9_-]+$/.test(u.pathname)){const parts=u.pathname.split("/"),official=parts[3]==="official",key=String(parts[official?4:3]||"").trim();if(!key)return withCors(json({error:"Invalid match ID"},400),req,env);const requestedSeason=Number(u.searchParams.get("seasonId")||0);const matchSql="SELECT m.*,h.name home_team,h.logo_key home_logo,a.name away_team,a.logo_key away_logo FROM matches m LEFT JOIN teams h ON h.id=m.home_team_id LEFT JOIN teams a ON a.id=m.away_team_id WHERE "+(official?"(m.official_game_id=? OR m.official_match_id=?)":"m.id=?")+(official&&requestedSeason>0?" AND m.season_id=?":"")+" ORDER BY m.id DESC LIMIT 1";const matchArgs=official?[key,key]:[Number(key)];if(official&&requestedSeason>0)matchArgs.push(requestedSeason);const m=await first(env.DB,matchSql,matchArgs);if(!m)return withCors(json({error:"Not found"},404),req,env);const safeRows=async(sql,args)=>{try{return {...await all(env.DB,sql,args),error:false}}catch{return {data:[],count:0,error:true}}};const [p,t,players]=await Promise.all([safeRows("SELECT period,home_score,away_score FROM match_period_scores WHERE match_id=? ORDER BY period",[m.id]),safeRows("SELECT x.team_id,y.name team,x.stats_json FROM team_match_stats x LEFT JOIN teams y ON y.id=x.team_id WHERE x.match_id=?",[m.id]),safeRows("SELECT x.player_id,e.external_id official_player_id,p.name,p.name_zh,p.name_latin,p.photo_key,x.team_id,t.name team,x.stats_json,x.source_status FROM player_match_stats x JOIN players p ON p.id=x.player_id LEFT JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba' LEFT JOIN teams t ON t.id=x.team_id WHERE x.match_id=? ORDER BY t.name,p.name",[m.id])]);r=json({data:{...m,periods:p.data,team_stats:t.data,player_stats:players.data,player_stats_query_ok:!players.error}})}
  else if(u.pathname==="/api/player-game-leaders"){const seasonId=sid(u),metric=str(u.searchParams.get("metric")||"points",30),aliases={points:["points","pts"],rebounds:["rebound","rebounds","reb"],assists:["assists","ast"],steals:["steals","stl"],blocks:["blocks","blk"],turnovers:["turnover","turnovers","tov"],fouls:["fouls","foul","pf"]};const keys=aliases[metric];if(!keys){r=json({data:[],count:0,error:"Unsupported metric"}); }else{const rows=await all(env.DB,"SELECT x.player_id,e.external_id official_player_id,p.name,p.name_zh,x.team_id,t.name team,m.id match_id,m.match_date,x.stats_json FROM player_match_stats x JOIN matches m ON m.id=x.match_id JOIN players p ON p.id=x.player_id LEFT JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba' LEFT JOIN teams t ON t.id=x.team_id WHERE m.season_id=? ORDER BY m.match_date DESC LIMIT 12000",[seasonId]);const normalize=k=>String(k).toLowerCase().replace(/[^a-z0-9]/g,"");const accepted=new Set(keys.map(normalize)),groups=new Map();for(const row of rows.data){let raw={};try{raw=JSON.parse(row.stats_json||"{}")}catch{}const source=raw.metrics&&typeof raw.metrics==="object"?raw.metrics:raw;let value=null;for(const [key,v] of Object.entries(source||{})){if(!accepted.has(normalize(key)))continue;const n=typeof v==="number"?v:(typeof v==="string"&&/^[-+]?\\d+(?:\\.\\d+)?$/.test(v.trim())?Number(v):NaN);if(Number.isFinite(n)){value=n;break}}if(value===null)continue;const groupKey=String(row.player_id)+"|"+String(row.team_id||"");let item=groups.get(groupKey);if(!item){item={player_id:row.player_id,official_player_id:row.official_player_id,name:row.name_zh||row.name,team:row.team,games:0,total:0,singleGameMax:null,maxMatchId:null,maxDate:null};groups.set(groupKey,item)}item.games++;item.total+=value;if(item.singleGameMax===null||value>item.singleGameMax){item.singleGameMax=value;item.maxMatchId=row.match_id;item.maxDate=row.match_date}}const result=[...groups.values()].map(x=>({...x,perGame:x.games?Math.round(x.total/x.games*100)/100:null,total:Math.round(x.total*100)/100})).sort((a,b)=>b.perGame-a.perGame||String(a.name).localeCompare(String(b.name),"zh-CN"));r=json({data:result.slice(0,200),count:result.length,source:"player_match_stats",metric,seasonId,gameRows:rows.count})}}
  else if(/^\/api\/player-game-log\/\d+$/.test(u.pathname)){const externalId=u.pathname.split("/").pop(),seasonId=sid(u),limit=Math.min(200,Math.max(1,Number(u.searchParams.get("limit")||100))),offset=Math.min(10000,Math.max(0,Number(u.searchParams.get("offset")||0)));let q="SELECT m.id match_id,m.official_game_id,m.match_date,m.phase_id,m.round_label,m.venue,m.home_score,m.away_score,m.home_team_id,m.away_team_id,h.name home_team,a.name away_team,x.team_id,t.name team,x.stats_json,x.source_status FROM player_match_stats x JOIN matches m ON m.id=x.match_id LEFT JOIN teams t ON t.id=x.team_id LEFT JOIN teams h ON h.id=m.home_team_id LEFT JOIN teams a ON a.id=m.away_team_id WHERE x.player_id=(SELECT player_id FROM player_external_ids WHERE source='wcba' AND external_id=? LIMIT 1)";const args=[externalId];if(seasonId>0){q+=" AND m.season_id=?";args.push(seasonId)}const count=await first(env.DB,"SELECT COUNT(*) total FROM player_match_stats x JOIN matches m ON m.id=x.match_id WHERE x.player_id=(SELECT player_id FROM player_external_ids WHERE source='wcba' AND external_id=? LIMIT 1)"+(seasonId>0?" AND m.season_id=?":""),args);const rows=await all(env.DB,q+" ORDER BY m.match_date DESC,m.id DESC LIMIT "+limit+" OFFSET "+offset,args);r=json({data:rows.data,totalCount:Number(count?.total||0),limit,offset,source:"player_match_stats"})}
  else if(/^\/api\/team-game-log\/\d+$/.test(u.pathname)){const teamId=Number(u.pathname.split("/").pop()),seasonId=sid(u),limit=Math.min(200,Math.max(1,Number(u.searchParams.get("limit")||100))),offset=Math.min(10000,Math.max(0,Number(u.searchParams.get("offset")||0)));let q="SELECT m.id match_id,m.official_game_id,m.match_date,m.phase_id,m.round_label,m.venue,m.home_score,m.away_score,m.home_team_id,m.away_team_id,h.name home_team,a.name away_team,x.stats_json FROM team_match_stats x JOIN matches m ON m.id=x.match_id LEFT JOIN teams h ON h.id=m.home_team_id LEFT JOIN teams a ON a.id=m.away_team_id WHERE x.team_id=?";const args=[teamId];if(seasonId>0){q+=" AND m.season_id=?";args.push(seasonId)}const count=await first(env.DB,"SELECT COUNT(*) total FROM team_match_stats x JOIN matches m ON m.id=x.match_id WHERE x.team_id=?"+(seasonId>0?" AND m.season_id=?":""),args);const rows=await all(env.DB,q+" ORDER BY m.match_date DESC,m.id DESC LIMIT "+limit+" OFFSET "+offset,args);r=json({data:rows.data,totalCount:Number(count?.total||0),limit,offset,source:"team_match_stats"})}
  else if(/^\/api\/teams\/\d+$/.test(u.pathname)){const id=Number(u.pathname.split("/").pop()),t=await first(env.DB,"SELECT * FROM teams WHERE id=?",[id]);if(!t)return withCors(json({error:"Not found"},404),req,env);const seasonId=sid(u);const [s,k,roster]=await Promise.all([all(env.DB,"SELECT s.id,s.name FROM team_seasons ts JOIN seasons s ON s.id=ts.season_id WHERE ts.team_id=? ORDER BY s.start_date DESC",[id]),all(env.DB,"SELECT ts.season_id,sn.name season,ts.phase_id,ts.rank,ts.wins,ts.losses,ts.stats_json FROM team_standings ts JOIN seasons sn ON sn.id=ts.season_id WHERE ts.team_id=? ORDER BY ts.season_id DESC",[id]),seasonId>0?all(env.DB,"SELECT DISTINCT p.id,e.external_id official_player_id,p.name,p.name_zh,p.name_latin,COALESCE(pts.jersey_number,p.jersey_number) jersey_number,p.position,p.photo_key FROM player_team_seasons pts JOIN players p ON p.id=pts.player_id LEFT JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba' WHERE pts.team_id=? AND pts.season_id=? UNION ALL SELECT DISTINCT p.id,e.external_id official_player_id,p.name,p.name_zh,p.name_latin,p.jersey_number,p.position,p.photo_key FROM player_season_stats ps JOIN players p ON p.id=ps.player_id LEFT JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba' WHERE ps.team_id=? AND ps.season_id=? AND NOT EXISTS(SELECT 1 FROM player_team_seasons pts WHERE pts.player_id=ps.player_id AND pts.season_id=ps.season_id) ORDER BY name",[id,seasonId,id,seasonId]):all(env.DB,"SELECT p.id,e.external_id official_player_id,p.name,p.name_zh,p.name_latin,p.jersey_number,p.position,p.photo_key FROM players p LEFT JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba' WHERE p.current_team_id=? ORDER BY CAST(p.jersey_number AS INTEGER),p.name",[id])]);r=json({data:{...t,seasons:s.data,standings:k.data,roster:roster.data}})}
   else if(/^\/api\/players\/\d+$/.test(u.pathname)){const requestedId=u.pathname.split("/").pop(),seasonId=sid(u);const p=await first(env.DB,"SELECT p.*,e.external_id wcba_external_id,t.name current_team FROM players p JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba' LEFT JOIN teams t ON t.id=p.current_team_id WHERE e.external_id=?",[requestedId]);if(!p)return withCors(json({error:"Not found"},404),req,env);p.official_player_id=p.wcba_external_id;delete p.wcba_external_id;const isChinese=/中国|china|chinese/i.test(String(p.nationality||""))||(!p.nationality&&!!p.name_zh);p.name_latin=normalizeRomanizedName(p.name_latin||p.name_zh,isChinese);p.position=normalizePosition(p.position)||p.position;const [stats,membership]=await Promise.all([all(env.DB,"SELECT ps.season_id,x.name season,ps.team_id,t.name team,ps.phase_id,ps.count_type,ps.stats_json,COALESCE(pts.jersey_number,p.jersey_number) jersey_number FROM player_season_stats ps JOIN seasons x ON x.id=ps.season_id JOIN players p ON p.id=ps.player_id LEFT JOIN player_team_seasons pts ON pts.player_id=ps.player_id AND pts.season_id=ps.season_id LEFT JOIN teams t ON t.id=COALESCE(pts.team_id,ps.team_id) WHERE ps.player_id=? UNION ALL SELECT pts.season_id,x.name season,pts.team_id,t.name team,NULL phase_id,NULL count_type,NULL stats_json,COALESCE(pts.jersey_number,p.jersey_number) jersey_number FROM player_team_seasons pts JOIN seasons x ON x.id=pts.season_id JOIN players p ON p.id=pts.player_id LEFT JOIN teams t ON t.id=pts.team_id WHERE pts.player_id=? AND NOT EXISTS(SELECT 1 FROM player_season_stats ps WHERE ps.player_id=pts.player_id AND ps.season_id=pts.season_id) ORDER BY season_id DESC,phase_id",[p.id,p.id]),seasonId>0?first(env.DB,"SELECT team_id,team,jersey_number FROM (SELECT pts.team_id,t.name team,pts.jersey_number,1 priority FROM player_team_seasons pts LEFT JOIN teams t ON t.id=pts.team_id WHERE pts.player_id=? AND pts.season_id=? UNION ALL SELECT ps.team_id,t.name team,p.jersey_number,2 priority FROM player_season_stats ps JOIN players p ON p.id=ps.player_id LEFT JOIN teams t ON t.id=ps.team_id WHERE ps.player_id=? AND ps.season_id=?) ORDER BY priority LIMIT 1",[p.id,seasonId,p.id,seasonId]):Promise.resolve(null)]);if(membership){p.current_team_id=membership.team_id;p.current_team=membership.team;p.jersey_number=membership.jersey_number||p.jersey_number}r=json({data:{...p,season_stats:stats.data}})}
  else r=json({error:"Not found"},404);
  return withCors(await writePublicCache(req,r),req,env)
 }catch(e){return withCors(json({error:"Request failed",message:str(e.message,300)},400),req,env)}
}};
