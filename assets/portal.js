(()=>{
const $=id=>document.getElementById(id),esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const api=async path=>{const r=await fetch(path,{headers:{Accept:"application/json"}});if(!r.ok)throw new Error("API "+r.status);return r.json()};
let seasonId="";
const route=location.pathname.split("/").filter(Boolean).pop()||"index.html";const path=route.includes(".")?route:route+".html";
function teamLink(id,name){return '<a class="text-link" href="/team.html?id='+encodeURIComponent(id)+'">'+esc(name||"球队")+'</a>'}
function playerLink(id,name){return '<a class="text-link" href="/player.html?id='+encodeURIComponent(id)+'">'+esc(name||"球员")+'</a>'}
function teamLabel(name,logo){const src=logo?"/"+encodeURI(logo):"";return '<span class="team-label">'+(src?'<img src="'+esc(src)+'" alt="" onerror="this.remove()">':"")+esc(name||"待定")+"</span>"}
function parse(v){try{return typeof v==="string"?JSON.parse(v):(v||{})}catch{return {}}}
function phaseDisplay(value){const v=String(value??"");if(v.startsWith("phase:")){const p=v.split(":");if(p[2]==="stage"){const stage=decodeURIComponent(p[3]||"");const group=p[5]==="group"?decodeURIComponent(p.slice(6).join(":")):"";return [stage,group].filter(Boolean).join(" · ")||v}return p.slice(3).join(":")||v}if(v.startsWith("round:"))return "轮次 "+v.slice(6);return v}
async function initSeasons(){const d=await api("/api/seasons"),rows=d.data||[];/* Season dropdown rule: newest season (start year) must always appear first. */const seasonStartYear=s=>Number(String(s.name||"").replace("赛季","").slice(0,4))||0;rows.sort((a,b)=>seasonStartYear(b)-seasonStartYear(a)||Number(b.id)-Number(a.id));const select=$("seasonSelect");if(select){select.innerHTML='<option value="">选择赛季</option>'+rows.map(s=>'<option value="'+esc(s.id)+'">'+esc(s.name)+'</option>').join("");const active=rows.find(s=>s.is_current)||rows[0];if(active){seasonId=String(active.id);select.value=seasonId}select.addEventListener("change",()=>{seasonId=select.value;loadPage()})}}
async function loadSchedule(){const [d,t]=await Promise.all([api("/api/schedule?seasonId="+seasonId),api("/api/teams?seasonId="+seasonId)]);const rows=d.data||[],teamSelect=$("teamFilter"),roundSelect=$("roundFilter");if(teamSelect)teamSelect.innerHTML='<option value="">全部球队</option>'+(t.data||[]).map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name)+'</option>').join("");if(roundSelect){const selected=roundSelect.value,rounds=[...new Set(rows.map(x=>x.round_label).filter(Boolean))];roundSelect.innerHTML='<option value="">全部轮次</option>'+rounds.map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join("");roundSelect.value=selected}const date=$("dateFilter")?.value||"",team=teamSelect?.value||"",round=roundSelect?.value||"";let filtered=rows;if(date)filtered=filtered.filter(x=>(x.match_date||"").slice(0,10)===date);if(team){const tm=(t.data||[]).find(x=>String(x.id)===team);if(tm)filtered=filtered.filter(x=>x.home_team===tm.name||x.away_team===tm.name)}if(round)filtered=filtered.filter(x=>x.round_label===round);$("scheduleRows").innerHTML=filtered.map(m=>'<tr><td>'+esc((m.match_date||"").slice(0,16))+'</td><td>'+esc(m.round_label||"—")+'</td><td>'+teamLabel(m.home_team,m.home_logo)+'</td><td>'+(m.id?'<a class="text-link" href="/match.html?id='+esc(m.id)+'">'+(m.home_score??"—")+" : "+(m.away_score??"—")+'</a>':(m.home_score??"—")+" : "+(m.away_score??"—"))+'</td><td>'+teamLabel(m.away_team,m.away_logo)+'</td></tr>').join("")||'<tr><td colspan="5" class="empty">没有符合条件的比赛</td></tr>'}
function standingsMeta(row){
const st=parse(row.stats_json),key=String(row.phase_id||""),parts=key.split(":"),source=st.source&&typeof st.source==="object"?st.source:{};
const keyPhase=parts[2]==="stage"?decodeURIComponent(parts[3]||""):"";
const keyGroup=parts[4]==="group"?decodeURIComponent(parts.slice(5).join(":")):"";
const rawPhase=String(st.official_phase_name||st.phase_name||source.phaseName||keyPhase||"").trim();
const rawGroup=String(st.official_group_name||st.group_name||source.groupName||keyGroup||"").trim();
const groupMatch=[rawGroup,rawPhase].map(v=>v.match(/(?:^|[^A-Z])([AB])\\s*组/i)).find(Boolean);
const phaseName=rawPhase.replace(/\\s*[AB]\\s*组\\s*$/i,"").trim()||rawGroup.replace(/\\s*[AB]\\s*组\\s*$/i,"").trim();
const groupName=groupMatch?groupMatch[1].toUpperCase()+"组":"";
return {st,phaseName,groupName,canonical:String(st.phase_name||"")===phaseName&&String(st.group_name||"")===groupName};
}
async function loadStandings(){
const phases=await api("/api/phases?seasonId="+seasonId+"&kind=team"),phaseRows=phases.data||[];
const stageNames=[...new Set(phaseRows.map(x=>standingsMeta(x).phaseName).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"zh-CN"));
const select=$("phaseFilter");
if(select){
const chosen=select.value;
select.innerHTML=stageNames.map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join("")||'<option value="">暂无比赛阶段</option>';
if(stageNames.includes(chosen))select.value=chosen;
else if(stageNames.length)select.value=stageNames[0];
}
const stage=select?.value||"",d=await api("/api/standings?seasonId="+seasonId),allRows=d.data||[];
const selectedRows=allRows.map(row=>({row,meta:standingsMeta(row)})).filter(x=>!stage||x.meta.phaseName===stage);
const hasGroups=selectedRows.some(x=>x.meta.groupName==="A组"||x.meta.groupName==="B组");
const dedupe=list=>{
const byTeam=new Map();
for(const item of list){
const id=String(item.row.team_id??item.row.team??"");
const old=byTeam.get(id);
if(!old||(!old.meta.canonical&&item.meta.canonical))byTeam.set(id,item);
}
return [...byTeam.values()].sort((a,b)=>(Number(a.row.rank)||9999)-(Number(b.row.rank)||9999));
};
const render=list=>dedupe(list).map(({row,meta})=>{
const st=meta.st,pct=st.win_pct??st.winRate??st.win_rate??(Number(row.wins)+Number(row.losses)>0?(Number(row.wins)/(Number(row.wins)+Number(row.losses))*100).toFixed(1)+"%":"—");
return '<tr><td>'+esc(row.rank??"—")+'</td><td>'+teamLink(row.team_id,row.team)+'</td><td>'+esc(row.wins??"—")+'</td><td>'+esc(row.losses??"—")+'</td><td>'+esc(pct)+'</td></tr>';
}).join("")||'<tr><td colspan="5" class="empty">暂无排名数据</td></tr>';
const groupRoot=$("groupStandings"),singleRoot=$("singleStandings");
if(hasGroups){
if(groupRoot)groupRoot.style.display="";
if(singleRoot)singleRoot.style.display="none";
$("standingsARows").innerHTML=render(selectedRows.filter(x=>x.meta.groupName==="A组"));
$("standingsBRows").innerHTML=render(selectedRows.filter(x=>x.meta.groupName==="B组"));
}else{
if(groupRoot)groupRoot.style.display="none";
if(singleRoot)singleRoot.style.display="";
$("standingsRows").innerHTML=render(selectedRows);
}
}

async function loadRankings(){const phases=await api("/api/phases?seasonId="+seasonId),select=$("phaseFilter"),phaseRows=phases.data||[];if(select){const chosen=select.value;select.innerHTML='<option value="">全部赛段</option>'+phaseRows.map(x=>'<option value="'+esc(x.phase_id)+'">'+esc(phaseDisplay(x.phase_id))+'</option>').join("");select.value=chosen}const category=$("categoryFilter").value,phase=select?.value||"",d=await api("/api/rankings?seasonId="+seasonId+"&category="+encodeURIComponent(category)+(phase?"&phaseId="+encodeURIComponent(phase):""));$("rankingRows").innerHTML=(d.data||[]).map(x=>'<tr><td>'+esc(x.rank)+'</td><td>'+playerLink(x.official_player_id,x.name)+'</td><td>'+esc(x.team||"—")+'</td><td><b>'+esc(x.value??"—")+'</b></td></tr>').join("")||'<tr><td colspan="4" class="empty">该指标暂无排行榜数据</td></tr>'}
async function loadTeams(){const d=await api("/api/teams?seasonId="+seasonId),rows=d.data||[];$("teamCount").textContent=rows.length+" 支球队";$("teamGrid").innerHTML=rows.map(t=>'<a href="/team.html?id='+esc(t.id)+'"><span class="team-directory-logo">TEAM'+(t.logo_key?'<img src="/'+esc(encodeURI(t.logo_key))+'" alt="'+esc(t.name)+'" onerror="this.remove()">':"")+'</span><b>'+esc(t.name)+'</b><small>'+esc(t.city||t.short_name||"WCBA")+'</small></a>').join("")||'<div class="empty-block">当前赛季暂无球队数据</div>'}
async function loadData(){const [s,x]=await Promise.all([api("/api/summary?seasonId="+seasonId),api("/api/sync-status?seasonId="+seasonId)]);$("dcMatches").textContent=s.data?.matches??0;$("dcTeams").textContent=s.data?.teams??0;$("dcPlayers").textContent=s.data?.players??0;const tasks=x.data?.tasks||[],latest=tasks[0],labels={player_profiles:"球员资料",player_statistics:"球员统计",team_profiles:"球队资料",team_statistics:"球队统计",season_phase:"赛季与赛段",schedules:"赛程",matches:"比赛数据"};$("dcStatus").textContent=latest?(labels[latest.task_type]||latest.task_type)+" · "+latest.status:(x.data?.latestRun?.status||"暂无记录");$("dcUpdated").textContent=latest?(latest.progress_done||0)+"/"+(latest.progress_total||0)+" · 更新于 "+(latest.updated_at||""):(x.data?.latestRun?.started_at||"尚无采集记录");const root=$("dcTasks");if(root){const statusNames={completed:"已完成",running:"进行中",queued:"等待执行",failed:"失败",paused:"已暂停"};root.innerHTML=tasks.length?tasks.map(t=>'<div class="data-note" style="padding:8px 0;border-bottom:1px solid var(--line)"><b>'+esc(labels[t.task_type]||t.task_type)+'</b> · '+esc(statusNames[t.status]||t.status)+' · '+esc(t.progress_done||0)+' / '+esc(t.progress_total||0)+' · 请求 '+esc(t.request_count||0)+' · 成功 '+esc(t.success_count||0)+' · 失败 '+esc(t.error_count||0)+' · 快照 '+esc(t.snapshot_count||0)+(t.last_error?'<div>'+esc(t.last_error)+'</div>':'')+'</div>').join(""):"暂无独立采集任务记录"} }
async function loadTeam(){const id=new URLSearchParams(location.search).get("id");if(!/^\d+$/.test(id||""))throw new Error("球队 ID 无效");const d=await api("/api/teams/"+id+"?seasonId="+seasonId),t=d.data;$("teamProfile").innerHTML='<div class="team-profile-head"><div class="team-profile-mark">TEAM'+(t.logo_key?'<img src="/'+esc(encodeURI(t.logo_key))+'" alt="'+esc(t.name)+'" onerror="this.remove()">':"")+'</div><div><p class="eyebrow">TEAM PROFILE</p><h2>'+esc(t.name)+'</h2><div class="data-note">'+esc(t.city||"WCBA 参赛球队")+' · '+esc(t.short_name||"")+'</div></div></div>';$("teamSeasons").innerHTML=(t.standings||[]).map(x=>'<tr><td>'+esc(x.season||x.season_id)+'</td><td>'+esc(phaseDisplay(x.phase_id||"—"))+'</td><td>'+esc(x.rank??"—")+'</td><td>'+esc(x.wins??"—")+'</td><td>'+esc(x.losses??"—")+"</td></tr>").join("")||'<tr><td colspan="5" class="empty">暂无赛季战绩</td></tr>';$("teamRoster").innerHTML=(t.roster||[]).map(p=>'<a class="player-card player-card-link" href="/player.html?id='+encodeURIComponent(p.official_player_id||"")+'"><div class="avatar">'+esc((p.name_zh||p.name||"?").slice(0,1))+(p.photo_key?'<img src="/'+esc(encodeURI(p.photo_key))+'" alt="'+esc(p.name_zh||p.name)+'" loading="lazy" onerror="this.remove()">':"")+'</div><div><strong>'+esc(p.name_zh||p.name)+'</strong><small>'+esc(p.name_latin||"")+' · '+(p.jersey_number?"#"+esc(p.jersey_number)+" · ":"")+esc(p.position||"位置待补")+"</small></div></a>").join("")||'<div class="empty-block">当前赛季暂无已入库阵容数据</div>'}
async function loadMatch(){const id=new URLSearchParams(location.search).get("id");if(!/^\d+$/.test(id||""))throw new Error("比赛 ID 无效");const d=await api("/api/matches/"+id),m=d.data;$("matchProfile").innerHTML='<div class="panel-head"><div><p class="eyebrow">'+esc(m.match_date||"")+'</p><h2>'+esc(m.home_team||"主队")+'　'+esc(m.home_score??"—")+" : "+esc(m.away_score??"—")+'　'+esc(m.away_team||"客队")+'</h2></div><span class="pill">'+esc(m.status||"")+'</span></div><div class="data-note">轮次：'+esc(m.round_label||"—")+' · 场馆：'+esc(m.venue||"—")+'</div>';const periods=m.periods||[],home=periods.map(x=>x.home_score),away=periods.map(x=>x.away_score);$("matchPeriods").innerHTML='<tr><th>'+esc(m.home_team)+'</th>'+home.map(v=>"<td>"+esc(v)+"</td>").join("")+'<td><b>'+esc(m.home_score??"—")+"</b></td></tr><tr><th>"+esc(m.away_team)+"</th>"+away.map(v=>"<td>"+esc(v)+"</td>").join("")+'<td><b>'+esc(m.away_score??"—")+"</b></td></tr>";$("matchStats").innerHTML=(m.team_stats||[]).map(x=>'<p><b>'+esc(x.team||"球队")+'</b>　'+esc(Object.entries(parse(x.stats_json)).map(([k,v])=>k+": "+v).join(" · "))+"</p>").join("")||"暂无球队技术统计";const players=m.player_stats||[],keys=[...new Set(players.flatMap(x=>Object.keys(parse(x.stats_json))))];$("matchPlayerStats").innerHTML=players.length?'<div class="table-scroll"><table><thead><tr><th>球员</th><th>球队</th>'+keys.map(k=>'<th>'+esc(k)+'</th>').join("")+'</tr></thead><tbody>'+players.map(x=>{const st=parse(x.stats_json);return '<tr><td>'+playerLink(x.official_player_id,x.name_zh||x.name)+'</td><td>'+esc(x.team||"—")+'</td>'+keys.map(k=>'<td>'+esc(st[k]??"—")+'</td>').join("")+'</tr>'}).join("")+'</tbody></table></div>':'暂无球员比赛技术统计'}
async function loadPage(){if(!seasonId&& !["team.html","match.html"].includes(path))return;try{if(path==="schedule.html")await loadSchedule();else if(path==="standings.html")await loadStandings();else if(path==="rankings.html")await loadRankings();else if(path==="teams.html")await loadTeams();else if(path==="data.html")await loadData();else if(path==="team.html")await loadTeam();else if(path==="match.html")await loadMatch()}catch(e){const target=$("scheduleRows")||$("standingsRows")||$("rankingRows")||$("teamGrid")||$("teamProfile")||$("matchProfile");if(target)target.innerHTML='<div class="empty-block">'+esc(e.message||"数据暂不可用")+"</div>"}}
$("navToggle")?.addEventListener("click",()=>{const n=$("mainNav"),open=n.classList.toggle("open");$("navToggle").setAttribute("aria-expanded",String(open))});
$("globalSearch")?.addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target.value.trim())location.href="/search.html?q="+encodeURIComponent(e.target.value.trim())});
$("filterBtn")?.addEventListener("click",loadPage);$("resetBtn")?.addEventListener("click",()=>{$("dateFilter").value="";$("teamFilter").value="";$("roundFilter").value="";loadPage()});$("categoryFilter")?.addEventListener("change",loadPage);$("phaseFilter")?.addEventListener("change",loadPage);$("roundFilter")?.addEventListener("change",loadPage);
initSeasons().then(loadPage).catch(()=>{const t=$("scheduleRows")||$("standingsRows")||$("rankingRows")||$("teamGrid");if(t)t.innerHTML='<tr><td class="empty">赛季数据服务暂不可用</td></tr>'});
})();