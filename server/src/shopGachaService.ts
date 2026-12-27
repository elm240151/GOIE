// 皮肤商城与抽奖服务（服务端全权）：点数直售、积分兑换、单抽/十连概率计算、重复转化、档位宝箱与全服欧皇播报。
import { randomUUID } from 'node:crypto';
import {
  availableChestCount,
  GACHA_CONFIG,
  getSkinCatalogItem,
  hasSkinOwnership,
  listSkinsByQuality,
  maxVisualTier,
  SKIN_QUALITY_CONFIG,
  type GachaBroadcastEvent,
  type GachaChestAck,
  type GachaItemResult,
  type GachaPullAck,
  type PlayerProfile,
  type ShopActionAck,
  type SkinQuality,
} from '@gdys/shared';
import type { PlayerStore } from './playerStore';

export type RngFn = () => number;

function pickWeighted<T extends { weight: number }>(pool: readonly T[], rng: RngFn): T {
  let total = 0;
  for (const item of pool) total += item.weight;
  const r = Math.min(0.999999999, Math.max(0, rng())) * total;
  let acc = 0;
  for (const item of pool) {
    acc += item.weight;
    if (r < acc) return item;
  }
  return pool[pool.length - 1]!;
}

export interface PullServiceResult extends GachaPullAck {
  broadcasts: GachaBroadcastEvent[];
}

export interface ChestServiceResult extends GachaChestAck {
  broadcasts: GachaBroadcastEvent[];
}

export class ShopGachaService {
  private readonly store: PlayerStore;
  private readonly rng: RngFn;
  /** 按 playerId 串行化并发请求，防止连点造成双扣/多领宝箱 */
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(opts: { store: PlayerStore; rng?: RngFn }) {
    this.store = opts.store;
    this.rng = opts.rng ?? Math.random;
  }

  private withPlayerLock<T>(playerId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(playerId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const cleanup = next
      .catch(() => undefined)
      .finally(() => {
        if (this.locks.get(playerId) === cleanup) {
          this.locks.delete(playerId);
        }
      });
    this.locks.set(playerId, cleanup);
    return next;
  }

  /** 点数直售购买皮肤 */
  async buySkin(playerId: string, skinId: string): Promise<ShopActionAck> {
    return this.withPlayerLock(playerId, async () => {
      const cleanId = String(skinId ?? '').trim();
      const skin = getSkinCatalogItem(cleanId);
      if (!skin) throw new Error('未找到该皮肤');
      if (skin.directPrice === null) {
        throw new Error('无双限定皮肤仅限抽奖直出或积分兑换，不支持点数直售');
      }
      const profile = await this.store.getById(playerId);
      if (!profile) throw new Error('账号不存在');
      if (profile.isAdmin) {
        throw new Error('管理员账号已默认拥有全部皮肤，无需购买');
      }
      if (hasSkinOwnership(profile, skin.id)) {
        throw new Error('你已拥有该皮肤，无需重复购买');
      }
      if (profile.points < skin.directPrice) {
        throw new Error(`游戏点数不足（需要 ${skin.directPrice}，当前 ${profile.points}）`);
      }

      const nextPoints = profile.points - skin.directPrice;
      const nextUnlocked = [...profile.unlockedSkins, skin.id];
      const updated = await this.store.updateEconomy(playerId, {
        points: nextPoints,
        unlockedSkins: nextUnlocked,
      });
      return { profile: updated, skinId: skin.id };
    });
  }

  /** 积分兑换皮肤 */
  async exchangeSkin(playerId: string, skinId: string): Promise<ShopActionAck> {
    return this.withPlayerLock(playerId, async () => {
      const cleanId = String(skinId ?? '').trim();
      const skin = getSkinCatalogItem(cleanId);
      if (!skin) throw new Error('未找到该皮肤');
      if (skin.exchangePrice === null) {
        throw new Error('该皮肤不支持积分兑换');
      }
      const profile = await this.store.getById(playerId);
      if (!profile) throw new Error('账号不存在');
      if (profile.isAdmin) {
        throw new Error('管理员账号已默认拥有全部皮肤，无需兑换');
      }
      if (hasSkinOwnership(profile, skin.id)) {
        throw new Error('你已拥有该皮肤，无需重复兑换');
      }
      if (profile.gachaTokens < skin.exchangePrice) {
        throw new Error(`抽奖积分不足（需要 ${skin.exchangePrice}，当前 ${profile.gachaTokens}）`);
      }

      const nextTokens = profile.gachaTokens - skin.exchangePrice;
      const nextUnlocked = [...profile.unlockedSkins, skin.id];
      const updated = await this.store.updateEconomy(playerId, {
        gachaTokens: nextTokens,
        unlockedSkins: nextUnlocked,
      });
      return { profile: updated, skinId: skin.id };
    });
  }

  /** 单抽（100 点数）或十连抽（950 点数） */
  async pull(playerId: string, count: 1 | 10): Promise<PullServiceResult> {
    if (count !== 1 && count !== 10) {
      throw new Error('仅支持单抽（1）或十连抽（10）');
    }
    return this.withPlayerLock(playerId, async () => {
      const profile = await this.store.getById(playerId);
      if (!profile) throw new Error('账号不存在');

      const cost = count === 10 ? GACHA_CONFIG.tenCost : GACHA_CONFIG.singleCost;
      if (profile.points < cost) {
        throw new Error(`游戏点数不足（需要 ${cost}，当前 ${profile.points}）`);
      }

      const owned = new Set<string>(profile.unlockedSkins);
      const items: GachaItemResult[] = [];
      const broadcasts: GachaBroadcastEvent[] = [];
      let totalTokensGained = 0;

      for (let i = 0; i < count; i++) {
        const entry = pickWeighted(GACHA_CONFIG.singlePool, this.rng);
        if (entry.kind === 'tokens') {
          totalTokensGained += entry.tokens;
          items.push({
            kind: 'tokens',
            visualTier: entry.visualTier,
            tokensAwarded: entry.tokens,
            label: entry.label,
          });
          continue;
        }

        const resolved = this.resolveSkinRoll(profile, owned, entry.quality, entry.label, entry.visualTier, broadcasts);
        totalTokensGained += resolved.tokensAwarded;
        items.push(resolved);
      }

      const highestTier = maxVisualTier(items.map((x) => x.visualTier));
      const fakeoutPurpleToGold =
        count === 10 && highestTier === 'gold' && this.rng() < GACHA_CONFIG.fakeoutPurpleToGoldProb;

      const updated = await this.store.updateEconomy(playerId, {
        points: profile.points - cost,
        gachaTokens: profile.gachaTokens + totalTokensGained,
        totalPulls: profile.totalPulls + count,
        // 管理员全皮特权：不写入 unlocked_skins
        ...(profile.isAdmin ? {} : { unlockedSkins: [...owned] }),
      });

      return {
        profile: updated,
        items,
        highestTier,
        fakeoutPurpleToGold,
        totalTokensGained,
        broadcasts,
      };
    });
  }

  /** 领取 1 个档位宝箱（每累计 10 抽可领 1 个） */
  async claimChest(playerId: string): Promise<ChestServiceResult> {
    return this.withPlayerLock(playerId, async () => {
      const profile = await this.store.getById(playerId);
      if (!profile) throw new Error('账号不存在');
      if (availableChestCount(profile) <= 0) {
        throw new Error('暂无可领取的档位宝箱（每累计 10 抽可领 1 个）');
      }

      const owned = new Set<string>(profile.unlockedSkins);
      const broadcasts: GachaBroadcastEvent[] = [];
      const entry = pickWeighted(GACHA_CONFIG.chestPool, this.rng);

      let item: GachaItemResult;
      if (entry.kind === 'tokens') {
        item = {
          kind: 'tokens',
          visualTier: entry.visualTier,
          tokensAwarded: entry.tokens,
          label: entry.label,
        };
      } else {
        item = this.resolveSkinRoll(profile, owned, entry.quality, entry.label, entry.visualTier, broadcasts);
      }

      const updated = await this.store.updateEconomy(playerId, {
        gachaTokens: profile.gachaTokens + item.tokensAwarded,
        claimedChests: profile.claimedChests + 1,
        ...(profile.isAdmin ? {} : { unlockedSkins: [...owned] }),
      });

      return {
        profile: updated,
        item,
        broadcasts,
      };
    });
  }

  private resolveSkinRoll(
    profile: PlayerProfile,
    owned: Set<string>,
    quality: SkinQuality,
    label: string,
    visualTier: GachaItemResult['visualTier'],
    broadcasts: GachaBroadcastEvent[],
  ): GachaItemResult {
    const qMeta = SKIN_QUALITY_CONFIG[quality];
    const candidates = listSkinsByQuality(quality);

    // 当前品质暂无实装皮肤（如勇者品质）→ 直接发放对应转化积分
    if (candidates.length === 0) {
      return {
        kind: 'tokens',
        visualTier,
        quality,
        tokensAwarded: qMeta.dupTokens,
        label: `${qMeta.label}（转化积分）`,
      };
    }

    const picked = candidates[Math.floor(Math.min(0.999999999, Math.max(0, this.rng())) * candidates.length)]!;
    const alreadyOwned = profile.isAdmin || owned.has(picked.id);

    if (quality === 'wushuang' || quality === 'precious') {
      broadcasts.push({
        id: randomUUID(),
        playerId: profile.playerId,
        nickname: profile.nickname,
        skinId: picked.id,
        skinName: picked.name,
        roleName: picked.roleName,
        quality,
        at: new Date().toISOString(),
      });
    }

    if (alreadyOwned) {
      return {
        kind: 'skin',
        visualTier,
        isWushuang: quality === 'wushuang',
        skinId: picked.id,
        skinName: picked.name,
        roleId: picked.roleId,
        roleName: picked.roleName,
        quality,
        isDuplicate: true,
        tokensAwarded: qMeta.dupTokens,
        label,
      };
    }

    owned.add(picked.id);
    return {
      kind: 'skin',
      visualTier,
      isWushuang: quality === 'wushuang',
      skinId: picked.id,
      skinName: picked.name,
      roleId: picked.roleId,
      roleName: picked.roleName,
      quality,
      isDuplicate: false,
      tokensAwarded: 0,
      label,
    };
  }
}
