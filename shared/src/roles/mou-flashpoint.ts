// 角色：谋·阿毛（第四席阿毛的第二形态）—— 技能【茄汤】。
// 每回合（轮）限一次，出牌时可展示所有手牌：
// - 若红色牌 ≥ 手牌数 / 2，可将剩余所有黑色手牌当作炸弹打出（点数 = 其中最大牌的点数）；
// - 若黑色牌 ≥ 手牌数 / 2，令全场存活玩家（含自己）各摸 1 张牌；
// - 若红黑数量相等，先将原有黑色手牌成炸打出，再令全场（含自己）各摸 1 张牌；
// - 若仅触发全场摸 1 张（未成炸），结算完仍轮到自己正常出牌或过牌。
import { cardColor, isJoker, rankLabel } from '../cards';
import { canBeat, type Combo } from '../engine/combos';
import { USAGE_SCOPE, type RoleDef, type SkillUsageLimit } from './types';

const MOU_QIE_TANG_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };

interface MouFlashpointState {
  usedThisRound: boolean;
}

const mouFlashpoint: RoleDef = {
  id: 'mou-flashpoint',
  name: '谋·阿毛',
  skills: [
    {
      id: 'mou-qie-tang',
      name: '茄汤',
      description:
        '每回合限一次，出牌时展示全部手牌：红色 ≥ 一半则剩余黑牌成炸打出；黑色 ≥ 一半则全场各摸 1 张；红黑相等时先成炸再全场摸 1。',
      limit: MOU_QIE_TANG_LIMIT,
    },
  ],
  skillActions: [
    {
      skillId: 'mou-qie-tang',
      when: 'myTurn',
      label: '茄汤',
      visible: (s) => !(s as MouFlashpointState).usedThisRound,
    },
  ],
  setup(): MouFlashpointState {
    return { usedThisRound: false };
  },
  hooks: {
    onRoundStart(ctx) {
      (ctx.state as MouFlashpointState).usedThisRound = false;
    },
    onSkillAction(ctx, req) {
      if (req.skillId !== 'mou-qie-tang') return;
      const st = ctx.state as MouFlashpointState;
      if (!ctx.game.usage.canUse('mou-qie-tang', MOU_QIE_TANG_LIMIT)) return { ok: false, reason: '本轮已发动过【茄汤】' };
      if (ctx.game.turnPlayerId() !== ctx.self.id) return { ok: false, reason: '当前未轮到你' };
      const blocked = ctx.game.playGateBlocked(ctx.self.id);
      if (blocked) return { ok: false, reason: blocked };
      const hand = [...ctx.self.hand];
      if (hand.length === 0) return;

      st.usedThisRound = true;
      ctx.game.usage.consume('mou-qie-tang', MOU_QIE_TANG_LIMIT);
      ctx.game.revealCards(hand, '谋·茄汤');

      const reds = hand.filter((c) => cardColor(c) === 'red');
      const blacks = hand.filter((c) => cardColor(c) === 'black');
      const redHalf = reds.length * 2 >= hand.length;
      const blackHalf = blacks.length * 2 >= hand.length;

      let bombPlayed = false;
      if (redHalf) {
        const realBlacks = blacks.filter((c) => !isJoker(c));
        if (blacks.length >= 1 && realBlacks.length >= 1 && blacks.length <= ctx.game.cfg.bomb.maxSize) {
          const rank = Math.max(...blacks.map((c) => c.rank)) as Combo['rank'];
          const label =
            blacks.length === 1
              ? `一元炸(${rankLabel(rank)})`
              : blacks.length === 2
                ? `二元炸(${rankLabel(rank)})`
                : `茄汤炸弹(${rankLabel(rank)})`;
          const combo: Combo = {
            type: 'bomb',
            cards: [...blacks],
            rank,
            length: blacks.length,
            resolved: blacks.map((c) => ({ cardId: c.id, rank: (isJoker(c) ? rank : c.rank) as Combo['rank'] })),
            label,
          };
          const table = ctx.game.table();
          if (!table || canBeat(combo, table, ctx.game.cfg, ctx.game.orderReversed())) {
            ctx.game.announce('mou-flashpoint', 'mou-qie-tang', `【茄汤】黑牌成炸！点数 ${rankLabel(rank)}`);
            ctx.game.playForcedCombo(combo);
            bombPlayed = true;
          } else {
            ctx.game.announce('mou-flashpoint', 'mou-qie-tang', '【茄汤】成炸但压不过桌面，未能打出');
          }
        }
      }

      if (blackHalf && ctx.game.phase() === 'playing') {
        for (const p of ctx.game.players()) {
          if (ctx.game.phase() !== 'playing') break;
          if (!ctx.game.eliminated(p.id) && !ctx.game.isPetrified(p.id) && !ctx.game.bpProtected(p.id)) {
            ctx.game.draw(p.id, 1);
          }
        }
        ctx.game.announce(
          'mou-flashpoint',
          'mou-qie-tang',
          bombPlayed ? '【茄汤】黑红均达半，成炸后全场各摸 1 张牌！' : '【茄汤】黑色 ≥ 一半，全场各摸 1 张牌！',
          { banner: true },
        );
      }
      return { ok: true };
    },
  },
};

export default mouFlashpoint;
