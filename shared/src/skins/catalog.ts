// 统一皮肤商城、品质定价与抽奖概率配置（前后端共用单一事实来源）。
import type { PlayerProfile } from '../protocol/messages';

export type SkinQuality = 'season' | 'brave' | 'epic' | 'legendary' | 'precious' | 'wushuang';

export type GachaVisualTier = 'gold' | 'purple' | 'blue' | 'white';

export interface SkinQualityMeta {
  quality: SkinQuality;
  label: string;
  /** 点数直售价（null = 不可点数直售，如无双限定） */
  directPrice: number | null;
  /** 积分兑换价（null = 不可积分兑换，如赛季免费皮肤） */
  exchangePrice: number | null;
  /** 重复抽中转化的积分（全部以 8 结尾） */
  dupTokens: number;
  /** 是否默认免费可用 */
  freeDefault: boolean;
  /** 抽奖展示光效等级 */
  visualTier: GachaVisualTier;
}

export const SKIN_QUALITY_CONFIG: Record<SkinQuality, SkinQualityMeta> = {
  season: {
    quality: 'season',
    label: '赛季限定',
    directPrice: 0,
    exchangePrice: null,
    dupTokens: 0,
    freeDefault: true,
    visualTier: 'blue',
  },
  brave: {
    quality: 'brave',
    label: '勇者品质',
    directPrice: 288,
    exchangePrice: 58,
    dupTokens: 28,
    freeDefault: false,
    visualTier: 'blue',
  },
  epic: {
    quality: 'epic',
    label: '史诗品质',
    directPrice: 588,
    exchangePrice: 118,
    dupTokens: 58,
    freeDefault: false,
    visualTier: 'purple',
  },
  legendary: {
    quality: 'legendary',
    label: '传说品质',
    directPrice: 888,
    exchangePrice: 178,
    dupTokens: 98,
    freeDefault: false,
    visualTier: 'gold',
  },
  precious: {
    quality: 'precious',
    label: '珍品传说',
    directPrice: 1188,
    exchangePrice: 258,
    dupTokens: 148,
    freeDefault: false,
    visualTier: 'gold',
  },
  wushuang: {
    quality: 'wushuang',
    label: '无双限定',
    directPrice: null,
    exchangePrice: 598,
    dupTokens: 398,
    freeDefault: false,
    visualTier: 'gold',
  },
};

export interface SkinCatalogItem {
  id: string;
  roleId: string;
  roleName: string;
  name: string;
  quality: SkinQuality;
  /** 展示用限定副标（如 FMVP、内测限定、羊年限定、S1限定） */
  tagLabel: string;
  directPrice: number | null;
  exchangePrice: number | null;
  dupTokens: number;
}

function entry(
  id: string,
  roleId: string,
  roleName: string,
  name: string,
  quality: SkinQuality,
  tagLabel: string,
): SkinCatalogItem {
  const q = SKIN_QUALITY_CONFIG[quality];
  return {
    id,
    roleId,
    roleName,
    name,
    quality,
    tagLabel,
    directPrice: q.directPrice,
    exchangePrice: q.exchangePrice,
    dupTokens: q.dupTokens,
  };
}

/** 全站角色皮肤统一目录（与 client/src/skins.ts ROLE_SKIN_REGISTRY 保持一一对应） */
export const SKIN_CATALOG: readonly SkinCatalogItem[] = [
  // 无双限定（不可点数直售，仅限抽奖直出或 598 积分兑换）
  entry('feng-ye-ci', 'doggie', '修勾', '枫夜辞', 'wushuang', '无双限定'),

  // 珍品传说（1188 点数 / 258 积分）
  entry('mu-yun-yao', 'juyuan', '巨渊', '牧云谣', 'precious', '羊年限定'),
  entry('yin-lin-du', 'fishy', '海棠', '银鳞渡', 'precious', '珍品传说'),

  // 传说品质（888 点数 / 178 积分）
  entry('qiyang-xilu', 'ying-jiang', '莺酱', '启阳晞露', 'legendary', 'FMVP'),
  entry('yaobo-yingtang', 'fishy', '海棠', '瑶波映棠', 'legendary', 'FMVP'),
  entry('qiongying-yaoguang', 'qiong', '茕莜', '茕影瑶光', 'legendary', 'FMVP'),
  entry('nanming-tuoyu', 'shadow-envoy', '弥诺陶洛斯之勇：暗影之使', '南溟拓宇', 'legendary', 'FMVP'),
  entry('huanyu-shengfang', 'xiao-hua', '小花', '寰宇生芳', 'legendary', 'FMVP'),

  // 史诗品质（含内测限定，588 点数 / 118 积分）
  entry('tao-huamian', 'elmy', '界·柱神', '桃花面', 'epic', '内测限定'),
  entry('ying-chuixue', 'rf', '兰登·费夫 R.F', '樱吹雪', 'epic', '内测限定'),
  entry('art-festival', 'dreamer', '呓述者', '待定皮肤', 'epic', '艺术节限定'),

  // 赛季限定（免费 0 点数，默认全部可用）
  entry('dunhuang-s1-shenluyao', 'elm-yao', '圣母', '神鹿谣', 'season', 'S1限定'),
  entry('dunhuang-s1-feitianyin', 'zecheng', '肖亡', '飞天引', 'season', 'S1限定'),
  entry('dunhuang-s2-huxuandiao', 'ms-qiu', '秋小姐', '胡旋调', 'season', 'S2限定'),
  entry('dunhuang-s2-luanniaoqu', 'cs-champion', '企鹅', '鸾鸟曲', 'season', 'S2限定'),
  entry('dunhuang-s3-yimaxing', 'qm-hou', '裸阳', '翼马行', 'season', 'S3限定'),
  entry('dunhuang-s3-qingshifu', 'conquer', '幻·乐山', '青狮赋', 'season', 'S3限定'),
  entry('dunhuang-s4-xingguanji', 'mou-unhumanity', '谋·儒艮', '星官记', 'season', 'S4限定'),
  entry('dunhuang-s4-kongqueyin', 'yy-xue', '雪灾天使', '孔雀吟', 'season', 'S4限定'),
  entry('dunhuang-s5-xianhepian', 'skywalker', '杰杰一世', '仙鹤篇', 'season', 'S5限定'),
  entry('dunhuang-s5-baixiangsong', 'bao-guo', '陈正', '白象颂', 'season', 'S5限定'),
];

const SKIN_MAP = new Map<string, SkinCatalogItem>(SKIN_CATALOG.map((s) => [s.id, s]));

export function getSkinCatalogItem(skinId: string): SkinCatalogItem | undefined {
  return SKIN_MAP.get(skinId);
}

export function listSkinsByQuality(quality: SkinQuality): SkinCatalogItem[] {
  return SKIN_CATALOG.filter((s) => s.quality === quality);
}

/** 统一皮肤拥有权判断（前后端同口径）：
 * - 'default' 或赛季限定：免费默认可用；
 * - 管理员（isAdmin === true）：直接视为拥有全部皮肤，无需写入 unlockedSkins；
 * - 普通玩家：检查 unlockedSkins 数组。 */
export function hasSkinOwnership(
  profile: Pick<PlayerProfile, 'isAdmin' | 'unlockedSkins'> | null | undefined,
  skinId: string | undefined,
): boolean {
  if (!skinId || skinId === 'default') return true;
  const item = SKIN_MAP.get(skinId);
  if (item?.quality === 'season') return true;
  if (profile?.isAdmin) return true;
  if (!profile) return false;
  return profile.unlockedSkins.includes(skinId);
}

/** 抽奖与档位宝箱核心数值配置（所有积分均以 8 结尾，千分比整数权重防止浮点误差） */
export const GACHA_CONFIG = {
  singleCost: 100,
  tenCost: 950,
  pullsPerChest: 10,
  /** 十连出金触发「紫变金」改命彩蛋的概率 */
  fakeoutPurpleToGoldProb: 0.2,
  /** 单抽奖池（总权重 1000 = 100.0%） */
  singlePool: [
    { key: 'wushuang', kind: 'skin' as const, quality: 'wushuang' as SkinQuality, weight: 5, label: '无双限定', visualTier: 'gold' as GachaVisualTier },
    { key: 'precious', kind: 'skin' as const, quality: 'precious' as SkinQuality, weight: 10, label: '珍品传说', visualTier: 'gold' as GachaVisualTier },
    { key: 'legendary', kind: 'skin' as const, quality: 'legendary' as SkinQuality, weight: 25, label: '传说品质', visualTier: 'gold' as GachaVisualTier },
    { key: 'epic', kind: 'skin' as const, quality: 'epic' as SkinQuality, weight: 50, label: '史诗品质', visualTier: 'purple' as GachaVisualTier },
    { key: 'brave', kind: 'skin' as const, quality: 'brave' as SkinQuality, weight: 60, label: '勇者品质', visualTier: 'blue' as GachaVisualTier },
    { key: 'tokens_48', kind: 'tokens' as const, tokens: 48, weight: 50, label: '大额积分', visualTier: 'purple' as GachaVisualTier },
    { key: 'tokens_28', kind: 'tokens' as const, tokens: 28, weight: 200, label: '中额积分', visualTier: 'blue' as GachaVisualTier },
    { key: 'tokens_18', kind: 'tokens' as const, tokens: 18, weight: 400, label: '小额积分', visualTier: 'white' as GachaVisualTier },
    { key: 'tokens_8', kind: 'tokens' as const, tokens: 8, weight: 200, label: '基础积分', visualTier: 'white' as GachaVisualTier },
  ],
  /** 档位宝箱奖池（每累计 10 抽可领 1 个，总权重 1000 = 100.0%） */
  chestPool: [
    { key: 'chest_tokens_88', kind: 'tokens' as const, tokens: 88, weight: 100, label: '巨额积分', visualTier: 'gold' as GachaVisualTier },
    { key: 'chest_tokens_58', kind: 'tokens' as const, tokens: 58, weight: 300, label: '大额积分', visualTier: 'purple' as GachaVisualTier },
    { key: 'chest_tokens_28', kind: 'tokens' as const, tokens: 28, weight: 450, label: '中额积分', visualTier: 'blue' as GachaVisualTier },
    { key: 'chest_epic', kind: 'skin' as const, quality: 'epic' as SkinQuality, weight: 90, label: '随机史诗皮肤', visualTier: 'purple' as GachaVisualTier },
    { key: 'chest_legendary', kind: 'skin' as const, quality: 'legendary' as SkinQuality, weight: 45, label: '随机传说皮肤', visualTier: 'gold' as GachaVisualTier },
    { key: 'chest_precious', kind: 'skin' as const, quality: 'precious' as SkinQuality, weight: 15, label: '随机珍品传说', visualTier: 'gold' as GachaVisualTier },
  ],
} as const;

export const VISUAL_TIER_RANK: Record<GachaVisualTier, number> = {
  white: 0,
  blue: 1,
  purple: 2,
  gold: 3,
};

export function maxVisualTier(tiers: readonly GachaVisualTier[]): GachaVisualTier {
  let best: GachaVisualTier = 'white';
  for (const t of tiers) {
    if (VISUAL_TIER_RANK[t] > VISUAL_TIER_RANK[best]) best = t;
  }
  return best;
}

export function availableChestCount(profile: Pick<PlayerProfile, 'totalPulls' | 'claimedChests'> | null | undefined): number {
  if (!profile) return 0;
  return Math.max(0, Math.floor(profile.totalPulls / GACHA_CONFIG.pullsPerChest) - profile.claimedChests);
}
