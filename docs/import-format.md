# 标准 JSON 导入格式（schema_version 1）

当前版本采用**人工核验后导入**，不会自动猜测 WCBA 官网接口字段。先从官方页面或已验证数据源取得 JSON，再转换为本文件规定的格式。管理页面为 `/admin.html`，Cloudflare Pages 项目需设置 Secret `ADMIN_TOKEN`。不要把密钥写进 GitHub 文件。

**来源白名单（强制）**：标准 JSON 导入的 `source.code` 必须为 `wcba`，`source.endpoint` 必须是 `cba.net.cn` 或 `www.cba.net.cn` 域名下的 WCBA 页面（路径以 `/wcba` 开头，页面参数 `competitionId=56`）。官方页面源码中实际调用的数据接口统一位于 `https://www.cba.net.cn/datahub/cbamatch/...`，底层 API 路径本身不含 `/wcba`；这些 API 仅在由已验证的 WCBA 页面发起、并固定 `competitionId=56` 或携带该 WCBA 页面上下文时使用。禁止使用男子 CBA、NBL 页面或未列入适配器的接口。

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
      "round_id": null,
      "round_label": "第19轮",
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
- `stats` 是保留原始指标名称的 JSON 对象。不要把场均数据误当成单场数据。犯规类别字段 T/U/D（Technical / Unsportsmanlike / Disqualifying Foul）属于普通技术统计字段，应按来源原始键保留在 `stats` 中，不建立独立项目或数据表；只有 T、U、D 三项齐全时才可计算 TUD 合计。
- 单次文件最大 1 MiB；球队最多 100、球员 3000、比赛 1000、球员赛季统计 10000、排名 10000。Pages Functions API 会按每批 100 条 SQL 分批写入；单次导入 SQL 操作上限为 10000 条。超过上限需按赛季阶段拆分文件。
- 导入时 D1 会保存任务状态。原始 JSON 不会自动归档到对象存储。
- 重复导入以官方 ID upsert。缺失的记录不会自动删除，避免局部文件误删赛季数据。`round_label` 是可选人工维护字段，不从官方接口推导；官方 `round_id` 仅作为来源技术字段，可为空。重复导入不会覆盖已人工填写的 `round_label`。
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


## WCBA 官方页面接口适配器

已根据项目中提供的 5 份 WCBA 页面源码接入 Pages Functions 共用的接口适配器，目前登记 15 个接口：

- 数据中心页面：`/wcbasjzx/`，包含球员基础资料、最近比赛、赛季/赛段菜单。
- 赛程赛果页面：`/wcbascsg/`，包含赛段菜单、最近赛程、赛程列表、WCBA 球队排名。
- 球员详情页面：`/wcbaqyzhsj/`，包含球员资料和个人统计。
- 比赛详情页面：`/wcbascsgqdsj/`，包含比分、球队数据和得分过程。
- 排行榜页面：`/wcbapxb/`，包含 WCBA 球队排名及扩展排名。

Pages Functions 管理接口（均要求 `Authorization: Bearer ADMIN_TOKEN`）：

- `GET /api/admin/wcba/endpoints`：返回已登记的接口清单和允许参数。
- `POST /api/admin/wcba/probe`：按接口 key 和参数代理请求官方 JSON。请求体示例：

```json
{
  "key": "player_basic",
  "source_page": "https://www.cba.net.cn/wcbasjzx/index.jhtml?competitionId=56&seasonId=2286",
  "params": {
    "seasonId": "2286",
    "phaseId": "",
    "page": 1,
    "size": 20,
    "sort": ""
  }
}
```

已重新逐份核对用户提供的五份 `.mht` 页面源码：页面调用均使用 jQuery `$.getJSON`（即 GET 请求并期望 JSON 响应）。`playerbasicpage` 源码明确包含 `size`、`sort` 参数；赛程赛果源码明确包含 `/cbamatch/games/lastlymatchschedule`，因此现已纳入登记。适配器只允许固定的官方 API 主机、这些 WCBA 页面源码中出现的接口路径和各自参数；来源页面必须是 HTTPS 的 `cba.net.cn/wcba...` 页面且 `competitionId=56`。对于源码中出现的通用排名分支 `/cbamatch/rank/teamrankfirst`，不纳入适配器，只保留 WCBA 专用 `/cbamatch/rank/teamrankfirstwcba`。接受的接口请求会自动固定赛事 ID（适用时）。接口响应目前由 probe 原样返回用于结构核验，**不会自动写入 D1**。完成响应字段映射、分页和赛季/比赛/球员 ID 关系核验后，才可以接入正式导入，避免未经核实的数据污染数据库。


## 2026-2027 赛季原始采集器

- 固定 WCBA 官方赛季 ID：`2286`，赛事 ID：`56`。来源页面均为 `https://www.cba.net.cn/wcba...`。
- 管理接口 `POST /api/admin/wcba/collect` 会采集赛段菜单、赛程菜单、最近比赛、最近赛程、赛程列表、球员基础资料、WCBA 球队排名及相关榜单接口，并把原始 JSON 响应和 SHA-256 摘要写入 D1 的 `raw_api_snapshots`。
- 该阶段只保存原始响应，不会猜测字段或把未经映射的数据写入比赛/球员统计表。字段映射完成后再做标准化入库。
- 需先按顺序应用 `0001` 至 `0004` 数据库迁移，并部署 Cloudflare Pages Functions，再由已授权管理员触发采集。前端通过 `/api/sync-status` 显示最近一次采集状态。


## 比赛轮次人工维护

- 比赛的主要时间索引是 `match_date`，前台按比赛日期展示，不要求官方提供轮次。
- `round_id` 是官方接口内部的技术字段，不作为用户可见轮次，也不作为比赛入库的必填条件。
- `round_label` 是后台维护人员手动填写的显示标签，例如“第19轮”；可以为空、修改或清空。
- 管理后台“人工安排比赛轮次”支持勾选多场比赛后批量设置同一个轮次，也支持批量清空。
- 数据采集即使需要通过官方 `roundId` 参数分批请求，也只把它当作接口查询参数；汇总后按比赛日期组织，不把该参数当成业务轮次。
- 首次部署需应用数据库迁移 `migrations/0005_manual_match_round.sql`，为 `matches` 表增加 `round_label`。
