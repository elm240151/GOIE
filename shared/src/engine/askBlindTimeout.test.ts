import { describe, expect, it } from 'vitest';
import { defaultRules } from '../config';
import { buildDeck } from './deck';
import { GameEngine } from './engine';
import { mulberry32 } from './rng';
import type { RoleDef, RoleRegistry } from '../roles/types';
import { ASK_TIMEOUT } from '../roles/skillTiming';
import yicheng from '../roles/yicheng';
import lam from '../roles/lam';
import xiaoYan from '../roles/xiao-yan';
import dukko from '../roles/dukko';

const deck = buildDeck(3);
const byRank = (r: number, n: number) => deck.filter((c) => c.rank === r).slice(0, n);
const byRankSuit = (r: number, s: number) => deck.find((c) => c.rank === r && c.suit === s)!;

function mkEngine(
  hands: Record<string, ReturnType<typeof byRank>>,
  roles: Record<string, RoleDef>,
  startPlayerId = 'p0',
  seed = 7
) {
  const players = Object.keys(hands).map((id, i) => ({
    id,
    name: `玩家${i}`,
    roleId: roles[id]?.id ?? '',
  }));
  const reg: RoleRegistry = new Map();
  for (const r of Object.values(roles)) reg.set(r.id, r);
  const eng = new GameEngine(defaultRules, players, {
    rng: mulberry32(seed),
    startPlayerId,
    roles: reg,
    handsOverride: hands,
  });
  eng.start();
  return eng;
}

describe('看牌背盲抽安全加固与技能限时 6 档分级', () => {
  it('hidden: true 盲抽：currentAsk 下发虚拟负数 token 且掩盖 rank/suit，不同种子洗牌且能正确还原真实牌', () => {
    let pickedRealId = -1;
    const blindRole: RoleDef = {
      id: 'test-blind',
      name: '盲抽测试',
      skills: [{ id: 'tb', name: '盲抽', description: '测试' }],
      hooks: {
        onRoundStart(ctx) {
          if (ctx.answer?.cardIds?.[0] !== undefined) {
            pickedRealId = ctx.answer.cardIds[0];
            return { ok: true };
          }
          return {
            ok: true,
            ask: {
              kind: 'pickCards',
              prompt: '盲抽 1 张',
              cards: [...ctx.game.handOf('p1')],
              min: 1,
              max: 1,
              hidden: true,
              declineAllowed: false,
            },
          };
        },
      },
    };
    const p1Hand = [byRankSuit(4, 0), byRankSuit(5, 1), byRankSuit(6, 2), byRankSuit(7, 3), byRankSuit(8, 0)];
    const hands = { p0: byRank(9, 5), p1: p1Hand };

    const eng1 = mkEngine(hands, { p0: blindRole }, 'p0', 11);
    const ask1 = eng1.currentAsk('p0')!;
    expect(ask1.hidden).toBe(true);
    expect(ask1.timeoutMs).toBe(ASK_TIMEOUT.NORMAL);
    // 全部为虚拟负数 token，rank=0, suit=0，杜绝从真实 card.id 反推
    expect(ask1.cards!.map((c) => c.id)).toEqual([-1, -2, -3, -4, -5]);
    expect(ask1.cards!.every((c) => Number(c.rank) === 0 && Number(c.suit) === 0)).toBe(true);

    const res = eng1.resolveAsk('p0', { askId: ask1.askId!, cardIds: [-1] });
    expect(res.ok).toBe(true);
    // 虚拟 token -1 映射回 p1 真实手牌中的某一张
    expect(p1Hand.some((c) => c.id === pickedRealId)).toBe(true);

    // 验证确实经过洗牌：不同 seed 抽到首张（-1）的真实牌不同
    const picks = new Set<number>();
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      pickedRealId = -1;
      const e = mkEngine(hands, { p0: blindRole }, 'p0', seed);
      const a = e.currentAsk('p0')!;
      e.resolveAsk('p0', { askId: a.askId!, cardIds: [-1] });
      picks.add(pickedRealId);
    }
    expect(picks.size).toBeGreaterThan(1);
  });

  it('凌星静夜【密贱】与【圆规】均使用 FLASH(4500ms)，澜【猜想】同为 4500ms', () => {
    // 凌星静夜密贱：p0 领出单 4，p1（凌星静夜）手牌足够 -> 弹出密贱 4500ms
    const hands = {
      p0: [byRankSuit(4, 0), ...byRank(9, 4)],
      p1: [byRankSuit(5, 0), byRankSuit(5, 1), ...byRank(10, 3)],
    };
    const eng = mkEngine(hands, { p1: yicheng }, 'p0');
    const r = eng.playCards('p0', [hands.p0[0]!.id]);
    expect(r.ok && r.suspended).toBe(true);
    const mijianAsk = eng.currentAsk('p1')!;
    expect(mijianAsk.prompt).toContain('密贱');
    expect(mijianAsk.timeoutMs).toBe(ASK_TIMEOUT.FLASH);

    // 澜【猜想】：4500ms
    const lamHands = {
      p0: [byRankSuit(6, 0), ...byRank(9, 4)],
      p1: [byRankSuit(6, 1), ...byRank(10, 4)],
    };
    const engLam = mkEngine(lamHands, { p1: lam }, 'p0');
    const rLam = engLam.playCards('p0', [lamHands.p0[0]!.id]);
    expect(rLam.ok && rLam.suspended).toBe(true);
    expect(engLam.currentAsk('p1')?.timeoutMs).toBe(ASK_TIMEOUT.FLASH);
  });

  it('无名插队 3500ms / 讲题代打 10000ms / 星枢排序 0ms', () => {
    // 无名插队（canCutIn）= 3500ms
    const patrickCut: RoleDef = {
      id: 'test-cut',
      name: '插队测试',
      canCutIn: true,
      skills: [{ id: 'tc', name: '无名', description: '测试' }],
    };
    const cutHands = {
      p0: [byRankSuit(5, 0), ...byRank(9, 4)],
      p1: [...byRank(11, 5)],
      p2: [byRankSuit(6, 0), ...byRank(10, 4)], // 同♠且恰好大 1
    };
    const engCut = mkEngine(cutHands, { p2: patrickCut }, 'p0');
    const rCut = engCut.playCards('p0', [cutHands.p0[0]!.id]);
    expect(rCut.ok && rCut.suspended).toBe(true);
    expect(engCut.currentAsk('p2')?.timeoutMs).toBe(ASK_TIMEOUT.INSTANT);

    // 硝烟【讲题】confirm=6000ms, proxyPlay=10000ms
    const xyHands = {
      p0: [byRankSuit(5, 0), ...byRank(9, 4)],
      p1: [byRankSuit(6, 0), ...byRank(10, 4)],
    };
    const engXy = mkEngine(xyHands, { p1: xiaoYan }, 'p0');
    engXy.playCards('p0', [xyHands.p0[0]!.id]);
    const xyConfirm = engXy.currentAsk('p1')!;
    expect(xyConfirm.timeoutMs).toBe(ASK_TIMEOUT.QUICK);
    engXy.resolveAsk('p1', { askId: xyConfirm.askId!, choice: 'yes' });
    const xyTarget = engXy.currentAsk('p1')!;
    engXy.resolveAsk('p1', { askId: xyTarget.askId!, targetPlayerId: 'p0' });
    const xyProxy = engXy.currentAsk('p0')!;
    expect(xyProxy.kind).toBe('proxyPlay');
    expect(xyProxy.timeoutMs).toBe(ASK_TIMEOUT.NORMAL);

    // 嘟嘟可【星枢】排序 = 0ms
    const engDukko = mkEngine({ p0: byRank(9, 5), p1: byRank(10, 5) }, { p0: dukko }, 'p0');
    expect(engDukko.currentAsk('p0')?.timeoutMs).toBe(ASK_TIMEOUT.UNLIMITED);
  });
});
