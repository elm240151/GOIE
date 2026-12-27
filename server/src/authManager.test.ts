// 免密纯 ID 登录系统、自由改名、防呆机制（防手滑建废号/防误顶号/管理员口令）与战绩权限隔离测试。
import { describe, expect, it, vi } from 'vitest';
import type { Server } from 'socket.io';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CLIENT_EVENTS, SERVER_EVENTS, type AuthLoginAck, type AckResult } from '@gdys/shared';
import { MemoryPlayerStore } from './playerStore';
import { AuthManager, type AuthSocket } from './authManager';
import { RoomManager } from './roomManager';
import { MemoryScoreStore } from './scoreStore';
import { registerHandlers } from './socketHandlers';
import { SupabaseAnalyticsStore } from './supabaseStore';

function createFakeSocket(id: string) {
  const handlers = new Map<string, (payload?: unknown, ack?: (res: unknown) => void) => unknown>();
  const emitted: { ev: string; payload: unknown }[] = [];
  const socket: AuthSocket & {
    connected: boolean;
    on: (ev: string, fn: (payload?: unknown, ack?: (res: unknown) => void) => unknown) => void;
    emitted: { ev: string; payload: unknown }[];
    disconnected: boolean;
  } = {
    id,
    connected: true,
    disconnected: false,
    emitted,
    on: (ev, fn) => {
      handlers.set(ev, fn);
    },
    emit: (ev, payload) => {
      emitted.push({ ev, payload });
    },
    disconnect: () => {
      socket.connected = false;
      socket.disconnected = true;
      const dc = handlers.get('disconnect');
      if (dc) dc();
    },
  };
  return { socket, handlers };
}

describe('AuthManager：免密纯 ID 登录、防呆与改名', () => {
  it('防手滑建废号：未注册 ID 先返回 need_register，确认后再建号（默认 4000 点、昵称同 ID）', async () => {
    const store = new MemoryPlayerStore();
    const auth = new AuthManager({ store });
    const { socket } = createFakeSocket('s1');

    const step1 = await auth.login(socket, { playerId: 'alice' });
    expect(step1).toEqual({ status: 'need_register', playerId: 'alice' });
    expect(await store.getById('alice')).toBeNull();
    expect(auth.getSession('s1')).toBeNull();

    const step2 = await auth.login(socket, { playerId: 'alice', confirmRegister: true });
    expect(step2.status).toBe('ok');
    if (step2.status === 'ok') {
      expect(step2.profile.playerId).toBe('alice');
      expect(step2.profile.nickname).toBe('alice');
      expect(step2.profile.points).toBe(4000);
      expect(step2.profile.isAdmin).toBe(false);
    }
    expect(auth.isOnline('alice')).toBe(true);
  });

  it('防误顶号：在线账号二次登录先返回 need_takeover，确认后踢掉旧连接并绑定新连接', async () => {
    const store = new MemoryPlayerStore();
    await store.create('bob');
    const auth = new AuthManager({ store });
    const s1 = createFakeSocket('s1');
    const s2 = createFakeSocket('s2');

    const r1 = await auth.login(s1.socket, { playerId: 'bob' });
    expect(r1.status).toBe('ok');

    const r2 = await auth.login(s2.socket, { playerId: 'bob' });
    expect(r2).toEqual({ status: 'need_takeover', playerId: 'bob', nickname: 'bob' });
    expect(s1.socket.disconnected).toBe(false);

    const r3 = await auth.login(s2.socket, { playerId: 'bob', forceTakeover: true });
    expect(r3.status).toBe('ok');
    expect(s1.socket.disconnected).toBe(true);
    expect(s1.socket.emitted.some((e) => e.ev === SERVER_EVENTS.authKicked)).toBe(true);
    expect(auth.getSession('s1')).toBeNull();
    expect(auth.getSession('s2')?.playerId).toBe('bob');
    expect(auth.isOnline('bob')).toBe(true);
  });

  it('管理员口令保护：Elm 需输入正确口令（默认 2401 或 ADMIN_PASSCODE）方可登录', async () => {
    const store = new MemoryPlayerStore();
    const auth = new AuthManager({ store, adminPasscode: '2401' });
    const { socket } = createFakeSocket('s-admin');

    const need = await auth.login(socket, { playerId: 'Elm' });
    expect(need).toEqual({ status: 'need_passcode', playerId: 'Elm', nickname: 'Elm' });

    await expect(auth.login(socket, { playerId: 'Elm', passcode: '0000' })).rejects.toThrow('管理员口令错误');

    const ok = await auth.login(socket, { playerId: 'Elm', passcode: '2401' });
    expect(ok.status).toBe('ok');
    if (ok.status === 'ok') {
      expect(ok.profile.isAdmin).toBe(true);
      expect(ok.profile.playerId).toBe('Elm');
    }
  });

  it('自由改名：校验非空与长度，更新数据库 nickname 且 player_id 不变', async () => {
    const store = new MemoryPlayerStore();
    await store.create('charlie');
    const auth = new AuthManager({ store });
    const { socket } = createFakeSocket('s1');
    await auth.login(socket, { playerId: 'charlie' });

    await expect(auth.rename('s1', '   ')).rejects.toThrow('昵称不能为空');
    await expect(auth.rename('s1', '一二三四五六七八九十十一二')).rejects.toThrow('不能超过 12');

    const updated = await auth.rename('s1', '查理大帝');
    expect(updated.playerId).toBe('charlie');
    expect(updated.nickname).toBe('查理大帝');
    expect((await store.getById('charlie'))?.nickname).toBe('查理大帝');
    expect(auth.getSession('s1')?.nickname).toBe('查理大帝');
  });
});

describe('战绩权限隔离与房间改名实时同步', () => {
  it('普通玩家仅能查询包含自己 player_id 的战绩，管理员可看全服；房间内改名实时广播', async () => {
    const playerStore = new MemoryPlayerStore();
    await playerStore.create('u1', { nickname: '玩家一' });
    await playerStore.create('u2', { nickname: '玩家二' });
    const auth = new AuthManager({ store: playerStore, adminPasscode: '2401' });
    const scoreStore = new MemoryScoreStore();

    // 预写入两场不同参与者的战绩
    await scoreStore.upsertSession({
      id: 'sess-u1',
      roomCode: '100001',
      mode: 'casual',
      startedAt: '2026-12-27T01:00:00.000Z',
      updatedAt: '2026-12-27T01:10:00.000Z',
      players: [
        { id: 'seat-a', accountId: 'u1', name: '玩家一', totalScore: 1 },
        { id: 'seat-b', accountId: 'u3', name: '玩家三', totalScore: -1 },
      ],
      rounds: [
        {
          round: 1,
          endedAt: '2026-12-27T01:10:00.000Z',
          winnerId: 'seat-a',
          players: [
            { id: 'seat-a', accountId: 'u1', name: '玩家一', roleId: 'rf', score: 1 },
            { id: 'seat-b', accountId: 'u3', name: '玩家三', roleId: 'doggie', score: -1 },
          ],
        },
      ],
    });
    await scoreStore.upsertSession({
      id: 'sess-u2',
      roomCode: '100002',
      mode: 'match',
      startedAt: '2026-12-27T02:00:00.000Z',
      updatedAt: '2026-12-27T02:10:00.000Z',
      players: [
        { id: 'seat-c', accountId: 'u2', name: '玩家二', totalScore: 2 },
        { id: 'seat-d', accountId: 'u3', name: '玩家三', totalScore: -2 },
      ],
      rounds: [
        {
          round: 1,
          endedAt: '2026-12-27T02:10:00.000Z',
          winnerId: 'seat-c',
          players: [
            { id: 'seat-c', accountId: 'u2', name: '玩家二', roleId: 'director', score: 2 },
            { id: 'seat-d', accountId: 'u3', name: '玩家三', roleId: 'yuxin', score: -2 },
          ],
        },
      ],
    });

    const rooms = new RoomManager({ roles: new Map(), scoreStore });
    const connectionCbs: ((s: unknown) => void)[] = [];
    const io = {
      on: (ev: string, cb: (s: unknown) => void) => {
        if (ev === 'connection') connectionCbs.push(cb);
      },
    };
    registerHandlers(io as unknown as Server, rooms, undefined, auth);

    const connectClient = (id: string) => {
      const c = createFakeSocket(id);
      for (const cb of connectionCbs) cb(c.socket);
      return c;
    };

    const c1 = connectClient('sock-u1');
    const cAdmin = connectClient('sock-elm');

    // 未登录查战绩被拒
    const unauthAck = vi.fn();
    await c1.handlers.get(CLIENT_EVENTS.statsSummary)!({ mode: 'all' }, unauthAck);
    expect(unauthAck).toHaveBeenCalledWith({ ok: false, error: '请先登录账号' });

    // u1 登录
    const loginAck1 = vi.fn();
    await c1.handlers.get(CLIENT_EVENTS.authLogin)!({ playerId: 'u1' }, loginAck1);
    expect((loginAck1.mock.calls[0]?.[0] as AckResult<AuthLoginAck>).ok).toBe(true);

    // u1 只能看到包含 u1 的 1 场战绩
    const statsU1 = vi.fn();
    await c1.handlers.get(CLIENT_EVENTS.statsSummary)!({ mode: 'all' }, statsU1);
    const resU1 = statsU1.mock.calls[0]?.[0] as { ok: true; totalMatches: number; recentMatches: { roomCode: string }[] };
    expect(resU1.ok).toBe(true);
    expect(resU1.totalMatches).toBe(1);
    expect(resU1.recentMatches[0]?.roomCode).toBe('100001');

    const scoresU1 = vi.fn();
    await c1.handlers.get(CLIENT_EVENTS.scoreList)!({}, scoresU1);
    expect((scoresU1.mock.calls[0]?.[0] as { ok: true; sessions: { id: string }[] }).sessions.map((s) => s.id)).toEqual([
      'sess-u1',
    ]);

    // Elm 管理员登录，能看到全服 2 场战绩
    const loginAdmin = vi.fn();
    await cAdmin.handlers.get(CLIENT_EVENTS.authLogin)!({ playerId: 'Elm', passcode: '2401' }, loginAdmin);
    expect((loginAdmin.mock.calls[0]?.[0] as AckResult<AuthLoginAck>).ok).toBe(true);

    const statsAdmin = vi.fn();
    await cAdmin.handlers.get(CLIENT_EVENTS.statsSummary)!({ mode: 'all' }, statsAdmin);
    const resAdmin = statsAdmin.mock.calls[0]?.[0] as { ok: true; totalMatches: number };
    expect(resAdmin.ok).toBe(true);
    expect(resAdmin.totalMatches).toBe(2);

    // u1 建房后改名，房间广播实时同步新昵称
    const createAck = vi.fn();
    c1.handlers.get(CLIENT_EVENTS.roomCreate)!({ name: '玩家一', mode: 'casual' }, createAck);
    expect((createAck.mock.calls[0]?.[0] as { ok: boolean }).ok).toBe(true);

    const renameAck = vi.fn();
    await c1.handlers.get(CLIENT_EVENTS.authRename)!({ nickname: '一号大佬' }, renameAck);
    expect((renameAck.mock.calls[0]?.[0] as { ok: true; profile: { nickname: string } }).profile.nickname).toBe('一号大佬');

    const roomUpdates = c1.socket.emitted.filter((e) => e.ev === SERVER_EVENTS.roomUpdated);
    const latestRoom = roomUpdates[roomUpdates.length - 1]?.payload as { players: { name: string }[] };
    expect(latestRoom.players[0]?.name).toBe('一号大佬');
  });

  it('SupabaseAnalyticsStore.getSummary 对普通玩家仅拉取包含其 player_id 的对局', async () => {
    const matchPlayersEq = vi.fn(async () => ({
      data: [{ match_id: 'm1' }],
      error: null,
    }));
    const matchesIn = vi.fn(async () => ({
      data: [
        {
          id: 'm1',
          room_code: '666666',
          mode: 'casual',
          duration_seconds: 60,
          total_rounds: 3,
          winner_name: 'Alice',
          winner_role_name: 'R.F',
          created_at: '2026-12-27T00:00:00.000Z',
        },
      ],
      error: null,
    }));
    const mockClient = {
      from: vi.fn((table: string) => {
        if (table === 'match_players') {
          return {
            select: vi.fn((cols: string) => {
              if (cols === 'match_id') {
                return { eq: matchPlayersEq };
              }
              return {
                in: vi.fn(async () => ({
                  data: [
                    {
                      match_id: 'm1',
                      player_id: 'alice',
                      player_name: 'Alice',
                      role_id: 'rf',
                      role_name: 'R.F',
                      faction: 'stars',
                      pick_order: null,
                      is_winner: true,
                      score_delta: 1,
                      remaining_cards: 0,
                    },
                  ],
                  error: null,
                })),
              };
            }),
          };
        }
        if (table === 'matches') {
          return {
            select: vi.fn(() => ({
              order: vi.fn(() => ({
                limit: vi.fn(() => ({
                  in: matchesIn,
                })),
              })),
            })),
          };
        }
        if (table === 'match_bans') {
          return {
            select: vi.fn(() => ({
              in: vi.fn(async () => ({ data: [], error: null })),
            })),
          };
        }
        throw new Error(`unexpected table ${table}`);
      }),
    };

    const store = new SupabaseAnalyticsStore({ client: mockClient as unknown as SupabaseClient });
    const summary = await store.getSummary('all', { playerId: 'alice', isAdmin: false });
    expect(matchPlayersEq).toHaveBeenCalledWith('player_id', 'alice');
    expect(matchesIn).toHaveBeenCalledWith('id', ['m1']);
    expect(summary.totalMatches).toBe(1);
    expect(summary.recentMatches[0]?.id).toBe('m1');
  });
});
