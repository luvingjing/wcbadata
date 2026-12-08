(()=>{"use strict";
const input=document.getElementById("globalSearch");if(!input)return;
const host=input.closest(".global-search")||input.parentElement;
const currentPath=location.pathname==="/"?"/":location.pathname;
document.querySelectorAll("#mainNav a").forEach(a=>{if(a.getAttribute("href")===currentPath)a.classList.add("active")});
host.classList.add("global-search-host");
const box=document.createElement("div");box.className="global-search-results";box.hidden=true;box.setAttribute("role","listbox");host.appendChild(box);
let seasonId="",timer=0,sequence=0,items=[];
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const api=async url=>{const r=await fetch(url,{headers:{Accept:"application/json"}});if(!r.ok)throw Error("search "+r.status);return r.json()};
async function getSeason(){try{const d=await api("/api/seasons"),rows=d.data||[],active=rows.find(x=>x.is_current)||rows[0];seasonId=String(document.getElementById("seasonSelect")?.value||active?.id||"")}catch{}}
function close(){box.hidden=true;items=[]}
function go(item){if(!item)return;location.href=item.href}
function render(teams,players,q){
 items=[...teams.map(x=>({type:"team",name:x.name||x.short_name||"球队",meta:x.city||"球队",href:"/teams.html?id="+encodeURIComponent(x.id)})),...players.map(x=>({type:"player",name:x.name_zh||x.name||"球员",meta:[x.name_latin,x.team].filter(Boolean).join(" · "),href:"/players.html?id="+encodeURIComponent(x.official_player_id)}))];
 box.innerHTML=items.length?'<div class="global-search-caption">搜索结果 · '+items.length+'</div>'+items.map((x,i)=>'<button type="button" role="option" class="global-search-result" data-index="'+i+'"><span class="global-search-kind">'+(x.type==="team"?"球队":"球员")+'</span><span class="global-search-copy"><b>'+esc(x.name)+'</b><small>'+esc(x.meta)+'</small></span><span class="global-search-arrow">↗</span></button>').join(""):'<div class="global-search-empty">没有找到匹配的球队或球员</div>';
 box.hidden=false;
}
async function search(q){const token=++sequence;q=q.trim();if(!q){close();return}box.innerHTML='<div class="global-search-empty">正在搜索…</div>';box.hidden=false;
 try{const [td,pd]=await Promise.all([api("/api/teams?seasonId="+encodeURIComponent(seasonId)),api("/api/players?seasonId="+encodeURIComponent(seasonId)+"&limit=8&q="+encodeURIComponent(q))]);if(token!==sequence)return;const needle=q.toLocaleLowerCase();const teams=(td.data||[]).filter(x=>[x.name,x.short_name,x.city].some(v=>String(v||"").toLocaleLowerCase().includes(needle))).slice(0,5);const players=(pd.data||[]).slice(0,8);render(teams,players,q)}
 catch{if(token===sequence){box.innerHTML='<div class="global-search-empty">搜索服务暂不可用，请稍后重试</div>';box.hidden=false}}
}
input.addEventListener("input",()=>{clearTimeout(timer);timer=setTimeout(()=>search(input.value),180)});
input.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();if(box.hidden)search(input.value).then(()=>go(items[0]));else go(items[0])}if(e.key==="Escape")close();if(e.key==="ArrowDown"&&!box.hidden){e.preventDefault();box.querySelector("button")?.focus()}});
box.addEventListener("click",e=>{const b=e.target.closest("[data-index]");if(b)go(items[Number(b.dataset.index)])});
box.addEventListener("keydown",e=>{if(e.key==="Escape"){close();input.focus()}});
document.addEventListener("click",e=>{if(!host.contains(e.target))close()});
const season=document.getElementById("seasonSelect");season?.addEventListener("change",()=>{seasonId=season.value;if(input.value.trim())search(input.value)});
const params=new URLSearchParams(location.search),initial=params.get("q");if(initial){input.value=initial;getSeason().then(()=>search(initial))}
else getSeason();
})();