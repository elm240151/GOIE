// Socket.IO 事件接线：全部客户端事件 → RoomManager，错误统一回 ack 中文原因。
import type { Server, Socket } from 'socket.io';
import {
  CLIENT_EVENTS,
  SERVER_EVENTS,
  hasSkinOwnership,
  type AckResult,
  type AdminAdjustBalancePayload,
  type AdminDeletePlayerAck,
  type AdminDeletePlayerPayload,
  type AdminGrantAllPointsAck,
  type AdminGrantAllPointsPayload,
  type AdminListPlayersAck,
  type AdminPlayerOpAck,
  type AdminSkinOpPayload,
  type AuthLoginAck,
  type AuthLoginPayload,
  type AuthRenameAck,
  type AuthRenamePayload,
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
  type GachaChestAck,
  type GachaPullAck,
  type GachaPullPayload,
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
  type ShopActionAck,
  type ShopSkinPayload,
  type SkillUsePayload,
  type StatsDeleteAck,
  type StatsDeletePayload,
  type StatsSummaryAck,
  type StatsSummaryPayload,
} from '@gdys/shared';
import type { RoomManager } from './roomManager';
import type { BpRoomManager } from './bpRoomManager';
import type { AuthManager } from './authManager';
import type { StatsViewerFilter } from './supabaseStore';
import type { ShopGachaService } from './shopGachaService';
import type { AdminService } from './adminService';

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

export function registerHandlers(
  io: Server,
  rooms: RoomManager,
  bpRooms?: BpRoomManager,
  auth?: AuthManager,
  shopGacha?: ShopGachaService,
  admin?: AdminService,
): void {
  io.on('connection', (socket: Socket) => {
    const resolveViewer = (): StatsViewerFilter | undefined => {
      if (!auth) return undefined;
      const session = auth.getSession(socket.id);
      if (!session) throw new Error('请先登录账号');
      return { playerId: session.playerId, isAdmin: session.isAdmin };
    };

    const resolveAccount = (): { playerId: string; nickname: string; isAdmin: boolean } | undefined => {
      if (!auth) return undefined;
      const session = auth.getSession(socket.id);
      if (!session) return undefined;
      return { playerId: session.playerId, nickname: session.nickname, isAdmin: session.isAdmin };
    };

    // ── 免密纯 ID 登录 / 切换账号 / 改名 ──
    socket.on(
      CLIENT_EVENTS.authLogin,
      async (payload: AuthLoginPayload | undefined, ack?: (res: AckResult<AuthLoginAck>) => void) => {
        try {
          if (!auth) throw new Error('登录服务未启用');
          const res = await auth.login(socket, payload ?? { playerId: '' });
          ack?.({ ok: true, ...res });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(CLIENT_EVENTS.authLogout, (_payload: unknown, ack?: (res: AckResult) => void) => {
      try {
        rooms.leave(socket.id);
        bpRooms?.leave(socket.id);
        auth?.logout(socket.id);
        ack?.({ ok: true });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(
      CLIENT_EVENTS.authRename,
      async (payload: AuthRenamePayload | undefined, ack?: (res: AckResult<AuthRenameAck>) => void) => {
        try {
          if (!auth) throw new Error('登录服务未启用');
          const profile = await auth.rename(socket.id, String(payload?.nickname ?? ''));
          rooms.renamePlayer(socket.id, profile.nickname);
          bpRooms?.renameMember(socket.id, profile.nickname);
          ack?.({ ok: true, profile });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    // ── 皮肤商城 & 祈愿抽奖（服务端权威扣费、概率计算与全服欧皇播报） ──
    socket.on(
      CLIENT_EVENTS.shopBuySkin,
      async (payload: ShopSkinPayload | undefined, ack?: (res: AckResult<ShopActionAck>) => void) => {
        try {
          if (!auth || !shopGacha) throw new Error('皮肤商城服务未启用');
          const session = auth.getSession(socket.id);
          if (!session) throw new Error('请先登录账号');
          const result = await shopGacha.buySkin(session.playerId, String(payload?.skinId ?? ''));
          auth.syncProfile(result.profile);
          ack?.({ ok: true, ...result });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.shopExchangeSkin,
      async (payload: ShopSkinPayload | undefined, ack?: (res: AckResult<ShopActionAck>) => void) => {
        try {
          if (!auth || !shopGacha) throw new Error('积分兑换服务未启用');
          const session = auth.getSession(socket.id);
          if (!session) throw new Error('请先登录账号');
          const result = await shopGacha.exchangeSkin(session.playerId, String(payload?.skinId ?? ''));
          auth.syncProfile(result.profile);
          ack?.({ ok: true, ...result });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.gachaPull,
      async (payload: GachaPullPayload | undefined, ack?: (res: AckResult<GachaPullAck>) => void) => {
        try {
          if (!auth || !shopGacha) throw new Error('抽奖服务未启用');
          const session = auth.getSession(socket.id);
          if (!session) throw new Error('请先登录账号');
          const count = payload?.count === 10 ? 10 : 1;
          const { broadcasts, ...result } = await shopGacha.pull(session.playerId, count);
          auth.syncProfile(result.profile);
          for (const b of broadcasts) {
            io.emit(SERVER_EVENTS.gachaBroadcast, b);
          }
          ack?.({ ok: true, ...result });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.gachaClaimChest,
      async (_payload: unknown, ack?: (res: AckResult<GachaChestAck>) => void) => {
        try {
          if (!auth || !shopGacha) throw new Error('档位宝箱服务未启用');
          const session = auth.getSession(socket.id);
          if (!session) throw new Error('请先登录账号');
          const { broadcasts, ...result } = await shopGacha.claimChest(session.playerId);
          auth.syncProfile(result.profile);
          for (const b of broadcasts) {
            io.emit(SERVER_EVENTS.gachaBroadcast, b);
          }
          ack?.({ ok: true, ...result });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    // ── 管理后台（全部接口二次校验：必须是已通过口令验证的管理员） ──
    socket.on(
      CLIENT_EVENTS.adminListPlayers,
      async (_payload: unknown, ack?: (res: AckResult<AdminListPlayersAck>) => void) => {
        try {
          if (!auth || !admin) throw new Error('管理后台服务未启用');
          auth.requireVerifiedAdmin(socket.id);
          ack?.({ ok: true, ...(await admin.listPlayers()) });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.adminGrantSkin,
      async (payload: AdminSkinOpPayload | undefined, ack?: (res: AckResult<AdminPlayerOpAck>) => void) => {
        try {
          if (!auth || !admin) throw new Error('管理后台服务未启用');
          auth.requireVerifiedAdmin(socket.id);
          ack?.({
            ok: true,
            ...(await admin.grantSkin(String(payload?.playerId ?? ''), String(payload?.skinId ?? ''))),
          });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.adminRevokeSkin,
      async (payload: AdminSkinOpPayload | undefined, ack?: (res: AckResult<AdminPlayerOpAck>) => void) => {
        try {
          if (!auth || !admin) throw new Error('管理后台服务未启用');
          auth.requireVerifiedAdmin(socket.id);
          ack?.({
            ok: true,
            ...(await admin.revokeSkin(String(payload?.playerId ?? ''), String(payload?.skinId ?? ''))),
          });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.adminAdjustBalance,
      async (payload: AdminAdjustBalancePayload | undefined, ack?: (res: AckResult<AdminPlayerOpAck>) => void) => {
        try {
          if (!auth || !admin) throw new Error('管理后台服务未启用');
          auth.requireVerifiedAdmin(socket.id);
          ack?.({
            ok: true,
            ...(await admin.adjustBalance(
              String(payload?.playerId ?? ''),
              payload?.pointsDelta,
              payload?.tokensDelta,
            )),
          });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.adminGrantAllPoints,
      async (payload: AdminGrantAllPointsPayload | undefined, ack?: (res: AckResult<AdminGrantAllPointsAck>) => void) => {
        try {
          if (!auth || !admin) throw new Error('管理后台服务未启用');
          auth.requireVerifiedAdmin(socket.id);
          ack?.({
            ok: true,
            ...(await admin.grantAllPoints(Number(payload?.pointsDelta ?? 0))),
          });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.adminDeletePlayer,
      async (payload: AdminDeletePlayerPayload | undefined, ack?: (res: AckResult<AdminDeletePlayerAck>) => void) => {
        try {
          if (!auth || !admin) throw new Error('管理后台服务未启用');
          const actor = auth.requireVerifiedAdmin(socket.id);
          ack?.({
            ok: true,
            ...(await admin.deletePlayer(actor.playerId, String(payload?.playerId ?? ''))),
          });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(CLIENT_EVENTS.roomCreate, (payload: RoomCreatePayload | undefined, ack?: (res: AckResult<RoomCreateAck>) => void) => {
      try {
        const mode = payload?.mode === 'match' ? 'match' : 'casual';
        const acc = resolveAccount();
        const displayName = acc?.nickname || String(payload?.name ?? '');
        ack?.({
          ok: true,
          ...rooms.create(displayName, socket, mode, acc ? { playerId: acc.playerId, isAdmin: acc.isAdmin } : undefined),
        });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(CLIENT_EVENTS.roomJoin, (payload: RoomJoinPayload | undefined, ack?: (res: AckResult<RoomCreateAck>) => void) => {
      try {
        const acc = resolveAccount();
        const displayName = acc?.nickname || String(payload?.name ?? '');
        ack?.({
          ok: true,
          ...rooms.join(
            String(payload?.code ?? ''),
            displayName,
            socket,
            acc ? { playerId: acc.playerId, isAdmin: acc.isAdmin } : undefined,
          ),
        });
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
        const skinId = String(payload?.skinId ?? 'default');
        const session = auth?.getSession(socket.id);
        if (session && !hasSkinOwnership(session.profile, skinId)) {
          throw new Error('你尚未拥有该皮肤，请先在皮肤商城解锁');
        }
        const form = payload?.form === 'A' || payload?.form === 'B' ? payload.form : undefined;
        const serial = typeof payload?.serial === 'string' ? payload.serial : undefined;
        rooms.setRoleSkin(socket.id, skinId, serial, form);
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
        const viewer = resolveViewer();
        const [records, sessions] = await Promise.all([rooms.listScores(viewer), rooms.listSessions(viewer)]);
        ack?.({ ok: true, records, sessions });
      } catch (e) {
        ack?.({ ok: false, error: messageOf(e) });
      }
    });

    socket.on(
      CLIENT_EVENTS.scoreDelete,
      async (payload: ScoreDeletePayload | undefined, ack?: (res: AckResult<ScoreDeleteAck>) => void) => {
        try {
          const viewer = resolveViewer();
          if (viewer && !viewer.isAdmin) {
            if (payload?.clearAll) {
              throw new Error('仅管理员可执行清空全部战绩');
            }
            const targetId = String(payload?.sessionId ?? '');
            const mine = await rooms.listSessions(viewer);
            if (!mine.some((s) => s.id === targetId)) {
              throw new Error('无权删除不包含自己的战绩记录');
            }
          }
          if (payload?.clearAll) {
            await rooms.clearSessions();
          } else {
            const deleted = await rooms.deleteSession(String(payload?.sessionId ?? ''));
            if (!deleted) {
              ack?.({ ok: false, error: '未找到该战绩记录' });
              return;
            }
          }
          ack?.({ ok: true, sessions: await rooms.listSessions(viewer) });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.statsSummary,
      async (payload: StatsSummaryPayload | undefined, ack?: (res: AckResult<StatsSummaryAck>) => void) => {
        try {
          const viewer = resolveViewer();
          const raw = payload?.mode;
          const mode = raw === 'match' || raw === 'bp' ? raw : 'all';
          ack?.({ ok: true, ...(await rooms.getStatsSummary(mode, viewer)) });
        } catch (e) {
          ack?.({ ok: false, error: messageOf(e) });
        }
      },
    );

    socket.on(
      CLIENT_EVENTS.statsDelete,
      async (payload: StatsDeletePayload | undefined, ack?: (res: AckResult<StatsDeleteAck>) => void) => {
        try {
          const viewer = resolveViewer();
          if (viewer && !viewer.isAdmin) {
            throw new Error('仅管理员可删除云端战绩统计');
          }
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
      auth?.onDisconnect(socket.id);
    });
  });
}
