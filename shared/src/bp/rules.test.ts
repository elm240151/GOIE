import { describe, expect, it } from 'vitest';
import {
  BP_BANS_PER_PLAYER,
  BP_CHARACTERS,
  BP_FACTIONS,
  BP_FACTION_LABEL,
  aggregateBpRoomStandings,
  bpBanBlockReason,
  bpCharacterAvailability,
  bpPickBlockReason,
  bpSimBan,
  bpSimCanEditSeats,
  bpSimCurrentSeat,
  bpSimMoveSeat,
  bpSimNextGame,
  bpSimPick,
  bpSimRenameSeats,
  bpSimSetSeats,
  bpSimShuffleSeats,
  bpSimUndo,
  bpSimUsedCount,
  buildBpRoomCsvData,
  computeBpGameScores,
  createBpSim,
  defaultSeatNames,
  formatBpRoomSummaryText,
  formatBpScore,
  getBpCharacter,
  getBpCharacterSkills,
  listBpCharacters,
} from '../index';

function must(result: ReturnType<typeof bpSimBan>) {
  if (!result.ok) throw new Error(result.reason);
  return result.state;
}

/** 走完本局 Ban（每人 2 个，用固定的一组不参与后续断言的系列） */
function finishBans(s: ReturnType<typeof createBpSim>, ids: string[]) {
  let cur = s;
  for (const id of ids) cur = must(bpSimBan(cur, id));
  return cur;
}

const GAME_BANS = ['amo', 'guo-tt', 'cs-champion', 'elm-yao'];

describe('纯 BP 角色池（角色大全，独立于引擎）', () => {
  it('包含尚未上线的角色，且 id 唯一、阵营合法、字段完整', () => {
    expect(BP_CHARACTERS.length).toBeGreaterThan(100);
    const ids = new Set<string>();
    for (const c of listBpCharacters()) {
      expect(c.name.length).toBeGreaterThan(0);
      expect(BP_FACTIONS.map((f) => f.id)).toContain(c.faction);
      expect(c.seriesId.length).toBeGreaterThan(0);
      expect(ids.has(c.id)).toBe(false);
      ids.add(c.id);
    }
    const offline = listBpCharacters().filter((c) => !c.engine);
    expect(offline.length).toBeGreaterThan(0);
    expect(getBpCharacter(offline[0]!.id)?.name).toBe(offline[0]!.name);
  });

  it('前八席系列整场可用 2 次，其余系列 1 次', () => {
    const top8 = listBpCharacters().filter((c) => c.faction === 'top8');
    expect(top8.length).toBeGreaterThan(0);
    expect(top8.every((c) => c.seriesLimit === 2)).toBe(true);
    const others = listBpCharacters().filter((c) => c.faction !== 'top8');
    expect(others.every((c) => c.seriesLimit === 1)).toBe(true);
  });
});

describe('纯 BP 状态机', () => {
  it('默认 4 席；至少 2 席、最多 8 席', () => {
    expect(defaultSeatNames().length).toBe(4);
    expect(createBpSim(defaultSeatNames(1)).seats.length).toBe(2);
    expect(createBpSim(defaultSeatNames(12)).seats.length).toBe(8);
    const s = createBpSim(['甲', '乙', '丙']);
    expect(s.phase).toBe('ban');
    expect(bpSimCurrentSeat(s)?.name).toBe('甲');
  });

  it('Ban 阶段：按座次每人连续 Ban 2 个，全员 Ban 完进入 Pick', () => {
    const names = ['甲', '乙', '丙'];
    let s = createBpSim(names);
    const banIds = ['skywalker', 'elm-yao', 'unhumanity', 'flashpoint', 'yy-xue', 'cs-champion', 'button', 'pivot'];
    for (let i = 0; i < names.length * BP_BANS_PER_PLAYER; i++) {
      expect(s.phase).toBe('ban');
      expect(bpSimCurrentSeat(s)?.name).toBe(names[Math.floor(i / BP_BANS_PER_PLAYER)]);
      s = must(bpSimBan(s, banIds[i]!));
    }
    expect(s.phase).toBe('pick');
    expect(s.bans.length).toBe(names.length * BP_BANS_PER_PLAYER);
    expect(s.bans.map((b) => b.order)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(bpSimCurrentSeat(s)?.name).toBe('甲');
    expect(bpBanBlockReason(s, 'skywalker')).toBe('已进入选人阶段，不能再禁用');
  });

  it('重复 Ban / Pick 与阶段错误都有中文原因', () => {
    let s = createBpSim(['甲', '乙']);
    s = must(bpSimBan(s, 'skywalker'));
    expect(bpBanBlockReason(s, 'skywalker')).toContain('已经被禁用');
    expect(bpBanBlockReason(s, 'nope')).toBe('角色不存在');
    expect(bpPickBlockReason(s, 'elm-yao')).toBe('还在禁用阶段');
  });

  it('Pick 阶段：每人 1 个；禁掉/选走的角色不能再选', () => {
    let s = createBpSim(['甲', '乙']);
    for (const id of ['skywalker', 'elm-yao', 'unhumanity', 'flashpoint']) s = must(bpSimBan(s, id));
    expect(s.phase).toBe('pick');
    s = must(bpSimPick(s, 'yy-xue'));
    expect(bpSimCurrentSeat(s)?.name).toBe('乙');
    expect(bpPickBlockReason(s, 'skywalker')).toContain('已经被禁用');
    expect(bpPickBlockReason(s, 'yy-xue')).toContain('已经被选走');
    s = must(bpSimPick(s, 'cs-champion'));
    expect(s.phase).toBe('done');
    expect(bpSimCurrentSeat(s)).toBeNull();
    expect(bpPickBlockReason(s, 'button')).toBe('BP 已结束');
  });

  it('同一局同一系列只能被选一次（衍生物共享系列，不再同局放宽 2 次）', () => {
    let s = createBpSim(['甲', '乙', '丙']);
    s = finishBans(s, [...GAME_BANS, 'unhumanity', 'flashpoint']);
    expect(s.phase).toBe('pick');
    s = must(bpSimPick(s, 'skywalker')); // 甲选了杰杰一世
    // 乙、丙都不能再选同系列的任何形态
    expect(bpPickBlockReason(s, 'bp:挂哥')).toContain('系列本局已被选走');
    expect(bpSimPick(s, 'bp:挂哥').ok).toBe(false);
    expect(bpPickBlockReason(s, 'bp:修仙者')).toContain('系列本局已被选走');
  });

  it('跨局全局 BP：前八席系列每位玩家整场最多 2 次，其余 1 次', () => {
    let s = createBpSim(['甲', '乙']);
    s = finishBans(s, GAME_BANS);
    s = must(bpSimPick(s, 'skywalker')); // 甲用掉杰杰一世 1 次
    s = must(bpSimPick(s, 'button')); // 乙用掉轴承 1 次（非前八席，整场上限 1）
    expect(s.phase).toBe('done');
    expect(bpSimUsedCount(s, 'seat-1', 'series:skywalker')).toBe(1);
    expect(bpSimUsedCount(s, 'seat-2', 'series:button')).toBe(1);

    // 下一局：上一局赢家乙先手，全局 BP 次数保留
    let g2 = bpSimNextGame(s, 'seat-2');
    expect(g2.phase).toBe('ban');
    expect(g2.seats.map((x) => x.name)).toEqual(['乙', '甲']);
    expect(g2.seats.every((x) => x.roleId === null)).toBe(true);
    g2 = finishBans(g2, GAME_BANS);
    g2 = must(bpSimPick(g2, 'yy-xue')); // 乙第一手
    // 甲同系列第二用（前八席系列整场可用 2 次）→ 允许
    g2 = must(bpSimPick(g2, 'bp:挂哥'));
    expect(bpSimUsedCount(g2, 'seat-1', 'series:skywalker')).toBe(2);

    // 第三局：甲先手（上一局赢家），前八席系列 2 次已满 → 被全局 BP 挡住
    let g3 = bpSimNextGame(g2, 'seat-1');
    expect(g3.seats.map((x) => x.name)).toEqual(['甲', '乙']);
    g3 = finishBans(g3, GAME_BANS);
    expect(bpPickBlockReason(g3, 'skywalker')).toContain('已使用【杰杰一世】系列 2 次（上限 2 次）');
    expect(bpPickBlockReason(g3, 'bp:修仙者')).toContain('上限 2 次');
    expect(bpSimPick(g3, 'skywalker').ok).toBe(false);
    g3 = must(bpSimPick(g3, 'flashpoint')); // 甲换别的系列可以
    // 乙的轴承整场上限 1 次已满；甲没选过轴承系列不受影响（跨局按玩家各自计数）
    expect(bpPickBlockReason(g3, 'button')).toContain('已使用【轴承】系列 1 次（上限 1 次）');
    expect(bpSimPick(g3, 'button').ok).toBe(false);
    expect(bpPickBlockReason(g3, 'bp:幻·轴承')).toContain('上限 1 次');

    // 下一局座次编辑保留座位 id 与全局 BP 记录
    const g4 = bpSimNextGame(g3, 'seat-1');
    const moved = bpSimMoveSeat(g4, 0, 1);
    expect(moved.seats.map((x) => x.name)).toEqual(['乙', '甲']);
    expect(bpSimUsedCount(moved, 'seat-1', 'series:skywalker')).toBe(2);
    expect(bpSimUsedCount(moved, 'seat-2', 'series:button')).toBe(1);
  });

  it('撤回上一步：可连续撤回 Ban/Pick，回到上一步行动者；撤回 Pick 时全局 BP 次数一并回退', () => {
    let s = createBpSim(['甲', '乙']);
    const start = s;
    s = must(bpSimBan(s, 'skywalker'));
    expect(bpSimCurrentSeat(s)?.name).toBe('甲');
    s = must(bpSimBan(s, 'elm-yao'));
    expect(bpSimCurrentSeat(s)?.name).toBe('乙');
    s = bpSimUndo(s);
    expect(s.bans.length).toBe(1);
    expect(bpSimCurrentSeat(s)?.name).toBe('甲');
    s = bpSimUndo(s);
    expect(s.bans.length).toBe(0);
    expect(s.history.length).toBe(0);
    expect(bpSimUndo(s)).toBe(s);
    expect(start.history.length).toBe(0);

    let p = finishBans(createBpSim(['甲', '乙']), GAME_BANS);
    p = must(bpSimPick(p, 'skywalker'));
    expect(bpSimUsedCount(p, 'seat-1', 'series:skywalker')).toBe(1);
    p = bpSimUndo(p);
    expect(bpSimUsedCount(p, 'seat-1', 'series:skywalker')).toBe(0);
    expect(p.phase).toBe('pick');
    expect(p.picks.length).toBe(0);
  });

  it('座次：开局前可改人数/换位/随机；开局后不可改顺序，但昵称随时可改', () => {
    let s = createBpSim(['甲', '乙', '丙']);
    expect(bpSimCanEditSeats(s)).toBe(true);
    expect(bpSimMoveSeat(s, 0, 2).seats.map((x) => x.name)).toEqual(['乙', '丙', '甲']);
    expect(bpSimSetSeats(s, ['A', 'B']).seats.map((x) => x.name)).toEqual(['A', 'B']);
    let seed = 42;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const shuffled = bpSimShuffleSeats(s, rng).seats.map((x) => x.name);
    expect(shuffled.slice().sort()).toEqual(['丙', '乙', '甲'].sort());

    s = must(bpSimBan(s, 'skywalker'));
    expect(bpSimCanEditSeats(s)).toBe(false);
    expect(bpSimMoveSeat(s, 0, 1)).toBe(s);
    let renamed = bpSimRenameSeats(s, ['新甲', '新乙', '新丙']);
    expect(renamed.seats.map((x) => x.name)).toEqual(['新甲', '新乙', '新丙']);
    renamed = bpSimUndo(renamed);
    expect(renamed.seats.map((x) => x.name)).toEqual(['新甲', '新乙', '新丙']);
  });

  it('角色可选性汇总（已禁/已选/同局系列被选走/可选）', () => {
    let s = createBpSim(['甲', '乙']);
    s = must(bpSimBan(s, 'skywalker'));
    expect(bpCharacterAvailability(s, 'skywalker').status).toBe('banned');
    expect(bpCharacterAvailability(s, 'nope').status).toBe('blocked');
    for (const id of ['elm-yao', 'unhumanity', 'flashpoint']) s = must(bpSimBan(s, id));
    s = must(bpSimPick(s, 'yy-xue'));
    expect(bpCharacterAvailability(s, 'yy-xue').status).toBe('picked');
    expect(bpCharacterAvailability(s, 'cs-champion').status).toBe('available');
    s = must(bpSimPick(s, 'button'));
    expect(s.phase).toBe('done');
    expect(bpCharacterAvailability(s, 'button').status).toBe('picked');
  });

  it('赛后零和致敬(对方+0.5/自己-0.5)与房间多局战绩整合/导出格式正确', () => {
    const seats = [
      { id: 'seat-1', name: '甲' },
      { id: 'seat-2', name: '乙' },
      { id: 'seat-3', name: '丙' },
    ];
    // 乙获胜(+2)，甲致敬乙，丙致敬甲，乙自赞被忽略 => 甲收1送1(0)，乙收1送0(+0.5)，丙收0送1(-0.5)，全场总和=0
    const scores = computeBpGameScores(seats, 'seat-2', {
      'seat-1': 'seat-2',
      'seat-2': 'seat-2', // 自己点自己忽略
      'seat-3': 'seat-1',
    });
    expect(scores[0]!).toMatchObject({ playerName: '甲', baseScore: -1, tributeCount: 1, tributeScore: 0, totalScore: -1 });
    expect(scores[1]!).toMatchObject({ playerName: '乙', baseScore: 2, tributeCount: 1, tributeScore: 0.5, totalScore: 2.5 });
    expect(scores[2]!).toMatchObject({ playerName: '丙', baseScore: -1, tributeCount: 0, tributeScore: -0.5, totalScore: -1.5 });
    expect(scores.reduce((sum, s) => sum + s.totalScore, 0)).toBe(0);
    expect(formatBpScore(2.5)).toBe('+2.5');
    expect(formatBpScore(-1.5)).toBe('-1.5');

    const standings = aggregateBpRoomStandings([
      { players: scores },
      {
        players: [
          { playerName: '甲', isWinner: true, baseScore: 2, tributeCount: 1, tributeScore: 0.5, totalScore: 2.5 },
          { playerName: '乙', isWinner: false, baseScore: -1, tributeCount: 0, tributeScore: -0.5, totalScore: -1.5 },
          { playerName: '丙', isWinner: false, baseScore: -1, tributeCount: 0, tributeScore: 0, totalScore: -1 },
        ],
      },
    ]);
    expect(standings[0]!.playerName).toBe('甲');
    expect(standings[0]!.totalScore).toBe(1.5);
    expect(standings[0]!.tributeCount).toBe(2);

    const report = {
      bpRoomId: 'BP-888888',
      totalGames: 1,
      startedAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:10:00.000Z',
      standings,
      games: [],
    };
    expect(formatBpRoomSummaryText(report)).toContain('BP-888888');
    const csv = buildBpRoomCsvData(report);
    expect(csv.headers).toContain('致敬加分');
    expect(csv.rows.length).toBe(3);
  });

  it('统一帝国阵营命名且《指导纲要.pdf》未上线角色技能可正常读取', () => {
    expect(BP_FACTION_LABEL.top8).toBe('前八席');
    expect(BP_FACTION_LABEL.teachers).toBe('教谕院');
    expect(BP_FACTION_LABEL.stars).toBe('群星署');
    expect(BP_FACTION_LABEL.groups).toBe('群星群像');
    expect(BP_FACTION_LABEL.unknown).toBe('无阵营');

    expect(getBpCharacterSkills('bp:挂哥').map((s) => s.name)).toEqual(['挂哥', '藤甲']);
    expect(getBpCharacterSkills('bp:修仙者').map((s) => s.name)).toEqual(['隐匿', '得道', '弹劾']);
    expect(getBpCharacterSkills('shen-nv').map((s) => s.name)).toEqual(['金科', '玉律', '金玉良言']);
    expect(getBpCharacterSkills('tiger').map((s) => s.name)).toEqual(['司洁', '值日']);
    expect(getBpCharacterSkills('bp:学农·组长').some((s) => s.tag === '场地技' && s.name === '学农')).toBe(true);
    expect(getBpCharacterSkills('bp:军事战略部门').map((s) => s.name)).toEqual(['回忆', '殁亡']);
  });
});
