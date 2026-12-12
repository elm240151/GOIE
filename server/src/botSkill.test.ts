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
});
