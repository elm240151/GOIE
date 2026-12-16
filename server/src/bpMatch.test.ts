import { describe, expect, it, vi } from 'vitest';
import type { BpMatchSavePayload } from '@gdys/shared';
import { bpFactionLabel, getBpCharacter } from '@gdys/shared';
import { buildBpMatchInput, bpInputToRawRow, MemoryBpMatchStore } from './bpMatch';
import { RoomManager } from './roomManager';
import { MemoryScoreStore } from './scoreStore';
import { computeAnalyticsFromRecords, type AnalyticsStore, type MatchAnalyticsInput } from './supabaseStore';

function validPayload(): BpMatchSavePayload {
  return {
    players: [
      { seat: 1, playerName: 'Alice', roleId: 'skywalker' },
      { seat: 2, playerName: 'Bob', roleId: 'bp:挂哥' },
      { seat: 3, playerName: 'Carol', roleId: 'button' },
    ],
    bans: [
      { roleId: 'yy-xue', seat: 1, banOrder: 1 },
      { roleId: 'cs-champion', seat: 1, banOrder: 2 },
      { roleId: 'elm-yao', seat: 2, banOrder: 3 },
      { roleId: 'unhumanity', seat: 2, banOrder: 4 },
      { roleId: 'flashpoint', seat: 3, banOrder: 5 },
      { roleId: 'director', seat: 3, banOrder: 6 },
    ],
    winnerSeat: 2,
    rounds: 5,
    note: '线下开黑第 3 局',
  };
}

describe('buildBpMatchInput（纯 BP 结果校验）', () => {
  it('整理成统一战绩输入：bp 模式、胜者加分、Ban 顺序、备注齐全', () => {
    const input = buildBpMatchInput(validPayload());
    expect(input.mode).toBe('bp');
    expect(input.roomCode).toMatch(/^BP-[0-9A-Z]{6}$/);
    expect(input.totalRounds).toBe(5);
    expect(input.note).toBe('线下开黑第 3 局');
    expect(input.players.length).toBe(3);
    const alice = input.players[0]!;
    expect(alice.playerId).toBe('bp-seat-1');
    expect(alice.roleId).toBe('skywalker');
    expect(alice.roleName).toBe(getBpCharacter('skywalker')!.name);
    expect(alice.pickOrder).toBe(1);
    expect(alice.isWinner).toBe(false);
    expect(alice.scoreDelta).toBe(-1);
    const bob = input.players[1]!;
    expect(bob.isWinner).toBe(true);
    expect(bob.scoreDelta).toBe(2); // 赢家 + (人数 - 1)
    const carol = input.players[2]!;
    expect(carol.roleId).toBe('button');
    expect(carol.faction.length).toBeGreaterThan(0);
    expect(bpFactionLabel(carol.faction)).not.toBe('');
    expect(input.winnerPlayerId).toBe('bp-seat-2');
    expect(input.winnerName).toBe('Bob');
    expect(input.winnerRoleId).toBe('bp:挂哥');
    expect(input.winnerRoleName).toBe('挂哥');
    expect(input.winnerFaction!.length).toBeGreaterThan(0);
    expect(input.bans.map((b) => b.banOrder)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(input.bans[0]!.bannedByName).toBe('Alice');
    expect(input.bans[0]!.bannedByPlayerId).toBe('bp-seat-1');
    expect(input.bans[5]!.bannedByName).toBe('Carol');
  });

  it('Ban 提交顺序打乱时按 banOrder 重新排序', () => {
    const payload = validPayload();
    payload.bans.reverse();
    const input = buildBpMatchInput(payload);
    expect(input.bans.map((b) => b.banOrder)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('角色不存在 / 重复选择 / 座次重复 / 昵称重复 / 胜者非法都给出中文原因', () => {
    const bad = (mutate: (p: BpMatchSavePayload) => void) => {
      const p = validPayload();
      mutate(p);
      expect(() => buildBpMatchInput(p)).toThrow();
    };
    bad((p) => (p.players[0]!.roleId = 'nope'));
    bad((p) => (p.players[1]!.roleId = p.players[0]!.roleId));
    bad((p) => (p.players[1]!.seat = 1));
    bad((p) => (p.players[1]!.playerName = ' Alice '));
    bad((p) => (p.winnerSeat = 99));
    bad((p) => (p.players = p.players.slice(0, 1)));
    expect(() => buildBpMatchInput({ ...validPayload(), players: [] })).toThrow('至少需要 2 名玩家');
  });

  it('前八席系列最多选 2 次、其他系列最多 1 次', () => {
    const p = validPayload();
    p.players[2]!.roleId = 'bp:修仙者'; // 与 skywalker 同 series:skywalker，共 3 次
    expect(() => buildBpMatchInput(p)).toThrow(/最多选 2 次/);
    const q = validPayload();
    q.players.push({ seat: 4, playerName: 'Dave', roleId: 'bp:幻·轴承' }); // 与 button 同 series:button，第 2 次
    expect(() => buildBpMatchInput(q)).toThrow(/最多选 1 次/);
  });

  it('注释过长截断、回合数兜底、Ban 角色与选中角色冲突报错', () => {
    const p = validPayload();
    p.note = 'x'.repeat(600);
    p.rounds = 0;
    const input = buildBpMatchInput(p);
    expect(input.note!.length).toBe(500);
    expect(input.totalRounds).toBe(1);
    const q = validPayload();
    q.bans[0]!.roleId = 'skywalker';
    expect(() => buildBpMatchInput(q)).toThrow(/同时出现在禁用与选用中/);
  });

  it('bpInputToRawRow 转成统计用的原始行', () => {
    const input = buildBpMatchInput(validPayload());
    const row = bpInputToRawRow(input, 'local-bp-1', '2026-12-14T00:00:00.000Z');
    expect(row.mode).toBe('bp');
    expect(row.note).toBe('线下开黑第 3 局');
    expect(row.players.length).toBe(3);
    expect(row.bans.length).toBe(6);
    expect(row.winner_name).toBe('Bob');
  });
});

describe('纯 BP 写入与统计打通', () => {
  it('saveBpMatch：云端已配置时调用 recordMatch 并返回 supabase', async () => {
    const calls: MatchAnalyticsInput[] = [];
    const analyticsStore: AnalyticsStore = {
      enabled: true,
      recordMatch: vi.fn(async (input: MatchAnalyticsInput) => {
        calls.push(input);
      }),
      getSummary: vi.fn(),
    };
    const manager = new RoomManager({
      roles: new Map(),
      scoreStore: new MemoryScoreStore(),
      analyticsStore,
    });
    const ack = await manager.saveBpMatch(validPayload());
    expect(ack.storage).toBe('supabase');
    expect(ack.roomCode).toMatch(/^BP-/);
    expect(calls.length).toBe(1);
    expect(calls[0]!.mode).toBe('bp');
    expect(calls[0]!.note).toBe('线下开黑第 3 局');
  });

  it('未配置云端时降级本地成绩，且本地统计包含纯 BP 局', async () => {
    const bpStore = new MemoryBpMatchStore();
    const manager = new RoomManager({
      roles: new Map(),
      scoreStore: new MemoryScoreStore(),
      bpStore,
    });
    const ack = await manager.saveBpMatch(validPayload());
    expect(ack.storage).toBe('local');
    expect(ack.roomCode).toMatch(/^BP-/);
    expect((await bpStore.list()).length).toBe(1);

    const all = await manager.getStatsSummary('all');
    expect(all.totalMatches).toBe(1);
    expect(all.bpModeTotal).toBe(1);
    expect(all.recentMatches[0]!.mode).toBe('bp');
    expect(all.recentMatches[0]!.note).toBe('线下开黑第 3 局');

    const bpOnly = await manager.getStatsSummary('bp');
    expect(bpOnly.totalMatches).toBe(1);
    const matchOnly = await manager.getStatsSummary('match');
    expect(matchOnly.totalMatches).toBe(0);

    const alice = all.players.find((p) => p.playerName === 'Alice')!;
    expect(alice.wins).toBe(0);
    expect(alice.totalGames).toBe(1);
    const bob = all.players.find((p) => p.playerName === 'Bob')!;
    expect(bob.wins).toBe(1);
    expect(bob.favoriteRoleId).toBe('bp:挂哥');

    const sky = all.roles.find((r) => r.roleId === 'skywalker')!;
    expect(sky.picks).toBe(1);
    expect(sky.winRatePct).toBe(0);
    // 纯 BP 局里，被 Ban 的角色也进入 BP 统计
    const banned = all.roles.find((r) => r.roleId === 'yy-xue')!;
    expect(banned.banCount).toBe(1);
    expect(banned.banRatePct).toBe(100);
  });

  it('同一角色不再重复写 banOrder / 统计中纯 BP 被禁率分母 = 比赛 + 纯 BP 局数', () => {
    const input = buildBpMatchInput(validPayload());
    const raw = bpInputToRawRow(input, 'm1', '2026-12-14T00:00:00.000Z');
    const summary = computeAnalyticsFromRecords([raw], 'bp', 'supabase');
    expect(summary.totalMatches).toBe(1);
    expect(summary.bpModeTotal).toBe(1);
    const dir = summary.roles.find((r) => r.roleId === 'director')!;
    expect(dir.banCount).toBe(1);
    expect(dir.banRatePct).toBe(100);
    const notice = summary.recentMatches[0]!;
    expect(notice.bans.map((b) => b.roleId)).toContain('director');
    expect(notice.players.map((p) => p.playerName)).toEqual(['Alice', 'Bob', 'Carol']);
  });
});

describe('纯 BP 房间多局整合与致敬加分', () => {
  it('支持同 bpRoomId 多局整合、+0.5 致敬加分，并拒绝给自己致敬或重复致敬', async () => {
    const bpStore = new MemoryBpMatchStore();
    const manager = new RoomManager({
      roles: new Map(),
      scoreStore: new MemoryScoreStore(),
      bpStore,
    });

    const p1 = validPayload();
    p1.bpRoomId = 'BP-777888';
    p1.gameNo = 1;
    p1.tributes = [
      { fromSeat: 1, toSeat: 2 },
      { fromSeat: 3, toSeat: 2 },
    ];
    const ack1 = await manager.saveBpMatch(p1);
    expect(ack1.bpRoomId).toBe('BP-777888');
    expect(ack1.gameNo).toBe(1);

    const p2 = validPayload();
    p2.bpRoomId = 'BP-777888';
    p2.gameNo = 2;
    p2.winnerSeat = 1;
    p2.tributes = [{ fromSeat: 2, toSeat: 1 }];
    await manager.saveBpMatch(p2);

    const summary = await manager.getStatsSummary('bp');
    expect(summary.bpRooms?.length).toBe(1);
    const room = summary.bpRooms![0]!;
    expect(room.bpRoomId).toBe('BP-777888');
    expect(room.totalGames).toBe(2);
    const bob = room.standings.find((s) => s.playerName === 'Bob')!;
    // 第1局 Bob 胜(+2) + 收2次致敬(+1) = +3；第2局 负(-1) + 送1次致敬(-0.5) = -1.5 => 合计 +1.5
    expect(bob.totalScore).toBe(1.5);
    expect(bob.tributeCount).toBe(2);
    expect(room.standings.reduce((sum, s) => sum + s.totalScore, 0)).toBe(0);

    expect(() => buildBpMatchInput({ ...p1, tributes: [{ fromSeat: 1, toSeat: 1 }] })).toThrow('不能给自己点致敬');
    expect(() =>
      buildBpMatchInput({
        ...p1,
        tributes: [
          { fromSeat: 1, toSeat: 2 },
          { fromSeat: 1, toSeat: 3 },
        ],
      }),
    ).toThrow('同一座次每局只能致敬一次');
  });

  it('deleteStatsMatches 支持按单局 id 与按 bpRoomId 整场删除并更新统计', async () => {
    const bpStore = new MemoryBpMatchStore();
    const manager = new RoomManager({
      roles: new Map(),
      scoreStore: new MemoryScoreStore(),
      bpStore,
    });

    const p1 = validPayload();
    p1.bpRoomId = 'BP-111222';
    p1.gameNo = 1;
    await manager.saveBpMatch(p1);

    const p2 = validPayload();
    p2.bpRoomId = 'BP-111222';
    p2.gameNo = 2;
    await manager.saveBpMatch(p2);

    const p3 = validPayload();
    p3.bpRoomId = 'BP-333444';
    p3.gameNo = 1;
    await manager.saveBpMatch(p3);

    const before = await manager.getStatsSummary('bp');
    expect(before.totalMatches).toBe(3);
    expect(before.bpRooms?.length).toBe(2);

    // 按单局删除 BP-333444 的那 1 局
    const targetId = before.recentMatches.find((m) => m.bpRoomId === 'BP-333444')!.id;
    const del1 = await manager.deleteStatsMatches({ matchIds: [targetId] });
    expect(del1.deleted).toBe(1);

    const mid = await manager.getStatsSummary('bp');
    expect(mid.totalMatches).toBe(2);
    expect(mid.bpRooms?.length).toBe(1);

    // 按整场房间删除 BP-111222
    const del2 = await manager.deleteStatsMatches({ bpRoomId: 'BP-111222' });
    expect(del2.deleted).toBe(2);

    const after = await manager.getStatsSummary('bp');
    expect(after.totalMatches).toBe(0);
    expect(after.bpRooms?.length).toBe(0);
  });
});
