(()=>{
const $=id=>document.getElementById(id),esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const api=async path=>{const r=await fetch(path,{headers:{Accept:"application/json"}});if(!r.ok)throw new Error("API "+r.status);return r.json()};
const labels={pts:"得分",reb:"篮板",ast:"助攻",stl:"抢断",blk:"盖帽",tpm:"三分命中",fgp:"投篮命中率",tpp:"三分命中率",t:"技犯",u:"恶犯",d:"夺权",tud:"特殊犯规合计"};
let seasons=[],activeSeason="",historyToken=0,advancedToken=0;
const metric=()=>$("metricSelect").value,count=()=>$("countSelect").value;
const fmt=v=>v===null||v===undefined||v===""?"—":(/%$/.test(String(v))?String(v):Number.isFinite(Number(v))?Number(v).toFixed(1):String(v));
const playerHref=x=>"/players.html?id="+encodeURIComponent(x.official_player_id||"");
function playerName(x){return x.name_zh||x.name||"球员待补"}
async function loadSeasonList(){
 const result=await api("/api/seasons"),rows=result.data||[];
 const start=s=>Number(String(s.name||"").replace("赛季","").slice(0,4))||0;
 seasons=rows.sort((a,b)=>start(b)-start(a)||Number(b.id)-Number(a.id));
 const active=seasons.find(x=>x.is_current)||seasons[0];if(!active)throw new Error("暂无赛季数据");
 activeSeason=String(active.id);
 $("seasonSelect").innerHTML='<option value="">选择赛季</option>'+seasons.map(s=>'<option value="'+esc(s.id)+'">'+esc(s.name)+'</option>').join("");
 $("seasonSelect").value=activeSeason;
}
async function rankings(seasonId,category,countType){
 const q="/api/rankings?seasonId="+encodeURIComponent(seasonId)+"&category="+encodeURIComponent(category)+"&countType="+encodeURIComponent(countType??count());
 const d=await api(q);return d.data||[];
}
function renderHistorical(rows,category){
 const label=labels[category]||category;
 const best=rows.reduce((a,x)=>!a||Number(x.value)>Number(a.value)?x:a,null);
 $("recordKpis").innerHTML='<article class="lab-kpi"><small>历届单季最高 · '+esc(label)+'</small><strong>'+(best?esc(fmt(best.value)):"暂无可比数据")+'</strong></article><article class="lab-kpi"><small>纪录所属赛季</small><strong>'+(best?esc(best.seasonName):"—")+'</strong></article><article class="lab-kpi"><small>有榜单数据的赛季</small><strong>'+new Set(rows.map(x=>x.seasonId)).size+' / '+seasons.length+'</strong></article>';
 const sorted=[...rows].sort((a,b)=>Number(b.value)-Number(a.value)).slice(0,30);
 $("historicalRows").innerHTML=sorted.map((x,i)=>'<tr><td>'+esc(x.seasonName)+'</td><td>'+(i+1)+'</td><td><a href="'+playerHref(x)+'">'+esc(playerName(x))+'</a></td><td>'+esc(x.team||"—")+'</td><td><b>'+esc(fmt(x.value))+'</b></td></tr>').join("")||'<tr><td colspan="5" class="lab-state">目前没有足够的历史榜单数据。</td></tr>';
 $("historyNote").textContent="官方统计口径 countType="+count()+" · "+label+"：按各赛季相同 selector 汇总；当前覆盖 "+new Set(rows.map(x=>x.seasonId)).size+" 个有数据赛季。官方 selector 的业务定义尚待逐项核实，缺失赛季不会补零。";
}
async function loadHistorical(){
 const token=++historyToken,category=metric(),countType=count();
 $("historicalRows").innerHTML='<tr><td colspan="5" class="lab-state">正在读取 '+esc(labels[category])+' 历史数据…</td></tr>';
 $("recordKpis").innerHTML='<article class="lab-kpi"><small>历届单季最高</small><strong>读取中…</strong></article>';
 const collected=[];
 for(const s of seasons){
  try{const rows=await rankings(s.id,category,countType);if(token!==historyToken)return;
   for(const x of rows){const expected="1:"+countType;if(x.source_count_type&&x.source_count_type!==expected)continue;if(x.value!==null&&x.value!==undefined&&Number.isFinite(Number(x.value)))collected.push({...x,seasonId:String(s.id),seasonName:s.name})}
  }catch{}
 }
 if(token!==historyToken)return;
 renderHistorical(collected,category);
}
async function loadSeasonLeaders(){
 const category=metric(),countType=count();
 try{
  const rows=(await rankings(activeSeason,category,countType)).filter(x=>!x.source_count_type||x.source_count_type===("1:"+countType));
  $("seasonRows").innerHTML=rows.slice(0,15).map(x=>'<tr><td>'+esc(x.rank??"—")+'</td><td><a href="'+playerHref(x)+'">'+esc(playerName(x))+'</a></td><td>'+esc(x.team||"—")+'</td><td><b>'+esc(fmt(x.value))+'</b></td></tr>').join("")||'<tr><td colspan="4" class="lab-state">该赛季没有此项目的已入库榜单。</td></tr>';
 }catch{$("seasonRows").innerHTML='<tr><td colspan="4" class="lab-state">赛季排行榜暂时无法读取。</td></tr>'}
}
function metricsFrom(row){
 let raw={};try{raw=typeof row.stats_json==="string"?JSON.parse(row.stats_json):(row.stats_json||{})}catch{}
 const m=raw.metrics&&typeof raw.metrics==="object"?raw.metrics:raw;
 const get=(...keys)=>{for(const k of keys){const v=m[k];if(v!==undefined&&v!==null&&v!==""&&Number.isFinite(Number(String(v).replace(/%$/,""))))return Number(String(v).replace(/%$/,""))}return null};
 return {pts:get("pts","points"),reb:get("reb","rebounds"),ast:get("ast","assists"),stl:get("stl","steals"),blk:get("blk","blocks"),tov:get("tov","turnovers"),fgm:get("fgm"),fga:get("fga"),tpm:get("tpm"),ftm:get("ftm"),fta:get("fta")};
}
function derived(m){
 const required=[m.pts,m.reb,m.ast,m.stl,m.blk,m.tov,m.fgm,m.fga,m.tpm,m.ftm,m.fta];
 const eff=required.every(Number.isFinite)?m.pts+m.reb+m.ast+m.stl+m.blk-(m.fga-m.fgm)-(m.fta-m.ftm)-m.tov:null;
 const efg=Number.isFinite(m.fga)&&m.fga>0&&Number.isFinite(m.fgm)&&Number.isFinite(m.tpm)?100*(m.fgm+.5*m.tpm)/m.fga:null;
 const ts=Number.isFinite(m.pts)&&Number.isFinite(m.fga)&&Number.isFinite(m.fta)&&m.fga+.44*m.fta>0?100*m.pts/(2*(m.fga+.44*m.fta)):null;
 return {eff,efg,ts};
}
async function loadAdvanced(){
 const token=++advancedToken;
 $("advancedRows").innerHTML='<tr><td colspan="4" class="lab-state">正在读取球员赛季基础统计…</td></tr>';
 try{
  const leaders=await rankings(activeSeason,"pts","1");
  if(token!==advancedToken)return;
  const candidates=leaders.slice(0,30);
  const results=await Promise.all(candidates.map(async p=>{
   try{const d=await api("/api/players/"+encodeURIComponent(p.official_player_id)+"?seasonId="+encodeURIComponent(activeSeason));const stats=d.data?.season_stats||[];
    const row=stats.find(x=>String(x.season_id)===activeSeason&&String(x.count_type)==="1:1"&&x.stats_json)||stats.find(x=>String(x.season_id)===activeSeason&&x.stats_json);
    if(!row)return null;const raw=metricsFrom(row),v=derived(raw);return {...p,...v};
   }catch{return null}
  }));
  if(token!==advancedToken)return;
  const usable=results.filter(x=>x&&(x.eff!==null||x.efg!==null||x.ts!==null));
  $("advancedRows").innerHTML=usable.map(x=>'<tr><td><a href="'+playerHref(x)+'">'+esc(playerName(x))+'</a></td><td>'+esc(x.eff===null?"—":x.eff.toFixed(1))+'</td><td>'+esc(x.efg===null?"—":x.efg.toFixed(1)+"%")+'</td><td>'+esc(x.ts===null?"—":x.ts.toFixed(1)+"%")+'</td></tr>').join("")||'<tr><td colspan="4" class="lab-state">当前赛季前列球员中暂无足够的基础字段计算这些指标；不会用缺失字段估算。</td></tr>';
 }catch{$("advancedRows").innerHTML='<tr><td colspan="4" class="lab-state">高级指标暂时无法读取。</td></tr>'}
}
async function loadOfficialTud(){const playerBody=$("officialTudPlayerRows"),teamBody=$("officialTudTeamRows");if(!playerBody||!teamBody)return;const phase=$("tudPhaseSelect").value,sort=$("tudSortSelect").value;playerBody.innerHTML='<tr><td colspan="7" class="lab-state">正在读取 CBA 官网 TUD 数据…</td></tr>';teamBody.innerHTML='<tr><td colspan="7" class="lab-state">正在按球队汇总全部球员分页…</td></tr>';try{const result=await api("/api/tud-rankings?seasonId="+encodeURIComponent(activeSeason)+"&phaseId="+encodeURIComponent(phase)+"&sort="+encodeURIComponent(sort)),data=result.data||{},fmtCount=v=>v===null||v===undefined?"—":Number(v).toLocaleString("zh-CN");playerBody.innerHTML=(data.players||[]).slice(0,30).map(x=>'<tr><td>'+esc(x.rank)+'</td><td><a href="/players.html?id='+encodeURIComponent(x.official_player_id)+'">'+esc(x.name)+'</a></td><td>'+esc(x.team||"—")+'</td><td>'+fmtCount(x.tStat)+'</td><td>'+fmtCount(x.uStat)+'</td><td>'+fmtCount(x.dStat)+'</td><td><b>'+fmtCount(x.sumValues)+'</b></td></tr>').join("")||'<tr><td colspan="7" class="lab-state">该赛季所选阶段暂无球员 TUD 数据。</td></tr>';teamBody.innerHTML=(data.teams||[]).map(x=>'<tr><td>'+esc(x.rank)+'</td><td><b>'+esc(x.team)+'</b></td><td>'+fmtCount(x.playerCount)+'</td><td>'+fmtCount(x.tStat)+'</td><td>'+fmtCount(x.uStat)+'</td><td>'+fmtCount(x.dStat)+'</td><td><b>'+fmtCount(x.sumValues)+'</b></td></tr>').join("")||'<tr><td colspan="7" class="lab-state">暂无可汇总的球队 TUD 数据。</td></tr>';const phaseText=(data.phaseNames||[]).join(" + ");$("officialTudNote").textContent="数据来源：CBA 官网 playertudpage；赛季 "+(seasons.find(x=>String(x.id)===String(activeSeason))?.name||activeSeason)+"，阶段："+(phaseText||"—")+"；读取 "+(data.sourceRows||0)+" 条球员记录，按官方 teamId 汇总为 "+(data.teams||[]).length+" 支球队。"+(data.unassignedPlayers?"另有 "+data.unassignedPlayers+" 条记录缺少 teamId，未计入球队汇总。":"")+" 排序项目："+({tStat:"技犯",uStat:"恶犯",dStat:"夺权",sumValues:"特殊犯规合计"}[sort])+"。"}catch(error){playerBody.innerHTML='<tr><td colspan="7" class="lab-state">官方 TUD 数据读取失败：'+esc(error.message||"接口暂不可用")+'</td></tr>';teamBody.innerHTML='<tr><td colspan="7" class="lab-state">无法完成球队汇总；未使用不完整数据。</td></tr>';$("officialTudNote").textContent="CBA 官网 TUD 接口暂不可用或未返回完整分页；请稍后重试。"}}
async function refresh(){await Promise.all([loadHistorical(),loadSeasonLeaders(),loadAdvanced(),loadOfficialTud()])}
$("metricSelect").addEventListener("change",refresh);
$("tudPhaseSelect")?.addEventListener("change",loadOfficialTud);
$("tudSortSelect")?.addEventListener("change",loadOfficialTud);
$("countSelect").addEventListener("change",()=>{loadHistorical();loadSeasonLeaders();loadAdvanced()});
$("seasonSelect").addEventListener("change",async e=>{activeSeason=e.target.value;if(activeSeason){await Promise.all([loadSeasonLeaders(),loadAdvanced(),loadOfficialTud()])}});
$("navToggle")?.addEventListener("click",()=>{const nav=$("mainNav"),open=nav.classList.toggle("open");$("navToggle").setAttribute("aria-expanded",String(open))});
loadSeasonList().then(refresh).catch(e=>{$("historicalRows").innerHTML='<tr><td colspan="5" class="lab-state">'+esc(e.message||"数据暂不可用")+'</td></tr>';$("seasonRows").innerHTML='<tr><td colspan="4" class="lab-state">暂无赛季数据</td></tr>'});
})();