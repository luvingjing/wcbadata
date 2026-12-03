// Pages Functions serves the API on the same origin.
const API_BASE_URL = "";
const $ = (id) => document.getElementById(id);
const api = async (path) => {
  const response = await fetch(API_BASE_URL.replace(/\/$/, "") + path);
  if (!response.ok) throw new Error("API request failed");
  return response.json();
};
let currentSeason = "";
function showEmpty(message) {
  $("scheduleBody").innerHTML = `<tr><td colspan="5" class="empty">${escapeHtml(message)}</td></tr>`;
  $("standingsList").textContent = message;
  $("playerList").innerHTML = `<div class="empty-block">${escapeHtml(message)}</div>`;
}
async function loadSeasons() {
  try {
    const result = await api("/api/seasons");
    const seasons = result?.data || [];
    $("seasonSelect").innerHTML = '<option value="">选择赛季</option>' +
      seasons.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join("");
    const active = seasons.find(s => s.is_current) || seasons[0];
    if (active) { $("seasonSelect").value = active.id; currentSeason = active.id; await loadSeason(); }
    else { showEmpty("数据库已连接，等待导入官方赛季数据"); $("dataStatus").textContent = "数据库已连接"; }
  } catch { showEmpty("Pages Functions API 暂不可用，请检查 Pages 部署和 D1 绑定"); $("dataStatus").textContent = "API 未连接"; }
}
async function loadSeason() {
  if (!currentSeason) return;
  try {
    const [summary, schedule, standings, sync] = await Promise.all([
      api(`/api/summary?seasonId=${currentSeason}`),
      api(`/api/schedule?seasonId=${currentSeason}`),
      api(`/api/standings?seasonId=${currentSeason}`),
      api(`/api/sync-status?seasonId=${currentSeason}`)
    ]);
    const s = summary?.data || {};
    $("matchCount").textContent = s.matches ?? 0;
    $("teamCount").textContent = s.teams ?? 0;
    $("playerCount").textContent = s.players ?? 0;
    $("updatedAt").textContent = s.updated_at ? "更新于 " + s.updated_at : "等待首次数据导入";
    $("scheduleBody").innerHTML = (schedule?.data || []).map(m => `<tr><td>${escapeHtml((m.match_date||"").slice(0,10))}</td><td>${teamLabel(m.home_team,m.home_logo)}</td><td>${m.home_score ?? "—"} : ${m.away_score ?? "—"}</td><td>${teamLabel(m.away_team,m.away_logo)}</td><td>${escapeHtml(m.status||"未开始")}</td></tr>`).join("") || '<tr><td colspan="5" class="empty">该赛季暂无比赛数据</td></tr>';
    $("standingsList").innerHTML = (standings?.data || []).map(r => `<div class="standing-row"><b>${r.rank||"—"}</b> ${teamLabel(r.team,r.logo_key)} <span>${r.wins??0} 胜 / ${r.losses??0} 负</span></div>`).join("") || "该赛季暂无排名数据";
    await searchPlayers();
    const run = sync?.data?.latestRun;
    $("dataStatus").textContent = run ? (run.status === "completed" ? "官方数据已采集" : run.status === "partial" ? "部分接口采集成功" : run.status === "running" ? "正在采集官方数据" : "采集未成功") : "数据库已连接，等待采集";
  } catch { showEmpty("读取数据失败，请检查 Pages Functions API 和 D1 绑定"); }
}
async function searchPlayers() {
  if (!currentSeason) return;
  const q = encodeURIComponent($("playerSearch").value.trim());
  try {
    const result = await api(`/api/players?seasonId=${currentSeason}&q=${q}`);
    const rows = result?.data || [];
    $("playerList").innerHTML = rows.map(p => { const photo = p.photo_key ? "/" + encodeURI(p.photo_key) : ""; return `<a class="player-card player-card-link" href="/player.html?id=${encodeURIComponent(p.id)}"><div class="avatar"><span>${escapeHtml((p.name||"?").slice(0,1))}</span>${photo ? `<img src="${escapeHtml(photo)}" alt="${escapeHtml(p.name)}" loading="lazy" onerror="this.remove()">` : ""}</div><div><strong>${escapeHtml(p.name_zh||p.name)}${p.name_zh ? (p.name_latin ? " · "+escapeHtml(p.name_latin) : " · 拼音待补") : (!p.name_latin ? " · 罗马字母姓名待补" : "")}</strong><small>${escapeHtml(p.team||"")}${p.jersey_number ? " · #"+escapeHtml(p.jersey_number) : ""}</small></div></a>`; }).join("") || '<div class="empty-block">没有匹配的球员</div>';
  } catch { $("playerList").innerHTML = '<div class="empty-block">球员数据暂不可用</div>'; }
}
function teamLabel(name,key) { const label=escapeHtml(name||"待定"); const src=key?"/"+encodeURI(key):""; return `<span class="team-label">${src?`<img src="${escapeHtml(src)}" alt="" loading="lazy" onerror="this.remove()">`:""}${label}</span>`; }
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
$("seasonSelect").addEventListener("change", async e => { currentSeason = e.target.value; await loadSeason(); });
$("playerSearch").addEventListener("input", searchPlayers);
loadSeasons();
