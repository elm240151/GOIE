# 干瞪眼（线上版）— 给外部 AI / 新协作者的交接说明

网页版「干瞪眼」+ 三国杀式角色技能。TypeScript 全栈，npm workspaces 单仓（shared / server / client）。
**界面与文档全部中文**；规则细节以 `docs/01-requirements.md` 为准，本文件只讲怎么在这里干活。

## 先读什么（按顺序，可只看前两个）

1. `docs/08-memory-summary.md` — 跨会话记忆汇总：已定稿口径、角色速查、UI 偏好、踩过的坑（**最省时间的入口**）
2. `docs/01-requirements.md` — 需求与定稿规则（含每个角色技能原文口径）
3. 改角色技能前必读 `docs/04-role-dev-guide.md`；改通信读 `docs/03-protocol.md`；改 UI 读 `docs/06-ui-design.md`
4. `docs/02-architecture.md` — 引擎不变量；`docs/05-testing.md` — 测试矩阵与验收清单

## 命令

```bash
npm run dev        # 开发：server:3000 + client:5173（手机访问 http://电脑IP:5173）
npm test           # shared + server 全部 vitest
npm run build      # client/dist + server tsc
npm start          # 生产：http://localhost:3000（express 托管 client/dist）
npx tsx scripts/smoke.ts   # 端到端烟测（需先起 server）
```

Windows 注意：
- 本机 `vitest` 必须加 `--pool=threads`，否则 worker 起不来。
- `tsx` / `vite` 会 spawn 子进程，某些沙箱（如 DSH）下会 EPERM，需要放宽权限。
- 起 3000 服务要用后台任务/独立终端；一次性 `Start-Process` 可能随命令结束被回收（用户会看到 ERR_CONNECTION_REFUSED）。
- PowerShell 的 `(Get-Content) -replace ... | Set-Content` 会把中文源码写成乱码（GBK/UTF-8 错配）——**改中文文件一律用编辑器/apply_patch，不要用 PowerShell 字符串替换**。

## 结构

```
shared/   规则与引擎（无 IO）：cards、combos、engine、protocol、roles/*
server/   Socket.IO 房间、重连、人机 bot.ts、战绩落盘、生产静态托管
client/   React + zustand（store.ts 单 store），Vite 构建
docs/     规则/架构/协议/角色规范/测试/UI/部署/记忆汇总
dev-log/  YYYY-MM-DD.md 每日进展 + todos.md 待办
```

`shared/package.json` 的 main 指向 TS 源码，server 用 `tsx` 直接吃 TS —— **改 shared 不需要构建**。

## 不能破坏的架构不变量（改之前先确认理解）

- **服务端权威**：所有规则判定在引擎，客户端只做展示与预览（预览逻辑必须与服务端同口径，例如 `client/src/wild.ts` 对应服务端 `parseForPlayer`）。
- **牌守恒**：162 张（辛歼另有独立 54 张，总 216）；任何路径都不能凭空增删牌。
- **种子 RNG**：引擎所有随机走注入的 rng，测试可复现。
- **询问挂起模型**：技能用 `ask` 挂起（15s 超时弃权），挂起期间禁止出牌/过；**先出牌、后询问**（触发技能那手牌的 `cards:played` 必须先到客户端）。
- **回合循环**：`startRound → (playCards|pass)* → endRound → finishRoundEnd → 摸牌 → startRound`；一轮开始类技能（`onRoundStart`）跑在**摸牌之前**。
- **空手口径** = 手牌 + 算手牌的扣置（范文/尖叫鸡）；饼（pancake）永不算手牌；星枢/睡眠之家/标记不算手牌。
- **技能优先于基础规则**：冲突时技能生效（`allowAnyway`、`wildRanks`、`veto` 等）。

## 常见坑（踩过就别再踩）

- 单/对只能**恰好大一级**；2 压一切（仅炸弹可反压）；顺子/连对不含 2。
- 王的花色是「取对发动者最有利的一种」（见 `shared/src/cards.ts` 的 `suitChoices/minSuitCount/distinctSuitsPossible/forcedSuitOverlap`），不要写回「王双计」。
- 多阶段技能询问必须显式处理 `ctx.answer?.choice === 'decline'`，否则「点放弃又弹一次」像卡死。
- 新增答案字段要整包透传：`types.ts` 的 `AskAnswer` → `server/src/room.ts` 的 `toAskAnswer` → `socketHandlers` 不要按白名单重建。
- 客户端 askKey 变化会重置已选状态：一步能完成的交互不要拆成两步。
- `cards:revealed` 的 `purpose` 只要含「判定」就会被 `client/src/store.ts` 路由到轮末即清的 `judgedCards`；需要让全场看清的公开翻牌（如黑脸、韬战）必须避开「判定」字样走 `RevealPanel`，并同步在 `store.ts` 轮末保留缓冲与 `room.ts` `afterAction` 加人机停顿。
- `kind: 'pickTarget'` 询问由客户端提交 `targetPlayerId`（不是 `choice`），角色钩子读取目标务必写 `ctx.answer?.targetPlayerId ?? ctx.answer?.choice`。

## 工作方式（用户偏好）

- 一次只做一件事，改完单独汇报；先读文档再动手。
- **皮肤开发先预览后接入**：制作新皮肤（桌布/牌背/标签配色/技能光效）前，先生成独立 `preview.html` 让用户直观对比微调，确认定稿后再正式接入游戏。
- 改动后必须：`npm test` 全绿 + 三包 tsc 0 +（涉及 UI）`npm run build -w client` + 烟测。
- 收尾更新 `dev-log/当天.md` 与 `dev-log/todos.md`。
- **不要主动 `git push`**，等用户明确说推送；`25-35.txt` 等需求文档是用户手写的，不要擅自改规则语义。
- 不动用户的规则口径：有疑问先问，不要「顺手优化」技能效果。

## 如果你（外部 AI）要提优化建议

请先说明：改了哪个文件、影响哪些不变量、跑过哪些命令、测试数字变化；不要只给「重构建议」而不给可运行的改动。
