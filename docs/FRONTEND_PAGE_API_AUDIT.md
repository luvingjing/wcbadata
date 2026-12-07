# Frontend page and API coverage audit

This change is presentation-only. It does not alter the D1 schema, migrations, collectors, source adapters, API response contracts, or statistical definitions.

## Public pages

| Page | Existing project API calls | Status |
|---|---|---|
| Home | `/api/seasons`, `/api/summary`, `/api/schedule`, `/api/standings`, `/api/rankings` | Connected |
| Schedule | `/api/seasons`, `/api/schedule`, `/api/teams` | Connected |
| Standings | `/api/seasons`, `/api/phases`, `/api/standings` | Connected |
| Player rankings | `/api/seasons`, `/api/phases`, `/api/rankings` | Connected |
| Team directory | `/api/seasons`, `/api/teams` | Connected |
| Team profile | `/api/seasons`, `/api/teams/:id` | Connected |
| Player directory | `/api/seasons`, `/api/teams`, `/api/players` | Connected |
| Player profile | `/api/seasons`, `/api/players/:officialPlayerId` | Connected |
| Match detail | `/api/matches/:id` | Connected |
| Search | `/api/seasons`, `/api/teams`, `/api/players` | Connected |
| Data center | `/api/summary`, `/api/sync-status` | Connected |
| China national team archive | No verified public national-team data endpoint is registered in the current API catalog | Not data-connected; keep as an explicitly planned archive until a verified project endpoint and dataset exist |

The national-team page must not repurpose WCBA club roster/statistics as national-team data. No fabricated rows or inferred international records are displayed.

## Administration pages

The existing admin workspace continues to use its protected `/api/auth/*` and `/api/admin/*` endpoints through `assets/admin.js`. This UI-only change does not change authorization or write operations.

## Responsive behavior

- All public and admin HTML pages share `assets/wkbl-inspired.css`.
- `assets/device-mode.js` detects mobile browser user agents and sets a device-mode attribute.
- Layout also uses viewport breakpoints so narrow desktop windows and tablets remain usable.
- Desktop and mobile share the same colors, typography, component language, and information hierarchy; mobile reorganizes the layout rather than shrinking desktop tables.

## Reference roles

- WKBL: shared desktop/mobile visual language and match-center-first page composition.
- Basketball-Reference: statistics-oriented information architecture (season, team, player, rankings, game detail and historical records).
- WCBA DATA repository: sole source of data contracts, stored fields, official source snapshots and statistical meaning.
