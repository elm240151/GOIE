import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { computeAnalyticsFromRecords, SupabaseAnalyticsStore, type RawMatchRow } from './supabaseStore';

describe('SupabaseAnalyticsStore & 统计聚合', () => {
  it('未配置环境变量时自动降级跳过，recordMatch 安全无报错', async () => {
    const store = new SupabaseAnalyticsStore({ url: '', serviceRoleKey: '' });
    expect(store.enabled).toBe(false);
    await expect(
      store.recordMatch({
        roomCode: '123456',
        mode: 'casual',
        durationSeconds: 30,
        totalRounds: 3,
        winnerPlayerId: 'p1',
        winnerName: '甲',
        winnerRoleId: 'rf',
        winnerRoleName: '兰登·费夫 R.F',
        winnerFaction: 'stars',
        players: [],
        bans: [],
      }),
    ).resolves.toBeUndefined();
  });

  it('computeAnalyticsFromRecords 正确计算角色胜率、被 Ban 率、BP 参与率与玩家最常使用角色', () => {
    const rows: RawMatchRow[] = [
      {
        id: 'm1',
        room_code: '111111',
        mode: 'match',
        duration_seconds: 120,
        total_rounds: 6,
        winner_name: 'Alice',
        winner_role_name: 'R.F',
        created_at: '2026-12-13T10:00:00.000Z',
        players: [
          {
            playerName: 'Alice',
            roleId: 'rf',
            roleName: 'R.F',
            faction: 'stars',
            pickOrder: 1,
            isWinner: true,
            scoreDelta: 1,
            remainingCards: 0,
          },
          {
            playerName: 'Bob',
            roleId: 'doggie',
            roleName: '修勾',
            faction: 'teachers',
            pickOrder: 2,
            isWinner: false,
            scoreDelta: -1,
            remainingCards: 3,
          },
        ],
        bans: [
          { roleId: 'director', roleName: '房导', bannedByName: 'Alice', bannedByFaction: 'stars', banOrder: 1 },
          { roleId: 'yuxin', roleName: '屿昕', bannedByName: 'Bob', bannedByFaction: 'teachers', banOrder: 2 },
        ],
      },
      {
        id: 'm2',
        room_code: '222222',
        mode: 'casual',
        duration_seconds: 80,
        total_rounds: 4,
        winner_name: 'Alice',
        winner_role_name: 'R.F',
        created_at: '2026-12-13T11:00:00.000Z',
        players: [
          {
            playerName: 'Alice',
            roleId: 'rf',
            roleName: 'R.F',
            faction: 'stars',
            pickOrder: null,
            isWinner: true,
            scoreDelta: 1,
            remainingCards: 0,
          },
          {
            playerName: 'Bob',
            roleId: 'director',
            roleName: '房导',
            faction: 'teachers',
            pickOrder: null,
            isWinner: false,
            scoreDelta: -1,
            remainingCards: 2,
          },
        ],
        bans: [],
      },
    ];

    const all = computeAnalyticsFromRecords(rows, 'all', 'supabase');
    expect(all.totalMatches).toBe(2);
    expect(all.matchModeTotal).toBe(1);
    const rfStat = all.roles.find((r) => r.roleId === 'rf')!;
    expect(rfStat.picks).toBe(2);
    expect(rfStat.wins).toBe(2);
    expect(rfStat.winRatePct).toBe(100);
    expect(rfStat.bpPresencePct).toBe(100);

    const dirStat = all.roles.find((r) => r.roleId === 'director')!;
    expect(dirStat.banCount).toBe(1);
    expect(dirStat.banRatePct).toBe(100);

    const matchOnly = computeAnalyticsFromRecords(rows, 'match', 'supabase');
    expect(matchOnly.totalMatches).toBe(1);
    expect(matchOnly.players.find((p) => p.playerName === 'Alice')?.favoriteRoleId).toBe('rf');
  });

  it('recordMatch 写入 matches、match_players 与 match_bans', async () => {
    const inserts: { table: string; payload: unknown }[] = [];
    const mockClient = {
      from: vi.fn((table: string) => ({
        insert: vi.fn((payload: unknown) => {
          inserts.push({ table, payload });
          if (table === 'matches') {
            return {
              select: () => ({
                single: async () => ({ data: { id: 'uuid-match-1' }, error: null }),
              }),
            };
          }
          return Promise.resolve({ error: null });
        }),
      })),
    } as unknown as SupabaseClient;

    const store = new SupabaseAnalyticsStore({ client: mockClient });
    expect(store.enabled).toBe(true);
    await store.recordMatch({
      roomCode: '654321',
      mode: 'match',
      durationSeconds: 95,
      totalRounds: 5,
      winnerPlayerId: 'p1',
      winnerName: 'Alice',
      winnerRoleId: 'rf',
      winnerRoleName: 'R.F',
      winnerFaction: 'stars',
      players: [
        {
          playerId: 'p1',
          playerName: 'Alice',
          roleId: 'rf',
          roleName: 'R.F',
          faction: 'stars',
          pickOrder: 1,
          isWinner: true,
          scoreDelta: 1,
          remainingCards: 0,
          isEliminated: false,
        },
      ],
      bans: [
        {
          roleId: 'director',
          roleName: '房导',
          bannedByPlayerId: 'p1',
          bannedByName: 'Alice',
          bannedByFaction: 'stars',
          banOrder: 1,
        },
      ],
    });

    expect(inserts.map((x) => x.table)).toEqual(['matches', 'match_players', 'match_bans']);
  });
});
