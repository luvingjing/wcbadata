import { WCBA_ENDPOINTS, probeWcbaEndpoint } from "./wcba-source.js";
import { collectWcbaSeason, collectWcbaPlayerBatch, collectWcbaMatchStep, backfillWcbaPlayerProfiles } from "./wcba-collector.js";
import { normalizeRomanizedName } from "./name-normalizer.js";
import { normalizePosition } from "./position-normalizer.js";
// WCBA Stats API and protected ingestion endpoint.
const json=(data,status=200,headers={})=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...headers}});
const cors=(req,env)=>{const h=new Headers({"access-control-allow-methods":"GET,HEAD,POST,OPTIONS","access-control-allow-headers":"Content-Type,Authorization","access-control-max-age":"86400","vary":"Origin"});const o=req.headers.get("Origin");const allowed=env.ALLOWED_ORIGIN||"";if(o&&(/^https:\/\/[a-z0-9-]+\.pages\.dev$/i.test(o)||o===allowed))h.set("access-control-allow-origin",o);return h};
const withCors=(r,req,env)=>{const h=new Headers(r.headers);for(const [k,v] of cors(req,env))h.set(k,v);return new Response(r.body,{status:r.status,headers:h})};
const all=async(db,sql,args=[])=>{const s=db.prepare(sql);const r=args.length?await s.bind(...args).all():await s.all();return {data:r.results||[],count:r.results?.length||0}};
const first=(db,sql,args=[])=>db.prepare(sql).bind(...args).first();
const sid=u=>{const n=Number(u.searchParams.get("seasonId"));return Number.isSafeInteger(n)&&n>0?n:-1};
const str=(v,max=200)=>typeof v==="string"?v.trim().slice(0,max):"";
const arr=(v)=>Array.isArray(v)?v:[];
const safeJson=v=>JSON.stringify(v??{});
const playerPhotoName=(zh,latin)=>{const base=str(zh,120),raw=str(latin,120),suffix=raw.replace(/[^a-zA-Z -]/g,"").trim().replace(/\s+/g,"-");return ((base.toLowerCase()===raw.toLowerCase()?suffix:base+(suffix?"-"+suffix:""))).replace(/-+$/,"").replace(/[\\/?%*:|"<>]/g,"")};

const normName=v=>str(v,120).toLowerCase().replace(/[\s·•.\-']/g,"");

const cookieValue=(req,name)=>{const raw=req.headers.get("Cookie")||"";for(const part of raw.split(";")){const i=part.indexOf("=");if(i>0&&part.slice(0,i).trim()===name)return decodeURIComponent(part.slice(i+1).trim())}return ""};
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
const sha256=async value=>hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));
const passwordHash=async(password,salt,iterations=100000)=>{const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);return hex(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:new Uint8Array(salt.match(/../g).map(x=>parseInt(x,16))),iterations},key,256))};
const randomHex=(n=32)=>hex(crypto.getRandomValues(new Uint8Array(n)));
const sessionCookie=(token,maxAge)=>"wcba_admin_session="+encodeURIComponent(token)+"; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age="+maxAge;
const sameOrigin=req=>{const origin=req.headers.get("Origin");return !origin||origin===new URL(req.url).origin};
const sessionAdmin=async(req,env)=>{const token=cookieValue(req,"wcba_admin_session");if(!token)return false;const row=await first(env.DB,"SELECT u.id FROM admin_sessions s JOIN admin_users u ON u.id=s.admin_user_id WHERE s.token_hash=? AND s.expires_at>? AND u.is_active=1",[await sha256(token),new Date().toISOString()]);return !!row};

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
 for(const [i,x] of arr(p.matches).entries())if(!str(x.official_match_id)||!str(x.home_official_team_id)||!str(x.away_official_team_id))throw new Error("matches["+i+"] 缺少比赛 ID 或主客队官方 ID");
}
async function buildImportStatements(db,p){
 const season=p.season, competitionId=str(season.competition_id).toLowerCase()==="wcba"?"56":str(season.competition_id), stmts=[];
 const add=(sql,...args)=>{if(stmts.length>=10000)throw new Error("单次导入 SQL 操作超过 10000 条，请按赛季阶段拆分");stmts.push(db.prepare(sql).bind(...args))};
 add("INSERT INTO seasons(name,competition_id,official_season_id,start_date,end_date,is_current) VALUES(?,?,?,?,?,?) ON CONFLICT(competition_id,official_season_id) DO UPDATE SET name=excluded.name,start_date=excluded.start_date,end_date=excluded.end_date,is_current=excluded.is_current",str(season.name),competitionId,str(season.official_season_id),str(season.start_date)||null,str(season.end_date)||null,season.is_current?1:0);
 const seasonId="(SELECT id FROM seasons WHERE competition_id=? AND official_season_id=?)";
 const sargs=[competitionId,str(season.official_season_id)];
 for(const t of arr(p.teams)){add("INSERT INTO teams(official_team_id,name,short_name,city,logo_key) VALUES(?,?,?,?,?) ON CONFLICT(official_team_id) DO UPDATE SET name=excluded.name,short_name=excluded.short_name,city=excluded.city,logo_key=excluded.logo_key",str(t.official_team_id),str(t.name),str(t.short_name)||null,str(t.city)||null,"assets/images/teams/"+str(t.name)+".webp");add("INSERT OR IGNORE INTO team_seasons(season_id,team_id) VALUES("+seasonId+",(SELECT id FROM teams WHERE official_team_id=?))",...sargs,str(t.official_team_id))}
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
    const rawName=str(p1.name),zh=str(p1.name_zh)||(/[\u3400-\u9fff]/.test(rawName)?rawName:"");
    const latinRaw=str(p1.name_latin),isChinesePlayer=/中国|china|chinese/i.test(str(p1.nationality))||(!str(p1.nationality)&&!!zh),latin=normalizeRomanizedName(latinRaw,isChinesePlayer),display=zh||latin||rawName,pos=normalizePosition(p1.position);
    await db.prepare("INSERT INTO players(official_player_id,name,name_zh,name_latin,profile_status,jersey_number,position,height_cm,weight_kg,birthday,nationality,photo_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(official_player_id) DO NOTHING")
     .bind(externalId,display,zh||null,latin||null,latin?"complete":"incomplete",str(p1.jersey_number)||null,pos,Number.isFinite(p1.height_cm)?p1.height_cm:null,Number.isFinite(p1.weight_kg)?p1.weight_kg:null,str(p1.birthday)||null,str(p1.nationality)||null,"assets/images/players/"+(playerPhotoName(display,latin)||display)+".webp").run();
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
  const rawName=str(p1.name),zh=str(p1.name_zh)||(/[\u3400-\u9fff]/.test(rawName)?rawName:""),latinRaw=str(p1.name_latin),isChinesePlayer=/中国|china|chinese/i.test(str(p1.nationality))||(!str(p1.nationality)&&!!zh),latin=normalizeRomanizedName(latinRaw,isChinesePlayer),pos=normalizePosition(p1.position);
  await db.prepare("UPDATE players SET name=COALESCE(?,name),name_zh=COALESCE(?,name_zh),name_latin=COALESCE(?,name_latin),profile_status=CASE WHEN COALESCE(?,name_latin,'')<>'' THEN 'complete' ELSE profile_status END,jersey_number=COALESCE(?,jersey_number),position=COALESCE(?,position),height_cm=COALESCE(?,height_cm),weight_kg=COALESCE(?,weight_kg),birthday=COALESCE(?,birthday),nationality=COALESCE(?,nationality),photo_key=COALESCE(photo_key,?),updated_at=CURRENT_TIMESTAMP WHERE id=?")
   .bind(zh||latin||null,zh||null,latin||null,latin||null,str(p1.jersey_number)||null,pos,Number.isFinite(p1.height_cm)?p1.height_cm:null,Number.isFinite(p1.weight_kg)?p1.weight_kg:null,str(p1.birthday)||null,str(p1.nationality)||null,"assets/images/players/"+(playerPhotoName(zh||rawName,latin)||zh||rawName)+".webp",playerId).run();
 }
 for(const m of arr(p.matches)){add("INSERT INTO matches(official_match_id,official_game_id,season_id,phase_id,round_id,match_date,status,home_team_id,away_team_id,home_score,away_score,venue,source_updated_at) VALUES(?,?,"+seasonId+",?,?,?,?,(SELECT id FROM teams WHERE official_team_id=?),(SELECT id FROM teams WHERE official_team_id=?),?,?,?,?) ON CONFLICT(official_match_id) DO UPDATE SET official_game_id=excluded.official_game_id,season_id=excluded.season_id,phase_id=excluded.phase_id,round_id=excluded.round_id,match_date=excluded.match_date,status=excluded.status,home_team_id=excluded.home_team_id,away_team_id=excluded.away_team_id,home_score=excluded.home_score,away_score=excluded.away_score,venue=excluded.venue,source_updated_at=excluded.source_updated_at,updated_at=CURRENT_TIMESTAMP",str(m.official_match_id),str(m.official_game_id)||null,...sargs,str(m.phase_id)||null,str(m.round_id)||null,str(m.match_date)||null,str(m.status)||null,str(m.home_official_team_id),str(m.away_official_team_id),Number.isFinite(m.home_score)?m.home_score:null,Number.isFinite(m.away_score)?m.away_score:null,str(m.venue)||null,str(m.source_updated_at)||null);
  for(const q of arr(m.periods))add("INSERT INTO match_period_scores(match_id,period,home_score,away_score) SELECT id,?,?,? FROM matches WHERE official_match_id=? ON CONFLICT(match_id,period) DO UPDATE SET home_score=excluded.home_score,away_score=excluded.away_score",str(q.period,20),Number.isFinite(q.home_score)?q.home_score:null,Number.isFinite(q.away_score)?q.away_score:null,str(m.official_match_id));
  for(const q of arr(m.team_stats))add("INSERT INTO team_match_stats(match_id,team_id,stats_json) SELECT m.id,t.id,? FROM matches m JOIN teams t ON t.official_team_id=? WHERE m.official_match_id=? ON CONFLICT(match_id,team_id) DO UPDATE SET stats_json=excluded.stats_json,updated_at=CURRENT_TIMESTAMP",safeJson(q.stats),str(q.official_team_id),str(m.official_match_id));
  for(const q of arr(m.player_stats)){const pid=playerIdMap.get(str(q.official_player_id));if(!pid)throw new Error("比赛球员统计缺少已解析球员："+str(q.official_player_id));add("INSERT INTO player_match_stats(match_id,player_id,team_id,stats_json,source_status) SELECT m.id,?,t.id,?,? FROM matches m LEFT JOIN teams t ON t.official_team_id=? WHERE m.official_match_id=? ON CONFLICT(match_id,player_id) DO UPDATE SET team_id=excluded.team_id,stats_json=excluded.stats_json,source_status=excluded.source_status,updated_at=CURRENT_TIMESTAMP",pid,safeJson(q.stats),str(q.source_status)||"verified",str(q.official_team_id)||"",str(m.official_match_id))}}
 for(const q of arr(p.player_season_stats)){const pid=playerIdMap.get(str(q.official_player_id));if(!pid)throw new Error("赛季球员统计缺少已解析球员："+str(q.official_player_id));add("INSERT INTO player_season_stats(season_id,player_id,team_id,phase_id,count_type,stats_json) VALUES("+seasonId+",?,(SELECT id FROM teams WHERE official_team_id=?),?,?,?) ON CONFLICT(season_id,player_id,phase_id,count_type) DO UPDATE SET team_id=excluded.team_id,stats_json=excluded.stats_json,updated_at=CURRENT_TIMESTAMP",...sargs,pid,str(q.official_team_id)||"",str(q.phase_id)||"",str(q.count_type)||"average",safeJson(q.stats))}
 for(const q of arr(p.standings))add("INSERT INTO team_standings(season_id,phase_id,team_id,rank,wins,losses,stats_json) SELECT "+seasonId+",?,id,?,?,?,? FROM teams WHERE official_team_id=? ON CONFLICT(season_id,phase_id,team_id) DO UPDATE SET rank=excluded.rank,wins=excluded.wins,losses=excluded.losses,stats_json=excluded.stats_json,updated_at=CURRENT_TIMESTAMP",...sargs,str(q.phase_id)||"",Number.isFinite(q.rank)?q.rank:null,Number.isFinite(q.wins)?q.wins:null,Number.isFinite(q.losses)?q.losses:null,safeJson(q.stats),str(q.official_team_id));
 for(const q of arr(p.rankings)){const pid=playerIdMap.get(str(q.official_player_id));if(!pid)throw new Error("球员排行榜缺少已解析球员："+str(q.official_player_id));add("INSERT INTO player_rankings(season_id,phase_id,category,player_id,rank,value,stats_json) VALUES("+seasonId+",?,?,?,?,?,?) ON CONFLICT(season_id,phase_id,category,player_id) DO UPDATE SET rank=excluded.rank,value=excluded.value,stats_json=excluded.stats_json,updated_at=CURRENT_TIMESTAMP",...sargs,str(q.phase_id)||"",str(q.category)||"unknown",pid,Number.isFinite(q.rank)?q.rank:null,Number.isFinite(q.value)?q.value:null,safeJson(q.stats))};
 return stmts;
}
export default {async fetch(req,env){
 const u=new URL(req.url);if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors(req,env)});
 try{
  if(u.pathname.startsWith("/api/auth/")){
   if(u.pathname==="/api/auth/status"&&req.method==="GET"){const row=await first(env.DB,"SELECT COUNT(*) count FROM admin_users");return withCors(json({setupRequired:!Number(row?.count||0)}),req,env)}
   if(!sameOrigin(req))return withCors(json({error:"请求来源校验失败"},403),req,env);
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
    const b=await req.json().catch(()=>({})),username=str(b.username,40),password=typeof b.password==="string"?b.password:"";
    const user=await first(env.DB,"SELECT * FROM admin_users WHERE username=? COLLATE NOCASE AND is_active=1",[username]);
    if(user){
     const lock=await first(env.DB,"SELECT locked_until,CASE WHEN locked_until>CURRENT_TIMESTAMP THEN 1 ELSE 0 END AS is_locked FROM admin_users WHERE id=?",[user.id]);
     if(Number(lock?.is_locked)===1)return withCors(json({error:"连续输错密码已达到 3 次，账户已锁定。请两小时后再试。",lockedUntil:lock.locked_until},429),req,env);
     if(lock?.locked_until){
      await env.DB.prepare("UPDATE admin_users SET failed_login_attempts=0,locked_until=NULL WHERE id=? AND locked_until<=CURRENT_TIMESTAMP").bind(user.id).run();
     }
    }
    const candidate=user?await passwordHash(password,user.password_salt,user.password_iterations):await passwordHash(password,"00000000000000000000000000000000");
    if(!user||candidate!==user.password_hash){
     if(user){
      await env.DB.prepare("UPDATE admin_users SET failed_login_attempts=CASE WHEN locked_until IS NOT NULL AND locked_until<=CURRENT_TIMESTAMP THEN 1 ELSE failed_login_attempts+1 END,locked_until=CASE WHEN (CASE WHEN locked_until IS NOT NULL AND locked_until<=CURRENT_TIMESTAMP THEN 1 ELSE failed_login_attempts+1 END)>=3 THEN datetime('now','+2 hours') ELSE NULL END WHERE id=?").bind(user.id).run();
      const state=await first(env.DB,"SELECT failed_login_attempts,locked_until,CASE WHEN locked_until>CURRENT_TIMESTAMP THEN 1 ELSE 0 END AS is_locked FROM admin_users WHERE id=?",[user.id]);
      if(Number(state?.is_locked)===1)return withCors(json({error:"密码连续错误 3 次，账户已锁定两小时，请稍后再试。",lockedUntil:state.locked_until},429),req,env);
     }
     return withCors(json({error:"用户名或密码不正确"},401),req,env);
    }
    const token=randomHex(32),expires=new Date(Date.now()+7*86400000).toISOString();
    await env.DB.prepare("INSERT INTO admin_sessions(admin_user_id,token_hash,expires_at) VALUES(?,?,?)").bind(user.id,await sha256(token),expires).run();
    await env.DB.prepare("UPDATE admin_users SET last_login_at=CURRENT_TIMESTAMP,failed_login_attempts=0,locked_until=NULL WHERE id=?").bind(user.id).run();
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
  if(u.pathname.startsWith("/api/admin/")){
   if(!await sessionAdmin(req,env))return withCors(json({error:"Unauthorized"},401),req,env);
   if(u.pathname==="/api/admin/players/suspects"&&req.method==="GET"){
    const rows=await all(env.DB,`SELECT r.id review_id,r.risk_level,r.match_reasons,r.status,
      a.id player_a_id,a.name player_a_name,a.name_zh player_a_name_zh,a.name_latin player_a_name_latin,a.birthday player_a_birthday,a.position player_a_position,a.nationality player_a_nationality,a.official_player_id player_a_official_id,
      b.id player_b_id,b.name player_b_name,b.name_zh player_b_name_zh,b.name_latin player_b_name_latin,b.birthday player_b_birthday,b.position player_b_position,b.nationality player_b_nationality,b.official_player_id player_b_official_id
      FROM player_identity_reviews r JOIN players a ON a.id=r.player_a_id JOIN players b ON b.id=r.player_b_id
      WHERE r.status='pending' ORDER BY CASE r.risk_level WHEN 'high' THEN 0 ELSE 1 END,r.id DESC LIMIT 300`);
    return withCors(json({data:rows.data}),req,env)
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
    await env.DB.prepare("UPDATE players SET name=?,name_zh=?,name_latin=?,birthday=?,position=?,profile_status='complete',photo_key=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(zh||latin,zh||null,latin,birthday,pos,"assets/images/players/"+playerPhotoName(zh||latin,latin)+".webp",id).run();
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
   if(u.pathname==="/api/admin/players/normalize-names"&&req.method==="POST"){
    const rows=await all(env.DB,"SELECT p.id,p.name,p.name_zh,p.name_latin,p.nationality FROM players p WHERE EXISTS(SELECT 1 FROM player_external_ids e WHERE e.player_id=p.id AND e.source='wcba') AND (COALESCE(p.name_latin,'')<>'' OR COALESCE(p.name_zh,'')<>'')");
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
   if(u.pathname==="/api/admin/wcba/collect"&&req.method==="POST"){
    const requestId=randomHex(8),startedAt=new Date().toISOString();
    let stage="读取采集请求";
    try {
     const body=await req.json().catch(()=>({}));
     if(body.season_id&&String(body.season_id)!=="2286")return withCors(json({error:"当前采集器仅开放 WCBA 2026-2027 赛季（seasonId=2286）",stage,requestId,startedAt},400),req,env);
     if(body.action==="latest") {
      const task=await first(env.DB,"SELECT id,run_id,next_offset,total_players,next_match_offset,total_matches,matches_completed,profiles_completed,profiles_upserted,statistics_completed,stats_rows_written,snapshots_saved,snapshots_reused,errors,status,last_error,initial_warning,lease_until,updated_at FROM wcba_collection_tasks WHERE status IN ('running','paused','matches') ORDER BY updated_at DESC LIMIT 1");
      return withCors(json({ok:true,task}),req,env)
     }
     if(body.task_id) {
      stage="执行可续接球员任务 "+str(body.task_id,80);
      const task=await first(env.DB,"SELECT * FROM wcba_collection_tasks WHERE id=?",[str(body.task_id,80)]);
      if(!task)return withCors(json({ok:false,error:"WCBA_TASK_NOT_FOUND",message:"采集任务不存在",requestId,startedAt,stage},404),req,env);
      if(body.action==="status") {
       return withCors(json({ok:true,task:{id:task.id,runId:task.run_id,nextOffset:task.next_offset,totalPlayers:task.total_players,nextMatchOffset:task.next_match_offset,totalMatches:task.total_matches,matchesCompleted:task.matches_completed,failedPlayers:task.failed_players,failedMatches:task.failed_matches,profilesCompleted:task.profiles_completed,profilesUpserted:task.profiles_upserted,statisticsCompleted:task.statistics_completed,statsRowsWritten:task.stats_rows_written,snapshotsSaved:task.snapshots_saved,snapshotsReused:task.snapshots_reused,errors:task.errors,status:task.status,lastError:task.last_error,initialWarning:task.initial_warning,leaseUntil:task.lease_until,updatedAt:task.updated_at}}),req,env)
      }
      if(!["step","resume","match_step"].includes(body.action))return withCors(json({ok:false,error:"WCBA_TASK_ACTION_INVALID",message:"不支持的采集任务操作",requestId,startedAt,stage},400),req,env);
      if(body.action==="match_step") {
       const now=Math.floor(Date.now()/1000),lease=now+120;
       const claimed=await env.DB.prepare("UPDATE wcba_collection_tasks SET lease_until=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('running','matches','paused') AND lease_until<? AND next_offset=? AND next_match_offset=? AND current_match_attempts=? AND next_offset>=total_players AND next_match_offset<total_matches").bind(lease,task.id,now,Number(task.next_offset),Number(task.next_match_offset),Number(task.current_match_attempts||0)).run();
       if(Number(claimed.meta?.changes||0)!==1)return withCors(json({ok:false,error:"WCBA_TASK_BUSY_OR_MATCHES_FINISHED",message:"球员阶段未完成、比赛阶段正在执行或已完成",requestId,startedAt,stage},409),req,env);
       try{
        const games=JSON.parse(task.schedule_games_json||"[]");
        const game=games[Number(task.next_match_offset)];
        const result=await collectWcbaMatchStep(env.DB,{game,phaseId:String(task.phase_id||""),snapshotSince:task.created_at});
        const attempts=Number(task.current_match_attempts||0)+(result.errors>0?1:0);
        const retryMatch=result.errors>0&&attempts<3;
        const next=retryMatch?Number(task.next_match_offset):Number(task.next_match_offset)+1;
        const status=next>=Number(task.total_matches)?"completed":"matches";
        await env.DB.prepare("UPDATE wcba_collection_tasks SET next_match_offset=?,current_match_attempts=?,failed_matches=failed_matches+?,matches_completed=matches_completed+?,snapshots_saved=snapshots_saved+?,snapshots_reused=snapshots_reused+?,errors=errors+?,status=?,lease_until=0,last_error=?,updated_at=CURRENT_TIMESTAMP,finished_at=CASE WHEN ?='completed' THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id=?")
         .bind(next,retryMatch?attempts:0,(result.errors>0&&!retryMatch)?1:0,retryMatch?0:1,result.snapshotsSaved,result.reused,result.errors,status,result.errors?(retryMatch?"比赛详情失败，准备重试（最多 3 次）":JSON.stringify(result.results).slice(0,1200)):null,status,task.id).run();
        if(status==="completed"){
         const summary=await first(env.DB,"SELECT run_id,initial_warning,failed_players,failed_matches FROM wcba_collection_tasks WHERE id=?",[task.id]);
         const runStatus=summary?.initial_warning||Number(summary?.failed_players||0)>0||Number(summary?.failed_matches||0)>0?"partial":"completed";
         await env.DB.prepare("UPDATE sync_runs SET status=?,finished_at=CURRENT_TIMESTAMP WHERE id=?").bind(runStatus,Number(summary.run_id)).run().catch(()=>{});
        }
        const latest=await first(env.DB,"SELECT next_offset,total_players,next_match_offset,total_matches,matches_completed,failed_players,failed_matches,profiles_completed,profiles_upserted,statistics_completed,stats_rows_written,snapshots_saved,snapshots_reused,errors,status,last_error,lease_until FROM wcba_collection_tasks WHERE id=?",[task.id]);
        return withCors(json({ok:true,task:latest,matchResult:result,requestId,startedAt,stage}),req,env)
       }catch(e){
        const leaseState=await first(env.DB,"SELECT lease_until FROM wcba_collection_tasks WHERE id=?",[task.id]).catch(()=>null);
        if(Number(leaseState?.lease_until||0)!==lease)throw e;
        const paused=e?.code==="WCBA_PAUSED",attempts=Number(task.current_match_attempts||0)+(paused?0:1),skip=!paused&&attempts>=3;
        const next=skip?Number(task.next_match_offset)+1:Number(task.next_match_offset);
        const status=paused?"paused":next>=Number(task.total_matches)?"completed":"matches";
        await env.DB.prepare("UPDATE wcba_collection_tasks SET next_match_offset=?,current_match_attempts=?,failed_matches=failed_matches+?,matches_completed=matches_completed+?,status=?,lease_until=0,last_error=?,updated_at=CURRENT_TIMESTAMP,finished_at=CASE WHEN ?='completed' THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id=?")
         .bind(next,skip?0:attempts,skip?1:0,skip?1:0,status,str(e?.message||e,1200),status,task.id).run().catch(()=>{});
        if(status==="completed"){
         const summary=await first(env.DB,"SELECT run_id,initial_warning,failed_players,failed_matches FROM wcba_collection_tasks WHERE id=?",[task.id]).catch(()=>null);
         if(summary){const runStatus=summary.initial_warning||Number(summary.failed_players||0)>0||Number(summary.failed_matches||0)>0?"partial":"completed";await env.DB.prepare("UPDATE sync_runs SET status=?,finished_at=CURRENT_TIMESTAMP WHERE id=?").bind(runStatus,Number(summary.run_id)).run().catch(()=>{});}
        }
        throw e;
       }
      }
      if(body.action==="resume") {
       await env.DB.prepare("UPDATE wcba_collection_tasks SET status='running',last_error=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('paused','running')").bind(task.id).run();
      }
      const now=Math.floor(Date.now()/1000),lease=now+120;
      const claimed=await env.DB.prepare("UPDATE wcba_collection_tasks SET lease_until=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='running' AND lease_until<? AND next_offset=? AND current_player_attempts=? AND next_offset<total_players").bind(lease,task.id,now,Number(task.next_offset),Number(task.current_player_attempts||0)).run();
      if(Number(claimed.meta?.changes||0)!==1)return withCors(json({ok:false,error:"WCBA_TASK_BUSY_OR_FINISHED",message:"任务正在执行、已完成或等待恢复；请稍后查询状态",requestId,startedAt,stage},409),req,env);
      try {
       const ids=JSON.parse(task.player_ids_json);
       const result=await collectWcbaPlayerBatch(env.DB,{playerIds:ids,offset:Number(task.next_offset),runId:Number(task.run_id),batchSize:1,phaseId:String(task.phase_id||""),deferRunFinalization:true,snapshotSince:task.created_at});
       const attempts=Number(task.current_player_attempts||0)+(result.errors>0?1:0);
       const retryPlayer=result.errors>0&&!result.requestsPaused&&attempts<3;
       const nextOffset=result.requestsPaused?Number(task.next_offset):retryPlayer?Number(task.next_offset):result.nextOffset;
       const nextStatus=result.requestsPaused?"paused":retryPlayer?"running":result.done?(Number(task.total_matches)>0?"matches":"completed"):"running";
       await env.DB.prepare("UPDATE wcba_collection_tasks SET next_offset=?,current_player_attempts=?,failed_players=failed_players+?,profiles_completed=profiles_completed+?,profiles_upserted=profiles_upserted+?,statistics_completed=statistics_completed+?,stats_rows_written=stats_rows_written+?,snapshots_saved=snapshots_saved+?,snapshots_reused=snapshots_reused+?,errors=errors+?,status=?,lease_until=0,last_error=?,updated_at=CURRENT_TIMESTAMP,finished_at=CASE WHEN ?='completed' THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id=?")
        .bind(nextOffset,retryPlayer?attempts:0,(result.errors>0&&!result.requestsPaused&&!retryPlayer)?1:0,retryPlayer||result.requestsPaused?0:result.profilesCompleted,retryPlayer||result.requestsPaused?0:result.profilesUpserted,retryPlayer||result.requestsPaused?0:result.statisticsCompleted,retryPlayer||result.requestsPaused?0:result.statsRowsWritten,result.snapshotsSaved,result.reused,result.errors,nextStatus,result.requestsPaused?"官方接口保护已触发，任务暂停":retryPlayer?"当前球员失败，准备重试（最多 3 次）":result.errors?JSON.stringify(result.results.filter(x=>!x.ok)).slice(0,1200):null,nextStatus,task.id).run();
       if(nextStatus==="completed"){
        const summary=await first(env.DB,"SELECT run_id,initial_warning,failed_players,failed_matches FROM wcba_collection_tasks WHERE id=?",[task.id]);
        const runStatus=summary?.initial_warning||Number(summary?.failed_players||0)>0||Number(summary?.failed_matches||0)>0?"partial":"completed";
        await env.DB.prepare("UPDATE sync_runs SET status=?,finished_at=CURRENT_TIMESTAMP WHERE id=?").bind(runStatus,Number(summary.run_id)).run().catch(()=>{});
       }
       const latest=await first(env.DB,"SELECT next_offset,total_players,next_match_offset,total_matches,matches_completed,profiles_completed,profiles_upserted,statistics_completed,stats_rows_written,snapshots_saved,snapshots_reused,errors,failed_players,status,last_error,lease_until FROM wcba_collection_tasks WHERE id=?",[task.id]);
       return withCors(json({ok:true,taskId:task.id,...result,task:latest,requestId,startedAt,stage}),req,env)
      } catch(e) {
       const leaseState=await first(env.DB,"SELECT lease_until FROM wcba_collection_tasks WHERE id=?",[task.id]).catch(()=>null);
       if(Number(leaseState?.lease_until||0)!==lease)throw e;
       const paused=e?.code==="WCBA_PAUSED",attempts=Number(task.current_player_attempts||0)+(paused?0:1),skip=!paused&&attempts>=3;
       const next=skip?Number(task.next_offset)+1:Number(task.next_offset);
       const status=paused?"paused":next>=Number(task.total_players)?(Number(task.total_matches)>0?"matches":"completed"):"running";
       await env.DB.prepare("UPDATE wcba_collection_tasks SET next_offset=?,current_player_attempts=?,failed_players=failed_players+?,status=?,lease_until=0,last_error=?,updated_at=CURRENT_TIMESTAMP,finished_at=CASE WHEN ?='completed' THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id=?")
        .bind(next,skip?0:attempts,skip?1:0,status,str(e?.message||e,1200),status,task.id).run().catch(()=>{});
       if(status==="completed"){
        const summary=await first(env.DB,"SELECT run_id,initial_warning,failed_players,failed_matches FROM wcba_collection_tasks WHERE id=?",[task.id]).catch(()=>null);
        if(summary){const runStatus=summary.initial_warning||Number(summary.failed_players||0)>0||Number(summary.failed_matches||0)>0?"partial":"completed";await env.DB.prepare("UPDATE sync_runs SET status=?,finished_at=CURRENT_TIMESTAMP WHERE id=?").bind(runStatus,Number(summary.run_id)).run().catch(()=>{});}
       }
       throw e;
      }
     }
     if(Array.isArray(body.player_ids)) {
      stage="兼容旧版球员详情批次 offset="+Number(body.offset||0);
      const result=await collectWcbaPlayerBatch(env.DB,{playerIds:body.player_ids,offset:Number(body.offset||0),runId:Number(body.run_id),batchSize:1,phaseId:String(body.phase_id||"")});
      return withCors(json({...result,requestId,startedAt,stage}),req,env)
     }
     const activeTask=await first(env.DB,"SELECT id,status,next_offset,total_players,next_match_offset,total_matches FROM wcba_collection_tasks WHERE status IN ('initializing','running','paused','matches') ORDER BY updated_at DESC LIMIT 1");
     if(activeTask)return withCors(json({ok:false,error:"WCBA_TASK_ALREADY_ACTIVE",message:"已有 WCBA 采集任务尚未结束，请先续采现有任务。",task:activeTask,requestId,startedAt},409),req,env);
     stage="采集赛季基础数据（赛段、赛程菜单、球员列表、球队排名）";
     const result=await collectWcbaSeason(env.DB,{deferMatchDetails:true});
     let taskId="";
     if((result.playerIds?.length||result.scheduleGames?.length)&&result.runId) {
      taskId=randomHex(12);
      try{
       await env.DB.prepare("INSERT INTO wcba_collection_tasks(id,run_id,season_id,phase_id,player_ids_json,schedule_games_json,total_players,total_matches,status,initial_warning) VALUES(?,?,?,?,?,?,?,?,?,?)")
        .bind(taskId,Number(result.runId),"2286",String(result.phaseId||""),JSON.stringify(result.playerIds||[]),JSON.stringify(result.scheduleGames||[]),(result.playerIds||[]).length,(result.scheduleGames||[]).length,"running",(result.status!=="running"||result.errors>0||!(result.scheduleGames||[]).length)?("基础采集状态="+result.status+"；失败接口="+result.errors+"；识别比赛="+(result.scheduleGames||[]).length+"；请核对初始化接口结果").slice(0,1200):null).run();
      }catch(insertError){
       const active=await first(env.DB,"SELECT id,status FROM wcba_collection_tasks WHERE status IN ('initializing','running','paused','matches') ORDER BY updated_at DESC LIMIT 1");
       if(active){
        await env.DB.prepare("UPDATE sync_runs SET status='partial',finished_at=CURRENT_TIMESTAMP,message='检测到并发采集任务，本次初始化结果未建立续采任务' WHERE id=?").bind(Number(result.runId)).run();
        return withCors(json({ok:false,error:"WCBA_TASK_ALREADY_ACTIVE",message:"另一项 WCBA 采集任务先行建立，请续采已有任务。",task:active,requestId,startedAt},409),req,env);
       }
       throw insertError;
      }
     }
     return withCors(json({ok:!!taskId,status:result.status,taskId,recordsDetected:result.recordsDetected,snapshotsSaved:result.snapshotsSaved,duplicates:result.duplicates,errors:result.errors,requestsPaused:result.requestsPaused,phaseId:result.phaseId,currentRound:result.currentRound,scheduleRoundsCollected:result.scheduleRoundsCollected,matchesFound:result.matchesFound,playerIdsCollected:result.playerIdsCollected,results:result.results,stage,requestId,startedAt}),req,env)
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
  if(u.pathname==="/api/health"){let ready=false;if(env.DB){const q=await all(env.DB,"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('seasons','teams','players','matches','player_season_stats','player_external_ids','player_identity_reviews','import_jobs','wcba_request_control','wcba_collection_tasks')");ready=q.count===10}r=json({ok:ready,service:"wcba-api",database:!!env.DB,migrationsReady:ready,adminConfigured:!!env.ADMIN_TOKEN,mediaStorage:"github-pages"},ready?200:503)}
  else if(u.pathname==="/api/seasons")r=json(await all(env.DB,"SELECT id,name,competition_id,official_season_id,start_date,end_date,is_current FROM (SELECT id,name,competition_id,official_season_id,start_date,end_date,is_current,ROW_NUMBER() OVER (PARTITION BY CASE WHEN competition_id IN ('wcba','56') THEN 'wcba:'||TRIM(REPLACE(name,'赛季',''))||':'||COALESCE(official_season_id,'') ELSE competition_id||':'||COALESCE(official_season_id,'') END ORDER BY CASE WHEN competition_id='56' THEN 0 ELSE 1 END,id ASC) AS season_rank FROM seasons) WHERE season_rank=1 ORDER BY COALESCE(start_date,'') DESC,id DESC"));
  else if(u.pathname==="/api/sync-status"){const s=sid(u);const [run,snaps]=await Promise.all([first(env.DB,"SELECT id,status,records_read,records_written,message,started_at,finished_at FROM sync_runs WHERE season_id=? ORDER BY id DESC LIMIT 1",[s]),first(env.DB,"SELECT COUNT(*) count FROM raw_api_snapshots WHERE endpoint LIKE '%/datahub/%'")]);r=json({data:{latestRun:run||null,snapshots:snaps?.count||0}})}
  else if(u.pathname==="/api/teams")r=json(await all(env.DB,"SELECT t.id,t.name,t.short_name,t.city,t.logo_key FROM teams t JOIN team_seasons ts ON ts.team_id=t.id WHERE ts.season_id=? ORDER BY t.name",[sid(u)]));
  else if(u.pathname==="/api/summary"){const s=sid(u);const [m,t,p,x]=await Promise.all([first(env.DB,"SELECT COUNT(*) count FROM matches WHERE season_id=?",[s]),first(env.DB,"SELECT COUNT(*) count FROM team_seasons WHERE season_id=?",[s]),first(env.DB,"SELECT COUNT(DISTINCT p.id) count FROM players p JOIN player_external_ids e ON e.player_id=p.id WHERE e.source='wcba'"),first(env.DB,"SELECT MAX(updated_at) updated_at FROM matches WHERE season_id=?",[s])]);r=json({data:{matches:m?.count||0,teams:t?.count||0,players:p?.count||0,updated_at:x?.updated_at||null}})}
  else if(u.pathname==="/api/schedule"){let q="SELECT m.id,m.match_date,m.round_label,m.status,m.home_score,m.away_score,h.name home_team,h.logo_key home_logo,a.name away_team,a.logo_key away_logo,m.venue FROM matches m LEFT JOIN teams h ON h.id=m.home_team_id LEFT JOIN teams a ON a.id=m.away_team_id WHERE m.season_id=?";const a=[sid(u)],d=u.searchParams.get("date"),t=u.searchParams.get("teamId");if(d){q+=" AND substr(m.match_date,1,10)=?";a.push(d)}if(t){q+=" AND (m.home_team_id=? OR m.away_team_id=?)";a.push(t,t)}r=json(await all(env.DB,q+" ORDER BY m.match_date DESC LIMIT 200",a))}
  else if(u.pathname==="/api/standings")r=json(await all(env.DB,"SELECT s.rank,t.id team_id,t.name team,t.logo_key,s.wins,s.losses,s.stats_json FROM team_standings s JOIN teams t ON t.id=s.team_id WHERE s.season_id=? ORDER BY s.rank",[sid(u)]));
   else if(u.pathname==="/api/players"){const q=(u.searchParams.get("q")||"").trim().slice(0,80),season=sid(u),limit=Math.min(100,Math.max(1,Number(u.searchParams.get("limit")||100)));const rows=await all(env.DB,"SELECT p.id,e.external_id official_player_id,p.name,p.name_zh,p.name_latin,p.nationality,p.jersey_number,p.position,p.photo_key,t.name team FROM players p JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba' LEFT JOIN teams t ON t.id=p.current_team_id WHERE (?='' OR p.name LIKE ? OR COALESCE(p.name_zh,'') LIKE ? OR COALESCE(p.name_latin,'') LIKE ?) ORDER BY COALESCE((SELECT MIN(r.rank) FROM player_rankings r WHERE r.player_id=p.id AND r.category='pts' AND r.season_id=CASE WHEN ?=-1 THEN (SELECT MAX(id) FROM seasons WHERE competition_id='56') ELSE ? END),999999),p.name LIMIT "+limit,[q,"%"+q+"%","%"+q+"%","%"+q+"%",season,season]);for(const p of rows.data){const isChinese=/中国|china|chinese/i.test(String(p.nationality||""))||(!p.nationality&&!!p.name_zh);p.name_latin=normalizeRomanizedName(p.name_latin||p.name_zh,isChinese);p.position=normalizePosition(p.position)||p.position}r=json(rows)}
  else if(u.pathname==="/api/rankings"){const c=(u.searchParams.get("category")||"pts").slice(0,40);r=json(await all(env.DB,"SELECT r.rank,r.value,r.stats_json,p.id player_id,p.name,p.photo_key,t.name team FROM player_rankings r JOIN players p ON p.id=r.player_id LEFT JOIN teams t ON t.id=(SELECT ps.team_id FROM player_season_stats ps WHERE ps.season_id=r.season_id AND ps.player_id=p.id LIMIT 1) WHERE r.season_id=? AND r.category=? ORDER BY r.rank LIMIT 100",[sid(u),c]))}
  else if(/^\/api\/matches\/\d+$/.test(u.pathname)){const id=Number(u.pathname.split("/").pop()),m=await first(env.DB,"SELECT m.*,h.name home_team,h.logo_key home_logo,a.name away_team,a.logo_key away_logo FROM matches m LEFT JOIN teams h ON h.id=m.home_team_id LEFT JOIN teams a ON a.id=m.away_team_id WHERE m.id=?",[id]);if(!m)return withCors(json({error:"Not found"},404),req,env);const [p,t]=await Promise.all([all(env.DB,"SELECT period,home_score,away_score FROM match_period_scores WHERE match_id=? ORDER BY period",[id]),all(env.DB,"SELECT x.team_id,y.name team,x.stats_json FROM team_match_stats x LEFT JOIN teams y ON y.id=x.team_id WHERE x.match_id=?",[id])]);r=json({data:{...m,periods:p.data,team_stats:t.data}})}
  else if(/^\/api\/teams\/\d+$/.test(u.pathname)){const id=Number(u.pathname.split("/").pop()),t=await first(env.DB,"SELECT * FROM teams WHERE id=?",[id]);if(!t)return withCors(json({error:"Not found"},404),req,env);const [s,k]=await Promise.all([all(env.DB,"SELECT s.id,s.name FROM team_seasons ts JOIN seasons s ON s.id=ts.season_id WHERE ts.team_id=? ORDER BY s.start_date DESC",[id]),all(env.DB,"SELECT season_id,phase_id,rank,wins,losses,stats_json FROM team_standings WHERE team_id=? ORDER BY season_id DESC",[id])]);r=json({data:{...t,seasons:s.data,standings:k.data}})}
   else if(/^\/api\/players\/\d+$/.test(u.pathname)){const requestedId=u.pathname.split("/").pop();const p=await first(env.DB,"SELECT p.*,e.external_id wcba_external_id,t.name current_team FROM players p JOIN player_external_ids e ON e.player_id=p.id AND e.source='wcba' LEFT JOIN teams t ON t.id=p.current_team_id WHERE e.external_id=?",[requestedId]);if(!p)return withCors(json({error:"Not found"},404),req,env);p.official_player_id=p.wcba_external_id;delete p.wcba_external_id;const isChinese=/中国|china|chinese/i.test(String(p.nationality||""))||(!p.nationality&&!!p.name_zh);p.name_latin=normalizeRomanizedName(p.name_latin||p.name_zh,isChinese);p.position=normalizePosition(p.position)||p.position;const s=await all(env.DB,"SELECT ps.season_id,x.name season,ps.team_id,t.name team,ps.phase_id,ps.count_type,ps.stats_json FROM player_season_stats ps JOIN seasons x ON x.id=ps.season_id LEFT JOIN teams t ON t.id=ps.team_id WHERE ps.player_id=? ORDER BY x.start_date DESC",[p.id]);r=json({data:{...p,season_stats:s.data}})}
  else r=json({error:"Not found"},404);
  return withCors(r,req,env)
 }catch(e){return withCors(json({error:"Request failed",message:str(e.message,300)},400),req,env)}
}};
