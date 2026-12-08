(() => {
const $=id=>document.getElementById(id);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const labels={pts:"得分",points:"得分",reb:"篮板",rebounds:"篮板",oreb:"进攻篮板",offensive_rebounds:"进攻篮板",dreb:"防守篮板",defensive_rebounds:"防守篮板",ast:"助攻",assists:"助攻",stl:"抢断",steals:"抢断",blk:"盖帽",blocks:"盖帽",tov:"失误",turnovers:"失误",pf:"犯规",fouls:"犯规",fgm:"投篮命中",fga:"投篮出手",fgp:"投篮命中率",tpm:"三分命中",tpa:"三分出手",tpp:"三分命中率",ftm:"罚球命中",fta:"罚球出手",ftp:"罚球命中率",min:"出场时间",minutes:"出场时间",games:"出场场次",gp:"出场场次",dd2:"两双",td3:"三双",eff:"效率值",efficiency:"效率值"};
const parseStats=raw=>{try{return typeof raw==="string"?JSON.parse(raw):(raw||{})}catch{return {}}};
const countNames={"0":"官方口径 0","1":"官方口径 1","2":"官方口径 2"};
const dataNames={"1":"基础统计","2":"高级统计"};
let selectedSeason="",playerId="";
function metricPairs(item){const obj=parseStats(item.stats_json),metrics=obj.metrics&&typeof obj.metrics==="object"?obj.metrics:obj;return Object.entries(metrics).filter(([k,v])=>v!==null&&v!==""&&typeof v!=="object"&&k!=="dataType"&&k!=="countType")}
function metricValue(v,k){if(typeof v==="number"&&/pct|percent|rate|fgp|tpp|ftp/i.test(k)&&v<=1)return (v*100).toFixed(1)+"%";return String(v)}
function countLabel(item,obj){const value=item.count_type??obj.countType;return countNames[String(value)]|| (value?"官方口径 "+value:"")}
function renderStats(items){
 const panel=$("seasonStatsPanel"),root=$("seasonStats");
 if(!items||!items.length){panel.hidden=true;root.innerHTML="";return}
 panel.hidden=false;
 const sorted=[...items].sort((a,b)=>String(b.season||"").localeCompare(String(a.season||""))||String(a.phase_id||"").localeCompare(String(b.phase_id||"")));
 const preferred=sorted.find(x=>metricPairs(x).length)||sorted[0],preferredPairs=metricPairs(preferred);
 const featuredKeys=["pts","reb","ast","fgp","tpp","min"];
 const featured=featuredKeys.map(k=>preferredPairs.find(([key])=>key.toLowerCase()===k)).filter(Boolean);
 const featuredHtml=featured.length?'<div class="player-kpis">'+featured.map(([k,v])=>'<article class="player-kpi"><small>'+esc(labels[k]||k)+'</small><strong>'+esc(metricValue(v,k))+'</strong></article>').join("")+'</div>':"";
 root.innerHTML=featuredHtml+sorted.map(item=>{
  const obj=parseStats(item.stats_json),pairs=metricPairs(item),phase=String(item.phase_id||"").replace(/^phase:/,"").replace(/^round:/,"轮次 ");
  const type=dataNames[String(item.data_type??obj.dataType)]||"统计数据";
  const count=countLabel(item,obj);
  const rows=pairs.map(([k,v])=>'<tr><th>'+esc(labels[k]||k.replace(/_/g," "))+'</th><td>'+esc(metricValue(v,k))+'</td></tr>').join("");
  return '<section class="season-stat-card"><div class="season-stat-head"><div><strong>'+esc(item.season||"赛季")+'</strong><span>'+esc([item.team,phase].filter(Boolean).join(" · ")||"赛季统计")+'</span></div><div class="season-stat-tags"><i>'+esc(type)+'</i>'+(count?'<i>'+esc(count)+'</i>':"")+'</div></div>'+(rows?'<div class="stats-wrap"><table class="player-stat-table"><tbody>'+rows+'</tbody></table></div>':'<div class="profile-state">该赛段暂无可展示的统计字段。</div>')+'</section>';
 }).join("");
}
function renderProfile(p){
 const name=p.name_zh||p.name||"姓名待补",photo=p.photo_key?"/"+encodeURI(p.photo_key):"";
 const facts=[["所属球队",p.current_team||"待补"],["球衣号码",p.jersey_number||"待补"],["场上位置",p.position||"待补"],["身高",p.height_cm?p.height_cm+" cm":"待补"],["体重",p.weight_kg?p.weight_kg+" kg":"待补"],["出生日期",p.birthday||"待补"],["国籍",p.nationality||"待补"]];
 $("profileContent").className="";
 $("profileContent").innerHTML='<div class="profile-main"><div class="profile-avatar">'+esc(name.slice(0,1))+(photo?'<img src="'+esc(photo)+'" alt="'+esc(name)+'" onerror="this.remove()">':"")+'</div><div class="profile-title"><h1>'+esc(name)+'</h1><p>'+esc(p.name_latin||"英文姓名待补")+'</p><div class="profile-tags"><span>'+esc(p.current_team||"球队待补")+'</span><span>'+esc(p.position||"位置待补")+'</span><span>'+(p.jersey_number?"#"+esc(p.jersey_number):"号码待补")+'</span></div></div></div><section class="panel" style="margin-top:24px"><div class="panel-head"><div><p class="eyebrow">PLAYER PROFILE</p><h2>基本资料</h2></div></div><div class="profile-facts">'+facts.map(([k,v])=>'<div class="profile-fact"><small>'+esc(k)+'</small><strong>'+(k==="所属球队"&&p.current_team_id?'<a class="text-link" href="/team.html?id='+encodeURIComponent(p.current_team_id)+'">'+esc(v)+'</a>':esc(v))+'</strong></div>').join("")+'</div></section>';
 const stats=(p.season_stats||[]).filter(x=>!selectedSeason||String(x.season_id)===selectedSeason);
 renderStats(stats);
}
function gameMetric(stats,keys){for(const key of keys){const value=stats[key];if(value!==undefined&&value!==null&&value!=="")return value}return "—"}
function renderGameLog(rows,totalCount){const root=$("playerGameLogRows"),count=$("playerGameLogCount");if(count)count.textContent=(totalCount??rows.length)+" 场";const fields=[["points",["points","pts"]],["rebound",["rebound","rebounds","reb"]],["assists",["assists","ast"]],["steals",["steals","stl"]],["blocks",["blocks","blk"]],["minutes",["minutes","minute","min"]]];root.innerHTML=rows.map(x=>{const st=parseStats(x.stats_json),home=String(x.team_id)===String(x.home_team_id),opponent=home?x.away_team:x.home_team,own=home?x.home_score:x.away_score,opp=home?x.away_score:x.home_score,hasScore=own!==null&&own!==undefined&&opp!==null&&opp!==undefined,result=hasScore?(Number(own)>Number(opp)?"胜":Number(own)<Number(opp)?"负":"平"):"—";return '<tr><td><a class="text-link" href="/match.html?id='+encodeURIComponent(x.match_id)+'">'+esc(String(x.match_date||"").slice(0,10))+'</a></td><td>'+esc(opponent||"—")+'</td><td>'+result+'</td>'+fields.map(([,keys])=>'<td>'+esc(gameMetric(st,keys))+'</td>').join("")+'</tr>'}).join("")||'<tr><td colspan="9" class="empty">暂无已采集的单场记录</td></tr>'}
async function loadGameLog(){const root=$("playerGameLogRows");if(!root)return;try{const response=await fetch("/api/player-game-log/"+encodeURIComponent(playerId)+(selectedSeason?"?seasonId="+encodeURIComponent(selectedSeason):""));if(!response.ok)throw new Error("单场记录接口请求失败");const result=await response.json();renderGameLog(result.data||[],result.totalCount)}catch(e){root.innerHTML='<tr><td colspan="9" class="empty">单场记录暂时无法读取</td></tr>'}}
async function loadProfile(){
 if(!playerId)return;
 $("profileContent").textContent="正在读取球员档案…";
 try{
  const response=await fetch("/api/players/"+encodeURIComponent(playerId)+(selectedSeason?"?seasonId="+encodeURIComponent(selectedSeason):""));
  if(!response.ok)throw new Error(response.status===404?"未找到该球员档案。":"球员档案读取失败。");
  const result=await response.json();renderProfile(result.data||{});await loadGameLog();
 }catch(e){$("profileContent").textContent=e.message||"球员档案读取失败。"}
}
async function init(){
 const select=$("seasonSelect");
 try{
  const response=await fetch("/api/seasons");
  if(response.ok){
   const seasons=(await response.json()).data||[];
   const startYear=s=>Number(String(s.name||"").replace("赛季","").slice(0,4))||0;
   seasons.sort((a,b)=>startYear(b)-startYear(a)||Number(b.id)-Number(a.id));
   const active=seasons.find(x=>x.is_current)||seasons[0];
   select.innerHTML='<option value="">全部赛季</option>'+seasons.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name)+'</option>').join("");
   if(active){selectedSeason=String(active.id);select.value=selectedSeason}
  }
 }catch{}
 playerId=new URLSearchParams(location.search).get("id")||"";
 if(!/^[0-9]+$/.test(playerId)){$("profileContent").textContent="球员 ID 无效。";return}
 await loadProfile();
}
$("seasonSelect")?.addEventListener("change",async e=>{selectedSeason=e.target.value;await loadProfile()});
$("navToggle")?.addEventListener("click",()=>{const nav=$("mainNav"),open=nav.classList.toggle("open");$("navToggle").setAttribute("aria-expanded",String(open))});
$("globalSearch")?.addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target.value.trim())location.href="/search.html?q="+encodeURIComponent(e.target.value.trim())});
init();

})();
