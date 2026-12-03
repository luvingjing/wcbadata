# WCBA Stats

轻量级 WCBA 联赛数据平台。Pages 托管静态前端与媒体文件，Workers 提供 API，单个 D1 保存所有赛季的结构化数据。媒体文件由 GitHub 仓库管理，不依赖 R2。

## 技术栈

- 前端：原生 HTML / CSS / JavaScript，无构建步骤
- API 与受保护的数据导入：Cloudflare Workers
- 数据库：Cloudflare D1
- 媒体文件：GitHub 仓库 `assets/images/`，由 Cloudflare Pages 直接提供
- 静态托管：Cloudflare Pages

## 目录

- `index.html`、`admin.html`、`assets/`：Pages 前端与管理页
- `worker/index.js`：Worker API、JSON 导入、R2 归档
- `migrations/`：D1 数据库迁移
- `docs/import-format.md`：标准 JSON 导入格式
- `docs/data-model.md`：数据模型和容量策略

## 初始化顺序

1. 在 Cloudflare 创建 D1 数据库 `wcba-db`。无需创建 R2。
2. 将 D1 的 `database_id` 写入 `wrangler.toml`。
3. 执行 `npx wrangler d1 migrations apply wcba-db --remote`。
4. 在 Worker 设置 Secret：`npx wrangler secret put ADMIN_TOKEN`，输入一段足够长的随机密钥；不要提交到仓库。
5. 执行 `npx wrangler deploy`，确认 `/api/health` 返回正常。
6. Pages 连接本仓库，生产分支 `main`，构建命令留空，输出目录 `/`。
7. 在 Pages 的 `assets/app.js` 中配置 Worker API URL（若 Pages 与 Worker 不同域名）；自定义域名跨域时，将 Pages Origin 配入 Worker 的 `ALLOWED_ORIGIN`。
8. 打开 `/admin.html`，输入同一个 `ADMIN_TOKEN`，验证后导入标准 JSON。

## API

公开读取：`GET /api/health`、`/api/seasons`、`/api/summary?seasonId=`、`/api/schedule?seasonId=`、`/api/standings?seasonId=`、`/api/teams?seasonId=`、`/api/players?seasonId=`、`/api/rankings?seasonId=&category=pts`、详情 `/api/matches/:id`、`/api/teams/:id`、`/api/players/:id`。

管理员 API 均要求 `Authorization: Bearer <ADMIN_TOKEN>`：`GET /api/admin/status`、`POST /api/admin/import`。管理页面不会把密钥保存到本地存储。

## 数据采集状态

已实现标准 JSON 导入；图片与 Logo 由 GitHub Pages 提供。**尚未启用自动抓取**。此前从页面源码识别的接口路径还没有经过真实 JSON 响应验证，尤其球员单场技术统计来源尚未确认。不能仅凭接口名称推断字段并写入正式数据库。先验证真实响应，再增加对应采集适配器。

## 自动部署

Pages 可连接 GitHub 的 `main` 分支，提交后自动部署静态页面。Worker 可在 Cloudflare Workers Builds 中连接同一仓库并配置构建部署；若使用 Wrangler/GitHub Actions，则需在 GitHub Secrets 配置最小权限 Cloudflare 凭据。D1/R2 创建和绑定只需配置一次，不随普通代码更新重建。
