import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  buildDeck,
  clearRoles,
  CLIENT_EVENTS,
  defaultRules,
  GameEngine,
  listRoles,
  mulberry32,
  SERVER_EVENTS,
  type Card,
  type EnginePlayer,
  type GameEvent,
  type GameSnapshot,
  type RoleRegistry,
  type SkillAsk,
} from '@gdys/shared';
import { loadAllRoles } from '@gdys/shared/roles/loader.node';
import { BpRoomManager } from './bpRoomManager';
import { toAskAnswer } from './room';
import { RoomManager } from './roomManager';
import { MemoryScoreStore } from './scoreStore';
import { registerHandlers } from './socketHandlers';
import { SupabaseAnalyticsStore } from './supabaseStore';

interface FakeSocket {
  id: string;
  emit: Mock<(ev: string, payload: unknown) => unknown>;
  handlers: Map<string, (...args: unknown[]) => unknown>;
  on: (ev: string, fn: (...args: unknown[]) => unknown) => void;
  trigger: (ev: string, payload?: unknown, ack?: (...args: unknown[]) => void) => unknown;
}

function mkSocket(id: string): FakeSocket {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  return {
    id,
    emit: vi.fn<(ev: string, payload: unknown) => unknown>(),
    handlers,
    on(ev, fn) {
      handlers.set(ev, fn);
    },
    trigger(ev, payload, ack) {
      const fn = handlers.get(ev);
      if (!fn) throw new Error(`未注册事件: ${ev}`);
      return fn(payload, ack);
    },
  };
}

function lastEmit<T>(s: FakeSocket, ev: string): T | undefined {
  for (let i = s.emit.mock.calls.length - 1; i >= 0; i--) {
    if (s.emit.mock.calls[i]![0] === ev) return s.emit.mock.calls[i]![1] as T;
  }
  return undefined;
}

function countEmits(s: FakeSocket, ev: string): number {
  return s.emit.mock.calls.filter((c) => c[0] === ev).length;
}

let roles: RoleRegistry;
const deck = buildDeck(3);

beforeEach(async () => {
  clearRoles();
  await loadAllRoles();
  roles = new Map(listRoles().map((r) => [r.id, r]));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('服务端同步与前后端校验回归测试', () => {
  it('socketHandlers 对畸形载荷安全清洗不抛错，且 room:leave 正确触发 ack', () => {
    const sockets: FakeSocket[] = [];
    let onConn: ((s: FakeSocket) => void) | null = null;
    const fakeIo = {
      on(ev: string, fn: (s: FakeSocket) => void) {
        if (ev === 'connection') onConn = fn;
      },
    };
    const manager = new RoomManager({ roles, scoreStore: new MemoryScoreStore(), autoPassMs: 1000 });
    registerHandlers(fakeIo as never, manager);

    const s0 = mkSocket('s0');
    const s1 = mkSocket('s1');
    sockets.push(s0, s1);
    onConn!(s0);
    onConn!(s1);

    const createAck = vi.fn();
    s0.trigger(CLIENT_EVENTS.roomCreate, { name: '甲' }, createAck);
    const code = (createAck.mock.calls[0]![0] as { code: string }).code;

    const joinAck = vi.fn();
    s1.trigger(CLIENT_EVENTS.roomJoin, { code, name: '乙' }, joinAck);
    expect((joinAck.mock.calls[0]![0] as { ok: boolean }).ok).toBe(true);

    // 选角并开局
    s0.trigger(CLIENT_EVENTS.roleSelect, { roleId: 'skywalker' }, vi.fn());
    s1.trigger(CLIENT_EVENTS.roleSelect, { roleId: 'elm-yao' }, vi.fn());
    s0.trigger(CLIENT_EVENTS.roomReady, { ready: true }, vi.fn());
    s1.trigger(CLIENT_EVENTS.roomReady, { ready: true }, vi.fn());
    s0.trigger(CLIENT_EVENTS.roomStart, undefined, vi.fn());

    // 发送恶意/畸形 gamePlay 与 gameUseSkill 载荷：不得崩溃终止对局
    const playAck = vi.fn();
    s0.trigger(
      CLIENT_EVENTS.gamePlay,
      { cardIds: ['bad', 1.5, null], declared: { cardId: 1.2, rank: 5.5 } },
      playAck,
    );
    expect((playAck.mock.calls[0]![0] as { ok: boolean }).ok).toBe(true);

    const skillAck = vi.fn();
    s0.trigger(
      CLIENT_EVENTS.gameUseSkill,
      { askId: 123, choice: { nested: true }, allocation: { p1: -2, p2: 'x' }, distribution: { '1': 99 } },
      skillAck,
    );
    expect((skillAck.mock.calls[0]![0] as { ok: boolean }).ok).toBe(true);
    // 对局仍处于 playing（未被 abortGame）
    const snap = lastEmit<GameSnapshot>(s0, SERVER_EVENTS.snapshot);
    expect(snap?.phase).toBe('playing');

    // room:leave 必须调用 ack
    const leaveAck = vi.fn();
    s1.trigger(CLIENT_EVENTS.roomLeave, undefined, leaveAck);
    expect(leaveAck).toHaveBeenCalledWith({ ok: true });
  });

  it('toAskAnswer 对畸形字段完成类型过滤', () => {
    const ans = toAskAnswer({
      askId: 123 as unknown as string,
      choice: ['x'] as unknown as string,
      cardIds: [1, 2.5, Number.NaN] as unknown as number[],
      guess: 3.14,
      allocation: { a: 2, b: -1, c: 1.5 as number },
      distribution: { '1': 'p1', '2': 99 as unknown as string },
      swapSpec: { suit: 9 as 0, rank: 5 },
    });
    expect(ans.askId).toBe('');
    expect(ans.choice).toBeUndefined();
    expect(ans.cardIds).toEqual([1]);
    expect(ans.guess).toBeUndefined();
    expect(ans.allocation).toEqual({ a: 2 });
    expect(ans.distribution).toEqual({ '1': 'p1' });
    expect(ans.swapSpec).toBeUndefined();
  });

  it('重连清理旧 socket 路由，且掉线后轮到其行动自动触发 autoPass 不卡局', () => {
    vi.useFakeTimers();
    const s3 = deck.find((c) => c.rank === 3 && c.suit === 0)!;
    const h4 = deck.find((c) => c.rank === 4 && c.suit === 1)!;
    const c5 = deck.find((c) => c.rank === 5 && c.suit === 2)!;
    const d6 = deck.find((c) => c.rank === 6 && c.suit === 3)!;
    const manager = new RoomManager({
      roles,
      scoreStore: new MemoryScoreStore(),
      autoPassMs: 500,
      engineFactory: ({ players, startPlayerId, scores, devDrawPlayerIds }) =>
        new GameEngine(defaultRules, players, {
          rng: mulberry32(1),
          startPlayerId,
          roles,
          scores,
          devDrawPlayerIds,
          handsOverride: {
            [players[0]!.id]: [s3, h4],
            [players[1]!.id]: [c5, d6],
          },
        }),
    });
    const s0 = mkSocket('s0');
    const s1 = mkSocket('s1');
    const c = manager.create('甲', s0);
    const j = manager.join(c.code, '乙', s1);
    manager.selectRole(s0.id, 'skywalker');
    manager.selectRole(s1.id, 'elm-yao');
    manager.setReady(s0.id, true);
    manager.setReady(s1.id, true);
    manager.startGame(s0.id);

    // s0 用新 socket 重连，随后旧 s0 断开：不得把 s0New 标记为离线
    const s0New = mkSocket('s0-new');
    manager.rejoin(c.code, c.playerId, c.secret, s0New);
    manager.disconnect(s0.id);
    // s1 掉线时还没轮到 s1；随后 s0New 出牌轮到 s1 → 必须自动排 autoPass 推进回合
    manager.disconnect(s1.id);
    manager.play(s0New.id, [s3.id]);
    expect(lastEmit<GameSnapshot>(s0New, SERVER_EVENTS.snapshot)?.turnPlayerId).toBe(j.playerId);

    vi.advanceTimersByTime(600);
    // s1 自动过牌后轮末收轮，回到 s0New 领出
    expect(lastEmit<GameSnapshot>(s0New, SERVER_EVENTS.snapshot)?.turnPlayerId).toBe(c.playerId);
  });

  it('多人投票部分提交不重置剩余人类玩家倒计时，也不重复推送 skillAsk', () => {
    vi.useFakeTimers();
    const s3 = deck.find((c) => c.rank === 3 && c.suit === 0)!;
    const h4 = deck.find((c) => c.rank === 4 && c.suit === 1)!;
    const c5 = deck.find((c) => c.rank === 5 && c.suit === 2)!;
    const d6 = deck.find((c) => c.rank === 6 && c.suit === 3)!;
    const s7 = deck.find((c) => c.rank === 7 && c.suit === 0)!;
    const h8 = deck.find((c) => c.rank === 8 && c.suit === 1)!;
    const manager = new RoomManager({
      roles,
      scoreStore: new MemoryScoreStore(),
      autoPassMs: 30_000,
      engineFactory: ({ players, startPlayerId, scores, devDrawPlayerIds }) =>
        new GameEngine(defaultRules, players, {
          rng: mulberry32(1),
          startPlayerId,
          roles,
          scores,
          devDrawPlayerIds,
          handsOverride: {
            [players[0]!.id]: [s3, h4],
            [players[1]!.id]: [c5, d6],
            [players[2]!.id]: [s7, h8],
          },
        }),
    });
    const s0 = mkSocket('s0');
    const s1 = mkSocket('s1');
    const s2 = mkSocket('s2');
    const c = manager.create('甲', s0);
    manager.join(c.code, '乙', s1);
    manager.join(c.code, '丙', s2);
    manager.selectRole(s0.id, 'juyuan');
    manager.selectRole(s1.id, 'skywalker');
    manager.selectRole(s2.id, 'elm-yao');
    manager.setReady(s0.id, true);
    manager.setReady(s1.id, true);
    manager.setReady(s2.id, true);
    manager.startGame(s0.id);

    // 甲暂信出牌 → s1 和 s2 各收到 1 次 skillAsk
    manager.play(s0.id, [s3.id], undefined, { cardId: s3.id, rank: 4 });
    const ask1 = lastEmit<SkillAsk>(s1, SERVER_EVENTS.skillAsk);
    expect(ask1).toBeDefined();
    expect(countEmits(s2, SERVER_EVENTS.skillAsk)).toBe(1);

    // 过 4 秒后 s1 先投票 → s2 不得收到重复 skillAsk，且总倒计时仍按原截止时间到期
    const timeoutMs = ask1!.timeoutMs ?? defaultRules.timeout.skillAskMs;
    vi.advanceTimersByTime(Math.floor(timeoutMs / 2));
    manager.useSkill(s1.id, { askId: ask1!.askId!, choice: 'trust' });
    expect(countEmits(s2, SERVER_EVENTS.skillAsk)).toBe(1);

    // 再过余下一半 + 100ms → 投票按原倒计时自动结清（如果被重置则会还没到期）
    vi.advanceTimersByTime(Math.ceil(timeoutMs / 2) + 100);
    expect(lastEmit<GameSnapshot>(s0, SERVER_EVENTS.snapshot)?.pendingAsk).toBeNull();
  });

  it('辛歼摸牌事件对他人隐藏具体摸牌张数，对本人保持真实张数', () => {
    const s3 = deck.find((c) => c.rank === 3 && c.suit === 0)!;
    const h4 = deck.find((c) => c.rank === 4 && c.suit === 1)!;
    const c5 = deck.find((c) => c.rank === 5 && c.suit === 2)!;
    const d6 = deck.find((c) => c.rank === 6 && c.suit === 3)!;
    const manager = new RoomManager({
      roles,
      scoreStore: new MemoryScoreStore(),
      autoPassMs: 30_000,
      engineFactory: ({ players, startPlayerId, scores, devDrawPlayerIds }) =>
        new GameEngine(defaultRules, players, {
          rng: mulberry32(1),
          startPlayerId,
          roles,
          scores,
          devDrawPlayerIds,
          handsOverride: {
            [players[0]!.id]: [s3, h4],
            [players[1]!.id]: [c5, d6],
          },
        }),
    });
    const s0 = mkSocket('s0');
    const s1 = mkSocket('s1');
    const c = manager.create('辛歼', s0);
    manager.join(c.code, '对手', s1);
    manager.selectRole(s0.id, 'xin-jian');
    manager.selectRole(s1.id, 'skywalker');
    manager.setReady(s0.id, true);
    manager.setReady(s1.id, true);
    manager.startGame(s0.id);

    // s0 出牌，s1 过牌 → 辛歼【神秘】选择摸 2 张 → 轮末播报 round:ended
    manager.play(s0.id, [s3.id]);
    manager.pass(s1.id);
    const drawAsk = lastEmit<SkillAsk>(s0, SERVER_EVENTS.skillAsk);
    expect(drawAsk).toBeDefined();
    manager.useSkill(s0.id, { askId: drawAsk!.askId!, choice: '摸 2 张' });

    const s0Events = s0.emit.mock.calls
      .filter((x) => x[0] === SERVER_EVENTS.event)
      .map((x) => x[1] as GameEvent);
    const s1Events = s1.emit.mock.calls
      .filter((x) => x[0] === SERVER_EVENTS.event)
      .map((x) => x[1] as GameEvent);

    const selfRoundEnd = s0Events.find((e) => e.type === 'round:ended');
    const otherRoundEnd = s1Events.find((e) => e.type === 'round:ended');
    expect(selfRoundEnd && selfRoundEnd.type === 'round:ended' ? selfRoundEnd.drew : -1).toBe(2);
    expect(otherRoundEnd && otherRoundEnd.type === 'round:ended' ? otherRoundEnd.drew : 0).toBe(-1);
  });

  it('BpRoomManager 保存期间锁写操作，保存后禁止撤回，且校验非法 action/op', async () => {
    let resolveSave!: () => void;
    const saveGate = new Promise<void>((r) => {
      resolveSave = r;
    });
    const mgr = new BpRoomManager(async (payload) => {
      await saveGate;
      return {
        roomCode: payload.bpRoomId ?? 'BP-01',
        bpRoomId: payload.bpRoomId ?? 'BP-01',
        gameNo: payload.gameNo ?? 1,
        storage: 'local',
        savedAt: new Date().toISOString(),
      };
    });
    const s0 = mkSocket('bp0');
    mgr.create('房主', s0, ['甲', '乙']);

    // 非法操作类型被拒
    expect(() => mgr.action(s0.id, { type: 'hack' as 'ban', roleId: 'rf' })).toThrow('无效的 BP 操作类型');
    expect(() => mgr.updateSeats(s0.id, { op: { type: 'move', from: 0.5, to: 1 } })).toThrow('无效的座次移动下标');

    // 完成 2 人 BP（4 ban + 2 pick）
    const bans = ['rf', 'doggie', 'skywalker', 'elm-yao'];
    for (const r of bans) mgr.action(s0.id, { type: 'ban', roleId: r });
    mgr.action(s0.id, { type: 'pick', roleId: 'director' });
    mgr.action(s0.id, { type: 'pick', roleId: 'qiong' });
    const bpState = lastEmit<{ sim: { seats: { id: string }[] } }>(s0, SERVER_EVENTS.bpRoomUpdated)!;
    const firstSeatId = bpState.sim.seats[0]!.id;
    mgr.setResult(s0.id, { winnerSeatId: firstSeatId });

    // 开始异步保存 → saving 期间禁止任何修改/撤回/开下一局/关房
    const savingPromise = mgr.saveGame(s0.id);
    expect(() => mgr.setResult(s0.id, { note: '篡改' })).toThrow('保存中');
    expect(() => mgr.action(s0.id, { type: 'undo' })).toThrow('保存中');
    expect(() => mgr.nextGame(s0.id)).toThrow('保存中');
    expect(() => mgr.close(s0.id)).toThrow('保存中');

    resolveSave();
    await savingPromise;

    // 保存后已锁定，禁止 undo
    expect(() => mgr.action(s0.id, { type: 'undo' })).toThrow('已保存锁定');
  });

  it('SupabaseAnalyticsStore.deleteBpRoom 使用参数化 eq 删除而不拼接 or 字符串', async () => {
    const calls: { method: string; args: unknown[] }[] = [];
    const mockClient = {
      from: vi.fn(() => {
        const chain = {
          delete: () => {
            calls.push({ method: 'delete', args: [] });
            return chain;
          },
          eq: (col: string, val: unknown) => {
            calls.push({ method: 'eq', args: [col, val] });
            return chain;
          },
          or: (expr: string) => {
            calls.push({ method: 'or', args: [expr] });
            return chain;
          },
          select: async () => ({ data: [{ id: 'm1' }], error: null }),
        };
        return chain;
      }),
    };
    const store = new SupabaseAnalyticsStore({ client: mockClient as never });
    const deleted = await store.deleteBpRoom('BP,id.neq.0');
    expect(deleted).toBe(1);
    expect(calls.some((c) => c.method === 'or')).toBe(false);
    expect(calls.filter((c) => c.method === 'eq' && c.args[0] === 'bp_room_id').length).toBe(1);
    expect(calls.filter((c) => c.method === 'eq' && c.args[0] === 'room_code').length).toBe(1);
  });

  it('神阿毛先手开局时先发 room:updated(playing) 再发 AH！NO 起始牌与首份快照，防止客户端清空首份快照卡死', () => {
    const manager = new RoomManager({
      roles,
      scoreStore: new MemoryScoreStore(),
    });
    const s0 = mkSocket('se0');
    const s1 = mkSocket('se1');
    const created = manager.create('神阿毛玩家', s0);
    manager.join(created.code, '对手', s1);
    manager.selectRole(s0.id, 'shadow-envoy');
    manager.selectRole(s1.id, 'doggie');
    manager.setReady(s0.id, true);
    manager.setReady(s1.id, true);

    s0.emit.mockClear();
    manager.startGame(s0.id);

    const calls = s0.emit.mock.calls;
    const roomPlayingIdx = calls.findIndex(
      ([ev, payload]) => ev === SERVER_EVENTS.roomUpdated && (payload as { phase?: string })?.phase === 'playing',
    );
    const revealIdx = calls.findIndex(
      ([ev, payload]) => ev === SERVER_EVENTS.event && (payload as { type?: string })?.type === 'cards:revealed',
    );
    const snapIdx = calls.findIndex(([ev]) => ev === SERVER_EVENTS.snapshot);

    expect(roomPlayingIdx).toBeGreaterThanOrEqual(0);
    expect(revealIdx).toBeGreaterThan(roomPlayingIdx);
    expect(snapIdx).toBeGreaterThan(revealIdx);
  });
});
