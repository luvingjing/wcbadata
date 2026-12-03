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

仓库根目录的 `wrangler.toml` 已改为 Pages 配置，项目名为 `wcbadata`，静态输出目录为仓库根目录 `.`，并声明 D1 绑定 `DB`。Cloudflare Pages 项目需要连接 GitHub 仓库 `luvingjing/wcbadata` 的 `main` 分支。无需创建 `wcba-api` Worker。

Pages 项目的 D1 绑定应为：

- Variable name：`DB`
- D1 database：`wcba-db`

Pages 项目还需要设置 Secret `ADMIN_TOKEN`。管理员在 `/admin.html` 输入同一密钥；密钥不要提交到 GitHub，也不要发给他人。

## 数据库迁移

按顺序应用：

1. `migrations/0001_init.sql`
2. `migrations/0002_data_quality.sql`
3. `migrations/0003_player_identity.sql`
4. `migrations/0004_raw_api_payloads.sql`

不要跳过前面的迁移。迁移完成后访问 `/api/health`，应返回 `ok: true`、`database: true`、`migrationsReady: true`。

## WCBA 数据来源约束

仅允许中国篮协官网 WCBA 页面：HTTPS 的 `cba.net.cn/wcba...` 或 `www.cba.net.cn/wcba...`，且赛事 ID 固定为 `competitionId=56)。2026—2027 赛季 ID 为 `2286`。禁止使用男子 CBA、NBL 或其他联赛数据。

当前采集器只保存经接口返回的原始 JSON 和摘要到 `raw_api_snapshots`，不等于已经完成标准化数据入库。必须先验证真实接口响应和字段映射，再将数据写入球队、球员、比赛及统计表。

## API

公开读取：`GET /api/health`、`/api/seasons`、`/api/summary?seasonId=`、`/api/schedule?seasonId=`、`/api/standings?seasonId=`、`/api/teams?seasonId=`、`/api/players?seasonId=`、`/api/rankings?seasonId=&category=pts`。

管理 API 使用 `Authorization: Bearer <ADMIN_TOKEN>`。管理页面不会将密钥保存到浏览器本地存储。
