import type { Card, Rank, Suit } from '../cards';
import type { RuleConfig } from '../config';
import type { Combo } from '../engine/combos';
import type { GameEvent } from '../engine/events';
import type { Rng } from '../engine/rng';
import type {
  SkillTiming,
  SkillUsageFacade,
  SkillUsageLimit,
  TargetQueryOpts,
} from './skillTiming';

export * from './skillTiming';

/** 角色允许的改牌操作（有界词汇表，引擎保证不变量不被破坏） */
export interface ActionMods {
  /** 该玩家下一次摸牌额外 +N */
  drawBonus?: number;
  /** 跳过接下来 N 名玩家（回合顺序） */
  skipNextPlayers?: number;
  /** 指定玩家下一回合强制过 */
  forcePass?: string[];
  /** 终局记分修正（加在输赢分上） */
  scoreDelta?: number;
  /** 仅 onDeal 可用：额外发牌 */
  extraDealCards?: number;
  /** 跳过本轮结束的自动摸牌（角色自行摸牌，如黑脸/观股） */
  suppressDraw?: boolean;
  /** 技能动作结束后视为过牌并轮到下家（换牌类技能取代出牌，如骚骚；其余人全过则本轮结束） */
  endTurn?: boolean;
  /** 淘汰指定玩家（手牌进弃牌堆、记 −1，仅剩一人时其直接获胜） */
  eliminate?: string[];
  /** 桌面作废，由技能所有者重新起牌（如巨石驱逐成功） */
  seizeLead?: boolean;
  /** 约等（煞蔱）：收回她刚打的一手牌（桌面保留虚拟残影、不回退上一手），与目标均分手牌（每回合限一次） */
  yueDeng?: { targetId: string };
  /** 嘉宾（狄唙）：轮末回溯时间至本回合开始，并反转本回合出牌点数顺序 */
  rewindRound?: { casterId: string };
  /** 迷雾（德育·常侍）弃置王：全场本回合不得出牌，直接结束本轮由常侍继续起下一轮 */
  endRoundNow?: boolean;
}

export type HookResult =
  | { ok: true; modify?: ActionMods; allowAnyway?: boolean; ask?: SkillAsk }
  | { ok: false; reason: string };

// ---------- 技能询问（可选技能的服务端↔客户端问答） ----------

export type AskKind =
  | 'confirm'
  | 'suit'
  | 'choice'
  | 'pickCards'
  | 'pickTarget'
  | 'cutIn'
  | 'selfFollow'
  | 'proxyPlay'
  | 'guess'
  | 'devSwap'
  /** 分配面板（星劫【水题】）：只决定「每个其他玩家几张」（SkillAsk.cardCount 为总张数），
   *  答案见 AskAnswer.allocation；牌面不展示、逐张归属由角色用 rng 随机决定 */
  | 'distribute'
  /** 同步投票（巨渊【暂信】）：除出牌者外所有人同时收到同一个询问（voters 列出待投者），
   *  选项「质疑」/「暂信」；票齐才结算。答案走 AskAnswer.choice（'challenge' | 'accept'） */
  | 'ballot'
  /** 排序（嘟嘟可【星枢】：开局给星枢的牌排摸牌顺序）：客户端把 cards 做成可拖动的一排，
   *  答案走 AskAnswer.order（牌 id 数组，index 0 = 星枢顶，最先摸到） */
  | 'order';

/** 自定义摸牌（Elm 开发者账号）指定的一张牌：花色×点数 或 王 */
export type DevCardSpec = { suit: Suit; rank: number } | { joker: number };

export interface SkillAsk {
  /** 引擎自动生成（角色可不填） */
  askId?: string;
  kind: AskKind;
  prompt: string;
  /** suit / choice 的候选项 / confirm 无 */
  options?: string[];
  /** 可选（UI 预览）：suit / choice 各选项对应要抬起高亮的己方手牌 id 映射（如老虎【司洁】【值日】点花色预览再点确定） */
  optionCardIds?: Record<string, number[]>;
  /** pickCards 的可选牌（自己/目标手牌或展示牌） */
  cards?: Card[];
  /** pickCards 盲抽：客户端只显示牌背（如骚骚摸对面牌）。服务端经 currentAsk 下发时会把牌面掩码 */
  hidden?: boolean;
  /** 整副牌都按牌背展示（order 类：暗置私有区排序，连持有者也不知道是哪张，2026-12-09 嘟嘟可星枢） */
  faceDown?: boolean;
  min?: number;
  max?: number;
  /** pickTarget 的可选目标 */
  targetCandidates?: string[];
  /** 被询问的玩家 id（缺省 = 技能所有者）；「依次自选」类技能用来依次问其他人 */
  askPlayerId?: string;
  /** 超时自动拒绝（服务端计时） */
  timeoutMs?: number;
  /** 是否允许弃权（缺省 true）；false = 被问者必须作答——弃权/超时由引擎按默认处理
   *  （choice/suit 取第一项、pickCards 取最前的牌），用于「对别人产生的效果不能弃权」类询问
   *  （讲题惩罚、法音弃牌、处分等，2026-10-06 用户确认）；客户端据此隐藏「放弃」按钮 */
  declineAllowed?: boolean;
  /** devSwap（Elm 自定义摸牌换牌）：当前第几张（0 起） */
  swapIndex?: number;
  /** devSwap：本次要逐张决定的总张数 */
  swapTotal?: number;
  /** distribute（分配面板）：要分出去的**总张数**。面板只问「每个人几张」，不展示牌面、不逐张指定
   *  （2026-12-07 用户定稿：星劫只能决定数量，谁拿到哪张由系统随机） */
  cardCount?: number;
  /** distribute 的变体（公主【大风】）：true = 逐张指定归属，客户端对每张牌给目标按钮，
   *  答案走 AskAnswer.distribution（牌 id → 玩家 id）；缺省 = 只定数量（星劫【水题】） */
  assignCards?: boolean;
  /** 逐张指定（assignCards）的「可选」变体：不必把每张都指定，客户端给「完成」按钮随时提交（党委【博学】） */
  assignOptional?: boolean;
  /** ballot（同步投票，巨渊【暂信】）：待投票的玩家 id 列表（除出牌者外的所有人） */
  voters?: string[];
  /** ballot：出牌者声明的点数（客户端展示「他声称这张是 X」） */
  declaredRank?: number;
}

/** 客户端对询问的回答（game:useSkill 载荷） */
export interface AskAnswer {
  askId: string;
  /** confirm: 'yes'|'decline'；suit: 花色符号；choice: 选项文本；cutIn/selfFollow: 'yes'|'decline'（带 cardIds 为出牌） */
  choice?: string;
  cardIds?: number[];
  targetPlayerId?: string;
  /** guess（障目猜手牌数，1-20） */
  guess?: number;
  /** devSwap（Elm 自定义摸牌）：刚摸到的牌换成这张（不传 = 保持这张） */
  swapSpec?: DevCardSpec;
  /** distribute（分配面板）：目标玩家 id → 分给他几张（所有张数之和必须等于 SkillAsk.cardCount） */
  allocation?: Record<string, number>;
  /** distribute + assignCards（公主【大风】）：牌 id → 目标玩家 id（每张牌各自指定归属） */
  distribution?: Record<string, string>;
  /** order（嘟嘟可【星枢】排序）：排好的牌 id 顺序，index 0 = 星枢顶（最先摸到） */
  order?: number[];
}

/** 主动技动作请求（game:useSkill → onSkillAction） */
export interface SkillActionRequest {
  skillId: string;
  cardIds?: number[];
  targetPlayerId?: string;
  choice?: string;
}

/** 角色的客户端技能按钮描述（通用渲染，不硬编码角色） */
export interface SkillActionDef {
  skillId: string;
  /** myTurn = 轮到自己时；following = 轮到自己且桌面有牌（接牌时）；leading = 轮到自己且桌面为空（起牌打出前） */
  when: 'myTurn' | 'following' | 'leading';
  /** 仅拥有牌权（本回合起牌者）时可用/显示（见习/反力矩：陈正起牌的回合才能发动） */
  onlyWhenLeader?: boolean;
  /** 不受「轮到出牌」限制、随时可用（尖叫收回扣置牌；有挂起询问时仍不可用） */
  anyTime?: boolean;
  /** 不在主动技按钮行渲染（苗条查看/收回扣置牌改由手牌上方扣置区弹窗承担；引擎动作入口仍保留） */
  hidden?: boolean;
  /** 剩余次数（2026-10-07 用户反馈：按钮直接标次数）：null = 不显示；0 = 灰显禁用；n>0 = 「（剩 n）」 */
  remaining?: (state: unknown, playerCount: number) => number | null;
  /**
   * 按钮是否出现（2026-12-08 用户反馈：楼兰「解除诅咒」旁边不该出现「剩 1」——
   * 那是状态门槛、不是每局次数）。返回 false 时该按钮不渲染；不写 = 总是渲染。
   * 注意：它只控制「显示」，不控制次数；状态门槛别用 remaining（否则会被标成「剩 n」）。
   */
  visible?: (state: unknown, playerCount: number) => boolean;
  label: string;
}

export interface PlayerView {
  id: string;
  name: string;
  roleId: string;
  handCount: number;
  hand: readonly Card[];
}

export type StatusVfxType =
  | 'petrify'
  | 'curse'
  | 'stand-ban'
  | 'play-ban'
  | 'sleep'
  | 'skill-seal'
  | 'global-seal'
  | 'shield-bp'
  | 'mark-shuyao'
  | 'mark-baby'
  | 'mark-zhuo'
  | 'mark-smoke'
  | 'mark-warn'
  | 'mark-loulan'
  | 'role-secretary'
  | 'role-student'
  | 'restrict';

/** 共享状态/效果原语的显式来源元数据（逻辑可复用，表现必须独立） */
export interface SkillOriginMeta {
  roleId?: string;
  skillId?: string;
  skillName: string;
  casterId?: string;
  vfxType?: StatusVfxType;
  badgeLabel?: string;
  blockReason?: string;
}

/** 引擎对角色暴露的只读视图 + 受控操作 */
export interface EngineFacade {
  cfg: RuleConfig;
  players(): PlayerView[];
  handOf(id: string): readonly Card[];
  deckCount(): number;
  table(): Combo | null;
  /** 本手出牌前的桌面牌型（上一手被压的牌；起牌时 = null）。楠王【回味】计算点数差用 */
  prevTable(): Combo | null;
  /** 本手出牌前的桌面牌型所有者（上一手被压的人；起牌时 = null）。楠王【旺旺】判断压牌者用 */
  prevTableOwnerId(): string | null;
  turnPlayerId(): string;
  roundLeaderId(): string;
  phase(): 'dealing' | 'playing' | 'finished';
  passCount(): number;
  roundLastPlayerId(): string | null;
  /** 下家座位（skip 用于向后数，自动跳过被淘汰者） */
  nextSeatOf(id: string, skip?: number): string;
  /** 原始摸牌（不走钩子、不吃 drawBonus）；opts.recast=true 表示纯重铸（不计入技能摸牌、不被老虎【值日】拦截）；
   *  opts.recastCount 表示本次摸牌中有几张属于重铸（如静仔【妄灾】摸 n+1 张中 n 张为重铸、1 张为额外摸牌）；
   *  opts.isDrawPhase=true 表示摸牌阶段替代（不被【值日】拦截） */
  draw(
    playerId: string,
    n: number,
    opts?: { recast?: boolean; recastCount?: number; isDrawPhase?: boolean }
  ): void;
  /** 从某人手中移除指定牌（偷牌类技能前半段） */
  giveFrom(playerId: string, cardIds: number[]): void;
  /** 给某人塞牌（必须配合 giveFrom 使用，角色作者自己保证来源合法） */
  giveTo(playerId: string, cards: Card[]): void;
  /** 广播技能播报；opts.banner = 同时弹顶部大事件横幅（重要时刻用，别滥用） */
  announce(roleId: string, skillId: string, text: string, opts?: { banner?: boolean }): void;
  /** 翻牌堆顶 n 张到展示区（不直接进手牌，需 takeRevealed/discardRevealed 收尾）；purpose、可选 cardOwners 与实际翻牌者 revealerId 会随 cards:revealed 事件广播给所有人 */
  revealTop(
    n: number,
    purpose?: string,
    cardOwners?: { playerId: string; playerName: string; badge?: string }[],
    revealerId?: string,
  ): Card[];
  /** 展示区指定牌 → 某玩家手牌（判定牌，本回合不计入手牌上限；opts.allowZhiRi 表示可被老虎【值日】代替摸回） */
  takeRevealed(playerId: string, cardIds: number[], opts?: { allowZhiRi?: boolean }): void;
  /** 展示区指定牌 → 某玩家手牌（普通拿取，正常计入手牌上限） */
  giveRevealed(playerId: string, cardIds: number[]): void;
  /** 展示区指定牌（缺省全部）→ 弃牌堆 */
  discardRevealed(cardIds?: number[]): void;
  /** 公开亮出某些牌（如茄汤展示全部手牌） */
  revealCards(cards: Card[], purpose: string): void;
  /** 打出特殊组合（引擎校验后按正常出牌流程提交，如茄汤黑牌炸弹） */
  playForcedCombo(combo: Combo): void;
  eliminated(id: string): boolean;
  activeCount(): number;
  /** 开局真实玩家人数（不含信徒座位；技能次数上限等应按真实人数计算） */
  realPlayerCount(): number;
  /** 当前桌面是否插队打出（无名） */
  lastPlayWasCutIn(): boolean;
  /** 刚打出的这一手响应了谁（起牌为 null；无名普通响应加牌判断用） */
  respondedTo(): string | null;
  /** 被压的那手牌的花色集合（无名：响应牌与被压牌同花色即触发） */
  respondedToSuits(): number[];
  /** 桌面一手牌归属改写（阿色再问/惰戈亢奋）：视作由 ownerId 打出，轮转从其下家继续、判定对其生效 */
  attributeTable(ownerId: string): void;
  /** 响应限制（阿色抽你）：当前桌面一手牌只能由 designatedId 响应；null 解除 */
  setTableResponderRestrict(designatedId: string | null): void;
  /** 明置一张手牌到桌旁（阿色再问补打：随当前一手牌一起弃置） */
  playSideCard(playerId: string, cardId: number): void;
  /** 当前是否倒序（海棠洄游切换后；角色压牌判定需据此镜像） */
  orderReversed(): boolean;
  /** 刚打出的这一手在哪个牌序下判定（洄游先判后切：本手按切换前顺序判定，巨石触发等按此镜像） */
  lastPlayOrderReversed(): boolean;
  /** 本轮内切换牌序角色（海棠）的实际出牌次数（隐匿：0 = 本回合尚未出牌） */
  flipCountThisRound(): number;
  /** 手牌指定牌 → 弃牌堆（隐匿重铸等） */
  discardFromHand(playerId: string, cardIds: number[]): void;
  /** 桌面一手牌的判定点数改为指定值（修勾答疑：牌型不变，顺子/连对 = 起点，按当前牌序约定） */
  retagTable(rank: number): void;
  /** 地坛（橐驼）：诅咒目标玩家下一轮不得出牌；若其本回合轮末获得牌权，由技能所有者取而代之 */
  curseNextRound(targetPlayerId: string, origin?: SkillOriginMeta): void;
  /** 强权（祥瑞）/ 黑肘（幻·乐山）/ 误认（吉吉）：把下一轮起牌权强制改到指定玩家（可指定自己、含原起牌者）；轮末结算时消费一次 */
  forceNextLeader(targetPlayerId: string, origin?: SkillOriginMeta): void;
  /** 本回合内是否出过牌（按物理出牌者记，每轮重置；吉吉【误认】判定用） */
  playedThisRound(playerId: string): boolean;
  /** 本回合内是否发动过技能（主动技/技能播报/触发事件，每轮重置；吉吉【误认】判定用） */
  usedSkillThisRound(playerId: string): boolean;
  /** 误认（吉吉）：标记某玩家在下一轮出牌后，本轮剩余时间内不得再响应他人的牌 */
  markNoResponseAfterPlayNextRound(playerId: string, origin?: SkillOriginMeta): void;
  /** 指挥（晓）：按给定座位序将每人的手牌原子交给其上家（不吃血压/障目，自动检查手牌上限与耀武） */
  rotateHandsToPrev(playerIds: string[]): void;
  /** 角色牌上的牌（按 zone 物理隔离，如 'da-zu' / 'xiao-zu'）：查询某玩家指定分区明置的牌 */
  boardCardsOf(playerId: string, zone: string): readonly Card[];
  /** 角色牌上的牌：把刚打出在桌面上的指定牌实体移到目标角色牌的指定分区（保留原桌面牌型与压牌判定，保持 162 牌守恒） */
  placePlayedCardOnBoard(cardId: number, targetId: string, zone: string): Card | null;
  /** 角色牌上的牌：取出并清空某玩家指定分区的所有牌（供判定/给回/弃置，调用方负责去向守恒） */
  takeAllBoardCards(playerId: string, zone: string): Card[];
  /** 角色牌上的牌（小祖【阻止】）：从牌堆顶摸 1 张牌直接放到目标角色牌的指定分区（走弃牌洗回，保持 162 牌守恒） */
  drawToBoard(targetId: string, zone: string): Card | null;
  /** 角色牌上的牌（小祖【阻止】）：从目标角色牌指定分区移除指定牌并返回（调用方负责弃置/去向守恒） */
  removeBoardCards(playerId: string, cardIds: number[], zone: string): Card[];
  /** 角色牌上的牌（小祖【阻止】）：将自己手牌中的 1 张与自己角色牌指定分区的 1 张原子互换 */
  swapHandWithBoard(playerId: string, handCardId: number, boardCardId: number, zone: string): boolean;
  /** 将已从角色牌等区域取出的游离牌送进弃牌堆（自动按 id 分流含辛歼独立牌堆） */
  discardDetachedCards(cards: Card[]): void;
  /** 小花【博识】：查询本回合场上出现过的牌的牌面点数（A=1..K=13，王按所当点数；澜打出的牌已自动排除） */
  roundVisiblePoints(): readonly number[];
  /** 小花【鬼才】：开启/查询本手一次性逐张约数/倍数响应状态 */
  setGuiCaiArmed(playerId: string, armed: boolean): void;
  isGuiCaiArmed(playerId: string): boolean;
  /** 神阿毛【AH！NO】单 J：反转全局出牌方向（跨轮保持） */
  reverseTurnDirection(): 1 | -1;
  turnDirection(): 1 | -1;
  /** 神阿毛【AH！NO】单 Q / 单 K / 单王：令指定玩家跳过下一次响应机会（disableSkills 默认 true：单 Q 跳过期间禁技；单 K/单王传 false 仅跳过一次出牌） */
  skipNextResponse(targetId: string, origin?: SkillOriginMeta, opts?: { disableSkills?: boolean }): void;
  /** 神阿毛【AH！NO】单王：指定当前桌面单王的花色（0=♠,1=♥,2=♣,3=♦） */
  setTableUnoSuit(suit: number | null): void;
  /** 神阿毛【勇者】：查询是否已觉醒【乱战】 */
  isUnoAwakened(playerId: string): boolean;
  /** 神阿毛【AH！NO】：查询/确认当前是否处于报单 3.5s 喊牌窗口 */
  isUnoCallPending(playerId: string): boolean;
  ackUnoCall(playerId: string): boolean;
  /** 楼兰（公主）/ 走读：把某玩家设为「始终最后一个接牌」——转到他就跳过，等别人都过完再交给他；
   *  endRoundOnPlay = true 时其接上即收轮（默认 false：公主【楼兰】为纯负面技，出完后其余人仍可继续响应）；传 null 解除 */
  setDeferredResponder(playerId: string | null, opts?: { endRoundOnPlay?: boolean }): void;
  /** 窃笑（轴承）：私密查看目标玩家手牌（skill:peek 私发查看者、skill:peeked 私发目标） */
  peekHand(targetPlayerId: string, origin?: SkillOriginMeta): void;
  /** 见习（陈正）：目标玩家本回合罚站——不得出牌、不能被技能选为目标；自己的技能仍可用 */
  banPlayThisRound(targetPlayerId: string, origin?: SkillOriginMeta): void;
  /** 见习（陈正）：该玩家是否本回合罚站 */
  isBannedThisRound(playerId: string): boolean;
  /** 锁喉（南丁格尔）/ 滚出去（古董）：目标玩家本回合仅不得出牌（不免疫别人技能）；轮末解除 */
  banPlayOnlyThisRound(targetPlayerId: string, origin?: SkillOriginMeta): void;
  /** 灼痕（裸阳）：解除目标玩家本回合的仅禁出状态（集齐 4 灼觉醒时立即解除） */
  unbanPlayOnlyThisRound(targetPlayerId: string): void;
  /** 该玩家是否本回合被仅禁出（锁喉/滚出去） */
  isPlayOnlyBanned(playerId: string): boolean;
  /** 滚出去（古董）：目标玩家本回合失去所有技能（跳过被动钩子、拒绝主动技）；轮末解除 */
  disableSkillsThisRound(targetPlayerId: string, origin?: SkillOriginMeta): void;
  /** 该玩家当前是否失去技能（永久星枢空 或 本回合被滚出去封禁） */
  hasSkillsDisabled(playerId: string): boolean;
  /** 迷雾（德育·常侍）：从手牌移除一张牌作为本轮公开迷雾牌（不直接进常规弃牌堆，轮末随桌面进弃牌堆） */
  setFogCard(playerId: string, cardId: number): Card | null;
  /** 密贱（凌星静夜）：用手中相同张数的牌交换桌面刚打出的实体牌，桌面判定牌型与归属不变（不影响后续接牌） */
  swapTableCards(playerId: string, handCardIds: number[]): Card[];
  /** 猜想（澜）：本回合场上所有牌（含迷雾禁令牌、当前桌面牌、桌旁牌、本回合之前打出的牌） */
  roundFieldCards(): { card: Card; isFog: boolean }[];
  /** 猜想（澜）：打出一张手牌替换场上同点数牌，两张牌一起进弃牌堆（替换迷雾牌时同时撤回迷雾禁令） */
  lamReplaceCard(playerId: string, handCardId: number): { replaced: Card; clearedFog: boolean } | null;
  /** 景仰（澜）：将刚被压进弃牌堆的上一手牌交给场上任意一名其他角色（进入其手牌并立即检查手牌上限） */
  givePrevTableTo(targetId: string): Card[];
  /** 烟雾（烟·杰杰 / 烟·雪灾）：列出该玩家当前常规合法可出牌型（不含皇权等主动技） */
  listPlayableOf(playerId: string): Combo[];
  /** 皇权（烟·杰杰）：打出已校验的皇权单/对/炸（不可收尾获胜） */
  playImperialCombo(combo: Combo): void;
  /** 本手桌面牌是否为皇权打出 */
  lastPlayWasImperial(): boolean;
  /** 石巨（烟·雪灾）：翻牌堆顶 1 张作为目标的烟雾标记（红/黑双色齐全立即淘汰），返回翻出的牌与是否淘汰；对神女【玉律】翻出无花色牌返回 color='none' */
  addSmokeMark(targetId: string): { card: Card; color: 'red' | 'black' | 'none'; eliminated: boolean } | null;
  /** 石巨（烟·雪灾）：某玩家当前身上的烟雾标记牌 */
  smokeMarksOf(playerId: string): readonly Card[];
  /** 诱瑶（茕莜）：设置/清除「淑瑶」身份（permanent=true 用于第二席及其衍生物） */
  setShuYao(masterId: string, targetId: string | null, permanent?: boolean): void;
  /** 诱瑶（茕莜）：查询当前「淑瑶」信息 */
  shuYaoInfo(): { targetId: string | null; masterId: string | null; permanent: boolean };
  /** 诱瑶（茕莜）：检查施放者是否因淑瑶身份被阻断（①非茕莜不能指定淑瑶；②淑瑶不能对茕莜用技能） */
  isTargetBlockedByShuYao(casterId: string, targetId: string): boolean;
  /** 弃牌堆张数（压腿：牌堆+弃牌堆都空则无牌可翻，不询问） */
  discardCount(): number;
  /** 该玩家当前是否被禁打（诅咒/罚站；血压保护者豁免）——讲题（硝烟）自查能否发动 */
  playBanned(playerId: string): boolean;
  /** 石化（幻·乐山）：该玩家是否处于石化（被踢掉两轮：不能出牌/弃牌/摸牌/获得牌/用技能/被询问） */
  isPetrified(playerId: string): boolean;
  /** 石化（幻·乐山）：让一名玩家石化（默认两个整轮；轮到他直接跳过，两轮后自动回来） */
  petrify(playerId: string, rounds?: number, origin?: SkillOriginMeta): void;
  /** 出牌门控：该玩家此刻能否正常出牌（领出或响应桌面牌），null = 可出。
   *  禁打（血压豁免）→ 抽你响应限制 → 宝贝守卫（温柔）。
   *  讲题（硝烟）发动门控与代打（resolveProxyPlay 归属门控）共用：讲题本质是硝烟出牌（2026-10-06 用户确认） */
  playGateBlocked(playerId: string): string | null;
  /** 当前桌面一手牌的实际打出者（归属改写前）——尖叫（苗条）发牌给实际打出者：打光手牌的人摸回后才能避免获胜 */
  lastPlayPhysicalId(): string | null;
  /** 血压（硝烟）：该玩家是否受高血压保护（手牌 ≥8 的未淘汰硝烟）——其余人的技能不能对其生效 */
  bpProtected(playerId: string): boolean;
  /** 温柔（组长）：标记玩家为「宝贝」（本回合不得响应组长的出牌；轮末自动清空） */
  markBaby(playerId: string): void;
  /** 温柔（组长）：该玩家是否为宝贝 */
  isBaby(playerId: string): boolean;
  /** 温柔（组长）：当前桌面这手牌是否组长打出的（宝贝禁响应的判定基准） */
  tableOwnerId(): string | null;
  /** 尖叫（苗条）/ 灼痕（裸阳）/ 传音（走读雪灾）：扣置手牌（引擎校验牌在手） */
  holdCards(kind: 'fanwen' | 'jianjiaoji' | 'zhuohen' | 'chuanyin', cardIds: number[]): void;
  /** 尖叫（苗条）：收回扣置牌到手中（缺省全部；不消耗次数） */
  takeHeldBack(cardIds?: number[]): void;
  /** 尖叫（苗条）：查看自己的扣置牌 */
  heldGroups(): HeldGroup[];
  /** 共舞（秋小姐）：查看任意玩家的扣置牌（范文/尖叫鸡；饼不在扣置表里） */
  heldGroupsOf(playerId: string): HeldGroup[];
  /** 共舞（秋小姐）：把某玩家的扣置牌全部收回手牌，返回收回的牌（供均分池使用） */
  takeHeldBackOf(playerId: string): Card[];
  /** 尖叫（苗条）：把指定扣置牌发给玩家（范文/尖叫鸡触发：打出者摸回） */
  giveHeldTo(playerId: string, cardIds: number[]): void;
  /** 障目（辛歼）门控：非锁定指向性技能锁定辛歼时，由技能在目标确定后、生效前调用。
   *  cont = 猜中并摸牌后经引擎续跑的技能效果（闭包捕获目标与答案）。返回 null = 无需门控（照常执行）；
   *  返回 HookResult = 挂起猜牌/摸牌询问（{ok:true}）或本回合封锁（{ok:false}）——调用方直接返回该结果。 */
  zhangMuCheck(
    casterId: string,
    targetId: string | null,
    skillId: string,
    cont: () => HookResult | void
  ): HookResult | null;
  /** 辛歼（神秘）：独立牌堆剩余张数 */
  privateDeckCount(): number;
  /** 辛歼（神秘）：独立弃牌堆张数 */
  privateDiscardCount(): number;
  /** 眠龙（修普诺斯）：该玩家是否处于睡眠（不能出牌/响应、不能被技能指定） */
  isAsleep(playerId: string): boolean;
  /** 眠龙（修普诺斯）：设置睡眠状态 */
  setAsleep(playerId: string, asleep: boolean): void;
  /** 眠龙（修普诺斯）：某玩家的睡眠之家（明置、至多 6 张、不算手牌） */
  sleepHouseOf(playerId: string): readonly Card[];
  /** 眠龙（修普诺斯）：从牌堆摸 n 张明置进睡眠之家（满 6 张不再加），返回实际放入的牌 */
  sleepAdd(playerId: string, n?: number): Card[];
  /** 眠龙（修普诺斯）：把睡眠之家里的指定牌收回手牌 */
  sleepTake(playerId: string, cardIds: number[]): void;
  /** 眠龙（修普诺斯）：清空睡眠之家（全部进弃牌堆） */
  sleepClear(playerId: string): void;
  /** 不合时宜（修普诺斯）：直接宣布某玩家获胜（摸到王直接获胜） */
  forceWin(playerId: string): void;
  /** 星枢（嘟嘟可）：开局把 n 张随机牌放进星枢（私有暗置区，不进公共弃牌堆、牌面不进快照） */
  starPivotInit(playerId: string, n: number): Card[];
  /** 星枢（嘟嘟可）：张数（公开信息） */
  starPivotCount(playerId: string): number;
  /** 星枢（嘟嘟可）：查看自己的星枢（index 0 = 顶；其他人一律拿不到牌面） */
  starPivotOf(playerId: string): readonly Card[];
  /** 星枢（嘟嘟可）：把牌放进星枢（至多 12 张，超出部分拒绝，返回实际放入的牌） */
  starPivotAdd(playerId: string, cards: Card[]): Card[];
  /** 星枢（嘟嘟可）：从星枢顶摸 n 张进手牌（不够就全拿走） */
  starPivotTake(playerId: string, n: number): Card[];
  /** 星枢（嘟嘟可）：从星枢顶翻 n 张进弃牌堆（不够就全拿走），返回翻出的牌 */
  starPivotDiscardTop(playerId: string, n: number): Card[];
  /** 星枢（嘟嘟可）：按给定顺序重排（牌面只有本人看得到，用于开局排序） */
  starPivotReorder(playerId: string, cardIds: number[]): void;
  /** 星枢（嘟嘟可）：该玩家是否已失去所有技能（星枢被摸空/翻空后） */
  skillsLost(playerId: string): boolean;
  /** 私看牌堆顶（嘟嘟可【织命】(1)）：取下 n 张只给本人看（不广播、不进手牌） */
  peekDeckTop(playerId: string, n: number): Card[];
  /** 私看结算：留下 takenIds 的牌（返回给调用方），其余按原顺序放回牌堆顶 */
  peekDeckFinish(playerId: string, takenIds: number[]): Card[];
  /** 把指定牌放回牌堆顶（私看后不要了） */
  peekDeckReturn(playerId: string, cards: Card[]): void;
  /** 谋·圣帕特里克【无名】：结算私看牌——topToBottomIds 按序放回牌堆顶（index 0 最先摸到），discardIds 进弃牌堆 */
  peekDeckFinishOrdered(playerId: string, topToBottomIds: number[], discardIds?: number[]): void;
  /** 谋·雪灾天使【巨石】：把私有暂存牌翻开公开展示并直接进弃牌堆 */
  revealPeekedToDiscard(playerId: string, purpose: string): Card[];
  /** 淘汰指定玩家（如谋·雪灾【巨石】猜中花色后淘汰出牌者） */
  eliminatePlayer(targetId: string, reason: string): void;
  /** 房导【传道】/【表彰】：设置指定玩家为房导的学员或荣誉学员 */
  setDirectorStudent(targetId: string, opts: { shouYe: boolean; honorary: boolean }): void;
  /** 房导【表彰】：清除当前房导名下学员（keepHonorary=true 时保留荣誉学员） */
  clearDirectorStudents(directorId: string, opts?: { keepHonorary?: boolean }): void;
  /** 查询当前房导名下的学员列表 */
  directorStudentsOf(directorId: string): { targetId: string; honorary: boolean; shouYe: boolean }[];
  /** 房导【猿啼】：令玩家失去所有技能（广播 player:skillsLost 并清理附带状态） */
  loseAllSkills(playerId: string, reason?: string, origin?: SkillOriginMeta): void;
  /** 房导【解惑】：两名玩家按指定牌 id 等量原子互换手牌 */
  exchangeCards(playerA: string, cardIdsA: number[], playerB: string, cardIdsB: number[]): void;
  /** 房导【解惑】：两名玩家各按引擎 seeded rng 随机抽取 count 张手牌互换 */
  exchangeRandomCards(playerA: string, playerB: string, count: number): void;
  /** 脚滑男【脚滑】：两名玩家互换全部手牌 */
  swapHands(playerA: string, playerB: string): void;
  /** 谋·企鹅【骚骚】：将指定牌从 fromId 手牌转移到 toId 手牌 */
  giveCardsTo(fromId: string, toId: string, cardIds: number[]): Card[];
  /** 脚滑男【务国】：设置/清除国务卿 */
  setSecretary(targetId: string | null): void;
  /** 脚滑男【务国】：查询当前国务卿 id */
  secretaryId(): string | null;
  /** 谋·儒艮【黑脸】：把指定红色判定牌（从 revealedPool 移除）与手中所有红牌随机均分给其他玩家 */
  distributeRedCardsRandomly(playerId: string, extraRevealedIds: number[]): { distributedCount: number; won: boolean };
  /** 谋·儒艮【黑脸】：跳过指定牌权拥有者本轮轮末摸牌 */
  suppressRoundDraw(playerId: string): void;
  /** 乐山【大佛】：覆盖本轮轮末摸牌张数（取代默认摸 1 张） */
  setRoundDrawCount(count: number): void;
  /** 支枢【微面】：按本玩家当前规则解析一手牌 */
  parseComboForSelf(cards: Card[]): Combo | null;
  /** 支枢【微面】：打出明牌并扣置暗牌 */
  playPivotWeiMian(mingCombo: Combo, anCombo: Combo): void;
  /** 纳什零世【记念】：令全场玩家失去技能持续 rounds 轮（不受任何技能影响） */
  setGlobalSkillsDisabled(rounds: number): void;
  /** 纳什零世【朽绩】/ 萧望【数略】/ 吉吉【了解】：弃置全部手牌并重摸 drawCount 张牌 */
  replaceAllHandWithDraw(playerId: string, drawCount: number, opts?: { recast?: boolean }): number;
  /** 纳什零世【朽绩】：令指定玩家随机弃置 1 张手牌 */
  discardRandomCard(playerId: string): Card | null;
  /** 萧望【谋算】：查询某玩家的活跃上家与下家 id */
  prevAndNextSeats(playerId: string): { prevId: string; nextId: string };
  /** 范文（兰登伯爵）：本回合其他玩家已打出且仍在桌面/桌旁/暂存弃牌中的牌（排除打牌直接进弃牌堆的角色） */
  roundOthersPlayedCards(excludePlayerId: string): Card[];
  /** 范文（兰登伯爵）：从桌面/桌旁/弃牌堆取出 targetCardId 进手牌，同时将手中 handCardId 置入弃牌暂存区 */
  replacePlayedCardWithHand(playerId: string, targetCardId: number, handCardId: number): Card | null;
  /** 插队（兰登伯爵）：将 playerId 永久移动至 afterPlayerId 之后 */
  moveSeatAfter(playerId: string, afterPlayerId: string): boolean;
  /** 进步（兰登伯爵）/ 敏感（走读王）/ 传音（走读雪灾）：标记某张手牌视作王（离手或清除后失效） */
  addWildCard(playerId: string, cardId: number): void;
  /** 移除指定手牌的「视作王」标记 */
  removeWildCard(playerId: string, cardId: number): void;
  /** 进步（兰登伯爵）：清除该玩家所有手牌的「视作王」标记 */
  clearWildCards(playerId: string): void;
  /** 【走读】查询某玩家本回合是否正处于走读状态 */
  isZouduActive(playerId: string): boolean;
  /** 【走读】查询某玩家走读详细状态 */
  zouduInfoOf(playerId: string): {
    active: boolean;
    roundsLeft: number;
    permanent: boolean;
    pendingRounds: number;
    pendingPermanent: boolean;
  } | null;
  /** 【走读】令某玩家进入走读状态（默认下回合生效，immediate=true 立即生效；已在走读中再次设置 rounds 会刷新） */
  enterZoudu(playerId: string, opts: { rounds?: number; permanent?: boolean; immediate?: boolean }): void;
  /** 【走读】令某玩家在本回合结束后退出走读状态（如走读雪灾【追思】有人成功响应后） */
  exitZouduAfterRound(playerId: string): void;
  /** 【走读】立即解除某玩家的永久走读标记（如场上茕莜被淘汰时） */
  clearZouduPermanent(playerId: string): void;
  /** 走读柱【跋涉】：本手牌临时允许一次自接（响应自己打出的手牌），用完或新出牌清除 */
  enableTempSelfFollow(playerId: string, prompt?: string): void;
  /** 走读无名【只身】：本回合依照常规规则打出响应牌的总次数（不含起牌领出、不含展示与技能出牌） */
  roundNormalResponseCount(): number;
  /** 谋·小花【鬼才】：本回合一切接牌响应的总次数（不含起牌领出，含正常接牌、技能接牌与吃饼） */
  roundTotalResponseCount(): number;
  /** 老虎【司洁】：本回合内场上是否出现过非规则接牌（2/倒序 3 与常规炸弹属于规则接牌，不计入） */
  roundHadNonStandardResponse(): boolean;
  /** 老虎【司洁】：本回合内场上是否有角色因技能摸牌（不含发牌、常规摸牌阶段与纯重铸；含【值日】代摸） */
  roundHadSkillDraw(): boolean;
  /** 走读无名【只身】：设置/清除某玩家每次出牌的最少总张数限制（0 = 无限制） */
  setMinPlayCards(playerId: string, min: number): void;
  /** 走读无名【无名】：用实体手牌 + count 个虚拟王牌（离桌消散保 162 守恒）组合打出；校验通过后先执行 onBeforeCommit 再提交出牌 */
  playWithVirtualWilds(
    realCardIds: number[],
    virtualWildCount: number,
    onBeforeCommit?: () => void
  ): { ok: true } | { ok: false; reason: string };
  /** 摸 n 张牌并返回摸到的具体牌（若被【值日】延迟拦截则可通过 onDrawn 在原摸牌兑现时回调） */
  drawAndReturn(playerId: string, n: number, opts?: { onDrawn?: (cards: Card[]) => void }): Card[];
  /** 双方各随机抽取对方 1 张手牌交换 */
  randomSwapOneCard(p1: string, p2: string): { fromP1: Card; fromP2: Card } | null;
  /** 两面（屿昕）：叠加复制一名老师角色的技能 rounds 轮（共享原老师的 roleState） */
  copyTeacherSkills(sourcePlayerId: string, rounds: number): boolean;
  /** 两面（屿昕）：封锁一名学生角色的技能 rounds 轮 */
  sealStudentSkills(targetPlayerId: string, rounds: number): boolean;
  /** 必胜（屿昕）：开启 rounds 轮无视接牌顺位与无限延续两面 */
  activateBiSheng(rounds: number): void;
  /** 必胜（屿昕）：查询剩余轮数 */
  biShengRoundsOf(playerId: string): number;
  /** 两面（屿昕）：查询某玩家当前复制的老师技能列表 */
  copiedRolesOf(playerId: string): { sourcePlayerId: string; roleId: string; roundsLeft: number }[];
  /** 灼痕（裸阳）：扣置 1 张手牌（算手牌） */
  holdZhuoHenCard(cardId: number): Card | null;
  /** 灼痕（裸阳）：从当前桌面抽取 1 张实体牌收入「灼」标记区（不影响桌面判定与归属） */
  takeTableCardAsZhuoMark(cardId: number): Card | null;
  /** 炽白（裸阳）：弃置 count 张「灼」标记牌回弃牌堆 */
  discardZhuoMarks(count: number): Card[];
  /** 灼痕（裸阳）：查询某玩家的「灼」标记牌 */
  zhuoMarksOf(playerId: string): readonly Card[];
  /** 信徒（莺酱）：在宿主上家召唤一个信徒座位（不计入真实人数/记分，永不获胜） */
  summonBeliever(opts: { hostId: string; kind: 'native' | 'parasitic'; initialCards: number; minHand?: number }): string | null;
  /** 信徒（莺酱）：判断指定座位是否为信徒 */
  isBeliever(playerId: string): boolean;
  /** 信徒（莺酱）：返回信徒所属的莺酱 playerId；非信徒返回 null */
  believerOwnerOf(playerId: string): string | null;
  /** 信徒（莺酱）：返回指定莺酱当前在场的全部信徒 id（原生 + 寄生） */
  believersOf(ownerId: string): string[];
  /** 信徒（莺酱）：判断某宿主当前是否已有寄生信徒 */
  hasParasiticBeliever(hostId: string): boolean;
  /** 炽白（裸阳）：永久授予 8 选 1 技能之一 */
  grantSkill(skillKey: GrantedSkillKey): boolean;
  /** 炽白（裸阳）：查询某玩家已获得的授予技能 key 列表 */
  grantedSkillsOf(playerId: string): GrantedSkillKey[];
  /** 统一查询合法目标列表（自动过滤淘汰/石化/睡眠/罚站/血压/淑瑶/受业等保护；自选目标不受「他方限制」约束） */
  eligibleTargets(casterId: string, opts?: TargetQueryOpts): string[];
  /** 统一校验单个目标是否可被指定（选人/单点指向技能用） */
  canTarget(casterId: string, targetId: string, opts?: TargetQueryOpts): boolean;
  /**
   * 统一校验施法者的技能效果能否作用于目标（被动触发对单人 & 全场 AOE 通用）：
   * - 离场层（淘汰/石化）：永远不可作用；
   * - 自己对自己（targetId === casterId）：需显式 includeSelf: true，不受他方免疫/定向禁技拦截；
   * - 他人对目标（默认，ignoreProtection 可跳过）：校验效果免疫（血压）、定向禁技（淑瑶→茕莜/受业学员→房导）、
   *   及不可被他人技能影响（眠龙睡眠/见习罚站/淑瑶庇护）。
   */
  canSkillAffect(
    casterId: string,
    targetId: string,
    opts?: { includeSelf?: boolean; ignoreProtection?: boolean }
  ): boolean;
  /** 玉律（神女）：某玩家当前是否处于「牌无花色（含对其发动的判定牌）」生效态 */
  isSuitless(playerId: string): boolean;
  /** 金科（神女）：将手中 1 张 2 当作非王任意单牌（3~2）打出，豁免留 2 且不触发雪灾判定 */
  playJinKeSingle(cardId: number, declaredRank: Rank): { ok: true } | { ok: false; reason: string };
  /** 金玉良言（神女）：收回当前桌面刚打出的实体牌回手牌，桌面保留虚拟残影供后续继续接牌（严格 162/216 牌守恒） */
  reclaimPlayedCards(playerId: string, label?: string): Card[];
  /** 查询某玩家的空手口径总牌数（实体手牌 + 算手牌的扣置牌） */
  handHeldTotal(playerId: string): number;
  /** 德育（狄唙）：在目标面前挂一张虚拟贴牌标记（实体牌仍留在 ownerId 手牌内，离手自动清除） */
  setDeYuMark(ownerId: string, targetId: string, cardId: number): boolean;
  /** 德育（狄唙）：查询当前有效的虚拟贴牌标记（若实体牌已离手或任一方淘汰会自动清理并返回 null） */
  getDeYuMark(ownerId: string): { targetId: string; cardId: number; card: Card } | null;
  /** 德育（狄唙）：主动收回/清除虚拟贴牌标记（实体牌本身就在手牌内不动） */
  clearDeYuMark(ownerId: string): boolean;
  /** 嘉宾（狄唙）：当前是否存在可回溯的回合初时间快照 */
  canRewindRound(): boolean;
  /** 拙算 / 自疑（耿子）：某玩家当前手牌数是否为全场最多（并列最多也算，按真实手牌含扣置口径） */
  isMaxHand(playerId: string): boolean;
  /** 拙算（耿子）：某玩家当前是否处于本回合首次斗地主出牌规则生效态 */
  isGengZiDdzActive(playerId: string): boolean;
  /** 自疑（耿子）：某玩家对当前桌面牌是否存在任意合法响应（含当前可用的斗地主规则） */
  hasLegalResponse(playerId: string): boolean;
  /** 阴阳（老刘）：全局【阴阳】是否生效（所有非无花色牌坍缩为 2 花色：阳=红 / 阴=黑） */
  isYinYangActive(): boolean;
  /** 怪气（老刘）：本回合截至目前已打出含阴阳属性牌的状态（不含判定牌与无花色牌） */
  roundYinYangState(): 'none' | 'pureYang' | 'pureYin' | 'mixed';
  /** 查询某玩家下一轮是否处于待生效诅咒禁出态（红楼梦/休学，血压保护者豁免） */
  isPendingBanNextRound(playerId: string): boolean;
  /** 通用技能次数追踪器门面（按角色实例绑定） */
  usage: SkillUsageFacade;
}

export type GrantedSkillKey =
  | 'zhong-zhu'
  | 'kuang-fei'
  | 'wu-ming'
  | 'guan-gu'
  | 'yin-ni'
  | 'jiang-ti'
  | 'zan-xin'
  | 'duan-zhuang';

/** 尖叫（苗条）扣置组 / 灼痕（裸阳）扣置组 / 传音（走读雪灾）扣置组 */
export interface HeldGroup {
  kind: 'fanwen' | 'jianjiaoji' | 'zhuohen' | 'chuanyin';
  cards: Card[];
}

export interface HookContext<S = unknown> {
  game: EngineFacade;
  self: PlayerView;
  /** 角色私有状态（setup 返回值，JSON 安全，随快照同步） */
  state: S;
  rng: Rng;
  /** 询问答案（仅 resolveAsk 重跑提问钩子时存在） */
  answer?: AskAnswer;
  /** 同步投票结果（仅 ballot 询问全员交卷后重跑提问钩子时存在：playerId -> 选项） */
  votes?: Record<string, string>;
  /** 干跑（起牌死锁守卫模拟）：announce 不发声、modify 不生效 */
  dryRun?: boolean;
}

export interface RoleSetupContext {
  game: EngineFacade;
  self: PlayerView;
  rng: Rng;
}

export interface RoleHooks {
  /** 发牌时（可 extraDealCards） */
  onDeal?(ctx: HookContext): HookResult | void;
  /** 一轮开始、任何人还没出牌时（起牌者已定、摸牌已完成）。可返回 ask 挂起（嘟嘟可织命①控牌堆顶） */
  onRoundStart?(ctx: HookContext): HookResult | void;
  /** 轮到出牌 */
  onTurnStart?(ctx: HookContext): HookResult | void;
  /** 出牌校验：在引擎基础规则校验之后运行；allowAnyway 放行、ok:false 否决（技能优先） */
  beforePlay?(ctx: HookContext, proposed: { combo: Combo; table: Combo | null }): HookResult | void;
  /** 出牌后 */
  afterPlay?(ctx: HookContext, played: Combo): HookResult | void;
  /** 出牌提交后、获胜判定前（驱逐类技能优先于获胜，如巨石）。可返回 ask 挂起 */
  onPlayInterrupt?(ctx: HookContext, played: Combo): HookResult | void;
  /** 过牌 */
  onPass?(ctx: HookContext): HookResult | void;
  /** 摸牌（n 为本次摸牌数） */
  onDraw?(ctx: HookContext, n: number): HookResult | void;
  /** 一轮结束（lastPlayerId 为最后出牌者）。可返回 ask 挂起（黑脸/观股） */
  onRoundEnd?(ctx: HookContext, lastPlayerId: string): HookResult | void;
  /** 游戏结束/记分 */
  onGameEnd?(ctx: HookContext, winnerId: string): HookResult | void;
  /** 主动技动作（game:useSkill 触发，如茄汤/骚骚）。可返回 ask 做多阶段交互 */
  onSkillAction?(ctx: HookContext, req: SkillActionRequest): HookResult | void;
  /** 即将被淘汰（手牌超限/技能淘汰）：返回 {ok:false} 可阻止淘汰（不合时宜）。
   *  只会执行「被淘汰者自己」的钩子；不要在这里返回 ask */
  onEliminate?(ctx: HookContext, info: { playerId: string; reason: string }): HookResult | void;
  /** 迷雾禁令牌置入后（德育·常侍【迷雾】弃置非王牌后触发，供澜【猜想】当场替换撤回）。可返回 ask 挂起 */
  onFogPlaced?(ctx: HookContext, fogCard: Card): HookResult | void;
  /** 房导【猿啼】：房导的学员替其响应出牌并结业（或荣誉学员替打）时通知房导本人 */
  onDirectorStudentPlay?(
    ctx: HookContext,
    info: { studentId: string; nonSequential: boolean; honorary: boolean }
  ): HookResult | void;
  /** 脚滑男【务国】：对局进行中任意玩家从牌堆摸牌后通知（不含发牌期） */
  onAnyDraw?(ctx: HookContext, info: { playerId: string; count: number }): HookResult | void;
  /** 谋·儒艮【黑脸】：手牌张数从 ≤10 跨过 >10 时触发（动作收尾挂起） */
  onHandCrossTen?(ctx: HookContext, info: { prevCount: number; curCount: number }): HookResult | void;
  /** 纳什零世【朽绩】：手牌张数超过 7 张（≥8）时自动触发 */
  onHandOverSeven?(ctx: HookContext): HookResult | void;
  /** 小花【辩才】：手牌数发生变化时触发（动作收尾挂起，支持返回 ask） */
  onHandCountChanged?(ctx: HookContext, info: { prevCount: number; curCount: number }): HookResult | void;
}

export const HOOK_NAMES = [
  'onDeal',
  'onRoundStart',
  'onTurnStart',
  'beforePlay',
  'afterPlay',
  'onPlayInterrupt',
  'onPass',
  'onDraw',
  'onRoundEnd',
  'onGameEnd',
  'onSkillAction',
  'onEliminate',
  'onFogPlaced',
  'onDirectorStudentPlay',
  'onAnyDraw',
  'onHandCrossTen',
  'onHandOverSeven',
  'onHandCountChanged',
] as const;

/** 单个技能（一名角色可有 1-4 个；陈正为四技能角色） */
export interface SkillDef {
  /** kebab-case 唯一 id（announce/skill:triggered 用） */
  id: string;
  name: string;
  description: string;
  /** 标准化触发时机声明 */
  timing?: SkillTiming | SkillTiming[];
  /** 标准化次数限制声明（由底层 SkillUsageTracker 自动校验与重置） */
  limit?: SkillUsageLimit;
  /** 锁定技（前端徽标显示） */
  locked?: boolean;
  /** 剩余次数（2026-10-07 用户反馈）：被动技（无按钮）在「我的技能」chip 上直接标——
   *  null = 不显示；0 = 灰显禁用；n>0 = 「（剩 n）」。与 SkillActionDef.remaining 同语义 */
  remaining?: (state: unknown, playerCount: number) => number | null;
}

export interface RoleDef {
  /** kebab-case 唯一 id */
  id: string;
  /** 席位顺序（选角列表展示排序：1 = 首席…8 = 末席）；缺省排在已编号角色之后 */
  seatOrder?: number;
  name: string;
  /** 暂未实装占位标志（前端选将台与详情卡显式标注「暂未实装」，随机选将与 BP 人机默认跳过） */
  unimplemented?: boolean;
  /** 纳什零世【记念】：onRoundStart 不受其他技能封禁影响 */
  bypassSkillDisableOnRoundStart?: boolean;
  /** 技能列表（1-2 个） */
  skills: SkillDef[];
  /** 同一房间最多几人选（默认 1） */
  maxPerRoom?: number;
  /** 钩子执行优先级（大者先执行，同优先级按座位序） */
  priority?: number;
  hooks?: Partial<RoleHooks>;
  /**
   * 亡语钩子（2026-10-05 用户定稿）：出牌者打完最后一张牌后（出完即胜判定前）仍可触发的钩子。
   * 只有标注在这里的钩子能在那时运行（有机会加牌/淘汰阻止获胜）；未标注的技能
   * 在打完牌的那一刻游戏就结束了——非亡语技能不在打完牌后触发。
   */
  deathrattleHooks?: (keyof RoleHooks)[];
  setup?(ctx: RoleSetupContext): unknown;
  /** 客户端技能按钮（通用渲染） */
  skillActions?: SkillActionDef[];
  /** 可插队响应（无名）——引擎提供插队机制，角色只挂标志 */
  canCutIn?: boolean;
  /** 自由插队响应（古董【跪】）：每回合限一次，无需同花色即可抢先接牌（放弃不消耗） */
  canFreeCutIn?: boolean;
  /** 固定初始手牌张数（古董【滚出去】固定 8 张，不分先后手） */
  initialHandCount?: number;
  /** 初始手牌张数偏移（钢蛋【射术】固定 X + 2 张，X 为初始游戏人数，不分先后手） */
  initialHandPlus?: number;
  /** 初始手牌张数倍率（大祖【阻滞】/小祖【阻止】固定 2X 张，X 为初始游戏人数，不分先后手，上限仍按默认 20） */
  initialHandMult?: number;
  /** 射术（钢蛋，锁定技）：响应时只能打出与桌面牌型、张数、点数完全一致的手牌（不要求花色，王可补缺） */
  exactMatchResponse?: boolean;
  /** 无问（德育·常侍）：顺子视作均数大小（精确小数，按牌序 3..14）且同张数的炸弹 */
  straightAsBomb?: boolean;
  /** 出牌后可立刻压自己打出的牌，可连压到放弃/压不了（修勾狂吠）——引擎提供机制，角色只挂标志 */
  canSelfFollow?: boolean;
  /** 每次出牌（含插队，按物理出牌者）切换一次牌序正↔倒（海棠洄游）；每轮开始恢复正序 */
  flipsOrderOnPlay?: boolean;
  /** 单王可单独打出（橐驼诅咒）：点数视作无穷（正序压一切单张含 2、倒序同样压一切单张含 3），只有炸弹能压 */
  soloJoker?: boolean;
  /** 响应时可翻面一张上次打出的牌并接牌（轴承端庄）——引擎提供机制，角色只挂标志（客户端出翻面按钮） */
  canFlipResponse?: boolean;
  /**
   * 亢奋（惰戈）：点数和 ≥20 的手牌在打出那一刻归属改写为自己——锁定技无需询问，引擎在提交时自动改写。
   * 点数和 = 牌面点数（2 记 2、A 记 1、J=11、Q=12、K=13），王按所当点数，单王/对王视为无穷（必触发）。
   * 适用于一切打出（含插队/狂吠/翻面接/茄汤强制）；不触发实际出牌者的技能（含海棠洄游切换），
   * 接牌轮转从自己下家继续（原出牌者不跳过、仍可接），巨石/地坛等判定对自己生效，
   * 轮末无人再接则自己获得牌权，打完手牌仍按实际出牌者获胜；自己淘汰后失效。
   */
  exciteOnPlay?: boolean;
  /**
   * 两倍（玊）：初始手牌、手牌上限、所有从牌堆的摸牌数量均为正常数量的两倍——
   * 初始手牌 = 发牌张数 ×2（先手 6×2=12、其余 5×2=10）；手牌上限 20×2=40（超出照常淘汰）；
   * 轮末补摸/插队受害者 X/无名加牌 X/旺旺 3/回味 n/隐匿重铸等一切经 drawCards 的摸牌 ×2；
   * 拿回特定牌（takeRevealed 判定牌摸回）与别人给牌（giveRevealed 展示区拿牌）不翻倍。
   */
  doubleSupply?: boolean;
  /**
   * 呕哑（玊）：轮到自己接牌时，可打出包含桌面那一手牌全部实际点数的任意合法牌型，
   * 无视管牌规则（判定见 combos.ouYaCovers；单王/对王桌面无实际点数不可发动）。
   * 引擎在 playCards 校验层放行，其余流程（获胜/判定/插队）照常。
   */
  ouYa?: boolean;
  /**
   * 吐饼（兰登·费夫 R.F，引擎级机制 + 三段询问，无需角色钩子）：
   * ①吃饼 = 特殊响应、不算出牌（2026-10-05 用户定稿措辞）——每次有人打出牌后（物理出牌者 ≠ 自己，
   *   含插队/狂吠连压每一手/翻面接等一切打出；归属改写不改物理出牌者），若手中有「恰好接上」的牌
   *   （combos.isExactFollow：点数恰好差一级，正序 +1/倒序 −1；2 压 A、倒序 A 响应 2 算恰好；
   *   2 压其他牌/炸弹张数更多/单王/对王/首席 Q 压一切类打出不算；王按所当点数），
   *   最先询问（先于狂吠/插队），每手限问一次、弃权/超时放弃本手、无次数上限。
   *   同意后三段：自选一组恰好牌公开亮出（牌留手中）→ 从牌堆摸 N 张（N = 桌面那手牌张数，
   *   超上限照常淘汰）→ 自选手中 N 张倒置成饼（公开张数、对包括自己所有人只露牌背、
   *   永久留桌，任何技能不可拿回/弃置）。饼数 ≥ 手牌数 → 立即获胜（别人打光手牌先胜）。
   *   桌面归属不变；轮末无人再接则自己获得起牌权（有人接上则正常更迭）；
   *   吃过饼后同一手轮到自己不能再过（只能打 2/炸弹，没有则自动过）。
   * ②无牌权限制：响应他人时只能直接打 2（正序单2/对2、倒序镜像单3/对3）或炸弹，
   *   其余恰好接上的牌只能靠吃饼；有牌权（领出/轮末得权）出任何牌不受限。
   * ③阿色抽你限制适用（算响应）、红楼梦禁出期间不可吃、起牌（无桌面）不可吃。
   */
  pancake?: boolean;
  /**
   * 贪婪（阿摩，锁定技无需询问）：
   * ①初始手牌 = 2×全场人数张（X = 全场人数含自己；先手/后手同，不沿用「先手多 1」），
   *   在 start 发牌处直接按 2X 发。
   * ②手牌上限 30（超出照常淘汰）。
   * ③每次普通主动出牌后摸 1 张（从牌堆，牌堆空走弃牌洗回）：出完最后一张先判获胜不摸；
   *   再问补打（playSideCard）不算；被惰戈亢奋归属改写（tableOwnerId ≠ 自己）不算——
   *   那手牌视作惰戈打出（2026-10-05 用户确认）。
   */
  greedy?: boolean;
  /**
   * 耀武（阿摩，锁定技无需询问）：手牌覆盖 A~K 全部 13 个点数（3..15，含 2）→ 立即获胜
   * （combos.yaoWuCovers：每张王补一个缺的点数，王视作任意点数仅用于此判定）。
   * 每次手牌变化后立即判定：发牌后（start 里 phase 置 playing 后统一判）、一切 rawDraw 摸牌后、
   * 拿回/收下展示牌后（moveRevealedToHand）、别人给牌后（facade giveTo，如骚骚换牌）；
   * 满足即 finishGame（2026-10-05 用户确认：任何时刻满足立即获胜，含发牌时）。
   */
  yaoWu?: boolean;
  /**
   * 血压（硝烟，锁定技）：手牌 ≥8 时「其余人的技能不能对你生效」——引擎守卫：
   * ①技能目标选择（suspend 的 targetCandidates）自动过滤保护者；
   * ②禁打（诅咒/罚站）对保护者无效（动态：摸到 ≥8 立即解除禁打）；
   * ③亢奋归属改写、无名加牌等引擎内自动锁定不生效；
   * ④其余角色钩子（旺旺/回味/巨石/答疑改判/五连鞭/压腿/尖叫发牌等）用 facade bpProtected 自查目标。
   * 增益类技能同样被挡（2026-10-06 用户确认「全挡」）。
   */
  bloodPressure?: boolean;
  /**
   * 神秘（辛歼，锁定技，2026-10-06 用户定稿）：
   * ①独立牌堆——游戏开始时获得额外 54 张（一整副：3..2 各 4 + 大小王，id 独立于公共三副）作为其专属牌堆，
   *   他的摸牌一律从独立牌堆摸；他的弃牌（打出/技能弃置/淘汰清空等一切含他牌面 id 的弃置）进独立弃牌堆；
   *   独立牌堆摸空时独立弃牌堆洗回继续自己用（不参与公共洗回，公共洗回也不含他的牌）；
   *   两堆都空则无牌可摸。独立牌堆/弃牌堆张数只对他自己可见。
   * ②初始手牌数自选——开局发牌时询问（先手 5-7、其他 4-6；超时取正常张数 6/5）；
   *   handsOverride 测试模式跳过询问。
   * ③摸牌阶段自选——轮末他获得牌权时询问摸 1 或 2 张（超时默认 1）；
   *   技能导致的摸牌（旺旺/无名加牌等）不在其列，照常张数。
   * ④手牌数不可探查——快照对其他玩家隐藏他的手牌数（客户端显示 ??）。
   * ⑤留 2 豁免——可以以单 2/对 2（倒序单 3/对 3）打完手牌（含代打/翻面接等一切打出路径）。
   */
  mystic?: boolean;
  /**
   * 障目（辛歼，非锁定被动）：当别人的非锁定指向性技能锁定他时（目标确定后、生效前，引擎门控），
   * 施放者须猜他的手牌数（1-20；超时算猜错）：
   * 猜错 → 此次技能失效、不消耗次数、本回合不能再对其他人发动该技能（对辛歼重试可再猜）；
   * 猜中 → 技能照常生效且辛歼自选摸 1-3 张（超时默认 1）。
   * 血压守卫：施放者受高血压保护（手牌 ≥8 的硝烟）时障目不触发。
   * 门控由引擎提供（facade zhangMuCheck），各非锁定指向性技能在目标确定后调用。
   */
  zhangMu?: boolean;
  /**
   * 自信（星劫，锁定技）：手牌始终明牌——引擎快照对所有人下发其真实手牌
   * （2026-12-07 用户定稿：25-35.txt「你的手牌始终为明牌」）。
   */
  publicHand?: boolean;
  /**
   * 视作王（党委【闪击】）：这些点数的牌在她手里既能当普通牌、也能当王补牌
   * （2026-12-07 用户定稿「可自由选择」）。引擎对这类玩家做双解释解析：先按普通牌型解析，
   * 不合法/压不过时再按「这些牌是王」解析一次（见 engine.parseForPlayer / playableOf）。
   */
  wildRanks?: Rank[];
  /**
   * 暂信（巨渊）：可以在出牌时**盖下其中一张**并声明其点数，其余人同时选择质疑/暂信。
   * 引擎侧实现：playCards 的 declared 参数 + 同步投票（ballot），详见 engine.beginDeclareBallot。
   */
  declaration?: { minRank: number; maxRank: number };
  /**
   * 巨能柱（界·柱神）：对方出牌张数 ≥2 时，可分别响应每一张牌（逐张差 0 或 1；非标准牌型以 gap 上桌）。
   */
  elmySplitResponse?: boolean;
  /**
   * 如痴（呓述者）：一轮内累计出牌次数达到当前存活人数 X 时，本轮立即结束且牌权归最后出牌者。
   */
  ruChi?: boolean;
  /**
   * 苗条：面对桌面牌有合法接牌时必须打出，不能过牌跳过。
   */
  mustFollowIfAble?: boolean;
  /**
   * 猜想锁定技（澜）：打出的牌视作直接进入弃牌堆，不进入【范文】等可替换暂存池。
   */
  playedCardsEnterDiscard?: boolean;
  /**
   * 持恒技（裸阳【灼痕】）：免疫个人失技/滚出去/两面封技（但不免疫纳什零世【记念】全局封技）。
   */
  persistentHooks?: (keyof RoleHooks)[];
  /**
   * 敲墙（中哥，锁定技）：没有手牌上限（checkHandLimit 直接豁免，客户端上限显示 ∞）。
   */
  noHandLimit?: boolean;
  /**
   * 敲墙（中哥，锁定技）：对局进行中（不含开局发牌）每次从牌堆摸牌的数量始终为当前存活人数（activeCount）。
   */
  fixedDrawToPlayerCount?: boolean;
  /**
   * AH！NO（弥诺陶洛斯之勇：暗影之使 / 神阿毛，锁定技）：
   * 失去正常游戏规则，采用 UNO 单牌规则、起牌翻起始牌、单牌过牌摸 1 / 非单牌免摸、
   * 自己打出的牌全员过回到自己时持续无限续摸、手牌 >15 觉醒【乱战】、恰好 20 张获普通接牌规则。
   */
  unoRules?: boolean;
  /**
   * 博识（谋·小花，锁定技）：只能响应单牌（起牌不限，响应非单牌连炸弹也不能接）；
   * 响应单牌时可用 2~3 张点数和 mod 13 恰好等于「恰好大一级」目标点数的手牌代替单牌打出（A=1..K=13，王=14）。
   */
  mouXiaoHuaBoShi?: boolean;
  /**
   * 辩才（谋·小花）：除摸牌阶段与开局发牌外需要摸牌时，可改私看摸 5 张并连续剔除可组成 24 点的子集，
   * 剔除部分可选交还令其摸牌的来源玩家（否则弃置），剩余收入手牌再判上限。
   */
  mouXiaoHuaBianCai?: boolean;
  /**
   * 值日（老虎）：每回合限一次，当其他角色即将因技能额外摸牌时（不含发牌、轮末常规摸牌与重铸），
   * 可代替其摸等量的牌，随后可选手中非数量最多的一种花色全部交给该角色（手牌均为同一花色时不可交牌）。
   */
  tigerZhiRi?: boolean;
  /**
   * 玉律（神女，锁定技）：你的牌无花色与颜色（包括对你发动的判定牌）；牌交给他人后恢复正常花色。
   */
  suitless?: boolean;
  /**
   * 现充（狄唙）：可以用单牌接对子（正序大一级或单 2，倒序小一级或单 3，不含对王）。
   */
  singleBeatsPair?: boolean;
  /**
   * 拙算（耿子）：自定义常驻手牌上限（如 30 张）。
   */
  handLimit?: number;
  /**
   * 拙算（耿子）：先手 / 非先手自定义初始手牌张数（如先手 20、非先手 17）。
   */
  initialHandFirst?: number;
  initialHandOther?: number;
  /**
   * 拙算（耿子，锁定技）：手牌为全场最多（含并列）时，每回合第一次出牌采用完整斗地主出牌规则（王不当百搭、4 张起炸、豁免留 2），且获牌权摸 2 张。
   */
  gengZiDdz?: boolean;
  /**
   * 阴阳（老刘，锁定技）：场上存活且未石化/失技时，全局所有牌的花色坍缩为 2 种：阳（红：♥♦大王）与阴（黑：♠♣小王）；神女【玉律】优先。
   */
  yinYang?: boolean;
}

export type RoleRegistry = Map<string, RoleDef>;
