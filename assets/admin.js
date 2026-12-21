(()=>{const $=id=>document.getElementById(id);let authenticated=false;let collectStage="尚未开始";let collectRequestId="";const api=async(path,options={})=>{let r;try{r=await fetch(path,{credentials:"same-origin",...options,headers:{...(options.headers||{})}})}catch(e){const x=new Error("网络请求失败："+(e?.message||String(e)));x.stage=collectStage;x.endpoint=path;throw x}const raw=await r.text();let data={};try{data=raw?JSON.parse(raw):{}}catch{data={rawBody:raw.slice(0,1600),parseError:"服务器响应不是 JSON"}}if(!r.ok){const detail=data.message||data.error||data.rawBody||"服务器未返回错误正文";const x=new Error("HTTP "+r.status+"："+String(detail).slice(0,1600));x.httpStatus=r.status;x.responseBody=raw.slice(0,1600);x.requestId=data.requestId||"";x.serverStage=data.stage||"";x.errorType=data.errorType||"";x.stack=data.stack||"";x.endpoint=path;x.stage=collectStage;throw x}return data};const formatBeijingTimestamp=value=>{if(!value)return"";const raw=String(value).trim();const normalized=/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)?raw:raw.replace(" ","T")+"Z";const date=new Date(normalized);if(Number.isNaN(date.getTime()))return raw.replace("T"," ").slice(0,19);const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(date);const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));return p.year+"-"+p.month+"-"+p.day+" "+p.hour+":"+p.minute+":"+p.second};
const formatBeijingMatchTime=value=>{if(!value)return"日期待定";const raw=String(value).trim();const normalized=/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)?raw:raw.replace(" ","T")+"+08:00";const date=new Date(normalized);if(Number.isNaN(date.getTime()))return raw.replace("T"," ").slice(0,16);const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(date);const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));return p.year+"-"+p.month+"-"+p.day+" "+p.hour+":"+p.minute};const msg=(id,text,kind="")=>{$(id).textContent=text;$(id).className="hint "+kind};const status=async()=>{const root=$("logs");if(!root)return;const d=await api("/api/admin/status");const rows=[...(d.jobs||[]).map(x=>({title:"导入任务 #"+x.id+" · "+x.status,detail:x.message||"",time:formatBeijingTimestamp(x.started_at)}))];root.className="log-list";root.innerHTML=rows.length?rows.map(x=>'<div class="log-row"><div>'+esc(x.title)+'<small>'+esc(x.detail)+'</small></div><time>'+esc(x.time||"")+"</time></div>").join(""):'<div class="empty-block">暂无导入记录</div>'};const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const renderSuspects=async()=>{
 const d=await api("/api/admin/players/suspects"),rows=d.data||[],root=$("suspectList");
 root.className="log-list";
 root.innerHTML=rows.length?rows.map(x=>{
  const reasons=JSON.parse(x.match_reasons||"[]").filter(Boolean).join("、");
  const person=p=>'<div class="suspect-person"><b>'+esc(x[p+"_name_zh"]||x[p+"_name"]||"")+'</b><small>'+esc(x[p+"_name_latin"]||"缺少拼音/罗马字母姓名")+'</small><small>生日：'+esc(x[p+"_birthday"]||"未填写")+' · 位置：'+esc(x[p+"_position"]||"未填写")+'</small><small>官方 ID：'+esc(x[p+"_official_id"]||"无")+'</small><div class="suspect-edit"><label>中文姓名<input id="'+p+'-zh-'+x.review_id+'" value="'+esc(x[p+"_name_zh"]||"")+'"></label><label>拼音/罗马字母姓名<input id="'+p+'-latin-'+x.review_id+'" value="'+esc(x[p+"_name_latin"]||"")+'"></label><label>出生日期<input id="'+p+'-birthday-'+x.review_id+'" value="'+esc(x[p+"_birthday"]||"")+'" placeholder="YYYY-MM-DD"></label><label>位置<select id="'+p+'-position-'+x.review_id+'"><option value="">未确认</option>'+["PG","SG","SF","PF","CENTER"].map(v=>'<option '+(x[p+"_position"]===v?"selected":"")+'>'+v+'</option>').join("")+'</select></label><button class="secondary" data-save-player="'+p+'" data-id="'+x.review_id+'" data-player="'+x[p+"_id"]+'">保存球员资料</button></div></div>';
  return '<article class="suspect-card '+(x.risk_level==="high"?"suspect-high":"")+'"><div class="suspect-title"><b>可疑球员组 #'+x.review_id+'</b><span>'+(x.risk_level==="high"?"高度可疑":"需要核实")+'</span></div><div class="suspect-compare">'+person("player_a")+person("player_b")+'</div><p class="hint">匹配原因：'+esc(reasons)+'</p><label>审核备注<input id="note-'+x.review_id+'" placeholder="可填写判断依据"></label><div class="button-row"><button data-review="same" data-id="'+x.review_id+'">确认同一人（自动保留较小 ID）</button><button class="secondary" data-review="different" data-id="'+x.review_id+'">确认不同球员</button></div></article>';
 }).join(""):'<div class="empty-block">当前没有待审核的可疑球员。</div>';
 root.querySelectorAll("button[data-save-player]").forEach(btn=>btn.onclick=async()=>{const p=btn.dataset.savePlayer,id=btn.dataset.id;try{await api("/api/admin/players/update",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:Number(btn.dataset.player),name_zh:document.getElementById(p+"-zh-"+id).value,name_latin:document.getElementById(p+"-latin-"+id).value,birthday:document.getElementById(p+"-birthday-"+id).value,position:document.getElementById(p+"-position-"+id).value})});msg("authStatus","球员资料已保存。","ok");await renderSuspects()}catch(e){alert(e.message)}});
 root.querySelectorAll("button[data-review]").forEach(btn=>btn.onclick=async()=>{
  const same=btn.dataset.review==="same";
  if(!confirm(same?"确认合并这两条球员身份？另一条记录将标记为已合并，不会物理删除。":"确认这两条记录是不同球员？"))return;
  try{await api("/api/admin/players/review",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({review_id:Number(btn.dataset.id),decision:btn.dataset.review,keep_player_id:Number(btn.dataset.keep||0),note:$("note-"+btn.dataset.id)?.value||""})});await renderSuspects()}catch(e){alert(e.message)}
 });
};

let manualMatches=[];
const renderManualMatches=()=>{const root=$("manualMatches");root.className="log-list";root.innerHTML=manualMatches.length?manualMatches.map(m=>'<label class="log-row"><span><input type="checkbox" data-match-id="'+m.id+'"> '+esc(formatBeijingMatchTime(m.match_date))+' · '+esc(m.home_team||"待定")+' vs '+esc(m.away_team||"待定")+'<small>当前轮次：'+esc(m.round_label||"未安排")+'</small></span><time>'+esc(m.status||"")+'</time></label>').join(""):'<div class="empty-block">本赛季暂无已入库比赛。</div>'};
const loadManualMatches=async()=>{const d=await api("/api/admin/matches?officialSeasonId=2286");manualMatches=d.data||[];renderManualMatches();msg("roundStatus","已加载 "+manualMatches.length+" 场比赛。","ok")};
const saveManualRound=async(clear=false)=>{const ids=[...document.querySelectorAll("#manualMatches input[data-match-id]:checked")].map(x=>Number(x.dataset.matchId));if(!ids.length)return msg("roundStatus","请先勾选比赛。","error");const label=clear?null:$("manualRoundLabel").value.trim();if(!clear&&!label)return msg("roundStatus","请输入轮次名称，或选择清空轮次。","error");try{const d=await api("/api/admin/matches/round",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({match_ids:ids,round_label:label})});msg("roundStatus","已更新 "+d.updated+" 场比赛。","ok");await loadManualMatches()}catch(e){msg("roundStatus",e.message,"error")}};
$("loadMatches").onclick=()=>loadManualMatches().catch(e=>msg("roundStatus",e.message,"error"));
$("saveRoundLabel").onclick=()=>saveManualRound(false);
$("clearRoundLabel").onclick=()=>saveManualRound(true);
const renderForeignNameReview=async()=>{
 const d=await api("/api/admin/players/foreign-name-review"),rows=d.data||[],root=$("foreignNameReview");
 root.className="log-list";
 root.innerHTML=rows.length?rows.map(p=>{
  const parsed=p.transliteration||{},parts=parsed.status==="ready"?(parsed.givenName+" · "+parsed.familyName):"无法自动拆分";
  const middle=(parsed.omittedMiddleNames||[]).join(" ");
  return '<article class="suspect-card"><b>'+esc(p.name_latin)+'</b><small>国籍：'+esc(p.nationality||"未记录")+' · 官方 ID：'+esc(p.wcba_external_id||p.official_player_id||"无")+'</small><p class="hint">首末词：'+esc(parts)+(middle?'；省略中间名：'+esc(middle):'')+'。'+esc(parsed.reason||"请核对发音后填写中文译名")+'</p><label>中文译名<input id="foreign-zh-'+p.id+'" placeholder="例如：勒布朗·哈登"></label><button data-foreign-save="'+p.id+'">保存中文译名</button></article>';
 }).join(""):'<div class="empty-block">没有待处理的外籍球员中文姓名。</div>';
 root.querySelectorAll("[data-foreign-save]").forEach(btn=>btn.onclick=async()=>{
  const id=Number(btn.dataset.foreignSave),zh=document.getElementById("foreign-zh-"+id).value.trim();
  if(!zh)return alert("请先填写中文译名");
  if(!/^[\u3400-\u9fff]+·[\u3400-\u9fff]+$/u.test(zh))return alert("中文译名必须包含两个部分，并使用一个 · 连接；只有一个部分的姓名不能通过审核。");
  if(!confirm("确认保存中文译名："+zh+"？"))return;
  try{const p=rows.find(x=>x.id===id);await api("/api/admin/players/foreign-name-review/save",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id,name_zh:zh})});msg("authStatus","外籍球员中文译名已保存。","ok");await renderForeignNameReview()}catch(e){alert(e.message)}
 });
};
$("refreshForeignNameReview")?.addEventListener("click",()=>renderForeignNameReview().catch(e=>msg("authStatus",e.message,"error")));
const renderForeignNameCleanup=async()=>{
 const d=await api("/api/admin/players/foreign-name-cleanup"),rows=d.data||[],root=$("foreignNameCleanup");
 root.className="log-list";
 root.innerHTML=rows.length?'<p class="hint">共提取 '+rows.length+' 人；可自动提出建议 '+(d.readyCount||0)+' 人。请逐条核对后保存。</p>'+rows.map(p=>{
  const c=p.cleanup||{},suggested=c.status==="ready"?c.suggested:"";
  const note=c.status==="ready"?(c.reason||"可整理"):(c.reason||"需要人工处理");
  return '<article class="suspect-card"><b>'+esc(p.name_latin)+'</b><small>当前中文名：'+esc(p.name_zh)+' · 国籍：'+esc(p.nationality)+' · 球员 ID：'+p.id+'</small><p class="hint">'+esc(note)+(c.removedParts?.length?'；拟去掉：'+esc(c.removedParts.join("、")):"")+'</p><label>整理后的中文名<input id="cleanup-zh-'+p.id+'" value="'+esc(suggested)+'" placeholder="请人工核对后填写：首名·末名"></label><button data-cleanup-save="'+p.id+'" '+(!suggested?'class="secondary"':"")+' >保存规范姓名</button></article>';
 }).join(""):'<div class="empty-block">没有找到已有中文译名的外籍 WCBA 球员。</div>';
 root.querySelectorAll("[data-cleanup-save]").forEach(btn=>btn.onclick=async()=>{
  const p=rows.find(x=>x.id===Number(btn.dataset.cleanupSave)),zh=$("cleanup-zh-"+p.id).value.trim();
  if(!zh)return alert("请填写整理后的中文姓名");
  if(!/^[\u3400-\u9fff]+·[\u3400-\u9fff]+$/u.test(zh))return alert("中文姓名必须由两个部分组成，中间使用一个 ·，不能留有其他分隔符。");
  if(!confirm("确认将“"+p.name_zh+"”修改为“"+zh+"”？"))return;
  btn.disabled=true;
  try{await api("/api/admin/players/foreign-name-cleanup/save",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:p.id,expected_name_zh:p.name_zh,name_zh:zh})});msg("authStatus","外援中文姓名已规范化。","ok");await renderForeignNameCleanup()}catch(e){alert(e.message)}finally{btn.disabled=false}
 });
};
$("refreshForeignNameCleanup")?.addEventListener("click",()=>renderForeignNameCleanup().catch(e=>msg("authStatus",e.message,"error")));
const renderIncomplete=async()=>{const d=await api("/api/admin/players/incomplete"),rows=d.data||[],root=$("incompletePlayers");root.className="log-list";root.innerHTML=rows.length?rows.map(p=>'<div class="suspect-card"><b>'+esc(p.name_zh||p.name)+'</b><small>官方 ID：'+esc(p.official_player_id||"无")+'</small><div class="suspect-edit"><label>中文姓名<input id="inc-zh-'+p.id+'" value="'+esc(p.name_zh||p.name||"")+'"></label><label>拼音/罗马字母姓名<input id="inc-latin-'+p.id+'" value="'+esc(p.name_latin||"")+'"></label><label>出生日期<input id="inc-bday-'+p.id+'" value="'+esc(p.birthday||"")+'"></label><label>位置<select id="inc-pos-'+p.id+'"><option value="">未确认</option>'+["PG","SG","SF","PF","CENTER"].map(v=>'<option '+(p.position===v?"selected":"")+'>'+v+'</option>').join("")+'</select></label><button data-incomplete-save="'+p.id+'">保存资料</button></div></div>').join(""):'<div class="empty-block">没有缺少双语姓名的球员。</div>';root.querySelectorAll("button[data-incomplete-save]").forEach(btn=>btn.onclick=async()=>{const id=btn.dataset.incompleteSave;try{await api("/api/admin/players/update",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:Number(id),name_zh:document.getElementById("inc-zh-"+id).value,name_latin:document.getElementById("inc-latin-"+id).value,birthday:document.getElementById("inc-bday-"+id).value,position:document.getElementById("inc-pos-"+id).value})});await renderIncomplete();msg("authStatus","球员资料已保存。","ok")}catch(e){alert(e.message)}})};
let workflowSeasons=[],workflowTasks=[],discoveryRunBySeason=new Map();
const taskLabelMap={player_profiles:"球员资料",player_statistics:"球员统计",team_profiles:"球队资料",season_phase:"赛季与赛段",schedules:"赛程",matches:"比赛数据",team_statistics:"球队统计",player_match_data:"球员比赛数据"};
const taskStatusLabel={queued:"排队中",running:"采集中",paused:"已暂停",completed:"已完成",partial:"部分完成",failed:"失败",cancelled:"已结束"};
const loadCollectSeasons=async()=>{
 const d=await api("/api/admin/wcba/season-progress");workflowSeasons=d.seasons||[];workflowTasks=d.tasks||[];
 const successes=workflowTasks.filter(x=>x.task_type==="season_discovery"&&x.status==="completed");discoveryRunBySeason=new Map();
 for(const t of successes){const k=String(t.official_season_id);if(!discoveryRunBySeason.has(k)||Number(t.run_id)>Number(discoveryRunBySeason.get(k).run_id))discoveryRunBySeason.set(k,t)}
 const select=$("collectSeasonSelect"),previous=select.value,availableSeasons=workflowSeasons;
 select.innerHTML=availableSeasons.map(s=>'<option value="'+esc(s.official_season_id)+'">'+esc(s.name)+'</option>').join("");
 if(availableSeasons.some(s=>String(s.official_season_id)===String(previous)))select.value=previous;else if(availableSeasons.some(s=>String(s.official_season_id)==="2286"))select.value="2286";
 renderSeasonProgress();renderDiscoverySeasonOptions();await loadCollectionTasks();
};
const renderSeasonProgress=()=>{
 const root=$("seasonCollectionProgress");if(!root)return;const selected=String($("collectSeasonSelect").value||""),rows=workflowTasks.filter(t=>String(t.official_season_id)===selected),latest=new Map();
 for(const t of rows){if(!taskLabelMap[t.task_type])continue;if(!latest.has(t.task_type)||Number(t.run_id)>Number(latest.get(t.task_type).run_id))latest.set(t.task_type,t)}
 root.innerHTML=Object.keys(taskLabelMap).map(type=>{const t=latest.get(type),label=t?taskStatusLabel[t.status]||t.status:"尚未采集",detail=t?"任务 #"+t.run_id+(t.started_at?" · "+formatBeijingTimestamp(t.started_at):"")+(t.last_error?" · "+t.last_error:""):"暂无任务记录";return '<div class="season-progress-item"><b>'+esc(taskLabelMap[type])+'</b><span class="season-progress-status '+(t?.status==="completed"?"is-complete":t?.status==="running"?"is-running":t?.status==="failed"||t?.status==="partial"?"is-warning":"")+'">'+esc(label)+'</span><small>'+esc(detail)+'</small></div>'}).join("")||"请选择已登记的赛季。";
};
const renderDiscoverySeasonOptions=()=>{
 const select=$("discoverySeasonSelect"),history=$("rediscoverHistory")?.checked===true,previous=select.value,available=workflowSeasons.filter(s=>history||!discoveryRunBySeason.has(String(s.official_season_id)));
 select.innerHTML=available.map(s=>'<option value="'+esc(s.official_season_id)+'">'+esc(s.name)+(discoveryRunBySeason.has(String(s.official_season_id))?"（已发现，可重新发现）":"（待发现）")+'</option>').join("");
 if(available.some(s=>String(s.official_season_id)===String(previous)))select.value=previous;
 $("collectSeason").disabled=!available.length;$("discoverySeasonHint").textContent=available.length?(history?"历史模式：可重新发现任何已登记赛季。":"普通模式：仅显示尚未成功发现的赛季。"):"当前没有待发现赛季；如需补查历史赛季，请勾选“显示历史赛季”。";
};
$("rediscoverHistory").addEventListener("change",renderDiscoverySeasonOptions);
const seasonSyncLog=$("seasonSyncLog"),copySeasonSyncLog=$("copySeasonSyncLog");
let seasonSyncLogText="";
const showSeasonSyncLog=(value,kind="")=>{
 seasonSyncLogText=String(value||"");
 seasonSyncLog.textContent=seasonSyncLogText;
 seasonSyncLog.className="season-sync-log "+kind;
 $("seasonSyncLogPanel").hidden=!seasonSyncLogText;
};
$("discoverSeasons").onclick=async()=>{
 const button=$("discoverSeasons");button.disabled=true;
 showSeasonSyncLog("正在连接 WCBA 官方赛季接口并同步列表…","is-running");
 try{
  const d=await api("/api/admin/wcba/seasons/discover",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
  await loadCollectSeasons();
  showSeasonSyncLog(["同步官方赛季列表完成", "发现赛季："+(d.discovered??"未知")+" 个", "新增登记："+(d.inserted??"未知")+" 个", "完成时间："+formatBeijingTimestamp(new Date().toISOString())+"（北京时间）", "接口返回："+JSON.stringify(d,null,2)].join("\n"),"is-success");
 }catch(e){
  showSeasonSyncLog(["同步官方赛季列表失败", "错误："+(e.message||String(e)), "接口："+(e.endpoint||"/api/admin/wcba/seasons/discover"), "阶段："+(e.stage||"未知"), "HTTP 状态："+(e.httpStatus||"未知"), "响应正文："+(e.responseBody||"无")].join("\n"),"is-error");
 }finally{button.disabled=false}
};
copySeasonSyncLog.onclick=async()=>{
 if(!seasonSyncLogText)return;
 const button=copySeasonSyncLog;button.disabled=true;
 try{
  let copied=false;
  try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(seasonSyncLogText);copied=true}}catch(e){}
  if(!copied){
   const area=document.createElement("textarea");area.value=seasonSyncLogText;area.setAttribute("readonly","");
   area.style.cssText="position:fixed;left:-9999px;top:0";
   document.body.appendChild(area);area.select();
   try{copied=document.execCommand("copy")}catch(e){}
   area.remove();
  }
  button.textContent=copied?"已复制":"复制失败";
 }finally{button.disabled=false;setTimeout(()=>{button.textContent="复制同步日志"},1800)}
};
const loadCollectLogs=async(runId=0,recentOnly=false)=>{const rows=[];if(recentOnly){const d=await api("/api/admin/wcba/logs?limit=30&latest=1"+(Number(runId)>0?"&run_id="+encodeURIComponent(Number(runId)):""));rows.push(...(d.data||[]))}else{for(let offset=0;;offset+=1000){const d=await api("/api/admin/wcba/logs?limit=1000&offset="+offset+(Number(runId)>0?"&run_id="+encodeURIComponent(Number(runId)):""));const page=d.data||[];rows.push(...page);if(page.length<1000)break}}const root=$("collectLogHistory"),updatedAt=formatBeijingTimestamp(new Date().toISOString()),displayRows=recentOnly?rows:rows.slice(-30).reverse();root.className="log-list";root.setAttribute("data-updated-at",updatedAt);$("collectLogUpdatedAt").textContent="最近刷新："+updatedAt+"（北京时间）";root.innerHTML=rows.length?displayRows.map(x=>'<div class="log-row"><div><b>#'+esc(x.id)+" · "+esc(x.label)+"</b><small>"+esc(x.outcome)+" · "+esc(x.endpoint_key)+" · "+esc(formatBeijingTimestamp(x.created_at))+"</small></div><time>"+esc(x.http_status||"—")+"</time></div>").join(""):'<div class="empty-block">暂无已保存的 WCBA 采集日志。</div>';return rows};
const loadMonitorHistory=async()=>{const d=await api("/api/admin/wcba/monitor/history");const root=$("monitorHistory"),rows=d.data||[];root.className=rows.length?"log-list":"empty-block";root.innerHTML=rows.length?rows.map(x=>{const c=x.changes||{};const flags=[c.seasonMode==="active"?"赛季进行中":c.seasonMode==="quiet"?"休赛期低频监测":c.seasonMode==="unknown"?"赛季状态待确认":"",c.playerIdsChanged?"球员名单变化":"",c.phaseChanged?"赛段变化":"",c.scheduleChanged?"赛程相关数据变化":"",c.skipped?"本轮跳过官方请求":""].filter(Boolean).join("、")||"未发现结构性变化";return '<article class="log-row"><div><b>监测 #'+esc(x.id)+' · '+esc(x.season_name)+' · '+esc(x.status)+'</b><small>'+esc(formatBeijingTimestamp(x.started_at))+' · 发现任务 #'+esc(x.discovered_run_id||"—")+' · '+esc(flags)+' · 创建采集任务 '+esc(x.tasks_created||0)+' 个'+(x.error_message?" · "+esc(x.error_message):"")+'</small></div><time>'+esc(x.finished_at?formatBeijingTimestamp(x.finished_at):"进行中")+'</time></article>'}).join(""):'暂无监测记录。';return rows};
$("refreshMonitorHistory").onclick=()=>loadMonitorHistory().catch(e=>msg("collectionActionStatus","读取监测记录失败："+e.message,"error"));
 const collectionTaskTypeNames={season_discovery:"赛季发现",season_full:"完整赛季采集",player_profiles:"球员资料",player_statistics:"球员统计",team_profiles:"球队资料",season_phase:"赛季与赛段",schedules:"赛程",matches:"比赛数据",team_statistics:"球队统计",player_match_data:"球员比赛数据"};
 const collectionTaskStatusNames={queued:"排队中",running:"运行中",paused:"已暂停",completed:"已完成",partial:"部分完成",failed:"失败",cancelled:"已结束"};
 let collectionTaskListCollapsed=false;
const toggleAllCollectionTasks=()=>{collectionTaskListCollapsed=!collectionTaskListCollapsed;const root=$("collectionTaskList"),button=$("toggleAllCollectionTasks");root.hidden=collectionTaskListCollapsed;button.textContent=collectionTaskListCollapsed?"展开任务列表":"整体折叠";button.setAttribute("aria-expanded",String(!collectionTaskListCollapsed))};
$("toggleAllCollectionTasks").addEventListener("click",toggleAllCollectionTasks);
const loadCollectionTasks=async()=>{
  const root=$("collectionTaskList"),openTaskIds=new Set([...root.querySelectorAll("details.collection-task-item[open]")].map(node=>node.dataset.runId));
  const [d,monitorData]=await Promise.all([api("/api/admin/tasks"),api("/api/admin/wcba/monitor/history")]);
  const monitorByDiscovery=new Map((monitorData.data||[]).filter(x=>x.discovered_run_id).map(x=>[String(x.discovered_run_id),x]));
  const selected=$("collectSeasonSelect").value||"2286";
  const selectedName=$("collectSeasonSelect").selectedOptions[0]?.textContent||"";
  const all=d.runs||[];
  const rows=all.filter(x=>{
   if(String(x.official_season_id||"")===String(selected))return true;
   if(!x.official_season_id&&selectedName&&String(x.season_name||"").includes(selectedName.split("（")[0]))return true;
   return false;
  });
  root.className=rows.length?"collection-task-list":"empty-block";
  root.innerHTML=rows.length?rows.map(x=>{
   const message=String(x.message||"");
   const monitorMatch=message.match(/监测记录\s*#(\d+)/);
   const sourceMatch=message.match(/来源发现任务\s*#(\d+)/);
   const monitorId=monitorMatch?.[1]||"";
   const sourceId=sourceMatch?.[1]||"";
   const discoveryMonitor=monitorByDiscovery.get(String(x.id));
   const monitor=monitorId?"监测 #"+monitorId:discoveryMonitor?"监测 #"+discoveryMonitor.id+" · 本次发现任务":"";
   const sourceLabel=sourceId?"来源发现任务 #"+sourceId:"";
   const total=Number(x.progress_total??x.total_players??0);
   const done=Number(x.progress_done??x.next_offset??0);
   const progress=total>0?Math.min(done,total)+"/"+total:"—";
   let taskCursor={};try{taskCursor=JSON.parse(x.cursor_json||"{}")}catch{}\n   const matchProgress=x.task_type==="matches"?" · 已开赛 "+Number(taskCursor.started_matches||0)+" 场 · 采集完成 "+Number(taskCursor.completed_matches||0)+" 场":"";\n   const counts="进度 "+progress+matchProgress+" · 请求 "+Number(x.request_count||0)+" · 成功 "+Number(x.success_count||0)+" · 失败 "+Number(x.error_count||0)+" · 快照 "+Number(x.snapshot_count||0);
   const detail=[x.season_name||selectedName,monitor,sourceLabel,counts].filter(Boolean).join(" · ");
   const longInfo=x.last_error?("错误详情："+x.last_error):"";
   const actions=x.status==="queued"?'<button type="button" class="secondary" data-collection-task-action="start" data-run-id="'+esc(x.id)+'">启动</button><button type="button" class="secondary danger" data-collection-task-action="cancel" data-run-id="'+esc(x.id)+'">结束</button>':x.status==="running"?'<button type="button" class="secondary" data-collection-task-action="pause" data-run-id="'+esc(x.id)+'">暂停</button><button type="button" class="secondary danger" data-collection-task-action="cancel" data-run-id="'+esc(x.id)+'">结束</button>':x.status==="paused"?'<button type="button" class="secondary" data-collection-task-action="resume" data-run-id="'+esc(x.id)+'">继续</button><button type="button" class="secondary danger" data-collection-task-action="cancel" data-run-id="'+esc(x.id)+'">结束</button>':x.status==="failed"||x.status==="partial"?'<button type="button" class="secondary" data-collection-task-action="retry" data-run-id="'+esc(x.id)+'">失败重试</button><button type="button" class="secondary danger" data-collection-task-action="cancel" data-run-id="'+esc(x.id)+'">结束</button>':"";
   return '<details class="collection-task-item" data-run-id="'+esc(x.id)+'"><summary><span class="collection-task-collapsed-label">任务 #'+esc(x.id)+'</span></summary><div class="collection-task-content"><div class="collection-task-expanded-head"><b>任务 #'+esc(x.id)+' · '+esc(collectionTaskTypeNames[x.task_type]||x.task_type||"采集/同步")+' · '+esc(collectionTaskStatusNames[x.status]||x.status||"未知")+'</b><small>'+esc(detail)+'</small><time>'+esc(formatBeijingTimestamp(x.started_at))+'</time></div><div class="collection-task-actions"><button type="button" class="secondary collection-task-copy">复制任务摘要</button>'+actions+'</div>'+(longInfo?'<details class="collection-task-details"><summary>查看任务错误详情</summary><pre>'+esc(longInfo)+'</pre></details>':'')+'</div></details>';
  }).join(""):'<div class="empty-block">所选赛季在最近 100 条任务记录中没有匹配的采集任务。</div>';
  root.querySelectorAll("details.collection-task-item").forEach(node=>{if(openTaskIds.has(node.dataset.runId))node.open=true});
  root.hidden=collectionTaskListCollapsed;
  renderSeasonProgress();
  root.querySelectorAll(".collection-task-copy").forEach((button,index)=>button.addEventListener("click",async()=>{
   const task=rows[index],type=collectionTaskTypeNames[task.task_type]||task.task_type||"采集/同步",status=collectionTaskStatusNames[task.status]||task.status||"未知";
   const text=["任务摘要 #"+task.id,"任务类型："+type,"状态："+status,"赛季："+(task.season_name||selectedName||""),"开始时间："+formatBeijingTimestamp(task.started_at),"进度："+(Number(task.progress_total??task.total_players??0)>0?Math.min(Number(task.progress_done??task.next_offset??0),Number(task.progress_total??task.total_players??0))+"/"+Number(task.progress_total??task.total_players??0):"—"),...(task.task_type==="matches"?(()=>{let c={};try{c=JSON.parse(task.cursor_json||"{}")}catch{}return ["已开赛比赛数："+Number(c.started_matches||0),"采集完成比赛数："+Number(c.completed_matches||0)]})():[]),"请求数："+Number(task.request_count||0),"成功数："+Number(task.success_count||0),"失败数："+Number(task.error_count||0),"快照数："+Number(task.snapshot_count||0),"任务日志："+String(task.message||""),"错误详情："+String(task.last_error||"")].join("\n");
   button.disabled=true;
   try{
    let copied=false;
    try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);copied=true}}catch(e){}
    if(!copied){const area=document.createElement("textarea");area.value=text;area.setAttribute("readonly","");area.style.cssText="position:fixed;left:-9999px;top:0";document.body.appendChild(area);area.select();try{copied=document.execCommand("copy")}catch(e){}area.remove()}
    if(copied){button.textContent="已复制";setTimeout(()=>{button.textContent="复制任务摘要"},1800)}
    else{const area=document.createElement("textarea");area.value=text;area.setAttribute("aria-label","本任务日志，请全选复制");area.style.cssText="width:100%;min-height:140px;margin-top:8px";button.parentElement.appendChild(area);area.focus();area.select();button.textContent="请手动复制文本"}
   }catch(error){button.textContent="复制失败"}
   finally{button.disabled=false}
  }));
  root.onclick=async event=>{
   const button=event.target.closest("[data-collection-task-action]");
   if(!button)return;
   const action=button.dataset.collectionTaskAction,runId=Number(button.dataset.runId);
   if(action==="cancel"&&!confirm("确定结束任务 #"+runId+"？任务将标记为已结束，不会删除已有数据、日志或官方快照；运行中的任务会在当前请求/批次安全停止后结束。结束后不能继续原任务。"))return;
   button.disabled=true;
   try{
    const result=await api("/api/admin/tasks/action",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({run_id:runId,action})});
    if(action==="cancel"){msg("collectionActionStatus","已结束任务 #"+runId+"；若此前正在运行，会在当前请求/批次结束后停止。","ok");await loadCollectionTasks()}
    else if(action==="pause"){msg("collectionActionStatus","已请求暂停任务 #"+runId+"。","ok");await loadCollectionTasks()}
    else{msg("collectionActionStatus",(action==="start"?"已启动":action==="resume"?"已继续":"已从安全游标重试")+"任务 #"+runId,"ok");await driveSavedTask(result.task);await loadCollectionTasks()}
   }catch(error){msg("collectionActionStatus","任务操作失败："+error.message,"error");button.disabled=false}
  };
  return rows;
 };
 $("refreshCollectionTasks").onclick=()=>loadCollectionTasks().catch(e=>msg("collectionActionStatus","读取采集任务失败："+e.message,"error"));
 $("collectSeasonSelect").addEventListener("change",()=>{renderSeasonProgress();loadCollectionTasks().catch(e=>msg("collectionActionStatus","读取采集任务失败："+e.message,"error"))});
let collectionRefreshInFlight=false;
const refreshCollectionWorkspace=async()=>{
 if(!authenticated||collectionRefreshInFlight||document.visibilityState==="hidden")return;
 collectionRefreshInFlight=true;
 try{
  await loadCollectionTasks();
  if($("collectHistoryPanel")?.open)await loadCollectLogs(0,true);
 }catch(error){console.warn("自动刷新采集状态失败",error)}
 finally{collectionRefreshInFlight=false}
};
setInterval(refreshCollectionWorkspace,8000);
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")refreshCollectionWorkspace()});


const formatCollectLogs=rows=>["WCBA 采集诊断日志","导出时间："+formatBeijingTimestamp(new Date().toISOString())+"（北京时间）","记录数："+rows.length,"说明：已过滤认证凭据；detail_json 保留接口结果和错误上下文。","",...rows.map(x=>{let detail={};try{detail=JSON.parse(x.detail_json||"{}")}catch(e){detail={parseError:"detail_json 解析失败",raw:x.detail_json||""}}return JSON.stringify({id:x.id,run_id:x.run_id,season_id:x.season_id,stage:x.stage,task_type:x.task_type,endpoint_key:x.endpoint_key,label:x.label,player_external_id:x.player_external_id,request_id:x.request_id,request_url:x.request_url,request_method:x.request_method,request_params:x.request_params,http_status:x.http_status,api_status:x.api_status,response_bytes:x.response_bytes,response_sha256:x.response_sha256,error_type:x.error_type,error_message:x.error_message,stack_trace:x.stack_trace,duration_ms:x.duration_ms,attempt_no:x.attempt_no,snapshot_id:x.snapshot_id,snapshot_endpoint:x.snapshot_endpoint,snapshot_parse_status:x.snapshot_parse_status,snapshot_parse_message:x.snapshot_parse_message,snapshot_response_sha256:x.snapshot_response_sha256,snapshot_response_bytes:x.snapshot_response_bytes,outcome:x.outcome,created_at:formatBeijingTimestamp(x.created_at),detail},null,2)})].join("\n");
$("copyCollectLog").onclick=async()=>{const button=$("copyCollectLog");button.disabled=true;let area=null;try{const rows=await loadCollectLogs();const exportText=formatCollectLogs(rows);if(!exportText.trim())throw new Error("当前没有可复制的采集日志");let copied=false;try{if(navigator.clipboard?.writeText) {await navigator.clipboard.writeText(exportText);copied=true}}catch(e){console.warn("Clipboard API 不可用，尝试兼容复制",e)}if(!copied){area=document.createElement("textarea");area.value=exportText;area.setAttribute("aria-label","完整采集日志，请全选复制");area.setAttribute("spellcheck","false");area.style.cssText="position:fixed;z-index:999999;inset:8% 3%;width:94%;height:84vh;box-sizing:border-box;padding:14px;background:#fff;color:#111;border:2px solid #555;border-radius:8px;opacity:1;font:12px/1.45 monospace;white-space:pre;overflow:auto";document.body.appendChild(area);area.focus();area.select();area.setSelectionRange(0,area.value.length);try{copied=document.execCommand("copy")}catch(e){console.warn("execCommand 复制失败",e)}if(copied){area.remove();area=null}else{msg("collectionActionStatus","浏览器阻止了自动复制。完整日志已展开在页面文本框中：点击文本框，选择“全选”→“复制”。","error");return}}msg("collectionActionStatus","已复制 "+rows.length+" 条完整结构化采集日志，可直接粘贴分析。","ok")}catch(e){msg("collectionActionStatus","读取或复制日志失败："+(e.message||String(e)),"error")}finally{button.disabled=false}};
$("refreshCollectLogs").onclick=()=>loadCollectLogs().catch(e=>msg("collectionActionStatus","读取采集日志失败："+e.message,"error"));
$("clearCollectStatus").onclick=()=>{$("collectStatus").textContent="";$("collectStatus").hidden=true};
$("collectSeason").onclick=async()=>{if(!authenticated)return msg("collectionActionStatus","请先登录管理员账户。","error");const seasonId=$("discoverySeasonSelect").value,seasonName=$("discoverySeasonSelect").selectedOptions[0]?.textContent||seasonId;if(!seasonId)return msg("collectionActionStatus","当前没有可发现的赛季。","error");const button=$("collectSeason"),out=$("collectStatus");if(!confirm("仅执行 "+seasonName+" 的赛季发现：识别官方赛段上下文和球员 ID，不启动其他采集任务。是否继续？"))return;button.disabled=true;out.hidden=false;out.textContent="正在发现官方赛季、赛段信息与球员 ID…";try{collectStage="赛季发现";const d=await api("/api/admin/wcba/collect",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({season_id:seasonId})});collectRequestId=d.requestId||"";const sourceRunId=Number(d.runId||0);out.textContent=["赛季发现完成","赛季："+seasonName,"来源任务编号："+(sourceRunId||"未生成"),"官方 phaseId："+(d.phaseId||"未识别"),"球员 ID 数："+(d.playerIdsCollected??d.playerIds?.length??0),"原始快照数："+(d.snapshotsSaved??0),"失败接口数："+(d.errors??0),"请求编号："+(d.requestId||"无"),"", "后续请使用来源任务编号启动七类独立采集器。赛季发现不会自动采集比赛、球员详情或球队统计。"].join("\n");msg("collectionActionStatus",sourceRunId?"赛季发现已完成，来源任务已自动关联到该赛季。":"赛季发现已执行，但未生成可用来源任务，请检查日志。",sourceRunId?"ok":"error");await loadCollectSeasons();if(sourceRunId){$("collectSeasonSelect").value=seasonId;renderSeasonProgress();await loadCollectionTasks()}}catch(e){out.textContent="赛季发现失败："+e.message+"\n请求编号："+(e.requestId||collectRequestId||"无")+"\n阶段："+(e.serverStage||e.stage||collectStage);msg("collectionActionStatus",e.message,"error")}finally{button.disabled=false}};
$("backfillPlayerProfiles")?.addEventListener("click",async()=>{const button=$("backfillPlayerProfiles");button.disabled=true;try{if(!authenticated)throw Error("请先登录管理员账户");const d=await api("/api/admin/wcba/backfill-players",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({limit:500})});msg("authStatus","历史档案回填完成：读取 "+d.scanned+" 条，成功写入 "+d.imported+" 条，跳过 "+d.skipped+" 条；WCBA 正式球员记录 "+d.wcbaPlayersInDb+" 人。","ok");if(d.errors?.length)console.warn("球员档案回填异常",d.errors);await status()}catch(e){msg("authStatus","历史档案回填失败："+e.message,"error")}finally{button.disabled=false}});
$("scanPlayers").onclick=async()=>{try{const d=await api("/api/admin/players/scan",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});msg("authStatus","扫描完成：发现 "+d.scanned+" 组候选，新增 "+d.created+" 组待审核记录。","ok");await renderSuspects()}catch(e){if(!authenticated){$("setupFields").hidden=true;$("loginFields").hidden=false;$("connect").hidden=false;$("logout").hidden=true}msg("authStatus","管理员状态检查失败："+e.message+(authenticated?"":"。已显示登录表单；请检查认证接口、Worker 部署和数据库连接。"),"error")}};
$("refreshSuspects").onclick=()=>renderSuspects().catch(e=>msg("authStatus",e.message,"error"));
const authInit=async()=>{try{const s=await api("/api/auth/status");$("setupFields").hidden=!s.setupRequired;$("loginFields").hidden=s.setupRequired;const me=await api("/api/auth/me");authenticated=me.authenticated;$("connect").hidden=authenticated;$("logout").hidden=!authenticated;if(authenticated){$("authStatus").textContent="已登录："+me.username+"（会话有效期 7 天）";$("authStatus").className="hint ok";$("setupFields").hidden=true;$("loginFields").hidden=true;await status();await loadCollectSeasons();await renderSuspects();await renderIncomplete()}else{$("authStatus").textContent=s.setupRequired?"尚未创建管理员账户，请先完成一次性初始化。":"请输入管理员账户和密码登录。"}}catch(e){msg("authStatus",e.message,"error")}};
$("connect").onclick=async()=>{const button=$("connect"),setup=!$("setupFields").hidden;const body=setup?{bootstrap_key:$("bootstrapKey").value,username:$("username").value,password:$("password").value}:{username:$("loginUsername").value.trim(),password:$("loginPassword").value};if(!body.username||!body.password){msg("authStatus","请填写管理员用户名和密码。","error");return}button.disabled=true;button.textContent=setup?"正在创建账户…":"正在验证登录…";msg("authStatus",setup?"正在提交管理员初始化请求…":"已点击登录，正在连接认证接口，请稍候…","");try{const d=await api(setup?"/api/auth/setup":"/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});if(setup){$("setupFields").hidden=true;$("loginFields").hidden=false;$("loginUsername").value=body.username;msg("authStatus","管理员账户创建成功，请使用刚创建的账户登录。","ok")}else{authenticated=true;$("connect").hidden=true;$("logout").hidden=false;$("loginFields").hidden=true;msg("authStatus","登录成功，会话有效期 7 天。","ok");try{await status();await loadCollectSeasons();await renderSuspects();await renderIncomplete()}catch(e){msg("authStatus","登录成功，但后台数据加载失败："+e.message,"error")}}}catch(e){msg("authStatus",e.message,"error")}finally{button.disabled=false;button.textContent=setup?"登录管理员":"登录管理员"}};
$("logout").onclick=async()=>{try{await api("/api/auth/logout",{method:"POST"});authenticated=false;$("connect").hidden=false;$("logout").hidden=true;$("loginFields").hidden=false;msg("authStatus","已退出登录。","ok")}catch(e){msg("authStatus",e.message,"error")}};
authInit();$("file").onchange=async e=>{const f=e.target.files[0];if(f){if(f.size>1048576){msg("importStatus","文件超过 1 MiB。","error");return}$("payload").value=await f.text()}};$("preview").onclick=()=>{try{const p=JSON.parse($("payload").value);if(p.schema_version!==1||!p.season?.name||!p.season?.competition_id||!p.season?.official_season_id)throw Error("缺少 schema_version 或赛季必要字段");for(const k of ["teams","players","matches","player_season_stats","standings","rankings"])if(p[k]!==undefined&&!Array.isArray(p[k]))throw Error(k+" 必须为数组");msg("importStatus","JSON 语法及基本结构通过。球队 "+(p.teams?.length||0)+"，球员 "+(p.players?.length||0)+"，比赛 "+(p.matches?.length||0)+"。","ok")}catch(e){msg("importStatus",e.message,"error")}};$("import").onclick=async()=>{try{if(!authenticated)throw Error("请先登录管理员账户");const raw=$("payload").value;if(!raw.trim())throw Error("请先选择或粘贴 JSON");if(new Blob([raw]).size>1048576)throw Error("JSON 超过 1 MiB");JSON.parse(raw);$("import").disabled=true;msg("importStatus","正在写入 D1…");const d=await api("/api/admin/import",{method:"POST",headers:{"Content-Type":"application/json"},body:raw});msg("importStatus","导入完成。媒体存储：GitHub Pages；数据库操作数："+d.statements,"ok");await status()}catch(e){msg("importStatus",e.message,"error")}finally{$("import").disabled=false}};$("refresh")?.addEventListener("click",()=>status().catch(e=>msg("authStatus",e.message,"error")))
const dataRoot=$("dataWorkspace");
async function showData(){
 const table=$("dataTable").value,q=$("dataQuery").value.trim();
 const d=await api("/api/admin/data?table="+encodeURIComponent(table)+"&q="+encodeURIComponent(q));
 dataRoot.className="log-list";
 const keyFields={player_season_stats:["season_id","player_id","phase_id","count_type"],team_standings:["season_id","phase_id","team_id"],player_rankings:["season_id","phase_id","category","player_id"],team_seasons:["season_id","team_id"],match_period_scores:["match_id","period"],team_match_stats:["match_id","team_id"],player_match_stats:["match_id","player_id"],match_score_events:["match_id","event_index"]};
 dataRoot.innerHTML=(d.data||[]).length?d.data.map(row=>{const fields=keyFields[table]||[],key=Object.fromEntries(fields.map(k=>[k,row[k]]));return '<article class="log-row"><div><b>#'+esc(row.id??JSON.stringify(key))+' · '+esc(row.name||row.official_match_id||row.official_player_id||row.official_season_id||row.endpoint||"记录")+'</b><small>'+esc(JSON.stringify(row))+'</small></div><div class="button-row"><button class="secondary" data-edit-record="'+esc(JSON.stringify(row))+'">编辑</button><button class="secondary" data-delete-record="'+esc(String(row.id??""))+'" data-delete-key="'+esc(JSON.stringify(key))+'">删除</button></div></article>'}).join(""):'<div class="empty-block">没有匹配记录。</div>';
 dataRoot.querySelectorAll("[data-edit-record]").forEach(b=>b.onclick=()=>{const row=JSON.parse(b.dataset.editRecord),fields=keyFields[table]||[];$("dataRecord").value=JSON.stringify(row,null,2);$("addData").textContent="保存编辑";if(row.id){$("addData").dataset.editId=row.id;delete $("addData").dataset.editKey}else{$("addData").dataset.editKey=JSON.stringify(Object.fromEntries(fields.map(k=>[k,row[k]])));delete $("addData").dataset.editId}});
 dataRoot.querySelectorAll("[data-delete-record]").forEach(b=>b.onclick=async()=>{if(!confirm("删除该记录？记录会进入30天回收站。"))return;try{const id=Number(b.dataset.deleteRecord),key=JSON.parse(b.dataset.deleteKey||"{}");await api("/api/admin/data",{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({table,...(id>0?{id}:{key})})});await showData()}catch(e){alert(e.message)}});
}
$("loadData").onclick=()=>showData().catch(e=>msg("authStatus",e.message,"error"));
$("addData").onclick=async()=>{try{const table=$("dataTable").value,record=JSON.parse($("dataRecord").value||"{}"),id=Number($("addData").dataset.editId||0),key=$("addData").dataset.editKey?JSON.parse($("addData").dataset.editKey):null;if(id){delete record.id;await api("/api/admin/data",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({table,id,record})})}else if(key){await api("/api/admin/data",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({table,key,record})})}else{await api("/api/admin/data",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({table,record})})}$("dataRecord").value="";$("addData").textContent="新增记录";delete $("addData").dataset.editId;delete $("addData").dataset.editKey;await showData();msg("authStatus","数据已保存。","ok")}catch(e){msg("authStatus","保存失败："+e.message,"error")}};
$("loadTrash").onclick=async()=>{try{const d=await api("/api/admin/trash");dataRoot.className="log-list";dataRoot.innerHTML=(d.data||[]).map(x=>'<article class="log-row"><div><b>#'+x.id+' · '+esc(x.table_name)+' / '+esc(x.record_id)+'</b><small>删除：'+esc(formatBeijingTimestamp(x.deleted_at))+' · 到期：'+esc(formatBeijingTimestamp(x.purge_after))+'</small></div><button class="secondary" data-restore-trash="'+x.id+'">恢复</button></article>').join("")||'<div class="empty-block">回收站为空。</div>';dataRoot.querySelectorAll("[data-restore-trash]").forEach(b=>b.onclick=async()=>{try{await api("/api/admin/trash/restore",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:Number(b.dataset.restoreTrash)})});$("loadTrash").click()}catch(e){alert(e.message)}})}catch(e){msg("authStatus",e.message,"error")}};
$("loadQuality").onclick=async()=>{try{const d=await api("/api/admin/quality");dataRoot.className="log-list";dataRoot.innerHTML=d.checks.map(x=>'<article class="log-row"><div><b>'+esc(x.title)+' · '+x.count+' 条</b><small>'+esc(JSON.stringify(x.rows))+'</small>'+(x.title==="球员缺少官方 ID"?'<div class="button-row"><button class="secondary" data-quality-repair="player_official_id_from_mapping">从官方 ID 映射安全回填</button></div>':"")+'</div></article>').join("")}catch(e){msg("authStatus",e.message,"error")}};

const independentTaskDefinitions=[
 ["player_profiles","startPlayerProfiles","球员资料"],
 ["team_profiles","startTeamProfiles","球队资料"],
 ["season_phase","startSeasonPhase","赛季与赛段"],
 ["schedules","startSchedules","赛程"],
 ["team_statistics","startTeamStatistics","球队统计"],
 ["player_statistics","startPlayerStatistics","球员统计"],
 ["matches","startMatches","比赛数据"],
 ["player_match_data","startPlayerMatchData","球员比赛数据"]
];
const independentTaskControls=$("independentTaskControls");
independentTaskControls.className="independent-task-columns";
const renderTaskButton=([type,id,label])=>'<button id="'+id+'" class="secondary" type="button">启动'+label+'采集</button>';
independentTaskControls.innerHTML='<div class="independent-task-column" aria-label="基础资料与赛程采集">'+independentTaskDefinitions.slice(0,4).map(renderTaskButton).join("")+'</div><div class="independent-task-column" aria-label="统计与比赛数据采集">'+independentTaskDefinitions.slice(4).map(renderTaskButton).join("")+'</div>';

async function startIndependentTask(taskType){
 if(!authenticated)return msg("collectionActionStatus","请先登录管理员账户。","error");
 const selectedSeason=String($("collectSeasonSelect").value||"");
 const sourceRunId=Number(discoveryRunBySeason.get(selectedSeason)?.run_id||0);
 if(!sourceRunId)return msg("collectionActionStatus","所选赛季没有成功的发现记录，请先完成赛季发现。","error");
 try{
  const d=await api("/api/admin/wcba/tasks/start",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({source_run_id:sourceRunId,task_type:taskType})});
  msg("collectionActionStatus","已创建独立任务 #"+d.run_id+"（"+taskType+"）。来源赛季："+$("collectSeasonSelect").selectedOptions[0]?.textContent,"ok");
  await driveSavedTask({run_id:d.run_id,total_players:d.total_players,next_offset:0,task_type:taskType});
  await loadCollectSeasons();
 }catch(e){msg("collectionActionStatus",e.message+(e.migrationRequired?"；数据库迁移 0015 尚未生效。":""),"error")}
}
for(const [taskType,buttonId] of independentTaskDefinitions){
 $(buttonId).onclick=()=>startIndependentTask(taskType);
}
let allTasksSchedulerActive=false;
async function driveSavedTask(task,options={}){
 const out=$("collectStatus"),quiet=options.quiet===true;msg("collectionActionStatus","正在执行任务 #"+task.run_id+"（"+(collectionTaskTypeNames[task.task_type]||task.task_type)+"）；进度与日志自动刷新。","ok");
 let offset=Number(task.next_offset||0),total=Number(task.total_players||1),done=false,lastResult=null,transientRetries=0;
 if(!quiet){out.hidden=false;out.textContent="继续任务 #"+task.run_id+"，从 "+offset+"/"+total+" 恢复…";}
 while(!done){
  let b;const previousOffset=offset;
  try{
   b=await api("/api/admin/wcba/tasks/run",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({run_id:task.run_id})});
   transientRetries=0;
   lastResult=b;offset=Number(b.nextOffset??offset);total=Number(b.total??total);done=Boolean(b.done);
   const line="任务 #"+task.run_id+"（"+task.task_type+"）："+offset+"/"+total+"；状态："+(b.status||"运行中")+"；本批请求："+(b.requestCount??"—")+"；成功："+(b.successCount??"—")+"；失败："+(b.errorCount??b.errors??0)+"；快照："+(b.snapshotCount??b.snapshotsSaved??"—")+(b.error?"；错误："+b.error:"");
   if(!quiet)out.textContent=line;
   if(typeof options.onProgress==="function")options.onProgress(line);
   task.next_offset=offset;
   if(b.status==="paused"&&(b.requestsPaused===true||Number(b.retryAfterSeconds)>0)){
    const waitSeconds=Math.max(1,Math.min(3600,Number(b.retryAfterSeconds)||30));
    const pauseLine=line+"；官方接口保护暂停，约 "+Math.ceil(waitSeconds/60)+" 分钟后自动恢复。";
    if(!quiet)out.textContent=pauseLine;
    if(typeof options.onProgress==="function")options.onProgress(pauseLine);
    await new Promise(resolve=>setTimeout(resolve,waitSeconds*1000));
    await api("/api/admin/tasks/action",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({run_id:task.run_id,action:"resume"})});
    done=false;
   }else if(b.status==="paused"||b.status==="failed"||b.status==="cancelled"||b.ok===false)done=true;
   else if(!done&&offset===previousOffset&&!b.requestCount){
    const stalled=line+"；任务没有推进进度，已停止自动循环，请检查日志。";
    if(!quiet)out.textContent=stalled;
    if(typeof options.onProgress==="function")options.onProgress(stalled);
    done=true;
   }
  }catch(error){
   const retryable=!error.httpStatus||[408,429,500,502,503,504].includes(Number(error.httpStatus));
   if(retryable&&transientRetries<4){
    transientRetries++;
    const delaySeconds=[2,5,10,20][transientRetries-1];
    const line="任务 #"+task.run_id+"（"+task.task_type+"）请求暂时失败："+(error.message||String(error))+"；"+delaySeconds+" 秒后第 "+transientRetries+" 次重试。";
    lastResult={ok:false,status:"retrying",error:error.message||String(error)};
    if(!quiet)out.textContent=line;
    if(typeof options.onProgress==="function")options.onProgress(line);
    await new Promise(resolve=>setTimeout(resolve,delaySeconds*1000));
    done=false;
   }else{
    const line="任务 #"+task.run_id+"（"+task.task_type+"）请求失败："+(error.message||String(error))+"；自动重试次数已用尽或错误不可重试，正在刷新服务端任务状态和日志。";
    lastResult={ok:false,status:"unknown",error:error.message||String(error)};
    if(!quiet)out.textContent=line;
    if(typeof options.onProgress==="function")options.onProgress(line);
    done=true;
   }
  }finally{
   await Promise.all([
    loadCollectLogs(0,true).catch(error=>console.warn("刷新本任务实时采集日志失败",error)),
    loadCollectionTasks().catch(error=>console.warn("刷新任务状态失败",error))
   ]);
  }
 }
 return lastResult||{status:"unknown",done:false};
}
async function runTaskPool(tasks,concurrency,onProgress){
 let cursor=0;
 const workers=Array.from({length:Math.min(concurrency,tasks.length)},async()=>{
  while(cursor<tasks.length){
   const task=tasks[cursor++];
   try{
    await api("/api/admin/tasks/action",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({run_id:task.run_id,action:"start"})});
    await driveSavedTask(task,{quiet:true,onProgress});
   }catch(error){
    onProgress("任务 #"+task.run_id+"（"+task.task_type+"）启动/执行异常："+(error.message||String(error)));
    await Promise.all([
     loadCollectLogs(0,true).catch(logError=>console.warn("刷新失败任务日志失败",logError)),
     loadCollectionTasks().catch(statusError=>console.warn("刷新失败任务状态失败",statusError))
    ]);
   }
  }
 });
 await Promise.all(workers);
}
async function startAllIndependentTasks(){
 if(!authenticated)return msg("collectionActionStatus","请先登录管理员账户。","error");
 if(allTasksSchedulerActive)return msg("collectionActionStatus","多任务调度器正在运行，请等待当前批次完成。","error");
 const season=String($("collectSeasonSelect").value||"");
 const sourceRunId=Number(discoveryRunBySeason.get(season)?.run_id||0);
 if(!sourceRunId)return msg("collectionActionStatus","所选赛季没有成功的发现记录，请先完成赛季发现。","error");
 if(!confirm("将按依赖关系启动该赛季全部七类采集任务。基础任务分 3 个执行通道交错调度；球员统计等待球员资料和赛段完成，比赛数据等待赛程完成。所有官方请求仍共用每秒约 1 次、每分钟最多 60 次的全局限速。是否开始？"))return;
 allTasksSchedulerActive=true;
 const status=$("collectStatus");status.hidden=false;msg("collectionActionStatus","七类采集调度已启动；详细进度见下方“当前执行进度”，单项日志统一收录在历史采集日志中。","ok");
 const progress=[];
 const report=line=>{progress.push(line);status.textContent="多任务调度进行中（最多 3 个任务执行通道；官方接口共享限速）\n"+progress.slice(-12).join("\n");};
 $("startAllIndependentTasks").disabled=true;
 try{
  const baseTypes=["player_profiles","team_profiles","season_phase","schedules","team_statistics"];
  const dependentTypes=["player_statistics","matches"];
  async function createTasks(types){
   const created=[];
   for(const type of types){
    try{
     const d=await api("/api/admin/wcba/tasks/start",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({source_run_id:sourceRunId,task_type:type,defer_start:true})});
     created.push({run_id:d.run_id,total_players:d.total_players,next_offset:0,task_type:type});
     report("已创建 "+type+" 任务 #"+d.run_id);
    }catch(error){report(type+" 未新建："+(error.message||String(error)));}
   }
   return created;
  }
  report("第一阶段：启动球员资料、球队资料、赛季赛段、赛程和球队统计。");
  const baseTasks=await createTasks(baseTypes);
  await runTaskPool(baseTasks,3,report);
  await loadCollectSeasons();
  const latestTaskByType=new Map();
  for(const task of workflowTasks){if(!latestTaskByType.has(task.task_type))latestTaskByType.set(task.task_type,task);}
  const completedTypes=new Set([...latestTaskByType.values()].filter(t=>t.status==="completed").map(t=>t.task_type));
  const ready=[];
  if(completedTypes.has("player_profiles")&&completedTypes.has("season_phase"))ready.push("player_statistics");
  else report("球员统计暂缓：球员资料或赛段任务未完成。");
  if(completedTypes.has("schedules"))ready.push("matches");
  else report("比赛数据暂缓：赛程任务未完成。");
  if(ready.length){
   report("第二阶段：启动满足依赖条件的 "+ready.join("、")+"。");
   const dependentTasks=await createTasks(ready);
   await runTaskPool(dependentTasks,2,report);
  }
  await loadCollectSeasons();
  await $("loadTasks").onclick();
  report("本轮调度结束。请检查七类任务状态；因依赖未满足而暂缓的任务可在前置任务完成后单独启动。");
  msg("collectionActionStatus","多任务调度已结束；各任务独立记录状态和断点。","ok");
 }catch(error){
  report("调度器异常："+(error.message||String(error)));
  msg("collectionActionStatus","多任务调度异常："+(error.message||String(error)),"error");
 }finally{
  allTasksSchedulerActive=false;
  $("startAllIndependentTasks").disabled=false;
 }
}
$("startAllIndependentTasks").onclick=startAllIndependentTasks;
$("loadTasks").onclick=async()=>{try{const d=await api("/api/admin/tasks");dataRoot.className="log-list";const rows=[...(d.runs||[]).map(x=>({...x,kind:"采集/同步"})),...(d.jobs||[]).map(x=>({...x,kind:"导入"}))];dataRoot.innerHTML=rows.map(x=>{const action=!Number(x.total_players)?"":x.status==="queued"?'<button class="secondary" data-task-action="start" data-run-id="'+x.id+'">启动</button>':x.status==="running"?'<button class="secondary" data-task-action="pause" data-run-id="'+x.id+'">暂停</button>':x.status==="paused"?'<button class="secondary" data-task-action="resume" data-run-id="'+x.id+'">继续</button>':x.status==="failed"||x.status==="partial"?'<button class="secondary" data-task-action="retry" data-run-id="'+x.id+'">失败重试</button>':"";return '<article class="log-row"><div><b>'+esc(x.kind)+' #'+x.id+' · '+esc(x.task_type||"season_full")+' · '+esc(x.status)+'</b><small>'+esc(x.message)+' · 已读 '+esc(x.records_read??x.processed??0)+' / 写入 '+esc(x.records_written??0)+' / 进度 '+esc((x.next_offset??0)+"/"+(x.total_players??"—"))+' / 请求 '+esc(x.request_count??0)+' / 成功 '+esc(x.success_count??0)+' / 失败 '+esc(x.error_count??0)+' / 快照 '+esc(x.snapshot_count??0)+' '+esc(x.last_error||"")+'</small><div class="button-row">'+action+'</div></div><time>'+esc(formatBeijingTimestamp(x.started_at))+'</time></article>'}).join("")||'<div class="empty-block">暂无任务。</div>'}catch(e){msg("authStatus",e.message,"error")}};
dataRoot.addEventListener("click",async e=>{const button=e.target.closest("[data-quality-repair]");if(!button)return;button.disabled=true;try{const d=await api("/api/admin/quality/repair",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({type:button.dataset.qualityRepair})});msg("authStatus","安全修复完成：回填 "+d.updated+" 条。","ok");await $("loadQuality").onclick()}catch(err){msg("authStatus","修复失败："+err.message,"error")}finally{button.disabled=false}});
dataRoot.addEventListener("click",async e=>{const button=e.target.closest("[data-task-action]");if(!button)return;button.disabled=true;try{const action=button.dataset.taskAction,runId=Number(button.dataset.runId);const d=await api("/api/admin/tasks/action",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({run_id:runId,action})});if(action==="pause"){msg("authStatus","已请求暂停任务 #"+runId+"；当前单球员批次结束后生效。","ok");await $("loadTasks").onclick()}else{msg("authStatus",(action==="retry"?"已从安全游标重试":action==="start"?"已启动":"已继续")+"任务 #"+runId,"ok");await driveSavedTask(d.task)}}catch(err){msg("authStatus",err.message,"error")}finally{button.disabled=false}});

})();