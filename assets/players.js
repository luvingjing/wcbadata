const $ = id => document.getElementById(id);
const api = async path => {
  const response = await fetch(path, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("API 请求失败（" + response.status + "）");
  return response.json();
};
const requestedPlayerId = new URLSearchParams(location.search).get("id");
if (requestedPlayerId || location.pathname === "/player.html") {
  const directory = document.getElementById("playerDirectoryView");
  const detail = document.getElementById("playerDetailView");
  if (directory) directory.hidden = true;
  if (detail) detail.hidden = false;
  if (requestedPlayerId) {
    const script = document.createElement("script");
    script.src = "/assets/player.js?v=20261207-foul-labels-v1";
    document.body.appendChild(script);
  } else {
    const profile = document.getElementById("profileContent");
    if (profile) profile.textContent = "缺少球员 ID，请从球员名录中选择球员。";
  }
} else {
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
    await loadPlayerRankings();
  } catch {
    $("directoryCount").textContent = "API 暂不可用";
    $("playerList").innerHTML = '<div class="directory-state">无法连接数据服务，请检查网络后刷新。</div>';
  }
}
$("seasonSelect").addEventListener("change", async event => {
  seasonId = event.target.value;
  await loadTeamOptions();
  await loadPlayers(true);
  await loadPlayerRankings();
});
$("teamFilter").addEventListener("change", () => loadPlayers(true));
$("positionFilter").addEventListener("change", () => loadPlayers(true));
$("playerSort").addEventListener("change", () => loadPlayers(true));
$("playerSearch").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadPlayers(true), 180);
});

$("navToggle")?.addEventListener("click",()=>{const nav=$("mainNav"),open=nav.classList.toggle("open");$("navToggle").setAttribute("aria-expanded",String(open))});

window.addEventListener("scroll", maybeLoadMore, { passive: true });
window.addEventListener("resize", maybeLoadMore);
init();

async function loadPlayerRankings() {
  const category = $("categoryFilter")?.value || "pts";
  const phaseSelect = $("phaseFilter");
  try {
    const phases = await api("/api/phases?seasonId=" + encodeURIComponent(seasonId));
    const phaseRows = phases.data || [];
    if (phaseSelect) {
      const chosen = phaseSelect.value;
      phaseSelect.innerHTML = '<option value="">全部赛段</option>' + phaseRows.map(x => '<option value="' + escapeHtml(x.phase_id) + '">' + escapeHtml(x.phase_name || x.phase_id) + '</option>').join("");
      if (phaseRows.some(x => String(x.phase_id) === chosen)) phaseSelect.value = chosen;
    }
    const phase = phaseSelect?.value || "";
    const labels = {pts:"得分",reb:"篮板",ast:"助攻",stl:"抢断",blk:"盖帽",tov:"失误",fgm:"投篮命中",fga:"投篮出手",fgp:"投篮命中率",tpm:"三分命中",tpa:"三分出手",tpp:"三分命中率",ftm:"罚球命中",fta:"罚球出手",ftp:"罚球命中率",t:"技犯",u:"恶犯",d:"夺权",tud:"特殊犯规合计",min:"出场时间",games:"出场场次",gp:"出场场次",dd2:"两双",td3:"三双"};
    let rows = [];
    if (["t","u","d","tud"].includes(category)) {
      const officialPhase = phase === "1" || phase === "2" ? phase : "all";
      const metricField = ({t:"tStat",u:"uStat",d:"dStat",tud:"sumValues"})[category];
      const official = await api("/api/tud-rankings?seasonId=" + encodeURIComponent(seasonId) + "&phaseId=" + encodeURIComponent(officialPhase) + "&sort=" + encodeURIComponent(metricField));
      rows = (official.data?.players || []).map(x => ({...x, name:x.playerName, official_player_id:x.playerId, team:x.teamName, value:x[metricField]}));
    } else {
      const result = await api("/api/rankings?seasonId=" + encodeURIComponent(seasonId) + "&category=" + encodeURIComponent(category) + (phase ? "&phaseId=" + encodeURIComponent(phase) : ""));
      rows = result.data || [];
    }
    $("rankingRows").innerHTML = rows.map(x => '<tr><td>' + escapeHtml(x.rank) + '</td><td><a class="text-link" href="/player.html?id=' + encodeURIComponent(x.official_player_id) + '">' + escapeHtml(x.name) + '</a></td><td>' + escapeHtml(x.team || "—") + '</td><td><b>' + escapeHtml(x.value ?? "—") + '</b><small class="metric-hint">' + escapeHtml(labels[category] || category) + '</small></td></tr>').join("") || '<tr><td colspan="4" class="empty">该指标暂无已入库统计数据</td></tr>';
  } catch {
    $("rankingRows").innerHTML = '<tr><td colspan="4" class="empty">排行榜数据暂不可用</td></tr>';
  }
}
$("categoryFilter")?.addEventListener("change", loadPlayerRankings);
$("phaseFilter")?.addEventListener("change", loadPlayerRankings);

}
