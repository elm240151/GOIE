import type { RoleDef, RoleHooks } from './types';

/** 标准化技能询问限时分级（ms）——按触发频率与决策复杂度拉大区分度 */
export const ASK_TIMEOUT = {
  /** 极速抢先插队（cutIn：必胜 / 跪 / 无名插队） */
  INSTANT: 3500,
  /** 高频他人出牌即时打断（密贱 / 圆规 / 猜想 / 狂吠 / 吐饼前插确认 / 引吭 / 务国弃牌） */
  FLASH: 4500,
  /** 触发型被动确认 / 轮始轮末固定确认（confirm / 简单 2 选 1 / 单步 pickTarget） */
  QUICK: 6000,
  /** 常规决策（新默认：主动技 / 多选项 choice / suit / 盲抽 / 猜牌 / 投票 / 讲题代打） */
  NORMAL: 10000,
  /** 复杂多牌操作（distribute 多张分配 / 弃 3 张 / 多张倒置成饼 / 双方自选多张交换） */
  EXTENDED: 18000,
  /** 高计算量决策（萧望【谋算】凑点数和弃牌） */
  DEEP: 22000,
  /** 特殊不限时（嘟嘟可【星枢】开局排序） */
  UNLIMITED: 0,
} as const;

/** 标准化 6 类技能触发时机（不用 TS enum，遵循项目 strict 规范） */
export const SKILL_TIMING = {
  /** 游戏开始前（发牌/开局建区/先手初始选择） */
  GAME_START: 'GAME_START',
  /** 回合开始前（一轮整备摸牌前 / 个人出牌回合开始前） */
  TURN_START: 'TURN_START',
  /** 摸牌阶段（轮末补摸、摸牌替代、摸牌后监听） */
  DRAW_PHASE: 'DRAW_PHASE',
  /** 出牌阶段（出牌校验、出牌后、打断/亡语、过牌、回合内主动技） */
  PLAY_PHASE: 'PLAY_PHASE',
  /** 回合结束时（轮末收尾、未出牌结算、轮末牌权转移） */
  TURN_END: 'TURN_END',
  /** 随时可发动的主动技 / 跨阶段响应与全局状态监听 */
  ANYTIME: 'ANYTIME',
} as const;

export type SkillTiming = (typeof SKILL_TIMING)[keyof typeof SKILL_TIMING];

export const VALID_SKILL_TIMINGS: readonly SkillTiming[] = Object.values(SKILL_TIMING);

/** 标准化技能次数限制作用域 */
export const USAGE_SCOPE = {
  /** 每次轮到自己出牌限 N 次 */
  PER_TURN: 'PER_TURN',
  /** 每轮（从起牌到轮末）限 N 次 */
  PER_ROUND: 'PER_ROUND',
  /** 每局限定 N 次（支持固定数或按开局总人数计算） */
  PER_GAME: 'PER_GAME',
  /** 冷却轮数型（发动后跳过接下来 N 轮） */
  COOLDOWN_ROUNDS: 'COOLDOWN_ROUNDS',
  /** 无限次（显式声明） */
  UNLIMITED: 'UNLIMITED',
} as const;

export type UsageScope = (typeof USAGE_SCOPE)[keyof typeof USAGE_SCOPE];

export const VALID_USAGE_SCOPES: readonly UsageScope[] = Object.values(USAGE_SCOPE);

/** 现有 17 个钩子到 6 大标准触发时机的映射 */
export const HOOK_TO_TIMING: Record<keyof RoleHooks, SkillTiming> = {
  onDeal: SKILL_TIMING.GAME_START,
  onRoundStart: SKILL_TIMING.TURN_START,
  onTurnStart: SKILL_TIMING.TURN_START,
  onDraw: SKILL_TIMING.DRAW_PHASE,
  onAnyDraw: SKILL_TIMING.DRAW_PHASE,
  beforePlay: SKILL_TIMING.PLAY_PHASE,
  afterPlay: SKILL_TIMING.PLAY_PHASE,
  onPlayInterrupt: SKILL_TIMING.PLAY_PHASE,
  onPass: SKILL_TIMING.PLAY_PHASE,
  onSkillAction: SKILL_TIMING.PLAY_PHASE,
  onRoundEnd: SKILL_TIMING.TURN_END,
  onGameEnd: SKILL_TIMING.ANYTIME,
  onEliminate: SKILL_TIMING.ANYTIME,
  onFogPlaced: SKILL_TIMING.ANYTIME,
  onDirectorStudentPlay: SKILL_TIMING.ANYTIME,
  onHandCrossTen: SKILL_TIMING.ANYTIME,
  onHandOverSeven: SKILL_TIMING.ANYTIME,
  onHandCountChanged: SKILL_TIMING.ANYTIME,
};

/** 汇总角色全部技能（显式 timing、钩子、主动技、引擎级声明标志）对应的标准时机 */
export function inferRoleTimings(def: RoleDef): SkillTiming[] {
  const out = new Set<SkillTiming>();
  for (const s of def.skills ?? []) {
    if (!s.timing) continue;
    for (const t of Array.isArray(s.timing) ? s.timing : [s.timing]) out.add(t);
  }
  if (def.hooks) {
    for (const key of Object.keys(def.hooks) as (keyof RoleHooks)[]) {
      const mapped = HOOK_TO_TIMING[key];
      if (mapped) out.add(mapped);
    }
  }
  for (const a of def.skillActions ?? []) {
    out.add(a.anyTime ? SKILL_TIMING.ANYTIME : SKILL_TIMING.PLAY_PHASE);
  }
  if (def.initialHandCount !== undefined || def.greedy || def.doubleSupply || def.mystic) {
    out.add(SKILL_TIMING.GAME_START);
  }
  if (def.doubleSupply || def.mystic || def.tigerZhiRi) {
    out.add(SKILL_TIMING.DRAW_PHASE);
  }
  if (
    def.canCutIn ||
    def.canFreeCutIn ||
    def.canSelfFollow ||
    def.flipsOrderOnPlay ||
    def.soloJoker ||
    def.canFlipResponse ||
    def.exciteOnPlay ||
    def.ouYa ||
    def.pancake ||
    def.greedy ||
    def.wildRanks?.length ||
    def.declaration ||
    def.elmySplitResponse ||
    def.ruChi ||
    def.mustFollowIfAble ||
    def.playedCardsEnterDiscard ||
    def.straightAsBomb
  ) {
    out.add(SKILL_TIMING.PLAY_PHASE);
  }
  if (def.yaoWu || def.bloodPressure || def.zhangMu || def.publicHand || def.mystic || def.tigerZhiRi) {
    out.add(SKILL_TIMING.ANYTIME);
  }
  return [...out];
}

/** 技能次数限制声明规格（挂载于 SkillDef.limit） */
export interface SkillUsageLimit {
  scope: UsageScope;
  /** 最大次数（或冷却轮数）：固定整数或按开局总人数 playerCount 计算；UNLIMITED 时省略 */
  max?: number | ((playerCount: number) => number);
  /**
   * 扣次时机（防止放弃/牌堆空/障目猜错误扣）：
   * - 'confirm': 玩家确认发动且前置条件满足时扣次（默认）
   * - 'resolve': 技能实际产生效果后才扣次
   * - 'ask': 弹出询问即消耗（如再问「弃权即消耗」）
   */
  consumeOn?: 'confirm' | 'resolve' | 'ask';
  /** 与另一技能共享次数池时填共享池 key */
  poolKey?: string;
}

/** 统一目标合法性查询选项（EngineFacade.eligibleTargets / canTarget） */
export interface TargetQueryOpts {
  includeSelf?: boolean;
  requireHand?: boolean;
  minHand?: number;
  ignoreProtection?: boolean;
  excludeIds?: string[];
}

/** 技能次数门面接口（HookContext.game.usage） */
export interface SkillUsageFacade {
  canUse(skillId: string, limit?: SkillUsageLimit): boolean;
  remaining(skillId: string, limit?: SkillUsageLimit): number | null;
  consume(skillId: string, limit?: SkillUsageLimit): boolean;
  refund(skillId: string, limit?: SkillUsageLimit): void;
  grantCharge(skillId: string, delta: number, limit?: SkillUsageLimit): void;
}
