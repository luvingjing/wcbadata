const API_BASE_URL="";
const $=id=>document.getElementById(id);
const api=async path=>{const r=await fetch(API_BASE_URL+path,{headers:{Accept:"application/json"}});if(!r.ok)throw new Error("API "+r.status);return r.json()};
const formatBeijingTimestamp=v=>{if(!v)return"";const raw=String(v).trim(),d=new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)?raw:raw.replace(" ","T")+"Z");if(Number.isNaN(d.getTime()))return raw;return new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}).format(d)};
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let currentSeason="",leaderCategory="pts";
function teamLabel(name,logo){const src=logo?"/"+encodeURI(logo):"";return '<span class="team-label">'+(src?'<img src="'+esc(src)+'" alt="" onerror="this.remove()">':"")+esc(name||"待定")+"</span>"}
function beijingDateKey(value){if(!value)return"";const raw=String(value).trim();const m=raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);if(m)return m[1]+"-"+m[2].padStart(2,"0")+"-"+m[3].padStart(2,"0");const d=new Date(value);return Number.isNaN(d.getTime())?"":new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(d)}
function beijingTodayKey(){return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date())}
function matchStatus(m){const s=String(m.status??"").toLowerCase();if(/live|playing|进行|开赛|中场/.test(s))return"live";if(/finish|ended|完赛|结束|completed/.test(s))return"finished";if(m.home_score!==null&&m.home_score!==undefined&&m.away_score!==null&&m.away_score!==undefined)return"finished";if(/未开始|scheduled|upcoming|待赛/.test(s))return"upcoming";const key=beijingDateKey(m.match_date),today=beijingTodayKey();if(key&&key>=today)return"upcoming";const d=parseMatchDate(m.match_date);if(d&&d.getTime()>Date.now())return"upcoming";return"unknown"}
function parseMatchDate(v){if(!v)return null;const raw=String(v).trim();if(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)){const zoned=new Date(raw);return Number.isNaN(zoned.getTime())?null:zoned}const m=raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);if(m){const [,y,mo,d,h="0",mi="0",s="0"]=m;return new Date(Date.UTC(Number(y),Number(mo)-1,Number(d),Number(h)-8,Number(mi),Number(s)))}const parsed=new Date(raw);return Number.isNaN(parsed.getTime())?null:parsed}
function dateValue(m){return parseMatchDate(m.match_date)?.getTime()??0}
function dateText(v){if(!v)return"比赛时间待定";if(/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(String(v).trim()))return String(v).replace(/\//g,"-")+" 时间待定";const d=parseMatchDate(v);if(!d)return String(v).replace("T"," ").slice(0,16);return new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false}).format(d)}
function matchHref(m){return m.id?"/match.html?id="+encodeURIComponent(m.id):"/schedule.html"}
function matchCard(m,status){const live=status==="live",finished=status==="finished",upcoming=status==="upcoming",homeScore=m.home_score??"—",awayScore=m.away_score??"—";return '<a class="featured-game '+(live?"is-live":"")+'" href="'+matchHref(m)+'"><div class="featured-game-top"><span class="game-state '+(live?"live":finished?"finished":upcoming?"upcoming":"")+'">'+(live?"● 正在进行":finished?"比赛结束":upcoming?"即将开始":"赛况待确认")+'</span><span>'+esc(m.round_label||"WCBA 常规赛")+'</span></div><div class="featured-teams"><div class="featured-side home">'+teamLabel(m.home_team,m.home_logo)+'<strong>'+(finished||live?esc(homeScore):"—")+'</strong></div><div class="featured-vs">'+(finished||live?"—":"VS")+'</div><div class="featured-side away">'+teamLabel(m.away_team,m.away_logo)+'<strong>'+(finished||live?esc(awayScore):"—")+'</strong></div></div><div class="featured-game-bottom"><span>'+esc(dateText(m.match_date))+'</span><span>'+(m.venue?esc(m.venue):"比赛详情")+" · 查看详情 ↗</span></div></a>"}
function feedItem(m){const st=matchStatus(m),scored=m.home_score!==null&&m.home_score!==undefined&&m.away_score!==null&&m.away_score!==undefined;return '<a class="match-feed-item" href="'+matchHref(m)+'"><div class="feed-date">'+esc(dateText(m.match_date))+'<small>'+esc(m.round_label||"")+'</small></div><div class="feed-match"><span>'+esc(m.home_team||"主队")+'</span><b>'+(scored?esc(m.home_score)+" : "+esc(m.away_score):"VS")+'</b><span>'+esc(m.away_team||"客队")+'</span></div><span class="feed-state '+(st==="live"?"live":"")+'">'+(st==="live"?"进行中":st==="finished"?"已结束":st==="upcoming"?"未开始":"待确认")+'</span></a>'}
function renderMatches(raw){const cutoff=new Date(Date.now()+8*3600000-7*86400000).toISOString().slice(0,10),games=[...raw].filter(m=>beijingDateKey(m.match_date)>=cutoff),today=beijingTodayKey(),status=m=>matchStatus(m),live=games.filter(m=>status(m)==="live").sort((a,b)=>dateValue(a)-dateValue(b)),todayGames=games.filter(m=>beijingDateKey(m.match_date)===today&&status(m)==="upcoming").sort((a,b)=>dateValue(a)-dateValue(b)),upcoming=games.filter(m=>status(m)==="upcoming").sort((a,b)=>dateValue(a)-dateValue(b)),finished=games.filter(m=>status(m)==="finished").sort((a,b)=>dateValue(b)-dateValue(a));const featured=live[0]||todayGames[0]||upcoming[0]||finished[0]||null,featureStatus=featured?status(featured):"unknown";const title=featureStatus==="live"?"正在进行":featureStatus==="upcoming"?(beijingDateKey(featured.match_date)===today?"今日焦点":"即将开赛"):featureStatus==="finished"?"最近赛果":"焦点比赛";if($("matchCenterTitle"))$("matchCenterTitle").textContent=title;if($("matchCenterDescription"))$("matchCenterDescription").textContent=featureStatus==="finished"?"暂无正在进行或即将开始的比赛，以下展示最近赛果。所有时间均为北京时间（UTC+8）。":"实时比分、今日赛程与近期赛果。所有开赛时间均为北京时间（UTC+8）。";$("featuredMatch").innerHTML=featured?matchCard(featured,featureStatus):'<div class="match-empty"><strong>暂无近期比赛</strong><span>当前没有正在进行或已确认开赛时间的比赛。</span></div>';const ordered=[...live.filter(m=>m!==featured),...todayGames.filter(m=>m!==featured),...upcoming.filter(m=>m!==featured),...finished.filter(m=>m!==featured)].slice(0,5);$("matchFeed").innerHTML=ordered.length?ordered.map(feedItem).join(""):'<div class="match-empty compact">暂无更多比赛</div>'}
function parseJson(v){try{return typeof v==="string"?JSON.parse(v):(v||{})}catch{return {}}}
function standingsStats(row){const s=parseJson(row.stats_json),source=s.source&&typeof s.source==="object"?s.source:{};return {...s,...source,...(s.metrics&&typeof s.metrics==="object"?s.metrics:{})}}
function percent(v){if(v===null||v===undefined||v==="")return"—";if(typeof v==="number"&&v<=1)return(v*100).toFixed(1)+"%";return String(v).includes("%")?String(v):String(v)+"%"}
function renderLeaderRows(rows){const labels={pts:"场均分",reb:"场均篮板",ast:"场均助攻",stl:"场均抢断",blk:"场均盖帽"};$("playerLeaders").innerHTML=(rows||[]).slice(0,6).map(x=>'<a class="leader-row" href="/player.html?id='+encodeURIComponent(x.official_player_id||"")+'"><span class="leader-rank">'+esc(x.rank??"—")+'</span><span class="leader-player"><b>'+esc(x.name||"球员待补")+'</b><small>'+esc(x.team||"")+'</small></span><strong>'+esc(x.value!==null&&x.value!==undefined&&x.value!==""&&Number.isFinite(Number(x.value))?Number(x.value).toFixed(1):"—")+'<small>'+labels[leaderCategory]+'</small></strong></a>').join("")||'<div class="empty-block">暂无球员排行榜数据</div>'}
async function loadSeasons(){try{const d=await api("/api/seasons"),rows=d.data||[];const seasonStartYear=x=>Number(String(x.name||"").replace("赛季","").slice(0,4))||0;rows.sort((a,b)=>seasonStartYear(b)-seasonStartYear(a)||Number(b.id)-Number(a.id));$("seasonSelect").innerHTML='<option value="">选择赛季</option>'+rows.map(s=>'<option value="'+esc(s.id)+'">'+esc(s.name)+'</option>').join("");const active=rows.find(s=>s.is_current)||rows[0];if(active){currentSeason=String(active.id);$("seasonSelect").value=currentSeason;await loadOverview()}else if($("dataStatus"))$("dataStatus").textContent="等待赛季数据导入"}catch{if($("dataStatus"))$("dataStatus").textContent="数据服务暂不可用"}}
async function loadOverview(){
 if(!currentSeason)return;
 if($("dataStatus"))$("dataStatus").textContent="正在读取赛季数据…";
 const requests=await Promise.allSettled([
  api("/api/summary?seasonId="+currentSeason),
  api("/api/schedule?seasonId="+currentSeason+"&limit=500"),
  api("/api/standings?seasonId="+currentSeason),
  api("/api/rankings?seasonId="+currentSeason+"&category="+leaderCategory+"&average=1")
 ]);
 const [summary,schedule,standings,leaders]=requests;
 const failed=[];
 if(summary.status==="fulfilled"){
  const s=summary.value.data||{};
  $("matchCount").textContent=s.matches??"—";
  $("teamCount").textContent=s.teams??"—";
  $("playerCount").textContent=s.players??"—";
  $("updatedAt").textContent=s.updated_at?"数据更新于 "+formatBeijingTimestamp(s.updated_at)+"（北京时间）":"等待首次数据导入";
  if($("dataCoverage"))$("dataCoverage").textContent=(Number(s.matches||0)>0&&Number(s.teams||0)>0)?"数据已建档":"数据待完善";
 }else{
  failed.push("概览");
  $("matchCount").textContent=$("teamCount").textContent=$("playerCount").textContent="—";
  $("updatedAt").textContent="概览接口读取失败";
  if($("dataCoverage"))$("dataCoverage").textContent="概览数据不可用";
 }
 if(schedule.status==="fulfilled")renderMatches(schedule.value.data||[]);
 else{
  failed.push("赛程");
  $("featuredMatch").innerHTML='<div class="match-empty"><strong>赛程数据读取失败</strong><span>请检查赛程 API 和数据采集状态。</span></div>';
  $("matchFeed").innerHTML='<div class="match-empty compact">赛程接口暂不可用</div>';
 }
 if(standings.status==="fulfilled"){
  const rows=standings.value.data||[];
  $("standingsList").innerHTML=rows.slice(0,7).map(x=>{const st=standingsStats(x),wins=Number(x.wins||0),losses=Number(x.losses||0),pct=st.win_pct??st.winRate??st.winrate??st.win_rate??st.winningRate??st.winning_rate??st.winPercent??st.win_percent??(wins+losses?((wins/(wins+losses))*100).toFixed(1)+"%":"—"),diff=st.goal_difference??st.goalDifference??st.scoreDiff??st.score_diff??st.pointDiff??st.point_diff??st.netScore??st.net_score??st.differential??st.diff;return '<tr><td>'+esc(x.rank??"—")+'</td><td><a class="home-team-link" href="/team.html?id='+encodeURIComponent(x.team_id||"")+'">'+teamLabel(x.team,x.logo_key)+'</a></td><td>'+wins+'-'+losses+'</td><td>'+esc(typeof pct==="number"?percent(pct):pct)+'</td><td>'+esc(diff??"—")+'</td></tr>'}).join("")||'<tr><td colspan="5" class="empty">暂无球队排名数据</td></tr>';
 }else{
  failed.push("球队排名");
  $("standingsList").innerHTML='<tr><td colspan="5" class="empty">球队排名接口读取失败</td></tr>';
 }
 if(leaders.status==="fulfilled")renderLeaderRows(leaders.value.data||[]);
 else{
  failed.push("球员榜单");
  $("playerLeaders").innerHTML='<div class="empty-block">球员排行榜接口读取失败</div>';
 }
 if($("dataStatus"))$("dataStatus").textContent=failed.length?("部分数据接口异常："+failed.join("、")):"赛季数据接口已响应";
}
$("leaderTabs").addEventListener("click",async e=>{const button=e.target.closest("button[data-category]");if(!button||button.dataset.category===leaderCategory)return;leaderCategory=button.dataset.category;$("leaderTabs").querySelectorAll("button").forEach(x=>x.classList.toggle("active",x===button));$("playerLeaders").innerHTML='<div class="empty-block">正在读取球员榜单…</div>';try{const d=await api("/api/rankings?seasonId="+currentSeason+"&category="+leaderCategory+"&average=1");renderLeaderRows(d.data||[])}catch{$("playerLeaders").innerHTML='<div class="empty-block">排行榜暂时无法读取</div>'}});
$("seasonSelect").addEventListener("change",e=>{currentSeason=e.target.value;loadOverview()});
$("globalSearch").addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target.value.trim())location.href="/search.html?q="+encodeURIComponent(e.target.value.trim())});
$("navToggle").addEventListener("click",()=>{const nav=$("mainNav"),open=nav.classList.toggle("open");$("navToggle").setAttribute("aria-expanded",String(open))});
loadSeasons();