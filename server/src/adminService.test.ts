// 管理后台后端鉴权与全套资产管理操作测试：
// - 非管理员/未通过口令验证一律拦截
// - 玩家列表与在线状态
// - 发放/收回皮肤、增减点数与积分、实时推送在线玩家
// - 全员发福利、删除废号（含踢掉在线废号、禁止删管理员/自己）
import { describe, expect, it, vi } from 'vitest';
import type { Server } from 'socket.io';
import { CLIENT_EVENTS, SERVER_EVENTS, type AdminPlayerRow, type PlayerProfile } from '@gdys/shared';
import { MemoryPlayerStore } from './playerStore';
import { AuthManager } from './authManager';
import { AdminService } from './adminService';
import { registerHandlers } from './socketHandlers';
import { RoomManager } from './roomManager';
import { MemoryScoreStore } from './scoreStore';

function createSocket(id: string) {
  const handlers = new Map<string, (p?: unknown, ack?: (r: unknown) => void) => unknown>();
  const emitted: { ev: string; payload: unknown }[] = [];
  const socket = {
    id,
    connected: true,
    disconnected: false,
    on: (ev: string, fn: (p?: unknown, ack?: (r: unknown) => void) => unknown) => handlers.set(ev, fn),
    emit: (ev: string, payload: unknown) => emitted.push({ ev, payload }),
    disconnect: () => {
      socket.connected = false;
      socket.disconnected = true;
      handlers.get('disconnect')?.();
    },
  };
  return { socket, handlers, emitted };
}

describe('AdminService 与 Socket.IO 二次鉴权', () => {
  it('普通玩家与未登录连接调用任意管理接口均被拒绝', async () => {
    const store = new MemoryPlayerStore();
    await store.create('normal1');
    const auth = new AuthManager({ store, adminPasscode: '2401' });
    const admin = new AdminService(store, auth);
    const rooms = new RoomManager({ roles: new Map(), scoreStore: new MemoryScoreStore() });

    const cbs: ((s: unknown) => void)[] = [];
    const io = {
      on: (ev: string, cb: (s: unknown) => void) => {
        if (ev === 'connection') cbs.push(cb);
      },
      emit: vi.fn(),
    };
    registerHandlers(io as unknown as Server, rooms, undefined, auth, undefined, admin);

    const c = createSocket('sock-normal');
    for (const cb of cbs) cb(c.socket);

    // 未登录
    const ack1 = vi.fn();
    await c.handlers.get(CLIENT_EVENTS.adminListPlayers)!({}, ack1);
    expect(ack1).toHaveBeenCalledWith({ ok: false, error: '无权访问：仅通过口令验证的管理员可执行此操作' });

    // 普通玩家登录
    await c.handlers.get(CLIENT_EVENTS.authLogin)!({ playerId: 'normal1' }, vi.fn());
    const ack2 = vi.fn();
    await c.handlers.get(CLIENT_EVENTS.adminGrantAllPoints)!({ pointsDelta: 500 }, ack2);
    expect(ack2).toHaveBeenCalledWith({ ok: false, error: '无权访问：仅通过口令验证的管理员可执行此操作' });
  });

  it('通过口令验证的管理员可执行列表查询、发/收皮肤、增减点数积分、全员发福利与删废号，并实时推送在线玩家', async () => {
    const store = new MemoryPlayerStore();
    await store.create('u1', { nickname: '小明' });
    await store.create('u2', { nickname: '废号小二' });
    const auth = new AuthManager({ store, adminPasscode: '2401' });
    const admin = new AdminService(store, auth);
    const rooms = new RoomManager({ roles: new Map(), scoreStore: new MemoryScoreStore() });

    const cbs: ((s: unknown) => void)[] = [];
    const io = {
      on: (ev: string, cb: (s: unknown) => void) => {
        if (ev === 'connection') cbs.push(cb);
      },
      emit: vi.fn(),
    };
    registerHandlers(io as unknown as Server, rooms, undefined, auth, undefined, admin);

    const cAdmin = createSocket('sock-admin');
    const cU1 = createSocket('sock-u1');
    const cU2 = createSocket('sock-u2');
    for (const cb of cbs) {
      cb(cAdmin.socket);
      cb(cU1.socket);
      cb(cU2.socket);
    }

    // 登录管理员（带口令）与两名在线玩家
    await cAdmin.handlers.get(CLIENT_EVENTS.authLogin)!({ playerId: 'Elm', passcode: '2401' }, vi.fn());
    await cU1.handlers.get(CLIENT_EVENTS.authLogin)!({ playerId: 'u1' }, vi.fn());
    await cU2.handlers.get(CLIENT_EVENTS.authLogin)!({ playerId: 'u2' }, vi.fn());

    // 1. 列表查询
    const listAck = vi.fn();
    await cAdmin.handlers.get(CLIENT_EVENTS.adminListPlayers)!({}, listAck);
    const listRes = listAck.mock.calls[0]?.[0] as { ok: true; players: AdminPlayerRow[] };
    expect(listRes.ok).toBe(true);
    expect(listRes.players).toHaveLength(3);
    expect(listRes.players.find((p) => p.playerId === 'u1')?.isOnline).toBe(true);

    // 2. 发放皮肤 & 收回皮肤（在线玩家收到 auth:profileUpdated）
    const grantAck = vi.fn();
    await cAdmin.handlers.get(CLIENT_EVENTS.adminGrantSkin)!({ playerId: 'u1', skinId: 'feng-ye-ci' }, grantAck);
    expect((grantAck.mock.calls[0]?.[0] as { ok: true; player: AdminPlayerRow }).player.unlockedSkins).toContain(
      'feng-ye-ci',
    );
    expect(cU1.emitted.some((e) => e.ev === SERVER_EVENTS.authProfileUpdated)).toBe(true);

    const revokeAck = vi.fn();
    await cAdmin.handlers.get(CLIENT_EVENTS.adminRevokeSkin)!({ playerId: 'u1', skinId: 'feng-ye-ci' }, revokeAck);
    expect((revokeAck.mock.calls[0]?.[0] as { ok: true; player: AdminPlayerRow }).player.unlockedSkins).not.toContain(
      'feng-ye-ci',
    );

    // 3. 增减点数与积分（正负数 + 实时推送）
    const balAck = vi.fn();
    await cAdmin.handlers.get(CLIENT_EVENTS.adminAdjustBalance)!(
      { playerId: 'u1', pointsDelta: 500, tokensDelta: 120 },
      balAck,
    );
    const u1After = (balAck.mock.calls[0]?.[0] as { ok: true; player: AdminPlayerRow }).player;
    expect(u1After.points).toBe(4500);
    expect(u1After.gachaTokens).toBe(120);

    const subAck = vi.fn();
    await cAdmin.handlers.get(CLIENT_EVENTS.adminAdjustBalance)!(
      { playerId: 'u1', pointsDelta: -200, tokensDelta: -20 },
      subAck,
    );
    expect((subAck.mock.calls[0]?.[0] as { ok: true; player: AdminPlayerRow }).player.points).toBe(4300);
    expect((subAck.mock.calls[0]?.[0] as { ok: true; player: AdminPlayerRow }).player.gachaTokens).toBe(100);

    // 4. 全员发福利 +300 点数
    const welfareAck = vi.fn();
    await cAdmin.handlers.get(CLIENT_EVENTS.adminGrantAllPoints)!({ pointsDelta: 300 }, welfareAck);
    const wRes = welfareAck.mock.calls[0]?.[0] as { ok: true; updatedCount: number; players: AdminPlayerRow[] };
    expect(wRes.ok).toBe(true);
    expect(wRes.updatedCount).toBe(3);
    expect(wRes.players.find((p) => p.playerId === 'u1')?.points).toBe(4600);
    const lastPush = cU1.emitted
      .filter((e) => e.ev === SERVER_EVENTS.authProfileUpdated)
      .pop()?.payload as PlayerProfile;
    expect(lastPush.points).toBe(4600);

    // 5. 禁止删除管理员自己，允许删除废号 u2（在线废号立刻被踢下线）
    const delSelfAck = vi.fn();
    await cAdmin.handlers.get(CLIENT_EVENTS.adminDeletePlayer)!({ playerId: 'Elm' }, delSelfAck);
    expect((delSelfAck.mock.calls[0]?.[0] as { ok: boolean }).ok).toBe(false);

    const delU2Ack = vi.fn();
    await cAdmin.handlers.get(CLIENT_EVENTS.adminDeletePlayer)!({ playerId: 'u2' }, delU2Ack);
    expect(delU2Ack).toHaveBeenCalledWith({ ok: true, deletedPlayerId: 'u2' });
    expect(await store.getById('u2')).toBeNull();
    expect(cU2.socket.disconnected).toBe(true);
    expect(cU2.emitted.some((e) => e.ev === SERVER_EVENTS.authKicked)).toBe(true);
  });
});
