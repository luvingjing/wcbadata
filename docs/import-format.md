# 标准 JSON 导入格式（schema_version 1）

当前版本采用**人工核验后导入**，不会自动猜测 WCBA 官网接口字段。先从官方页面或已验证数据源取得 JSON，再转换为本文件规定的格式。管理页面为 `/admin.html`，Worker 需设置 Secret `ADMIN_TOKEN`。不要把密钥写进 GitHub 文件。

## 最小结构

```json
{
  "schema_version": 1,
  "source": {"name": "WCBA official data", "endpoint": "manual-verified"},
  "season": {
    "name": "2025-2026赛季",
    "competition_id": "wcba",
    "official_season_id": "填入官方赛季ID",
    "start_date": "2025-10-01",
    "end_date": "2026-04-30",
    "is_current": true
  },
  "teams": [
    {"official_team_id": "official-team-id", "name": "球队名称", "short_name": "简称", "city": "城市"}
  ],
  "players": [
    {"official_player_id": "official-player-id", "name": "球员姓名", "jersey_number": "10", "position": "后卫", "height_cm": 180, "weight_kg": 70}
  ],
  "matches": [
    {
      "official_match_id": "official-match-id",
      "official_game_id": "official-game-id",
      "phase_id": "regular",
      "round_id": "1",
      "match_date": "2025-11-01 19:30:00",
      "status": "finished",
      "home_official_team_id": "official-team-id",
      "away_official_team_id": "opponent-team-id",
      "home_score": 80,
      "away_score": 75,
      "venue": "场馆",
      "periods": [{"period": "Q1", "home_score": 20, "away_score": 18}],
      "team_stats": [{"official_team_id": "official-team-id", "stats": {"rebounds": 30, "assists": 18}}],
      "player_stats": [{"official_player_id": "official-player-id", "official_team_id": "official-team-id", "source_status": "verified", "stats": {"pts": 12, "reb": 5, "ast": 3}}]
    }
  ],
  "player_season_stats": [
    {"official_player_id": "official-player-id", "official_team_id": "official-team-id", "phase_id": "regular", "count_type": "average", "stats": {"pts": 15.2, "reb": 6.1}}
  ],
  "standings": [
    {"official_team_id": "official-team-id", "phase_id": "regular", "rank": 1, "wins": 10, "losses": 2, "stats": {"points_for": 900}}
  ],
  "rankings": [
    {"official_player_id": "official-player-id", "phase_id": "regular", "category": "pts", "rank": 1, "value": 25.4, "stats": {"games": 12}}
  ]
}
```

## 规则与限制

- `season.competition_id` 与 `season.official_season_id` 是赛季唯一键；同一赛季重复导入会更新，不会重复创建。
- 球队和球员必须提供官方 ID。比赛的主客队 ID、球员统计的球员 ID必须先出现在同一批次已导入的数据中，或已存在数据库。
- `stats` 是保留原始指标名称的 JSON 对象。不要把场均数据误当成单场数据。
- 单次文件最大 1 MiB；球队最多 100、球员 3000、比赛 1000、球员赛季统计 10000、排名 10000。若语句数量超过 400，请拆分文件。
- 成功导入时，上传 JSON 原文会先存入 R2 的 `raw-imports/`，D1 保存归档索引和任务记录。失败时原文可能仍留在 R2，便于排查。
- 重复导入以官方 ID upsert。缺失的记录不会自动删除，避免局部文件误删赛季数据。
- 当前没有开启自动抓取。已发现的 WCBA 接口路径尚未通过真实响应完成字段核验；在验证请求参数、响应结构和单场球员统计来源前，不执行自动采集。
