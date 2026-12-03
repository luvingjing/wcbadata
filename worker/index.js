const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=30" }
});

const noContent = (message = "No official data has been imported yet.") => ({
  data: [], count: 0, message
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders(request) });
    }
    if (!url.pathname.startsWith("/api/")) return json({ error: "Not found" }, 404);
    try {
      let response;
      switch (url.pathname) {
        case "/api/health":
          response = json({ ok: true, service: "wcba-api", database: Boolean(env.DB), media: Boolean(env.MEDIA) });
          break;
        case "/api/seasons":
          response = await query(env.DB, "SELECT id, name, start_date, end_date, is_current FROM seasons ORDER BY start_date DESC");
          break;
        case "/api/teams":
          response = await query(env.DB,
            "SELECT t.id, t.name, t.short_name, t.city, t.logo_key FROM teams t JOIN team_seasons ts ON ts.team_id=t.id WHERE ts.season_id=? ORDER BY t.name",
            [url.searchParams.get("seasonId") || -1]);
          break;
        case "/api/summary": {
          const sid = url.searchParams.get("seasonId") || -1;
          const [matches, teams, players, standings] = await Promise.all([
            env.DB.prepare("SELECT COUNT(*) AS count FROM matches WHERE season_id=?").bind(sid).first(),
            env.DB.prepare("SELECT COUNT(*) AS count FROM team_seasons WHERE season_id=?").bind(sid).first(),
            env.DB.prepare("SELECT COUNT(DISTINCT player_id) AS count FROM player_season_stats WHERE season_id=?").bind(sid).first(),
            env.DB.prepare("SELECT team_id, rank, wins, losses FROM team_standings WHERE season_id=? ORDER BY rank LIMIT 5").bind(sid).all()
          ]);
          response = json({ data: { matches: matches?.count || 0, teams: teams?.count || 0, players: players?.count || 0, standings: standings.results || [] } });
          break;
        }
        case "/api/schedule": {
          const sid = url.searchParams.get("seasonId") || -1;
          const date = url.searchParams.get("date");
          const team = url.searchParams.get("teamId");
          let sql = `SELECT m.id, m.match_date, m.status, m.home_score, m.away_score,
            h.name AS home_team, h.logo_key AS home_logo, a.name AS away_team, a.logo_key AS away_logo, m.venue
            FROM matches m LEFT JOIN teams h ON h.id=m.home_team_id LEFT JOIN teams a ON a.id=m.away_team_id
            WHERE m.season_id=?`;
          const args = [sid];
          if (date) { sql += " AND substr(m.match_date,1,10)=?"; args.push(date); }
          if (team) { sql += " AND (m.home_team_id=? OR m.away_team_id=?)"; args.push(team, team); }
          sql += " ORDER BY m.match_date DESC LIMIT 200";
          response = await query(env.DB, sql, args);
          break;
        }
        case "/api/standings":
          response = await query(env.DB,
            `SELECT s.rank, t.name AS team, t.logo_key, s.wins, s.losses, s.stats_json
             FROM team_standings s JOIN teams t ON t.id=s.team_id
             WHERE s.season_id=? ORDER BY s.rank`,
            [url.searchParams.get("seasonId") || -1]);
          break;
        case "/api/players": {
          const sid = url.searchParams.get("seasonId") || -1;
          const q = (url.searchParams.get("q") || "").trim();
          const sql = `SELECT p.id, p.name, p.jersey_number, p.position, p.photo_key, t.name AS team
            FROM players p JOIN player_season_stats ps ON ps.player_id=p.id
            LEFT JOIN teams t ON t.id=ps.team_id
            WHERE ps.season_id=? AND (?='' OR p.name LIKE ?)
            ORDER BY p.name LIMIT 100`;
          response = await query(env.DB, sql, [sid, q, `%${q}%`]);
          break;
        }
        case "/api/rankings": {
          const sid = url.searchParams.get("seasonId") || -1;
          const category = url.searchParams.get("category") || "pts";
          response = await query(env.DB,
            `SELECT r.rank, r.value, r.stats_json, p.id AS player_id, p.name, p.photo_key, t.name AS team
             FROM player_rankings r JOIN players p ON p.id=r.player_id
             LEFT JOIN teams t ON t.id=(SELECT team_id FROM player_season_stats ps WHERE ps.season_id=r.season_id AND ps.player_id=p.id LIMIT 1)
             WHERE r.season_id=? AND r.category=? ORDER BY r.rank LIMIT 100`,
            [sid, category]);
          break;
        }
        default:
          response = json({ error: "Unknown API endpoint" }, 404);
      }
      return withCors(response, request);
    } catch (error) {
      return withCors(json({ error: "Internal server error", detail: error.message }, 500), request);
    }
  },

  async scheduled(_event, env, ctx) {
    // Deliberately no unverified scraping yet. The sync pipeline will be enabled
    // only after official JSON response shapes and field mappings are validated.
    ctx.waitUntil(env.DB.prepare(
      "INSERT INTO sync_runs (source_name, status, message) VALUES (?, ?, ?)"
    ).bind("wcba-official", "skipped", "Importer pending endpoint/JSON validation").run());
  }
};

async function query(db, sql, args = []) {
  const stmt = db.prepare(sql);
  const result = args.length ? await stmt.bind(...args).all() : await stmt.all();
  return json({ data: result.results || [], count: result.results?.length || 0 });
}
function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "*";
  return { "access-control-allow-origin": origin, "access-control-allow-methods": "GET,OPTIONS", "access-control-allow-headers": "Content-Type", "vary": "Origin" };
}
function withCors(response, request) {
  const headers = new Headers(response.headers);
  for (const [k,v] of Object.entries(corsHeaders(request))) headers.set(k,v);
  return new Response(response.body, { status: response.status, headers });
}
