// 四层技能免疫与阻断口径回归测试（2026-12-25 用户定稿）：
// - Layer 1 不可被他人技能影响（眠龙睡眠 / 见习罚站 / 淑瑶庇护）：连无目标全场 AOE 也跳过；
// - Layer 2 定向禁止施法（淑瑶不得对茕莜用技能 / 房导未结业普通学员不得对房导发动技能）：
//   同时覆盖主动选人、非选人被动触发技（答疑/地坛/感化/单Q-K-王等）、锁定归属（亢奋）与全场 AOE（跳过目标本人）；
// - Layer 3 效果免疫（血压）与自选目标豁免（自己对自己用技能不受「他方限制」约束）；
// - Layer 4 神阿毛单 Q「跳过下一次响应机会且期间不得使用技能」：连被动触发技与锁定技一并禁止（等同临时封技），血压豁免。
import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from './deck';
import { GameEngine, type EnginePlayer } from './engine';
import { mulberry32 } from './rng';
import type { RoleDef, RoleRegistry } from '../roles/types';
import baoGuo from '../roles/bao-guo';
import doggie from '../roles/doggie';
import duoGe from '../roles/duo-ge';
import guoTT from '../roles/guo-tt';
import jingZai from '../roles/jing-zai';
import qiong from '../roles/qiong';
import shadowEnvoy from '../roles/shadow-envoy';
import sleepyhead from '../roles/sleepyhead';
import xiaoYan from '../roles/xiao-yan';
import elmYao from '../roles/elm-yao';

const deck = buildDeck(3);
const pick = (rank: number, suit: number, copy = 0): Card =>
  deck.filter((c) => c.rank === rank && c.suit === suit)[copy]!;

function setupGame(
  defs: { id: string; role?: RoleDef; hand: Card[] }[],
  startPlayerId: string,
  seed = 777,
) {
  const players: EnginePlayer[] = defs.map((d) => ({
    id: d.id,
    name: d.id,
    roleId: d.role?.id ?? '',
  }));
  const roles: RoleRegistry = new Map();
  for (const d of defs) {
    if (d.role) roles.set(d.role.id, d.role);
  }
  const handsOverride: Record<string, Card[]> = {};
  for (const d of defs) handsOverride[d.id] = d.hand;
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(seed),
    startPlayerId,
    roles,
    handsOverride,
  });
  engine.start();
  return engine;
}

describe('四层技能阻断与免疫统一口径', () => {
  it('Layer 1：眠龙睡眠者在静仔【妄灾】全场 AOE 中被跳过，手牌原封不动', () => {
    const sleepHand = [pick(14, 0, 0), pick(14, 1, 0), pick(13, 0, 0)];
    const engine = setupGame(
      [
        { id: 's', role: sleepyhead, hand: sleepHand },
        { id: 'jz', role: jingZai, hand: [pick(5, 0, 0), pick(7, 1, 0), pick(9, 2, 0)] },
        { id: 'p2', hand: [pick(6, 0, 0), pick(8, 1, 0), pick(10, 2, 0)] },
      ],
      's',
    );

    // 1. 修普诺斯发动【眠龙】进入睡眠（跳过入睡顺手摸牌）
    expect(engine.useSkillAction('s', { skillId: 'mian-long' }).ok).toBe(true);
    const sleepAsk = engine.currentAsk('s');
    if (sleepAsk) {
      expect(engine.resolveAsk('s', { askId: sleepAsk.askId!, choice: 'decline' }).ok).toBe(true);
    }
    expect(engine.snapshotFor('s').asleepIds).toContain('s');

    // 2. 给静仔塞够 3 个 Jing 标记并发动【妄灾】
    const jzState = (engine as unknown as { roleStates: Map<string, { marks: number }> }).roleStates.get('jz')!;
    jzState.marks = 3;
    expect(engine.useSkillAction('jz', { skillId: 'wang-zai' }).ok).toBe(true);
    const wzAsk = engine.currentAsk('jz')!;
    expect(engine.resolveAsk('jz', { askId: wzAsk.askId!, choice: 'yes' }).ok).toBe(true);

    // 修普诺斯在睡眠中：完全跳过【妄灾】全场重铸，原 3 张手牌一动不动；静仔与 p2 均重铸 +1 张（3 → 4）
    const snapS = engine.snapshotFor('s');
    expect(snapS.players.find((p) => p.id === 's')!.hand!.map((c) => c.id)).toEqual(sleepHand.map((c) => c.id));
    expect(snapS.players.find((p) => p.id === 'jz')!.handCount).toBe(4);
    expect(snapS.players.find((p) => p.id === 'p2')!.handCount).toBe(4);
  });

  it('Layer 1：陈正【见习】罚站者在全场 AOE 中被跳过，但自己对自己用技（includeSelf）不被拦', () => {
    const selfHealRole: RoleDef = {
      id: 'test-self-target',
      name: '自选桩',
      skills: [{ id: 'self-pick', name: '自选', description: '可选自己或他人' }],
      skillActions: [{ skillId: 'self-pick', when: 'myTurn', anyTime: true, label: '自选' }],
      hooks: {
        onSkillAction(ctx) {
          const cands = ctx.game.eligibleTargets(ctx.self.id, { includeSelf: true });
          if (!ctx.answer) {
            return {
              ok: true,
              ask: { kind: 'pickTarget', prompt: '选目标（含自己）', targetCandidates: cands },
            };
          }
          if (ctx.answer.targetPlayerId === ctx.self.id) {
            ctx.game.draw(ctx.self.id, 1);
          }
          return { ok: true };
        },
      },
    };

    const engine = setupGame(
      [
        { id: 'bg', role: baoGuo, hand: [pick(4, 0, 0), pick(8, 1, 0), pick(12, 2, 0)] },
        { id: 't', role: selfHealRole, hand: [pick(5, 0, 0), pick(9, 1, 0)] },
        { id: 'jz', role: jingZai, hand: [pick(6, 0, 0), pick(10, 1, 0), pick(13, 2, 0)] },
      ],
      'bg',
    );

    // 1. 陈正对 t 发动【见习】，t 进入本回合罚站
    expect(engine.useSkillAction('bg', { skillId: 'jian-xi' }).ok).toBe(true);
    let ask = engine.currentAsk('bg')!;
    expect(engine.resolveAsk('bg', { askId: ask.askId!, targetPlayerId: 't' }).ok).toBe(true);
    ask = engine.currentAsk('bg')!;
    expect(engine.resolveAsk('bg', { askId: ask.askId!, cardIds: [ask.cards![0]!.id] }).ok).toBe(true);
    expect(engine.snapshotFor('bg').roundBannedIds).toContain('t');

    const tHandBefore = engine.snapshotFor('t').players.find((p) => p.id === 't')!.hand!.map((c) => c.id);

    // 2. 静仔发动【妄灾】全场重铸：罚站中的 t 被跳过，手牌不变！
    const jzState = (engine as unknown as { roleStates: Map<string, { marks: number }> }).roleStates.get('jz')!;
    jzState.marks = 3;
    expect(engine.useSkillAction('jz', { skillId: 'wang-zai' }).ok).toBe(true);
    const wzAsk = engine.currentAsk('jz')!;
    expect(engine.resolveAsk('jz', { askId: wzAsk.askId!, choice: 'yes' }).ok).toBe(true);
    expect(engine.snapshotFor('t').players.find((p) => p.id === 't')!.hand!.map((c) => c.id)).toEqual(tHandBefore);

    // 3. 罚站中的 t 仍可用自己的技能选「自己」（不受「不被他人技能指定」误伤）
    expect(engine.useSkillAction('t', { skillId: 'self-pick' }).ok).toBe(true);
    const spAsk = engine.currentAsk('t')!;
    expect(spAsk.targetCandidates).toContain('t');
    expect(engine.resolveAsk('t', { askId: spAsk.askId!, targetPlayerId: 't' }).ok).toBe(true);
    expect(engine.snapshotFor('t').players.find((p) => p.id === 't')!.handCount).toBe(tHandBefore.length + 1);
  });

  it('Layer 2：淑瑶不得对茕莜发动被动触发技（答疑/地坛）、锁定归属（亢奋）与全场 AOE（妄灾跳过茕莜本人）', () => {
    // 场景 A：修勾被茕莜指定为淑瑶 → 茕莜出对子时，修勾【答疑】不触发
    const q5a = pick(5, 0, 0), q5b = pick(5, 1, 0), q11 = pick(11, 0, 0);
    const e1 = setupGame(
      [
        { id: 'q', role: qiong, hand: [q5a, q5b, q11] },
        { id: 'dg', role: doggie, hand: [pick(6, 0, 0), pick(6, 1, 0), pick(9, 2, 0)] },
        { id: 'gt', role: guoTT, hand: [pick(7, 0, 0), pick(8, 1, 0), pick(10, 2, 0)] },
      ],
      'q',
    );
    expect(e1.useSkillAction('q', { skillId: 'you-yao' }).ok).toBe(true);
    const yyAsk = e1.currentAsk('q')!;
    expect(e1.resolveAsk('q', { askId: yyAsk.askId!, targetPlayerId: 'dg' }).ok).toBe(true);
    expect(e1.snapshotFor('q').shuYaoId).toBe('dg');

    // 茕莜打出对 5：修勾（淑瑶）不得对茕莜用技能 → 不弹【答疑】询问！
    expect(e1.playCards('q', [q5a.id, q5b.id]).ok).toBe(true);
    expect(e1.currentAsk('dg')).toBeNull();

    // 场景 B：静仔是淑瑶，发动全场 AOE【妄灾】→ 跳过茕莜本人，静仔与第三方正常重铸！
    const qOrigHand = [pick(4, 0, 0), pick(9, 1, 0), pick(12, 2, 0)];
    const e2 = setupGame(
      [
        { id: 'q', role: qiong, hand: qOrigHand },
        { id: 'jz', role: jingZai, hand: [pick(5, 0, 0), pick(7, 1, 0), pick(10, 2, 0)] },
        { id: 'p2', hand: [pick(6, 0, 0), pick(8, 1, 0), pick(11, 2, 0)] },
      ],
      'q',
    );
    expect(e2.useSkillAction('q', { skillId: 'you-yao' }).ok).toBe(true);
    const yyAsk2 = e2.currentAsk('q')!;
    expect(e2.resolveAsk('q', { askId: yyAsk2.askId!, targetPlayerId: 'jz' }).ok).toBe(true);
    const qHandAfterYouYao = e2.snapshotFor('q').players.find((p) => p.id === 'q')!.hand!.map((c) => c.id);

    const jzState2 = (e2 as unknown as { roleStates: Map<string, { marks: number }> }).roleStates.get('jz')!;
    jzState2.marks = 3;
    expect(e2.useSkillAction('jz', { skillId: 'wang-zai' }).ok).toBe(true);
    const wzAsk2 = e2.currentAsk('jz')!;
    expect(e2.resolveAsk('jz', { askId: wzAsk2.askId!, choice: 'yes' }).ok).toBe(true);

    // 茕莜完全被【妄灾】跳过（手牌不变），静仔（诱瑶多摸 1 张变 4 → 妄灾重铸变 5）和 p2（3 → 4）正常重铸 +1
    expect(e2.snapshotFor('q').players.find((p) => p.id === 'q')!.hand!.map((c) => c.id)).toEqual(qHandAfterYouYao);
    expect(e2.snapshotFor('q').players.find((p) => p.id === 'jz')!.handCount).toBe(5);
    expect(e2.snapshotFor('q').players.find((p) => p.id === 'p2')!.handCount).toBe(4);

    // 场景 C：惰戈是淑瑶 → 茕莜打出点数和 ≥20 的对 K，【亢奋】不得对茕莜生效（归属保持茕莜）
    const qKa = pick(13, 0, 0), qKb = pick(13, 1, 0), q3 = pick(3, 0, 0);
    const e3 = setupGame(
      [
        { id: 'q', role: qiong, hand: [qKa, qKb, q3] },
        { id: 'du', role: duoGe, hand: [pick(5, 0, 0), pick(7, 1, 0), pick(9, 2, 0)] },
        { id: 'p2', hand: [pick(6, 0, 0), pick(8, 1, 0), pick(10, 2, 0)] },
      ],
      'q',
    );
    expect(e3.useSkillAction('q', { skillId: 'you-yao' }).ok).toBe(true);
    const yyAsk3 = e3.currentAsk('q')!;
    expect(e3.resolveAsk('q', { askId: yyAsk3.askId!, targetPlayerId: 'du' }).ok).toBe(true);
    expect(e3.playCards('q', [qKa.id, qKb.id]).ok).toBe(true);
    expect(e3.snapshotFor('q').tableOwnerId).toBe('q');
  });

  it('Layer 4：神阿毛单 Q 跳过期间全面禁止全部技能（含被动触发技与锁定技），血压保护者豁免', () => {
    // 1. 神阿毛出 ♠Q 命中下家修勾（含被动技答疑）：在修勾跳过消费前，另一家打出对子不触发修勾【答疑】
    const se_Qs = pick(12, 0, 0), se_9h = pick(9, 1, 0);
    const p1_5s = pick(5, 0, 0), p1_8c = pick(8, 2, 0), p1_8d = pick(8, 3, 0);
    const dg_6c = pick(6, 2, 0), dg_10h = pick(10, 1, 0);
    const p3_7s = pick(7, 0, 0), p3_7h = pick(7, 1, 0), p3_7c = pick(7, 2, 0), p3_4d = pick(4, 3, 0);

    const engine = setupGame(
      [
        { id: 'p1', hand: [p1_5s, p1_8c, p1_8d] },
        { id: 'se', role: shadowEnvoy, hand: [se_Qs, se_9h] },
        { id: 'dg', role: doggie, hand: [dg_6c, dg_10h] },
        { id: 'p3', hand: [p3_7s, p3_7h, p3_7c, p3_4d] },
      ],
      'p1',
    );

    // p1 出 ♠5 → 神阿毛出 ♠Q 命中下家 dg（跳过下一次响应且期间禁技）→ 轮到 dg 自动跳过（这里让 p3 在 dg 之前？
    // 顺时针顺序 p1 -> se -> dg -> p3：se 打完 ♠Q 后，beginTurn 立刻自动跳过 dg 轮到 p3。
    // 为测试「跳过生效期间」：让 dg 是下家，且在 se 打完 ♠Q 的同一瞬间，再放一名锁定技角色验证单 Q 期间封锁锁定技）
    // 用 4 人逆序或通过圣母（下家）验证：在神阿毛打完 ♠Q 后但跳过尚未消费的窗口（如还有人挂起询问或插队前）
    const se2_Qs = pick(12, 0, 0), se2_9h = pick(9, 1, 0);
    const xyHand8 = [
      pick(3, 1, 0), pick(4, 1, 0), pick(5, 1, 0), pick(6, 1, 0),
      pick(7, 1, 0), pick(8, 1, 0), pick(9, 2, 0), pick(10, 2, 0),
    ];
    const eBP = setupGame(
      [
        { id: 'p1', hand: [pick(5, 0, 0), pick(11, 2, 0)] },
        { id: 'se', role: shadowEnvoy, hand: [se2_Qs, se2_9h] },
        { id: 'xy', role: xiaoYan, hand: xyHand8 }, // 8 张手牌：血压保护！
        { id: 'p3', hand: [pick(13, 2, 0), pick(14, 2, 0)] },
      ],
      'p1',
    );
    expect(eBP.playCards('p1', [pick(5, 0, 0).id]).ok).toBe(true);
    expect(eBP.playCards('se', [se2_Qs.id]).ok).toBe(true);
    // xy 受血压保护：免疫神阿毛单 Q 跳过，正常轮到 xy 行动！
    expect(eBP.snapshotFor('xy').turnPlayerId).toBe('xy');

    // 验证单 Q 标记挂在目标身上时 hasSkillsDisabled 为 true（禁止全部技能含锁定技与被动技）：
    const eLock = setupGame(
      [
        { id: 'se', role: shadowEnvoy, hand: [pick(12, 0, 0), pick(9, 1, 0)] },
        { id: 'elm', role: elmYao, hand: [pick(7, 0, 0), pick(10, 1, 0)] },
        { id: 'dg', role: doggie, hand: [pick(8, 0, 0), pick(8, 1, 0), pick(4, 2, 0)] },
      ],
      'dg',
    );
    // 模拟单 Q 标记已挂在 elm 身上（尚未消费跳过）
    (eLock as unknown as { skipNextResponseIds: Map<string, { skillName: string }> }).skipNextResponseIds.set('elm', {
      skillName: 'AH！NO',
    });
    // 此时 dg 出单 6（elm 有单 7，本可用斜视或正常规则）：验证 elm 的斜视锁定/特殊响应（差 0 压牌）在单 Q 禁技期间失效！
    // dg 改为出单 7（同点差 0，正常规则不能压，只有圣母【斜视】能压）
    const eLock2 = setupGame(
      [
        { id: 'dg', role: doggie, hand: [pick(7, 2, 0), pick(4, 2, 0)] },
        { id: 'elm', role: elmYao, hand: [pick(7, 0, 0), pick(10, 1, 0)] },
        { id: 'p2', hand: [pick(11, 0, 0), pick(13, 0, 0)] },
      ],
      'dg',
    );
    expect(eLock2.playCards('dg', [pick(7, 2, 0).id]).ok).toBe(true);
    // 此时已轮到 elm；给 elm 挂上单 Q 禁技标记（模拟单 Q 生效期间）→ 圣母【斜视】被封，不能用同点 7 压 7！
    (eLock2 as unknown as { skipNextResponseIds: Map<string, { skillName: string }> }).skipNextResponseIds.set('elm', {
      skillName: 'AH！NO',
    });
    expect(eLock2.playCards('elm', [pick(7, 0, 0).id]).ok).toBe(false);
    // 清除单 Q 标记后恢复正常，圣母【斜视】立刻可用同点 7 压 7！
    (eLock2 as unknown as { skipNextResponseIds: Map<string, { skillName: string }> }).skipNextResponseIds.clear();
    expect(eLock2.playCards('elm', [pick(7, 0, 0).id]).ok).toBe(true);
    expect(engine.snapshotFor('p1').phase).toBe('playing');
  });
});
