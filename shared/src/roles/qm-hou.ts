// 角色：裸阳 QM.HOU（群星署 · 男性，本体）
// 【灼痕】（持恒技：免疫个人失技/封技，不免疫纳什零世【记念】全局封技）
//   觉醒前无法使用或打出手牌（起牌权自动顺延）。每轮开始（摸牌前）若无扣置牌则扣置 1 张手牌（算手牌）。
//   场上打出与扣置牌点数或花色一致的牌时，取第 1 张命中实体牌收为「灼」标记（不算手牌，不影响桌面判定），并收回扣置牌。
//   集齐 4 个「灼」标记后觉醒【炽白】并解除无法出牌限制（觉醒后仍可继续扣置攒灼）。
// 【炽白】（觉醒技，随时可点主动技）：弃置 3 个「灼」（选获得技能则每次消耗 +1：3→4→5…）选一项：
//   （1）获得 1 个技能（中柱/狂吠/无名/观股/隐匿/讲题/暂信/端庄，不重复）；（2）摸 3 张牌（固定耗 3 灼）。
import { JOKER_BIG, isJoker, rankLabel, suitChoices, type Card } from '../cards';
import { ASK_TIMEOUT } from './skillTiming';
import type { GrantedSkillKey, HookContext, RoleDef } from './types';

interface QmHouState {
  awakened: boolean;
  skillCost: number;
  roundAskStage: 'idle' | 'pickHold';
  chiBaiFlow: 'chooseMode' | 'pickSkill' | null;
}

const SKILL_OPTIONS: { key: GrantedSkillKey; label: string }[] = [
  { key: 'zhong-zhu', label: '中柱' },
  { key: 'kuang-fei', label: '狂吠' },
  { key: 'wu-ming', label: '无名' },
  { key: 'guan-gu', label: '观股' },
  { key: 'yin-ni', label: '隐匿' },
  { key: 'jiang-ti', label: '讲题' },
  { key: 'zan-xin', label: '暂信' },
  { key: 'duan-zhuang', label: '端庄' },
];

function cardMatchesHeld(card: Card, held: Card, yinYang = false): boolean {
  if (!isJoker(card) && !isJoker(held) && card.rank === held.rank) return true;
  const s1 = suitChoices(card, yinYang);
  const s2 = suitChoices(held, yinYang);
  return s1.some((s) => s2.includes(s));
}

function cardLabel(c: Card): string {
  if (isJoker(c)) return c.rank === JOKER_BIG ? '大王' : '小王';
  const syms = ['♠', '♥', '♣', '♦'] as const;
  return `${syms[c.suit] ?? ''}${rankLabel(c.rank)}`;
}

const qmHou: RoleDef = {
  id: 'qm-hou',
  name: '裸阳',
  persistentHooks: ['onRoundStart', 'afterPlay'],
  skills: [
    {
      id: 'zhuo-hen',
      name: '灼痕',
      description:
        '持恒技。觉醒前无法使用或打出手牌。每轮开始时扣置 1 张手牌（算手牌）；场上出现同点数或同花色的牌时，将该牌收为「灼」标记并收回扣置牌。集齐 4 个「灼」后觉醒【炽白】并解除出牌限制。',
    },
    {
      id: 'chi-bai',
      name: '炽白',
      description:
        '觉醒技：随时可弃置 3 个「灼」选择一项——（1）获得「中柱/狂吠/无名/观股/隐匿/讲题/暂信/端庄」之一（下次选此项所需标记 +1）；（2）摸 3 张牌。',
    },
  ],
  skillActions: [
    {
      skillId: 'chi-bai',
      when: 'myTurn',
      anyTime: true,
      label: '炽白',
      visible: (state: unknown) => !!(state as QmHouState | undefined)?.awakened,
    },
    {
      skillId: 'zhuo-hen',
      when: 'myTurn',
      anyTime: true,
      hidden: true,
      label: '收回灼痕扣置牌',
    },
  ],
  setup(): QmHouState {
    return {
      awakened: false,
      skillCost: 3,
      roundAskStage: 'idle',
      chiBaiFlow: null,
    };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as QmHouState;
      if (ctx.game.eliminated(ctx.self.id)) return;
      if (!st.awakened) {
        ctx.game.banPlayOnlyThisRound(ctx.self.id, {
          roleId: 'qm-hou',
          skillId: 'zhuo-hen',
          skillName: '灼痕',
          badgeLabel: '灼痕禁出',
        });
      }

      if (st.roundAskStage === 'pickHold') {
        st.roundAskStage = 'idle';
        if (ctx.answer?.choice === 'decline') return;
        const hand = ctx.game.handOf(ctx.self.id);
        const picked = ctx.answer?.cardIds?.[0];
        const card = hand.find((c) => c.id === picked) ?? hand[0];
        if (card) {
          ctx.game.holdZhuoHenCard(card.id);
          ctx.game.announce('qm-hou', 'zhuo-hen', '【灼痕】裸阳扣置了 1 张手牌');
        }
        return;
      }

      st.chiBaiFlow = null;
      const hasHeld = ctx.game.heldGroups().some((g) => g.kind === 'zhuohen' && g.cards.length > 0);
      if (hasHeld) return;
      const hand = ctx.game.handOf(ctx.self.id);
      if (hand.length === 0) return;
      if (!st.awakened && hand.length === 1) {
        ctx.game.holdZhuoHenCard(hand[0]!.id);
        ctx.game.announce('qm-hou', 'zhuo-hen', '【灼痕】裸阳扣置了 1 张手牌');
        return;
      }

      st.roundAskStage = 'pickHold';
      return {
        ok: true,
        ask: {
          kind: 'pickCards',
          prompt: st.awakened
            ? '【灼痕】可选择 1 张手牌扣置，或放弃跳过本轮扣置'
            : '【灼痕】请选择 1 张手牌扣置（场上出现同点数或同花色的牌时收集为「灼」标记）',
          cards: [...hand],
          min: 1,
          max: 1,
          declineAllowed: st.awakened,
          timeoutMs: ASK_TIMEOUT.QUICK,
        },
      };
    },

    afterPlay(ctx) {
      const st = ctx.state as QmHouState;
      if (ctx.game.eliminated(ctx.self.id)) return;
      const heldGroup = ctx.game.heldGroups().find((g) => g.kind === 'zhuohen' && g.cards.length > 0);
      const heldCard = heldGroup?.cards[0];
      if (!heldCard) return;

      const played = ctx.game.table();
      if (!played || played.cards.length === 0) return;
      const yy = ctx.game.isYinYangActive();
      const matched = played.cards.find((c) =>
        played.suitless ? !isJoker(c) && !isJoker(heldCard) && c.rank === heldCard.rank : cardMatchesHeld(c, heldCard, yy),
      );
      if (!matched) return;

      const taken = ctx.game.takeTableCardAsZhuoMark(matched.id);
      if (taken) {
        ctx.game.takeHeldBack([heldCard.id]);
        const count = ctx.game.zhuoMarksOf(ctx.self.id).length;
        ctx.game.announce(
          'qm-hou',
          'zhuo-hen',
          `【灼痕】场上打出 ${cardLabel(taken)} 命中扣置牌，裸阳获得「灼」标记并收回扣置牌（当前 ${count} 个）`,
        );
        if (!st.awakened && count >= 4) {
          st.awakened = true;
          ctx.game.unbanPlayOnlyThisRound(ctx.self.id);
          ctx.game.announce('qm-hou', 'zhuo-hen', '【灼痕】集齐 4 个「灼」标记！裸阳觉醒【炽白】并解除出牌限制！', {
            banner: true,
          });
        }
      }
    },

    onSkillAction(ctx, req) {
      if (req.skillId === 'zhuo-hen') {
        const hasHeld = ctx.game.heldGroups().some((g) => g.kind === 'zhuohen' && g.cards.length > 0);
        if (!hasHeld) return { ok: false, reason: '当前没有灼痕扣置牌可收回' };
        ctx.game.takeHeldBack();
        ctx.game.announce('qm-hou', 'zhuo-hen', '【灼痕】裸阳收回了扣置牌');
        return { ok: true };
      }
      if (req.skillId !== 'chi-bai') return;
      const st = ctx.state as QmHouState;
      if (ctx.game.eliminated(ctx.self.id)) return { ok: false, reason: '你已淘汰' };
      if (!st.awakened) return { ok: false, reason: '尚未觉醒【炽白】（需集齐 4 个「灼」标记）' };

      const marks = ctx.game.zhuoMarksOf(ctx.self.id);
      const owned = new Set(ctx.game.grantedSkillsOf(ctx.self.id));
      const availSkills = SKILL_OPTIONS.filter((o) => !owned.has(o.key));

      if (!st.chiBaiFlow) {
        if (marks.length < 3) return { ok: false, reason: '「灼」标记不足 3 个' };
        const opts: string[] = [];
        if (availSkills.length > 0 && marks.length >= st.skillCost) {
          opts.push(`获得 1 个技能（消耗 ${st.skillCost} 灼）`);
        }
        opts.push('摸 3 张牌（消耗 3 灼）');
        st.chiBaiFlow = 'chooseMode';
        return {
          ok: true,
          ask: {
            kind: 'choice',
            prompt: `【炽白】当前拥有 ${marks.length} 个「灼」标记，请选择效果：`,
            options: opts,
          },
        };
      }

      if (ctx.answer?.choice === 'decline' || ctx.answer?.choice === '放弃') {
        st.chiBaiFlow = null;
        return { ok: true };
      }

      if (st.chiBaiFlow === 'chooseMode') {
        const choice = ctx.answer?.choice ?? '';
        if (choice.startsWith('摸 3 张牌')) {
          st.chiBaiFlow = null;
          if (marks.length >= 3) {
            ctx.game.discardZhuoMarks(3);
            ctx.game.draw(ctx.self.id, 3);
            ctx.game.announce('qm-hou', 'chi-bai', '【炽白】裸阳弃置 3 个「灼」标记，摸了 3 张牌！');
          }
          return { ok: true };
        }
        if (choice.startsWith('获得 1 个技能') && availSkills.length > 0 && marks.length >= st.skillCost) {
          st.chiBaiFlow = 'pickSkill';
          return {
            ok: true,
            ask: {
              kind: 'choice',
              prompt: `【炽白】消耗 ${st.skillCost} 个「灼」标记，选择要永久获得的技能：`,
              options: availSkills.map((o) => o.label),
            },
          };
        }
        st.chiBaiFlow = null;
        return { ok: true };
      }

      if (st.chiBaiFlow === 'pickSkill') {
        st.chiBaiFlow = null;
        const choice = ctx.answer?.choice ?? '';
        const picked = availSkills.find((o) => o.label === choice);
        if (picked && marks.length >= st.skillCost) {
          ctx.game.discardZhuoMarks(st.skillCost);
          st.skillCost++;
          ctx.game.grantSkill(picked.key);
          ctx.game.announce(
            'qm-hou',
            'chi-bai',
            `【炽白】裸阳永久获得技能【${picked.label}】！（下次获取技能需 ${st.skillCost} 个灼）`,
            { banner: true },
          );
        }
        return { ok: true };
      }

      st.chiBaiFlow = null;
      return { ok: true };
    },
  },
};

export default qmHou;
