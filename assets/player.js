const $=id=>document.getElementById(id);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const labels={pts:"得分",reb:"篮板",ast:"助攻",stl:"抢断",blk:"盖帽",tov:"失误",fgm:"投篮命中",fga:"投篮出手",fgp:"投篮命中率",tpm:"三分命中",tpa:"三分出手",tpp:"三分命中率",ftm:"罚球命中",fta:"罚球出手",ftp:"罚球命中率",min:"出场时间",games:"出场场次",gp:"出场场次",dd2:"两双",td3:"三双"};
const parseStats=raw=>{try{return typeof raw==="string"?JSON.parse(raw):(raw||{})}catch{return {}}};
let selectedSeason="",playerId="";
function renderStats(items){
 const panel=$("seasonStatsPanel"),root=$("seasonStats");
 if(!items||!items.length){panel.hidden=true;root.innerHTML="";return}
 panel.hidden=false;
 root.innerHTML=items.map(item=>{
  const obj=parseStats(item.stats_json),metrics=obj.metrics&&typeof obj.metrics==="object"?obj.metrics:obj;
  const pairs=Object.entries(metrics).filter(([k,v])=>v!==null&&v!==""&&typeof v!=="object");
  return '<div class="stats-season">'+esc(item.season||"赛季")+(item.team?" · "+esc(item.team):"")+(item.phase_id?" · "+esc(item.phase_id):"")+(item.count_type?" · "+esc(item.count_type):"")+"</div>"+(pairs.length?'<div class="stats-wrap"><table><thead><tr>'+pairs.map(([k])=>"<th>"+esc(labels[k]||k)+"</th>").join("")+"</tr></thead><tbody><tr>"+pairs.map(([,v])=>"<td>"+esc(v)+"</td>").join("")+"</tr></tbody></table></div>":'<div class="profile-state">'+(item.team?'已登记该赛季球队归属；该赛季统计数据尚未入库。':'该赛季暂无可展示的统计字段。')+'</div>')
 }).join("");
}
function renderProfile(p){
 const name=p.name_zh||p.name||"姓名待补",photo=p.photo_key?"/"+encodeURI(p.photo_key):"";
 const facts=[["所属球队",p.current_team||"待补"],["球衣号码",p.jersey_number||"待补"],["场上位置",p.position||"待补"],["身高",p.height_cm?p.height_cm+" cm":"待补"],["体重",p.weight_kg?p.weight_kg+" kg":"待补"],["出生日期",p.birthday||"待补"],["国籍",p.nationality||"待补"]];
 $("profileContent").className="";
 $("profileContent").innerHTML='<div class="profile-main"><div class="profile-avatar">'+esc(name.slice(0,1))+(photo?'<img src="'+esc(photo)+'" alt="'+esc(name)+'" onerror="this.remove()">':"")+'</div><div class="profile-title"><h1>'+esc(name)+'</h1><p>'+esc(p.name_latin||"英文姓名待补")+'</p><div class="profile-tags"><span>'+esc(p.position||"位置待补")+'</span><span>'+(p.jersey_number?"#"+esc(p.jersey_number):"号码待补")+'</span></div></div></div><section class="panel" style="margin-top:24px"><div class="panel-head"><div><p class="eyebrow">PLAYER PROFILE</p><h2>基本资料</h2></div></div><div class="profile-facts">'+facts.map(([k,v])=>'<div class="profile-fact"><small>'+esc(k)+'</small><strong>'+(k==="所属球队"&&p.current_team_id?'<a class="text-link" href="/team.html?id='+encodeURIComponent(p.current_team_id)+'">'+esc(v)+'</a>':esc(v))+'</strong></div>').join("")+'</div></section>';
 const stats=(p.season_stats||[]).filter(x=>!selectedSeason||String(x.season_id)===selectedSeason);
 renderStats(stats);
}
async function loadProfile(){
 if(!playerId)return;
 $("profileContent").textContent="正在读取球员档案…";
 try{
  const response=await fetch("/api/players/"+encodeURIComponent(playerId)+(selectedSeason?"?seasonId="+encodeURIComponent(selectedSeason):""));
  if(!response.ok)throw new Error(response.status===404?"未找到该球员档案。":"球员档案读取失败。");
  const result=await response.json();renderProfile(result.data||{});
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
selectSeasonListener();
function selectSeasonListener(){
 $("seasonSelect")?.addEventListener("change",async e=>{selectedSeason=e.target.value;await loadProfile()});
}
$("navToggle")?.addEventListener("click",()=>{const nav=$("mainNav"),open=nav.classList.toggle("open");$("navToggle").setAttribute("aria-expanded",String(open))});
$("globalSearch")?.addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target.value.trim())location.href="/search.html?q="+encodeURIComponent(e.target.value.trim())});
init();
