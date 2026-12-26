import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { isUnoSingleBeat, parseCombo } from '../engine/combos';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry } from './types';
import shadowEnvoy from './shadow-envoy';

const deck = buildDeck(3);
const pick = (rank: number, suit: number, copy = 0): Card =>
  deck.filter((c) => c.rank === rank && c.suit === suit)[copy]!;
const jokerSmall = deck.find((c) => c.rank === 16)!;
const jokerBig = deck.find((c) => c.rank === 17)!;

function makeGame(
  hands: Record<string, Card[]> | undefined,
  startPlayerId = 'p0',
  extraRoles: Record<string, RoleDef> = {},
  seed = 109,
) {
  const ids = hands ? Object.keys(hands) : ['p0', 'p1', 'p2'];
  const players: EnginePlayer[] = ids.map((id) => ({
    id,
    name: id,
    roleId: extraRoles[id]?.id ?? (id === 'p0' ? shadowEnvoy.id : ''),
  }));
  const reg: RoleRegistry = new Map([[shadowEnvoy.id, shadowEnvoy]]);
  for (const r of Object.values(extraRoles)) reg.set(r.id, r);
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(seed),
    startPlayerId,
    roles: reg,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

describe('弥诺陶洛斯之勇：暗影之使 / 神阿毛（AH！NO + 勇者 + 乱战 + 不屈）', () => {
  it('起牌时自动从牌堆顶翻 1 张单牌作为起始牌；非单牌过牌免摸；单牌同花色/同点数响应；打单牌全员过回到自己时持续无限续摸', () => {
    // 1. 神阿毛先手起牌 → 自动翻牌堆顶 1 张牌作为桌面起始牌，严格 162 牌守恒；
    //    若神阿毛点过：第 1 次摸 1 张且回合仍留在自己手里（摸起来的牌可继续出），再点过则先问其余所有人，全员都接不上再交回神阿毛无限续摸
    const eLead = makeGame(
      {
        p0: [pick(3, 0), pick(4, 1)],
        p1: [pick(10, 0), pick(11, 0)],
        p2: [pick(12, 0), pick(13, 0)],
      },
      'p0',
    );
    const snapLead = eLead.snapshotFor('p0');
    expect(snapLead.table).not.toBeNull();
    expect(snapLead.table!.length).toBe(1);
    expect(snapLead.unoStarterAwaitingOthers).toBe(true);
    const allHand0 = snapLead.players.reduce((s, p) => s + p.handCount, 0);
    expect(allHand0 + snapLead.deckCount + snapLead.discardCount + snapLead.table!.cards.length).toBe(162);

    // 起牌第 1 次点过：摸 1 张（2 → 3）且回合留在 p0（仍可继续出牌）
    expect(eLead.pass('p0').ok).toBe(true);
    expect(eLead.snapshotFor('p0').turnPlayerId).toBe('p0');
    expect(eLead.snapshotFor('p0').unoDrawnThisTurn).toBe(true);
    expect(eLead.snapshotFor('p0').players[0]!.handCount).toBe(3);

    // 再点过：不重复摸牌，把起始牌依次交给 p1、p2 询问能否接牌
    expect(eLead.pass('p0').ok).toBe(true);
    expect(eLead.snapshotFor('p0').players[0]!.handCount).toBe(3);
    expect(eLead.snapshotFor('p0').turnPlayerId).toBe('p1');
    expect(eLead.pass('p1').ok).toBe(true);
    expect(eLead.snapshotFor('p0').turnPlayerId).toBe('p2');
    expect(eLead.pass('p2').ok).toBe(true);
    // 全员都接不上：回到 p0 进入无限续摸阶段
    expect(eLead.snapshotFor('p0').turnPlayerId).toBe('p0');
    expect(eLead.snapshotFor('p0').unoStarterAwaitingOthers).toBe(false);
    expect(eLead.pass('p0').ok).toBe(true);
    expect(eLead.snapshotFor('p0').turnPlayerId).toBe('p0');
    expect(eLead.snapshotFor('p0').players[0]!.handCount).toBe(4);

    // 2. 面对非单牌（对子）：网开一面过牌不摸牌
    const p1_5a = pick(5, 0), p1_5b = pick(5, 1), p1_13 = pick(13, 0);
    const ePair = makeGame(
      {
        p0: [pick(3, 0), pick(4, 0), pick(9, 2)],
        p1: [p1_5a, p1_5b, p1_13],
        p2: [pick(10, 0), pick(11, 0)],
      },
      'p1',
    );
    expect(ePair.playCards('p1', [p1_5a.id, p1_5b.id]).ok).toBe(true);
    expect(ePair.pass('p2').ok).toBe(true);
    expect(ePair.pass('p0').ok).toBe(true);
    expect(ePair.snapshotFor('p0').players[0]!.handCount).toBe(3); // 过非单牌不摸牌

    // 3. 别人打单牌 ♠7 → 神阿毛点过摸 1 张后，仍可在同一回合内直接出牌；
    //    神阿毛打出 ♠3 → 全员过回到神阿毛自己：本轮不结束！点过持续无限续摸！
    const p0_3s = pick(3, 0), p0_9h = pick(9, 1), p0_10d = pick(10, 3);
    const p1_7s = pick(7, 0), p1_12c = pick(12, 2);
    const p2_13c = pick(13, 2), p2_14c = pick(14, 2);
    const eUno = makeGame(
      {
        p0: [p0_3s, p0_9h, p0_10d],
        p1: [p1_7s, p1_12c],
        p2: [p2_13c, p2_14c],
      },
      'p1',
    );
    expect(eUno.playCards('p1', [p1_7s.id]).ok).toBe(true);
    expect(eUno.pass('p2').ok).toBe(true);
    // 神阿毛先点过摸 1 张（3 → 4），回合留在 p0，随后直接出 ♠3 响应！
    expect(eUno.pass('p0').ok).toBe(true);
    expect(eUno.snapshotFor('p0').turnPlayerId).toBe('p0');
    expect(eUno.snapshotFor('p0').unoDrawnThisTurn).toBe(true);
    expect(eUno.snapshotFor('p0').players[0]!.handCount).toBe(4);
    expect(eUno.playCards('p0', [p0_3s.id]).ok).toBe(true);
    expect(eUno.pass('p1').ok).toBe(true);
    expect(eUno.pass('p2').ok).toBe(true);

    // 回到神阿毛自己：桌面仍是 ♠3，没有收轮！
    expect(eUno.snapshotFor('p0').turnPlayerId).toBe('p0');
    expect(eUno.snapshotFor('p0').table?.cards[0]?.id).toBe(p0_3s.id);
    const hBefore = eUno.snapshotFor('p0').players[0]!.handCount;
    // 神阿毛点过摸 1 张：回合依然留在 p0 手里，直到摸到能接上为止！
    expect(eUno.pass('p0').ok).toBe(true);
    expect(eUno.snapshotFor('p0').turnPlayerId).toBe('p0');
    expect(eUno.snapshotFor('p0').players[0]!.handCount).toBe(hBefore + 1);
  });

  it('单 J 跨轮反转方向、单 Q 跳一次响应、单 K 摸 2 且仅跳过一次出牌、单王摸 4 且仅跳过一次出牌并按指定花色接牌（他人单王按颜色算）', () => {
    // 校验：他人打出的单王（未指定花色）按颜色匹配，不视作任意花色
    const smallTable = parseCombo([jokerSmall], defaultRules, false, true)!;
    const bigTable = parseCombo([jokerBig], defaultRules, false, true)!;
    expect(isUnoSingleBeat(pick(5, 0), smallTable, null)).toBe(true); // ♠ 黑桃匹配小王
    expect(isUnoSingleBeat(pick(5, 2), smallTable, null)).toBe(true); // ♣ 梅花匹配小王
    expect(isUnoSingleBeat(pick(5, 1), smallTable, null)).toBe(false); // ♥ 红桃不匹配小王
    expect(isUnoSingleBeat(pick(5, 3), bigTable, null)).toBe(true); // ♦ 方块匹配大王
    expect(isUnoSingleBeat(pick(5, 0), bigTable, null)).toBe(false); // ♠ 黑桃不匹配大王
    // 指定花色为 ♥ 时：只匹配 ♥（不再按任意花色或颜色）
    expect(isUnoSingleBeat(pick(5, 1), smallTable, 1)).toBe(true);
    expect(isUnoSingleBeat(pick(5, 0), smallTable, 1)).toBe(false);
    expect(isUnoSingleBeat(pick(5, 3), smallTable, 1)).toBe(false);

    const p0_Js = pick(11, 0), p0_Qs = pick(12, 0), p0_Ks = pick(13, 0), p0_2s = pick(15, 0), p0_9h = pick(9, 1), p0_8c = pick(8, 2);
    const p1_5s = pick(5, 0), p1_10c = pick(10, 2), p1_14c = pick(14, 2);
    const p2_6s = pick(6, 0), p2_10h = pick(10, 1), p2_14h = pick(14, 1);

    const engine = makeGame(
      {
        p0: [p0_Js, p0_Qs, p0_Ks, p0_2s, jokerSmall, p0_9h, p0_8c],
        p1: [p1_5s, p1_10c, p1_14c],
        p2: [p2_6s, p2_10h, p2_14h],
      },
      'p1',
    );

    // p1 出 ♠5 → p2 过 → p0 出 ♠J：出牌方向反转为 -1（逆时针），下家变为 p2！
    expect(engine.playCards('p1', [p1_5s.id]).ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.playCards('p0', [p0_Js.id]).ok).toBe(true);
    expect(engine.snapshotFor('p0').turnDirection).toBe(-1);
    expect(engine.snapshotFor('p0').turnPlayerId).toBe('p2');

    // p2、p1 过 → 回到 p0，p0 出 ♠Q → 逆时针下家 p2 被自动跳过一次响应，直接轮到 p1！
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.playCards('p0', [p0_Qs.id]).ok).toBe(true);
    expect(engine.snapshotFor('p0').turnPlayerId).toBe('p1');

    // p1 过 → 回到 p0，p0 出 ♠K → 逆时针下家 p2 摸 2 张且仅跳过这一次响应，直接轮到 p1（不是整回合禁出！）
    const p2Before = engine.snapshotFor('p0').players[2]!.handCount;
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.playCards('p0', [p0_Ks.id]).ok).toBe(true);
    expect(engine.snapshotFor('p0').players[2]!.handCount).toBe(p2Before + 2);
    expect(engine.snapshotFor('p0').roundPlayOnlyBannedIds).not.toContain('p2');
    expect(engine.snapshotFor('p0').turnPlayerId).toBe('p1');

    // p1 过 → 回到 p0，p0 出 ♠2 → 无转色询问（削弱生效），且 p2 的单 K 跳过已消费，正常轮到 p2 行动！
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.playCards('p0', [p0_2s.id]).ok).toBe(true);
    expect(engine.currentAsk('p0')).toBeNull();
    expect(engine.snapshotFor('p0').turnPlayerId).toBe('p2');

    // p2、p1 过 → 回到 p0，p0 出单王 → 问花色（选 ♥），p2 摸 4 张且仅跳过这一次响应、tableUnoSuit 设为 ♥，自动跳过 p2 轮到 p1
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.playCards('p0', [jokerSmall.id]).ok).toBe(true);
    const suitAsk = engine.currentAsk('p0')!;
    expect(suitAsk.kind).toBe('suit');
    const p2Before4 = engine.snapshotFor('p0').players[2]!.handCount;
    expect(engine.resolveAsk('p0', { askId: suitAsk.askId!, choice: '♥' }).ok).toBe(true);
    expect(engine.snapshotFor('p0').players[2]!.handCount).toBe(p2Before4 + 4);
    expect(engine.snapshotFor('p0').roundPlayOnlyBannedIds).not.toContain('p2');
    expect(engine.snapshotFor('p0').tableUnoSuit).toBe(1);
    expect(engine.snapshotFor('p0').turnPlayerId).toBe('p1');

    // p1 过 → 回到 p0：桌面单王指定花色为 ♥，p0 出 ♣8 被拒，出 ♥9 合法通过，且下一手正常轮到 p2（可响应 ♥10）！
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.snapshotFor('p0').turnPlayerId).toBe('p0');
    expect(engine.playCards('p0', [p0_8c.id]).ok).toBe(false);
    expect(engine.playCards('p0', [p0_9h.id]).ok).toBe(true);
    expect(engine.snapshotFor('p0').tableUnoSuit).toBeNull();
    expect(engine.snapshotFor('p0').turnPlayerId).toBe('p2');
    expect(engine.playCards('p2', [p2_10h.id]).ok).toBe(true);
  });

  it('常驻【AH！NO！】按钮：平时点提示仅 UNO 时点；报单点中免罚；超时未点罚摸 2 张', () => {
    const p0_3s = pick(3, 0), p0_9h = pick(9, 1);
    const p1_7s = pick(7, 0), p1_12c = pick(12, 2);
    const p2_13c = pick(13, 2), p2_14c = pick(14, 2);

    const e1 = makeGame(
      { p0: [p0_3s, p0_9h], p1: [p1_7s, p1_12c], p2: [p2_13c, p2_14c] },
      'p1',
    );
    // 平时（手牌 2 张）点 AH！NO！被拒并轻提示
    const early = e1.useSkillAction('p0', { skillId: 'ah-no' });
    expect(early.ok).toBe(false);
    if (!early.ok) expect(early.reason).toContain('1 张手牌');

    // p1 出 ♠7 → p2 过 → p0 出 ♠3 变成 1 张手牌（报单），触发 uno:window-started
    expect(e1.playCards('p1', [p1_7s.id]).ok).toBe(true);
    expect(e1.pass('p2').ok).toBe(true);
    const playRes = e1.playCards('p0', [p0_3s.id]);
    expect(playRes.ok).toBe(true);
    if (playRes.ok) {
      expect(playRes.events.some((ev) => ev.type === 'uno:window-started' && ev.playerId === 'p0')).toBe(true);
    }
    // 限时内拍下 AH！NO！→ 成功且后续 expireUnoCall 不再罚摸
    expect(e1.useSkillAction('p0', { skillId: 'ah-no' }).ok).toBe(true);
    e1.expireUnoCall('p0');
    expect(e1.snapshotFor('p0').players[0]!.handCount).toBe(1);

    // 超时未拍：expireUnoCall 罚摸 2 张（1 → 3）
    const e2 = makeGame(
      { p0: [p0_3s, p0_9h], p1: [p1_7s, p1_12c], p2: [p2_13c, p2_14c] },
      'p1',
    );
    expect(e2.playCards('p1', [p1_7s.id]).ok).toBe(true);
    expect(e2.pass('p2').ok).toBe(true);
    expect(e2.playCards('p0', [p0_3s.id]).ok).toBe(true);
    e2.expireUnoCall('p0');
    expect(e2.snapshotFor('p0').players[0]!.handCount).toBe(3);

    // 最后一张留王：不能以单王收尾，且点完【AH！NO！】后强制摸 1 张（1 → 2）
    const e3 = makeGame(
      { p0: [p0_3s, jokerSmall], p1: [p1_7s, p1_12c], p2: [p2_13c, p2_14c] },
      'p1',
    );
    expect(e3.playCards('p1', [p1_7s.id]).ok).toBe(true);
    expect(e3.pass('p2').ok).toBe(true);
    expect(e3.playCards('p0', [p0_3s.id]).ok).toBe(true);
    expect(e3.pass('p1').ok).toBe(true);
    expect(e3.pass('p2').ok).toBe(true);
    // 回到 p0 时只剩单张小王：直接出单王收尾被拒
    expect(e3.playCards('p0', [jokerSmall.id]).ok).toBe(false);
    // 点完【AH！NO！】后因最后一张是王，强制摸 1 张（1 → 2）
    expect(e3.useSkillAction('p0', { skillId: 'ah-no' }).ok).toBe(true);
    expect(e3.snapshotFor('p0').players[0]!.handCount).toBe(2);
  });

  it('【勇者】>15 觉醒【乱战】解锁顺子/炸弹；【不屈】>10 且无王异花色触发（有王不触发）', () => {
    // 1. 不屈：p0 持 11 张全黑桃手牌（无王），p1 打红桃 ♥5 → 触发【不屈】choice
    const p0Spades11 = deck.filter((c) => c.suit === 0).slice(0, 11);
    const p1_5h = pick(5, 1), p1_12c = pick(12, 2);
    const eBuQu = makeGame(
      { p0: p0Spades11, p1: [p1_5h, p1_12c], p2: [pick(13, 2), pick(14, 2)] },
      'p1',
    );
    expect(eBuQu.playCards('p1', [p1_5h.id]).ok).toBe(true);
    const bqAsk = eBuQu.currentAsk('p0')!;
    expect(bqAsk.kind).toBe('choice');
    expect(bqAsk.prompt).toContain('不屈');
    expect(eBuQu.resolveAsk('p0', { askId: bqAsk.askId!, choice: '令对方摸一张牌' }).ok).toBe(true);
    expect(eBuQu.snapshotFor('p0').players[1]!.handCount).toBe(2);

    // 2. 手牌带王不触发【不屈】
    const eWithJoker = makeGame(
      { p0: [...p0Spades11.slice(0, 10), jokerSmall], p1: [p1_5h, p1_12c], p2: [pick(13, 2), pick(14, 2)] },
      'p1',
    );
    expect(eWithJoker.playCards('p1', [p1_5h.id]).ok).toBe(true);
    expect(eWithJoker.currentAsk('p0')).toBeNull();

    // 3. 手牌 15 张过单牌摸 1 张变 16 张 → 觉醒【乱战】：
    //    - 打单牌时不弹【乱战】自接询问（防打扰）
    //    - 打三张及以上手牌（如 3 张 9 炸弹 ♠9♥9♣9）才弹【乱战】自接；放弃后全员过回到神阿毛不收轮，
    //      且可用含相同花色（♠/♥/♣）的单牌衔接（不含的 ♦ 被拒）
    const bomb9 = [pick(9, 0, 0), pick(9, 1, 0), pick(9, 2, 0)];
    const p0_3s = pick(3, 0, 0), p0_4d = pick(4, 3, 0), p0_6s = pick(6, 0, 0);
    const filler10 = deck
      .filter(
        (c) =>
          c.rank !== 9 &&
          c.rank !== 5 &&
          c.id !== p0_3s.id &&
          c.id !== p0_4d.id &&
          c.id !== p0_6s.id &&
          !isJoker(c),
      )
      .slice(0, 9);
    const p1_5s = pick(5, 0, 0), p1_13 = pick(13, 0, 0);
    const eAwake = makeGame(
      {
        p0: [...bomb9, p0_3s, p0_4d, p0_6s, ...filler10],
        p1: [p1_5s, p1_13],
        p2: [pick(10, 2, 0), pick(11, 2, 0)],
      },
      'p1',
    );
    expect(eAwake.playCards('p1', [p1_5s.id]).ok).toBe(true);
    expect(eAwake.pass('p2').ok).toBe(true);
    // 过单牌摸 1 张（15 → 16）→ 觉醒【乱战】！且留在当前回合可直接出牌
    expect(eAwake.pass('p0').ok).toBe(true);
    expect(eAwake.snapshotFor('p0').unoAwakenedIds).toContain('p0');

    // 觉醒后打单牌 ♠3：不弹【乱战】自接询问！
    expect(eAwake.playCards('p0', [p0_3s.id]).ok).toBe(true);
    expect(eAwake.currentAsk('p0')).toBeNull();
    expect(eAwake.pass('p1').ok).toBe(true);
    expect(eAwake.pass('p2').ok).toBe(true);

    // 回到 p0 后打出 3 张炸弹（♠9♥9♣9）：此时弹出【乱战】自接询问！
    expect(eAwake.playCards('p0', bomb9.map((c) => c.id)).ok).toBe(true);
    const sfAsk = eAwake.currentAsk('p0')!;
    expect(sfAsk).not.toBeNull();
    expect(sfAsk.kind).toBe('selfFollow');
    expect(sfAsk.prompt).toContain('乱战');

    // 放弃自接 → p1、p2 均过 → 不收轮，回合回到 p0！
    expect(eAwake.resolveAsk('p0', { askId: sfAsk.askId!, choice: 'decline' }).ok).toBe(true);
    expect(eAwake.pass('p1').ok).toBe(true);
    expect(eAwake.pass('p2').ok).toBe(true);
    expect(eAwake.snapshotFor('p0').turnPlayerId).toBe('p0');
    expect(eAwake.snapshotFor('p0').table?.length).toBe(3);

    // 衔接自己的 ♠9♥9♣9：方块 ♦4（不同花色）被拒；黑桃 ♠6（含相同花色）合法打出！
    expect(eAwake.playCards('p0', [p0_4d.id]).ok).toBe(false);
    expect(eAwake.playCards('p0', [p0_6s.id]).ok).toBe(true);
    expect(eAwake.currentAsk('p0')).toBeNull();
  });

  it('【AH！NO】不再免疫永久失技：失去技能后恢复正常出牌/过牌规则，单 J/Q/K/王与报单窗口均不再生效', () => {
    const stripRole: RoleDef = {
      id: 'test-strip-skills',
      name: '剥夺桩',
      skills: [{ id: 'strip', name: '剥夺', description: '令目标永久失去所有技能' }],
      skillActions: [{ skillId: 'strip', when: 'myTurn', anyTime: true, label: '剥夺' }],
      hooks: {
        onSkillAction(ctx) {
          ctx.game.loseAllSkills('p0', '测试剥夺 p0 所有技能');
          return { ok: true };
        },
      },
    };

    const p0_3s = pick(3, 0, 0), p0_Js = pick(11, 0, 0), p0_8s = pick(8, 0, 0), p0_8h = pick(8, 1, 0);
    const p1_7s = pick(7, 0, 0), p1_10c = pick(10, 2, 0), p1_12c = pick(12, 2, 0);
    const p2_13c = pick(13, 2, 0), p2_14c = pick(14, 2, 0);

    const engine = makeGame(
      {
        p0: [p0_3s, p0_Js, p0_8s, p0_8h],
        p1: [p1_7s, p1_10c, p1_12c],
        p2: [p2_13c, p2_14c],
      },
      'p1',
      { p1: stripRole },
    );

    // 剥夺 p0 全部技能（含一技能 AH！NO）
    expect(engine.useSkillAction('p1', { skillId: 'strip' }).ok).toBe(true);
    expect(engine.snapshotFor('p0').skillsLostIds).toContain('p0');

    // 1. p1 打 ♠7，p2 过 → 轮到 p0：不能再用同花色小单牌 ♠3 响应（UNO 规则已失效）
    expect(engine.playCards('p1', [p1_7s.id]).ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.playCards('p0', [p0_3s.id]).ok).toBe(false);

    // 2. p0 过单牌不再摸牌，直接正常结束回合；且 p1 拿到牌权新轮起牌
    const handBeforePass = engine.snapshotFor('p0').players[0]!.handCount;
    expect(engine.pass('p0').ok).toBe(true);
    expect(engine.snapshotFor('p0').players[0]!.handCount).toBe(handBeforePass);

    // 3. p0 失去技能后点击【AH！NO！】主动技直接被拒绝
    const ahRes = engine.useSkillAction('p0', { skillId: 'ah-no' });
    expect(ahRes.ok).toBe(false);

    // 4. 令 p0 正常起牌：桌面为空（不再自动翻起始单牌），可直接出对 8，也可单出 ♠J 且不再反转方向
    const engine2 = makeGame(
      {
        p0: [p0_Js, p0_8s, p0_8h],
        p1: [p1_10c, p1_12c],
        p2: [p2_13c, p2_14c],
      },
      'p1',
      { p1: stripRole },
    );
    expect(engine2.useSkillAction('p1', { skillId: 'strip' }).ok).toBe(true);
    // p1 出 ♣10 → p2 过 → p0 出 ♠J（正常大一级压 10）：不触发单 J 反转方向
    expect(engine2.playCards('p1', [p1_10c.id]).ok).toBe(true);
    expect(engine2.pass('p2').ok).toBe(true);
    expect(engine2.playCards('p0', [p0_Js.id]).ok).toBe(true);
    expect(engine2.snapshotFor('p0').turnDirection).toBe(1);
    expect(engine2.snapshotFor('p0').turnPlayerId).toBe('p1');

    // p1、p2 全过 → 正常收轮由 p0 摸牌起牌（不再无限续摸、也不再自动翻起始牌），并可直接打出对 8
    expect(engine2.pass('p1').ok).toBe(true);
    expect(engine2.pass('p2').ok).toBe(true);
    expect(engine2.snapshotFor('p0').turnPlayerId).toBe('p0');
    expect(engine2.snapshotFor('p0').table).toBeNull();
    expect(engine2.playCards('p0', [p0_8s.id, p0_8h.id]).ok).toBe(true);
    // 打完对 8 后剩 1 张手牌（刚摸的 1 张）：不再触发报单 3.5s 窗口或罚摸
    const handLeft = engine2.snapshotFor('p0').players[0]!.handCount;
    expect(handLeft).toBe(1);
    engine2.expireUnoCall('p0');
    expect(engine2.snapshotFor('p0').players[0]!.handCount).toBe(1);
  });
});

function isJoker(c: Card): boolean {
  return c.rank === 16 || c.rank === 17;
}
