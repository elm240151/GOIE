// Socket.IO 事件接线：全部客户端事件 → RoomManager，错误统一回 ack 中文原因。
import type { Server, Socket } from 'socket.io';
import {
  CLIENT_EVENTS,
  type AckResult,
  type BpActionPayload,
  type BpMatchSaveAck,
  type BpMatchSavePayload,
  type BpRoomActionPayload,
  type BpRoomClaimSeatPayload,
  type BpRoomCreateAck,
  type BpRoomCreatePayload,
  type BpRoomJoinPayload,
  type BpRoomNextGamePayload,
  type BpRoomRejoinPayload,
  type BpRoomSetProxyPayload,
  type BpRoomSetResultPayload,
  type BpRoomUpdateSeatsPayload,
  type PlayPayload,
  type ReadyPayload,
  type RoleSelectPayload,
  type RoomCreateAck,
  type RoomCreatePayload,
  type RoomJoinPayload,
  type RoomRejoinPayload,
  type RoomRemoveBotPayload,
  type RoomSetDevDrawPayload,
  type RoomSetModePayload,
  type RoomSetSkinPayload,
  type ScoreDeleteAck,
  type ScoreDeletePayload,
  type ScoreListAck,
  type SkillUsePayload,
  type StatsDeleteAck,
  type StatsDeletePayload,
  type StatsSummaryAck,
  type StatsSummaryPayload,
} from '@gdys/shared';
import type { RoomManager } from './roomManager';
import type { BpRoomManager } from './bpRoomManager';

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function sanitizeIntArray(v: unknown): number[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: number[] = [];
  for (const item of v) {
    const n = Number(item);
    if (Number.isInteger(n)) out.push(n);
  }
  return out;
}

function sanitizeSkillPayload(raw: unknown): SkillUsePayload {
  if (!isPlainObject(raw)) return {};
  const out: SkillUsePayload = {};
  if (typeof raw.skillId === 'string') out.skillId = raw.skillId;
  if (typeof raw.askId === 'string') out.askId = raw.askId;
  if (typeof raw.choice === 'string') out.choice = raw.choice;
  if (typeof raw.targetPlayerId === 'string') out.targetPlayerId = raw.targetPlayerId;
  const cardIds = sanitizeIntArray(raw.cardIds);
  if (cardIds !== undefined) out.cardIds = cardIds;
  const order = sanitizeIntArray(raw.order);
  if (order !== undefined) out.order = order;
  if (typeof raw.guess === 'number' && Number.isInteger(raw.guess)) out.guess = raw.guess;
  if (isPlainObject(raw.allocation)) {
    const alloc: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw.allocation)) {
      if (typeof v === 'number' && Number.isInteger(v) && v >= 0) alloc[k] = v;
    }
    out.allocation = alloc;
  }
  if (isPlainObject(raw.distribution)) {
    const dist: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw.distribution)) {
      if (typeof v === 'string') dist[k] = v;
    }
    out.distribution = dist;
  }
  if (isPlainObject(raw.swapSpec)) {
    const s = raw.swapSpec;
    if (typeof s.joker === 'number' && Number.isInteger(s.joker)) {
      out.swapSpec = { joker: s.joker };
    } else if (
      typeof s.suit === 'number' &&
      Number.isInteger(s.suit) &&
      s.suit >= 0 &&
      s.suit <= 3 &&
      typeof s.rank === 'number' &&
      Number.isInteger(s.rank)
    ) {
      out.swapSpec = { suit: s.suit as 0 | 1 | 2 | 3, rank: s.rank };
    }
  }
  return out;
}

export function registerHandlers(io: Server, rooms: RoomManager, bpRooms?: BpRoomManager): void {
  io.on('connection', (socket: Socket) => {
    socket.on(CLIENT_EVENTS.roomCreate, (payload: RoomCreatePayload | undefined, ack?: (res: AckResult<RoomCreateAck>) => void) => {
      try {
        const mode = payload?.mode === 'match' ? 'match' : 'casual';
        ack?.({ ok: true, ...rooms.create(String(payload?.name ?? ''), socket, mode) });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.roomJoin, (payload: RoomJoinPayload | undefined, ack?: (res: AckResult<RoomCreateAck>) => void) => {
      try {
        ack?.({ ok: true, ...rooms.join(String(payload?.code ?? ''), String(payload?.name ?? ''), socket) });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.roomRejoin, (payload: RoomRejoinPayload | undefined, ack?: (res: AckResult) => void) => {
      try {
        const code = payload?.code ?? (payload as { roomId?: string } | undefined)?.roomId ?? '';
        rooms.rejoin(String(code), String(payload?.playerId ?? ''), String(payload?.secret ?? ''), socket);
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.roomSetMode, (payload: RoomSetModePayload | undefined, ack?: (res: AckResult) => void) => {
      try {
        const mode = payload?.mode === 'match' ? 'match' : 'casual';
        rooms.setMode(socket.id, mode);
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.roleSelect, (payload: RoleSelectPayload | undefined, ack?: (res: AckResult) => void) => {
      try {
        const targetId = payload?.targetPlayerId ? String(payload.targetPlayerId) : undefined;
        rooms.selectRole(socket.id, String(payload?.roleId ?? ''), targetId);
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.bpBan, (payload: BpActionPayload | undefined, ack?: (res: AckResult) => void) => {
      try {
        rooms.bpBan(socket.id, String(payload?.roleId ?? ''));
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.bpPick, (payload: BpActionPayload | undefined, ack?: (res: AckResult) => void) => {
      try {
        rooms.bpPick(socket.id, String(payload?.roleId ?? ''));
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.roomReady, (payload: ReadyPayload | undefined, ack?: (res: AckResult) => void) => {
      try {
        rooms.setReady(socket.id, Boolean(payload?.ready));
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.roomStart, (_payload: unknown, ack?: (res: AckResult) => void) => {
      try {
        rooms.startGame(socket.id);
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.roomRematch, (_payload: unknown, ack?: (res: AckResult) => void) => {
      try {
        rooms.rematch(socket.id);
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.roomAddBot, (_payload: unknown, ack?: (res: AckResult) => void) => {
      try {
        rooms.addBot(socket.id);
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.roomRemoveBot, (payload: RoomRemoveBotPayload | undefined, ack?: (res: AckResult) => void) => {
      try {
        rooms.removeBot(socket.id, String(payload?.playerId ?? ''));
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.roomSetDevDraw, (payload: RoomSetDevDrawPayload | undefined, ack?: (res: AckResult) => void) => {
      try {
        rooms.setDevDraw(socket.id, Boolean(payload?.enabled));
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.roomSetSkin, (payload: RoomSetSkinPayload | undefined, ack?: (res: AckResult) => void) => {
      try {
        const form = payload?.form === 'A' || payload?.form === 'B' ? payload.form : undefined;
        const serial = typeof payload?.serial === 'string' ? payload.serial : undefined;
        rooms.setRoleSkin(socket.id, String(payload?.skinId ?? 'default'), serial, form);
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.roomLeave, (_payload: unknown, ack?: (res: AckResult) => void) => {
      try {
        rooms.leave(socket.id);
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.gamePlay, (payload: PlayPayload | undefined, ack?: (res: AckResult) => void) => {
      try {
        const cardIds = sanitizeIntArray(payload?.cardIds) ?? [];
        const flippedCardId =
          typeof payload?.flippedCardId === 'number' && Number.isInteger(payload.flippedCardId)
            ? payload.flippedCardId
            : undefined;
        // 暂信（巨渊）：把其中一张盖下并声明点数
        const declared =
          isPlainObject(payload?.declared) &&
          typeof payload.declared.cardId === 'number' &&
          Number.isInteger(payload.declared.cardId) &&
          typeof payload.declared.rank === 'number' &&
          Number.isInteger(payload.declared.rank)
            ? { cardId: payload.declared.cardId, rank: payload.declared.rank }
            : undefined;
        rooms.play(socket.id, cardIds, flippedCardId, declared);
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.gamePass, (_payload: unknown, ack?: (res: AckResult) => void) => {
      try {
        rooms.pass(socket.id);
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.gameUseSkill, (payload: SkillUsePayload | undefined, ack?: (res: AckResult) => void) => {
      try {
        // 全量白名单类型清洗：保留所有合法协议字段（含 allocation / distribution / order / swapSpec），剔除畸形结构
        rooms.useSkill(socket.id, sanitizeSkillPayload(payload));
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.scoreList, async (_payload: unknown, ack?: (res: AckResult<ScoreListAck>) => void) => {
      try {
        const [records, sessions] = await Promise.all([rooms.listScores(), rooms.listSessions()]);
        ack?.({ ok: true, records, sessions });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(
      CLIENT_EVENTS.scoreDelete,
      async (payload: ScoreDeletePayload | undefined, ack?: (res: AckResult<ScoreDeleteAck>) => void) => {
        try {
          if (payload?.clearAll) {
            await rooms.clearSessions();
          } else {
            const deleted = await rooms.deleteSession(String(payload?.sessionId ?? ''));
            if (!deleted) {
              ack?.({ ok: false, error: '未找到该战绩记录' });
              return;
            }
          }
          ack?.({ ok: true, sessions: await rooms.listSessions() });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.statsSummary,
      async (payload: StatsSummaryPayload | undefined, ack?: (res: AckResult<StatsSummaryAck>) => void) => {
        try {
          const raw = payload?.mode;
          const mode = raw === 'match' || raw === 'bp' ? raw : 'all';
          ack?.({ ok: true, ...(await rooms.getStatsSummary(mode)) });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.statsDelete,
      async (payload: StatsDeletePayload | undefined, ack?: (res: AckResult<StatsDeleteAck>) => void) => {
        try {
          ack?.({ ok: true, ...(await rooms.deleteStatsMatches(payload ?? {})) });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.bpMatchSave,
      async (payload: BpMatchSavePayload | undefined, ack?: (res: AckResult<BpMatchSaveAck>) => void) => {
        try {
          ack?.({ ok: true, ...(await rooms.saveBpMatch(payload as BpMatchSavePayload)) });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    // ── 纯 BP 联机房间 ──
    socket.on(
      CLIENT_EVENTS.bpRoomCreate,
      (payload: BpRoomCreatePayload | undefined, ack?: (res: AckResult<BpRoomCreateAck>) => void) => {
        try {
          if (!bpRooms) throw new Error('纯 BP 联机服务未启用');
          ack?.({ ok: true, ...bpRooms.create(String(payload?.name ?? ''), socket, payload?.seatNames) });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.bpRoomJoin,
      (payload: BpRoomJoinPayload | undefined, ack?: (res: AckResult<BpRoomCreateAck>) => void) => {
        try {
          if (!bpRooms) throw new Error('纯 BP 联机服务未启用');
          ack?.({ ok: true, ...bpRooms.join(String(payload?.bpRoomId ?? ''), String(payload?.name ?? ''), socket) });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(CLIENT_EVENTS.bpRoomRejoin, (payload: BpRoomRejoinPayload | undefined, ack?: (res: AckResult) => void) => {
      try {
        if (!bpRooms) throw new Error('纯 BP 联机服务未启用');
        bpRooms.rejoin(
          String(payload?.bpRoomId ?? ''),
          String(payload?.memberId ?? ''),
          String(payload?.secret ?? ''),
          socket,
        );
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.bpRoomLeave, (_payload: unknown, ack?: (res: AckResult) => void) => {
      try {
        bpRooms?.leave(socket.id);
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(
      CLIENT_EVENTS.bpRoomClaimSeat,
      (payload: BpRoomClaimSeatPayload | undefined, ack?: (res: AckResult) => void) => {
        try {
          if (!bpRooms) throw new Error('纯 BP 联机服务未启用');
          bpRooms.claimSeat(socket.id, {
            seatId: payload?.seatId ?? null,
            ...(payload?.targetMemberId ? { targetMemberId: String(payload.targetMemberId) } : {}),
          });
          ack?.({ ok: true });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.bpRoomSetProxy,
      (payload: BpRoomSetProxyPayload | undefined, ack?: (res: AckResult) => void) => {
        try {
          if (!bpRooms) throw new Error('纯 BP 联机服务未启用');
          bpRooms.setProxy(socket.id, payload ?? {});
          ack?.({ ok: true });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.bpRoomUpdateSeats,
      (payload: BpRoomUpdateSeatsPayload | undefined, ack?: (res: AckResult) => void) => {
        try {
          if (!bpRooms) throw new Error('纯 BP 联机服务未启用');
          bpRooms.updateSeats(socket.id, payload as BpRoomUpdateSeatsPayload);
          ack?.({ ok: true });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.bpRoomAction,
      (payload: BpRoomActionPayload | undefined, ack?: (res: AckResult) => void) => {
        try {
          if (!bpRooms) throw new Error('纯 BP 联机服务未启用');
          bpRooms.action(socket.id, payload as BpRoomActionPayload);
          ack?.({ ok: true });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.bpRoomSetResult,
      (payload: BpRoomSetResultPayload | undefined, ack?: (res: AckResult) => void) => {
        try {
          if (!bpRooms) throw new Error('纯 BP 联机服务未启用');
          bpRooms.setResult(socket.id, payload ?? {});
          ack?.({ ok: true });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(CLIENT_EVENTS.bpRoomSaveGame, async (_payload: unknown, ack?: (res: AckResult<BpMatchSaveAck>) => void) => {
      try {
        if (!bpRooms) throw new Error('纯 BP 联机服务未启用');
        ack?.({ ok: true, ...(await bpRooms.saveGame(socket.id)) });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(
      CLIENT_EVENTS.bpRoomNextGame,
      (payload: BpRoomNextGamePayload | undefined, ack?: (res: AckResult) => void) => {
        try {
          if (!bpRooms) throw new Error('纯 BP 联机服务未启用');
          bpRooms.nextGame(socket.id, payload);
          ack?.({ ok: true });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(CLIENT_EVENTS.bpRoomClose, (_payload: unknown, ack?: (res: AckResult) => void) => {
      try {
        if (!bpRooms) throw new Error('纯 BP 联机服务未启用');
        bpRooms.close(socket.id);
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on('disconnect', () => {
      rooms.disconnect(socket.id);
      bpRooms?.disconnect(socket.id);
    });
  });
}
