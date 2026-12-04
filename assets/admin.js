(()=>{const $=id=>document.getElementById(id);let authenticated=false;let collectStage="尚未开始";let collectRequestId="";const api=async(path,options={})=>{let r;try{r=await fetch(path,{credentials:"same-origin",...options,headers:{...(options.headers||{})}})}catch(e){const x=new Error("网络请求失败："+(e?.message||String(e)));x.stage=collectStage;x.endpoint=path;throw x}const raw=await r.text();let data={};try{data=raw?JSON.parse(raw):{}}catch{data={rawBody:raw.slice(0,1600),parseError:"服务器响应不是 JSON"}}if(!r.ok){const detail=data.message||data.error||data.rawBody||"服务器未返回错误正文";const x=new Error("HTTP "+r.status+"："+String(detail).slice(0,1600));x.httpStatus=r.status;x.responseBody=raw.slice(0,1600);x.requestId=data.requestId||"";x.serverStage=data.stage||"";x.errorType=data.errorType||"";x.stack=data.stack||"";x.endpoint=path;x.stage=collectStage;throw x}return data};const msg=(id,text,kind="")=>{$(id).textContent=text;$(id).className="hint "+kind};const status=async()=>{const d=await api("/api/admin/status");const rows=[...(d.jobs||[]).map(x=>({title:"导入任务 #"+x.id+" · "+x.status,detail:x.message||"",time:x.started_at}))];$("logs").className="log-list";$("logs").innerHTML=rows.length?rows.map(x=>'<div class="log-row"><div>'+esc(x.title)+'<small>'+esc(x.detail)+'</small></div><time>'+esc(x.time||"")+'</time></div>').join(""):'<div class="empty-block">暂无导入记录</div>'};const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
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
const renderManualMatches=()=>{const root=$("manualMatches");root.className="log-list";root.innerHTML=manualMatches.length?manualMatches.map(m=>'<label class="log-row"><span><input type="checkbox" data-match-id="'+m.id+'"> '+esc((m.match_date||"日期待定").slice(0,16))+' · '+esc(m.home_team||"待定")+' vs '+esc(m.away_team||"待定")+'<small>当前轮次：'+esc(m.round_label||"未安排")+'</small></span><time>'+esc(m.status||"")+'</time></label>').join(""):'<div class="empty-block">本赛季暂无已入库比赛。</div>'};
const loadManualMatches=async()=>{const d=await api("/api/admin/matches?officialSeasonId=2286");manualMatches=d.data||[];renderManualMatches();msg("roundStatus","已加载 "+manualMatches.length+" 场比赛。","ok")};
const saveManualRound=async(clear=false)=>{const ids=[...document.querySelectorAll("#manualMatches input[data-match-id]:checked")].map(x=>Number(x.dataset.matchId));if(!ids.length)return msg("roundStatus","请先勾选比赛。","error");const label=clear?null:$("manualRoundLabel").value.trim();if(!clear&&!label)return msg("roundStatus","请输入轮次名称，或选择清空轮次。","error");try{const d=await api("/api/admin/matches/round",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({match_ids:ids,round_label:label})});msg("roundStatus","已更新 "+d.updated+" 场比赛。","ok");await loadManualMatches()}catch(e){msg("roundStatus",e.message,"error")}};
$("loadMatches").onclick=()=>loadManualMatches().catch(e=>msg("roundStatus",e.message,"error"));
$("saveRoundLabel").onclick=()=>saveManualRound(false);
$("clearRoundLabel").onclick=()=>saveManualRound(true);
const renderIncomplete=async()=>{const d=await api("/api/admin/players/incomplete"),rows=d.data||[],root=$("incompletePlayers");root.className="log-list";root.innerHTML=rows.length?rows.map(p=>'<div class="suspect-card"><b>'+esc(p.name_zh||p.name)+'</b><small>官方 ID：'+esc(p.official_player_id||"无")+'</small><div class="suspect-edit"><label>中文姓名<input id="inc-zh-'+p.id+'" value="'+esc(p.name_zh||p.name||"")+'"></label><label>拼音/罗马字母姓名<input id="inc-latin-'+p.id+'" value="'+esc(p.name_latin||"")+'"></label><label>出生日期<input id="inc-bday-'+p.id+'" value="'+esc(p.birthday||"")+'"></label><label>位置<select id="inc-pos-'+p.id+'"><option value="">未确认</option>'+["PG","SG","SF","PF","CENTER"].map(v=>'<option '+(p.position===v?"selected":"")+'>'+v+'</option>').join("")+'</select></label><button data-incomplete-save="'+p.id+'">保存资料</button></div></div>').join(""):'<div class="empty-block">没有缺少双语姓名的球员。</div>';root.querySelectorAll("button[data-incomplete-save]").forEach(btn=>btn.onclick=async()=>{const id=btn.dataset.incompleteSave;try{await api("/api/admin/players/update",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:Number(id),name_zh:document.getElementById("inc-zh-"+id).value,name_latin:document.getElementById("inc-latin-"+id).value,birthday:document.getElementById("inc-bday-"+id).value,position:document.getElementById("inc-pos-"+id).value})});await renderIncomplete();msg("authStatus","球员资料已保存。","ok")}catch(e){alert(e.message)}})};
$("copyCollectLog").onclick=async()=>{const out=$("collectStatus"),text=out.textContent||"";if(!text.trim())return msg("authStatus","当前没有可复制的采集日志。","error");try{if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(text)}else{const area=document.createElement("textarea");area.value=text;area.setAttribute("readonly","");area.style.position="fixed";area.style.opacity="0";document.body.appendChild(area);area.select();const ok=document.execCommand("copy");area.remove();if(!ok)throw new Error("浏览器未允许复制，请长按日志文字手动复制。")}msg("authStatus","采集日志已复制，可以直接粘贴发送。","ok")}catch(e){msg("authStatus",e.message||"复制失败，请长按日志文字手动复制。","error")}};
$("collectSeason").onclick=async()=>{
 collectStage="检查是否有未完成的采集任务";collectRequestId="";
 if(!authenticated)return msg("authStatus","请先登录管理员账户。","error");
 const out=$("collectStatus"),button=$("collectSeason");button.disabled=true;
 try{
  let taskId="",task=null,init=null;
  const latest=await api("/api/admin/wcba/collect",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({season_id:"2286",action:"latest"})});
  if(latest.task){
   const t=latest.task;
   if(!confirm("发现未完成的采集任务："+t.next_offset+"/"+t.total_players+"。是否从已保存进度继续？"))return;
   taskId=t.id;task=t;
  }else{
   if(!confirm("开始采集 WCBA 2026-2027 赛季官方接口数据？采集进度将保存在服务器，可中断续采。"))return;
   collectStage="基础采集请求：赛段、赛程菜单、球员列表、球队排名";
   out.textContent="正在采集菜单、赛程和球员列表…";
   init=await api("/api/admin/wcba/collect",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({season_id:"2286"})});
   collectRequestId=init.requestId||"";
   taskId=init.taskId||"";
   const lines=["请求编号："+(init.requestId||"未提供"),"初始化状态："+init.status,"已保存快照："+init.snapshotsSaved,"赛程比赛候选数："+(init.matchesFound??"未识别"),"球员 ID 数："+(init.playerIdsCollected??"未识别"),"候选数组记录数："+init.recordsDetected+"（不是正式入库数量）","初始化失败接口数："+init.errors,"赛段 ID："+(init.phaseId||"未从官方响应识别")];
   out.textContent=lines.join("\n")+"\n\n"+(init.results||[]).map(x=>(x.ok?"✓ ":"✕ ")+x.key+"："+(x.ok?(x.recordsDetected+" 条候选记录"):(x.error||"失败"))).join("\n");
   if(!taskId)throw new Error("基础采集未创建可续接任务。请检查初始化结果和球员 ID 数。");
   task={id:taskId,next_offset:0,total_players:init.playerIdsCollected||0,status:"running"};
  }
  let cursor=Number(task.next_offset||0),recovering=false;
  while(true){
   collectStage="可续接球员任务 "+taskId+"，进度 "+cursor+"/"+task.total_players;
   try{
    const body={season_id:"2286",task_id:taskId,action:task.status==="paused"?"resume":"step"};
    const b=await api("/api/admin/wcba/collect",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    task=b.task||task;cursor=Number(task.next_offset??b.nextOffset??cursor);recovering=false;
   }catch(stepError){
    if(stepError.httpStatus&&stepError.httpStatus!==409)throw stepError;
    recovering=true;
    out.textContent="采集请求连接中断，正在查询服务器保存的进度…\n任务："+taskId+"\n当前进度："+cursor+"/"+task.total_players;
    let recovered=false;
    for(let attempt=0;attempt<30;attempt++){
     await new Promise(resolve=>setTimeout(resolve,5000));
     const state=await api("/api/admin/wcba/collect",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({season_id:"2286",task_id:taskId,action:"status"})});
     task=state.task||task;
     const serverOffset=Number(task.nextOffset??task.next_offset??cursor);
     if(serverOffset>cursor){cursor=serverOffset;recovered=true;break;}
     if(task.status==="completed"||task.status==="paused"){cursor=serverOffset;recovered=true;break;}
     const leaseUntil=Number(task.leaseUntil??task.lease_until??0);
     if(!leaseUntil||leaseUntil<=Math.floor(Date.now()/1000)){recovered=true;break;}
    }
    if(!recovered)throw stepError;
    if(task.status==="completed"||task.status==="paused")break;
    continue;
   }
   const current=task;
   const done=String(current.status)==="completed"||cursor>=Number(current.total_players||0);
   out.textContent="持久化采集任务："+taskId+"\n"+
    "球员详情进度："+cursor+"/"+current.total_players+"\n"+
    "球员档案已完成："+current.profiles_completed+"；正式入库："+current.profiles_upserted+"\n"+
    "统计响应："+current.statistics_completed+"；统计记录写入："+current.stats_rows_written+"\n"+
    "新增快照："+current.snapshots_saved+"；复用快照："+current.snapshots_reused+"\n"+
    "失败请求："+current.errors+"\n任务状态："+current.status+
    (current.last_error?"\n最近错误："+current.last_error:"");
   if(done)break;
   if(current.status==="paused"){msg("authStatus","官方接口保护已触发，任务进度已保存；稍后可继续。","error");break;}
  }
  if(task.status==="completed"||cursor>=Number(task.total_players||0))msg("authStatus","WCBA 球员采集任务已完成。","ok");
  else if(task.status==="paused")msg("authStatus","采集已安全暂停，进度已保存在服务器。","error");
  else msg("authStatus","采集任务已保存，可稍后继续。","ok");
 }catch(e){
  const detail=["采集中断："+e.message,"发生阶段："+(e.serverStage||e.stage||collectStage),"请求接口："+(e.endpoint||"/api/admin/wcba/collect"),"HTTP 状态："+(e.httpStatus||"无（网络或执行异常）"),"错误类型："+(e.errorType||e.name||"Error"),"请求编号："+(e.requestId||collectRequestId||"无"),"发生时间："+new Date().toISOString(),e.responseBody?"服务器原始响应："+e.responseBody:"",e.stack?"后端堆栈："+e.stack:""].filter(Boolean).join("\n");
  out.textContent+="\n"+detail;msg("authStatus",e.message,"error");
 }finally{button.disabled=false}
};
$("backfillPlayerProfiles").onclick=async()=>{const button=$("backfillPlayerProfiles");button.disabled=true;try{if(!authenticated)throw Error("请先登录管理员账户");const d=await api("/api/admin/wcba/backfill-players",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({limit:500})});msg("authStatus","历史档案回填完成：读取 "+d.scanned+" 条，成功写入 "+d.imported+" 条，跳过 "+d.skipped+" 条；WCBA 正式球员记录 "+d.wcbaPlayersInDb+" 人。","ok");if(d.errors?.length)console.warn("球员档案回填异常",d.errors);await status()}catch(e){msg("authStatus","历史档案回填失败："+e.message,"error")}finally{button.disabled=false}};
$("scanPlayers").onclick=async()=>{try{const d=await api("/api/admin/players/scan",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});msg("authStatus","扫描完成：发现 "+d.scanned+" 组候选，新增 "+d.created+" 组待审核记录。","ok");await renderSuspects()}catch(e){msg("authStatus",e.message,"error")}};
$("refreshSuspects").onclick=()=>renderSuspects().catch(e=>msg("authStatus",e.message,"error"));
const authInit=async()=>{try{const s=await api("/api/auth/status");$("setupFields").hidden=!s.setupRequired;$("loginFields").hidden=s.setupRequired;const me=await api("/api/auth/me");authenticated=me.authenticated;$("connect").hidden=authenticated;$("logout").hidden=!authenticated;if(authenticated){$("authStatus").textContent="已登录："+me.username+"（会话有效期 7 天）";$("authStatus").className="hint ok";$("setupFields").hidden=true;$("loginFields").hidden=true;await status();await renderSuspects();await renderIncomplete()}else{$("authStatus").textContent=s.setupRequired?"尚未创建管理员账户，请先完成一次性初始化。":"请输入管理员账户和密码登录。"}}catch(e){msg("authStatus",e.message,"error")}};
$("connect").onclick=async()=>{const setup=!$("setupFields").hidden;const body=setup?{bootstrap_key:$("bootstrapKey").value,username:$("username").value,password:$("password").value}:{username:$("loginUsername").value,password:$("loginPassword").value};try{const d=await api(setup?"/api/auth/setup":"/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});if(setup){$("setupFields").hidden=true;$("loginFields").hidden=false;$("loginUsername").value=body.username;msg("authStatus","管理员账户创建成功，请使用刚创建的账户登录。","ok")}else{authenticated=true;$("connect").hidden=true;$("logout").hidden=false;$("loginFields").hidden=true;msg("authStatus","登录成功，会话有效期 7 天。","ok");await status();await renderSuspects();await renderIncomplete()}}catch(e){msg("authStatus",e.message,"error")}};
$("logout").onclick=async()=>{try{await api("/api/auth/logout",{method:"POST"});authenticated=false;$("connect").hidden=false;$("logout").hidden=true;$("loginFields").hidden=false;msg("authStatus","已退出登录。","ok")}catch(e){msg("authStatus",e.message,"error")}};
authInit();$("file").onchange=async e=>{const f=e.target.files[0];if(f){if(f.size>1048576){msg("importStatus","文件超过 1 MiB。","error");return}$("payload").value=await f.text()}};$("preview").onclick=()=>{try{const p=JSON.parse($("payload").value);if(p.schema_version!==1||!p.season?.name||!p.season?.competition_id||!p.season?.official_season_id)throw Error("缺少 schema_version 或赛季必要字段");for(const k of ["teams","players","matches","player_season_stats","standings","rankings"])if(p[k]!==undefined&&!Array.isArray(p[k]))throw Error(k+" 必须为数组");msg("importStatus","JSON 语法及基本结构通过。球队 "+(p.teams?.length||0)+"，球员 "+(p.players?.length||0)+"，比赛 "+(p.matches?.length||0)+"。","ok")}catch(e){msg("importStatus",e.message,"error")}};$("import").onclick=async()=>{try{if(!authenticated)throw Error("请先登录管理员账户");const raw=$("payload").value;if(!raw.trim())throw Error("请先选择或粘贴 JSON");if(new Blob([raw]).size>1048576)throw Error("JSON 超过 1 MiB");JSON.parse(raw);$("import").disabled=true;msg("importStatus","正在写入 D1…");const d=await api("/api/admin/import",{method:"POST",headers:{"Content-Type":"application/json"},body:raw});msg("importStatus","导入完成。媒体存储：GitHub Pages；数据库操作数："+d.statements,"ok");await status()}catch(e){msg("importStatus",e.message,"error")}finally{$("import").disabled=false}};$("refresh").onclick=()=>status().catch(e=>msg("authStatus",e.message,"error"))})();