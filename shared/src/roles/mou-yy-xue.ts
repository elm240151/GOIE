// 角色：谋·雪灾天使（第五席雪灾天使的第三形态）—— 技能【巨石】（亡语，无次数上限）。
// 每当他人打出 2（倒序 3）、炸弹或同性质牌（首席/虚假天空行者 Q、橐驼单王对王、烟·杰杰皇权）时，
// 可从牌堆顶扣置 1 张牌，令全场未淘汰玩家（含谋·雪灾本人及出牌者本人）同步盲猜其花色（王按 ♥♦ / ♠♣）。
// 猜错者摸 1 张；除谋·雪灾外的猜对者每人令出牌者摸 1 张（出牌者本人猜对免罚）；谋·雪灾猜对直接淘汰出牌者。
import { cardLabel, isJoker, RANK_2, RANK_3, SUITS, suitChoices, yinYangSuit } from '../cards';
import { ASK_TIMEOUT } from './skillTiming';
import type { HookContext, HookResult, RoleDef } from './types';

interface MouYyXueState {
  ballotPending: { targetId: string } | null;
}

const mouYyXue: RoleDef = {
  id: 'mou-yy-xue',
  name: '谋·雪灾天使',
  deathrattleHooks: ['onPlayInterrupt'],
  skills: [
    {
      id: 'mou-ju-shi',
      name: '巨石',
      description:
        '（亡语）他人打出 2、炸弹或同性质牌时可扣置牌堆顶 1 张令全场（含出牌者）盲猜花色：猜错摸 1 张；他方猜对令出牌者摸 1 张；你猜对直接将其淘汰。',
    },
  ],
  setup(): MouYyXueState {
    return { ballotPending: null };
  },
  hooks: {
    onPlayInterrupt(ctx: HookContext, played): HookResult | void {
      const st = ctx.state as MouYyXueState;

      // 阶段 2：全员盲猜交卷后统一翻牌结算
      if (ctx.votes && st.ballotPending) {
        const { targetId } = st.ballotPending;
        st.ballotPending = null;
        const revealed = ctx.game.revealPeekedToDiscard(ctx.self.id, '谋·巨石判定');
        const card = revealed[0];
        if (!card) return;

        const yy = ctx.game.isYinYangActive() || Object.values(ctx.votes).some((v) => v === '阳（红）' || v === '阴（黑）');
        const validSuits = ctx.game.isSuitless(targetId)
          ? []
          : yy
            ? [yinYangSuit(card) === 1 ? '阳（红）' : '阴（黑）']
            : suitChoices(card).map((s) => SUITS[s]!);
        const ownerName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
        let casterHit = false;
        let ownerExtraDraw = 0;

        for (const [voterId, guess] of Object.entries(ctx.votes)) {
          if (ctx.game.phase() !== 'playing') break;
          if (ctx.game.eliminated(voterId)) continue;
          const hit = (validSuits as readonly string[]).includes(guess);
          if (!hit) {
            ctx.game.draw(voterId, 1);
          } else if (voterId === ctx.self.id) {
            casterHit = true;
          } else if (voterId !== targetId) {
            ownerExtraDraw++;
          }
        }

        if (ctx.game.phase() !== 'playing') return;

        if (casterHit) {
          if (!ctx.game.eliminated(targetId)) {
            ctx.game.eliminatePlayer(targetId, '谋·巨石猜中花色淘汰');
          }
          ctx.game.announce(
            'mou-yy-xue',
            'mou-ju-shi',
            `【巨石】判定牌为 ${cardLabel(card)}！谋·雪灾天使猜中花色，直接淘汰 ${ownerName}！`,
            { banner: true },
          );
          return;
        }

        if (ownerExtraDraw > 0 && !ctx.game.eliminated(targetId)) {
          ctx.game.draw(targetId, ownerExtraDraw);
        }
        ctx.game.announce(
          'mou-yy-xue',
          'mou-ju-shi',
          `【巨石】判定牌为 ${cardLabel(card)}（${ownerExtraDraw > 0 ? `${ownerName} 额外摸 ${ownerExtraDraw} 张` : '无人触发额外摸牌'}）`,
        );
        return;
      }

      const owner = ctx.game.roundLastPlayerId();
      if (!owner || !ctx.game.canSkillAffect(ctx.self.id, owner)) return;

      const ownerPlayer = ctx.game.players().find((p) => p.id === owner);
      const ownerName = ownerPlayer?.name ?? owner;
      const ownerRole = ownerPlayer?.roleId;
      if (played.jinKe) return; // 金科（神女）：不触发谋·巨石判定
      const rev = ctx.game.lastPlayOrderReversed();
      const bigRank = rev ? RANK_3 : RANK_2;
      const trigger =
        (played.type === 'single' && played.cards[0]!.rank === bigRank) ||
        (played.type === 'pair' && played.cards.every((c) => isJoker(c) || c.rank === bigRank)) ||
        played.type === 'bomb' ||
        played.type === 'singleJoker' ||
        played.type === 'jokerPair' ||
        played.ddzKind === 'rocket' ||
        played.imperial === true ||
        ((played.type === 'single' || played.type === 'pair') &&
          played.rank === 12 &&
          (ownerRole === 'skywalker' || ownerRole === 'false-skywalker'));
      if (!trigger) return;

      if (!ctx.answer) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `【巨石】${ownerName} 打出了 ${played.label}，是否扣置牌堆顶 1 张令全场盲猜花色？`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (ctx.answer.choice !== 'yes') return;

      const peeked = ctx.game.peekDeckTop(ctx.self.id, 1);
      if (peeked.length === 0) {
        ctx.game.announce('mou-yy-xue', 'mou-ju-shi', '【巨石】牌堆无牌可扣置');
        return;
      }

      const voters = ctx.game
        .players()
        .filter((p) => ctx.game.canSkillAffect(ctx.self.id, p.id, { includeSelf: true }))
        .map((p) => p.id);
      if (voters.length === 0) {
        ctx.game.revealPeekedToDiscard(ctx.self.id, '谋·巨石判定');
        return;
      }

      const yy = ctx.game.isYinYangActive();
      st.ballotPending = { targetId: owner };
      return {
        ok: true,
        ask: {
          kind: 'ballot',
          prompt: `【巨石】谋·雪灾天使扣置了 1 张牌，请盲猜花色（猜错摸 1；除雪灾外猜对令 ${ownerName} 摸 1；雪灾猜对直接淘汰 ${ownerName}）`,
          options: yy ? ['阳（红）', '阴（黑）'] : [...SUITS],
          voters,
        },
      };
    },
  },
};

export default mouYyXue;
