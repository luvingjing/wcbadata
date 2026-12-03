# WCBA Stats

轻量级 WCBA 联赛数据平台。Pages 托管静态前端，Workers 提供 API，单个 D1 保存所有赛季的结构化数据，R2 保存头像、球队标志和原始 JSON 归档。

## 技术栈

- 前端：原生 HTML / CSS / JavaScript，无运行时框架、无构建步骤
- API：Cloudflare Workers
- 数据库：Cloudflare D1
- 对象存储：Cloudflare R2
- 静态托管：Cloudflare Pages

## 目录

- `index.html`、`assets/`：Pages 前端
- `worker/index.js`：Worker API
- `migrations/`：D1 数据库迁移
- `docs/data-model.md`：数据模型和容量策略
- `wrangler.toml`：Worker 绑定模板

## API

- `GET /api/health`
- `GET /api/seasons`
- `GET /api/summary?seasonId=...`
- `GET /api/schedule?seasonId=...&date=YYYY-MM-DD&teamId=...`
- `GET /api/standings?seasonId=...`
- `GET /api/teams?seasonId=...`
- `GET /api/teams/:id`
- `GET /api/players?seasonId=...&q=...`
- `GET /api/players/:id`
- `GET /api/rankings?seasonId=...&category=pts`
- `GET /api/matches/:id`
- `GET /media/:object-key`

列表 API 返回 `{data,count}`；详情 API 返回 `{data}`。尚未导入数据时返回空数组，不会生成虚构比赛或球员。

## Cloudflare 初始化

1. 创建 D1 数据库 `wcba-db`。
2. 创建 R2 bucket `wcba-media`。
3. 将 D1 的 database_id 写入 `wrangler.toml`。
4. Worker 的 R2 binding 名称设为 `MEDIA`，绑定 bucket `wcba-media`。
5. 执行 `npx wrangler d1 migrations apply wcba-db --remote`。
6. 执行 `npx wrangler deploy`。
7. Pages 连接本仓库，生产分支为 `main`，构建命令留空，输出目录为 `/`。
8. 将 Worker URL 配置到前端 `assets/app.js` 的 `API_BASE_URL`，然后提交一次变更。

## 多赛季与容量

所有赛季共用同一个 D1，通过 `season_id` 隔离查询。不要按赛季创建数据库。原始 JSON、头像和 Logo 放 R2；D1 保存结构化数据、索引和 R2 对象键。详见 `docs/data-model.md`。

## 数据接入状态

官方接口尚未完成真实 JSON 验证，当前代码只提供数据读取 API 和存储模型。采集任务不会在未验证字段映射前写入正式数据。
