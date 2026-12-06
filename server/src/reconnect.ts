// 重连与掉线兜底：身份令牌 + 掉线超时自动过/自动出。
import { randomUUID } from 'node:crypto';
import type { ActionResult, GameEngine, RuleConfig } from '@gdys/shared';
import { planBotTurn, viewFromSnapshot } from './bot';

/** 生成玩家身份令牌（重连凭证，重连时校验） */
export function generatePlayerSecret(): string {
  return randomUUID();
}

/** 掉线兜底：能过则过（保守，不替玩家花牌）；起牌/吃过饼等不能过时，
 *  用同一套人机策略挑最优组合自动打出（确定性），一个都打不出就放弃兜底。 */
export function autoPlayFallback(engine: GameEngine, playerId: string, cfg: RuleConfig): ActionResult | null {
  const passed = engine.pass(playerId);
  if (passed.ok) return passed;
  const snap = engine.snapshotFor(playerId);
  const plan = planBotTurn(
    viewFromSnapshot(snap, playerId, { soloJoker: engine.soloJokerAllowed(playerId) }),
    cfg
  );
  for (const combo of plan.plays) {
    const r = engine.playCards(playerId, combo.cards.map((c) => c.id));
    if (r.ok) return r;
  }
  return null;
}
