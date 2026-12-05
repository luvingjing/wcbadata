const $ = id => document.getElementById(id);
const api = async path => {
  const response = await fetch(path, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("API 请求失败（" + response.status + "）");
  return response.json();
};
let seasonId = "";
let offset = 0;
let totalCount = 0;
let hasMore = false;
let loading = false;
let requestToken = 0;
let teamOptionsToken = 0;
const PAGE_SIZE = 10;
const MAX_PLAYERS = 9999;
const initialQuery = new URLSearchParams(location.search).get("q") || "";
$("playerSearch").value = initialQuery;
let searchTimer;
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function renderPlayers(rows) {
  const cards = rows.map(p => {
    const photo = p.photo_key ? "/" + encodeURI(p.photo_key) : "";
    const name = p.name_zh || p.name || "姓名待补";
    const secondary = p.name_latin || (p.name_zh ? "英文名待补" : "罗马字母姓名待补");
    const team = p.team || "球队待补";
    const physical = [p.height_cm ? p.height_cm + "cm" : "", p.weight_kg ? p.weight_kg + "kg" : ""].filter(Boolean).join(" / ");
    return '<a class="player-card player-card-link" href="/player.html?id=' + encodeURIComponent(p.official_player_id) + '"><div class="avatar"><span>' + escapeHtml(name.slice(0,1)) + '</span>' + (photo ? '<img src="' + escapeHtml(photo) + '" alt="' + escapeHtml(name) + '" loading="lazy" onerror="this.remove()">' : "") + '</div><div><strong>' + escapeHtml(name) + '</strong><small>' + escapeHtml(secondary) + ' · ' + escapeHtml(team) + ' · ' + (p.jersey_number ? "#" + escapeHtml(p.jersey_number) + " · " : "") + escapeHtml(p.position || "位置待补") + (physical ? " · " + escapeHtml(physical) : "") + '</small></div></a>';
  }).join("");
  if (cards) $("playerList").insertAdjacentHTML("beforeend", cards);
}
function updateDirectoryCount() {
  $("directoryCount").textContent = '本赛季共收录 ' + totalCount + ' 名球员';
}
async function loadPlayers(reset = false) {
  if (!seasonId) return;
  if (reset) {
    requestToken++;
    loading = false;
    offset = 0;
    totalCount = 0;
    hasMore = false;
    $("playerList").innerHTML = '<div class="directory-state">正在读取球员数据…</div>';
  } else if (loading || !hasMore || offset >= MAX_PLAYERS) return;
  const token = requestToken;
  const q = encodeURIComponent($("playerSearch").value.trim());
    const teamId = encodeURIComponent($("teamFilter").value);
    const position = encodeURIComponent($("positionFilter").value);
    const sort = encodeURIComponent($("playerSort").value);
  loading = true;
  try {
    const result = await api('/api/players?seasonId=' + encodeURIComponent(seasonId) + '&q=' + q + '&teamId=' + teamId + '&position=' + position + '&sort=' + sort + '&limit=' + PAGE_SIZE + '&offset=' + offset);
    if (token !== requestToken) return;
    const rows = (result?.data || []).slice(0, MAX_PLAYERS - offset);
    totalCount = Number(result?.totalCount ?? 0);
    if (reset) $("playerList").innerHTML = "";
    renderPlayers(rows);
    offset += rows.length;
    hasMore = Boolean(result?.hasMore) && offset < MAX_PLAYERS;
    if (!offset) $("playerList").innerHTML = '<div class="directory-state">没有匹配的球员</div>';
    updateDirectoryCount();
  } catch (error) {
    if (token === requestToken) {
      if (!offset) $("playerList").innerHTML = '<div class="directory-state">球员数据读取失败，请稍后刷新重试。</div>';
      $("directoryCount").textContent = error.message || "读取失败";
    }
  } finally {
    if (token === requestToken) loading = false;
  }
}
function maybeLoadMore() {
  if (!loading && hasMore && offset < MAX_PLAYERS &&
      window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 280) {
    loadPlayers(false);
  }
}

async function loadTeamOptions() {
  const token = ++teamOptionsToken;
  const select = $("teamFilter");
  const selected = select.value;
  try {
    const result = await api("/api/teams?seasonId=" + encodeURIComponent(seasonId));
    if (token !== teamOptionsToken) return;
    const teams = result?.data || [];
    select.innerHTML = '<option value="">全部球队</option>' + teams.map(t => '<option value="' + escapeHtml(t.id) + '">' + escapeHtml(t.name) + '</option>').join("");
    if (teams.some(t => String(t.id) === selected)) select.value = selected;
  } catch { select.innerHTML = '<option value="">全部球队</option>'; }
}

async function init() {
  try {
    const result = await api("/api/seasons");
    const seasons = result?.data || [];
    const seasonStartYear = item => Number(String(item.name || "").replace("赛季", "").slice(0, 4)) || 0;
    seasons.sort((a, b) => seasonStartYear(b) - seasonStartYear(a) || Number(b.id) - Number(a.id));
    $("seasonSelect").innerHTML = '<option value="">选择赛季</option>' + seasons.map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join("");
    const active = seasons.find(s => s.is_current) || seasons[0];
    if (!active) {
      $("directoryCount").textContent = "暂无可用赛季";
      $("playerList").innerHTML = '<div class="directory-state">数据库中尚无赛季记录。</div>';
      return;
    }
    seasonId = String(active.id);
    $("seasonSelect").value = seasonId;
    await loadTeamOptions();
    await loadPlayers(true);
  } catch {
    $("directoryCount").textContent = "API 暂不可用";
    $("playerList").innerHTML = '<div class="directory-state">无法连接数据服务，请检查网络后刷新。</div>';
  }
}
$("seasonSelect").addEventListener("change", async event => {
  seasonId = event.target.value;
  await loadTeamOptions();
  await loadPlayers(true);
});
$("teamFilter").addEventListener("change", () => loadPlayers(true));
$("positionFilter").addEventListener("change", () => loadPlayers(true));
$("playerSort").addEventListener("change", () => loadPlayers(true));
$("playerSearch").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadPlayers(true), 180);
});

$("navToggle")?.addEventListener("click",()=>{const nav=$("mainNav"),open=nav.classList.toggle("open");$("navToggle").setAttribute("aria-expanded",String(open))});
$("globalSearch")?.addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target.value.trim())location.href="/search.html?q="+encodeURIComponent(e.target.value.trim())});
window.addEventListener("scroll", maybeLoadMore, { passive: true });
window.addEventListener("resize", maybeLoadMore);
init();
