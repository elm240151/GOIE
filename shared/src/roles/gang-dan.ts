// 角色：钢蛋（群星署 · R.F 衍生物）—— 技能【射术】【染红】。
import { cardColor, cardLabel } from '../cards';
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

interface GangDanState {
  /** 每名玩家当前累积的黄牌警告数（达到 2 张即两黄变一红踢出游戏） */
  yellowCards: Record<string, number>;
}

const gangDan: RoleDef = {
  id: 'gang-dan',
  name: '钢蛋',
  initialHandPlus: 2,
  exactMatchResponse: true,
  skills: [
    {
      id: 'she-shu',
      name: '射术',
      locked: true,
      timing: [SKILL_TIMING.GAME_START, SKILL_TIMING.PLAY_PHASE],
      description:
        '锁定技。钢蛋初始手牌为（X+2）张（X 为初始游戏人数），响应时只能打出牌型、张数、点数完全一致的手牌（不要求花色），且响应后不会获得牌权（下轮牌权交还上一位出牌者；若开局起牌则正常打至被接牌）。',
    },
    {
      id: 'ran-hong',
      name: '染红',
      locked: true,
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '锁定技。钢蛋每次成功响应，对被响应者翻牌：若为红色，给予被响应者一张黄牌警告，累积两张黄牌即红牌踢出游戏；若他人响应钢蛋，翻牌：若为黑色，身背黄牌则撤销一张黄牌，身上无黄牌则给予钢蛋一张黄牌警告，累积两张黄牌即红牌踢出游戏。',
    },
  ],
  setup(): GangDanState {
    return { yellowCards: {} };
  },
  hooks: {
    afterPlay(ctx) {
      const st = ctx.state as GangDanState;
      const physicalId = ctx.game.lastPlayPhysicalId();
      const prevOwnerId = ctx.game.prevTableOwnerId();
      if (!physicalId || !prevOwnerId || physicalId === prevOwnerId) return;

      // 方向 A：钢蛋成功响应他人 → 翻牌，红牌给被响应者黄牌（两黄变一红踢出）
      if (physicalId === ctx.self.id) {
        const targetId = prevOwnerId;
        if (!ctx.game.canSkillAffect(ctx.self.id, targetId)) return;
        const targetName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
        const batch = ctx.game.revealTop(1, '染红翻牌');
        if (batch.length === 0) return;
        const card = batch[0]!;
        ctx.game.discardRevealed();

        if (ctx.game.isSuitless(targetId)) {
          ctx.game.announce(
            'gang-dan',
            'ran-hong',
            `${ctx.self.name}【染红】翻出 ${cardLabel(card)}（无花色），${targetName} 逃过黄牌警告`
          );
        } else if (cardColor(card) === 'red') {
          const next = (st.yellowCards[targetId] ?? 0) + 1;
          st.yellowCards[targetId] = next;
          if (next >= 2) {
            ctx.game.announce(
              'gang-dan',
              'ran-hong',
              `${ctx.self.name}【染红】翻出 ${cardLabel(card)}（红）！${targetName} 累积两张黄牌，两黄变一红红牌罚下！`,
              { banner: true }
            );
            ctx.game.eliminatePlayer(targetId, '【染红】两黄变一红，踢出游戏');
          } else {
            ctx.game.announce(
              'gang-dan',
              'ran-hong',
              `${ctx.self.name}【染红】翻出 ${cardLabel(card)}（红）！给予 ${targetName} 一张黄牌警告（1/2）`
            );
          }
        } else {
          ctx.game.announce(
            'gang-dan',
            'ran-hong',
            `${ctx.self.name}【染红】翻出 ${cardLabel(card)}（黑），${targetName} 逃过黄牌警告`
          );
        }
        return { ok: true };
      }

      // 方向 B：他人成功响应钢蛋 → 翻牌，黑牌撤自身黄牌或给钢蛋黄牌（两黄变一红踢出）
      if (prevOwnerId === ctx.self.id) {
        const responderId = physicalId;
        if (ctx.game.eliminated(responderId)) return;
        const responderName = ctx.game.players().find((p) => p.id === responderId)?.name ?? responderId;
        // 方向 B：由响应钢蛋的玩家亲自翻牌
        const batch = ctx.game.revealTop(
          1,
          '染红翻牌',
          [{ playerId: responderId, playerName: responderName }],
          responderId,
        );
        if (batch.length === 0) return;
        const card = batch[0]!;
        ctx.game.discardRevealed();

        if (ctx.game.isSuitless(responderId)) {
          ctx.game.announce(
            'gang-dan',
            'ran-hong',
            `${responderName} 响应钢蛋【染红】翻出 ${cardLabel(card)}（无花色），无事发生`
          );
        } else if (cardColor(card) === 'black') {
          const curResponderYellow = st.yellowCards[responderId] ?? 0;
          if (curResponderYellow > 0) {
            st.yellowCards[responderId] = curResponderYellow - 1;
            ctx.game.announce(
              'gang-dan',
              'ran-hong',
              `${responderName} 响应钢蛋【染红】翻出 ${cardLabel(card)}（黑），撤销自身 1 张黄牌警告`
            );
          } else {
            const nextSelf = (st.yellowCards[ctx.self.id] ?? 0) + 1;
            st.yellowCards[ctx.self.id] = nextSelf;
            if (nextSelf >= 2) {
              ctx.game.announce(
                'gang-dan',
                'ran-hong',
                `${responderName} 响应钢蛋【染红】翻出 ${cardLabel(card)}（黑）！${ctx.self.name} 累积两张黄牌，两黄变一红红牌罚下！`,
                { banner: true }
              );
              ctx.game.eliminatePlayer(ctx.self.id, '【染红】两黄变一红，踢出游戏');
            } else {
              ctx.game.announce(
                'gang-dan',
                'ran-hong',
                `${responderName} 响应钢蛋【染红】翻出 ${cardLabel(card)}（黑）！给予 ${ctx.self.name} 一张黄牌警告（1/2）`
              );
            }
          }
        } else {
          ctx.game.announce(
            'gang-dan',
            'ran-hong',
            `${responderName} 响应钢蛋【染红】翻出 ${cardLabel(card)}（红），无事发生`
          );
        }
        return { ok: true };
      }
    },

    onRoundEnd(ctx, lastPlayerId) {
      if (lastPlayerId !== ctx.self.id) return;
      const prevOwner = ctx.game.prevTableOwnerId();
      // 若开局由钢蛋起牌且无人接牌（prevOwner === null），允许他继续正常打；一旦曾响应他人，则不获得牌权
      if (!prevOwner || prevOwner === ctx.self.id) return;

      let nextLeader = ctx.game.eliminated(prevOwner) ? ctx.game.nextSeatOf(prevOwner) : prevOwner;
      if (nextLeader === ctx.self.id) nextLeader = ctx.game.nextSeatOf(ctx.self.id);
      if (nextLeader === ctx.self.id) return;

      const targetName = ctx.game.players().find((p) => p.id === nextLeader)?.name ?? nextLeader;
      ctx.game.forceNextLeader(nextLeader, {
        roleId: 'gang-dan',
        skillId: 'she-shu',
        skillName: '射术',
        casterId: ctx.self.id,
      });
      ctx.game.announce(
        'gang-dan',
        'she-shu',
        `${ctx.self.name}【射术】不会获得牌权，下轮牌权交还给 ${targetName}`
      );
      return { ok: true };
    },
  },
};

export default gangDan;
