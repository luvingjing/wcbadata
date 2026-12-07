# WCBA Stats

WCBA 联赛数据平台。采用**单个 Cloudflare Pages 项目 + Pages Functions + 单个 D1 数据库**，不创建独立 Cloudflare Worker。

## 架构

- 前端：原生 HTML / CSS / JavaScript，由 Cloudflare Pages 托管。
- 后端 API：Cloudflare Pages Functions，入口为 `functions/api/[[path]].js`。
- API 实现：复用 `worker/index.js` 中的请求处理逻辑；该文件只是共享模块，不单独部署为 Worker。
- 数据库：Cloudflare D1，绑定名 `DB`，数据库 `wcba-db`。
- 媒体文件：GitHub 仓库 `assets/images/`，由 Pages 提供；球员头像和球队 Logo 均按 WCBA 官方 ID 命名。

## 目录

- `index.html`、`schedule.html`、`standings.html`、`rankings.html`、`teams.html`、`team.html`、`players.html`、`player.html`、`match.html`、`data.html`、`search.html`：WCBA 数据门户公开页面。
- `admin.html`、`assets/admin.js`：独立管理后台。
- `assets/app.js`、`assets/portal.js`：首页和公开数据页交互逻辑。
- `functions/api/[[path]].js`：Pages Functions API 路由入口。
- `worker/index.js`：API 处理逻辑模块，不作为独立 Worker 部署。
- `worker/wcba-source.js`、`worker/wcba-collector.js`、`worker/wcba-domain-collector.js`：WCBA 官方接口适配器、球员采集器及球队/赛季/赛程/比赛领域采集器。
- `migrations/`：D1 迁移文件。

## Pages 配置

仓库根目录的 `wrangler.toml` 使用 Pages 配置，项目名为 `wcbadata`，静态输出目录为仓库根目录 `.`，并声明 D1 绑定 `DB`。Cloudflare Pages 项目连接 GitHub 仓库 `luvingjing/wcbadata` 的 `main` 分支。无需创建独立 Worker。

Pages 项目的 D1 绑定：

- Variable name：`DB`
- D1 database：`wcba-db`

管理员使用**用户名和密码登录**，后台操作通过 HttpOnly 会话 Cookie 维持登录状态，不需要每次操作重新输入密钥。会话有效期为 7 天，到期后重新使用管理员账号登录即可。连续输错密码 3 次后，管理员账户会锁定 2 小时；锁定期结束后失败次数重新计数。

只有首次创建管理员账户时，才需要在 Pages 环境变量中设置一次性 Secret `ADMIN_BOOTSTRAP_KEY`，并在管理页首次初始化时输入。管理员账户创建成功后，日常登录和后台操作均不使用该初始化密钥。不要把初始化密钥或管理员密码提交到 GitHub。

## 球员头像与球队 Logo

图片文件统一存放在 GitHub 仓库，随 Cloudflare Pages 部署，不存入 D1：

- 球员头像：`assets/images/players/{official_player_id}.webp`，D1 `players.photo_key` 保存相对路径。
- 球队 Logo：`assets/images/teams/{official_team_id}.webp`，D1 `teams.logo_key` 保存相对路径。
- 文件名使用 WCBA 官方 ID，不使用姓名，避免更名、译名和冠名变化造成路径失效。
- 只在对应图片文件已提交到仓库后，才在管理后台「数据管理」中编辑球员的 `photo_key` 或球队的 `logo_key`。没有图片时字段保持 NULL。
- 图片统一使用 WebP；头像建议 512×512 正方形，Logo 保留原始比例，最长边建议 512px。
- 重新采集球员或球队资料时必须保留已有图片路径；采集器不得将图片字段重置为 NULL，也不得自动猜测图片文件名。
- 前台在图片缺失或加载失败时保留姓名首字/球队标记作为占位，不显示破损图片。

上传流程：先将图片文件按官方 ID 命名并提交到 `main`，等待 Pages 部署；再在后台「数据管理」选择 `players` 或 `teams`，编辑对应记录的 `photo_key` 或 `logo_key`，填写完整相对路径，例如 `assets/images/players/100001.webp`。清除图片时将字段设为 NULL。

## 数据库迁移

D1 迁移文件必须按编号顺序全部应用，不能只执行初始化迁移：

1. `migrations/0001_init.sql`
2. `migrations/0002_data_quality.sql`
3. `migrations/0003_player_identity.sql`
4. `migrations/0004_raw_api_payloads.sql`
5. `migrations/0005_manual_match_round.sql`
6. `migrations/0006_admin_accounts.sql`
7. `migrations/0007_dedupe_wcba_2026_2027_season.sql`
8. `migrations/0008_merge_wcba_season_name_variants.sql`
9. `migrations/0009_match_score_events.sql`
10. `migrations/0010_admin_login_lockout.sql`
11. `migrations/0011_wcba_request_throttle.sql`
12. `migrations/0012_wcba_collection_logs.sql`
13. `migrations/0013_admin_data_trash.sql`
14. `migrations/0014_wcba_collection_tasks.sql`
15. `migrations/0015_wcba_independent_collection_tasks.sql`
16. `migrations/0016_wcba_scheduled_monitoring.sql`
17. `migrations/0017_player_team_seasons.sql`
18. `migrations/0018_match_game_identity.sql`
19. `migrations/0019_admin_login_ip_security.sql`
20. `migrations/0020_player_name_alignment.sql`
21. `migrations/0021_wcba_snapshot_lookup_indexes.sql`

如果使用 Wrangler，先确认当前目录和 D1 数据库绑定正确，再对目标数据库执行迁移；本地与远程数据库需要分别确认迁移状态。迁移完成后访问 `/api/health`，检查 `ok`、`database` 和 `migrationsReady`。不要因为健康检查成功就推断所有业务数据已完成采集。

迁移 `0016_wcba_scheduled_monitoring.sql` 新增定时监测运行记录和变化事件表，不修改现有业务表、球员字段或统计口径。应用前请先备份并确认目标为远程 `wcba-db`；迁移完成后，自动监测 API 才会启用。

### GitHub Actions 自动监测

仓库包含 `.github/workflows/wcba-monitor.yml`，默认每 6 小时运行一次，也支持 GitHub Actions 手动触发。它监测当前标记为 `is_current` 的 WCBA 赛季（若没有则取最新赛季），调用官方赛季发现流程，比较球员 ID、赛段和官方响应快照，并按变化情况及复核周期创建七类独立采集任务。官方接口仍提供当前轮次时按赛季进行中模式每 6 小时检查；关键发现接口正常但没有当前轮次时按休赛期模式降低检查频率（官方发现请求每日一次，赛程/比赛任务至少每 24 小时复核，其他资料类任务按 72 小时复核）；接口状态不明确时维持较高频率，避免把接口故障误判成休赛期。任务按依赖顺序执行：球员资料先于球员统计，赛程先于比赛数据。单个任务失败或暂停不会自动改写其他任务的状态。

首次启用需要配置同一个高强度随机令牌，令牌不得提交到仓库：

1. 在 Cloudflare Pages 项目的 Functions 环境变量/Secrets 中新增 Secret：`MONITOR_TOKEN`。
2. 在 GitHub 仓库 Settings → Secrets and variables → Actions → Secrets 中新增同名 Secret：`MONITOR_TOKEN`，值与 Cloudflare 完全一致。
3. 在 GitHub 仓库 Settings → Secrets and variables → Actions → Variables 中新增变量 `WCBA_API_BASE_URL`，值为已部署的 Pages 站点根地址，例如 `https://你的项目.pages.dev`，不要在末尾添加路径。
4. 确认 D1 已应用迁移 0016，然后在 GitHub Actions 手动运行 `WCBA scheduled monitoring` 验证首次执行。

监测令牌只允许访问自动监测创建的任务启动/执行路由，不能用于普通管理员接口。监测历史可在后台「数据采集」页面查看。七类任务仍由各自采集器执行；后台任务列表保留启动、暂停、继续和失败重试控制。GitHub Actions 定时任务不可用时，管理员仍可在后台手动执行七类采集器。

迁移 `0015_wcba_independent_collection_tasks.sql` 为独立采集器增加任务类型、游标、进度计数和请求级诊断字段；旧任务保留为 `season_full`，不删除历史任务或日志。采集日志包含请求编号、任务类别、接口地址和参数、HTTP/业务状态、响应长度与 SHA-256、快照引用、重试次数、耗时及异常堆栈。原始接口正文继续保存在 `raw_api_snapshots`，通过日志中的 `snapshot_id` 关联。旧版数据库在应用该迁移前，API 会回退到旧日志字段，避免迁移未执行时阻断现有采集。

WCBA 官方接口采集使用 D1 共享请求调度状态：所有采集任务共用全局节流队列，正常情况下最多约 60 次/分钟（请求间隔约 1 秒），并设有每分钟请求数上限；不得通过并发或批次调整绕过该限制。HTTP 429 至少暂停 5 分钟，并遵守响应中的 Retry-After；HTTP 403 暂停 30 分钟；HTTP 408、425 和 5xx 使用有限重试，连续临时错误达到阈值后采用递增暂停，最长 15 分钟。球员任务每次处理最多 4 名球员，降低函数调用和轮询开销；比赛/赛程任务按固定小批次推进。批次只减少调度开销，不提高原站请求速率。成功快照保留并复用，避免因任务中断重复下载；快照检索增加了复合索引以减少 D1 扫描。

## 球员姓名规范标准

球员姓名字段必须遵循以下规则：

- `name_latin` 保存官方英文/罗马字母全名原文，不得为了展示而删除中间名、改写拼写或改变单词顺序。
- 中国籍球员（包括香港、澳门、台湾球员）的中文姓名按官方中文姓名保存，不套用外援音译规则。
- 外籍球员已有中文姓名时，不重新翻译、不覆盖音译内容；若中文译名中已有明确分段符号，规范化程序仅保留首段和末段并统一使用 `·`，没有明确分段的姓名交由管理员确认。
- 外籍球员缺少中文姓名时，中文译名只保留英文全名的第一个单词和最后一个单词，中间名/中间词不进入中文译名；两个音译部分使用中文居中点 `·` 连接。例如：`LeBron James Harden` → `勒布朗·哈登`。
- 只有在英文姓名结构清晰、音译结果有把握时才允许自动生成中文名。不得把首字母缩写、数字、异常标点、无法判断的多段姓名或不确定的音译结果强行转换。
- 可安全识别的中间名可以在生成中文译名时省略，但不得从 `name_latin` 原文中删除。
- 姓名格式异常、无法可靠音译、或中文译名没有明确分段、无法明确区分首末姓名部分的外籍球员，必须标记为“待管理员处理”，由管理员人工填写/修正中文姓名；不得用猜测结果填充。
- 自动音译不得覆盖已有中文姓名。新生成的译名应先进入审核/待处理流程，不能把不确定结果直接写成正式姓名。
- 管理后台“外籍球员中文姓名审核”只列出 WCBA 外籍球员中中文姓名为空的记录；模块负责识别首词、末词和可省略的中间名，不会擅自猜测中文读音。管理员核对发音后填写译名，保存时只更新中文姓名字段，不改动英文全名、生日或位置。
- 姓名规范化不得改变球员身份、国籍、位置等其他字段，也不得将中国籍球员误判为外籍球员。

## WCBA 数据来源与标准化范围

仅允许中国篮协官网 WCBA 页面：HTTPS 的 `cba.net.cn/wcba...` 或 `www.cba.net.cn/wcba...`，赛事 ID 固定为 `competitionId=56`；2026—2027 赛季 ID 为 `2286`。禁止混入男子 CBA、NBL 或其他联赛数据。

采集器保留官方接口原始响应，同时对已核实字段执行标准化写入。目前已覆盖球员档案、球员赛季统计、球队排名、比赛基本信息、单节比分、球队单场统计和比赛得分过程。其他接口或尚未核实字段仍可能只保存在 `raw_api_snapshots`，不能据此认定所有球员/球队/比赛统计都已完整入库。正式部署后仍需检查 D1 迁移状态、采集任务结果及实际数据行数。

## API

公开读取：`GET /api/health`、`/api/seasons`、`/api/summary?seasonId=`、`/api/schedule?seasonId=`、`/api/standings?seasonId=&phaseId=`、`/api/phases?seasonId=`、`/api/teams?seasonId=`、`/api/teams/:id?seasonId=`、`/api/players?seasonId=&q=`、`/api/players/:officialPlayerId`、`/api/rankings?seasonId=&category=pts&phaseId=`、`/api/matches/:id`。

管理 API 通过管理员登录后签发的 HttpOnly 会话 Cookie 鉴权。首次创建管理员账户使用一次性 `ADMIN_BOOTSTRAP_KEY`；日常登录使用管理员用户名和密码。


## 管理后台模块

管理后台采用五个一级工作区，统一通过 `admin.html?view=` 切换页面：

- `overview`：数据总览。直接读取公开数据 API，与 WCBA 前台共用正式业务数据，展示所选赛季的球员、球队、比赛数量和采集状态。
- `collection`：数据采集。集中放置现有 WCBA 官方采集、球员档案回填和采集日志入口。
- `quality`：数据勘误。整合球员身份核查、外籍球员中文姓名审核、已有译名规范化和资料待补充功能。
- `import`：数据导入。保留现有标准 JSON 校验、预览和 D1 导入功能。
- `manage`：数据管理。整合比赛轮次维护、数据表记录新增/编辑/删除、数据质量检查、任务记录和回收站。

数据采集区提供七个独立任务入口：球员资料、球员统计、球队资料、赛季与赛段、赛程、比赛数据、球队统计。赛季发现阶段先取得官方赛段上下文和球员 ID 列表，不再代替其他采集器抓取赛程、球队排名或比赛详情。各独立任务使用独立 run_id、任务状态、游标、进度和请求级日志，可暂停、继续或失败重试；比赛数据任务要求同赛季赛程任务已完成。球队资料目前只写入官方排名响应中明确提供的球队官方 ID、名称和赛季关联，不推断简称、城市或其他资料；赛季/赛段和赛程响应继续保存在原始快照中，比赛详情及球队排名沿用原有正式表入库函数。球队统计任务负责球队排名；球队单场统计仍随比赛详情任务按原逻辑写入。