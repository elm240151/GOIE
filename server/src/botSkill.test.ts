import { describe, expect, it } from 'vitest';
import {
  type Card,
  type GameSnapshot,
  type SkillAsk,
} from '@gdys/shared';
import { loadAllRoles } from '@gdys/shared/roles/loader.node';
import { pickBotSkillAction, planBotAskAnswer } from './botSkill';

let seq = 1;
const c = (rank: Card['rank'], suit: Card['suit'] = 0): Card => ({ id: ++seq, deck: 0, suit, rank });

function mkSnap(overrides: Partial<GameSnapshot> = {}): GameSnapshot {
  return {
    phase: 'playing',
    deckCount: 100,
    discardCount: 10,
    table: null,
    prevTable: null,
    tableOwnerId: null,
    tableSide: [],
    stagedDiscards: [],
    fogCard: null,
    revealed: [],
    orderReversed: false,
    cursedPlayerIds: [],
    roundBannedIds: [],
    babyIds: [],
    babyOwnerId: null,
    bpProtectedIds: [],
    petrifiedIds: [],
    asleepIds: [],
    sleepHouses: [],
    starPivots: [],
    skillsLostIds: [],
    turnPlayerId: 'bot1',
    roundLeaderId: 'bot1',
    winnerId: null,
    pancakeNoPass: false,
    directorStudents: [],
    directorMustPlay: false,
    secretaryId: null,
    pivotHidden: null,
    globalSkillsDisabledRounds: 0,
    scoreDeltas: null,
    totals: {},
    pendingAsk: null,
    players: [
      {
        id: 'p1',
        name: '真人',
        roleId: 'princess',
        handCount: 5,
        hand: null,
        heldCount: 0,
        held: null,
        heldGroups: [],
        pancakeCount: 0,
        eliminated: false,
        connected: true,
        roleState: {},
      },
      {
        id: 'bot1',
        name: '人机 1',
        roleId: 'yuxin',
        handCount: 4,
        hand: [c(5, 0), c(7, 1), c(9, 2), c(13, 0)],
        heldCount: 0,
        held: null,
        heldGroups: [],
        pancakeCount: 0,
        eliminated: false,
        connected: true,
        roleState: { archives: 2, biShengUsed: false },
      },
    ],
    ...overrides,
  } as unknown as GameSnapshot;
}

describe('人机技能决策（botSkill）', () => {
  it('planBotAskAnswer：正确处理 confirm / choice / pickTarget / pickCards / 重试防循环', async () => {
    await loadAllRoles();
    const snap = mkSnap();

    // confirm：常规技能询问选 yes；屿昕跳过本回合在手牌<=10且档案<4时选 yes
    const a1: SkillAsk = { askId: '1', kind: 'confirm', prompt: '【两面】是否封锁其技能 2 回合？' };
    expect(planBotAskAnswer(a1, snap, 'bot1', false)).toEqual({ askId: '1', choice: 'yes' });

    const aSkip: SkillAsk = { askId: '2', kind: 'confirm', prompt: '【档案】是否跳过本回合？' };
    expect(planBotAskAnswer(aSkip, snap, 'bot1', false)).toEqual({ askId: '2', choice: 'yes' });

    // choice：过滤掉放弃类选项，取第一项有效操作
    const aChoice: SkillAsk = { askId: '3', kind: 'choice', prompt: '选择', options: ['放弃', '更换出牌位置'] };
    expect(planBotAskAnswer(aChoice, snap, 'bot1', false)).toEqual({ askId: '3', choice: '更换出牌位置' });

    // pickTarget：挑手牌最少的候选目标
    const aTarget: SkillAsk = { askId: '4', kind: 'pickTarget', prompt: '选目标', targetCandidates: ['p1'] };
    expect(planBotAskAnswer(aTarget, snap, 'bot1', false)).toEqual({ askId: '4', targetPlayerId: 'p1' });

    // pickCards：弃牌挑最小、大牌挑最大、重试提示自动 decline
    const cards = [c(13, 0), c(4, 1), c(9, 2)];
    const aDiscard: SkillAsk = { askId: '5', kind: 'pickCards', prompt: '请弃置 1 张牌', cards, min: 1, max: 1 };
    expect(planBotAskAnswer(aDiscard, snap, 'bot1', false)).toEqual({ askId: '5', cardIds: [cards[1]!.id] });

    const aTakeMax: SkillAsk = { askId: '6', kind: 'pickCards', prompt: '选择 1 张大牌', cards, min: 1, max: 1 };
    expect(planBotAskAnswer(aTakeMax, snap, 'bot1', false)).toEqual({ askId: '6', cardIds: [cards[0]!.id] });

    const aRetry: SkillAsk = { askId: '7', kind: 'pickCards', prompt: '所选牌不合要求，请重新选择', cards, min: 1, max: 1 };
    expect(planBotAskAnswer(aRetry, snap, 'bot1', false)).toEqual({ askId: '7', choice: 'decline' });
  });

  it('pickBotSkillAction：识别自身与 copiedRoles 主动技，并遵守 triedSkillIds 防重复', async () => {
    await loadAllRoles();
    const snap = mkSnap({
      players: [
        {
          id: 'p1',
          name: '老师',
          roleId: 'guo-tt',
          handCount: 5,
          hand: null,
          heldCount: 0,
          held: null,
          heldGroups: [],
          pancakeCount: 0,
          eliminated: false,
          connected: true,
          roleState: {},
        },
        {
          id: 'bot1',
          name: '人机 1',
          roleId: 'yuxin',
          handCount: 5,
          hand: [c(5, 0), c(7, 1), c(9, 2), c(11, 0), c(13, 0)],
          heldCount: 0,
          held: null,
          heldGroups: [],
          pancakeCount: 0,
          eliminated: false,
          connected: true,
          roleState: { archives: 4, biShengUsed: false },
        },
      ],
    });

    // archives=4 且 handCount=5：可发动 dang-an 或 bi-sheng
    const s1 = pickBotSkillAction(snap, 'bot1', new Set());
    expect(s1).toBe('dang-an');
    const s2 = pickBotSkillAction(snap, 'bot1', new Set(['dang-an']));
    expect(s2).toBe('bi-sheng');
    const s3 = pickBotSkillAction(snap, 'bot1', new Set(['dang-an', 'bi-sheng']));
    expect(s3).toBeNull();
  });

  it('pickBotSkillAction：技能评分机制——负收益/无条件/快赢时主动跳过保留，不亮了就点', async () => {
    await loadAllRoles();

    // 1. 神阿毛平时绝不乱点常驻【AH！NO！】按钮
    const snapShadow = mkSnap({
      players: [
        { id: 'p1', name: '真人', roleId: '', handCount: 5, hand: null, heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: {} },
        { id: 'bot1', name: '人机 1', roleId: 'shadow-envoy', handCount: 5, hand: [c(3, 0), c(5, 1), c(7, 2), c(9, 3), c(11, 0)], heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: {} },
      ],
    });
    expect(pickBotSkillAction(snapShadow, 'bot1', new Set())).toBeNull();

    // 2. 小花：场上无等比数列且手牌不是 3/7 倍数 → 主动跳过，不浪费【博识】容错次数
    const snapXH = mkSnap({
      players: [
        { id: 'p1', name: '真人', roleId: '', handCount: 5, hand: null, heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: {} },
        { id: 'bot1', name: '人机 1', roleId: 'xiao-hua', handCount: 4, hand: [c(3, 0), c(5, 1), c(7, 2), c(9, 3)], heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: { boShiMistakesLeft: 2 } },
      ],
    });
    expect(pickBotSkillAction(snapXH, 'bot1', new Set())).toBeNull();

    // 3. 秋小姐：自己只剩 2 张（少于对手 6 张）→ 绝不浪费限定技【共舞】
    const snapQiu = mkSnap({
      players: [
        { id: 'p1', name: '真人', roleId: '', handCount: 6, hand: null, heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: {} },
        { id: 'bot1', name: '人机 1', roleId: 'ms-qiu', handCount: 2, hand: [c(9, 0), c(9, 1)], heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: { danceDone: false } },
      ],
    });
    expect(pickBotSkillAction(snapQiu, 'bot1', new Set())).toBeNull();

    // 4. 第四席阿毛【茄汤】：全黑牌（红少于一半）→ 主动跳过不白亮手牌
    const snapAmaoBad = mkSnap({
      players: [
        { id: 'p1', name: '真人', roleId: '', handCount: 5, hand: null, heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: {} },
        { id: 'bot1', name: '人机 1', roleId: 'flashpoint', handCount: 4, hand: [c(3, 0), c(5, 2), c(7, 0), c(9, 2)], heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: {} },
      ],
    });
    expect(pickBotSkillAction(snapAmaoBad, 'bot1', new Set())).toBeNull();

    // 5. 大祖【阻滞·自判】：自己角色牌有红桃时绝不自杀判定
    const snapDaZu = mkSnap({
      boardCards: [{ playerId: 'bot1', zone: 'da-zu', cards: [c(6, 1), c(8, 0)] }],
      players: [
        { id: 'p1', name: '真人', roleId: '', handCount: 5, hand: null, heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: {} },
        { id: 'bot1', name: '人机 1', roleId: 'da-zu', handCount: 4, hand: [c(3, 0), c(5, 2), c(7, 0), c(9, 2)], heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: {} },
      ],
    });
    expect(pickBotSkillAction(snapDaZu, 'bot1', new Set())).toBeNull();
  });

  it('planBotAskAnswer：智能判断目标归属、弃牌保结构、避免快赢乱摸牌及处理分配面板', async () => {
    await loadAllRoles();

    // 1. 【强权】可选自己时必须把下轮牌权给自己，而不是送给 1 张牌的对手
    const snapLead = mkSnap({
      players: [
        { id: 'p1', name: '报单对手', roleId: '', handCount: 1, hand: null, heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: {} },
        { id: 'p2', name: '满手对手', roleId: '', handCount: 9, hand: null, heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: {} },
        { id: 'bot1', name: '人机 1', roleId: 'xiang-rui', handCount: 4, hand: [c(5, 0), c(7, 1), c(9, 2), c(13, 0)], heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: {} },
      ],
    });
    const askQiangQuan: SkillAsk = {
      askId: 'qq',
      kind: 'pickTarget',
      prompt: '【强权】指定一名角色获得下回合牌权',
      targetCandidates: ['p1', 'p2', 'bot1'],
    };
    expect(planBotAskAnswer(askQiangQuan, snapLead, 'bot1', false)).toEqual({ askId: 'qq', targetPlayerId: 'bot1' });

    // 2. 【勤学】必须让权给他人时：给牌最多的 p2（9 张），绝不给报单的 p1（1 张）
    const askQinXue: SkillAsk = {
      askId: 'qx',
      kind: 'pickTarget',
      prompt: '【勤学】选择一名其他角色，将牌权让给他',
      targetCandidates: ['p1', 'p2'],
    };
    expect(planBotAskAnswer(askQinXue, snapLead, 'bot1', false)).toEqual({ askId: 'qx', targetPlayerId: 'p2' });

    // 3. 即将走完（只剩 2 张一对）时主动放弃【下跪】等额外摸牌
    const snapNearWin = mkSnap({
      players: [
        { id: 'p1', name: '真人', roleId: '', handCount: 6, hand: null, heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: {} },
        { id: 'bot1', name: '人机 1', roleId: 'dreamer', handCount: 2, hand: [c(8, 0), c(8, 1)], heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: {} },
      ],
    });
    const askXiaGui: SkillAsk = { askId: 'xg', kind: 'confirm', prompt: '【下跪】是否摸 3 张牌？' };
    expect(planBotAskAnswer(askXiaGui, snapNearWin, 'bot1', false)).toEqual({ askId: 'xg', choice: 'decline' });

    // 4. 弃牌保护结构：手里有 3 张 3 炸弹 + 1 张散牌 9，宁可弃散牌 9 也不拆炸弹 333
    const b1 = c(3, 0), b2 = c(3, 1), b3 = c(3, 2), junk9 = c(9, 0);
    const snapBombHand = mkSnap({
      players: [
        { id: 'p1', name: '真人', roleId: '', handCount: 5, hand: null, heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: {} },
        { id: 'bot1', name: '人机 1', roleId: '', handCount: 4, hand: [b1, b2, b3, junk9], heldCount: 0, held: null, heldGroups: [], pancakeCount: 0, eliminated: false, connected: true, roleState: {} },
      ],
    });
    const askDisc: SkillAsk = {
      askId: 'd1',
      kind: 'pickCards',
      prompt: '请弃置 1 张手牌',
      cards: [b1, b2, b3, junk9],
      min: 1,
      max: 1,
    };
    expect(planBotAskAnswer(askDisc, snapBombHand, 'bot1', false)).toEqual({ askId: 'd1', cardIds: [junk9.id] });

    // 5. distribute 数量分配面板：总和精确等于 cardCount
    const askDist: SkillAsk = {
      askId: 'dist1',
      kind: 'distribute',
      prompt: '【水题】分配剩余 3 张牌',
      cardCount: 3,
      targetCandidates: ['p1', 'p2'],
    };
    const distAns = planBotAskAnswer(askDist, snapLead, 'bot1', false);
    const totalAlloc = Object.values(distAns.allocation ?? {}).reduce((a, b) => a + b, 0);
    expect(totalAlloc).toBe(3);
  });
});
