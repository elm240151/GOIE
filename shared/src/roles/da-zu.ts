// 角色：大祖（教谕院 · 男老师）—— 技能【阻滞】。
import { cardLabel, suitChoices, type Card } from '../cards';
import { shuffle } from '../engine/deck';
import { SKILL_TIMING } from './skillTiming';
import type { HookContext, HookResult, RoleDef } from './types';

const DA_ZU_ZONE = 'da-zu';

interface DaZuState {
  /** 大祖自己角色牌【阻滞】区的牌数（供前端按钮 visible 精准显隐） */
  selfBoardCount: number;
  /** 正在等待被判定者亲自盲抽 1 张的目标 id */
  judgeTargetId: string | null;
  gateTargetId: string | null;
}

/** 红桃判定（遵循全局王花色口径：大王对大祖最有利——判别人算红桃命中，判自己算方块躲过） */
function isHeartHit(card: Card, isSelfTarget: boolean): boolean {
  const choices = suitChoices(card);
  if (choices.length === 1) return choices[0] === 1;
  // 大王 [♥, ♦]：给别人判定取 ♥ 命中，给自己判定取 ♦ 避开；小王 [♠, ♣] 始终不命中
  return !isSelfTarget && choices.includes(1);
}

function boardCandidates(ctx: HookContext): string[] {
  return ctx.game.eligibleTargets(ctx.self.id, { includeSelf: true });
}

/** 让被判定者亲自对着洗乱后的牌背盲抽 1 张（服务端自动掩码牌面，保留 cardId） */
function askBoardBlindJudge(ctx: HookContext, st: DaZuState, targetId: string): HookResult {
  const cards = [...ctx.game.boardCardsOf(targetId, DA_ZU_ZONE)];
  if (cards.length === 0) {
    if (targetId === ctx.self.id) st.selfBoardCount = 0;
    st.judgeTargetId = null;
    return { ok: true };
  }
  const shuffled = shuffle(cards, ctx.rng);
  st.judgeTargetId = targetId;
  return {
    ok: true,
    ask: {
      kind: 'pickCards',
      askPlayerId: targetId,
      prompt: `【阻滞】请从角色牌上的 ${shuffled.length} 张牌背中盲抽 1 张（抽中红桃即踢出游戏，否则获得其余牌）`,
      cards: shuffled,
      hidden: true,
      min: 1,
      max: 1,
      declineAllowed: false,
    },
  };
}

/** 根据被判定者盲抽选中的牌完成翻牌与结算 */
function finishBoardBlindJudge(ctx: HookContext, st: DaZuState, targetId: string): HookResult {
  const cards = ctx.game.takeAllBoardCards(targetId, DA_ZU_ZONE);
  if (targetId === ctx.self.id) st.selfBoardCount = 0;
  st.judgeTargetId = null;
  if (cards.length === 0) return { ok: true };

  const pickedId = ctx.answer?.cardIds?.find((id) => cards.some((c) => c.id === id));
  const picked = cards.find((c) => c.id === pickedId) ?? cards[0]!;
  const rest = cards.filter((c) => c.id !== picked.id);
  const targetName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;

  ctx.game.revealCards([picked], '阻滞翻牌');
  ctx.game.discardDetachedCards([picked]);

  if (!ctx.game.isSuitless(targetId) && !ctx.game.isYinYangActive() && isHeartHit(picked, targetId === ctx.self.id)) {
    if (rest.length > 0) ctx.game.discardDetachedCards(rest);
    ctx.game.announce(
      'da-zu',
      'zu-zhi',
      `${targetName} 盲抽翻出 ${cardLabel(picked)}（红桃），被【阻滞】踢出游戏！`,
      { banner: true }
    );
    ctx.game.eliminatePlayer(targetId, '【阻滞】角色牌抽中红桃，踢出游戏');
  } else {
    if (rest.length > 0) ctx.game.giveTo(targetId, rest);
    ctx.game.announce(
      'da-zu',
      'zu-zhi',
      ctx.game.isSuitless(targetId)
        ? `${targetName} 盲抽翻出 ${cardLabel(picked)}（无花色），逃过淘汰并获得剩余 ${rest.length} 张牌`
        : ctx.game.isYinYangActive()
          ? `${targetName} 盲抽翻出 ${cardLabel(picked)}（阴阳花色，非红桃），逃过淘汰并获得剩余 ${rest.length} 张牌`
          : `${targetName} 盲抽翻出 ${cardLabel(picked)}（非红桃），逃过淘汰并获得剩余 ${rest.length} 张牌`
    );
  }
  return { ok: true };
}

function applyPlaceAllOnBoard(ctx: HookContext, st: DaZuState, targetId: string): HookResult {
  const tableCards = [...(ctx.game.table()?.cards ?? [])];
  if (tableCards.length === 0) return { ok: true };

  const placed: Card[] = [];
  for (const c of tableCards) {
    const moved = ctx.game.placePlayedCardOnBoard(c.id, targetId, DA_ZU_ZONE);
    if (moved) placed.push(moved);
  }
  if (placed.length === 0) return { ok: true };

  const count = ctx.game.boardCardsOf(targetId, DA_ZU_ZONE).length;
  if (targetId === ctx.self.id) st.selfBoardCount = count;
  const targetName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
  ctx.game.announce(
    'da-zu',
    'zu-zhi',
    `${ctx.self.name} 将打出的 ${placed.map((c) => cardLabel(c)).join(' ')} 置于 ${targetName} 角色牌【阻滞】区（当前 ${count}/6）`
  );
  if (count >= 6) {
    return askBoardBlindJudge(ctx, st, targetId);
  }
  return { ok: true };
}

const daZu: RoleDef = {
  id: 'da-zu',
  name: '大祖',
  initialHandMult: 2,
  skills: [
    {
      id: 'zu-zhi',
      name: '阻滞',
      timing: [SKILL_TIMING.GAME_START, SKILL_TIMING.PLAY_PHASE],
      description:
        '你的初始手牌为 2X 张（X 为初始游戏人数）。每当你出牌时，可以将你打出的牌放在一名角色牌之上。若该角色牌【阻滞】区存在至少 6 张牌，其对着牌背盲抽其中一张翻开：为红桃则被踢出游戏，否则获得剩余牌。特别地，你可以随时对自己进行判定。',
    },
  ],
  skillActions: [
    {
      skillId: 'zu-zhi',
      when: 'myTurn',
      anyTime: true,
      label: '阻滞·自判',
      visible: (s) => ((s as DaZuState | undefined)?.selfBoardCount ?? 0) > 0,
    },
  ],
  setup(): DaZuState {
    return {
      selfBoardCount: 0,
      judgeTargetId: null,
      gateTargetId: null,
    };
  },
  hooks: {
    onSkillAction(ctx, req) {
      if (req.skillId !== 'zu-zhi') return;
      const st = ctx.state as DaZuState;
      if (st.judgeTargetId) {
        return finishBoardBlindJudge(ctx, st, st.judgeTargetId);
      }
      const myCards = ctx.game.boardCardsOf(ctx.self.id, DA_ZU_ZONE);
      if (myCards.length === 0) {
        st.selfBoardCount = 0;
        return { ok: false, reason: '你的角色牌【阻滞】区当前没有牌' };
      }
      return askBoardBlindJudge(ctx, st, ctx.self.id);
    },

    afterPlay(ctx) {
      const st = ctx.state as DaZuState;
      // 盲抽判定续跑
      if (st.judgeTargetId) {
        return finishBoardBlindJudge(ctx, st, st.judgeTargetId);
      }
      // 障目猜牌续跑
      if (st.gateTargetId) {
        const tid = st.gateTargetId;
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'zu-zhi', () => {
          st.gateTargetId = null;
          return applyPlaceAllOnBoard(ctx, st, tid);
        });
        if (g) {
          if (st.gateTargetId && !('ask' in g)) st.gateTargetId = null;
          return g;
        }
        st.gateTargetId = null;
        return applyPlaceAllOnBoard(ctx, st, tid);
      }

      if (ctx.game.lastPlayPhysicalId() !== ctx.self.id) return;
      const tableCards = ctx.game.table()?.cards ?? [];
      const cands = boardCandidates(ctx);
      if (tableCards.length === 0 || cands.length === 0) return;

      const a = ctx.answer;
      if (!a) {
        return {
          ok: true,
          ask: {
            kind: 'pickTarget',
            prompt: `【阻滞】选择一名角色，将打出的 ${tableCards.length} 张牌放在其角色牌上（可放弃）`,
            targetCandidates: cands,
            declineAllowed: true,
          },
        };
      }

      if (a.choice === 'decline') return { ok: true };

      const tid = a.targetPlayerId ?? a.choice;
      if (!tid || !cands.includes(tid)) return { ok: true };
      if (tid !== ctx.self.id) {
        st.gateTargetId = tid;
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'zu-zhi', () => {
          st.gateTargetId = null;
          return applyPlaceAllOnBoard(ctx, st, tid);
        });
        if (g) {
          if (st.gateTargetId && !('ask' in g)) st.gateTargetId = null;
          return g;
        }
        st.gateTargetId = null;
      }
      return applyPlaceAllOnBoard(ctx, st, tid);
    },
  },
};

export default daZu;
