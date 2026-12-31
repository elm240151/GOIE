import { USAGE_SCOPE, type SkillUsageLimit } from '../roles/skillTiming';

export interface UsageBucket {
  usedTurn: number;
  usedRound: number;
  usedGame: number;
  cooldownLeft: number;
  bonusMax: number;
}

export interface UsageCheckResult {
  ok: boolean;
  remaining: number | null;
  reason?: string;
}

function emptyBucket(): UsageBucket {
  return { usedTurn: 0, usedRound: 0, usedGame: 0, cooldownLeft: 0, bonusMax: 0 };
}

/**
 * 通用技能次数追踪与校验器（由 GameEngine 持有，独立于角色私有 state 与 onRoundEnd 钩子）。
 * 彻底消除「被封技/石化跳过 onRoundEnd 导致每轮次数未重置」以及「重复消费」隐患。
 */
export class SkillUsageTracker {
  private readonly buckets = new Map<string, UsageBucket>();

  constructor(private readonly playerCount: number) {}

  private keyOf(ownerId: string, skillId: string, limit?: SkillUsageLimit): string {
    return `${ownerId}:${limit?.poolKey ?? skillId}`;
  }

  private getOrCreate(key: string): UsageBucket {
    let b = this.buckets.get(key);
    if (!b) {
      b = emptyBucket();
      this.buckets.set(key, b);
    }
    return b;
  }

  private resolveMax(limit?: SkillUsageLimit): number {
    if (!limit || limit.scope === USAGE_SCOPE.UNLIMITED) return Infinity;
    if (typeof limit.max === 'function') return Math.max(0, limit.max(this.playerCount));
    if (typeof limit.max === 'number') return Math.max(0, limit.max);
    return 1;
  }

  check(ownerId: string, skillId: string, limit?: SkillUsageLimit): UsageCheckResult {
    if (!limit || limit.scope === USAGE_SCOPE.UNLIMITED) {
      return { ok: true, remaining: null };
    }
    const b = this.buckets.get(this.keyOf(ownerId, skillId, limit)) ?? emptyBucket();
    const baseMax = this.resolveMax(limit);
    const effectiveMax = baseMax + b.bonusMax;

    switch (limit.scope) {
      case USAGE_SCOPE.PER_TURN: {
        const rem = Math.max(0, effectiveMax - b.usedTurn);
        return rem > 0 ? { ok: true, remaining: rem } : { ok: false, remaining: 0, reason: '本回合次数已用尽' };
      }
      case USAGE_SCOPE.PER_ROUND: {
        const rem = Math.max(0, effectiveMax - b.usedRound);
        return rem > 0 ? { ok: true, remaining: rem } : { ok: false, remaining: 0, reason: '本轮次数已用尽' };
      }
      case USAGE_SCOPE.PER_GAME: {
        const rem = Math.max(0, effectiveMax - b.usedGame);
        return rem > 0 ? { ok: true, remaining: rem } : { ok: false, remaining: 0, reason: '本局次数已用尽' };
      }
      case USAGE_SCOPE.COOLDOWN_ROUNDS: {
        if (b.cooldownLeft > 0) {
          return { ok: false, remaining: 0, reason: `技能冷却中（还需 ${b.cooldownLeft} 轮）` };
        }
        return { ok: true, remaining: 1 };
      }
    }
  }

  canUse(ownerId: string, skillId: string, limit?: SkillUsageLimit): boolean {
    return this.check(ownerId, skillId, limit).ok;
  }

  remaining(ownerId: string, skillId: string, limit?: SkillUsageLimit): number | null {
    return this.check(ownerId, skillId, limit).remaining;
  }

  consume(ownerId: string, skillId: string, limit?: SkillUsageLimit): boolean {
    if (!limit || limit.scope === USAGE_SCOPE.UNLIMITED) return true;
    const res = this.check(ownerId, skillId, limit);
    if (!res.ok) return false;
    const b = this.getOrCreate(this.keyOf(ownerId, skillId, limit));
    switch (limit.scope) {
      case USAGE_SCOPE.PER_TURN:
        b.usedTurn++;
        break;
      case USAGE_SCOPE.PER_ROUND:
        b.usedRound++;
        break;
      case USAGE_SCOPE.PER_GAME:
        b.usedGame++;
        break;
      case USAGE_SCOPE.COOLDOWN_ROUNDS:
        // 本轮结束时 resetRoundForAll 会减 1；设为 max + 1 确保跳过接下来 max 轮
        b.cooldownLeft = this.resolveMax(limit) + 1;
        break;
    }
    return true;
  }

  refund(ownerId: string, skillId: string, limit?: SkillUsageLimit): void {
    if (!limit || limit.scope === USAGE_SCOPE.UNLIMITED) return;
    const b = this.buckets.get(this.keyOf(ownerId, skillId, limit));
    if (!b) return;
    switch (limit.scope) {
      case USAGE_SCOPE.PER_TURN:
        b.usedTurn = Math.max(0, b.usedTurn - 1);
        break;
      case USAGE_SCOPE.PER_ROUND:
        b.usedRound = Math.max(0, b.usedRound - 1);
        break;
      case USAGE_SCOPE.PER_GAME:
        b.usedGame = Math.max(0, b.usedGame - 1);
        break;
      case USAGE_SCOPE.COOLDOWN_ROUNDS:
        b.cooldownLeft = 0;
        break;
    }
  }

  grantCharge(ownerId: string, skillId: string, delta: number, limit?: SkillUsageLimit): void {
    if (!limit || limit.scope === USAGE_SCOPE.UNLIMITED || delta === 0) return;
    const b = this.getOrCreate(this.keyOf(ownerId, skillId, limit));
    b.bonusMax = Math.max(0, b.bonusMax + delta);
  }

  /** 个人出牌回合切换时重置该玩家的 PER_TURN 计数 */
  resetTurn(playerId: string): void {
    const prefix = `${playerId}:`;
    for (const [k, b] of this.buckets) {
      if (k.startsWith(prefix)) b.usedTurn = 0;
    }
  }

  /** 一轮结束进入下一轮前，对全体玩家无条件重置 PER_ROUND 并递减冷却 */
  resetRoundForAll(): void {
    for (const b of this.buckets.values()) {
      b.usedRound = 0;
      b.usedTurn = 0;
      if (b.cooldownLeft > 0) b.cooldownLeft--;
    }
  }

  /** 导出当前次数状态快照（供狄唙【嘉宾】时间回溯保存/还原用） */
  exportState(): Map<string, UsageBucket> {
    const out = new Map<string, UsageBucket>();
    for (const [k, v] of this.buckets) out.set(k, { ...v });
    return out;
  }

  /** 恢复次数状态快照，同时可保留指定 key 集合（如【嘉宾】自身的消耗次数不可回溯） */
  importState(saved: Map<string, UsageBucket>, preserveKeys?: readonly string[]): void {
    const preserved = new Map<string, UsageBucket>();
    if (preserveKeys) {
      for (const k of preserveKeys) {
        const cur = this.buckets.get(k);
        if (cur) preserved.set(k, { ...cur });
      }
    }
    this.buckets.clear();
    for (const [k, v] of saved) this.buckets.set(k, { ...v });
    for (const [k, v] of preserved) this.buckets.set(k, { ...v });
  }
}
