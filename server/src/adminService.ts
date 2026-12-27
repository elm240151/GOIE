// 管理员后台业务服务：玩家列表、发放/收回皮肤、增减点数与积分、全员发福利、删除废号，并实时同步在线玩家。
import {
  getSkinCatalogItem,
  type AdminDeletePlayerAck,
  type AdminGrantAllPointsAck,
  type AdminListPlayersAck,
  type AdminPlayerOpAck,
  type AdminPlayerRow,
  type PlayerProfile,
} from '@gdys/shared';
import type { PlayerStore } from './playerStore';
import type { AuthManager } from './authManager';

export class AdminService {
  constructor(
    private readonly store: PlayerStore,
    private readonly auth: AuthManager,
  ) {}

  private toRow(profile: PlayerProfile): AdminPlayerRow {
    return {
      ...profile,
      unlockedSkins: [...profile.unlockedSkins],
      isOnline: this.auth.isOnline(profile.playerId),
    };
  }

  private sortRows(rows: AdminPlayerRow[]): AdminPlayerRow[] {
    return [...rows].sort((a, b) => {
      if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
      if (a.isAdmin !== b.isAdmin) return a.isAdmin ? -1 : 1;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }

  async listPlayers(): Promise<AdminListPlayersAck> {
    const all = await this.store.listAll();
    return { players: this.sortRows(all.map((p) => this.toRow(p))) };
  }

  async grantSkin(targetPlayerId: string, skinId: string): Promise<AdminPlayerOpAck> {
    const pid = String(targetPlayerId ?? '').trim();
    const sid = String(skinId ?? '').trim();
    if (!pid) throw new Error('请选择目标玩家');
    const skin = getSkinCatalogItem(sid);
    if (!skin) throw new Error('未找到该皮肤');
    const existing = await this.store.getById(pid);
    if (!existing) throw new Error('目标账号不存在');
    if (existing.unlockedSkins.includes(sid)) {
      throw new Error(`玩家 ${existing.nickname} 已拥有皮肤「${skin.name}」`);
    }
    const updated = await this.store.updateEconomy(pid, {
      unlockedSkins: [...existing.unlockedSkins, sid],
    });
    this.auth.syncProfile(updated, true);
    return { player: this.toRow(updated) };
  }

  async revokeSkin(targetPlayerId: string, skinId: string): Promise<AdminPlayerOpAck> {
    const pid = String(targetPlayerId ?? '').trim();
    const sid = String(skinId ?? '').trim();
    if (!pid) throw new Error('请选择目标玩家');
    const skin = getSkinCatalogItem(sid);
    if (!skin) throw new Error('未找到该皮肤');
    const existing = await this.store.getById(pid);
    if (!existing) throw new Error('目标账号不存在');
    if (!existing.unlockedSkins.includes(sid)) {
      throw new Error(`玩家 ${existing.nickname} 未解锁皮肤「${skin.name}」`);
    }
    const updated = await this.store.updateEconomy(pid, {
      unlockedSkins: existing.unlockedSkins.filter((id) => id !== sid),
    });
    this.auth.syncProfile(updated, true);
    return { player: this.toRow(updated) };
  }

  async adjustBalance(
    targetPlayerId: string,
    pointsDelta = 0,
    tokensDelta = 0,
  ): Promise<AdminPlayerOpAck> {
    const pid = String(targetPlayerId ?? '').trim();
    if (!pid) throw new Error('请选择目标玩家');
    const pDelta = Math.trunc(Number(pointsDelta ?? 0));
    const tDelta = Math.trunc(Number(tokensDelta ?? 0));
    if (!Number.isFinite(pDelta) || !Number.isFinite(tDelta)) {
      throw new Error('请输入合法的整数数值');
    }
    if (pDelta === 0 && tDelta === 0) {
      throw new Error('点数或积分变化量不能同时为 0');
    }
    if (Math.abs(pDelta) > 1_000_000 || Math.abs(tDelta) > 1_000_000) {
      throw new Error('单次增减幅度不能超过 1,000,000');
    }
    const existing = await this.store.getById(pid);
    if (!existing) throw new Error('目标账号不存在');
    const nextPoints = Math.max(0, existing.points + pDelta);
    const nextTokens = Math.max(0, existing.gachaTokens + tDelta);
    const updated = await this.store.updateEconomy(pid, {
      points: nextPoints,
      gachaTokens: nextTokens,
    });
    this.auth.syncProfile(updated, true);
    return { player: this.toRow(updated) };
  }

  async grantAllPoints(pointsDelta: number): Promise<AdminGrantAllPointsAck> {
    const delta = Math.trunc(Number(pointsDelta ?? 0));
    if (!Number.isFinite(delta) || delta <= 0) {
      throw new Error('全员福利点数必须为大于 0 的整数');
    }
    if (delta > 1_000_000) {
      throw new Error('单次全员发放不能超过 1,000,000 点数');
    }
    const updatedAll = await this.store.addPointsToAll(delta);
    for (const p of updatedAll) {
      this.auth.syncProfile(p, true);
    }
    return {
      updatedCount: updatedAll.length,
      pointsDelta: delta,
      players: this.sortRows(updatedAll.map((p) => this.toRow(p))),
    };
  }

  async deletePlayer(actorPlayerId: string, targetPlayerId: string): Promise<AdminDeletePlayerAck> {
    const pid = String(targetPlayerId ?? '').trim();
    if (!pid) throw new Error('请选择要删除的账号');
    if (pid === actorPlayerId) {
      throw new Error('不能删除当前正在使用的管理员账号');
    }
    const existing = await this.store.getById(pid);
    if (!existing) throw new Error('目标账号不存在');
    if (existing.isAdmin) {
      throw new Error('不能直接删除管理员账号');
    }
    const deleted = await this.store.deleteById(pid);
    if (!deleted) throw new Error('删除失败：未找到该账号');
    this.auth.kickPlayer(pid, '该账号已被管理员删除，连接已断开');
    return { deletedPlayerId: pid };
  }
}
