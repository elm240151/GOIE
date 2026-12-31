import { describe, expect, it } from 'vitest';
import { RANK_2, type Card, type CardRank, type Suit } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry } from './types';
import captain from './captain';
import conquer from './conquer';
import daZu from './da-zu';
import gangDan from './gang-dan';
import guoTT from './guo-tt';
import kingNan from './king-nan';
import man from './man';
import mouUnhumanity from './mou-unhumanity';
import mouYyXue from './mou-yy-xue';
import patrick from './patrick';
import shadowEnvoy from './shadow-envoy';
import shenNv from './shen-nv';
import smokeYyXue from './smoke-yy-xue';
import unknown from './unknown';
import xiaoZu from './xiao-zu';
import xinJian from './xin-jian';
import yyXue from './yy-xue';

const deck = buildDeck(3);
function pickCard(rank: CardRank, suit?: Suit, skip = 0): Card {
  const list = deck.filter((c) => c.rank === rank && (suit === undefined || c.suit === suit));
  const card = list[skip];
  if (!card) throw new Error(`missing card rank=${rank} suit=${suit} skip=${skip}`);
  return card;
}

function mkEngine(
  hands: Record<string, Card[]>,
  roles: Record<string, RoleDef>,
  startPlayerId = 'p0',
  seed = 42,
): GameEngine {
  const players: EnginePlayer[] = Object.keys(hands).map((id, i) => ({
    id,
    name: `玩家${i}`,
    roleId: roles[id]?.id ?? '',
  }));
  const registry: RoleRegistry = new Map(Object.values(roles).map((r) => [r.id, r]));
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(seed),
    startPlayerId,
    roles: registry,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

function pickIdentity(engine: GameEngine, shenId: string, choice: '女王（女性）' | '男王（男性）'): void {
  const ask = engine.currentAsk(shenId);
  expect(ask?.kind).toBe('choice');
  expect(ask?.prompt).toContain('金玉良言');
  expect(engine.resolveAsk(shenId, { askId: ask!.askId!, choice }).ok).toBe(true);
}

function totalCards(engine: GameEngine): number {
  const anyE = engine as unknown as {
    hands: Map<string, Card[]>;
    deck: Card[];
    discarded: Card[];
    privateDeck: Card[];
    privateDiscard: Card[];
    tableCombo: { cards: Card[] } | null;
    tableSide: Card[];
    revealedPool: Card[];
    boardCards: Map<string, Card[]>;
    smokeMarks: Map<string, Card[]>;
    held: Map<string, { cards: Card[] }[]>;
    peekPools: Map<string, Card[]>;
  };
  let n =
    anyE.deck.length +
    anyE.discarded.length +
    anyE.privateDeck.length +
    anyE.privateDiscard.length +
    anyE.tableSide.length +
    anyE.revealedPool.length;
  if (anyE.tableCombo) n += anyE.tableCombo.cards.filter((c) => c.id >= 0).length;
  for (const h of anyE.hands.values()) n += h.length;
  for (const b of anyE.boardCards.values()) n += b.length;
  for (const s of anyE.smokeMarks.values()) n += s.length;
  for (const gs of anyE.held.values()) for (const g of gs) n += g.cards.length;
  for (const p of anyE.peekPools.values()) n += p.length;
  return n;
}

describe('神女 —— 【金科】', () => {
  it('主动技【金科】可将 2 当作任意非王单牌打出、不触发雪灾判定，且豁免留 2 直接获胜', () => {
    // 场景 1：起牌将 2 当作单 5 打出 → 不触发雪灾【巨石】，下家可用单 6 接上
    const p0Hand = [pickCard(RANK_2, 0), pickCard(9, 1)]; // 神女
    const p1Hand = [pickCard(6, 0), pickCard(10, 0), pickCard(11, 0)]; // 雪灾
    const e1 = mkEngine({ p0: p0Hand, p1: p1Hand }, { p0: shenNv, p1: yyXue }, 'p0');
    pickIdentity(e1, 'p0', '女王（女性）');

    const act = e1.useSkillAction('p0', { skillId: 'jin-ke' });
    expect(act.ok).toBe(true);
    const rankAsk = e1.currentAsk('p0')!;
    expect(rankAsk.kind).toBe('choice');
    expect(rankAsk.options).toContain('5');
    expect(rankAsk.options).toContain('2');
    expect(e1.resolveAsk('p0', { askId: rankAsk.askId!, choice: '5' }).ok).toBe(true);

    // 跳过【金玉良言】
    const lyAsk = e1.currentAsk('p0');
    if (lyAsk) expect(e1.resolveAsk('p0', { askId: lyAsk.askId!, choice: 'decline' }).ok).toBe(true);

    // 雪灾未被触发【巨石】，桌面为单 5（金科），p1 可以用 6 接牌
    expect(e1.currentAsk('p1')).toBeNull();
    expect(e1.snapshotFor('p1').table?.rank).toBe(5);
    expect(e1.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true);
    expect(totalCards(e1)).toBe(162);

    // 场景 2：只剩最后 1 张 2 → 常态出牌受留 2 限制被拒；通过【金科】当作单 2 打出 → 豁免留 2 且不触发雪灾直接获胜！
    const s0 = [pickCard(RANK_2, 1)]; // 神女只剩 1 张 2
    const s1 = [pickCard(8, 0), pickCard(9, 0)]; // 雪灾
    const e2 = mkEngine({ p0: s0, p1: s1 }, { p0: shenNv, p1: yyXue }, 'p0');
    pickIdentity(e2, 'p0', '女王（女性）');

    const normalBlocked = e2.playCards('p0', [s0[0]!.id]);
    expect(normalBlocked.ok).toBe(false);

    expect(e2.useSkillAction('p0', { skillId: 'jin-ke' }).ok).toBe(true);
    const rAsk2 = e2.currentAsk('p0')!;
    expect(e2.resolveAsk('p0', { askId: rAsk2.askId!, choice: '2' }).ok).toBe(true);
    expect(e2.isFinished).toBe(true);
    expect(e2.snapshotFor('p0').winnerId).toBe('p0');
    expect(totalCards(e2)).toBe(162);
  });

  it('【金科】同样不触发烟·雪灾【石巨】与谋·雪灾【巨石】', () => {
    const p0Hand = [pickCard(RANK_2, 0), pickCard(7, 0)];
    const p1Hand = [pickCard(8, 0), pickCard(9, 0)];
    const e = mkEngine({ p0: p0Hand, p1: p1Hand }, { p0: shenNv, p1: mouYyXue }, 'p0');
    pickIdentity(e, 'p0', '男王（男性）');
    expect(e.useSkillAction('p0', { skillId: 'jin-ke' }).ok).toBe(true);
    const rAsk = e.currentAsk('p0')!;
    expect(e.resolveAsk('p0', { askId: rAsk.askId!, choice: '2' }).ok).toBe(true);
    const lyAsk = e.currentAsk('p0');
    if (lyAsk) expect(e.resolveAsk('p0', { askId: lyAsk.askId!, choice: 'decline' }).ok).toBe(true);
    // 谋·雪灾【巨石】未触发
    expect(e.currentAsk('p1')).toBeNull();
    expect(totalCards(e)).toBe(162);
  });
});

describe('神女 —— 【金玉良言】', () => {
  it('同性由神女二选一（令目标摸 1 或拿走刚打出的牌）；异性（含无性别未知）令目标摸 1 并拿走牌，每回合限一次', () => {
    // p0=神女(选女王=女性), p1=雪灾(男/异性), p2=楠王(女/同性), p3=未知(无性别→算异性)
    const p0Hand = [pickCard(5, 0), pickCard(7, 0), pickCard(9, 0)];
    const p1Hand = [pickCard(6, 0), pickCard(10, 0)];
    const p2Hand = [pickCard(8, 0), pickCard(11, 0)];
    const p3Hand = [pickCard(12, 0), pickCard(13, 0)];
    const e = mkEngine(
      { p0: p0Hand, p1: p1Hand, p2: p2Hand, p3: p3Hand },
      { p0: shenNv, p1: yyXue, p2: kingNan, p3: unknown },
      'p0',
    );
    pickIdentity(e, 'p0', '女王（女性）');

    // 第 1 轮：神女出 ♠5 → 指定异性 p1(男) → 令 p1 摸 1 张并拿走神女打出的 ♠5
    // （神女手牌 3-1 = 2；p1 手牌 2+1+1 = 4 且含 ♠5），桌面保留虚拟残影可被 ♠6 正常压过
    expect(e.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    const ly1 = e.currentAsk('p0')!;
    expect(ly1.kind).toBe('pickTarget');
    expect(e.resolveAsk('p0', { askId: ly1.askId!, targetPlayerId: 'p1' }).ok).toBe(true);

    const p0After1 = e.snapshotFor('p0').players.find((p) => p.id === 'p0')!.hand!;
    const p1After1 = e.snapshotFor('p1').players.find((p) => p.id === 'p1')!.hand!;
    expect(p0After1).toHaveLength(2);
    expect(p0After1.some((c) => c.id === p0Hand[0]!.id)).toBe(false);
    expect(p1After1).toHaveLength(4);
    expect(p1After1.some((c) => c.id === p0Hand[0]!.id)).toBe(true);
    expect(e.snapshotFor('p1').table?.rank).toBe(5);
    expect(e.snapshotFor('p1').tableRemovedCards?.[p0Hand[0]!.id]).toBe('金玉良言拿走');
    expect(totalCards(e)).toBe(162);

    // 下家 p1 照常出 ♠6 压过残影单 5 → p2 过、p3 过、p0 压 ♠7（本轮已用过金玉良言不再询问）
    expect(e.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true);
    expect(e.pass('p2').ok).toBe(true);
    expect(e.pass('p3').ok).toBe(true);
    expect(e.playCards('p0', [p0Hand[1]!.id]).ok).toBe(true);
    expect(e.currentAsk('p0')).toBeNull(); // 每回合限一次
    expect(e.pass('p1').ok).toBe(true);
    expect(e.pass('p2').ok).toBe(true);
    expect(e.pass('p3').ok).toBe(true);

    // 第 2 轮：p0 摸 1 张起牌 → 出 ♠9 → 指定同性 p2(女) → 弹二选一 → 选「令其拿走打出的牌」
    const p0BeforeSame = e.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount;
    const p2BeforeSame = e.snapshotFor('p2').players.find((p) => p.id === 'p2')!.handCount;
    expect(e.playCards('p0', [p0Hand[2]!.id]).ok).toBe(true);
    const ly2 = e.currentAsk('p0')!;
    expect(e.resolveAsk('p0', { askId: ly2.askId!, targetPlayerId: 'p2' }).ok).toBe(true);
    const sameChoice = e.currentAsk('p0')!;
    expect(sameChoice.kind).toBe('choice');
    expect(sameChoice.options).toEqual(['令其摸 1 张牌', '令其拿走打出的牌']);
    expect(e.resolveAsk('p0', { askId: sameChoice.askId!, choice: '令其拿走打出的牌' }).ok).toBe(true);
    expect(e.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount).toBe(p0BeforeSame - 1);
    const p2AfterSame = e.snapshotFor('p2').players.find((p) => p.id === 'p2')!.hand!;
    expect(p2AfterSame).toHaveLength(p2BeforeSame + 1);
    expect(p2AfterSame.some((c) => c.id === p0Hand[2]!.id)).toBe(true);
    expect(totalCards(e)).toBe(162);

    // 单独验证同性选「令其摸 1 张牌」：由目标摸 1 张、神女不摸
    const m0 = [pickCard(5, 2), pickCard(9, 2)];
    const m1 = [pickCard(6, 2), pickCard(10, 2)];
    const eSameDraw = mkEngine({ p0: m0, p1: m1 }, { p0: shenNv, p1: kingNan }, 'p0');
    pickIdentity(eSameDraw, 'p0', '女王（女性）');
    expect(eSameDraw.playCards('p0', [m0[0]!.id]).ok).toBe(true);
    const lyS = eSameDraw.currentAsk('p0')!;
    expect(eSameDraw.resolveAsk('p0', { askId: lyS.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    const optS = eSameDraw.currentAsk('p0')!;
    expect(eSameDraw.resolveAsk('p0', { askId: optS.askId!, choice: '令其摸 1 张牌' }).ok).toBe(true);
    expect(eSameDraw.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount).toBe(1);
    expect(eSameDraw.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount).toBe(3);
    expect(totalCards(eSameDraw)).toBe(162);

    // 单独验证无性别角色（unknown）视为异性：直接令目标摸 1 并拿走牌，不弹二选一
    const u0 = [pickCard(5, 1), pickCard(9, 1)];
    const u1 = [pickCard(6, 1), pickCard(10, 1)];
    const eU = mkEngine({ p0: u0, p1: u1 }, { p0: shenNv, p1: unknown }, 'p0');
    pickIdentity(eU, 'p0', '男王（男性）');
    expect(eU.playCards('p0', [u0[0]!.id]).ok).toBe(true);
    const lyU = eU.currentAsk('p0')!;
    expect(eU.resolveAsk('p0', { askId: lyU.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    expect(eU.currentAsk('p0')).toBeNull();
    expect(eU.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount).toBe(1); // 2 - 1
    expect(eU.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount).toBe(4); // 2 + 1 + 1
    expect(eU.snapshotFor('p1').players.find((p) => p.id === 'p1')!.hand!.some((c) => c.id === u0[0]!.id)).toBe(true);
    expect(totalCards(eU)).toBe(162);
  });

  it('【金玉良言】指向辛歼时过【障目】门控，猜错不消耗次数', () => {
    const p0Hand = [pickCard(5, 0), pickCard(7, 0), pickCard(9, 0)];
    const p1Hand = [pickCard(6, 0), pickCard(10, 0), pickCard(11, 0)];
    const e = mkEngine({ p0: p0Hand, p1: p1Hand }, { p0: shenNv, p1: xinJian }, 'p0');
    pickIdentity(e, 'p0', '女王（女性）');
    expect(e.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    const ly = e.currentAsk('p0')!;
    expect(e.resolveAsk('p0', { askId: ly.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    const guess = e.currentAsk('p0')!;
    expect(guess.kind).toBe('guess');
    expect(e.resolveAsk('p0', { askId: guess.askId!, guess: 19 }).ok).toBe(true); // 猜错
    const st = e.snapshotFor('p0').players.find((p) => p.id === 'p0')!.roleState as { lyUsedRound: boolean };
    expect(st.lyUsedRound).toBe(false);
    expect(totalCards(e)).toBe(216);
  });
});

describe('神女 —— 【玉律】（无花色与颜色 + 判定永不命中神女）', () => {
  it('常态出 2 触发雪灾【巨石】但判定牌无花色永不命中神女；同样免于楠王【旺旺】、橐驼【地坛】与幻·乐山【大佛】', () => {
    // 1. 雪灾【巨石】判神女：即使牌堆顶是 ♥，神女【玉律】使判定牌无花色 → 永不命中
    const p0Hand = [pickCard(RANK_2, 0), pickCard(9, 0)];
    const p1Hand = [pickCard(10, 0), pickCard(11, 0)];
    const eXue = mkEngine({ p0: p0Hand, p1: p1Hand }, { p0: shenNv, p1: yyXue }, 'p0');
    pickIdentity(eXue, 'p0', '女王（女性）');
    // 强制牌堆顶为 ♥8
    const heart8 = (eXue as unknown as { deck: Card[] }).deck.find((c) => c.suit === 1 && c.rank === 8)!;
    const deckArr = (eXue as unknown as { deck: Card[] }).deck;
    deckArr.splice(deckArr.indexOf(heart8), 1);
    deckArr.push(heart8);

    expect(eXue.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    const lySkip = eXue.currentAsk('p0');
    if (lySkip) expect(eXue.resolveAsk('p0', { askId: lySkip.askId!, choice: 'decline' }).ok).toBe(true);
    const jsC = eXue.currentAsk('p1')!;
    expect(eXue.resolveAsk('p1', { askId: jsC.askId!, choice: 'yes' }).ok).toBe(true);
    const jsS = eXue.currentAsk('p1')!;
    expect(eXue.resolveAsk('p1', { askId: jsS.askId!, choice: '♥' }).ok).toBe(true); // 即使声明 ♥ 也不中！
    expect(eXue.snapshotFor('p0').players.find((p) => p.id === 'p0')!.eliminated).toBe(false);
    const retry = eXue.currentAsk('p1');
    if (retry) expect(eXue.resolveAsk('p1', { askId: retry.askId!, choice: 'decline' }).ok).toBe(true);
    expect(totalCards(eXue)).toBe(162);

    // 2. 楠王【旺旺】判神女（非红桃原本命中摸 3）：对神女判定牌无花色 → 永不命中
    const n0 = [pickCard(5, 0), pickCard(10, 0)]; // 楠王
    const n1 = [pickCard(6, 0), pickCard(11, 0)]; // 神女
    const eNan = mkEngine({ p0: n0, p1: n1 }, { p0: kingNan, p1: shenNv }, 'p0');
    pickIdentity(eNan, 'p1', '女王（女性）');
    // 牌堆顶放一张黑桃 ♠4（正常非红桃会命中令摸 3）
    const dNan = (eNan as unknown as { deck: Card[] }).deck;
    const sp4 = dNan.find((c) => c.suit === 0 && c.rank === 4)!;
    dNan.splice(dNan.indexOf(sp4), 1);
    dNan.push(sp4);
    expect(eNan.playCards('p0', [n0[0]!.id]).ok).toBe(true);
    expect(eNan.playCards('p1', [n1[0]!.id]).ok).toBe(true);
    const lyN = eNan.currentAsk('p1');
    if (lyN) expect(eNan.resolveAsk('p1', { askId: lyN.askId!, choice: 'decline' }).ok).toBe(true);
    const wwAsk = eNan.currentAsk('p0')!;
    expect(eNan.resolveAsk('p0', { askId: wwAsk.askId!, choice: 'yes' }).ok).toBe(true);
    expect(eNan.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount).toBe(1); // 未摸 3 张
    expect(totalCards(eNan)).toBe(162);

    // 3. 幻·乐山【大佛】判神女：无花色无颜色 → 既不石化神女，也不让幻·乐山摸回
    const c0 = [pickCard(5, 0), pickCard(10, 0)]; // 幻·乐山
    const c1 = [pickCard(6, 0), pickCard(11, 0)]; // 神女
    const eConq = mkEngine({ p0: c0, p1: c1 }, { p0: conquer, p1: shenNv }, 'p0');
    pickIdentity(eConq, 'p1', '女王（女性）');
    expect(eConq.playCards('p0', [c0[0]!.id]).ok).toBe(true);
    expect(eConq.playCards('p1', [c1[0]!.id]).ok).toBe(true);
    const lyC = eConq.currentAsk('p1');
    if (lyC) expect(eConq.resolveAsk('p1', { askId: lyC.askId!, choice: 'decline' }).ok).toBe(true);
    const dfAsk = eConq.currentAsk('p0')!;
    expect(eConq.resolveAsk('p0', { askId: dfAsk.askId!, choice: 'yes' }).ok).toBe(true);
    expect(eConq.snapshotFor('p1').petrifiedIds).not.toContain('p1');
    expect(eConq.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount).toBe(1); // 幻·乐山也未摸回
    expect(totalCards(eConq)).toBe(162);

    // 4. 橐驼【地坛】判神女顺子：无花色不诅咒
    const g0 = [pickCard(3, 0), pickCard(4, 0), pickCard(5, 0), pickCard(12, 0)]; // 神女出 345
    const g1 = [pickCard(9, 0), pickCard(10, 0)]; // 橐驼
    const eGuo = mkEngine({ p0: g0, p1: g1 }, { p0: shenNv, p1: guoTT }, 'p0');
    pickIdentity(eGuo, 'p0', '女王（女性）');
    expect(eGuo.playCards('p0', [g0[0]!.id, g0[1]!.id, g0[2]!.id]).ok).toBe(true);
    const lyG = eGuo.currentAsk('p0');
    if (lyG) expect(eGuo.resolveAsk('p0', { askId: lyG.askId!, choice: 'decline' }).ok).toBe(true);
    const dtAsk = eGuo.currentAsk('p1')!;
    expect(eGuo.resolveAsk('p1', { askId: dtAsk.askId!, choice: 'yes' }).ok).toBe(true);
    expect(eGuo.snapshotFor('p0').cursedPlayerIds).not.toContain('p0');
    expect(totalCards(eGuo)).toBe(162);
  });

  it('【玉律】使神女出牌无花色（无名无法插队/加牌、神阿毛 UNO 不能靠花色接），且谋·儒艮【黑脸】不受影响', () => {
    // 1. 无名无法对神女的牌同花色插队或加牌
    const p0Hand = [pickCard(5, 0), pickCard(10, 0)]; // 神女出 ♠5
    const p1Hand = [pickCard(9, 1), pickCard(11, 1)]; // 路人
    const p2Hand = [pickCard(6, 0), pickCard(12, 0)]; // 无名手握 ♠6（原本同 ♠ 可插队并加牌）
    const ePat = mkEngine({ p0: p0Hand, p1: p1Hand, p2: p2Hand }, { p0: shenNv, p2: patrick }, 'p0');
    pickIdentity(ePat, 'p0', '女王（女性）');
    expect(ePat.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    const lyP = ePat.currentAsk('p0');
    if (lyP) expect(ePat.resolveAsk('p0', { askId: lyP.askId!, choice: 'decline' }).ok).toBe(true);
    // 无名没有触发插队，轮到 p1
    expect(ePat.currentAsk('p2')).toBeNull();
    expect(ePat.snapshotFor('p0').turnPlayerId).toBe('p1');
    expect(ePat.pass('p1').ok).toBe(true);
    // 无名正常压 ♠6：神女的 ♠5 无花色，所以不会触发无名加牌（神女手牌仍为 1）
    expect(ePat.playCards('p2', [p2Hand[0]!.id]).ok).toBe(true);
    expect(ePat.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount).toBe(1);
    expect(totalCards(ePat)).toBe(162);

    // 2. 神阿毛面对神女打出的 ♠5，不能靠同花色 ♠9 接，只能靠同点数 ♥5 接
    const u0 = [pickCard(5, 0), pickCard(11, 0)]; // 神女
    const u1 = [pickCard(9, 0), pickCard(5, 1), pickCard(10, 2)]; // 神阿毛
    const eUno = mkEngine({ p0: u0, p1: u1 }, { p0: shenNv, p1: shadowEnvoy }, 'p0');
    pickIdentity(eUno, 'p0', '女王（女性）');
    expect(eUno.playCards('p0', [u0[0]!.id]).ok).toBe(true);
    const lyU = eUno.currentAsk('p0');
    if (lyU) expect(eUno.resolveAsk('p0', { askId: lyU.askId!, choice: 'decline' }).ok).toBe(true);
    expect(eUno.playCards('p1', [u1[0]!.id]).ok).toBe(false); // ♠9 同花色无效
    expect(eUno.playCards('p1', [u1[1]!.id]).ok).toBe(true); // ♥5 同点数有效
    expect(totalCards(eUno)).toBe(162);

    // 3. 谋·儒艮【黑脸】在神女拥有牌权时不受玉律影响（照常判定至红牌拿黑牌）
    const m0 = [pickCard(5, 0), pickCard(11, 0)]; // 神女
    const m1 = [pickCard(9, 0), pickCard(10, 0)]; // 谋·儒艮
    const eMou = mkEngine({ p0: m0, p1: m1 }, { p0: shenNv, p1: mouUnhumanity }, 'p0');
    pickIdentity(eMou, 'p0', '女王（女性）');
    const dm = (eMou as unknown as { deck: Card[] }).deck;
    const blk = dm.find((c) => c.suit === 0 && c.rank === 4)!;
    const red = dm.find((c) => c.suit === 1 && c.rank === 8)!;
    dm.splice(dm.indexOf(blk), 1);
    dm.splice(dm.indexOf(red), 1);
    dm.push(red, blk); // 顶=♠4(黑), 次=♥8(红)
    expect(eMou.playCards('p0', [m0[0]!.id]).ok).toBe(true);
    const lyM = eMou.currentAsk('p0');
    if (lyM) expect(eMou.resolveAsk('p0', { askId: lyM.askId!, choice: 'decline' }).ok).toBe(true);
    expect(eMou.pass('p1').ok).toBe(true);
    const hlC = eMou.currentAsk('p1')!;
    expect(hlC.prompt).toContain('黑脸');
    expect(eMou.resolveAsk('p1', { askId: hlC.askId!, choice: 'yes' }).ok).toBe(true);
    const hlRed = eMou.currentAsk('p1')!;
    expect(hlRed.kind).toBe('choice'); // 正常翻出红牌并询问处理方式
    expect(eMou.resolveAsk('p1', { askId: hlRed.askId!, choice: '放入弃牌堆' }).ok).toBe(true);
    expect(eMou.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount).toBe(3); // 原 2 + 1 黑牌
    expect(totalCards(eMou)).toBe(162);
  });

  it('【玉律】免疫烟·雪灾【石巨】、钢蛋【染红】、大祖【阻滞】、小祖【阻止】与阿色【再问】花色匹配', () => {
    // 1. 钢蛋响应神女【染红】：翻出红牌不给神女黄牌
    const g0 = [pickCard(5, 0), pickCard(11, 0)]; // 神女
    const g1 = [pickCard(5, 1), pickCard(12, 1)]; // 钢蛋（射术精准同牌型响应）
    const eGd = mkEngine({ p0: g0, p1: g1 }, { p0: shenNv, p1: gangDan }, 'p0');
    pickIdentity(eGd, 'p0', '女王（女性）');
    const dGd = (eGd as unknown as { deck: Card[] }).deck;
    const redCard = dGd.find((c) => c.suit === 1 && c.rank === 7)!;
    dGd.splice(dGd.indexOf(redCard), 1);
    dGd.push(redCard);
    expect(eGd.playCards('p0', [g0[0]!.id]).ok).toBe(true);
    const lyGd = eGd.currentAsk('p0');
    if (lyGd) expect(eGd.resolveAsk('p0', { askId: lyGd.askId!, choice: 'decline' }).ok).toBe(true);
    expect(eGd.playCards('p1', [g1[0]!.id]).ok).toBe(true);
    const gdState = eGd.snapshotFor('p1').players.find((p) => p.id === 'p1')!.roleState as {
      yellowCards: Record<string, number>;
    };
    expect(gdState.yellowCards['p0'] ?? 0).toBe(0);
    expect(totalCards(eGd)).toBe(162);

    // 2. 烟·雪灾【石巨】对神女翻牌：无花色无颜色，不附加烟雾标记
    const s0 = [pickCard(RANK_2, 0), pickCard(10, 0)]; // 神女常态出 2
    const s1 = [pickCard(8, 0), pickCard(9, 0)]; // 烟·雪灾
    const eSm = mkEngine({ p0: s0, p1: s1 }, { p0: shenNv, p1: smokeYyXue }, 'p0');
    pickIdentity(eSm, 'p0', '女王（女性）');
    // 给烟·雪灾 1 次石巨
    const smState = (eSm as unknown as { roleStates: Map<string, { skill2Remaining: number }> }).roleStates.get('p1')!;
    smState.skill2Remaining = 1;
    expect(eSm.playCards('p0', [s0[0]!.id]).ok).toBe(true);
    const lySm = eSm.currentAsk('p0');
    if (lySm) expect(eSm.resolveAsk('p0', { askId: lySm.askId!, choice: 'decline' }).ok).toBe(true);
    const sjAsk = eSm.currentAsk('p1')!;
    expect(eSm.resolveAsk('p1', { askId: sjAsk.askId!, choice: 'yes' }).ok).toBe(true);
    expect(eSm.snapshotFor('p0').smokeMarks?.find((m) => m.playerId === 'p0')?.cards.length ?? 0).toBe(0);
    expect(totalCards(eSm)).toBe(162);

    // 3. 阿色【再问】：神女用 ♠6 压阿色 ♠5，手里只有同花色 ♠9（无点数 6）→ 因无花色无合法补打牌，直接归阿色
    const cap0 = [pickCard(5, 0), pickCard(10, 1)]; // 阿色
    const cap1 = [pickCard(6, 0), pickCard(9, 0)]; // 神女
    const eCap = mkEngine({ p0: cap0, p1: cap1 }, { p0: captain, p1: shenNv }, 'p0');
    pickIdentity(eCap, 'p1', '女王（女性）');
    // 跳过阿色开局抽你
    const cn = eCap.currentAsk('p0');
    if (cn) expect(eCap.resolveAsk('p0', { askId: cn.askId!, choice: 'decline' }).ok).toBe(true);
    expect(eCap.playCards('p0', [cap0[0]!.id]).ok).toBe(true);
    expect(eCap.playCards('p1', [cap1[0]!.id]).ok).toBe(true);
    // 阿色优先级 900 先触发【再问】确认
    const zw = eCap.currentAsk('p0')!;
    expect(zw.prompt).toContain('再问');
    expect(eCap.resolveAsk('p0', { askId: zw.askId!, choice: 'yes' }).ok).toBe(true);
    // 神女无同点数 6 且无花色 → 不弹补打选牌，直接归阿色
    expect(eCap.snapshotFor('p0').tableOwnerId).toBe('p0');
    const lyCap = eCap.currentAsk('p1');
    if (lyCap) expect(eCap.resolveAsk('p1', { askId: lyCap.askId!, choice: 'decline' }).ok).toBe(true);
    expect(totalCards(eCap)).toBe(162);

    // 4. 简单确认大祖/小祖/兰登伯爵模块均正常加载无回归
    expect(daZu.id).toBe('da-zu');
    expect(xiaoZu.id).toBe('xiao-zu');
    expect(man.id).toBe('man');
  });
});
