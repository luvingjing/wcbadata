# Frontend information architecture and API coverage

The public site is organized around a small set of major pages. Rankings and profiles are integrated into their parent hubs; they are not separate top-level pages.

## Main navigation

- Home
- Schedule & Results
- Teams
- Players
- Data Center

The header search is global and appears in the top navigation on public pages. It searches existing team and player APIs and displays inline results. There is no dedicated search page.

## Page composition and existing project APIs

| Main page | Integrated views | Existing API calls |
|---|---|---|
| Home | Featured games, recent results, league overview, leader preview | `/api/seasons`, `/api/summary`, `/api/schedule`, `/api/standings`, `/api/rankings` |
| Schedule & Results | Schedule list; selecting a game opens its box score in the same page, including period scores, team comparison and player game stats | `/api/seasons`, `/api/schedule`, `/api/teams`, `/api/matches/:id` |
| Teams | Team directory, team rankings, team profile, season records and roster | `/api/seasons`, `/api/teams`, `/api/teams/:id`, `/api/phases`, `/api/standings` |
| Players | Player directory, player rankings, player profile and season statistics | `/api/seasons`, `/api/teams`, `/api/players`, `/api/players/:officialPlayerId`, `/api/phases`, `/api/rankings` |
| Data Center | Coverage, collection status and data-source notes | `/api/summary`, `/api/sync-status` |

Legacy URLs remain as redirects for compatibility:
- `team.html?id=...` → `teams.html?id=...`
- `player.html?id=...` → `players.html?id=...`
- `match.html?id=...` → `schedule.html?id=...`
- `standings.html` → integrated team rankings
- `rankings.html` → integrated player rankings
- `search.html?q=...` → home page with global search prefilled

## Data and implementation boundaries

This is a presentation and navigation refactor. It does not change D1 schema, migrations, collectors, source adapters, API response contracts, stored fields, or statistical definitions. All displayed data continues to come from the WCBA DATA project's existing API.

The China national-team archive remains a separate planned archive. No verified public national-team data endpoint is currently registered in the API catalog, so WCBA club data is not repurposed as national-team data.

## Responsive behavior

Desktop and mobile share the same WKBL-inspired visual language. Mobile reorganizes navigation, cards, tables and controls for narrow screens rather than shrinking the desktop layout.
