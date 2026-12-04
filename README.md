# WCBA Stats

WCBA 联赛数据平台。采用**单个 Cloudflare Pages 项目 + Pages Functions + 单个 D1 数据库**，不创建独立 Cloudflare Worker。

## 架构

- 前端：原生 HTML / CSS / JavaScript，由 Cloudflare Pages 托管。
- 后端 API：Cloudflare Pages Functions，入口为 `functions/api/[[path]].js`。
- API 实现：复用 `worker/index.js` 中的请求处理逻辑；该文件只是共享模块，不单独部署为 Worker。
- 数据库：Cloudflare D1，绑定名 `DB`，数据库 `wcba-db`。
- 媒体文件：GitHub 仓库 `assets/images/`，由 Pages 提供。

## 目录

- `index.html`、`admin.html`、`assets/`：前端和管理页。
- `functions/api/[[path]].js`：Pages Functions API 路由入口。
- `worker/index.js`：API 处理逻辑模块，不作为独立 Worker 部署。
- `worker/wcba-source.js`、`worker/wcba-collector.js`：WCBA 官方接口适配器与原始采集器。
- `migrations/`：D1 迁移文件。

## Pages 配置

仓库根目录的 `wrangler.toml` 使用 Pages 配置，项目名为 `wcbadata`，静态输出目录为仓库根目录 `.`，并声明 D1 绑定 `DB`。Cloudflare Pages 项目连接 GitHub 仓库 `luvingjing/wcbadata` 的 `main` 分支。无需创建独立 Worker。

Pages 项目的 D1 绑定：

- Variable name：`DB`
- D1 database：`wcba-db`

管理员使用**用户名和密码登录**，后台操作通过 HttpOnly 会话 Cookie 维持登录状态，不需要每次操作重新输入密钥。会话有效期为 7 天，到期后重新使用管理员账号登录即可。连续输错密码 3 次后，管理员账户会锁定 2 小时；锁定期结束后失败次数重新计数。

只有首次创建管理员账户时，才需要在 Pages 环境变量中设置一次性 Secret `ADMIN_BOOTSTRAP_KEY`，并在管理页首次初始化时输入。管理员账户创建成功后，日常登录和后台操作均不使用该初始化密钥。不要把初始化密钥或管理员密码提交到 GitHub。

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
12. `migrations/0012_wcba_collection_tasks.sql`

如果使用 Wrangler，先确认当前目录和 D1 数据库绑定正确，再对目标数据库执行迁移；本地与远程数据库需要分别确认迁移状态。迁移完成后访问 `/api/health`，检查 `ok`、`database` 和 `migrationsReady`。不要因为健康检查成功就推断所有业务数据已完成采集。

WCBA 官方接口采集使用 D1 共享请求调度状态：全局请求间隔至少 2 秒、每 30 次请求额外冷却 30 秒，同一数据库的多个 Pages Function 请求共享节流队列；HTTP 429 暂停 5 分钟，HTTP 403 暂停 30 分钟，连续 3 次 HTTP 5xx 暂停 1 分钟，并对 5xx 最多重试 2 次。球员详情改为每次处理 1 名球员，避免单次函数调用持续过久。暂停后保留已成功快照，等待保护期结束后可重新启动采集，成功响应会复用。

WCBA 采集任务使用 D1 表 `wcba_collection_tasks` 持久化球员列表、球员游标、比赛列表、比赛游标、统计进度、失败次数和租约。管理页每次只请求处理一名球员或一场比赛；基础初始化不再同步遍历全部比赛详情。球员和比赛单项失败最多重试 3 次，超过上限后记录失败并继续，已完成的进度不会因页面关闭或浏览器连接中断而丢失。基础初始化目前仍是单次 HTTP 请求；若在任务行建立前中断，需要重新发起初始化。重新发起时仅复用最近 20 分钟内已成功保存的初始化快照，避免长期使用过期赛程。任务行建立后，重新打开管理页可查询最近未完成任务并从保存的球员/比赛游标继续。新架构必须先应用迁移 `0012_wcba_collection_tasks.sql`，再部署对应代码。

## WCBA 数据来源与标准化范围

仅允许中国篮协官网 WCBA 页面：HTTPS 的 `cba.net.cn/wcba...` 或 `www.cba.net.cn/wcba...`，赛事 ID 固定为 `competitionId=56`；2026—2027 赛季 ID 为 `2286`。禁止混入男子 CBA、NBL 或其他联赛数据。

采集器保留官方接口原始响应，同时对已核实字段执行标准化写入。目前已覆盖球员档案、球员赛季统计、球队排名、比赛基本信息、单节比分、球队单场统计和比赛得分过程。其他接口或尚未核实字段仍可能只保存在 `raw_api_snapshots`，不能据此认定所有球员/球队/比赛统计都已完整入库。正式部署后仍需检查 D1 迁移状态、采集任务结果及实际数据行数。

## API

公开读取：`GET /api/health`、`/api/seasons`、`/api/summary?seasonId=`、`/api/schedule?seasonId=`、`/api/standings?seasonId=`、`/api/teams?seasonId=`、`/api/players?seasonId=`、`/api/rankings?seasonId=&category=pts`。

管理 API 使用 `Authorization: Bearer <ADMIN_TOKEN>`。管理页面不会将密钥保存到浏览器本地存储。
