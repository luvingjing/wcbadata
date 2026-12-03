# WCBA Stats

轻量级 WCBA 联赛数据平台。前端部署到 Cloudflare Pages，API 与定时任务部署到 Cloudflare Workers，数据存储使用单个 Cloudflare D1，球员头像与球队标志存储在 R2。

## 技术栈

- Frontend: 原生 HTML / CSS / JavaScript（无运行时框架、无构建步骤）
- API: Cloudflare Workers
- Database: Cloudflare D1
- Object storage: Cloudflare R2
- Static hosting: Cloudflare Pages

## 目录

- `index.html`、`assets/`: Pages 前端
- `worker/`: API Worker 与 Cron 入口
- `migrations/`: D1 schema
- `wrangler.toml`: Worker 绑定配置模板

## 本地/部署准备

1. 在 Cloudflare 创建一个 D1 数据库，名称建议 `wcba-db`。
2. 创建 R2 bucket，名称建议 `wcba-media`。
3. 将 D1 database_id 填入 `wrangler.toml`。
4. 在 Worker 设置 R2 binding：变量名 `MEDIA`，bucket 选择 `wcba-media`。
5. 执行 `npx wrangler d1 migrations apply wcba-db --remote`。
6. 执行 `npx wrangler deploy`。
7. 将仓库连接到 Cloudflare Pages，生产分支选 `main`，构建命令留空，输出目录填 `/`（本项目为纯静态文件）。
8. 在 Pages 项目环境变量中设置 `API_BASE_URL` 为 Worker URL；或在 `assets/app.js` 顶部配置 API_BASE_URL。

## API

- `GET /api/health`
- `GET /api/seasons`
- `GET /api/summary?seasonId=...`
- `GET /api/schedule?seasonId=...&date=YYYY-MM-DD&teamId=...`
- `GET /api/standings?seasonId=...`
- `GET /api/players?seasonId=...&q=...`
- `GET /api/rankings?seasonId=...&category=pts`
- `GET /api/teams?seasonId=...`

初始数据库为空，界面会明确显示尚未导入官方数据，不会把示例数据冒充真实数据。

## 多赛季设计

所有赛季共用同一个 D1。赛季作为业务维度存储在 `seasons` 表，比赛、排名、赛季球员统计等表通过 `season_id` 关联并建立索引。不要按赛季创建数据库。D1 免费版当前限制为每账户最多 10 个数据库、每库 500 MB、账户合计 5 GB；单个 WCBA 数据库通常足够起步。媒体文件放 R2，不占 D1 数据库空间。

## 数据接入状态

官方接口只记录为待验证来源。抓取器在真实 JSON 和字段映射验证前不会自动写入正式统计表。
