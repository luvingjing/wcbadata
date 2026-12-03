# 标准 JSON 导入格式（schema_version 1）

当前版本采用**人工核验后导入**，不会自动猜测 WCBA 官网接口字段。先从官方页面或已验证数据源取得 JSON，再转换为本文件规定的格式。管理页面为 `/admin.html`，Worker 需设置 Secret `ADMIN_TOKEN`。不要把密钥写进 GitHub 文件。

**来源白名单（强制）**：导入 JSON 的 `source.code` 必须为 `wcba`，`source.endpoint` 必须是 `cba.net.cn` 或 `www.cba.net.cn` 域名下、路径包含 `/wcba` 的网址。`/nbl`、`/cba` 或其他路径一律拒绝；不能只凭域名相同认定为 WCBA。

## 最小结构

```json
{
  "schema_version": 1,
  "source": {"code": "wcba", "name": "WCBA official data", "endpoint": "https://www.cba.net.cn/wcbasy/index.jhtml?competitionId=56&seasonId=2092"},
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
    {"official_player_id": "official-player-id", "name_zh": "韩旭", "name_latin": "Han Xu", "jersey_number": "10", "position": "CENTER", "birthday": "1999-10-31", "nationality": "中国", "height_cm": 205, "weight_kg": 90}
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
- 单次文件最大 1 MiB；球队最多 100、球员 3000、比赛 1000、球员赛季统计 10000、排名 10000。Worker 会按每批 100 条 SQL 分批写入；单次导入 SQL 操作上限为 10000 条。超过上限需按赛季阶段拆分文件。
- 导入时 D1 会保存任务状态。原始 JSON 不会自动归档到对象存储。
- 重复导入以官方 ID upsert。缺失的记录不会自动删除，避免局部文件误删赛季数据。
- 当前没有开启自动抓取。已发现的 WCBA 接口路径尚未通过真实响应完成字段核验；在验证请求参数、响应结构和单场球员统计来源前，不执行自动采集。

## 球员身份与资料标准（强制）

- 中国球员必须提供 `name_zh`（中文姓名）和 `name_latin`（规范拼音，例如 `Han Xu`）；外国球员使用其正式罗马字母姓名，不强制编造中文译名。外国球员可将 `name_zh` 留空，`name` 与 `name_latin` 填写正式罗马字母姓名。
- `name` 仅为旧格式兼容字段；新数据必须使用 `name_zh` 和 `name_latin`。缺少拉丁字母姓名的历史记录会进入后台“球员资料待补充”。
- `position` 仅允许 `PG`、`SG`、`SF`、`PF`、`CENTER`。导入时可识别常见中文/英文别名并规范化；无法识别的位置留空，后台人工核实。不得保存混合位置。
- 球员内部 ID 与姓名无关。官方 ID 按数据来源保存在外部 ID 映射表；不同赛季或球队出现的同名记录不会仅凭姓名自动合并。
- 后台“扫描可疑球员”按中文姓名、拼音/罗马字母姓名、出生日期找候选。姓名和出生日期同时相同会标红，但仍必须由管理员确认。
- 确认同一人后，历史统计与外部 ID 会迁移至内部 ID 较小的主球员；原记录保留并标记为 merged，不物理删除。合并发生统计键冲突时，以 JSON 字段合并保留双方非重叠指标。确认不同则保留两人并记录审核结论。

- 球员中国球员头像文件名使用“中文姓名-拼音.webp”，例如 `韩旭-Han-Xu.webp`；外国球员使用正式罗马字母姓名，例如 `Breanna-Stewart.webp`。缺少拉丁字母姓名的历史记录暂用现有姓名文件名，待资料补齐后再补传标准文件。文件名不得使用随机编号。


## 外部球员 ID 解析与导入顺序

- 导入时先按 `(source, external_id)` 查询 `player_external_ids`。已有映射优先，导入文件不能改写已确认的内部球员 ID。
- 没有映射时，再按 `players.official_player_id` 查找；仍不存在才创建球员并登记外部 ID。
- 球员赛季统计、比赛统计和排行榜必须使用预解析出的内部 `player_id`。找不到对应球员时停止导入，不静默丢弃统计。
- 外部 ID 已映射到其他内部记录时，不自动改绑，暂停并交由后台人工核实。
- 不同赛季官方 ID 变化时，不能仅凭新 ID 推断同一人。管理员确认合并后，外部 ID 映射转移至较小的内部 ID，后续导入复用该 ID。
