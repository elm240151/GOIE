// 传输层回归：客户端技能答案必须原样到达 RoomManager。
// 曾经 socketHandlers 逐字段重建 payload，漏了 allocation/distribution，
// 导致星劫/秋小姐/公主的「分配」答案被当成没作答（2026-12-08 修）。
import { describe, expect, it, vi } from 'vitest';
import type { Server } from 'socket.io';
import { CLIENT_EVENTS } from '@gdys/shared';
import { registerHandlers } from './socketHandlers';
import type { RoomManager } from './roomManager';

type Handler = (payload: unknown, ack?: (res: unknown) => void) => void;

function setup() {
  const handlers = new Map<string, Handler>();
  const socket = {
    id: 'sock-1',
    on: (ev: string, fn: Handler) => {
      handlers.set(ev, fn);
    },
  };
  const io = {
    on: (ev: string, cb: (s: unknown) => void) => {
      if (ev === 'connection') cb(socket);
    },
  };
  const useSkill = vi.fn();
  registerHandlers(io as unknown as Server, { useSkill } as unknown as RoomManager);
  return { handlers, useSkill };
}

describe('socketHandlers：技能答案透传', () => {
  it('distribution / allocation 原样到达 RoomManager（公主【大风】、星劫【水题】）', () => {
    const { handlers, useSkill } = setup();
    const handler = handlers.get(CLIENT_EVENTS.gameUseSkill);
    expect(handler).toBeTypeOf('function');

    const ack = vi.fn();
    handler!(
      {
        askId: 'ask-1',
        cardIds: ['7', '9'],
        distribution: { '7': 'p1', '9': 'p2' },
        allocation: { p0: 2, p1: 1 },
      },
      ack,
    );

    expect(ack).toHaveBeenCalledWith({ ok: true });
    expect(useSkill).toHaveBeenCalledTimes(1);
    const [socketId, req] = useSkill.mock.calls[0] as [string, Record<string, unknown>];
    expect(socketId).toBe('sock-1');
    expect(req.distribution).toEqual({ '7': 'p1', '9': 'p2' });
    expect(req.allocation).toEqual({ p0: 2, p1: 1 });
    // cardIds 仍要转成数字（客户端可能传字符串）
    expect(req.cardIds).toEqual([7, 9]);
    expect(req.askId).toBe('ask-1');
  });

  it('既有的简单答案不受影响', () => {
    const { handlers, useSkill } = setup();
    handlers.get(CLIENT_EVENTS.gameUseSkill)!({ askId: 'ask-2', choice: 'yes', targetPlayerId: 'p2' });
    const [, req] = useSkill.mock.calls[0] as [string, Record<string, unknown>];
    expect(req).toMatchObject({ askId: 'ask-2', choice: 'yes', targetPlayerId: 'p2' });
    expect(req.cardIds).toBeUndefined();
  });
});
