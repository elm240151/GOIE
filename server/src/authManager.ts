// 免密纯 ID 登录管理：防手滑建废号、防误顶号、管理员口令校验、在线 Socket 绑定与实时改名。
import {
  SERVER_EVENTS,
  type AuthLoginAck,
  type AuthLoginPayload,
  type PlayerProfile,
} from '@gdys/shared';
import type { PlayerStore } from './playerStore';

export interface AuthSocket {
  id: string;
  connected?: boolean;
  emit(ev: string, payload: unknown): unknown;
  disconnect(close?: boolean): unknown;
}

export interface AuthSession {
  playerId: string;
  nickname: string;
  isAdmin: boolean;
  /** 仅在通过 ADMIN_PASSCODE 口令校验后置为 true，供管理后台接口二次鉴权 */
  adminVerified: boolean;
  profile: PlayerProfile;
}

export const DEFAULT_ADMIN_PASSCODE = '2401';

export function validatePlayerId(raw: unknown): string {
  const id = String(raw ?? '').trim();
  if (!id) throw new Error('请输入账号 ID');
  if (id.length > 24) throw new Error('账号 ID 长度不能超过 24 个字符');
  if (/[\r\n\t]/.test(id)) throw new Error('账号 ID 不能包含空白控制字符');
  return id;
}

export function validateNickname(raw: unknown): string {
  const nick = String(raw ?? '').trim();
  if (!nick) throw new Error('昵称不能为空');
  if (nick.length > 12) throw new Error('昵称长度不能超过 12 个字符');
  if (/[\r\n\t]/.test(nick)) throw new Error('昵称不能包含换行或制表符');
  return nick;
}

export class AuthManager {
  private readonly store: PlayerStore;
  private readonly adminPasscode: string;
  /** socketId -> 当前登录会话 */
  private readonly bySocket = new Map<string, AuthSession>();
  /** playerId -> 当前活跃在线连接 */
  private readonly onlineByPlayerId = new Map<string, { socket: AuthSocket; session: AuthSession }>();

  constructor(opts: { store: PlayerStore; adminPasscode?: string }) {
    this.store = opts.store;
    const envCode = (opts.adminPasscode ?? process.env.ADMIN_PASSCODE ?? '').trim();
    this.adminPasscode = envCode || DEFAULT_ADMIN_PASSCODE;
  }

  getSession(socketId: string): AuthSession | null {
    return this.bySocket.get(socketId) ?? null;
  }

  /** 管理后台二次鉴权：必须已登录、数据库 is_admin = true 且通过了管理员口令校验 */
  requireVerifiedAdmin(socketId: string): AuthSession {
    const session = this.bySocket.get(socketId);
    if (!session || !session.isAdmin || !session.adminVerified) {
      throw new Error('无权访问：仅通过口令验证的管理员可执行此操作');
    }
    return session;
  }

  /** 商城/抽奖/后台修改资产后同步刷新内存会话缓存，并可选实时推送给在线玩家 */
  syncProfile(profile: PlayerProfile, pushToSocket = false): void {
    const entry = this.onlineByPlayerId.get(profile.playerId);
    if (entry) {
      entry.session.profile = profile;
      entry.session.nickname = profile.nickname;
      entry.session.isAdmin = profile.isAdmin;
      if (pushToSocket && entry.socket.connected !== false) {
        try {
          entry.socket.emit(SERVER_EVENTS.authProfileUpdated, profile);
        } catch {
          /* 忽略发送失败 */
        }
      }
    }
  }

  /** 管理员删除在线账号时强制断开其连接 */
  kickPlayer(playerId: string, reason: string): void {
    const entry = this.onlineByPlayerId.get(playerId);
    if (!entry) return;
    this.bySocket.delete(entry.socket.id);
    this.onlineByPlayerId.delete(playerId);
    try {
      entry.socket.emit(SERVER_EVENTS.authKicked, { reason });
    } catch {
      /* 忽略发送失败 */
    }
    try {
      entry.socket.disconnect(true);
    } catch {
      /* 忽略断开失败 */
    }
  }

  isOnline(playerId: string): boolean {
    const entry = this.onlineByPlayerId.get(playerId);
    return Boolean(entry && entry.socket.connected !== false);
  }

  async login(socket: AuthSocket, payload: AuthLoginPayload): Promise<AuthLoginAck> {
    const playerId = validatePlayerId(payload?.playerId);
    const existing = await this.store.getById(playerId);

    // 1. 账号不存在：防手滑建废号
    if (!existing) {
      if (!payload?.confirmRegister) {
        return { status: 'need_register', playerId };
      }
      const created = await this.store.create(playerId, { nickname: playerId, isAdmin: false });
      this.bindSocket(socket, created, false);
      return { status: 'ok', profile: created };
    }

    // 2. 管理员口令保护（先于顶号检测，防止未授权试探在线状态或顶掉管理员）
    let adminVerified = false;
    if (existing.isAdmin) {
      const code = String(payload?.passcode ?? '').trim();
      if (!code) {
        return { status: 'need_passcode', playerId: existing.playerId, nickname: existing.nickname };
      }
      if (code !== this.adminPasscode) {
        throw new Error('管理员口令错误');
      }
      adminVerified = true;
    }

    // 3. 防误顶号：检查是否已有其他活跃 Socket 占用了该账号
    const currentOnline = this.onlineByPlayerId.get(existing.playerId);
    if (
      currentOnline &&
      currentOnline.socket.id !== socket.id &&
      currentOnline.socket.connected !== false
    ) {
      if (!payload?.forceTakeover) {
        return { status: 'need_takeover', playerId: existing.playerId, nickname: existing.nickname };
      }
      // 先解绑旧连接再踢下线，避免旧连接的 disconnect 回调误删新连接
      const oldSocket = currentOnline.socket;
      this.bySocket.delete(oldSocket.id);
      this.onlineByPlayerId.delete(existing.playerId);
      try {
        oldSocket.emit(SERVER_EVENTS.authKicked, {
          reason: '你的账号已在其他设备登录，当前连接已被接管',
        });
      } catch {
        /* 忽略发送失败 */
      }
      try {
        oldSocket.disconnect(true);
      } catch {
        /* 忽略断开失败 */
      }
    }

    // 4. 绑定新连接
    this.bindSocket(socket, existing, adminVerified);
    return { status: 'ok', profile: existing };
  }

  async rename(socketId: string, rawNickname: string): Promise<PlayerProfile> {
    const session = this.bySocket.get(socketId);
    if (!session) throw new Error('请先登录账号');
    const nickname = validateNickname(rawNickname);
    const updated = await this.store.updateNickname(session.playerId, nickname);
    session.nickname = updated.nickname;
    session.profile = updated;
    return updated;
  }

  logout(socketId: string): void {
    const session = this.bySocket.get(socketId);
    if (!session) return;
    this.bySocket.delete(socketId);
    const entry = this.onlineByPlayerId.get(session.playerId);
    if (entry && entry.socket.id === socketId) {
      this.onlineByPlayerId.delete(session.playerId);
    }
  }

  onDisconnect(socketId: string): void {
    this.logout(socketId);
  }

  private bindSocket(socket: AuthSocket, profile: PlayerProfile, adminVerified: boolean): void {
    // 若此 socket 之前登录了别的账号，先解绑旧账号
    const prev = this.bySocket.get(socket.id);
    if (prev && prev.playerId !== profile.playerId) {
      const prevEntry = this.onlineByPlayerId.get(prev.playerId);
      if (prevEntry && prevEntry.socket.id === socket.id) {
        this.onlineByPlayerId.delete(prev.playerId);
      }
    }
    const session: AuthSession = {
      playerId: profile.playerId,
      nickname: profile.nickname,
      isAdmin: profile.isAdmin,
      adminVerified: Boolean(profile.isAdmin && adminVerified),
      profile,
    };
    this.bySocket.set(socket.id, session);
    this.onlineByPlayerId.set(profile.playerId, { socket, session });
  }
}
