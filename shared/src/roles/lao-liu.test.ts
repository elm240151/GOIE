import { describe, expect, it } from 'vitest';
import { JOKER_BIG, JOKER_SMALL, RANK_2, type Card, type CardRank, type Suit } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import csChampion from './cs-champion';
import daZu from './da-zu';
import diDi from './di-di';
import kingNan from './king-nan';
import laoLiu, { type LaoLiuState } from './lao-liu';
import man from './man';
import patrick from './patrick';
import shenNv from './shen-nv';
import tiger from './tiger';
import xiaoZu from './xiao-zu';
import xinJian from './xin-jian';
import yyXue from './yy-xue';
import type { RoleDef, RoleRegistry } from './types';

const allDeck = buildDeck(3);
function pickCard(rank: CardRank, suit?: Suit, skip = 0): Card {
  const list = allDeck.filter((c) => c.rank === rank && (suit === undefined || c.suit === suit));
  const card = list[skip];
  if (!card) throw new Error(`missing card rank=${rank} suit=${suit} skip=${skip}`);
  return card;
}

function mkEngine(
  hands: Record<string, Card[]>,
  roles: Record<string, RoleDef>,
  startPlayerId = 'p0',
  seed = 202,
): GameEngine {
  const ids = Object.keys(hands);
  const players: EnginePlayer[] = ids.map((id, i) => ({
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
    stagedDiscards: { cards: Card[] }[];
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
    anyE.revealedPool.length +
    anyE.stagedDiscards.reduce((s, e) => s + e.cards.length, 0);
  if (anyE.tableCombo) n += anyE.tableCombo.cards.filter((c) => c.id >= 0).length;
  for (const h of anyE.hands.values()) n += h.length;
  for (const b of anyE.boardCards.values()) n += b.length;
  for (const s of anyE.smokeMarks.values()) n += s.length;
  for (const gs of anyE.held.values()) for (const g of gs) n += g.cards.length;
  for (const p of anyE.peekPools.values()) n += p.length;
  return n;
}

/** 将指定牌置到公共牌堆顶（保证 162 牌守恒） */
function putOnDeckTop(engine: GameEngine, card: Card): void {
  const deck = (engine as unknown as { deck: Card[] }).deck;
  const idx = deck.findIndex((c) => c.id === card.id);
  if (idx < 0) throw new Error(`card ${card.id} not in deck`);
  const [found] = deck.splice(idx, 1);
  deck.push(found!);
}

describe('老刘【阴阳】与【怪气】', () => {
  it('【阴阳】雪灾天使巨石选项变为阳（红）/阴（黑），声明阳命中红桃与方块', () => {
    const c2 = pickCard(RANK_2, 0, 0);
    const judgeDiamond = pickCard(7, 3, 0); // ♦7 = 阳（红）
    const engine = mkEngine(
      {
        p0: [c2, pickCard(3, 0, 0), pickCard(4, 0, 0)],
        p1: [pickCard(5, 0, 0), pickCard(6, 0, 0)],
        p2: [pickCard(8, 0, 0), pickCard(9, 0, 0)],
      },
      { p0: laoLiu, p1: yyXue },
      'p0',
    );
    expect(engine.snapshotFor('p0').yinYangActive).toBe(true);
    putOnDeckTop(engine, judgeDiamond);

    // 老刘打出单 2，触发雪灾【巨石】
    expect(engine.playCards('p0', [c2.id]).ok).toBe(true);
    const askConfirm = engine.currentAsk('p1');
    expect(askConfirm?.kind).toBe('confirm');
    expect(engine.resolveAsk('p1', { askId: askConfirm!.askId!, choice: 'yes' }).ok).toBe(true);

    const askSuit = engine.currentAsk('p1');
    expect(askSuit?.kind).toBe('suit');
    expect(askSuit?.options).toEqual(['阳（红）', '阴（黑）']);
    expect(engine.resolveAsk('p1', { askId: askSuit!.askId!, choice: '阳（红）' }).ok).toBe(true);

    // 翻出 ♦7（阳），命中驱逐老刘；老刘淘汰后【阴阳】立即失效
    const snap = engine.snapshotFor('p1');
    expect(snap.players.find((p) => p.id === 'p0')?.eliminated).toBe(true);
    expect(snap.yinYangActive).toBeUndefined();
    expect(totalCards(engine)).toBe(162);
  });

  it('【阴阳】楠王【旺旺】翻红桃仍命中非神女（因无红桃），但对神女【玉律】依旧不命中', () => {
    const h5 = pickCard(5, 1, 0);
    const s6 = pickCard(6, 0, 0);
    const judgeHeart = pickCard(9, 1, 0); // ♥9 在阴阳下是阳、不是红桃
    const engine = mkEngine(
      {
        p0: [h5, pickCard(3, 0, 0), pickCard(4, 0, 0)],
        p1: [s6, pickCard(7, 0, 0), pickCard(8, 0, 0)],
        p2: [pickCard(10, 0, 0), pickCard(11, 0, 0)],
      },
      { p0: kingNan, p2: laoLiu },
      'p0',
    );
    putOnDeckTop(engine, judgeHeart);

    expect(engine.playCards('p0', [h5.id]).ok).toBe(true);
    const p1Before = engine.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount;
    expect(engine.playCards('p1', [s6.id]).ok).toBe(true);
    const ask = engine.currentAsk('p0');
    expect(ask?.kind).toBe('confirm');
    expect(engine.resolveAsk('p0', { askId: ask!.askId!, choice: 'yes' }).ok).toBe(true);

    // 翻出 ♥9，在【阴阳】下不是红桃 → 旺旺命中，p1 摸 3 张
    const p1After = engine.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount;
    expect(p1After).toBe(p1Before - 1 + 3);
    expect(totalCards(engine)).toBe(162);

    // 对比：楠王压牌对象为神女（玉律优先于阴阳），翻任何牌都不命中
    const h5b = pickCard(5, 1, 1);
    const s6b = pickCard(6, 0, 1);
    const judgeSpade = pickCard(10, 0, 1);
    const eng2 = mkEngine(
      {
        p0: [h5b, pickCard(3, 0, 1), pickCard(4, 0, 1)],
        p1: [s6b, pickCard(7, 0, 1), pickCard(8, 0, 1)],
        p2: [pickCard(11, 0, 1), pickCard(12, 0, 1)],
      },
      { p0: kingNan, p1: shenNv, p2: laoLiu },
      'p0',
    );
    // 神女开局先选身份
    const idAsk = eng2.currentAsk('p1');
    expect(idAsk).not.toBeNull();
    expect(eng2.resolveAsk('p1', { askId: idAsk!.askId!, choice: '女王（女性）' }).ok).toBe(true);
    putOnDeckTop(eng2, judgeSpade);

    expect(eng2.playCards('p0', [h5b.id]).ok).toBe(true);
    const snBefore = eng2.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount;
    expect(eng2.playCards('p1', [s6b.id]).ok).toBe(true);
    // afterPlay（神女金玉良言）先于 onPlayInterrupt（楠王旺旺）执行，先跳过金玉良言
    const jyAsk = eng2.currentAsk('p1');
    expect(jyAsk).not.toBeNull();
    expect(eng2.resolveAsk('p1', { askId: jyAsk!.askId!, choice: 'decline' }).ok).toBe(true);

    const wAsk = eng2.currentAsk('p0');
    expect(wAsk?.kind).toBe('confirm');
    expect(eng2.resolveAsk('p0', { askId: wAsk!.askId!, choice: 'yes' }).ok).toBe(true);

    const snAfter = eng2.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount;
    expect(snAfter).toBe(snBefore - 1);
    expect(totalCards(eng2)).toBe(162);
  });

  it('【阴阳】大祖【阻滞】自判翻红桃不淘汰；兰登伯爵【进步】不触发', () => {
    const h3 = pickCard(3, 1, 0);
    const engine = mkEngine(
      {
        p0: [h3, pickCard(4, 0, 0), pickCard(5, 0, 0)],
        p1: [pickCard(6, 0, 0), pickCard(7, 0, 0)],
      },
      { p0: daZu, p1: laoLiu },
      'p0',
    );
    // 大祖打出 ♥3 并放到自己角色牌上
    expect(engine.playCards('p0', [h3.id]).ok).toBe(true);
    const targetAsk = engine.currentAsk('p0');
    expect(targetAsk?.kind).toBe('pickTarget');
    expect(engine.resolveAsk('p0', { askId: targetAsk!.askId!, targetPlayerId: 'p0' }).ok).toBe(true);

    // 大祖主动【阻滞·自判】盲抽唯一的 ♥3 → 阴阳下无红桃，不被淘汰！
    expect(engine.useSkillAction('p0', { skillId: 'zu-zhi' }).ok).toBe(true);
    const blindAsk = engine.currentAsk('p0');
    expect(blindAsk?.kind).toBe('pickCards');
    expect(engine.resolveAsk('p0', { askId: blindAsk!.askId!, cardIds: [h3.id] }).ok).toBe(true);
    expect(engine.snapshotFor('p0').players.find((p) => p.id === 'p0')?.eliminated).toBe(false);
    expect(totalCards(engine)).toBe(162);

    // 兰登伯爵觉醒后，上家打出 ♣4 在阴阳下不触发【进步】（不会失觉醒，也不会弹窗）
    const club4 = pickCard(4, 2, 1);
    const heart5 = pickCard(5, 1, 1);
    const engMan = mkEngine(
      {
        p0: [club4, heart5, pickCard(7, 0, 1)],
        p1: [pickCard(8, 0, 1), pickCard(9, 0, 1)],
        p2: [pickCard(10, 0, 1), pickCard(11, 0, 1)],
      },
      { p0: laoLiu, p1: man },
      'p0',
    );
    // 兰登伯爵开局有插队询问，先跳过
    const manStartAsk = engMan.currentAsk('p1');
    if (manStartAsk) expect(engMan.resolveAsk('p1', { askId: manStartAsk.askId!, choice: 'decline' }).ok).toBe(true);
    const manState = (engMan as unknown as { roleStates: Map<string, { awakened: boolean }> }).roleStates.get('p1')!;
    manState.awakened = true;
    expect(engMan.playCards('p0', [club4.id]).ok).toBe(true);
    expect(manState.awakened).toBe(true);
    expect(engMan.snapshotFor('p1').pendingAsk).toBeNull();
    expect(totalCards(engMan)).toBe(162);
  });

  it('【阴阳】小祖【阻止】三花色永不触发，但红桃与方块可视为同花（阳）互换', () => {
    const s3 = pickCard(3, 0, 0);
    const h4 = pickCard(4, 1, 0);
    const d5 = pickCard(5, 3, 0);
    const h8 = pickCard(8, 1, 0);
    const d9 = pickCard(9, 3, 0);
    const engine = mkEngine(
      {
        p0: [s3, h4, d5, h8, d9],
        p1: [pickCard(6, 0, 0), pickCard(7, 0, 0)],
        p2: [pickCard(10, 0, 0), pickCard(11, 0, 0)],
      },
      { p0: xiaoZu, p1: laoLiu },
      'p0',
    );
    // 小祖打出 ♠3♥4♦5（常规 3 种花色，阴阳下仅 2 种：阴+阳）并放到 p2 角色牌上
    expect(engine.playCards('p0', [s3.id, h4.id, d5.id]).ok).toBe(true);
    const askPlace = engine.currentAsk('p0');
    expect(askPlace?.kind).toBe('pickTarget');
    expect(engine.resolveAsk('p0', { askId: askPlace!.askId!, targetPlayerId: 'p2' }).ok).toBe(true);
    // 不应触发三花色弃 2 询问
    expect(engine.snapshotFor('p0').pendingAsk).toBeNull();
    expect(engine.snapshotFor('p0').boardCards?.find((b) => b.playerId === 'p2')?.cards.length).toBe(3);

    // 再试自己同花换牌：收轮后将 ♥8 放到自己角色牌上，用 ♦9（同为阳）替换！
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.playCards('p0', [h8.id]).ok).toBe(true);
    expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, targetPlayerId: 'p0' }).ok).toBe(true);

    expect(engine.useSkillAction('p0', { skillId: 'zu-zhi' }).ok).toBe(true);
    const swapAsk = engine.currentAsk('p0');
    expect(swapAsk?.kind).toBe('pickCards');
    expect(swapAsk?.cards?.some((c) => c.id === d9.id)).toBe(true);
    expect(engine.resolveAsk('p0', { askId: swapAsk!.askId!, cardIds: [d9.id] }).ok).toBe(true);
    expect(engine.snapshotFor('p0').players.find((p) => p.id === 'p0')?.hand?.some((c) => c.id === h8.id)).toBe(true);
    expect(totalCards(engine)).toBe(162);
  });

  it('【阴阳】无名、企鹅、狄唙、老虎均按 阳=红 / 阴=黑 两花色结算', () => {
    // 1. 无名：p0 出 ♥5，无名（p2，隔位可插队！）用 ♦6 插队响应（♥ 与 ♦ 同为阳）→ p0 摸 6 张
    const h5 = pickCard(5, 1, 0);
    const d6 = pickCard(6, 3, 0);
    const engPat = mkEngine(
      {
        p0: [h5, pickCard(3, 0, 0), pickCard(4, 0, 0)],
        p1: [pickCard(8, 0, 0), pickCard(9, 0, 0)],
        p2: [d6, pickCard(10, 0, 0), pickCard(11, 0, 0)],
        p3: [pickCard(12, 0, 0), pickCard(13, 0, 0)],
      },
      { p2: patrick, p3: laoLiu },
      'p0',
    );
    expect(engPat.playCards('p0', [h5.id]).ok).toBe(true);
    // p2 与 ♥5 同为阳，触发插队询问！
    const cutAsk = engPat.currentAsk('p2');
    expect(cutAsk?.kind).toBe('cutIn');
    const p0Before = engPat.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount;
    expect(engPat.resolveAsk('p2', { askId: cutAsk!.askId!, choice: 'yes', cardIds: [d6.id] }).ok).toBe(true);
    const p0After = engPat.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount;
    expect(p0After).toBe(p0Before + 6);
    expect(totalCards(engPat)).toBe(162);

    // 2. 企鹅【骚骚】：接牌时发动，♥ + ♦ 同为阳花色，可选择「换 1 张」或「换 2 张」
    const h7 = pickCard(7, 1, 0);
    const d8 = pickCard(8, 3, 0);
    const p1Lead4 = pickCard(4, 0, 1);
    const engCs = mkEngine(
      {
        p0: [h7, d8, pickCard(3, 0, 1)],
        p1: [p1Lead4, pickCard(5, 0, 1), pickCard(6, 0, 1)],
      },
      { p0: csChampion, p1: laoLiu },
      'p1',
    );
    expect(engCs.playCards('p1', [p1Lead4.id]).ok).toBe(true);
    expect(engCs.useSkillAction('p0', { skillId: 'sao-sao', cardIds: [h7.id, d8.id] }).ok).toBe(true);
    const modeAsk = engCs.currentAsk('p0');
    expect(modeAsk?.kind).toBe('choice');
    expect(modeAsk?.options).toEqual(['换 1 张', '换 2 张']);

    // 3. 狄唙【德育】：贴 ♥9 给 p1，p1 打 ♦5（同为阳）立即触发抽走
    const h9b = pickCard(9, 1, 1);
    const s4 = pickCard(4, 0, 1);
    const d5b = pickCard(5, 3, 1);
    const engDi = mkEngine(
      {
        p0: [s4, h9b, pickCard(8, 0, 1)],
        p1: [d5b, pickCard(11, 0, 1), pickCard(12, 0, 1)],
      },
      { p0: diDi, p1: laoLiu },
      'p0',
    );
    expect(engDi.useSkillAction('p0', { skillId: 'de-yu' }).ok).toBe(true);
    const deYuAsk1 = engDi.currentAsk('p0');
    if (deYuAsk1?.kind === 'pickTarget') {
      expect(engDi.resolveAsk('p0', { askId: deYuAsk1.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    }
    const deYuAsk2 = engDi.currentAsk('p0');
    expect(deYuAsk2?.kind).toBe('pickCards');
    expect(engDi.resolveAsk('p0', { askId: deYuAsk2!.askId!, cardIds: [h9b.id] }).ok).toBe(true);
    expect(engDi.playCards('p0', [s4.id]).ok).toBe(true);
    expect(engDi.playCards('p1', [d5b.id]).ok).toBe(true);
    // 命中！♥9 从 p0 抽到 p1 手中且贴牌标记清除
    expect(engDi.snapshotFor('p1').players.find((p) => p.id === 'p1')?.hand?.some((c) => c.id === h9b.id)).toBe(true);
    expect(engDi.snapshotFor('p0').deYuMarks).toBeUndefined();
    expect(totalCards(engDi)).toBe(162);

    // 4. 老虎【司洁】：轮末因本回合存在技能摸牌触发司洁，花色选项为 阳/阴，选阳重铸所有红牌含大王
    const tH3 = pickCard(3, 1, 2);
    const tD4 = pickCard(4, 3, 2);
    const tBigJ = pickCard(JOKER_BIG, undefined, 0);
    const tS5 = pickCard(5, 0, 2);
    const p0S6 = pickCard(6, 0, 2);
    const engTiger = mkEngine(
      {
        p0: [p0S6, pickCard(7, 0, 2)],
        p1: [tH3, tD4, tBigJ, tS5],
      },
      { p0: laoLiu, p1: tiger },
      'p0',
    );
    // 老刘出 ♠6（纯阴）→ 发动怪气纯阴给 p1 摸 2（老虎可【值日】拦截吗？给 p1 摸 2 目标就是老虎自己，值日只拦其他角色！）
    expect(engTiger.playCards('p0', [p0S6.id]).ok).toBe(true);
    expect(engTiger.useSkillAction('p0', { skillId: 'guai-qi' }).ok).toBe(true);
    expect(engTiger.resolveAsk('p0', { askId: engTiger.currentAsk('p0')!.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    const discAsk = engTiger.currentAsk('p1');
    expect(discAsk?.kind).toBe('pickCards');
    expect(engTiger.resolveAsk('p1', { askId: discAsk!.askId!, cardIds: [tS5.id] }).ok).toBe(true);
    // p1 过牌结束本轮 → 触发老虎【司洁】
    expect(engTiger.pass('p1').ok).toBe(true);
    const siJieAsk = engTiger.currentAsk('p1');
    expect(siJieAsk?.kind).toBe('suit');
    expect(siJieAsk?.options).toContain('阳');
    const yangIds = siJieAsk!.optionCardIds!['阳']!;
    expect(yangIds).toEqual(expect.arrayContaining([tH3.id, tD4.id, tBigJ.id]));
    expect(engTiger.resolveAsk('p1', { askId: siJieAsk!.askId!, choice: '阳' }).ok).toBe(true);
    expect(totalCards(engTiger)).toBe(162);
  });

  it('【怪气】未出含阴阳属性牌不可发动（含神女无花色牌不计入）', () => {
    const c5 = pickCard(5, 1, 0);
    const engine = mkEngine(
      {
        p0: [c5, pickCard(6, 0, 0), pickCard(7, 0, 0)],
        p1: [pickCard(8, 0, 0), pickCard(9, 0, 0)],
      },
      { p0: shenNv, p1: laoLiu },
      'p0',
    );
    // 神女选身份
    const idAsk = engine.currentAsk('p0');
    expect(idAsk).not.toBeNull();
    expect(engine.resolveAsk('p0', { askId: idAsk!.askId!, choice: '女王（女性）' }).ok).toBe(true);

    // 未出牌时发动怪气失败
    expect(engine.useSkillAction('p1', { skillId: 'guai-qi' }).ok).toBe(false);
    expect(engine.snapshotFor('p1').roundYinYang).toBe('none');

    // 神女打出 ♥5（玉律无花色，不计入阴阳状态！）
    expect(engine.playCards('p0', [c5.id]).ok).toBe(true);
    const jyAsk = engine.currentAsk('p0');
    if (jyAsk) engine.resolveAsk('p0', { askId: jyAsk.askId!, choice: 'decline' });
    expect(engine.snapshotFor('p1').roundYinYang).toBe('none');
    expect(engine.useSkillAction('p1', { skillId: 'guai-qi' }).ok).toBe(false);
    expect(totalCards(engine)).toBe(162);
  });

  it('【怪气·纯阳】场上有受影响角色仅剩 1 张手牌时整条禁止发动且不耗次；全员 ≥2 张时依次各弃 1 张', () => {
    const h5 = pickCard(5, 1, 0);
    const p0Keep = pickCard(8, 0, 0);
    const p1Only = pickCard(9, 0, 0);
    const p2A = pickCard(10, 0, 0);
    const p2B = pickCard(11, 0, 0);
    const engine = mkEngine(
      {
        p0: [h5, p0Keep, pickCard(12, 0, 0)],
        p1: [p1Only],
        p2: [p2A, p2B],
      },
      { p0: laoLiu },
      'p0',
    );
    // 打出 ♥5 → 纯阳
    expect(engine.playCards('p0', [h5.id]).ok).toBe(true);
    expect(engine.snapshotFor('p0').roundYinYang).toBe('pureYang');

    // p1 仅剩 1 张手牌 → 整条禁止发动【怪气·纯阳】，且不消耗次数
    const blocked = engine.useSkillAction('p0', { skillId: 'guai-qi' });
    expect(blocked.ok).toBe(false);
    expect((engine.snapshotFor('p0').players.find((p) => p.id === 'p0')?.roleState as LaoLiuState).usedThisRound).toBe(false);
    expect(totalCards(engine)).toBe(162);

    // 对比：全员手牌 ≥2 时正常发动纯阳，从老刘起依次各弃 1 张
    const h5b = pickCard(5, 1, 1);
    const p0A = pickCard(8, 0, 1);
    const p0B = pickCard(12, 0, 1);
    const p1A = pickCard(9, 0, 1);
    const p1B = pickCard(13, 0, 1);
    const p2C = pickCard(10, 0, 1);
    const p2D = pickCard(11, 0, 1);
    const eng2 = mkEngine(
      {
        p0: [h5b, p0A, p0B],
        p1: [p1A, p1B],
        p2: [p2C, p2D],
      },
      { p0: laoLiu },
      'p0',
    );
    expect(eng2.playCards('p0', [h5b.id]).ok).toBe(true);
    expect(eng2.useSkillAction('p0', { skillId: 'guai-qi' }).ok).toBe(true);

    const askP0 = eng2.currentAsk('p0');
    expect(askP0?.kind).toBe('pickCards');
    expect(askP0?.declineAllowed).toBe(false);
    expect(eng2.resolveAsk('p0', { askId: askP0!.askId!, cardIds: [p0A.id] }).ok).toBe(true);

    const askP1 = eng2.currentAsk('p1');
    expect(askP1?.kind).toBe('pickCards');
    expect(eng2.resolveAsk('p1', { askId: askP1!.askId!, cardIds: [p1A.id] }).ok).toBe(true);

    const askP2 = eng2.currentAsk('p2');
    expect(askP2?.kind).toBe('pickCards');
    expect(eng2.resolveAsk('p2', { askId: askP2!.askId!, cardIds: [p2C.id] }).ok).toBe(true);

    const snap2 = eng2.snapshotFor('p0');
    expect(snap2.phase).toBe('playing');
    expect(snap2.players.find((p) => p.id === 'p0')!.handCount).toBe(1);
    expect(snap2.players.find((p) => p.id === 'p1')!.handCount).toBe(1);
    expect(snap2.players.find((p) => p.id === 'p2')!.handCount).toBe(1);
    expect(totalCards(eng2)).toBe(162);
  });

  it('【怪气·纯阴】只能选其他角色（不可选自己），弃权不消耗，命中摸 2 弃 1 且过辛歼障目', () => {
    const s5 = pickCard(5, 0, 0);
    const p1A = pickCard(7, 1, 0);
    const p1B = pickCard(8, 1, 0);
    const engine = mkEngine(
      {
        p0: [s5, pickCard(6, 0, 0), pickCard(9, 0, 0)],
        p1: [p1A, p1B],
        p2: [pickCard(10, 0, 0), pickCard(11, 0, 0), pickCard(12, 0, 0)],
      },
      { p0: laoLiu, p2: xinJian },
      'p0',
    );
    // 打出 ♠5 → 纯阴
    expect(engine.playCards('p0', [s5.id]).ok).toBe(true);
    expect(engine.snapshotFor('p0').roundYinYang).toBe('pureYin');

    // 发动【怪气】→ targetCandidates 不含 p0（老刘自己）
    expect(engine.useSkillAction('p0', { skillId: 'guai-qi' }).ok).toBe(true);
    const askT1 = engine.currentAsk('p0');
    expect(askT1?.kind).toBe('pickTarget');
    expect(askT1?.targetCandidates).not.toContain('p0');
    expect(askT1?.targetCandidates).toEqual(expect.arrayContaining(['p1', 'p2']));

    // 弃权不消耗
    expect(engine.resolveAsk('p0', { askId: askT1!.askId!, choice: 'decline' }).ok).toBe(true);
    expect((engine.snapshotFor('p0').players.find((p) => p.id === 'p0')?.roleState as LaoLiuState).usedThisRound).toBe(false);

    // 再次发动指定辛歼（p2）→ 触发障目猜牌，猜错不消耗次数
    expect(engine.useSkillAction('p0', { skillId: 'guai-qi' }).ok).toBe(true);
    expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, targetPlayerId: 'p2' }).ok).toBe(true);
    const guessAsk = engine.currentAsk('p0');
    expect(guessAsk?.kind).toBe('guess');
    expect(engine.resolveAsk('p0', { askId: guessAsk!.askId!, guess: 19 }).ok).toBe(true); // 猜错（实际 3 张）
    expect((engine.snapshotFor('p0').players.find((p) => p.id === 'p0')?.roleState as LaoLiuState).usedThisRound).toBe(false);
    expect(totalCards(engine)).toBe(216);

    // 正常对其他角色发动纯阴：摸 2 后由目标自选弃 1（净 +1）且消耗本回合次数
    const eng2 = mkEngine(
      {
        p0: [pickCard(5, 0, 1), pickCard(6, 0, 1)],
        p1: [pickCard(7, 1, 1), pickCard(8, 1, 1)],
      },
      { p0: laoLiu },
      'p0',
    );
    expect(eng2.playCards('p0', [pickCard(5, 0, 1).id]).ok).toBe(true);
    expect(eng2.useSkillAction('p0', { skillId: 'guai-qi' }).ok).toBe(true);
    expect(eng2.resolveAsk('p0', { askId: eng2.currentAsk('p0')!.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    const p1Disc = eng2.currentAsk('p1');
    expect(p1Disc?.kind).toBe('pickCards');
    expect(p1Disc?.cards?.length).toBe(4); // 原 2 + 摸 2 = 4
    expect(p1Disc?.declineAllowed).toBe(false);
    expect(eng2.resolveAsk('p1', { askId: p1Disc!.askId!, cardIds: [pickCard(7, 1, 1).id] }).ok).toBe(true);
    expect(eng2.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount).toBe(3);
    expect(eng2.useSkillAction('p0', { skillId: 'guai-qi' }).ok).toBe(false); // 本回合已消耗
    expect(totalCards(eng2)).toBe(162);
  });

  it('【怪气·阴阳】混合打出阳与阴获得「调和」标记；满 6 个在轮末可弃 6 夺取下轮牌权', () => {
    const h5 = pickCard(5, 1, 0);
    const s6 = pickCard(6, 0, 0);
    const engine = mkEngine(
      {
        p0: [h5, pickCard(8, 0, 0), pickCard(9, 0, 0)],
        p1: [s6, pickCard(10, 0, 0), pickCard(11, 0, 0)],
      },
      { p0: laoLiu },
      'p0',
    );
    // 先将调和标记设为 5，本轮再拿 1 个刚好凑满 6 个
    const st = (engine as unknown as { roleStates: Map<string, LaoLiuState> }).roleStates.get('p0')!;
    st.heMarks = 5;

    // p0 出 ♥5（阳），p1 出 ♠6（阴）→ 状态变为 mixed（阴阳）
    expect(engine.playCards('p0', [h5.id]).ok).toBe(true);
    expect(engine.playCards('p1', [s6.id]).ok).toBe(true);
    expect(engine.snapshotFor('p0').roundYinYang).toBe('mixed');

    // 老刘发动【怪气】获得第 6 个「调和」标记
    expect(engine.useSkillAction('p0', { skillId: 'guai-qi' }).ok).toBe(true);
    expect((engine.snapshotFor('p0').players.find((p) => p.id === 'p0')?.roleState as LaoLiuState).heMarks).toBe(6);

    // 老刘过牌，本轮自然牌权本应归 p1 → 轮末弹窗询问是否弃 6 标记夺牌权
    const p0HandBefore = engine.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount;
    expect(engine.pass('p0').ok).toBe(true);
    const leadAsk = engine.currentAsk('p0');
    expect(leadAsk?.kind).toBe('confirm');
    expect(leadAsk?.prompt).toContain('调和');

    // 选择确认 → 扣除 6 标记，下一轮起牌权归老刘且老刘摸 1 张牌！
    expect(engine.resolveAsk('p0', { askId: leadAsk!.askId!, choice: 'yes' }).ok).toBe(true);
    const nextSnap = engine.snapshotFor('p0');
    expect(nextSnap.roundLeaderId).toBe('p0');
    expect(nextSnap.turnPlayerId).toBe('p0');
    expect((nextSnap.players.find((p) => p.id === 'p0')?.roleState as LaoLiuState).heMarks).toBe(0);
    expect(nextSnap.players.find((p) => p.id === 'p0')!.handCount).toBe(p0HandBefore + 1);
    expect(nextSnap.roundYinYang).toBe('none');
    expect(totalCards(engine)).toBe(162);
  });

  it('【怪气·调和】下回合已受红楼梦禁出时不弹 6 标记夺权询问，保留全部标记', () => {
    const h5 = pickCard(5, 1, 0);
    const s6 = pickCard(6, 0, 0);
    const engine = mkEngine(
      {
        p0: [h5, pickCard(8, 0, 0), pickCard(9, 0, 0)],
        p1: [s6, pickCard(10, 0, 0), pickCard(11, 0, 0)],
      },
      { p0: laoLiu },
      'p0',
    );
    const st = (engine as unknown as { roleStates: Map<string, LaoLiuState> }).roleStates.get('p0')!;
    st.heMarks = 6;
    // 模拟老刘本轮被挂了下回合红楼梦禁出
    (engine as unknown as { pendingBan: Map<string, string> }).pendingBan.set('p0', 'p1');

    expect(engine.playCards('p0', [h5.id]).ok).toBe(true);
    expect(engine.playCards('p1', [s6.id]).ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);

    // 不弹夺权询问，直接进下一轮且 6 个调和标记完整保留
    expect(engine.currentAsk('p0')).toBeNull();
    expect((engine.snapshotFor('p0').players.find((p) => p.id === 'p0')?.roleState as LaoLiuState).heMarks).toBe(6);
    expect(totalCards(engine)).toBe(162);
  });

  it('【怪气·阴阳】大王为阳、小王为阴', () => {
    const bj = pickCard(JOKER_BIG, undefined, 0);
    const sj = pickCard(JOKER_SMALL, undefined, 0);
    const s5 = pickCard(5, 0, 0);
    const engine = mkEngine(
      {
        p0: [s5, bj, sj, pickCard(8, 0, 0)],
        p1: [pickCard(9, 0, 0), pickCard(10, 0, 0)],
      },
      { p0: laoLiu },
      'p0',
    );
    // 打出 ♠5 + 大王（对 5）：同时含阴(♠5)与阳(大王) → mixed!
    expect(engine.playCards('p0', [s5.id, bj.id]).ok).toBe(true);
    expect(engine.snapshotFor('p0').roundYinYang).toBe('mixed');
    expect(totalCards(engine)).toBe(162);
  });
});
