const $ = id => document.getElementById(id);
const api = async path => {
  const response = await fetch(path, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("API 请求失败（" + response.status + "）");
  return response.json();
};
let seasonId = "";\nconst initialQuery = new URLSearchParams(location.search).get("q") || "";\n$("playerSearch").value = initialQuery;
let searchTimer;
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function renderPlayers(rows) {
  $("playerList").innerHTML = rows.map(p => {
    const photo = p.photo_key ? "/" + encodeURI(p.photo_key) : "";
    const name = p.name_zh || p.name || "姓名待补";
    const secondary = p.name_latin || (p.name_zh ? "英文名待补" : "罗马字母姓名待补");
    const team = p.team || "球队待补";
    return `<a class="player-card player-card-link" href="/player.html?id=${encodeURIComponent(p.official_player_id)}"><div class="avatar"><span>${escapeHtml(name.slice(0,1))}</span>${photo ? `<img src="${escapeHtml(photo)}" alt="${escapeHtml(name)}" loading="lazy" onerror="this.remove()">` : ""}</div><div><strong>${escapeHtml(name)}</strong><small>${escapeHtml(secondary)} · ${escapeHtml(team)} · ${p.jersey_number ? "#" + escapeHtml(p.jersey_number) + " · " : ""}${escapeHtml(p.position || "位置待补")}</small></div></a>`;
  }).join("") || '<div class="directory-state">没有匹配的球员</div>';
}
async function loadPlayers() {
  if (!seasonId) return;
  const q = encodeURIComponent($("playerSearch").value.trim());
  $("playerList").innerHTML = '<div class="directory-state">正在读取球员数据…</div>';
  try {
    const result = await api(`/api/players?seasonId=${encodeURIComponent(seasonId)}&q=${q}`);
    const rows = result?.data || [];
    renderPlayers(rows);
    $("directoryCount").textContent = `当前显示 ${rows.length} 名球员${result?.count != null && result.count !== rows.length ? "（共 " + result.count + " 条）" : ""}`;
  } catch (error) {
    $("playerList").innerHTML = '<div class="directory-state">球员数据读取失败，请稍后刷新重试。</div>';
    $("directoryCount").textContent = error.message || "读取失败";
  }
}
async function init() {
  try {
    const result = await api("/api/seasons");
    const seasons = result?.data || [];
    $("seasonSelect").innerHTML = '<option value="">选择赛季</option>' + seasons.map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join("");
    const active = seasons.find(s => s.is_current) || seasons[0];
    if (!active) {
      $("directoryCount").textContent = "暂无可用赛季";
      $("playerList").innerHTML = '<div class="directory-state">数据库中尚无赛季记录。</div>';
      return;
    }
    seasonId = String(active.id);
    $("seasonSelect").value = seasonId;
    await loadPlayers();
  } catch {
    $("directoryCount").textContent = "API 暂不可用";
    $("playerList").innerHTML = '<div class="directory-state">无法连接数据服务，请检查网络后刷新。</div>';
  }
}
$("seasonSelect").addEventListener("change", async event => {
  seasonId = event.target.value;
  await loadPlayers();
});
$("playerSearch").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadPlayers, 180);
});
\n$("navToggle")?.addEventListener("click",()=>{const nav=$("mainNav"),open=nav.classList.toggle("open");$("navToggle").setAttribute("aria-expanded",String(open))});\n$("globalSearch")?.addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target.value.trim())location.href="/players.html?q="+encodeURIComponent(e.target.value.trim())});\ninit();
