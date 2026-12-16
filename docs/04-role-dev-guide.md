# 角色开发规范（★ 未来工作核心文件）

**加一个角色 = 在 `shared/src/roles/` 放一个文件（`export default RoleDef`），零其他改动。** node/client 两个 loader 自动发现，注册表校验唯一性。19 个已实现角色就是最好的模板（见文末表）。**只有前 8 席角色名字带「第 X 席」前缀并填 `seatOrder`（1=首席…8=末席）；之后的角色名字不带席位前缀、不填 seatOrder**（按注册序排在已编号角色之后，阿色即如此）。带席位前缀的角色记得填 `seatOrder`（1=首席…），选角列表按席位序展示。

## RoleDef 接口（shared/src/roles/types.ts）

```ts
interface RoleDef {
  id: string;                 // kebab-case 唯一（注册表校验，重复报错）
  seatOrder?: number;         // 席位顺序：选角列表展示排序（1=首席…8=末席）；只有前 8 席填，之后的角色不填（排在已编号角色之后）
  name: string;               // 中文角色名，如 '首席 杰杰一世'
  skills: SkillDef[];         // 技能列表（1-4 个）：{ id, name, description, locked? }
  maxPerRoom?: number;        // 同一房间最多几人选，默认 1
  priority?: number;          // 钩子执行顺序：大者先，同优先级按座位序（确定性）
  hooks?: Partial<RoleHooks>; // 用到哪些钩子写哪些
  deathrattleHooks?: (keyof RoleHooks)[]; // 亡语（2026-10-05 用户定稿）：出牌者打光手牌后仍可触发的钩子白名单。未标注的 afterPlay/onPlayInterrupt 钩子在打光那一刻被引擎跳过（游戏立即结束）。目前标注 ['onPlayInterrupt'] 的有楠王旺旺、雪灾巨石、陈正（五连鞭+压腿）；除非用户明确说是亡语，否则不要标注
  setup?(ctx: RoleSetupContext): unknown; // 角色私有状态：JSON 安全，随快照同步
  skillActions?: SkillActionDef[]; // 客户端技能按钮：{ skillId, when:'myTurn'|'following', onlyWhenLeader?, anyTime?, hidden?, remaining?, label }，通用渲染。onlyWhenLeader（陈正见习/反力矩）：只有拥有牌权（本回合起牌者）时按钮可用、引擎同样校验；hidden（苗条尖叫）：不在按钮行渲染（交互改由其他 UI 承担），但引擎动作入口保留；remaining?: (state, playerCount) => number | null——次数类技能按钮直接标剩余次数（2026-10-07 用户反馈）：null 不显示、0 灰显禁用、n>0 显示「（剩 n）」（陈正见习 = 人数+2 减已用、轴承窃笑 = 本轮已用则 0）；**visible?: (state, playerCount) => boolean——只控制按钮显示与否、不显示任何次数**（状态门槛用它，别拿 remaining 当开关：公主【楼兰】「有诅咒才显示」若写成 remaining 就会在按钮旁冒出「（剩 1）」，2026-12-08 用户反馈）
  canCutIn?: boolean;         // 可插队响应（无名）——引擎提供插队机制，角色只挂标志；加牌 X = 响应牌中与被压牌同花色的牌点数总和（点数 = 牌面点数：2 记 2、A 记 1、J=11、Q=12、K=13，2026-10-06 用户确认；王按颜色双花色（小王 ♠♣、大王 ♥♦）计入所当点数，2026-10-07 用户修正），引擎 matchSuitDrawX 统一计算（同花色判定统一走 suitsOf/suitsMatch）；被亢奋归属改写的手（roundLastPlayerId 不再是无名）不触发加牌（引擎按 owner 的 canCutIn 守卫）
  canSelfFollow?: boolean;    // 出牌后立刻压自己打出的牌，可连压到放弃/压不了（修勾狂吠）——引擎在出牌后询问（selfFollow ask），角色只挂标志；留 X 禁止收尾与插队同一套过滤
  flipsOrderOnPlay?: boolean; // 每次出牌（含插队，按物理出牌者计）切换一次牌序正↔倒（海棠洄游）；每轮开始恢复正序。挂上后引擎自动：本手按切换前顺序判定（先判后切）、切换后把桌面牌型按新牌序重新解析（倒序 rank = 最高点数，保证跨序比较用同一约定）、快照携带 orderReversed
  soloJoker?: boolean;        // 王直接打出（橐驼诅咒）：该角色的王可直接作为单张/一对打出——引擎解锁单王牌型（type 'singleJoker'，rank 编码 16、label「王」）：正序/倒序都压过一切单张（含 2/3），只有炸弹能压；以及对王牌型（type 'jokerPair'，rank 编码 16、label「对王」，2026-10-03 用户确认）：压一切对子（正序含对 2、倒序含对 3），只有炸弹能压、王压不了王，正倒序一致；预览/枚举（listPlayable 第 5 参）与解析（parseCombo 第 4 参）都要传此标志
  canFlipResponse?: boolean;  // 翻面接牌（轴承端庄）：游戏提交 `{cardIds, flippedCardId}` 时走引擎 playFlipResponse——纯函数 validateFlipResponse（combos.ts，服务端判定与客户端预览共用）校验两种翻面（桌面单张翻整手接上一手 / 桌面多张翻一张按剩余接），非法剩余打后继（每张剩余牌按原牌型中所当点数 ±1：正序 +1、倒序 −1，王按所当点数、响应可用王补缺）或炸弹，后继桌面为特殊牌型 type 'gap'（label「翻面接 X」、只有炸弹能压）；翻面牌留在 tableSide 并以牌背展示（tableSideHidden）；角色只挂标志 + 客户端按标志开放交互
  exciteOnPlay?: boolean;    // 亢奋（惰戈，锁定技无需询问）：点数和 ≥20 的手牌在打出那一刻归属改写为自己——引擎在四个提交路径（commitPlay/commitFlipPlay/commitSelfFollow/commitCutIn）开头自动改写：exciteOwnerFor 判定（点数和 = 牌面点数 2 记 2/A 记 1/J=11/Q=12/K=13，王按所当点数，单王/对王视为无穷；自己淘汰或自己打出 → null）→ 若有效则不触发实际出牌者的 flipsOrderOnPlay 切换、attributeTable(effOwner) 发 table:attributed。适用于一切打出（正常出牌/插队/狂吠连压/翻面接/茄汤强制）；接牌轮转从归属者下家继续（原出牌者不跳过）、判定（巨石/地坛等）对归属者生效、轮末牌权归归属者、打完按物理出牌者获胜；插队受害者仍是归属改写前捕获的旧桌面所有者
  doubleSupply?: boolean;    // 两倍（玊，锁定技无需询问）：初始手牌、手牌上限、所有从牌堆的摸牌数量 ×2——统一在 rawDraw 内翻倍（发牌/轮末补摸/一切技能摸牌全走 rawDraw：初始手牌先手 6×2=12、其余 5×2=10）；checkHandLimit 上限同样 ×2（20×2=40，超出照常淘汰）；拿回特定牌（takeRevealed）与别人给牌（giveRevealed）不走 rawDraw、不翻倍（2026-10-04 用户确认）
  ouYa?: boolean;            // 呕哑（玊，校验层放行、无需询问）：轮到自己接牌时，可打出包含桌面那一手牌全部实际点数的任意合法牌型、无视管牌规则——playCards 校验层 ouYaLegal = ouYaCovers(combo, tableCombo)（combos.ts：按实体牌判定 table.resolved 逐张实际所当点数，答疑改点不改实体、与巨石同口径；王按所当点数；单王/对王桌面 resolved 无穷无实际点数 → 空集不可发动；起牌无桌面不可发动）；其余流程（获胜/判定/插队/留 X 禁止收尾）照常；无次数限制
  pancake?: boolean;         // 吐饼（R.F，特殊响应但**不算出牌**）：任何人每次出牌后（物理出牌者 ≠ R.F，含插队/狂吠每手/翻面接；归属改写不改物理出牌者）最先询问 R.F——先于狂吠/插队，每手限问一次、无上限；可「吃饼」：①自选一组恰好接上的牌公开亮出（留在手中，cards:revealed purpose 吐饼亮牌）→ ② rawDraw N（N=桌面张数，手牌上限淘汰照常）→ ③ 自选 N 张倒置成饼（pancake:flipped 只公开张数、永久牌背、任何人不可看不可用）；饼数 ≥ 手牌数 → 立即获胜——**2026-10-06 用户定稿：不看来因、除非有亡语**：引擎统一 checkPancakeWin 在所有结算点判定（出牌收尾 afterPlayCommitted（打断钩子含亡语已全部结算完，亡语先于获胜判定）/吃饼倒置 finishPancake/主动技 finishSkillAction/回合开始钩子 runTurnStartHooks/轮末钩子 runRoundEndHooks/过牌 pass）；**他人打完手牌的获胜判定先于吃饼询问**（afterPlayCommitted 获胜判定在前）；**出牌后已满足条件的，亡语门控同步生效**——非亡语钩子（答疑等）不再触发、直接宣判（2026-10-06 用户追加）。恰好接上 = 同型同长且 rank 恰差一级（正序 +1、倒序 −1）：A↔2 自然衔接、2 压非 A 不算；炸弹同张数差一级才算；单王/对王/首席 Q 压一切类不算；王按所当点数；顺子/连对按起点 rank 差一级。牌权不变、轮末起牌权归吃饼者（provisionalLeadId）；吃饼不消耗响应，轮到他时只能打 2（倒序 3）/炸弹、无则自动过；首席 Q 压一切特判：桌面单 Q + roundLastPlayerId 是首席 + prevTableCombo 非单 J → 不询问
  greedy?: boolean;          // 贪婪（阿摩，锁定技无需询问）：初始手牌 = 2×全场人数（含自己，先手/后手相同、不遵循先手 +1，deal 时按 activeCount ×2 发）；手牌上限 30（checkHandLimit 特判，超出照常淘汰）；每次普通主动出牌后从牌堆摸 1 张（afterPlayCommitted 内、tableOwnerId === playerId 时——归属改写后 tableOwnerId 是惰戈故不摸；再问补打走 playSideCard 不经 playCards 管线、从不触发；**打完最后一张先判获胜不摸**——获胜判定在前；插队/狂吠/翻面接等技能出牌不触发）
  yaoWu?: boolean;           // 耀武（阿摩，锁定技无需询问）：手牌含 3~A~2 全部 13 个点数（rank 3~15）→ 立即获胜（checkYaoWu 纯函数，combos.ts，王补缺——每张王补一个缺的点数、仅此判定视作任意点数）；**每次手牌变化后立即判定**：发牌（start deal 后）/摸牌（rawDraw 后）/收牌（moveRevealedToHand 后）/别人给牌（giveTo 后），均以 phase === 'playing' 守卫，满足即 finishGame（finishGame 守卫防重复计分）
  mystic?: boolean;          // 神秘（辛歼，引擎级标志）：独立牌堆 = 一整副 54 张（id 162..215、deck:3，开局构造洗好）+ 独立弃牌堆（按牌 id 归属路由——discardCards 分流，无论流转到谁手里，池子自守恒）；开局先问初始手牌数（先手 5-7/非先手 4-6，suspendEngine 挂起、超时默认 6/5）；摸牌阶段自选 1-2 张（轮末 draw 前挂起询问，超时默认 1）；摸牌（rawDraw 入口分流 privateDraw）摸空自动洗回独立弃牌堆继续用；手牌数对别人隐藏（快照 handCount 发 -1、客户端 ??）；留 2 禁止收尾豁免（单 2/对 2、倒序单 3/对 3——`liu2ExemptFor()` 引擎守卫，listPlayable 第 6 参 liu2Exempt 需传透：引擎 5 处调用点 + simulate/测试枚举都要带，否则只剩单 2 时死锁守卫误判自动过）
  zhangMu?: boolean;         // 障目（辛歼，引擎级守卫 zhangMuCheck）：其他角色的指向性技能以辛歼为目标（目标确定后、生效前）先猜手牌数（guess ask：1-20、超时算猜错）——猜错 {ok:true} 跳过效果、本回合该技能不能再对其他人发动（再对辛歼可重猜）；猜中挂起辛歼自选摸 1-3（choice ask，askPlayerId = 辛歼）后续跑；状态机 pending/passed/blocked（key = 发动者:技能，每轮 startRound 清空）；指向性 = 选玩家的技能 + 对出牌人发动的技能；锁定技不拦（角色自判：locked 且未挂 zhangMu 语义的跳过）；血压守卫（bpProtected(施放者) 不拦）。**角色插桩纪律**：调用 `ctx.game.zhangMuCheck(casterId, targetId, skillId, cont)` 前先设 `st.gate = 目标标记`，拿到返回值后：`if (st.gate && !('ask' in g)) st.gate = null` 清残留（{ok:false}/{ok:true} 无 ask 都是「没挂起」——用 `'ask' in g` 收窄，`!g.ask` 会 TS 报错），再 return g；{ok:true} 无 ask = 技能跳过、**出牌不否决**（引擎同样不否决——障目封锁只拦技能不拦触发它的出牌，2026-10-06 修复）。**判定类技能询问顺序（2026-10-07 用户反馈：先问是否发动、判定放在最后）**：先确认是否发动（confirm，含剩余次数）→ 障目猜牌（目标为辛歼时）→ 再声明花色/参数 → 最后才翻牌判定——巨石已按此拆分（confirm → guess → suit → judge），旺旺/地坛/压腿/五连鞭/反力矩/见习已符合
}
```

## 10 个钩子

| 钩子 | 时机 | 说明 |
|---|---|---|
| `onDeal(ctx)` | 发牌时 | 可 `extraDealCards`（仅此钩子可用） |
| `onRoundStart(ctx)` | 一轮开始、起牌者已定、**新一轮摸牌还没有发生**（`finishRoundEnd` 里先跑钩子、钩子做完才摸牌；首轮由 `startRound` 兜底跑，首轮本来不摸牌） | 任意 modify；可返回 ask 挂起（嘟嘟可【织命】①控牌堆顶）。与 `onTurnStart` 区别：此钩子对**所有角色**都会跑，不限于当前出牌者 |
| `onTurnStart(ctx)` | 轮到出牌（含开局整备：首回合无摸牌但仍有整备阶段，先手开局即触发） | 任意 modify；可返回 ask 挂起（阿色开局抽你） |
| `beforePlay(ctx, proposed)` | **引擎基础规则校验之后** | `allowAnyway` 放行 / `ok:false` 否决（技能优先） |
| `afterPlay(ctx, played)` | 出牌后 | 任意 modify |
| `onPlayInterrupt(ctx, played)` | 出牌提交后、**获胜判定前**（驱逐类优先于获胜，如巨石；**亡语**——有人打完手牌仍可在此拦截阻止立即获胜，如楠王旺旺：判定成功给压牌者摸牌 → 手牌非空 → 获胜自然取消） | 可返回 ask 挂起 |

**亡语门控（2026-10-05 用户定稿，★ 写「打完牌后」类钩子必读）**：只有角色标注 `deathrattleHooks?: (keyof RoleHooks)[]` 的钩子可以在「有人打完最后一张牌」后触发；**未标注的钩子在打光那一刻引擎直接跳过（游戏立即结束）**——询问/改判/加牌/播报一律不触发。引擎在 runAfterPlayHooks/runInterruptHooks 对出牌者手牌为 0（未淘汰）时做此门控。**「打光」口径 = 手牌 + 扣置全空（2026-10-06 苗条修正）**：扣置牌也算手牌，实体手牌打光但扣置仍在时不算打光——不判胜、非亡语技能照常触发（引擎 `handHeldTotal()` 统一口径）。目前标注亡语的有楠王旺旺、雪灾巨石、陈正（五连鞭+压腿）（`deathrattleHooks: ['onPlayInterrupt']`）；楠王回味（afterPlay）、修勾答疑、橐驼地坛、惰戈法音、阿色再问（其钩子内部原本就有手牌守卫，与全局规则一致）、煞蔱约等（afterPlay）与直播（onPlayInterrupt）均不标注——**煞蔱打光压出最后一手直接获胜、约等不再询问（2026-10-06 用户裁定：自己打光了不用问，问了只会让自己赢不了）**。**新角色的 afterPlay/onPlayInterrupt 钩子：除非用户明确说是亡语，否则不要标注——打光即结束。** 同场多个亡语 onPlayInterrupt 按 priority 降序执行（用户定稿：旺旺 100 → 陈正 90 → 巨石 0）。**门控同样覆盖吐饼获胜（2026-10-06 用户追加）**：出牌后已满足「饼数 ≥ 手牌数」（`pancakeWinCandidate()`，无副作用判定）的，非亡语钩子同样跳过、直接宣判获胜；亡语钩子照常先结算（亡语摸牌使条件不成立则取消获胜）。

**空手判胜（2026-10-06 用户定稿，同吐饼「不看来因」口径）**：手牌 + 扣置全空（`emptyHandWinCandidate()`，无副作用全局扫描、扣置牌也算手牌）→ 立即获胜——自己打光/法音弃置/给别人牌等一切致归零的路径都触发；引擎 `checkEmptyHandWin()` 挂在与 checkPancakeWin 相同的全部结算点（出牌收尾 afterPlayCommitted/吃饼倒置 finishPancake/主动技 finishSkillAction/回合开始钩子/轮末钩子/过牌），亡语先结算（尖叫打光触发摸回在打断钩子里先执行）；亡语门控同步扩展（已有玩家空手待判胜时非亡语钩子同样跳过）。**新角色给原语（giveFrom/discardFromHand 等）不要挂获胜检查**——挂结算点即可。
| `onPass(ctx)` | 过牌 | 任意 modify |
| `onDraw(ctx, n)` | 摸牌（n=本次摸牌数） | `drawBonus` |
| `onRoundEnd(ctx, lastPlayerId)` | 一轮结束（lastPlayerId=最后出牌者，牌权所在） | 可返回 ask 挂起（黑脸/观股）；`suppressDraw` 替代摸牌 |
| `onGameEnd(ctx, winnerId)` | 终局记分 | `scoreDelta` |
| `onSkillAction(ctx, req)` | 主动技动作（game:useSkill 触发，如茄汤/骚骚） | 可返回 ask 做多阶段交互 |

## HookResult 与技能优先

```ts
type HookResult =
  | { ok: true; modify?: ActionMods; allowAnyway?: boolean; ask?: SkillAsk }
  | { ok: false; reason: string };   // 中文原因，前端直接展示
```

**技能优先原则（用户定稿）**：技能与基础规则冲突时技能生效。实现 = 每个判定点走「基础规则校验 → 角色钩子覆写」两段管线：

- `beforePlay` 在引擎规则校验**之后**运行：
  - `allowAnyway: true` → 放行基础规则禁止的出牌（如「蛋神」Q 压 K、「斜视」差 0/1 即接）
  - `ok: false` → 否决基础规则允许的出牌（如「仁德」最后一张不得为 Q）
- 多个钩子结果合并：任一 `ok:false` 否决；`modify` 叠加
- 引擎不做任何"哪个优先"的特判

## 技能询问（ask）系统

可选技能需要玩家交互（确认/选花色/选项/选牌/选目标/插队）时，钩子返回 `ask`，引擎把动作挂起（pendingAsk），服务端把完整询问发给被询问者（`game:skill-ask`），玩家用 `game:useSkill` 回答后**只重跑提问钩子**（带 `ctx.answer`）。

```ts
interface SkillAsk {
  askId?: string;             // 引擎自动生成，角色不填
  kind: 'confirm' | 'suit' | 'choice' | 'pickCards' | 'pickTarget' | 'cutIn' | 'distribute' | 'order';
  prompt: string;             // 中文提示
  options?: string[];         // suit / choice 的候选项（答案 = 所选选项文本）
  cards?: Card[];             // pickCards 的可选牌（自己/目标手牌或展示牌）
  min?: number; max?: number; // pickCards 数量限制
  targetCandidates?: string[];// pickTarget 的候选玩家
  hidden?: boolean;           // pickCards 盲抽：客户端只显示牌背（如骚骚摸对面牌），
                              // 服务端经 currentAsk 下发时自动把牌面掩码（id 保留回传），角色照常传真牌即可
  askPlayerId?: string;       // 被询问的玩家 id，缺省 = 技能所有者；「依次自选」类技能用来依次问其他人
                              //（服务端只发给被询问者；resolveAsk 校验回答者 = 被询问者，引擎零额外改动）
  timeoutMs?: number;         // 缺省 15s，超时服务端自动按弃权处理
  declineAllowed?: boolean;   // 是否允许弃权（缺省 true）。false = 必须作答：引擎把弃权/超时按默认处理
                              //（choice/suit 取第一项、pickCards 自动取最前的牌并清除 choice 防止钩子
                              //  a.choice==='decline' 提前返回），客户端隐藏「放弃」按钮。
                              // 用于「对别人产生的效果不能弃权」类询问（法音弃牌/讲题惩罚/处分等，
                              // 2026-10-06 用户确认）；技能所有者本人的确认类询问照常允许弃权
                              // ★ pickTarget / distribute 两类默认**不给**放弃按钮（怕误点把技能变成免费用），
                              //   确实想让人能放弃时显式写 `declineAllowed: true`（秋小姐轮末弃标记，2026-12-07）
}
```

**纯度契约（★ 最重要）**：返回 `ask` 之前**不得改动任何状态**（不摸牌、不翻牌、不记 state）——回答后引擎会带着 `ctx.answer` 重跑钩子，改过状态就会重复生效。状态只写在"拿到 answer 之后"的分支里。

**多阶段询问**（骚骚 5 段 / 观股大跌 2 段 / 观股大涨依次自选 / 阿色开局抽你 2 段）：钩子按 `ctx.answer` 分派。**依次问别人**用 `askPlayerId` 定向 + 私有状态队列（观股大涨范式）：state 存 `{ pool: Card[]; boom: { ids: string[]; next: number } }`，确认后 `revealTop` 存入 pool、返回指向队列首位的 pickCards；每次回答（含弃权/超时）处理当前位 → 指向下一位重新返回 ask（此时 `askPlayerId` 指向别人，重跑时 `ctx.self` 仍是技能所有者）；队列走完 discard 余牌收尾。注意弃权路径也必须能走完队列并清空展示池（守恒断言）。

**分配面板 `distribute`（2026-12-07 新增，星劫【水题】范式）**：**只决定「每个其他玩家几张」，不下发牌面**（2026-12-07 用户定稿：「只能决定数量，不能每张明着给」）。`cardCount` = 要分出去的总张数，`targetCandidates` = 可选目标；客户端渲染成每个目标一行「− N ＋」的计数器，另有「平均分」快捷按钮，凑满总张数才允许提交；答案在 `AskAnswer.allocation`（`Record<playerId, number>`）。具体哪张牌给谁由角色用 `ctx.rng()` 打乱后按张数切片决定（不能由玩家挑牌）。引擎不会自动校验业务规则——角色拿到 `allocation` 后自己校验（目标合法、张数是非负整数、总和等于 `cardCount`），不合法就把同一个 ask 原样返回（**保留 pendingAsk，不吞询问**）并给出具体原因。`distribute` 不能弃权，客户端不显示「放弃」；超时按「逐张随机分给其他玩家」兜底，避免把对局卡死。快照里的 `pendingAsk` 只有摘要，完整 ask（cardCount/targetCandidates）随 `ActionResult.pendingAsk` 与 `game:skill-ask` 事件下发。

**`RoleDef.publicHand`（2026-12-07，星劫【自信】）**：置 true 时 `snapshotFor` 对该玩家**始终下发真实手牌**（与开发者 `revealAll` 同一通道，`publicHandFor`），用于「手牌始终明牌」的锁定技；客户端手牌区标题/座位牌面 title 会按 `role.publicHand` 切成「公开」文案。

**受控取出扣置牌 `takeHeldBackOf` / 查扣置组 `heldGroupsOf`（2026-12-07，秋小姐【共舞】）**：`heldGroupsOf(id)` 返回该玩家的扣置组（kind + cards，尖叫/范文）；`takeHeldBackOf(id)` 把该玩家全部扣置牌收回手牌（clear held + emit `cards:heldBack`）并返回这些牌——用于「把算手牌的扣置牌也纳入均分池」这类需要先实体化的效果。注意：饼（pancake）不属于手牌，不要拿它进池。

**亡语 ≠ 锁定技 ≠ 自动触发（2026-12-07 用户纠正）**：`deathrattleHooks` 只表示「这个钩子允许在有人打光手牌那一刻继续跑」；技能是否发动永远由本人选择。像秋小姐【共舞】这种本身随时能用的技能，亡语只是**多给一个时机**（打光那一刻）。凡是「限定技 / 可发动」都别写 `locked: true`。

**亡语救回后本轮立即收轮（2026-12-08 用户定稿，★ 写亡语必读）**：亡语把打光者救回来（他有牌了）且当场没人获胜时，这一轮**立刻结束**，不再问其他人过不过、也不给别人再压这一手的机会——引擎在 `afterPlayCommitted` 里用 `finishingThisPlay`（出牌时记录「本手曾打光」）+ `endRound()` 实现，位置在胜利判定之后、`afterPlayTail` 之前。因此写亡语钩子时：**不要**指望「救完之后还有人能接着接牌/过牌」来完成后续结算；需要多步询问的（如秋小姐重分后余数分配）要在同一个钩子返回的 ask 链里走完，收轮发生在钩子链结束之后。

**标记类状态一律不算手牌（2026-12-07 用户口径）**：翩跹的「秋」标记、静仔的 Jing 之类都只是计数，不进 `handOf`、不参与手牌数/上限/空手判胜；只有技能原文特别说明的**扣置牌**（苗条【范文】、【尖叫鸡】）才算手牌（口径见 `heldGroupsOf` / `takeHeldBackOf`）。

**逐张指定 `distribute` + `assignCards`（2026-12-07 首版 / 2026-12-08 改一步式，公主【大风】）**：和「只定数量」的分配面板相反，`assignCards: true` 表示**每张牌都要单独指定给谁**（可以几个人分）。ask 里带 `cards`（这里是**她的整副手牌**，供客户端选牌）+ `min/max = 3` + `cardCount` + `targetCandidates`，**答案同时带 `AskAnswer.cardIds`（选哪 3 张）与 `distribution`（`Record<cardId, playerId>`）**——选牌与分配在同一个询问里完成，客户端不需要两段确认。角色自己校验「3 张、都在手牌、每张目标合法」，不合法原样重问（不吞询问）；`declineAllowed: true` 时放弃/超时按取消处理，**不要写成 `declineAllowed:false` 还指望原样重问**（超时会被引擎回成 `decline` → 无限重问）。注意：**服务端 `server/src/room.ts` 的 `toAskAnswer` 必须把 `distribution` 透传**，否则客户端点了没反应（2026-12-07 星劫踩过同样的坑）。
**`assignOptional: true` 变体（2026-12-08，党委【博学】）**：仍然是逐张指定，但**不必全部指定**，客户端给一个「换完了/完成」按钮随时提交（`distribution` 可以为空）——适合「能换几张就换几张」的场景；`cards` 只放允许换出的牌（博学放的是「刚摸到的牌」而不是整副手牌）。客户端对 `assignOptional` 关闭拖拽模式（拖拽是为「必须刚好 3 张」的大风设计的），`store.giveDrop` 也直接拒绝防误触。

**`RoleDef.wildRanks`（2026-12-07，党委【闪击】「3 可以当王用」）**：声明「这个角色的哪些点数可以当王用」。引擎用 `wildIdsOf(playerId)` 把这些牌 id 作为 `wildIds` 传给 `parseCombo` / `listPlayable`，**并且两种解释都保留**（当普通牌 + 当王），`parseForPlayer` 先按普通解析、失败再按王解析，`playableOf` 取两者并集去重。新增此类角色时不要改 `isWild` 本尊（那只认真王），走 `wildIds` 参数即可；配套测试要覆盖「当普通牌」「当王」「别人的同点数牌不受影响」三条。

**主动技的「发光 + 点了再确认」范式（2026-12-07 用户要求）**：能随时发动 / 常在的技能用 `skillActions` 声明按钮（`anyTime: true` 表示不限自己回合；`remaining` 标次数，动作没写就回落到 `skills[].remaining`），客户端在按钮可发动时加 `skill-ready` 呼吸金光（`.skill-actions .btn.skill-ready`），**不要自动弹询问框**；玩家点按钮后才由 `onSkillAction` 返回 confirm 询问，确认再结算——避免技能提示框频繁打断。

**按钮还是弹框？判定标准（2026-12-07 用户确认的范式边界）**：
- **自己回合内任何时候都能做的决定 → 按钮**（`skillActions` + `onSkillAction`）：仁德、共舞、苗条收回扣置、骚骚、茄汤、陈正的见习/反力矩。这些技能的结算与「在哪一刻发动」无关，弹框只会打断。
- **必须在某个固定时刻决定的 → 弹框**（在对应钩子里直接 `return { ok: true, ask }`）：翩跹（**只能在一轮的开头发动：本轮还没人出牌，谁起牌都行**——做成按钮会让玩家看完别人出的牌再决定，属于信息优势，2026-12-07 用户定稿）、抽你、温柔、观股、黑脸等。
- **必须发生在某个固定时刻 → 仍用弹框**（`onRoundEnd` / `onTurnStart` 里返回 ask）：抽你（整备阶段、必须在出牌前指定）、温柔（回合开始、必须先标宝贝）、观股/黑脸（轮末拥有牌权时的摸牌替代）、隐匿（轮末未出过牌）、再问/旺旺/法音/地坛/尖叫/讲题/天使/巨石/水题（别人的动作触发）。把它们改成常驻按钮会改变规则窗口（比如「出牌后再指定响应者」），所以保留即时询问。


**一次性时机钩子**（只在特定时刻发动一次，如阿色开局整备）的多阶段询问：置位守卫（如 `startPhaseDone`）必须排在 `ctx.answer` 分派**之后**——首次运行置位并发问，回答重跑时先走 answer 分派，否则守卫会把重跑提前拦下、第二段询问发不出来（captain.ts onTurnStart 范式：`stage==='pick'` → `ctx.answer` → 守卫 → 首次询问）。

```ts
onSkillAction(ctx, req) {
  const a = ctx.answer;
  if (!a) return { ok: true, ask: { kind: 'confirm', prompt: '是否发动？' } };
  if (a.choice === 'decline') return;                       // 弃权 = 什么都没发生
  if (a.choice === 'yes') return { ok: true, ask: { kind: 'pickCards', cards: [...ctx.self.hand], min: 2, max: 2 } };
  if (a.cardIds) { /* 这里才执行效果 */ }
}
```

注意：多阶段中间态（如"已翻的展示牌"）存 `setup()` 私有 state，重跑时复用（见 zecheng.ts 的 `revealedIds`）。引擎保证多阶段重挂起期间牌局处于暂停状态。

## ActionMods（有界词汇表）

```ts
interface ActionMods {
  drawBonus?: number;        // 该玩家下一次摸牌额外 +N
  skipNextPlayers?: number;  // 跳过接下来 N 名玩家（回合顺序）
  forcePass?: string[];      // 指定玩家下一回合强制过
  scoreDelta?: number;       // 终局记分修正（加在输赢分上）
  extraDealCards?: number;   // 仅 onDeal：额外发牌
  suppressDraw?: boolean;    // 跳过本轮结束的自动摸牌（角色自行摸牌，如黑脸/观股）
  endTurn?: boolean;         // 技能动作结束后立即轮到下家（换牌类技能，如骚骚）
  eliminate?: string[];      // 淘汰指定玩家（手牌进弃牌堆、记 −1，仅剩一人时其直接获胜）
  seizeLead?: boolean;       // 桌面作废，由技能所有者重新起牌（如巨石驱逐成功）；引擎会先按轮末口径给夺权者摸 1 张（「谁起牌谁摸牌」，2026-12-08 用户定稿）
}
```

## EngineFacade（只读视图 + 受控操作）

角色**永远不能**直接碰引擎结构，只能通过：

- 只读：`cfg` `players()` `handOf(id)` `deckCount()` `table()` `prevTable()`（**上一手被打掉的牌**——本手出牌前桌面上的 combo，起牌为 null）`prevTableOwnerId()`（上一手牌的归属者，起牌为 null；楠王回味压牌判定用）`turnPlayerId()` `roundLeaderId()` `phase()` `passCount()` `roundLastPlayerId()` `nextSeatOf(id, skip?)` `eliminated(id)` `activeCount()` `lastPlayWasCutIn()` `orderReversed()`（当前是否倒序）`lastPlayOrderReversed()`（**刚打出的这一手在切换前处于什么牌序**——洄游先判后切，巨石等按"打出这一手时"的牌序镜像触发用，2026-10-03）`flipCountThisRound()`（本轮内切换牌序角色的实际出牌次数，含插队；隐匿以此判断"一次也没出过"）
- 受控操作：
  - `draw(playerId, n)`（原始摸牌，不吃钩子不吃 drawBonus）
  - `giveFrom(playerId, cardIds)`（移除指定牌）+ `giveTo(playerId, cards)`（塞牌，**必须配合 giveFrom**，角色作者自己保证来源合法）
  - `announce(roleId, skillId, text)`（广播技能播报，前端 Toast「【技能名】text」）
  - **翻牌池**（判定类技能）：`revealTop(n, purpose?)`（翻牌堆顶 n 张到展示区；**每次调用都向全场广播一条 cards:revealed 事件**，purpose 供前端展示区标注，如「黑脸判定」「观股」）→ `takeRevealed(pid, ids)`（判定牌进手牌，**本回合豁免手牌上限**）/ `giveRevealed(pid, ids)`（普通拿取，计入手牌上限）/ `discardRevealed(ids?)`（弃置）。**动作结束前展示区必须清空**，否则引擎抛「翻牌池未清空」——多阶段询问中间可以暂存，最终收尾分支必须处理；挂起期间快照的 `revealed` 字段会把池中牌发给**所有玩家**（判定牌公开）
  - `revealCards(cards, purpose)`（公开亮牌，如茄汤展示手牌，广播 cards:revealed 事件）
  - `playForcedCombo(combo)`（打出特殊组合，引擎按正常出牌流程提交，如茄汤黑牌炸弹）
  - `attributeTable(ownerId)`（**桌面一手牌归属改写**，阿色再问：这手牌视作 ownerId 打出——tableOwner/轮末牌权/当前回合全部改到 ownerId，随后轮转从 ownerId 的下家继续；**先于其他角色的判定钩子执行**（角色 priority 设高，如 900），这样「视作谁打出」的判定才会落到新归属者身上；**出完即胜不受归属影响**——谁打完谁赢，引擎按物理出牌者判定（压牌者空手时角色直接不再问））
  - `retagTable(rank)`（**桌面一手牌判定点数改写**，修勾答疑：牌型不变，把判定点数改为 3~A（3-14），顺子/连对改的是起点（按当前牌序约定：正序 = 最低点、倒序 = 最高点）；`table.label` 随之按新点数重写（`relabelCombo`，对/炸/单/顺/连对全支持）主显，快照带 `tableRankNote` 供界面重建原 label 小标；实体牌不变——其他角色（巨石等）仍按实体牌判定；只影响当前桌面一手牌，被压/轮末/新轮起牌自动清除）
  - `setTableResponderRestrict(designatedId | null)`（**响应限制**，阿色抽你：当前桌面一手牌只有 designatedId 能响应——出牌/自动过候选/插队邀请/插队答案四处全部校验；被指定者淘汰/掉线时限制继续有效（无人能响应只能全过）；null 解除；桌面一手牌被压/轮末/新轮起牌自动清除，归属改写后需重新设置）
  - `playSideCard(playerId, cardId)`（**明置桌旁**，阿色再问补打：从手牌移除一张明置到桌旁，公开进快照 `tableSide`，随当前一手牌一起弃置；压牌者作答时用它，`handOf` 校验 + 自己校验合规性）
  - `discardFromHand(playerId, cardIds)`（**公开弃置手牌**（2026-10-06 用户规则），海棠隐匿重铸等：从手牌移除进**弃牌暂存区**（快照 `stagedDiscards: {playerId, cards}[]`，谁弃的、弃了什么全场可见），轮末随桌面牌一起进弃牌堆；不发事件——快照与 announce 播报覆盖 UI；角色自行保证合法）
  - `curseNextRound(playerId)`（**下回合禁出**，橐驼地坛：目标陷入红楼梦——本回合标记（快照 `cursedPlayerIds` 立即可见），**回合结束时生效**：下一整回合（轮）内不能起牌/响应/插队/狂吠/补打（轮到自动过、照常摸牌、仍可被技能询问作答），再下一回合开始时解除；若目标在本回合获得牌权（轮末最后出牌者），**由诅咒施加者取而代之**：施加者摸牌 + 起新回合，目标不摸（round:ended 事件带 `ledBy`））
  - `banPlayThisRound(playerId)` / `isBannedThisRound(id)`（**本回合罚站**，陈正见习：目标当回合不得出牌（playCards 校验拒绝）、不被任何技能选为目标——引擎在 suspend 处对所有 ask 的 `targetCandidates` 统一过滤罚站者（快照 `roundBannedIds`）；罚站者自己的技能仍可用（useSkillAction 不拦）；轮末（新回合开始）自动解除。与地坛诅咒是两条平行机制：罚站只限本回合、诅咒限下一整回合）
  - `forceNextLeader(targetPlayerId)`（**改下轮起牌者**，祥瑞强权：只记一个 `forcedLeaderId`，本轮轮末结算（`afterRoundEndDraw`）时优先取它、并立刻清空；若目标已淘汰则顺延到其下家；目标可以施放者自己。与 `curseNextRound` 的区别：诅咒是「目标禁出 + 施加者取代」，强权只是**把起牌权交给你指定的人**、无惩罚。每次 `startRound` 也会清空，保证只消费一次）
  - `setDeferredResponder(playerId | null)`（**延迟接牌者**，公主楼兰的「始终最后一个接牌」：置位后，本手所有其他玩家都过完（`passCount >= activeCount() - 2`）时**先不结束本轮**，把回合交给该玩家接牌一次（`deferConsumed` 只生效一次；非他回合的 `advanceTurn` 会跳过他一圈）；每次新起牌（`resetPassCount`）自动清空，目标淘汰则清空。注意它只影响「谁接这手牌」，不影响出牌顺序规则本身）
  - `setAsleep/isAsleep`、`sleepAdd(playerId, n=1)`、`sleepTake(playerId, cardIds)`、`sleepClear(playerId)`（**睡眠态与睡眠之家**，修普诺斯：睡眠中不能出牌/响应、也不能被别人的技能指定；睡眠之家是明置公共区，至多 6 张、**不算手牌**，快照 `asleepIds`/`sleepHouses`）
  - `forceWin(playerId)`（**直接判胜**，修普诺斯【不合时宜】① 摸到王：内部 `finishGame(playerId)`，`phase !== 'playing'` 时忽略）
  - `starPivotInit(playerId, n)`、`starPivotCount/starPivotOf/starPivotAdd/starPivotTake/starPivotDiscardTop/starPivotReorder`（**私有区「星枢」**，嘟嘟可：游戏开始时从牌堆尾随机取 N 张进私有区（**不算手牌**、**快照 `starPivots` 只下发张数，牌面对所有人都是 `null`（含持有者本人，2026-12-09 用户定稿）**）；`rawDraw` 会先吃星枢；`starPivotAdd` 上限 12；张数归零时引擎自动标记 `skillsLost`（`orderedHooks` 跳过该角色全部被动钩子、`useSkillAction` 拒绝主动技，快照 `skillsLostIds`），之后摸牌回到公共牌堆）
  - `peekDeckTop(playerId, n)` / `peekDeckFinish(playerId, takenIds)` / `peekDeckReturn(playerId)`（**私看牌堆顶**，嘟嘟可织命①：取出放私有临时池（不入任何公共区），`peekDeckFinish` 把没拿的按原顺序塞回牌堆顶；`peekDeckReturn` 全部放回。只有本人能看，快照不下发）
  - `isPetrified(playerId)` / `petrify(playerId, rounds)`（**石化**，幻·乐山：被踢两个整轮，写角色时一般不用自己调 `petrify`，读 `isPetrified` 做展示即可）

未来需要新的改牌能力 = 在 ActionMods / facade 加一个字段，不动引擎核心。

**「谁起牌谁摸牌」检查清单（2026-12-08 用户定稿，加任何「换牌权」技能都要对着核）**：

| 拿到牌权的路径 | 引擎位置 | 摸牌行为 |
|---|---|---|
| 轮末正常起牌（含诅咒取代、强权/黑肘指定） | `finishRoundEnd` | 起牌者 `drawCards(drawId, roundEnd.drawCount)`，正确 |
| 巨石驱逐夺权（`seizeLead`） | `afterPlayCommitted` | 引擎在 `startRound` 前给夺权者补摸 1 张（2026-12-08 修复：之前漏了） |
| 起牌者放弃/无法起牌 → 顺延下家 | `finishSkillAction` / `runTurnStartHooks` / 死锁守卫 | **不摸**：这是同一轮内的顺序推移，本轮的起牌摸牌已经发生 |
| 煞蔱【约等】收回自己刚打的牌、桌面空了重新起牌 | `yueDengRevert` | **不摸**：牌是原样收回，属于同一轮重开，不是新回合 |

新增技能若要「把牌权给某人」，优先用 `forceNextLeader`（轮末消费、自动带摸牌）；要在回合中途夺权则用 `seizeLead`（引擎已带摸牌）。**不要**自己 `startRound`——那是引擎内部方法，角色层不可见。

**倒序下的技能管牌判定**：角色钩子里做 canBeat/listPlayable 判定时一律传当前牌序 `ctx.game.orderReversed()`（flashpoint.ts 即此范式）；桌面 `table()` 的 rank 已按当前牌序解析，跨序混用约定会判错（引擎在切换者出牌后自动重解析桌面，普通出牌不重解析以免覆盖技能改写过的 combo——**带 flipsOrderOnPlay 的角色不要再用 modify 改写 combo**）。

## 模板（照抄改，以末席 肖亡为例）

```ts
// 角色：末席 肖亡 —— 技能【观股】。
import { cardColor } from '../cards';
import type { RoleDef } from './types';

interface ZechengState {
  revealedIds: number[] | null; // 大跌选牌阶段暂存（询问恢复时复用，避免重复翻牌）
}

const zecheng: RoleDef = {
  id: 'zecheng',
  name: '末席 肖亡',
  skills: [{ id: 'guan-gu', name: '观股', description: '拥有牌权时摸牌改为展示 5 张：红多大涨每人 1 张，否则大跌自己拿 2 张。' }],
  setup(): ZechengState {
    return { revealedIds: null };
  },
  hooks: {
    onRoundEnd(ctx, lastPlayerId) {
      if (lastPlayerId !== ctx.self.id) return;   // 只有自己有牌权才触发
      const st = ctx.state as ZechengState;
      const a = ctx.answer;
      if (!a) {
        return { ok: true, ask: { kind: 'confirm', prompt: '是否发动【观股】？展示 5 张：红多则大涨，否则大跌' } };
      }
      if (a.choice === 'decline') return;          // 弃权 → 正常摸牌
      // ……拿到 answer 后才翻牌/发牌/弃置，最后 suppressDraw 替代摸牌
      return { ok: true, modify: { suppressDraw: true } };
    },
  },
};

export default zecheng;
```

## 已有 22 个角色（模板）

| 文件 | 角色 | 技能 | 用到的机制 |
|---|---|---|---|
| skywalker.ts | 首席 杰杰一世 | 蛋神 + 仁德 | 双技能；beforePlay allowAnyway/veto |
| elm-yao.ts | 第二席 圣母 | 斜视 | beforePlay allowAnyway（同长度差 0/1，任意牌型） |
| unhumanity.ts | 第三席 儒艮 | 黑脸 | onRoundEnd ask + takeRevealed 判定循环 + suppressDraw |
| flashpoint.ts | 第四席 阿毛 | 茄汤 | onSkillAction + revealCards + playForcedCombo |
| yy-xue.ts | 第五席 雪灾天使 | 巨石 | onPlayInterrupt ask(花色) + eliminate/seizeLead；触发按实体牌 + `lastPlayOrderReversed()` 镜像（正序 2/对 2、倒序 3/对 3、炸弹、首席 Q、橐驼单王/对王）；判定翻到王按 `jokerSuits` 双花色 |
| cs-champion.ts | 第六席 企鹅 | 骚骚 | onSkillAction 四段 ask + giveFrom/giveTo 换牌 + endTurn |
| patrick.ts | 第七席 圣帕特里克 | 无名 | canCutIn 引擎级插队 |
| zecheng.ts | 末席 肖亡 | 观股 | onRoundEnd ask + revealTop + giveRevealed + suppressDraw |
| captain.ts | 阿色 | 抽你 + 再问 | beforePlay/afterPlay/onRoundEnd 多阶段 ask + 响应限制 + 归属改写 + 明置边牌 |
| fishy.ts | 海棠 | 洄游 + 隐匿 | flipsOrderOnPlay 引擎级牌序切换（含插队）+ onRoundEnd ask(priority 1000 先于整备类) + discardFromHand 重铸 |
| doggie.ts | 修勾 | 答疑 + 狂吠 | onPlayInterrupt ask(choice 点数，顺子/连对选项限合法起点窗口) + retagTable 改判定点（label 经 relabelCombo 重写主显；**2026-10-06 用户确认：改判后判定点数和 ≥20 → attributeTable 归属惰戈**（retaggedPointSum：对/炸 = 张数×点数、顺子/连对按改判窗口逐张求和；间隔语义——洄游等打出那一刻技能不撤销、已归属不重复改写）） + canSelfFollow 引擎级狂吠 |
| guo-tt.ts | 橐驼 | 地坛 + 诅咒 | onPlayInterrupt ask(confirm 判定，≥3 张、仅他人、每回合限一次：弃权不消耗/失败消耗) + revealTop/discardRevealed + curseNextRound 下回合禁出（轮末取而代之）+ soloJoker 引擎级单王/对王；判定中的王按颜色双花色（打出的牌里与翻出的判定牌都算，见 cards.ts `jokerSuits`） |
| king-nan.ts | 楠王 | 旺旺 + 回味 | onPlayInterrupt ask(confirm 亡语判定：翻牌非红桃 → 压牌者摸 3，打光手牌也无法获胜——打断钩子跑在获胜判定前即亡语；`prevTableOwnerId()` === 自己时触发；每回合限一次：弃权不消耗/发动即消耗；判定牌一律弃置；王按 `jokerSuits` 双花色；priority 100 先于巨石——2026-10-03 用户确认) + afterPlay 锁定回味（`prevTableOwnerId()` 被压者摸牌：点数总和差绝对值封顶 3，`pointValue` 2 记 2/A 记 1、单王/对王视为无穷）+ onRoundEnd 重置 |
| button.ts | 轴承 | 端庄 + 窃笑 | canFlipResponse 引擎级翻面接牌（validateFlipResponse 纯函数：桌面单张翻整手接上一手 / 桌面多张翻一张按剩余接，非法剩余打后继或炸弹，后继桌面 type 'gap' 只有炸弹能压；翻面牌 tableSide 牌背展示）+ onSkillAction 主动技（pickTarget ask，每轮一次弃权不消耗，经 facade `peekHand` 发私密事件 skill:peek/skill:peeked——服务端按人路由不广播）+ onRoundEnd 重置 |
| duo-ge.ts | 惰戈 | 亢奋 + 法音 | exciteOnPlay 引擎级归属改写（点数和 ≥20 打出那一刻视作惰戈打出：不触发实际出牌者技能含洄游、判定对惰戈生效、轮转从惰戈下家——详见 types.ts 字段注释）+ afterPlay ask(confirm 法音：打出牌 ≥2 花色（王按 jokerSuits 双计）→ pickTarget 选目标（含自己，自己手牌 ≤3 时不含）→ pickCards 被弃者自选弃一张进弃牌暂存区（公开可见，轮末进弃牌堆；`declineAllowed:false`：弃权/超时自动弃第一张——2026-10-06 用户确认，对别人产生的效果不能弃权）；无次数限制，confirm 阶段 decline 时重置阶段二残留；priority 950 先于阿色再问 900) |
| su.ts | 玊 | 两倍 + 呕哑 | 纯标志角色（无钩子、无 setup）：doubleSupply 引擎级发牌/摸牌/上限 ×2（rawDraw 内统一翻倍，拿回/别人给牌不翻倍）+ ouYa 引擎级校验放行（ouYaCovers 按实体点数判定，无视管牌规则；客户端预览同函数复用显金色提示） |
| rf.ts | R.F | 吐饼 | pancake 引擎级吃饼询问（PendingAsk kind 'pancake'，resolvePancake 两阶段 pickCards：亮牌 → 倒饼，decline/超时干净作废、倒置阶段自动倒前 N 张）：每次出牌后最先询问（先于狂吠/插队）、特殊响应不算出牌（不触发洄游/归属改写）、恰好接上（同型同长 rank ±1、倒序 −1）判定走引擎 canExactFollow；吃饼后限制（无牌权时只能打 2/倒序 3 或炸弹、无则自动过）、轮末起牌权走 provisionalLeadId；饼数 ≥ 手牌数立即获胜（2026-10-06 用户定稿：不看来因、除非有亡语——引擎统一 checkPancakeWin 在所有结算点判定：出牌收尾 afterPlayCommitted（亡语已结算完）/吃饼倒置/主动技/回合开始钩子/轮末钩子/过牌）；首席 Q 特判排除 |
| amo.ts | 阿摩 | 贪婪 + 耀武 | 纯标志角色（无钩子、无 setup）：greedy 引擎级发牌 ×2/上限 30/出牌后摸 1（afterPlayCommitted、归属改写与再问补打不算、打完先判获胜）+ yaoWu 引擎级耀武判定（checkYaoWu 纯函数王补缺，发牌/摸牌/收牌/别人给牌四个检查点立即获胜）；牌堆耗尽洗回弃牌堆（recycleDiscard）为全局规则、所有摸牌生效 |
| bao-guo.ts | 陈正 | 见习 + 反力矩 + 五连鞭 + 压腿（四技能） | onSkillAction 主动技见习（onlyWhenLeader；pickTarget→私摸 2 张暗交 1，每局限 X+2 次弃权不消耗、不能连续两回合同一人）+ banPlayThisRound 罚站（目标不得出牌、不被技能选为目标、自己的技能照常可用，轮末解除）+ onTurnStart 被动反力矩（牌权被抢 confirm→pickTarget→双方暗选各 1 张 revealTop 公开拼点：陈正 +2、平局算输，赢则两张拼点牌都归对方+自弃 1 张、输则全得，手牌 ≥3 才能发动）+ onPlayInterrupt 亡语五连鞭（打出一手 ≥5 张含自己/插队/狂吠每一手/翻面接/茄汤强制、吃饼不算：出牌者摸 1）+ onPlayInterrupt 亡语压腿（仅他人炸弹：双方各 revealTop 1 公开拼点，败方摸 |点差|、两张拼点牌一律弃置、牌堆+弃牌堆都空不询问；拼点通用 contestPoint 王=14/A=1/2=2/其余牌面，priority 90：旺旺 100 → 五连鞭 → 压腿 → 巨石 0） |
| zu-zhang.ts | 组长 | 处分 + 温柔 | onPlayInterrupt ask(choice 处分：被压时（`prevTableOwnerId()` 自己、含插队/归属改写）三选一——检讨摸 2 不限次 / 休学 curseNextRound 每局 X 次 / 放弃不消耗（`declineAllowed:false`：放弃已是显式选项，不再提供额外弃权按钮，超时自动取第一项检讨——2026-10-06 用户确认）；非亡语，压牌者打光手牌不触发（亡语门控自动处理）) + onTurnStart ask(温柔：每局 X 次、无论谁起牌；choice 选 Y → 摸 Y → 依次 pickTarget 标宝贝可提前停；Y 上限 = min(20−手牌, 其他成员数)) + babyIds 引擎级守卫（宝贝本回合不得响应组长的出牌：压牌/插队/吃饼/狂吠/翻面/茄汤成炸/讲题代打全禁，改判/判定/增益类不受影响，轮末自动解除；守卫走引擎统一出牌门控 playGateBlocked，讲题代打按归属者（组长/硝烟）门控） |
| xiao-yan.ts | 硝烟 | 讲题 + 血压 | bloodPressure 引擎级锁定守卫（手牌 ≥8 → 其余人技能一律不能对其生效含增益——suspend targetCandidates/各技能 bpProtected 守卫；playBanned 禁打豁免；动态生效）+ onTurnStart ask(讲题：轮到硝烟接牌（桌面非空门控——只在接牌时发动，起牌/领出不发动，2026-10-06 用户确认）时经引擎统一出牌门控 `playGateBlocked` 自查（禁打/抽你响应限制/温柔宝贝）——**讲题本质是硝烟出牌（2026-10-06 用户确认）**，硝烟本人被技能影响不允许出牌则不能发动；draw 1 → pickTarget 指定代打者 → proxyPlay 引擎级代打询问（kind 'proxyPlay'，代打者按正常管牌规则压桌面牌，打出则 attributeTable 归属硝烟：轮转从硝烟下家继续、判定对硝烟生效；失败 → 代打者 choice 惩罚（`declineAllowed:false`）：硝烟自选弃 1（pickCards `declineAllowed:false`、超时自动弃第一张）或代打者摸 1（超时自动取第一项）；结算后硝烟仍可出牌——讲题不算出牌动作)；proxyPlay 守卫：被诅咒/罚站者仍可代打（强制代打优先于禁打）、温柔宝贝不得代打组长的牌、硝烟本人在代打阶段被禁打/限制则代打一并禁止（resolveProxyPlay 按归属者门控） |
| miao-tiao.ts | 苗条 | 苗条 + 尖叫 | afterPlay 锁定苗条技（roundLastPlayerId 自己且未淘汰：打出 n 种花色摸 n，王取对其最有利的单花色 `miaoTiaoSuitCount`——能并进已出现花色就并，否则算 1 种，2026-12-06 用户修正）+ onTurnStart ask(尖叫：每局 X+2 次扣置——choice 范文 ≤4 异花色 / 尖叫鸡 ≤3 同花色 → pickCards；扣置后手牌 ≥1；**成功扣置才消耗次数**——弃权/非法提交不消耗、非法提交提示重发 pickCards 询问；**已有扣置牌（heldGroups 非空）不再询问**，扣置牌跨回合保留；**选牌阶段放弃 → 重发 choice 类型选择**（可改选另一种），类型选择「放弃」才结束) + heldGroups 引擎级扣置区（takeHeldBack 收回/putHeld 扣置/checkHeldCards 触发匹配；扣置牌也算手牌——checkHandLimit 与空手判胜同口径手牌+扣置；**快照 heldGroups 公开类型+张数（所有人可见）、held 牌面只对本人可见**）+ onPlayInterrupt 亡语尖叫（物理出牌者 lastPlayPhysicalId 打出被扣花色（范文，一次几种摸几张）或点数（尖叫鸡，一次发完）→ 摸回对应扣置牌发给实际打出者；苗条打光实体手牌不算打光——扣置仍在则不判胜、苗条技照常摸牌，2026-10-06 用户修正：旧「自动收回全部扣置」方案作废）+ skillActions anyTime 收回扣置牌（**hidden：按钮行不渲染**，客户端查看弹窗的收回按钮走它） |
| sha-sha.ts | 煞蔱 | 约等 + 直播 | afterPlay 约等（每回合限一次 yueDengUsed、弃权不消耗——触发 A：roundLastPlayerId 自己且 prevTableOwnerId 非自己非空（归属改写后不触发）→ confirm 询问；触发 B：onRoundEnd 拥有牌权（lastId 自己，摸牌前结算 = 出了 0 张牌不用摸牌，2026-10-06 用户确认）→ confirm 询问；yes → pickTarget 选人（候选：其他未淘汰、非血压保护玩家；2026-10-07 用户修正：由煞蔱选人、不再随机；选人阶段弃权/超时 = 约等放弃不消耗）→ 障目门控 → `modify.yueDeng {targetId}` 引擎 afterPlayCommitted（获胜判定前）消费 yueDengRevert：收回刚打一手 + 桌面回退上一手（**被压那手从弃牌堆移回桌面**——commitPlay 已弃置，不移回双重计数破坏守恒，2026-10-06 修复）+ 桌旁随弃 + 与选定角色均分（她 ⌊X/2⌋）+ 从下家继续接牌/桌面空重新起牌（**牌权仍归煞蔱**——roundLastPlayerId = ownerId，全过 → 煞蔱起牌，2026-10-07 用户反馈：旧实现归回退手主人 = 对面牌权 bug））+ onPlayInterrupt 直播（prevTableOwnerId 自己且那手 ≥2 张且有人压（roundLastPlayerId 非自己）→ 障目门控 → choice 给一张牌（手牌 ≥2 才有）/令对方摸 2 张，可放弃不限次；血压全挡；**约等/直播均非亡语——打光压出最后一手直接获胜、不再询问（2026-10-06 用户裁定）**) |
| xin-jian.ts | 辛歼 | 神秘 + 障目 | **纯标志角色**：mystic（引擎级：独立 54 张牌堆摸空洗回、独立弃牌堆按 id 路由、初始手牌自选 5-7/4-6、摸牌 1-2、手牌数隐藏 -1、留 2 豁免）+ zhangMu（引擎级 zhangMuCheck 障目门控：指向性技能目标为辛歼先猜手牌数——猜错失效不扣次数且本回合不能再对他人发动（对辛歼重试可再猜）、猜中照常 + 辛歼摸 1-3（**技能先生效、再摸 1-3**：摸牌挂账 zhangMuDrawQueue、动作收尾 ok() 统一兑现——窃笑偷看须看到旧手牌、约等均分不含新摸的牌，2026-10-07 用户反馈）；pending/passed/blocked 每轮清空、血压守卫）。其他角色按插桩纪律接入（st.gate 标记 + `'ask' in g` 清残留；封锁返回 {ok:true} 静默跳过、不出牌否决） |
| false-skywalker.ts | 虚假的天空行者 | 蛋神 + 仁德 | beforePlay 蛋神（Q 视作无穷：单/对 Q 压一切 `allowAnyway`；非本人时若桌面归属是自己且单/对且 rank=12 → `{ok:false}` 谁都压不了；最后一张单/对 Q 收尾拒绝；单 3 压单 2 / 对 3 压对 2）+ `skillActions` 仁德（`when:'myTurn'` 发光按钮 → `onSkillAction` confirm → draw 2 → pickTarget → `randomTakeHand` 随机抽走自己 2 张给对方，每局 2×人数、弃权不消耗） |
| starjolt.ts | 星劫 | 自信 + 水题 | `publicHand: true`（自信：手牌始终明牌）+ afterPlay 水题（prevTable 单牌 + `isExactFollow` + 归属非自己 → confirm → `revealTop(pointValue(played.rank))`，翻牌张数 = 所出单牌点数（2 记 2、A 记 1），与限次 X = 人数区分开 → `listPlayable` 最大张数 Y → rng 随机取 Y 张 `takeRevealed` → 剩余牌 `distribute` 分配面板，校验失败原样重问） |
| ms-qiu.ts | 秋小姐 | 翩跹 + 共舞 | `deathrattleHooks: ['afterPlay']`；翩跹**不做按钮**：`onTurnStart` 里若 `table()` 为空（本轮还没人出牌，**谁起牌都算**——`runTurnStartHooks` 会对所有玩家的 `onTurnStart` 依次跑，秋小姐不是起牌者也会被问到）就复位 `piaoxian` 并返回 confirm 询问 → 确认后 `draw 1` 进入，标记跨轮累计 + afterPlay 标记（`lastPlayPhysicalId` 自己且已进入翩跹 → marks++）+ onRoundEnd 重铸（pickTarget 选人 → 立即 `rng` 随机抽目标一张 `discardFromHand` + `draw` 1 张，被指定者不能自选，最多 3 个；**询问带 `declineAllowed: true`**，客户端据此给「放弃」按钮，放弃后 `spent = 3` 本轮不再问）+ 共舞（**限定技、非锁定**：`skillActions` 声明 `anyTime: true` 的主动技按钮，按钮就绪时客户端发光；`onSkillAction` 首次返回 confirm「是否发动」→ 确认后全场含自己均分；**亡语** 另给时机：任何人打光（手牌+扣置全空）都问一次、打光者重新拿到牌、不算赢；`danceDone` 整局一次；扣置 `takeHeldBackOf` 收回算手牌的扣置，饼不动；**余数处理**：`dancePool/danceReceivers/danceBase/danceExtra` + `kind:'distribute'` 分配面板（只定每人多拿几张，分错原样重问，弃权/超时按顺序 +1）；座位徽章读 `roleState.marks`） |
| xiang-rui.ts | 祥瑞 | 引吭 + 强权 | afterPlay 引吭（`played.cards.length >= 3`（含自己打的那手）→ 候选 = 手牌里与这手牌**花色全都不撞**的牌（`suitChoices` 展开，王算两色、两色都得避开）→ 无候选不问 → `pickCards` min/max 1 且 `declineAllowed: true` → `discardFromHand` 公开弃置 + announce；纯弃牌无额外收益）+ onRoundEnd 强权（**轮末自动 confirm**，不是按钮技：`used >= X−1` 直接不问 → 确认后返回 `pickTarget`（候选**含自己**、不可放弃；第一拍不改状态）→ 收到目标才 `used++` + `draw 1` + `ctx.game.forceNextLeader(target)`；每局 X−1 次，X = 人数、至少 1；牌权与轮末摸牌一起转给新起牌者） |
| jing-zai.ts | 静仔 | 懵懂 + 妄灾 | afterPlay 记 `playedThisRound`（`lastPlayPhysicalId === self`）+ onRoundEnd 懵懂（本轮没出过牌 → confirm（提示 N/X）→ `draw 1` + `marks++`；标记不是手牌，跨轮累计）+ `skillActions` 妄灾（`{ skillId:'wang-zai', when:'myTurn', anyTime:true }`，`marks >= 人数` 才可点 → confirm → 逐人记 `{n, ids}` → 全部 `discardFromHand` 弃光 → 各 `draw(原张数 + 1)`（**额外 1 张全场每人都有**）→ `marks -= 人数`（只扣这次发动需要的 X 个，多余的留着，2026-12-07 用户定稿）→ announce） |
| princess.ts | 公主 | 大风 + 楼兰 | 大风**一步式** `daFengStep`（confirm → `distribute{assignCards:true, min/max:3, cards:整副手牌}`，答案同时带 `cardIds`+`distribution` → 按目标分组 `giveFrom/giveTo` + `draw(4−X)`；第一拍不改状态；少指定/漏目标原样重问；放弃/超时 = 取消）+ afterPlay（压别人 → 得诅咒 + `setDeferredResponder(self)`；手牌 ≥4 → 起大风 beat 模式）+ onPlayInterrupt（牌被黑色/杂色压 → 得诅咒；用 `suitChoices` 判黑/红）+ onRoundEnd（成为下一轮起牌者且手牌 ≥4 → 起大风 roundEnd 模式，**只有真的给出牌才** `modify:{suppressDraw:true}` 取代默认摸牌；拒绝/放弃/超时照常摸）+ onSkillAction 楼兰（`anyTime` 主动技，`visible: cursed`——只控制显示、**不写 remaining**，2026-12-08 用户反馈「解除诅咒按钮旁边不该出现剩 1」：`draw 2` + 解除诅咒 + `setDeferredResponder(null)`）；**诅咒状态下她接上最后一手就直接结束本轮**（`deferRoundEnd` → `afterPlayTail` 里 `endRound()`，`round:ended` 带 `byDeferred` 让客户端不播「无人能管」） |
| queen.ts | 党委 | 博学 + 闪击 | `wildRanks: [3]`（3 可当王）+ beforePlay 闪击（自己打出的 2 被别人的 3 压：`table.rank===15 && combo.rank===3 && tableOwnerId===self && !rev` → `allowAnyway`）+ onRoundEnd 博学（`choice` 选摸 1..人数 → 记 `drafted` → 一屏 `distribute{assignCards:true, assignOptional:true}` 逐张点「给谁」就换一张（对方随机还一张）→ 一次提交 `cardIds`+`distribution`；结束 `modify:{suppressDraw:true}`） |
| juyuan.ts | 巨渊 | 暂信 + 晋升 | **无钩子、纯声明**：`declaration: { minRank: 3, maxRank: 15 }`——引擎 `playCards(..., declared)` 走 `playDeclared`：盖一张牌声明点数、发动 `kind:'ballot'` 同时投票（`voters` + `declaredRank`，`declineAllowed:false`），超时算暂信；无人质疑按声明点数照常打出；质疑属实 → 亮牌照样打出 + 质疑者各摸 1；撒谎 → 亮牌 + **只收回盖下的那张** + 巨渊摸 1 + 本次不出、回合保留；`hand.length >= 7` 走【晋升】跳过 ballot 直接结算。**注意：角色有 roleState 就必须写 `setup()`**（引擎只在 `setup` 存在时初始化 `ctx.state`，否则钩子里读属性会抛异常被 `runHook` 静默吞掉） |
| conquer.ts | 幻·乐山 | 大佛 + 黑肘 | `setup()` 返回 `{usedThisRound, usedHeiZhou}`；afterPlay 大佛（`prevTableOwnerId()===self` 或 `played.type==='bomb'`，每轮一次 → confirm → `revealTop(1)` → 黑（♠♣、小王算黑）`ctx.game.petrify(id, 2)` 石化两个整轮；红 → `takeRevealed` 摸回判定牌）+ onRoundEnd 黑肘（**祥瑞【强权】同款**：一轮结束、下一轮开始前自动 confirm，限定技每局一次；第一拍不改状态；确认后除自己外逐人判定（黑 `petrify` 两轮 / 红 `draw(3)`）→ `ctx.game.forceNextLeader(self)`，下一轮由他摸牌后起牌；弃权不消耗、不再问）。石化引擎侧：`isPetrified/petrify/tickPetrify` 在 `beginTurn`（跳过）、`orderedHooks`（不跑钩子）、`playGateBlocked`、`legalResponses`、`moveRevealedToHand`（判定牌直接弃）、`rawDraw`（摸 0）、`discardFromHand`（弃不掉）、门面 `giveTo`（给他 = 直接弃）、`useSkillAction`（不能用技能）、`finishRoundEnd`（每轮 −1，起牌者顺延）共 9 处生效 |
| sleepyhead.ts | 修普诺斯 | 眠龙 + 出世 + 不合时宜 | `setup()` 返回 `{usedBuhe}`（**代词用「他」**）；`deathrattleHooks:['afterPlay']`；`skillActions` 只有两条：`mian-long`（`when:'myTurn'`）与 `chu-shi`（`when:'myTurn', anyTime:true`，一个按钮两用：睡着走醒来、醒着走替换——**不能单列第三条 `ti-huan`**，`registerRole` 会因「技能动作引用了不存在的技能」抛错）；`enterSleep`/`replaceCard` 返回 `{ok:true, modify:{endTurn:true}}`（`forcePass` 只在 `beginTurn` 被消费，回合中途无效）；`enterSleep` 是两拍（先入睡 + announce，睡眠之家未满 6 时给 confirm「是否顺手摸 1 张进睡眠之家？」——**这一拍必须先于「已经在睡眠中」的拦截**，否则会被自己拦掉、只在事件里冒 `game:error`）；`replaceCard` 是两段 `pickCards`（先弃 1 张手牌、可放弃 → 再从睡眠之家**自选** 1 张、`declineAllowed:false`，用 `replaceStage: 'hand'|'house'` 记阶段）；`onTurnStart` 睡眠中给 confirm 摸 1 进睡眠之家，然后一律 `modify:{forcePass:[self]}`；`onSkillAction` 两处（`wakeUp`/`replaceCard`，**`replaceCard` 必须先处理 `ctx.answer?.choice === 'decline'` 返回 `{ok:true}`**，否则放弃后会原样重问、看起来像卡死）；`afterPlay` 不合时宜①（`lastPlayPhysicalId() ?? self` 打光 → `usedBuhe` → 给他摸 1，`isJoker` 则 `forceWin`）；`onEliminate` 不合时宜②（`sleepClear` + 弃光手牌 + `draw 5`，返回 `{ok:false}` 阻止淘汰） |


| dukko.ts | 嘟嘟可 | 星枢 + 织命 | 私有区 + 拖动排序（2026-12-09）。`onDeal` → `starPivotInit(8)`；`onRoundStart`（**新一轮起牌者已定、还没摸牌**，可挂起）三拍：① `orderPending` → `kind:'order'`（**只有第一次排序能看到牌面** → `faceDown: false`；`timeoutMs: 0` = 不限时；排完永久暗置，快照 `starPivots` 恒 `cards: null`）→ `starPivotReorder`；② `peeked` 非空 → `peekDeckFinish` + `starPivotAdd`（满了 `peekDeckReturn`），**拿了才置 `usedZhiMing`**；③ 未用织命① → **直接** `peekDeckTop(2)` 并弹 `pickCards`（**不要再加一句「要不要看」的 choice**，2026-12-09 用户要求）→ 跳过则 `peekDeckReturn` + `usedZhiMing` 保持 false。**织命① 是「回合开始前」控牌堆顶，不是轮到自己出牌时**（用户 2026-12-09 纠正，挂 `onTurnStart` 是错的）。`askedZhiMing` 记录「本轮问过」（跳过也记），`usedZhiMing` 只在真拿牌时置位。**本轮标记一定要在 `onRoundEnd` 末尾统一复位**（`finish()` 清四个字段，所有提前 return 分支都调用）——曾只在「桌面为空（自己起牌）」时复位，导致轮到她时桌面通常已有牌、第二轮起织命① 再也不弹（2026-12-09 用户反馈）。**续跑时 `ctx.answer` 是上一个阶段的答案**：每消费完一拍必须 `answer = null`。`onPass`（回合是她的、桌面有牌）记 `missedCount = table.cards.length`、`missedAvg`；`onRoundEnd`（`missedCount > 0 && !usedZhiMing && roundLastPlayerId() !== self && 星枢 > 0`）confirm → `starPivotDiscardTop(min(missedCount, 星枢))` 比平均（`pivotValue`：王 16 > 2 15 > A 14 > K 13）→ 大则 `forceNextLeader(self)` + banner，否则 `starPivotTake(1)`；**两种结果都结束本轮**，放弃则清记录照常收轮。星枢归零 → 引擎自动 `skillsLost`（被动全停、主动技拒绝）。**注意：星枢不算手牌**，测试里只剩 1 张手牌时打出会直接判胜，要留 ≥2 张 |

**拖动排序 `order`（2026-12-09 新增，嘟嘟可【星枢】范式）**：`kind:'order'` 让玩家**拖动**给一组牌排序（常用于「私有区摸牌顺序」）。ask 带 `cards`（要排序的牌，**引擎不下发就说明该玩家看不到牌面**），答案在 `AskAnswer.order: number[]`（牌 id 数组，**index 0 = 最先摸到 / 最早生效**）。**首次可见、之后暗置**的私有区（嘟嘟可星枢：第一次要按点数排顺序，排完就谁也看不到）：第一次给 `faceDown: false`（显示牌面），之后快照里恒 `cards: null`；全程不可见的才给 `faceDown: true`（客户端一律画牌背）。开局准备阶段的排序建议 `timeoutMs: 0`（**不限时**，服务端 `handlePendingAsk` 遇到 0 不设计时器）。客户端用 `client/src/components/DragSortCards.tsx`（pointer 拖动 + 跟手浮层），提交前必须校验 `order.length === cards.length`（漏一张不给提交）；服务端 `toAskAnswer` 要透传 `order`（漏传 = 排了也白排）。角色侧收到后自己落库（如 `starPivotReorder`），并且**续跑 answer 只代表刚结束的那一拍**，消费完立刻置空。

## 睡眠态（asleep）与睡眠之家（sleepHouse，2026-12-08）

- `EngineFacade.setAsleep/isAsleep`：睡眠中 `playGateBlocked` 拒绝出牌、`legalResponses` 返回空、`suspend()` 的 `targetCandidates` 过滤掉他（不能被别人的技能指定）；`snapshotFor` 带 `asleepIds`。
- `sleepAdd(playerId, n = 1)`：从牌堆尾摸牌**明置**进「睡眠之家」（`sleepHouse` Map，**上限 6 张**，`recycleDiscard` 后取牌），emit `cards:sleepHouse`；`sleepTake` 移回手牌、`sleepClear` 全部进弃牌堆；快照 `sleepHouses: { playerId, cards }[]`。睡眠之家**不算手牌**（不进 `handOf`/手牌上限/空手判胜）。
- `EngineFacade.forceWin(playerId)`：直接 `finishGame(playerId)`（修普诺斯摸到王获胜）。
- `runTurnStartHooks` 的强制过分支新增：起牌者 `tableCombo === null` 且无法起牌 → `startRound(nextSeat(id))`（牌权顺延）；`finishSkillAction` 的 `endTurn` 修正为「自己是牌权拥有者且还有手牌 → `startRound(nextSeat)`，否则 `advanceTurn()`」（保住见习等 mod 的语义）。
- `RoleHooks.onEliminate(ctx, { playerId, reason })`（在 `HOOK_NAMES` 里）：`eliminate()` 在真正淘汰前回调**被淘汰者自己**的钩子，返回 `{ok:false}`（veto）即取消淘汰——修普诺斯【不合时宜】② 的救场口。


## 同时投票（ballot）与声明点数（declaration，2026-12-08）

- `RoleDef.declaration?: { minRank: number; maxRank: number }`：角色可以「盖一张手牌、声明一个点数」出牌（巨渊【暂信】）。客户端据此显示 ⚡暂信 按钮，`playCards(playerId, cardIds, flippedCardId?, declared?)` 的 `declared = { cardId, rank }`。
- 引擎 `playDeclared`：把声明牌的点数替换成声明值后解析牌型（任何牌型都行，一手只盖一张，**王不能声明**），合法性照常走 `canBeat`/留 X/吐饼；`hand.length >= 7` 直接结算（巨渊【晋升】免质疑）。
- 否则发起 `kind:'ballot'` 询问：`voters: string[]` 列出所有待投者、`declaredRank` 是声明点数、选项 `'challenge' | 'accept'`，**同时下发、互不可见**，超时算 `'accept'`；`AskAnswer.choice` 逐个回收，全部收齐才结算。
- 结算：无人质疑 → 照常打出（盖牌留在桌上不公开）；质疑属实 → `cards:revealed` 亮牌 + 这手照样打出 + 每个质疑者摸 1；撒谎 → 亮牌 + **只把盖下的那张收回手牌** + 巨渊摸 1 + 本次不出（回合仍在他手上）。
- 服务端 `handlePendingAsk` 必须对 `voters` 逐个发 `game:skill-ask` 并各自超时，空闲超时调 `expireBallot()`（把剩余人记成暂信后结算）。

## 石化（petrify，2026-12-08）

- `EngineFacade.petrify(playerId, rounds = 2)`：把某人「踢两个整轮」——`beginTurn` 直接跳过（起牌者顺延）、`orderedHooks` 不跑他的被动钩子、`playGateBlocked`/`legalResponses`/`useSkillAction` 全关、`rawDraw` 摸 0、`discardFromHand` 弃不掉、`moveRevealedToHand` 的判定牌直接进弃牌堆、门面 `giveTo` 给他的牌直接弃掉。
- `finishRoundEnd` 每轮 `tickPetrify()` 减 1，归零自动解除（快照 `petrifiedIds` 给客户端画徽章，事件 `player:petrified`）。
- 幻·乐山【大佛】/【黑肘】是范例；判定颜色：黑（♠♣，**小王算黑**）、红（♥♦，**大王算红**）。


## 新增角色的流程（每个角色照此执行）

1. 用户给出角色名 + 技能描述（中文，可能与基础规则冲突）；**实现前先与用户确认技能细节**
2. **先想清楚映射**：技能对应哪个钩子 + 哪个 ActionMods / facade 操作；现有词汇表不够 → 和用户确认后扩展（引擎核心不动）
3. 在 `shared/src/roles/` 新建 `pinyin-name.ts`，写 RoleDef（前 8 席之后的角色：名字不带「第 X 席」、不填 seatOrder）
4. 新建 `shared/src/roles/pinyin-name.test.ts`：精确效果断言（含 setup 状态变化、ask 多阶段、announce 文案、与基础规则冲突时的技能优先行为）；loader 测试期望列表同步更新
5. 验证：`npm test` 全绿 → 三包 tsc → `npm run build -w client` → `npm run smoke` → 服务器套件 15× 防抖
6. 前端角色卡片（RoleCard）自动展示 skills，无需改 UI；技能播报经 `announce` 自动进 Toast；技能按钮由 `skillActions` 通用渲染；询问弹窗由 ask 类型通用渲染
7. 更新 `docs/01-requirements.md` 的角色表 + 当天 dev-log

## 王的花色（2026-12-06 用户定稿，所有涉及花色的技能都必须遵守）

王实质包含两种花色（小王 ♠♣、大王 ♥♦），但**体现出来的只有一种**，体现哪一种灵活切换，一般取**对技能发动者最有利**的一种。写技能时不要再假设「王永远双花色」，按需求选助手（`shared/src/cards.ts`）：

| 场景 | 助手 | 口径 |
|---|---|---|
| 需要「任意一种花色命中」的判定/匹配 | `suitChoices` / engine `suitsMatch` | 王的两种花色任一命中即算（雪灾、橐驼、无名、尖叫） |
| 数不同花色个数 | `minSuitCount` | 取最少（苗条摸牌，尽量少摸） |
| 要求花色互不相同 | `distinctSuitsPossible` | 王各挑一种，能成立即可（范文） |
| 要求同花色 | `canShareSuit` | 王挑能成立的那种（骚骚） |
| 技能效果对发动者不利时才命中 | `forcedSuitOverlap` | 王两种花色都躲不开才算（阿色再问、楠王判红桃取 ♦） |

## 标准化时机、次数限制与目标保护（2026-12-16 重构规范）

- **6 大标准触发时机**（`shared/src/roles/skillTiming.ts`）：`SKILL_TIMING`（`GAME_START` / `TURN_START` / `DRAW_PHASE` / `PLAY_PHASE` / `TURN_END` / `ANYTIME`），可在 `SkillDef.timing` 声明；`registerRole` 会校验合法性。
- **相对座次顺时针结算**：同阶段同优先级钩子以当前行动/锚点玩家为起点，沿座次顺时针依次结算（`relativeSeatDistance`）；挂起恢复时使用快照队列，不因中途淘汰/石化/换座漏人或重跑。
- **通用次数校验器**（`SkillUsageTracker`，`SkillDef.limit` + `ctx.game.usage`）：支持 `PER_TURN`、`PER_ROUND`、`PER_GAME`、`COOLDOWN_ROUNDS`、`UNLIMITED` 与 `poolKey` 共用池；由引擎在 `beginTurn` / `finishRoundEnd` **无条件自动重置**（不再依赖 `onRoundEnd` 钩子，避免被封技/石化跳过导致跨轮误锁），并自动派生 `PlayerSnapshot.skillRemaining` 供客户端展示。
- **统一目标过滤与校验**：新角色优先使用 `ctx.game.eligibleTargets(ctx.self.id, opts)` 与 `ctx.game.canTarget(ctx.self.id, targetId, opts)`，一站式过滤 `eliminated`、`isPetrified`、`isAsleep`、`roundBanned`、`bpProtected`、`isTargetBlockedByShuYao`。

## 红线

- ❌ 不改引擎核心（engine.ts 只允许动 ActionMods/钩子分发的 bug 修复）
- ❌ 不绕过 EngineFacade（直接 import 引擎内部函数、篡改手牌数组）
- ❌ 返回 ask 之前改状态（纯度契约：重跑钩子会重复生效）
- ❌ 钩子内做非确定性操作（Math.random、Date.now）——一切随机走 `ctx.rng`
- ❌ 异步钩子、抛异常（异常会终止牌局；防御性写代码）
- ❌ 状态放模块级变量（会跨房间串）——私有状态一律 `setup()` 返回
- ❌ 翻牌后不清空展示池（引擎守恒断言直接报错）
- ✅ 不确定规则 → 先问用户，不自己拍板
