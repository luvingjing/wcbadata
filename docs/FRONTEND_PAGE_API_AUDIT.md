# Frontend information architecture and API coverage

The public site is organized around a small set of major pages. Rankings and profiles are integrated into their parent hubs; they are not separate top-level pages.

## Main navigation

- Home
- Schedule & Results
- Teams
- Players
- Data Center
- China Women's National Team

The header search is global and appears in the top navigation on public pages. It searches existing team and player APIs and displays inline results. There is no dedicated search page.

## Page composition and existing project APIs

| Main page | Integrated views | Existing API calls |
|---|---|---|
| Home | Featured games, recent results, league overview, leader preview | `/api/seasons`, `/api/summary`, `/api/schedule`, `/api/standings`, `/api/rankings` |
| Schedule & Results | Schedule list; selecting a game opens its box score in the same page, including period scores, team comparison and player game stats | `/api/seasons`, `/api/schedule`, `/api/teams`, `/api/matches/:id` |
| Teams | Team directory, team rankings, team profile, season records and roster | `/api/seasons`, `/api/teams`, `/api/teams/:id`, `/api/phases`, `/api/standings` |
| Players | Player directory, player rankings, player profile and season statistics | `/api/seasons`, `/api/teams`, `/api/players`, `/api/players/:officialPlayerId`, `/api/phases`, `/api/rankings` |
| Data Center | Cross-season single-season records and leaderboards (total and per-game); derived player efficiency, eFG% and TS% when required source fields are present | `/api/seasons`, `/api/rankings`, `/api/players/:officialPlayerId` |
| China Women's National Team | Separate planned archive for senior and youth national teams; WCBA club records are never repurposed as national-team data | No verified national-team API endpoint; planned static archive only |

Legacy URLs remain as redirects for compatibility:
- `team.html?id=...` → `teams.html?id=...`
- `player.html?id=...` → `players.html?id=...`
- `match.html?id=...` → `schedule.html?id=...`
- `standings.html` → integrated team rankings
- `rankings.html` → integrated player rankings
- `search.html?q=...` → home page with global search prefilled

## Data and implementation boundaries

This is a presentation and navigation refactor. It does not change D1 schema, migrations, collectors, source adapters, API response contracts, stored fields, or statistical definitions. All displayed data continues to come from the WCBA DATA project's existing API.

The China national-team archive is a separate public destination at `/national-team.html`. No verified public national-team data endpoint is currently registered in the API catalog, so WCBA club data is not repurposed as national-team data. The public header links to it; admin/collection pages remain separate and are not part of the fan navigation.

The Data Center is a fan-facing analytics lab, not an ingestion dashboard. It compares season totals and per-game leaderboards across available seasons, then calculates player efficiency, eFG% and TS% only when the underlying fields are present. It does not modify the D1 schema, API contracts, stored statistics or collector behavior. Missing historical fields remain unavailable rather than estimated.

## Responsive behavior

Desktop and mobile share the same WKBL-inspired visual language. Mobile reorganizes navigation, cards, tables and controls for narrow screens rather than shrinking the desktop layout.
\n\n### T/U/D foul metrics\n\nTechnical fouls (T), unsportsmanlike fouls (U), and disqualifying fouls (D) are ordinary team/player box-score metrics, not a standalone feature or table. Match box-score tables and player season-stat cards render these fields inline when present. Player leaderboards and the Data Center expose T, U, D and TUD filters. TUD is calculated as T+U+D only when all three source values exist; missing values are not treated as zero. The API reads the existing JSON stats and does not add database columns or change response contracts.\n