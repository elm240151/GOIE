// 皮肤商城、祈愿抽奖、档位宝箱、积分兑换、管理员全皮特权与全服欧皇播报测试。
import { describe, expect, it, vi } from 'vitest';
import type { Server } from 'socket.io';
import {
  CLIENT_EVENTS,
  GACHA_CONFIG,
  hasSkinOwnership,
  SERVER_EVENTS,
  type GachaBroadcastEvent,
} from '@gdys/shared';
import { MemoryPlayerStore } from './playerStore';
import { AuthManager } from './authManager';
import { ShopGachaService } from './shopGachaService';
import { registerHandlers } from './socketHandlers';
import { RoomManager } from './roomManager';
import { MemoryScoreStore } from './scoreStore';

function seqRng(values: number[]): () => number {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)]!;
}

describe('ShopGachaService：商城直售、积分兑换、抽奖概率与档位宝箱', () => {
  it('单抽与宝箱奖池权重总和严格为 1000（100.0%）', () => {
    const singleSum = GACHA_CONFIG.singlePool.reduce((acc, x) => acc + x.weight, 0);
    const chestSum = GACHA_CONFIG.chestPool.reduce((acc, x) => acc + x.weight, 0);
    expect(singleSum).toBe(1000);
    expect(chestSum).toBe(1000);
  });

  it('点数直售：按品质扣费解锁、无双禁直售、赛季免费、管理员全皮免写 unlocked_skins', async () => {
    const store = new MemoryPlayerStore();
    await store.create('p1');
    const svc = new ShopGachaService({ store });

    // 赛季限定默认免费可用
    const p1 = (await store.getById('p1'))!;
    expect(hasSkinOwnership(p1, 'dunhuang-s1-shenluyao')).toBe(true);
    expect(hasSkinOwnership(p1, 'tao-huamian')).toBe(false);

    // 管理员默认全皮，无需写入 unlocked_skins
    const elm = (await store.getById('Elm'))!;
    expect(elm.unlockedSkins).toEqual([]);
    expect(hasSkinOwnership(elm, 'feng-ye-ci')).toBe(true);
    expect(hasSkinOwnership(elm, 'mu-yun-yao')).toBe(true);
    await expect(svc.buySkin('Elm', 'tao-huamian')).rejects.toThrow('管理员');

    // 无双限定不可点数直售
    await expect(svc.buySkin('p1', 'feng-ye-ci')).rejects.toThrow('不支持点数直售');

    // 史诗 588 + 传说 888 + 珍品传说 1188 = 2664，初始 4000 剩 1336
    const r1 = await svc.buySkin('p1', 'tao-huamian');
    expect(r1.profile.points).toBe(4000 - 588);
    expect(r1.profile.unlockedSkins).toContain('tao-huamian');

    const r2 = await svc.buySkin('p1', 'qiyang-xilu');
    expect(r2.profile.points).toBe(4000 - 588 - 888);

    const r3 = await svc.buySkin('p1', 'mu-yun-yao');
    expect(r3.profile.points).toBe(4000 - 588 - 888 - 1188);
    expect(hasSkinOwnership(r3.profile, 'mu-yun-yao')).toBe(true);

    // 海棠珍品传说《银鳞渡》同珍品传说定价（1188 点数 / 258 积分）
    const r4 = await svc.buySkin('p1', 'yin-lin-du');
    expect(r4.profile.points).toBe(4000 - 588 - 888 - 1188 - 1188);
    expect(hasSkinOwnership(r4.profile, 'yin-lin-du')).toBe(true);

    // 重复购买被拒
    await expect(svc.buySkin('p1', 'tao-huamian')).rejects.toThrow('已拥有');
  });

  it('单抽无双直出、重复转 398 积分、勇者空池直接给 28 积分、管理员抽奖不写 unlocked_skins', async () => {
    const store = new MemoryPlayerStore();
    await store.create('lucky');

    // 0.001 -> wushuang (weight 5/1000 = 0.005), 0.0 -> pick first skin; 第二次同理重复转 398; 0.10 -> brave (90..150/1000)
    const svc = new ShopGachaService({
      store,
      rng: seqRng([0.001, 0.0, 0.001, 0.0, 0.10]),
    });

    const pull1 = await svc.pull('lucky', 1);
    expect(pull1.profile.points).toBe(3900);
    expect(pull1.profile.totalPulls).toBe(1);
    expect(pull1.highestTier).toBe('gold');
    expect(pull1.items[0]?.isWushuang).toBe(true);
    expect(pull1.items[0]?.isDuplicate).toBe(false);
    expect(pull1.items[0]?.skinId).toBe('feng-ye-ci');
    expect(pull1.broadcasts).toHaveLength(1);
    expect(pull1.broadcasts[0]?.quality).toBe('wushuang');

    // 第二次再中无双 -> 重复转化 +398 积分
    const pull2 = await svc.pull('lucky', 1);
    expect(pull2.items[0]?.isDuplicate).toBe(true);
    expect(pull2.items[0]?.tokensAwarded).toBe(398);
    expect(pull2.profile.gachaTokens).toBe(398);

    // 第三次中勇者（当前无勇者皮肤）-> 直接给 28 积分（蓝光）
    const pull3 = await svc.pull('lucky', 1);
    expect(pull3.items[0]?.kind).toBe('tokens');
    expect(pull3.items[0]?.visualTier).toBe('blue');
    expect(pull3.items[0]?.tokensAwarded).toBe(28);
    expect(pull3.profile.gachaTokens).toBe(398 + 28);

    // 管理员抽中无双 -> 直接按重复转 398 积分且 unlockedSkins 保持空数组
    const adminSvc = new ShopGachaService({ store, rng: seqRng([0.001, 0.0]) });
    const adminPull = await adminSvc.pull('Elm', 1);
    expect(adminPull.items[0]?.isDuplicate).toBe(true);
    expect(adminPull.items[0]?.tokensAwarded).toBe(398);
    expect(adminPull.profile.unlockedSkins).toEqual([]);
  });

  it('十连扣 950 点、触发紫变金彩蛋、累计 10 抽可领 1 个档位宝箱，积分可兑换无双皮肤', async () => {
    const store = new MemoryPlayerStore();
    await store.create('p10');
    // 十连：第 1 抽珍品传说 (0.008 -> 5..15)，其余 9 抽基础积分 (0.95)，最后一次 rng=0.05 (<0.20) 触发紫变金
    const rolls = [0.008, 0.0, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95, 0.05];
    const svc = new ShopGachaService({ store, rng: seqRng(rolls) });

    // 未满 10 抽不能领宝箱
    await expect(svc.claimChest('p10')).rejects.toThrow('暂无可领取的档位宝箱');

    const ten = await svc.pull('p10', 10);
    expect(ten.profile.points).toBe(4000 - 950);
    expect(ten.profile.totalPulls).toBe(10);
    expect(ten.highestTier).toBe('gold');
    expect(ten.fakeoutPurpleToGold).toBe(true);
    expect(ten.items).toHaveLength(10);
    expect(ten.broadcasts).toHaveLength(1);
    expect(ten.broadcasts[0]?.quality).toBe('precious');

    // 领取档位宝箱：rng=0.05 -> 88 巨额积分（金光）
    const chestSvc = new ShopGachaService({ store, rng: seqRng([0.05]) });
    const chest = await chestSvc.claimChest('p10');
    expect(chest.item.visualTier).toBe('gold');
    expect(chest.item.tokensAwarded).toBe(88);
    expect(chest.profile.claimedChests).toBe(1);

    // 领完后不能重复领
    await expect(chestSvc.claimChest('p10')).rejects.toThrow('暂无可领取的档位宝箱');

    // 补足积分兑换无双限定（598 积分）
    await store.updateEconomy('p10', { gachaTokens: 600 });
    const ex = await svc.exchangeSkin('p10', 'feng-ye-ci');
    expect(ex.profile.gachaTokens).toBe(2);
    expect(ex.profile.unlockedSkins).toContain('feng-ye-ci');
  });

  it('Socket.IO 接线：抽出无双触发全服 io.emit 播报，且未拥有皮肤无法通过 room:setSkin 装备', async () => {
    const store = new MemoryPlayerStore();
    await store.create('p_net');
    const auth = new AuthManager({ store, adminPasscode: '2401' });
    const shopGacha = new ShopGachaService({ store, rng: seqRng([0.001, 0.0]) });
    const rooms = new RoomManager({ roles: new Map(), scoreStore: new MemoryScoreStore() });

    const handlers = new Map<string, (p?: unknown, ack?: (r: unknown) => void) => unknown>();
    const socket = {
      id: 'sock-net',
      connected: true,
      on: (ev: string, fn: (p?: unknown, ack?: (r: unknown) => void) => unknown) => handlers.set(ev, fn),
      emit: vi.fn(),
      disconnect: vi.fn(),
    };
    const ioEmit = vi.fn();
    const io = {
      on: (ev: string, cb: (s: unknown) => void) => {
        if (ev === 'connection') cb(socket);
      },
      emit: ioEmit,
    };

    registerHandlers(io as unknown as Server, rooms, undefined, auth, shopGacha);

    // 登录
    await handlers.get(CLIENT_EVENTS.authLogin)!({ playerId: 'p_net' }, vi.fn());
    // 建房
    handlers.get(CLIENT_EVENTS.roomCreate)!({ name: 'p_net', mode: 'casual' }, vi.fn());

    // 未拥有枫夜辞时尝试装备被拒绝
    const badSkinAck = vi.fn();
    handlers.get(CLIENT_EVENTS.roomSetSkin)!({ skinId: 'feng-ye-ci' }, badSkinAck);
    expect(badSkinAck).toHaveBeenCalledWith({ ok: false, error: '你尚未拥有该皮肤，请先在皮肤商城解锁' });

    // 抽中无双限定 -> 广播全服欧皇横幅
    const pullAck = vi.fn();
    await handlers.get(CLIENT_EVENTS.gachaPull)!({ count: 1 }, pullAck);
    expect((pullAck.mock.calls[0]?.[0] as { ok: boolean }).ok).toBe(true);
    expect(ioEmit).toHaveBeenCalledWith(
      SERVER_EVENTS.gachaBroadcast,
      expect.objectContaining({
        playerId: 'p_net',
        skinId: 'feng-ye-ci',
        quality: 'wushuang',
      } as Partial<GachaBroadcastEvent>),
    );

    // 抽中解锁后可正常装备
    const okSkinAck = vi.fn();
    handlers.get(CLIENT_EVENTS.roomSetSkin)!({ skinId: 'feng-ye-ci' }, okSkinAck);
    expect(okSkinAck).toHaveBeenCalledWith({ ok: true });
  });
});
