// 玩家账号存储：Supabase `players` 表 + 本地 JSON 降级 + 内存测试实现。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { PlayerProfile } from '@gdys/shared';

export const DEFAULT_POINTS = 4000;

export interface PlayerEconomyPatch {
  points?: number;
  gachaTokens?: number;
  totalPulls?: number;
  claimedChests?: number;
  unlockedSkins?: string[];
}

export interface PlayerStore {
  readonly source: 'supabase' | 'local' | 'memory';
  getById(playerId: string): Promise<PlayerProfile | null>;
  listAll(): Promise<PlayerProfile[]>;
  create(playerId: string, opts?: { nickname?: string; isAdmin?: boolean }): Promise<PlayerProfile>;
  updateNickname(playerId: string, nickname: string): Promise<PlayerProfile>;
  updateEconomy(playerId: string, patch: PlayerEconomyPatch): Promise<PlayerProfile>;
  addPointsToAll(pointsDelta: number): Promise<PlayerProfile[]>;
  deleteById(playerId: string): Promise<boolean>;
}

function normalizeRow(row: Record<string, unknown>): PlayerProfile {
  return {
    playerId: String(row.player_id ?? ''),
    nickname: String(row.nickname ?? row.player_id ?? ''),
    points: Number(row.points ?? DEFAULT_POINTS),
    gachaTokens: Number(row.gacha_tokens ?? 0),
    totalPulls: Number(row.total_pulls ?? 0),
    claimedChests: Number(row.claimed_chests ?? 0),
    unlockedSkins: Array.isArray(row.unlocked_skins)
      ? row.unlocked_skins.map((s) => String(s))
      : [],
    isAdmin: Boolean(row.is_admin),
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

function makeDefaultAdmin(): PlayerProfile {
  return {
    playerId: 'Elm',
    nickname: 'Elm',
    points: DEFAULT_POINTS,
    gachaTokens: 0,
    totalPulls: 0,
    claimedChests: 0,
    unlockedSkins: [],
    isAdmin: true,
    createdAt: new Date().toISOString(),
  };
}

/** 测试用内存实现（默认预置管理员 Elm） */
export class MemoryPlayerStore implements PlayerStore {
  readonly source = 'memory' as const;
  private readonly map = new Map<string, PlayerProfile>();

  constructor(seed?: PlayerProfile[]) {
    if (seed) {
      for (const p of seed) this.map.set(p.playerId, { ...p, unlockedSkins: [...p.unlockedSkins] });
    } else {
      const elm = makeDefaultAdmin();
      this.map.set(elm.playerId, elm);
    }
  }

  async getById(playerId: string): Promise<PlayerProfile | null> {
    const found = this.map.get(playerId);
    return found ? { ...found, unlockedSkins: [...found.unlockedSkins] } : null;
  }

  async listAll(): Promise<PlayerProfile[]> {
    return [...this.map.values()].map((p) => ({ ...p, unlockedSkins: [...p.unlockedSkins] }));
  }

  async create(playerId: string, opts?: { nickname?: string; isAdmin?: boolean }): Promise<PlayerProfile> {
    if (this.map.has(playerId)) throw new Error('该账号 ID 已存在');
    const profile: PlayerProfile = {
      playerId,
      nickname: (opts?.nickname ?? playerId).trim() || playerId,
      points: DEFAULT_POINTS,
      gachaTokens: 0,
      totalPulls: 0,
      claimedChests: 0,
      unlockedSkins: [],
      isAdmin: Boolean(opts?.isAdmin),
      createdAt: new Date().toISOString(),
    };
    this.map.set(playerId, profile);
    return { ...profile, unlockedSkins: [...profile.unlockedSkins] };
  }

  async updateNickname(playerId: string, nickname: string): Promise<PlayerProfile> {
    const existing = this.map.get(playerId);
    if (!existing) throw new Error('账号不存在');
    const updated: PlayerProfile = { ...existing, nickname };
    this.map.set(playerId, updated);
    return { ...updated, unlockedSkins: [...updated.unlockedSkins] };
  }

  async updateEconomy(playerId: string, patch: PlayerEconomyPatch): Promise<PlayerProfile> {
    const existing = this.map.get(playerId);
    if (!existing) throw new Error('账号不存在');
    const updated: PlayerProfile = {
      ...existing,
      ...(patch.points !== undefined ? { points: patch.points } : {}),
      ...(patch.gachaTokens !== undefined ? { gachaTokens: patch.gachaTokens } : {}),
      ...(patch.totalPulls !== undefined ? { totalPulls: patch.totalPulls } : {}),
      ...(patch.claimedChests !== undefined ? { claimedChests: patch.claimedChests } : {}),
      ...(patch.unlockedSkins !== undefined ? { unlockedSkins: [...patch.unlockedSkins] } : {}),
    };
    this.map.set(playerId, updated);
    return { ...updated, unlockedSkins: [...updated.unlockedSkins] };
  }

  async addPointsToAll(pointsDelta: number): Promise<PlayerProfile[]> {
    const out: PlayerProfile[] = [];
    for (const [id, p] of this.map) {
      const updated: PlayerProfile = { ...p, points: Math.max(0, p.points + pointsDelta) };
      this.map.set(id, updated);
      out.push({ ...updated, unlockedSkins: [...updated.unlockedSkins] });
    }
    return out;
  }

  async deleteById(playerId: string): Promise<boolean> {
    return this.map.delete(playerId);
  }
}

/** 未配置 Supabase 时的本地 JSON 持久化实现（默认预置管理员 Elm） */
export class JsonFilePlayerStore implements PlayerStore {
  readonly source = 'local' as const;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {}

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.writeQueue.then(fn, fn);
    this.writeQueue = task.catch(() => undefined);
    return task;
  }

  private async readAll(): Promise<PlayerProfile[]> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.file, 'utf8'));
      if (Array.isArray(parsed)) {
        const list = parsed as PlayerProfile[];
        if (!list.some((p) => p.playerId === 'Elm')) {
          list.unshift(makeDefaultAdmin());
        }
        return list;
      }
    } catch {
      /* 文件不存在或损坏时初始化默认数据 */
    }
    return [makeDefaultAdmin()];
  }

  private async writeAll(list: PlayerProfile[]): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(this.file, JSON.stringify(list, null, 2), 'utf8');
  }

  async getById(playerId: string): Promise<PlayerProfile | null> {
    const list = await this.readAll();
    const found = list.find((p) => p.playerId === playerId);
    return found ? { ...found, unlockedSkins: [...found.unlockedSkins] } : null;
  }

  async listAll(): Promise<PlayerProfile[]> {
    const list = await this.readAll();
    return list.map((p) => ({ ...p, unlockedSkins: [...p.unlockedSkins] }));
  }

  async create(playerId: string, opts?: { nickname?: string; isAdmin?: boolean }): Promise<PlayerProfile> {
    return this.enqueue(async () => {
      const list = await this.readAll();
      if (list.some((p) => p.playerId === playerId)) {
        throw new Error('该账号 ID 已存在');
      }
      const profile: PlayerProfile = {
        playerId,
        nickname: (opts?.nickname ?? playerId).trim() || playerId,
        points: DEFAULT_POINTS,
        gachaTokens: 0,
        totalPulls: 0,
        claimedChests: 0,
        unlockedSkins: [],
        isAdmin: Boolean(opts?.isAdmin),
        createdAt: new Date().toISOString(),
      };
      list.push(profile);
      await this.writeAll(list);
      return { ...profile, unlockedSkins: [...profile.unlockedSkins] };
    });
  }

  async updateNickname(playerId: string, nickname: string): Promise<PlayerProfile> {
    return this.enqueue(async () => {
      const list = await this.readAll();
      const idx = list.findIndex((p) => p.playerId === playerId);
      if (idx < 0) throw new Error('账号不存在');
      const updated: PlayerProfile = { ...list[idx]!, nickname };
      list[idx] = updated;
      await this.writeAll(list);
      return { ...updated, unlockedSkins: [...updated.unlockedSkins] };
    });
  }

  async updateEconomy(playerId: string, patch: PlayerEconomyPatch): Promise<PlayerProfile> {
    return this.enqueue(async () => {
      const list = await this.readAll();
      const idx = list.findIndex((p) => p.playerId === playerId);
      if (idx < 0) throw new Error('账号不存在');
      const cur = list[idx]!;
      const updated: PlayerProfile = {
        ...cur,
        ...(patch.points !== undefined ? { points: patch.points } : {}),
        ...(patch.gachaTokens !== undefined ? { gachaTokens: patch.gachaTokens } : {}),
        ...(patch.totalPulls !== undefined ? { totalPulls: patch.totalPulls } : {}),
        ...(patch.claimedChests !== undefined ? { claimedChests: patch.claimedChests } : {}),
        ...(patch.unlockedSkins !== undefined ? { unlockedSkins: [...patch.unlockedSkins] } : {}),
      };
      list[idx] = updated;
      await this.writeAll(list);
      return { ...updated, unlockedSkins: [...updated.unlockedSkins] };
    });
  }

  async addPointsToAll(pointsDelta: number): Promise<PlayerProfile[]> {
    return this.enqueue(async () => {
      const list = await this.readAll();
      const updated = list.map((p) => ({
        ...p,
        points: Math.max(0, p.points + pointsDelta),
      }));
      await this.writeAll(updated);
      return updated.map((p) => ({ ...p, unlockedSkins: [...p.unlockedSkins] }));
    });
  }

  async deleteById(playerId: string): Promise<boolean> {
    return this.enqueue(async () => {
      const list = await this.readAll();
      const next = list.filter((p) => p.playerId !== playerId);
      if (next.length === list.length) return false;
      await this.writeAll(next);
      return true;
    });
  }
}

/** Supabase `players` 表存储 */
export class SupabasePlayerStore implements PlayerStore {
  readonly source = 'supabase' as const;
  private readonly client: SupabaseClient;

  constructor(opts: { url?: string; serviceRoleKey?: string; client?: SupabaseClient }) {
    if (opts.client) {
      this.client = opts.client;
      return;
    }
    const url = (opts.url ?? process.env.SUPABASE_URL ?? '').trim();
    const key = (opts.serviceRoleKey ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
    if (!url || !key) {
      throw new Error('缺少 SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY');
    }
    this.client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  async getById(playerId: string): Promise<PlayerProfile | null> {
    const { data, error } = await this.client
      .from('players')
      .select(
        'player_id, nickname, points, gacha_tokens, total_pulls, claimed_chests, unlocked_skins, is_admin, created_at',
      )
      .eq('player_id', playerId)
      .maybeSingle();
    if (error) {
      throw new Error(`查询玩家账号失败：${error.message}`);
    }
    return data ? normalizeRow(data as Record<string, unknown>) : null;
  }

  async listAll(): Promise<PlayerProfile[]> {
    const { data, error } = await this.client
      .from('players')
      .select(
        'player_id, nickname, points, gacha_tokens, total_pulls, claimed_chests, unlocked_skins, is_admin, created_at',
      )
      .order('created_at', { ascending: false });
    if (error) {
      throw new Error(`查询全部玩家失败：${error.message}`);
    }
    return (data ?? []).map((row) => normalizeRow(row as Record<string, unknown>));
  }

  async create(playerId: string, opts?: { nickname?: string; isAdmin?: boolean }): Promise<PlayerProfile> {
    const nickname = (opts?.nickname ?? playerId).trim() || playerId;
    const { data, error } = await this.client
      .from('players')
      .insert({
        player_id: playerId,
        nickname,
        points: DEFAULT_POINTS,
        gacha_tokens: 0,
        total_pulls: 0,
        claimed_chests: 0,
        unlocked_skins: [],
        is_admin: Boolean(opts?.isAdmin),
      })
      .select(
        'player_id, nickname, points, gacha_tokens, total_pulls, claimed_chests, unlocked_skins, is_admin, created_at',
      )
      .single();
    if (error || !data) {
      throw new Error(`创建玩家账号失败：${error?.message ?? '未知错误'}`);
    }
    return normalizeRow(data as Record<string, unknown>);
  }

  async updateNickname(playerId: string, nickname: string): Promise<PlayerProfile> {
    const { data, error } = await this.client
      .from('players')
      .update({ nickname })
      .eq('player_id', playerId)
      .select(
        'player_id, nickname, points, gacha_tokens, total_pulls, claimed_chests, unlocked_skins, is_admin, created_at',
      )
      .single();
    if (error || !data) {
      throw new Error(`更新昵称失败：${error?.message ?? '账号不存在'}`);
    }
    return normalizeRow(data as Record<string, unknown>);
  }

  async updateEconomy(playerId: string, patch: PlayerEconomyPatch): Promise<PlayerProfile> {
    const updateRow: Record<string, unknown> = {};
    if (patch.points !== undefined) updateRow.points = patch.points;
    if (patch.gachaTokens !== undefined) updateRow.gacha_tokens = patch.gachaTokens;
    if (patch.totalPulls !== undefined) updateRow.total_pulls = patch.totalPulls;
    if (patch.claimedChests !== undefined) updateRow.claimed_chests = patch.claimedChests;
    if (patch.unlockedSkins !== undefined) updateRow.unlocked_skins = patch.unlockedSkins;
    const { data, error } = await this.client
      .from('players')
      .update(updateRow)
      .eq('player_id', playerId)
      .select(
        'player_id, nickname, points, gacha_tokens, total_pulls, claimed_chests, unlocked_skins, is_admin, created_at',
      )
      .single();
    if (error || !data) {
      throw new Error(`更新玩家资产失败：${error?.message ?? '账号不存在'}`);
    }
    return normalizeRow(data as Record<string, unknown>);
  }

  async addPointsToAll(pointsDelta: number): Promise<PlayerProfile[]> {
    const all = await this.listAll();
    const updated: PlayerProfile[] = [];
    for (const p of all) {
      const nextPoints = Math.max(0, p.points + pointsDelta);
      const u = await this.updateEconomy(p.playerId, { points: nextPoints });
      updated.push(u);
    }
    return updated;
  }

  async deleteById(playerId: string): Promise<boolean> {
    const { data, error } = await this.client
      .from('players')
      .delete()
      .eq('player_id', playerId)
      .select('player_id');
    if (error) {
      throw new Error(`删除玩家账号失败：${error.message}`);
    }
    return Array.isArray(data) && data.length > 0;
  }
}

/** 工厂：已配置 Supabase 环境变量时走云端，否则自动降级到本地 players.json */
export function createPlayerStore(localFile: string): PlayerStore {
  const url = (process.env.SUPABASE_URL ?? '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (url && key) {
    return new SupabasePlayerStore({ url, serviceRoleKey: key });
  }
  return new JsonFilePlayerStore(localFile);
}
