# WCBA 数据架构与开发规范

> 项目：WCBA Stats（wcbadata）  
> 维护基准：2026-12-07  
> 审计对象：GitHub `main` 分支，审计时 HEAD 为 `7085e77a0597ab486c29e96abbb054244c1ad668`  
> 本文是平台的数据模型和开发决策基准。它描述代码层面的能力，不代表已经核实线上 D1 中每个赛季的数据行数。

## 1. 建设目标

WCBA Stats 不应只是一套赛程、比分和排行榜页面，而应逐步成为覆盖联赛、赛季、球队、球员、比赛和历史统计的结构化篮球数据平台。

主要参考：

- [Basketball-Reference](https://www.basketball-reference.com/)：学习赛季、球队、球员、比赛记录之间的关联，以及 totals、per game、advanced、game logs、历史纪录等不同视图。
- [Basketball-Reference 联盟场均统计](https://www.basketball-reference.com/leagues/NBA_stats_per_game.html) 与 [累计统计](https://www.basketball-reference.com/leagues/NBA_stats_totals.html)：学习统计口径分离。
- [中国篮协 WCBA 数据中心](https://www.cba.net.cn/wcbasjzx/index.jhtml?competitionId=56&seasonId=2092)：官方页面明确展示球员基础数据、球员比赛统计、球员高阶数据、球队基础数据、球队比赛统计、球队高阶数据及 TUD 统计等分类。这是 WCBA 本身的重要数据调查入口。
- [NBA Stats 统计术语表](https://www.nba.com/stats/help/glossary)：学习统计定义、公式和分类，不直接照搬 NBA 专属指标。
- [中国篮协资料下载](https://www.cba.net.cn/jsbbzlxz/index.jhtml)：留意官方赛事数据采集质量与维度标准等规范文件。

以上网站用于学习信息架构、统计分类和定义。不得将其页面字段直接假定为 WCBA 已有接口，也不得未经授权复制受限制的数据。

## 2. 不可违反的开发原则

1. **先核实来源，再建字段。** 每个字段要有来源、定义、单位、统计范围和更新时间；未知字段保留原始值，不猜含义。
2. **实体与统计分离。** 球员档案不是球员赛季统计；球队资料中的球员阵容不是球员档案；球队单场统计不是球队赛季统计。
3. **原始、标准化、计算三层分离。** 官方响应快照是原始层；业务表是标准化层；场均、累计、效率等推导结果是计算层。计算值必须注明公式和来源。
4. **赛季是所有历史统计的核心维度。** 球员和球队可跨赛季延续；阵容、比赛、排名和统计必须带赛季/赛段上下文。
5. **时间统一按北京时间展示和判断。** 纯日期或无时区的 WCBA 日期按 Asia/Shanghai 解释；明确带 Z 或偏移量的时间先转换为北京时间。
6. **完整性优先于速度。** 批量响应必须检查轮次/页数/总量/重复 ID；无法证明完整时应回退或标记待核验。
7. **不因能计算就删除官方数据。** 平台计算值用于补充和交叉校验，官方值保留来源及原始口径。
8. **迁移必须可回滚、可校验。** 不直接删除历史数据或重建生产表；先备份、写迁移、验证旧数据映射，再切换读写。
9. **不将任务状态等同于数据完整。** completed 只表示任务执行完成，数据完整性还需按赛季、赛段和实体核验。
10. **不创建未经授权的独立 Cloudflare Worker 或外部备份服务。** 当前部署基线是一个 Cloudflare Pages 项目、Pages Functions 和一个 D1；GitHub Actions 负责定时监测及执行队列任务。

## 3. 目标数据领域

### 3.1 联赛、赛季与赛段

应覆盖：
- 联赛标识与官方 competition ID（WCBA 当前为 56）。
- 赛季名称、官方 season ID、开始/结束日期、当前赛季标记。
- 赛段/阶段、阶段类型、官方 phase ID、赛段名称、赛制说明。
- 赛段与球队/比赛/统计的关联。

建议以 `seasons` 为赛季主实体，赛段应逐步形成独立、可查询的标准化实体表；在此之前不得把原始快照中的 phase 菜单误认为已进入正式业务表。

### 3.2 球队资料

球队实体应跨赛季稳定，包含：
- 平台内部球队 ID、WCBA 官方球队 ID。
- 正式名称、历史名称/冠名变更记录（未来建设）。
- Logo、主场/城市等经过核实的基础资料。
- 球队参加某赛季的关联记录。
- 球队每赛季的成绩、阵容、比赛记录和统计。

`teams` 保存跨赛季球队实体；`team_seasons` 保存球队参加赛季的关系。球队赛季排名与球队资料不能混为一谈。

### 3.3 球队资料中的球员阵容

统一使用“**球队资料—球员阵容**”这一名称，不使用容易与球员档案混淆的“球员名单”。

阵容关系至少包含：
- season_id、team_id、player_id。
- 球衣号码、位置（如官方提供且确认）。
- 来源、首次发现/最后确认时间。
- 可选的加入日期、离队日期、效力状态。

球员档案是球员个人身份；阵容是某赛季球员与球队的关系。转会、注册变更和赛季间变动必须保留历史。

**现有结构限制：** `player_team_seasons` 目前有 `UNIQUE(season_id, player_id)`，同一球员一个赛季只能对应一支球队。它不能完整表达赛季中途转会。后续需先检查实际数据，再通过新迁移调整为可表达多段效力关系的结构；不能直接删掉当前唯一约束。

### 3.4 球员资料与档案

球员是跨赛季稳定实体：
- 平台内部 player ID。
- WCBA 官方 ID 及其他来源 ID 映射。
- 中文姓名、罗马字母/英文原名。
- 出生日期、国籍、身高、体重、位置、头像等个人资料。
- 身份审核、人工修正和合并历史。

`players` 是球员实体；`player_external_ids` 保存来源 ID。姓名不是主键，不能因更名或音译变化创建新球员。个人档案不应保存赛季阵容的唯一真相。

### 3.5 比赛与赛程

每场比赛应记录：
- 内部 match row ID。
- 官方 matchId 和 gameId。
- season_id、phase_id、round_id。
- 北京时间比赛日期、场馆、主客队、状态、比分。
- 官方来源和更新时间。

**身份规则：** 官方 matchId 可能在同一轮对应多场比赛，gameId 才是单场比赛的唯一标识。现有迁移 0018 已将 `official_game_id` 设为唯一、`official_match_id` 作为非唯一来源字段；后续不得回退为只用 matchId 去重。

### 3.6 比赛级统计

应拆分为不同数据对象：

- 比赛比分与节次：`matches`、`match_period_scores`。
- 球队单场技术统计：`team_match_stats`。
- 球员单场技术统计：`player_match_stats`。
- 比赛得分事件/过程：`match_score_events`。

当前比赛采集器已登记并调用：
- `match_scores`：比分及节次数据。
- `match_team_data`：双方球队单场技术统计。
- `match_player_data`：球员单场 Box Score，路径 `/cbamatch/games/player/playerdata`，参数仅 `gameId`。
- `match_player_max_item`：双方球员单场最高数据，路径 `/cbamatch/games/player/playermaxitem`，参数仅 `gameId`。
- `match_score_process`：比赛得分过程。

**接口证据来自用户提供的 WCBA 比赛详情页 MHT 源码。** 页面 JavaScript 对两个接口均使用 `$.getJSON`，请求参数为 `gameId`；球员数据接口成功时将 `res.data` 赋给 `tableData`，并分别绑定 `tableData[0].teamPlayerData` 与 `tableData[1].teamPlayerData`。因此，官方页面使用的是双方球队分组下的球员记录，而不是仅有球队合计。源码页面还列出了 playerId、playerName、number、minutes、points、shot、twoPoints、threePoints、foulShot、offensiveRebound、defensiveRebound、rebound、assists、turnover、steals、dnk、blocks、fouls、positiveNegativeValue 等字段。

当前代码已登记两个接口，并已将球员数据采集接入比赛详情任务：原始响应由 `raw_api_snapshots` 留存；解析后尝试按官方 playerId/teamId 映射内部球员和球队，再写入 `player_match_stats.stats_json`。单场最高数据接口目前作为原始快照保存，尚未建立独立标准化表。相关 GitHub Actions CI 已通过 JavaScript 语法检查；正式生产数据量、接口实际响应结构、D1 表结构兼容性及线上运行结果仍待核验；不得将代码提交等同于已经采集到数据。

### 3.7 球员赛季统计

至少区分：
- 官方累计统计。
- 官方场均统计。
- 官方每分钟/其他换算口径（以 WCBA 页面实际定义为准）。
- 官方高阶统计。
- 按赛季、赛段、球队的统计范围。
- 平台由单场记录计算的累计和场均数据。

现有 `player_season_stats` 将官方 selector 组合保存于 `count_type`，例如 `dataType:countType`，并将原始指标对象放在 `stats_json`。现有采集器对每名球员使用 dataType=1 的 countType=0/1/2，以及 dataType=2 的 countType=1。**这些 selector 的业务含义必须对照 WCBA 页面脚本/字段说明确认，不能只根据数字命名。**

需要建立统计字典，至少包含 metric_key、中文名、官方字段名、定义、单位、类型、公式、适用范围、来源 selector、可否由单场统计汇总。

### 3.8 球队赛季统计与排名

需要分开管理：
- 官方积分榜/排名。
- 球队赛季累计和场均统计。
- 进攻、防守、对手统计。
- 主客场、赛段、分组表现。
- 平台由比赛结果或球队单场统计计算的值。

现有 `team_standings` 保存排名/胜负及 JSON；`team_match_stats` 保存单场球队统计。当前独立 `team_statistics` 任务主要请求 `team_rank_home` 并写入 `team_standings`，不是完整的球队赛季技术统计采集。不能把它称为已具备完整球队赛季统计。

### 3.9 排行榜、历史纪录和专题

排行榜应由官方排名或有明确定义的标准化统计生成，保留资格门槛和统计范围。历史纪录、奖项、教练、裁判、转会、观众等可作为后续模块，只有来源稳定且项目有实际需求时才建设。

## 4. 当前仓库表与职责映射

| 表 | 当前职责 | 审计说明 |
|---|---|---|
| seasons | 赛季实体 | 已有 |
| teams | 球队实体 | 已有 |
| team_seasons | 球队参加赛季 | 已有 |
| players | 球员档案 | 已有 |
| player_external_ids | 球员来源 ID 映射 | 已有 |
| player_team_seasons | 球队资料中的球员阵容 | 已有；唯一约束限制赛季内转会 |
| matches | 赛程与比赛结果 | 已有；gameId 唯一 |
| match_period_scores | 分节比分 | 已有 |
| team_match_stats | 球队单场统计 | 已有 |
| player_match_stats | 球员单场统计 | 已增加 playerdata 解析与入库链路；待 CI/线上验证和历史回填 |
| player_season_stats | 球员赛季统计 | 已有 |
| player_split_stats | 球员分项统计 | 已有；需核对具体 split 来源/含义 |
| team_standings | 球队排名/成绩 | 已有；不等于球队完整赛季技术统计 |
| player_rankings | 官方球员排名 | 已有 |
| match_score_events | 比赛得分事件 | 已有；不等于完整逐回合 play-by-play |
| raw_api_snapshots | 原始接口快照 | 已有；D1 容量和保留策略需治理 |
| wcba_collection_tasks / logs | 采集任务和请求日志 | 已有 |
| wcba_monitor_runs / events | 定时监测记录 | 已有 |
| data_sources | 数据来源登记 | 已有 |
| player_identity_reviews / player_name_alignment | 球员身份与姓名审核 | 已有 |

目前没有发现独立的标准化赛段实体、教练/工作人员、奖项、交易/转会事件、完整球员单场统计采集模型、球队赛季完整技术统计模型。它们应列为待评估，而不是宣称一定需要一次性全部建设。

## 5. 当前官方接口登记与采集职责

可直接打开后台可读的 [WCBA 官方接口调用清单](./wcba-api-catalog.html)，其中汇总接口键、路径、允许参数、用途、ID 说明及迁移注意事项。该清单与 `worker/wcba-source.js` 的登记保持对应；接口返回和线上可用性仍需按真实样本核验。


当前 `worker/wcba-source.js` 登记的接口包括：

| 接口键 | 官方路径 | 当前职责 |
|---|---|---|
| player_basic | /cbamatch/dc/playerbasicpage | 赛季球员列表/阵容候选数据及球员 ID 发现 |
| player_header | /cbamatch/player/playerheader | 球员个人档案 |
| player_statistics | /cbamatch/player/playerstatistics | 球员赛季统计 |
| team_items | /cbamatch/team/teamitems | 球队基础资料/赛季关联 |
| team_rank_wcba | /cbamatch/rank/teamrankfirstwcba | WCBA 排名数据 |
| team_rank_extra | /cbamatch/team/teamoutrank | 其他球队排名数据 |
| team_rank_home | /cbamatch/home/matchoutrank | 首页球队排名数据 |
| match_phase_menus | /cbamatch/games/phasemenus | 赛段菜单 |
| match_menus | /cbamatch/games/matchmenus | 比赛菜单 |
| schedule_menus | /cbamatch/games/matchmenusschedule | 赛程轮次菜单 |
| schedules | /cbamatch/games/matchschedules | 赛程 |
| match_scores | /cbamatch/games/matchinfoscores | 比分/节次 |
| match_team_data | /cbamatch/games/team/teamdata | 球队单场技术统计 |
| match_player_data | /cbamatch/games/player/playerdata | 双方球员单场 Box Score；写入 player_match_stats | 
| match_player_max_item | /cbamatch/games/player/playermaxitem | 双方单场最高数据；先保留原始快照 |
| match_score_process | /cbamatch/games/team/scoreprocess | 比赛得分过程 |
| match_lastly / match_lastly_schedule | /cbamatch/games/lastlymatch* | 当前赛季/轮次发现辅助 |

注意：当前登记表中没有独立的 player game box score、team season advanced stats 或 TUD 专用接口。官方数据中心展示这些栏目是进一步调查的线索，不是接口已被验证的证据。

## 6. 采集和更新策略

### 6.1 任务边界

当前有七类独立任务：球员资料、球员统计、球队资料、赛季与赛段、赛程、比赛数据、球队统计。任务类型是执行单元，不等于最终数据领域。

当前 `.github/workflows/wcba-monitor.yml` 每 6 小时运行监测；监测产生的任务可由 GitHub Actions runner 调用 API 执行。管理员在后台手动启动任务时，页面 JavaScript 也会驱动任务批次。当前架构不是一个常驻的独立 Cloudflare Worker。

### 6.2 增量策略必须按数据类型区分

- 赛季/赛段：官方菜单变化或定期复核时更新。
- 球队资料：官方球队 ID/名称变化时更新；Logo 等人工媒体字段不得被采集清空。
- 球员档案：缺失时补齐；官方个人信息变化时更新；人工确认字段不得被覆盖。
- 球队赛季阵容：赛季初建立，赛季期间必须能识别转会、球衣号码和球队归属变化。
- 赛程：未来赛程持续检查，状态/时间/对阵变更要更新。
- 近期已结束比赛：允许刷新比分和详情。
- 历史比赛：若详情完整则避免重复请求；若缺字段、数据校验失败或官方修订则补采。
- 球员赛季统计：进行中赛段定期刷新；历史赛季缺失时必须允许强制补采。
- 球队排名/统计：进行中赛季按赛程和官方更新节奏刷新；历史赛季缺失时必须允许补采。

**当前增量逻辑待整改：**
- `player_statistics` 在赛段没有今天至过去三天比赛时会跳过请求，但没有先检查该赛段的历史球员统计是否已经完整。这会导致缺失的历史统计无法通过普通任务补齐。
- `team_statistics` 同样按近期赛程判断跳过，但没有先核验该赛季排名记录是否存在/完整。
- `player_profiles` 对档案完整且已有赛季阵容关系的球员会跳过 player_header；赛季中球队/号码变化可能因此未被刷新。
- 比赛详情的历史补采已增加 periods/team stats/score events 完整性检查，建议把同类“先检查完整性、再决定跳过”原则推广到其他数据类型。

### 6.3 请求限速与保护

当前 `wcba-source.js` 代码注释和 SQL 逻辑采用共享 D1 请求调度，实验设置为每 500ms 预留一个请求 slot、60 秒窗口最多 120 次；429/403 有暂停保护。README 仍描述每秒一次、每分钟 60 次，文档与代码不一致。该设置是项目实验值，不代表官方允许的访问频率；不得绕过 429/403 或提高并发规避保护。应在官方允许范围和实际响应下确定生产值，并同步更新文档。

### 6.4 原始响应与存储

当前快照正文保存在 D1 的 `raw_api_snapshots.raw_json`。D1 同时承担业务查询和大体量原始 JSON 存储，长期有容量和备份风险。建议先增加快照保留、去重、压缩/归档策略评估；如将来决定使用 R2，必须先设计对象键、生命周期、恢复流程和 D1 引用，不在未授权情况下直接接入。

### 6.5 前台单场数据查询链路（2026-12-08 更新）

基于已登记的官方接口：
- `match_player_data`：`/cbamatch/games/player/playerdata?gameId=...`，解析双方 `teamPlayerData`，原始球员字段保存在 `player_match_stats.stats_json`。
- `match_team_data`：`/cbamatch/games/team/teamdata?gameId=...`，解析后保存在 `team_match_stats.stats_json`。
- 比赛结果和分节比分关联 `matches` 与 `match_period_scores`。

新增只读查询：
- `GET /api/player-game-log/{officialPlayerId}?seasonId=...`：球员逐场记录，关联比赛、对手、比分和球队。
- `GET /api/team-game-log/{teamId}?seasonId=...`：球队逐场技术统计和比赛结果。
- `GET /api/player-game-leaders?seasonId=...&metric=points|rebounds|assists|steals|blocks|turnovers|fouls`：从已入库球员单场记录计算累计、场均和单场最高；只对返回字段可解析的记录计算。

这些接口只查询现有 D1 业务表，不创建新表、不覆盖官方原始统计。单场汇总的累计/场均仅代表已入库记录；在逐赛季、赛段完成覆盖审计前，不得将其宣传为完整赛季官方总量或场均排名。

**统计 selector 口径约束：** `player_season_stats.count_type` 保存 `dataType:countType` 组合。官方页面 selector 的业务含义尚未全部通过页面脚本/字段说明核实，前台暂以“官方口径 0/1/2”标识，不擅自称为总量或场均。后续确认后再更新统计字典与页面标签。

**当前缺口：** main 分支前台仍引用 `/api/tud-rankings`，但当前 `worker/index.js` 尚无对应路由；因此 TUD 面板/球员 TUD 分类尚未形成可用的完整链路，应在补齐并验证 CBA 专用接口前视为待修复，不得当作已上线功能。

## 7. 关键整改发现

| 优先级 | 发现 | 影响 | 建议 |
|---|---|---|---|
| P0 | WCBA 官方数据中心存在球员比赛统计、球员高阶、球队比赛、球队高阶、TUD 分类，但接口未登记 | 决定比赛级数据模型和采集架构 | 检查官方页面 JS、请求参数和响应，建立接口证据表 |
| P0 | 未核验线上 D1 各赛季的实际数据行数/完整性 | 无法判断历史赛季是否真的齐全 | 增加只读审计报表，逐赛季、赛段统计行数和覆盖率 |
| P0 | `/api/health` 的 migrationsReady 只检查 9 张表，不能证明全部迁移已应用 | 健康状态可能误报完整 | 改为 migration ledger/完整关键表与索引检查 |
| P1 | `player_team_seasons` 唯一约束不支持同赛季多队效力 | 转会历史和球队阵容不准确 | 设计多段效力关系迁移 |
| P1 | 历史 player_statistics 缺失时可能被“无近期比赛”跳过 | 历史数据无法补齐 | 改为先做完整性检查，提供强制补采 |
| P1 | 历史 team_statistics 缺失时可能被“无近期比赛”跳过 | 历史排名无法补齐 | 改为检查官方排名记录/覆盖度后再跳过 |
| P1 | player_profiles 可能不刷新已存在阵容关系 | 球衣号码/球队变更滞后 | 阵容同步与个人档案刷新分离 |
| P1 | 球员统计 selector 的数字口径不够自解释 | 前端映射/排行榜可能误读 | 建立官方字段字典，统一数据类型和统计口径 |
| P1 | 缺少球队赛季技术统计标准化表 | 不能系统展示球队赛季 totals/per game/advanced | 先确认官方字段和口径，再建模 |
| P1 | 球员单场统计刚接入采集链路，尚未完成线上样本核验/历史回填 | 比赛页球员统计覆盖仍未知 | 验证 playerdata 响应与表结构，完成重复/缺失检查和历史补采 |
| P1 | 健康检查/迁移测试未验证完整 0001–0021 顺序 | 迁移兼容性风险 | CI 在空 SQLite 中按序执行全部迁移并验证核心约束 |
| P2 | `stats_json` 广泛承载未标准化指标 | 字段难查询、类型难验证 | 保留原始 JSON，同时逐步标准化高频字段 |
| P2 | 历史名称、教练、奖项、场馆等实体模型尚不完整 | 历史页面内容受限 | 按来源可用性和产品需求逐步增加 |
| P2 | 原始快照长期存 D1 | 容量增长 | 建立快照清理/归档与备份计划 |
| P2 | 当前开发测试数量有限 | 重构缺少回归保护 | 为采集解析、统计计算、时区、数据映射增加自动化测试 |
| P2 | README 和 data-model 文档与代码规则不一致 | AI 后续开发可能依据过时规范 | 文档单一事实来源，CI 或检查清单同步 |

## 8. 统计定义和质量校验

每个统计字段必须记录：
- `metric_key`：平台稳定字段键。
- `official_key`：官方响应原始键。
- `display_name_zh`：中文显示名。
- `definition`：指标定义。
- `unit`：单位（次、分、分钟、百分比等）。
- `scope`：player/team、game/season/phase。
- `aggregation`：sum、average、ratio、rate 或 non-additive。
- `formula`：平台计算公式（若适用）。
- `source_selector`：官方 dataType/countType 或接口参数。
- `verified_status`：未核验/已核验/存在口径差异。

基本校验：
- FGM ≤ FGA；3PM ≤ 3PA；FTM ≤ FTA。
- REB = OREB + DREB（若官方提供拆分，需允许官方口径差异并记录）。
- PTS 应与 2PM×2 + 3PM×3 + FTM 相符（若官方字段口径允许）。
- 球队比赛得分应与比分数据一致。
- 单场球员统计求和与球队统计只对可加总指标做核验；助攻、篮板等要考虑技术统计修订和定义差异。
- 场均值不能简单对每场场均数做不加权平均；应由总量/出场场次或官方定义计算。
- 命中率必须由命中数/出手数计算，不能对每场命中率做简单平均。
- 不同赛段/阶段不可未经定义直接合并。
- 缺失、0、未参赛和不适用必须区分，不能全部填 0。

## 9. 当前部署与运行边界

- Cloudflare Pages：静态页面。
- Pages Functions：API 入口。
- D1：业务数据和采集记录，绑定名 DB，数据库 wcba-db。
- GitHub Actions：定时监测并按队列执行任务；管理员也可在后台手动执行。
- 当前没有独立常驻 Cloudflare Worker 作为采集服务。
- 当前代码对 2026–2027 赛季的默认常量/页面 URL 使用官方 season ID 2286；后续应改为统一从数据库赛季上下文驱动，避免新赛季继续修改多个硬编码默认值。

## 10. AI 修改代码的工作流程

每次改动按以下步骤：

1. 阅读本文、开发进度表和项目情况页。
2. 确认改动影响的数据领域、表、API、采集任务和前端页面。
3. 查证官方来源及统计口径；不确定时先做只读调查。
4. 提出迁移和回填方案，说明对历史数据的影响。
5. 修改代码并添加/更新测试。
6. 在本地或 CI 验证语法、迁移、测试和数据样本。
7. 提交 GitHub 后，明确区分“代码已提交”“Cloudflare 已部署”“线上 API 已验证”。
8. 更新开发进度表和项目情况页；没有 D1 实际数据证据，不得把“代码支持”写成“数据已齐全”。

**AI 不得擅自：** 删除采集器/数据表、改变官方统计含义、猜测接口字段、把未知值补 0、覆盖人工确认数据、接入未经授权的数据源或备份服务。
