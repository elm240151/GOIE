// 角色：界·柱神 Elmy —— 技能【巨能柱】。
// 定稿口径（2026-12-09 用户确认）：
// ·【巨能柱】（锁定技）：
//   1. 继承【斜视】：可以使用同牌型同张数、点数相差 0 或 1 的手牌响应他人（含炸弹、单 A/对 A 响应单 2/对 2，倒序同按 |r1-r2|≤1）；
//   2. 当对方出牌数 ≥2 时，可以分别响应每一张牌（选出同样张数、至少 1 张真牌，王可自由补位，与对方每张牌的判定点数一一配对且相差 0 或 1）；
//      若打出的牌本身是标准合法牌型则按标准牌型上桌，否则以散牌（gap）上桌（后续仅炸弹或特殊技能可压）。
import { matchElementwiseDiff1 } from '../engine/combos';
import type { RoleDef } from './types';

const elmy: RoleDef = {
  id: 'elmy',
  name: '界·柱神',
  elmySplitResponse: true,
  skills: [
    {
      id: 'ju-neng-zhu',
      name: '巨能柱',
      locked: true,
      description:
        '锁定技：你可以用点数相差 0 或 1 的同牌型同张数手牌响应他人（含炸弹与 A 响应 2）；当对方出牌数 ≥2 时，你可以分别响应每一张牌（每张可用相差 0/1 的牌或 2 响应，无需构成标准牌型，非标准散牌上桌后仅炸弹可压）。',
    },
  ],
  hooks: {
    beforePlay(ctx, proposed) {
      if (ctx.game.turnPlayerId() !== ctx.self.id) return;
      const { combo, table } = proposed;
      if (!table) return;
      // 1. 标准同牌型同张数、点数差 0 或 1（含单 A/对 A 响应单 2/对 2、炸弹）
      if (combo.type === table.type && combo.length === table.length && Math.abs(combo.rank - table.rank) <= 1) {
        ctx.game.announce(elmy.id, 'ju-neng-zhu', `${ctx.self.name}【巨能柱】差 0/1 响应！`);
        return { ok: true, allowAnyway: true };
      }
      // 2. 对方出牌数 ≥2 时（含谋·小花【博识】2~3 张代替单牌），逐张差 0 或 1 分别响应（可打散牌 gap 或标准牌型）
      const tableCardCount = Math.max(table.length, table.cards.length);
      if (tableCardCount >= 2 && combo.cards.length === tableCardCount && matchElementwiseDiff1(combo.cards, table, ctx.game.orderReversed())) {
        ctx.game.announce(elmy.id, 'ju-neng-zhu', `${ctx.self.name}【巨能柱】分别响应每一张牌（${combo.label}）！`);
        return { ok: true, allowAnyway: true };
      }
    },
  },
};

export default elmy;
