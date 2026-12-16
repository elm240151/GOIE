import { describe, expect, it, vi } from 'vitest';
import type { BpMatchSaveAck, BpOnlineRoomState } from '@gdys/shared';
import { BpRoomManager, type BpRoomSocket } from './bpRoomManager';
import { buildBpMatchInput } from './bpMatch';

function makeSocket(id: string) {
  const states: BpOnlineRoomState[] = [];
  const socket: BpRoomSocket = {
    id,
    emit(ev, payload) {
      if (ev === 'bpRoom:updated') states.push(payload as BpOnlineRoomState);
    },
  };
  return { socket, latest: () => states[states.length - 1]!, count: () => states.length };
}

describe('BpRoomManager（纯 BP 联机房间 + 代点 + 断线重连 + 多局整合）', () => {
  it('完整流程：建房、加入认领、掉线重连、房主代点 Ban/Pick/致敬、保存与下一局、手动结束', async () => {
    const savedPayloads: unknown[] = [];
    const bpMgr = new BpRoomManager(async (payload): Promise<BpMatchSaveAck> => {
      const input = buildBpMatchInput(payload);
      savedPayloads.push(input);
      return {
        roomCode: input.roomCode,
        bpRoomId: input.bpRoomId ?? input.roomCode,
        gameNo: input.gameNo ?? 1,
        storage: 'local',
        savedAt: '2026-12-16T00:00:00.000Z',
      };
    });

    const host = makeSocket('s-host');
    const guest = makeSocket('s-guest');

    // 1. 房主建房（默认 4 席，先改成 2 席便于测试）
    const created = bpMgr.create('房主甲', host.socket, ['房主甲', '队友乙']);
    expect(created.bpRoomId).toMatch(/^BP-\d{6}$/);
    expect(host.latest().sim.seats.length).toBe(2);
    expect(host.latest().seatOwners['seat-1']).toBe(created.memberId);

    // 2. 队友加入并认领 2 席
    const joined = bpMgr.join(created.bpRoomId, '队友乙', guest.socket);
    bpMgr.claimSeat(guest.socket.id, { seatId: 'seat-2' });
    expect(guest.latest().seatOwners['seat-2']).toBe(joined.memberId);

    // 3. 房主关闭全员代点，非房主无权代点别人座次，但可操作自己座次
    bpMgr.setProxy(host.socket.id, { allowAllProxy: false });
    expect(() => bpMgr.action(guest.socket.id, { type: 'ban', roleId: 'skywalker' })).toThrow(/当前轮到/);

    // 4. 房主替 seat-1 Ban 2 个
    bpMgr.action(host.socket.id, { type: 'ban', roleId: 'skywalker' });
    bpMgr.action(host.socket.id, { type: 'ban', roleId: 'elm-yao' });

    // 5. 队友乙掉线，房主直接代点替乙完成 Ban 2
    bpMgr.disconnect(guest.socket.id);
    expect(host.latest().members.find((m) => m.id === joined.memberId)?.connected).toBe(false);
    bpMgr.action(host.socket.id, { type: 'ban', roleId: 'unhumanity' });
    bpMgr.action(host.socket.id, { type: 'ban', roleId: 'flashpoint' });
    expect(host.latest().sim.phase).toBe('pick');

    // 6. 队友乙重连恢复身份与座次，并完成 Pick
    const guest2 = makeSocket('s-guest-2');
    const rejoined = bpMgr.rejoin(created.bpRoomId, joined.memberId, joined.secret, guest2.socket);
    expect(rejoined.members.find((m) => m.id === joined.memberId)?.connected).toBe(true);
    expect(rejoined.seatOwners['seat-2']).toBe(joined.memberId);

    bpMgr.action(host.socket.id, { type: 'pick', roleId: 'yy-xue' });
    bpMgr.action(guest2.socket.id, { type: 'pick', roleId: 'button' });
    expect(guest2.latest().sim.phase).toBe('done');

    // 7. 赛后结算：房主选胜者 + 乙致敬甲 + 房主代乙不能点乙自己
    bpMgr.setResult(host.socket.id, { winnerSeatId: 'seat-1', rounds: 6, note: '第1局' });
    expect(() => bpMgr.setResult(guest2.socket.id, { tribute: { fromSeatId: 'seat-2', toSeatId: 'seat-2' } })).toThrow(
      '不能给自己点致敬',
    );
    bpMgr.setResult(guest2.socket.id, { tribute: { fromSeatId: 'seat-2', toSeatId: 'seat-1' } });

    const ack = await bpMgr.saveGame(host.socket.id);
    expect(ack.bpRoomId).toBe(created.bpRoomId);
    expect(savedPayloads.length).toBe(1);
    expect(host.latest().games.length).toBe(1);
    expect(host.latest().standings[0]).toMatchObject({
      playerName: '房主甲',
      totalScore: 1.5, // 2人局胜+1，获致敬1次+0.5
      tributeCount: 1,
    });
    expect(host.latest().standings[1]).toMatchObject({
      playerName: '队友乙',
      totalScore: -1.5, // 负-1，送致敬1次-0.5
      tributeCount: 0,
    });

    // 8. 开启下一局 + 手动结束房间
    bpMgr.nextGame(host.socket.id, { orderMode: 'winnerFirst' });
    expect(host.latest().gameNo).toBe(2);
    expect(host.latest().sim.phase).toBe('ban');

    bpMgr.close(host.socket.id);
    expect(host.latest().closed).toBe(true);
    expect(() => bpMgr.action(host.socket.id, { type: 'ban', roleId: 'amo' })).toThrow(/已结束/);
  });
});
