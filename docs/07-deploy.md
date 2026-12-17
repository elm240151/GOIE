# 部署与运行

## 环境要求

Node.js ≥ 20（推荐 22 / 24 LTS）、npm 10+。Windows / macOS / Linux（Ubuntu ECS）均可。

## 常用命令

```bash
npm install      # 安装 workspaces（shared / server / client）全部依赖
npm test         # 运行 shared + server 全部单元测试
npm run dev      # 开发：server:3000（Socket.IO）+ client:5173（Vite 代理 /socket.io→3000）
npm run build    # 构建前端 client/dist 并校验 server TS
npm start        # 生产：单端口 3000 同时托管 client/dist 与 Socket.IO
npm run smoke    # 双客户端端到端烟测（需先启动 server）
```

## 云服务器生产部署（Ubuntu ECS + pm2 + Supabase）

服务端入口（[server/src/index.ts](../server/src/index.ts)）默认监听 `0.0.0.0`（可通过 `HOST` 覆盖）与 `process.env.PORT || 3000`，Socket.IO 已放行 CORS，单端口同时托管静态资源、`/avatars/*` 与实时联机。

### 1. Supabase 初始化（可选，未配置时自动降级本地 JSON 战绩）

1. 在 Supabase 控制台打开 **SQL Editor**，粘贴并执行仓库根目录的 [supabase_schema.sql](../supabase_schema.sql)，创建 `matches`、`match_players`、`match_bans` 表及 `v_role_bp_stats`、`v_player_stats` 视图。
2. 在 Supabase 项目设置中获取 `SUPABASE_URL` 与 `SUPABASE_SERVICE_ROLE_KEY`。

### 2. 服务器部署与更新

在阿里云安全组及系统防火墙（如 `ufw allow 3000`）放行 **TCP 3000** 端口后执行：

```bash
git pull origin main
npm install
npm run build
```

带 Supabase 环境变量启动（或使用 `pm2` 常驻后台）：

```bash
# 直接前台启动
SUPABASE_URL="你的Supabase_URL" SUPABASE_SERVICE_ROLE_KEY="你的ServiceRoleKey" npm start

# 推荐：pm2 后台常驻
npm i -g pm2
SUPABASE_URL="你的Supabase_URL" SUPABASE_SERVICE_ROLE_KEY="你的ServiceRoleKey" pm2 start npm --name gdys -- start
pm2 save
```

启动后通过 `http://服务器公网IP:3000` 即可公网联机；本地无环境变量时，服务端仍会正常将战绩写入 `server/data/scores.json` 与 `server/data/sessions.json`。
