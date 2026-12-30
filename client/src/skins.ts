// 全站皮肤/装扮槽位注册表与持久化（纯客户端，零规则侵入）。
import { useSyncExternalStore } from 'react';
import { hasSkinOwnership, type PlayerProfile } from '@gdys/shared';
import {
  applyDunhuangSkinVars,
  DEFAULT_SEASON_SKIN,
  DUNHUANG_CARDBACK_ID,
  DUNHUANG_TABLE_ID,
  getSeasonSkinById,
  loadActiveSeasonSkinId,
  saveActiveSeasonSkinId,
  SEASON_SKINS,
  subscribeActiveSeasonSkin,
  type SeasonSkinConfig,
} from './skinConfigs/seasonSkins';

export type SkinSlot = 'theme' | 'backdrop' | 'table' | 'cardBack' | 'cardFace' | 'avatarFrame';

export interface SkinLoadout {
  theme: string;
  backdrop: string;
  table: string;
  cardBack: string;
  cardFace: string;
  avatarFrame: string;
  roleSkins: Record<string, string>;
}

export interface SkinDef {
  id: string;
  slot: SkinSlot;
  name: string;
  desc: string;
  /** 用于外观预览卡的纯 CSS 背景（渐变或底色） */
  preview: string;
  /** 仅 theme 槽位：同步 <meta name="theme-color"> */
  themeColor?: string;
}

export const SKIN_STORAGE_KEY = 'gdys.skins.v1';

export const DEFAULT_SKIN_LOADOUT: SkinLoadout = {
  theme: 'default',
  backdrop: 'default',
  table: 'default',
  cardBack: 'default',
  cardFace: 'default',
  avatarFrame: 'default',
  roleSkins: {},
};

export const SKIN_REGISTRY: readonly SkinDef[] = [
  // ── 主题配色 ──
  {
    id: 'default',
    slot: 'theme',
    name: '清透雾靛',
    desc: '低饱和冷雾蓝靛，克制耐看',
    preview: 'linear-gradient(135deg, #3b6fd8 0%, #5a63a8 100%)',
    themeColor: '#e7ecf5',
  },
  {
    id: 'royal-violet',
    slot: 'theme',
    name: '淡烟紫韵',
    desc: '柔和紫靛调，轻奢高冷感',
    preview: 'linear-gradient(135deg, #6254c8 0%, #8a56b8 100%)',
    themeColor: '#ebe7f6',
  },

  // ── 局外背景 ──
  {
    id: 'default',
    slot: 'backdrop',
    name: '冷雾柔光',
    desc: '同色系轻盈云雾，安静聚焦',
    preview:
      'radial-gradient(60% 60% at 20% 20%, rgba(92, 146, 232, 0.28), transparent 70%), linear-gradient(160deg, #f5f7fc 0%, #e9eef8 100%)',
  },
  {
    id: 'aurora-soft',
    slot: 'backdrop',
    name: '轻盈极光',
    desc: '淡紫蓝与柔雾微光交织',
    preview:
      'radial-gradient(60% 60% at 15% 15%, rgba(66, 133, 244, 0.28), transparent 65%), radial-gradient(55% 55% at 85% 20%, rgba(138, 92, 246, 0.24), transparent 65%), #eef2fa',
  },
  {
    id: 'pearl-clean',
    slot: 'backdrop',
    name: '月白极简',
    desc: '近乎无修饰的纯净白雾底',
    preview: 'linear-gradient(180deg, #fafbfe 0%, #eef1f7 100%)',
  },

  // ── 牌桌桌布 ──
  {
    id: 'default',
    slot: 'table',
    name: '冷雾桌布',
    desc: '轻柔微光衬托白底扑克',
    preview:
      'radial-gradient(55% 55% at 20% 20%, rgba(92, 146, 232, 0.16), transparent 65%), linear-gradient(180deg, #f6f8fc 0%, #e9edf5 100%)',
  },
  {
    id: 'pearl-clean',
    slot: 'table',
    name: '月白纸感',
    desc: '极简素净，高强度读牌首选',
    preview: 'linear-gradient(180deg, #fcfdff 0%, #f1f4f9 100%)',
  },
  {
    id: 'qiyang-xilu',
    slot: 'table',
    name: '启阳晞露',
    desc: '柔金破晓桌布，缀以晨曦光束、金莺与朝露微光',
    preview:
      'radial-gradient(62% 56% at 50% 18%, rgba(250, 224, 144, 0.82) 0%, rgba(249, 206, 108, 0.42) 45%, transparent 74%), radial-gradient(42% 38% at 80% 76%, rgba(228, 248, 242, 0.26) 0%, transparent 66%), linear-gradient(165deg, #7c5928 0%, #4b341c 56%, #2b1f16 100%)',
  },
  {
    id: 'yaobo-yingtang',
    slot: 'table',
    name: '瑶波映棠',
    desc: '深青碧水月桌布，缀以涟漪月影与绯粉海棠',
    preview:
      'radial-gradient(58% 55% at 50% 26%, rgba(249, 232, 192, 0.36) 0%, transparent 62%), radial-gradient(46% 42% at 22% 76%, rgba(255, 183, 197, 0.28) 0%, transparent 68%), linear-gradient(160deg, #1b4f54 0%, #0f2b2e 58%, #091d1f 100%)',
  },
  {
    id: 'qiongying-yaoguang',
    slot: 'table',
    name: '茕影瑶光',
    desc: '深空靛紫星海桌布，缀以几何星盘与北斗星轨',
    preview:
      'radial-gradient(55% 52% at 72% 24%, rgba(139, 126, 255, 0.45) 0%, transparent 64%), radial-gradient(48% 44% at 24% 72%, rgba(124, 224, 232, 0.28) 0%, transparent 68%), linear-gradient(160deg, #161b3a 0%, #0b0e1d 60%, #070914 100%)',
  },
  {
    id: 'nanming-tuoyu',
    slot: 'table',
    name: '南溟拓宇',
    desc: '玄墨山海云烟桌布，暗金星盘经纬与星弈微尘',
    preview:
      'radial-gradient(56% 52% at 50% 42%, rgba(230, 225, 214, 0.20) 0%, rgba(58, 61, 66, 0.45) 48%, transparent 74%), radial-gradient(42% 38% at 80% 22%, rgba(217, 167, 74, 0.34) 0%, transparent 68%), linear-gradient(160deg, #25272b 0%, #111214 68%, #0a0b0c 100%)',
  },
  {
    id: 'huanyu-shengfang',
    slot: 'table',
    name: '寰宇生芳',
    desc: '夜樱焦墨写意桌布，枯枝桃花与淡墨烟气',
    preview:
      'radial-gradient(56% 52% at 48% 44%, rgba(234, 228, 224, 0.24) 0%, rgba(75, 70, 76, 0.45) 48%, transparent 74%), radial-gradient(44% 40% at 78% 26%, rgba(229, 155, 176, 0.34) 0%, transparent 68%), linear-gradient(160deg, #2d292f 0%, #161418 70%, #0e0c10 100%)',
  },
  {
    id: 'ying-chuixue',
    slot: 'table',
    name: '樱吹雪',
    desc: '冷调樱雾粉白丝绸桌布，四角冷灰紫樱蔓水印',
    preview:
      'radial-gradient(66% 58% at 50% 44%, #FFF9FB 0%, #F8EEF3 56%, #EEE0E8 100%)',
  },
  {
    id: 'tao-huamian',
    slot: 'table',
    name: '桃花面',
    desc: '暖调柔桃粉白丝绸桌布，四角桃枝与柔绿藤蔓水印',
    preview:
      'radial-gradient(66% 58% at 50% 44%, #FFF9F8 0%, #FCEEEB 56%, #F4DADA 100%)',
  },
  {
    id: 'feng-ye-ci-a',
    slot: 'table',
    name: '枫夜辞 · 幽夜微光',
    desc: '无双限定双形态桌布（形态 A）：幽蓝月光雾湖与垂落星雨',
    preview:
      'radial-gradient(56% 42% at 50% 14%, rgba(196, 236, 255, 0.34) 0%, transparent 66%), linear-gradient(160deg, #102a4e 0%, #071326 62%, #040914 100%)',
  },
  {
    id: 'feng-ye-ci-b',
    slot: 'table',
    name: '枫夜辞 · 晴秋暖枫',
    desc: '无双限定双形态桌布（形态 B）：明媚晴秋红枫林、斜照日光与暖金水波',
    preview:
      'radial-gradient(58% 48% at 78% 18%, rgba(255, 224, 152, 0.72) 0%, transparent 64%), radial-gradient(46% 42% at 18% 16%, rgba(224, 92, 68, 0.36) 0%, transparent 62%), linear-gradient(155deg, #fff9ef 0%, #f6e1c1 58%, #ebc69a 100%)',
  },
  {
    id: 'mu-yun-yao',
    slot: 'table',
    name: '牧云谣 · 立体童话书',
    desc: '羊年限定暗调复古羊皮纸桌布，烫金童话书页边框、立体纸雕边缘景深与午后晴窗丁达尔光束',
    preview:
      'radial-gradient(54% 44% at 78% 16%, rgba(230, 194, 128, 0.34) 0%, transparent 62%), radial-gradient(44% 40% at 22% 80%, rgba(217, 83, 88, 0.24) 0%, transparent 64%), linear-gradient(158deg, #3d2b22 0%, #2c1f19 56%, #201612 100%)',
  },
  {
    id: 'yin-lin-du',
    slot: 'table',
    name: '银鳞渡 · 清波银纱',
    desc: '珍品传说苗疆青蓝银墨写意动态桌布，烟雨吊脚楼、风雨桥波光倒影、写意游鱼与洒银微尘',
    preview:
      'radial-gradient(60% 52% at 50% 42%, rgba(255, 255, 255, 0.92) 0%, rgba(196, 224, 240, 0.56) 54%, transparent 78%), linear-gradient(158deg, #eef6fb 0%, #c6dfee 52%, #7ea9c2 100%)',
  },
  {
    id: DUNHUANG_TABLE_ID,
    slot: 'table',
    name: '敦煌壁画（赛季共用）',
    desc: '浅砂岩壁画底布 + 四角忍冬连珠纹，中央动态渲染所选赛季皮肤的专属线稿暗纹',
    preview:
      'radial-gradient(62% 52% at 50% 34%, rgba(210, 183, 138, 0.24) 0%, transparent 70%), linear-gradient(166deg, #faf5eb 0%, #f3ead9 56%, #eadcc5 100%)',
  },

  // ── 牌背样式 ──
  {
    id: 'default',
    slot: 'cardBack',
    name: '雾蓝菱格',
    desc: '经典低饱和雾蓝斜纹工艺',
    preview:
      'repeating-linear-gradient(45deg, rgba(228, 233, 245, 0.16) 0 3px, transparent 3px 6px), linear-gradient(155deg, #5e6b8c 0%, #3e4964 100%)',
  },
  {
    id: 'obsidian-star',
    slot: 'cardBack',
    name: '墨蓝星纹',
    desc: '深邃墨蓝底配银灰细格',
    preview:
      'repeating-linear-gradient(45deg, rgba(212, 222, 245, 0.12) 0 3px, transparent 3px 6px), linear-gradient(155deg, #27324b 0%, #151c2e 100%)',
  },
  {
    id: 'qiyang-xilu',
    slot: 'cardBack',
    name: '启阳晞露',
    desc: '柔金破晓飞莺牌背，初阳金边与朝露折射微光',
    preview:
      'radial-gradient(56% 50% at 50% 26%, rgba(250, 224, 144, 0.74) 0%, rgba(249, 206, 108, 0.32) 52%, transparent 74%), linear-gradient(155deg, #876028 0%, #4c341b 56%, #2c1f16 100%)',
  },
  {
    id: 'yaobo-yingtang',
    slot: 'cardBack',
    name: '瑶波映棠',
    desc: '青碧水月海棠牌背，月华浅金细边',
    preview:
      'radial-gradient(50% 45% at 50% 26%, rgba(249, 232, 192, 0.44) 0%, transparent 65%), linear-gradient(155deg, #3c8c88 0%, #144043 56%, #0b2427 100%)',
  },
  {
    id: 'qiongying-yaoguang',
    slot: 'cardBack',
    name: '茕影瑶光',
    desc: '星海神谕几何星盘牌背，微幻彩星芒',
    preview:
      'radial-gradient(52% 48% at 50% 30%, rgba(124, 224, 232, 0.42) 0%, transparent 64%), linear-gradient(155deg, #3a2f78 0%, #171c3d 56%, #0b0e1d 100%)',
  },
  {
    id: 'nanming-tuoyu',
    slot: 'cardBack',
    name: '南溟拓宇',
    desc: '玄墨飞白星盘牌背，赤金星轨落子纹饰',
    preview:
      'radial-gradient(50% 48% at 50% 32%, rgba(217, 167, 74, 0.42) 0%, transparent 64%), linear-gradient(155deg, #3a3d42 0%, #1a1c20 56%, #111214 100%)',
  },
  {
    id: 'huanyu-shengfang',
    slot: 'cardBack',
    name: '寰宇生芳',
    desc: '焦墨夜樱桃花牌背，宣纸烟白细框与粉墨微光',
    preview:
      'radial-gradient(50% 48% at 50% 32%, rgba(229, 155, 176, 0.42) 0%, transparent 64%), linear-gradient(155deg, #4b464c 0%, #242026 56%, #161418 100%)',
  },
  {
    id: 'ying-chuixue',
    slot: 'cardBack',
    name: '樱吹雪',
    desc: '冷调樱雾丝绸牌背，淡银紫菱形花窗与五瓣微缺樱花',
    preview:
      'radial-gradient(60% 50% at 50% 24%, rgba(255, 255, 255, 0.62) 0%, transparent 66%), linear-gradient(156deg, #FFF7FA 0%, #F5DCE6 54%, #E8CEDC 100%)',
  },
  {
    id: 'tao-huamian',
    slot: 'cardBack',
    name: '桃花面',
    desc: '暖调柔桃丝绸牌背，暖玫瑰金菱形花窗与双层桃花嫩叶',
    preview:
      'radial-gradient(60% 50% at 50% 24%, rgba(255, 255, 255, 0.62) 0%, transparent 66%), linear-gradient(156deg, #FFF8F7 0%, #FADBD9 54%, #F0C6C5 100%)',
  },
  {
    id: 'feng-ye-ci',
    slot: 'cardBack',
    name: '枫夜辞',
    desc: '无双限定幽蓝与绯枫交织暗绸牌背，缀以霜金星环纹章',
    preview:
      'radial-gradient(56% 48% at 24% 24%, rgba(78, 168, 222, 0.56) 0%, transparent 62%), radial-gradient(54% 48% at 78% 76%, rgba(236, 98, 72, 0.52) 0%, transparent 64%), linear-gradient(148deg, #1b4a86 0%, #3d245c 50%, #8e2432 100%)',
  },
  {
    id: 'mu-yun-yao',
    slot: 'cardBack',
    name: '牧云谣 · 童话书封',
    desc: '复古胡桃木暗亚麻烫金童话书封牌背，云朵小羊徽章与草莓火漆印',
    preview:
      'radial-gradient(54% 48% at 50% 34%, rgba(230, 194, 128, 0.42) 0%, transparent 62%), radial-gradient(42% 38% at 50% 78%, rgba(217, 83, 88, 0.36) 0%, transparent 62%), linear-gradient(152deg, #3d2b22 0%, #2a1e18 58%, #1e1511 100%)',
  },
  {
    id: 'yin-lin-du',
    slot: 'cardBack',
    name: '银鳞渡 · 苗银蝶鱼',
    desc: '浅青蓝宣纸银纱牌背，缀以拉丝苗银蝶冠徽章与双鱼水墨波纹',
    preview:
      'radial-gradient(54% 48% at 50% 38%, rgba(255, 255, 255, 0.86) 0%, transparent 64%), linear-gradient(154deg, #f4fafd 0%, #cfe4f1 56%, #88b3ca 100%)',
  },
  {
    id: DUNHUANG_CARDBACK_ID,
    slot: 'cardBack',
    name: '敦煌壁画（赛季共用）',
    desc: '浅砂岩壁画底纹 + 内缩藻井连珠框，中央动态渲染所选赛季皮肤专属纹章',
    preview:
      'radial-gradient(58% 50% at 50% 40%, rgba(210, 183, 138, 0.28) 0%, transparent 70%), linear-gradient(158deg, #f8f2e6 0%, #efe4cf 56%, #e4d4b9 100%)',
  },

  // ── 牌面纸质 ──
  {
    id: 'default',
    slot: 'cardFace',
    name: '云光白面',
    desc: '冷白高对比纸面，清爽锐利',
    preview: 'linear-gradient(165deg, #ffffff 0%, #f5f8fe 100%)',
  },
  {
    id: 'ivory-linen',
    slot: 'cardFace',
    name: '暖象牙纸',
    desc: '微微柔暖象牙质感，久看柔和',
    preview: 'linear-gradient(165deg, #fffdf9 0%, #f7f3ea 100%)',
  },
  {
    id: 'qiyang-xilu',
    slot: 'cardFace',
    name: '启阳朝露',
    desc: '深色暖调半透明牌面配初阳金边，选中泛朝露白与晨曦橙折射光晕',
    preview:
      'radial-gradient(56% 52% at 24% 20%, rgba(223, 246, 240, 0.28) 0%, transparent 62%), radial-gradient(50% 48% at 80% 82%, rgba(255, 126, 71, 0.26) 0%, transparent 66%), linear-gradient(160deg, #3c2a20 0%, #241b17 100%)',
  },
  {
    id: 'yaobo-yingtang',
    slot: 'cardFace',
    name: '瑶波青玉',
    desc: '半透明青玉牌面配月华金边，选中泛绯粉柔光',
    preview: 'linear-gradient(160deg, #f6fdfc 0%, #e4f5f2 55%, #f9edf1 100%)',
  },
  {
    id: 'qiongying-yaoguang',
    slot: 'cardFace',
    name: '瑶光星晶',
    desc: '冰青银白微幻彩牌面，选中切入星轨鎏金锐光',
    preview: 'linear-gradient(145deg, #f8fdff 0%, #e7f6fb 48%, #f0ebff 100%)',
  },
  {
    id: 'nanming-tuoyu',
    slot: 'cardFace',
    name: '南溟玄墨',
    desc: '半透明玄墨底面配宣纸飞白细边，选中泛赤金星轨锐光',
    preview:
      'radial-gradient(55% 50% at 30% 24%, rgba(230, 225, 214, 0.22) 0%, transparent 66%), radial-gradient(52% 48% at 78% 78%, rgba(217, 167, 74, 0.30) 0%, transparent 68%), linear-gradient(155deg, #303338 0%, #111214 100%)',
  },
  {
    id: 'huanyu-shengfang',
    slot: 'cardFace',
    name: '寰宇宣纸',
    desc: '宣纸底纹半透明浅底配烟灰墨线，选中泛绯粉柔光',
    preview:
      'linear-gradient(158deg, #f6f2ef 0%, #e9e2de 58%, #f4dfe5 100%)',
  },
  {
    id: 'ying-chuixue',
    slot: 'cardFace',
    name: '樱雾丝面',
    desc: '极浅冷调樱白丝绸牌面配淡银紫细边，选中泛樱粉月白柔光',
    preview:
      'linear-gradient(158deg, #fffbfd 0%, #faf0f5 58%, #f3e2ec 100%)',
  },
  {
    id: 'tao-huamian',
    slot: 'cardFace',
    name: '桃粉丝面',
    desc: '极浅暖调桃白丝绸牌面配暖玫瑰金细边，选中泛绯桃柔光',
    preview:
      'linear-gradient(158deg, #fffbfa 0%, #fcf0ef 58%, #f8e2e1 100%)',
  },
  {
    id: 'feng-ye-ci',
    slot: 'cardFace',
    name: '枫夜霜笺',
    desc: '清透冷白高对比牌面，选中按当前形态浮现幽蓝星光或霜金绯枫微晕',
    preview:
      'linear-gradient(155deg, #ffffff 0%, #f3f7fc 55%, #faf2ee 100%)',
  },
  {
    id: 'mu-yun-yao',
    slot: 'cardFace',
    name: '牧云谣 · 奶油羊绒笺',
    desc: '奶油羊绒白高对比书页牌面配香槟细金边，选中浮现草莓蔷薇与棱镜柔光',
    preview:
      'radial-gradient(54% 46% at 80% 18%, rgba(230, 194, 128, 0.24) 0%, transparent 62%), linear-gradient(158deg, #fdf8f2 0%, #f7efe6 60%, #f5e6e4 100%)',
  },
  {
    id: 'yin-lin-du',
    slot: 'cardFace',
    name: '银鳞渡 · 冰青宣笺',
    desc: '月白高对比宣纸牌面配细锐苗银边，选中浮现花青水波与珠银柔光',
    preview:
      'radial-gradient(56% 48% at 78% 20%, rgba(164, 206, 228, 0.28) 0%, transparent 64%), linear-gradient(158deg, #ffffff 0%, #f4fafd 60%, #e4f1f8 100%)',
  },

  // ── 头像框（预留槽位） ──
  {
    id: 'default',
    slot: 'avatarFrame',
    name: '默认柔边',
    desc: '通透白描边与轻阴影',
    preview: 'linear-gradient(135deg, #ffffff 0%, #dce4f5 100%)',
  },
];

export type SkinTierTone =
  | 'gold'
  | 'jade'
  | 'astral'
  | 'ink-gold'
  | 'ink-blossom'
  | 'sakura'
  | 'peach'
  | 'festival'
  | 'wushuang'
  | 'sheep-limited'
  | 'precious-silver'
  | 'dunhuang';

export interface RoleSkinDef {
  id: string;
  roleId: string;
  roleName: string;
  name: string;
  desc: string;
  preview: string;
  /** 皮肤品质标识（如 'FMVP'） */
  tier?: string;
  /** 品质徽章与主题色调 */
  tierTone?: SkinTierTone;
  /** 装备该皮肤且本人使用该角色进入对局时，临时覆写的牌桌/牌背/牌面 */
  table?: string;
  cardBack?: string;
  cardFace?: string;
  /** 若为敦煌赛季皮肤，对应 seasonSkins.ts 中的皮肤 id */
  seasonSkinId?: string;
}

export const ROLE_SKIN_REGISTRY: readonly RoleSkinDef[] = [
  {
    id: 'feng-ye-ci',
    roleId: 'doggie',
    roleName: '修勾',
    name: '枫夜辞',
    tier: '无双限定',
    tierTone: 'wushuang',
    desc: '最高品质双形态限定：幽夜微光 × 晚枫秋霜。自带 3D 全息闪卡、破框立绘、双形态雾湖寒潭牌桌、四套专属技能光效、入场横幅、流光编号与专属胜利结算页。',
    preview:
      'linear-gradient(135deg, #38bdf8 0%, #818cf8 48%, #f97316 100%)',
    table: 'feng-ye-ci-a',
    cardBack: 'feng-ye-ci',
    cardFace: 'feng-ye-ci',
  },
  {
    id: 'mu-yun-yao',
    roleId: 'juyuan',
    roleName: '巨渊',
    name: '牧云谣',
    tier: '羊年限定',
    tierTone: 'sheep-limited',
    desc: '次顶级法式古典童话绘本限定：午后晴窗花房、奶油白蕾丝、草莓火漆与云朵小羊。自带 3D 全息书封闪卡、破框动态头像、立体童话书牌桌、三处云朵小羊技能交互、开局绘本横幅与专属晴窗胜利结算页。',
    preview:
      'radial-gradient(56% 52% at 24% 22%, rgba(253, 248, 242, 0.88) 0%, transparent 56%), radial-gradient(48% 46% at 78% 76%, rgba(217, 83, 88, 0.56) 0%, transparent 64%), linear-gradient(148deg, #e6c280 0%, #6b4636 48%, #261c17 100%)',
    table: 'mu-yun-yao',
    cardBack: 'mu-yun-yao',
    cardFace: 'mu-yun-yao',
  },
  {
    id: 'yin-lin-du',
    roleId: 'fishy',
    roleName: '海棠',
    name: '银鳞渡',
    tier: '珍品传说',
    tierTone: 'precious-silver',
    desc: '珍品传说全配置：苗疆清蓝银墨写意画卷。自带 3D 苗银拉丝闪卡、蝶冠银鱼破框头像、写意动态水墨牌桌、双技能【洄游】【隐匿】与全套适配牌序倒转的大牌特效、开局水墨横幅与专属画卷胜利结算页。',
    preview:
      'radial-gradient(56% 52% at 24% 20%, rgba(255, 255, 255, 0.92) 0%, transparent 58%), radial-gradient(48% 46% at 78% 76%, rgba(92, 146, 178, 0.52) 0%, transparent 66%), linear-gradient(148deg, #eef6fb 0%, #b7d8ea 48%, #4d7d99 100%)',
    table: 'yin-lin-du',
    cardBack: 'yin-lin-du',
    cardFace: 'yin-lin-du',
  },
  {
    id: 'qiyang-xilu',
    roleId: 'ying-jiang',
    roleName: '莺酱',
    name: '启阳晞露',
    tier: 'FMVP',
    tierTone: 'gold',
    desc: '破晓朝露、晨光折射。选用莺酱出战时切换破晓深褐暖金桌布、暖调牌面与朝露绯橙光晕交互。',
    preview:
      'radial-gradient(54% 52% at 28% 22%, rgba(223, 246, 240, 0.72) 0%, transparent 56%), radial-gradient(52% 48% at 76% 76%, rgba(255, 126, 71, 0.52) 0%, transparent 64%), linear-gradient(145deg, #f5b952 0%, #6e4120 54%, #1f1815 100%)',
    table: 'qiyang-xilu',
    cardBack: 'qiyang-xilu',
    cardFace: 'qiyang-xilu',
  },
  {
    id: 'yaobo-yingtang',
    roleId: 'fishy',
    roleName: '海棠',
    name: '瑶波映棠',
    tier: 'FMVP',
    tierTone: 'jade',
    desc: '水月花影、玉润绯霞。选用海棠出战时切换深青碧水月桌布、青玉牌面与绯粉柔光交互。',
    preview:
      'radial-gradient(56% 56% at 28% 24%, rgba(249, 232, 192, 0.85) 0%, transparent 62%), radial-gradient(48% 48% at 78% 76%, rgba(255, 183, 197, 0.62) 0%, transparent 68%), linear-gradient(145deg, #58b8b0 0%, #1d5c5c 52%, #0f2b2e 100%)',
    table: 'yaobo-yingtang',
    cardBack: 'yaobo-yingtang',
    cardFace: 'yaobo-yingtang',
  },
  {
    id: 'qiongying-yaoguang',
    roleId: 'qiong',
    roleName: '茕莜',
    name: '茕影瑶光',
    tier: 'FMVP',
    tierTone: 'astral',
    desc: '星海神谕、星轨鎏金。选用茕莜出战时切换深空星海桌布、冰晶牌面与鎏金星芒交互。',
    preview:
      'radial-gradient(56% 56% at 26% 24%, rgba(226, 248, 255, 0.82) 0%, transparent 56%), radial-gradient(52% 52% at 76% 74%, rgba(244, 208, 120, 0.52) 0%, transparent 66%), linear-gradient(145deg, #8b7eff 0%, #27225e 52%, #0b0e1d 100%)',
    table: 'qiongying-yaoguang',
    cardBack: 'qiongying-yaoguang',
    cardFace: 'qiongying-yaoguang',
  },
  {
    id: 'nanming-tuoyu',
    roleId: 'shadow-envoy',
    roleName: '弥诺陶洛斯之勇：暗影之使',
    name: '南溟拓宇',
    tier: 'FMVP',
    tierTone: 'ink-gold',
    desc: '墨染星弈、金线破局。选用暗影之使出战时切换玄墨山海桌布、玄墨飞白牌面与赤金星轨交互。',
    preview:
      'radial-gradient(56% 52% at 26% 24%, rgba(230, 225, 214, 0.56) 0%, transparent 56%), radial-gradient(52% 48% at 78% 76%, rgba(217, 167, 74, 0.62) 0%, transparent 64%), linear-gradient(145deg, #3a3d42 0%, #1c1e22 52%, #111214 100%)',
    table: 'nanming-tuoyu',
    cardBack: 'nanming-tuoyu',
    cardFace: 'nanming-tuoyu',
  },
  {
    id: 'huanyu-shengfang',
    roleId: 'xiao-hua',
    roleName: '小花',
    name: '寰宇生芳',
    tier: 'FMVP',
    tierTone: 'ink-blossom',
    desc: '夜樱墨韵、粉墨写意。选用小花出战时切换焦墨夜樱桌布、宣纸墨线牌面与绯粉柔光交互。',
    preview:
      'radial-gradient(56% 52% at 26% 24%, rgba(234, 228, 224, 0.62) 0%, transparent 56%), radial-gradient(52% 48% at 78% 76%, rgba(229, 155, 176, 0.62) 0%, transparent 64%), linear-gradient(145deg, #4b464c 0%, #242026 52%, #161418 100%)',
    table: 'huanyu-shengfang',
    cardBack: 'huanyu-shengfang',
    cardFace: 'huanyu-shengfang',
  },
  {
    id: 'tao-huamian',
    roleId: 'elmy',
    roleName: '界·柱神',
    name: '桃花面',
    tier: '内测限定',
    tierTone: 'peach',
    desc: '暖调柔桃粉白丝绸高定、暖玫瑰金菱形花窗与嫩叶桃枝。选用界·柱神出战时切换专属桌布、牌背、牌面与绯桃金尘光效。',
    preview:
      'radial-gradient(58% 54% at 30% 24%, rgba(255, 252, 250, 0.85) 0%, transparent 58%), radial-gradient(50% 46% at 76% 76%, rgba(244, 166, 160, 0.44) 0%, transparent 66%), linear-gradient(152deg, #FFF8F7 0%, #FADBD9 54%, #E8B9B6 100%)',
    table: 'tao-huamian',
    cardBack: 'tao-huamian',
    cardFace: 'tao-huamian',
  },
  {
    id: 'ying-chuixue',
    roleId: 'rf',
    roleName: '兰登·费夫 R.F',
    name: '樱吹雪',
    tier: '内测限定',
    tierTone: 'sakura',
    desc: '冷调樱雾粉白丝绸高定、淡银紫菱形花窗与五瓣微缺樱花。选用兰登·费夫出战时切换专属桌布、牌背、牌面与樱雪斜飘光效。',
    preview:
      'radial-gradient(58% 54% at 30% 24%, rgba(255, 255, 255, 0.86) 0%, transparent 58%), radial-gradient(50% 46% at 76% 76%, rgba(248, 195, 212, 0.45) 0%, transparent 66%), linear-gradient(152deg, #FFF7FA 0%, #F5DCE6 54%, #DEC3D3 100%)',
    table: 'ying-chuixue',
    cardBack: 'ying-chuixue',
    cardFace: 'ying-chuixue',
  },
  {
    id: 'art-festival',
    roleId: 'dreamer',
    roleName: '呓述者',
    name: '待定皮肤',
    tier: '艺术节限定',
    tierTone: 'festival',
    desc: '艺术节限定皮肤（仅更换角色形象，不改局内牌桌与特效，皮肤名待定）。',
    preview: 'linear-gradient(145deg, #c06c84 0%, #6c5b7b 56%, #352b45 100%)',
  },
  ...SEASON_SKINS.map(
    (sk): RoleSkinDef => ({
      id: sk.id,
      roleId: sk.characterId,
      roleName: sk.characterName,
      name: sk.name,
      tier: `${sk.season}限定`,
      tierTone: 'dunhuang',
      desc: `${sk.desc}（主色：${sk.colorName} ${sk.accentColor}；头像暂沿用原立绘）`,
      preview: `radial-gradient(58% 52% at 32% 24%, ${sk.accentColor}55 0%, transparent 64%), linear-gradient(155deg, #fbf7ee 0%, #f2e8d6 58%, #e6d8be 100%)`,
      table: DUNHUANG_TABLE_ID,
      cardBack: DUNHUANG_CARDBACK_ID,
      seasonSkinId: sk.id,
    }),
  ),
];

export function listRoleSkins(roleId: string): RoleSkinDef[] {
  return ROLE_SKIN_REGISTRY.filter((s) => s.roleId === roleId);
}

export function getRoleSkinDef(roleId: string, skinId: string | undefined): RoleSkinDef | undefined {
  if (!skinId || skinId === 'default') return undefined;
  return ROLE_SKIN_REGISTRY.find((s) => s.roleId === roleId && s.id === skinId);
}

export interface SkinOverrides {
  table?: string;
  cardBack?: string;
  cardFace?: string;
  seasonSkinId?: string;
}

let activeOverrides: SkinOverrides | null = null;

export function listSkinsBySlot(slot: SkinSlot): SkinDef[] {
  return SKIN_REGISTRY.filter((s) => s.slot === slot);
}

/** 查询某个全局槽位（桌布/牌背/牌面）是否绑定了特定付费角色皮肤；返回 null 表示所有人免费可用 */
export function requiredRoleSkinForSlotItem(slot: SkinSlot, itemId: string): string | null {
  if (!itemId || itemId === 'default' || itemId === DUNHUANG_TABLE_ID || itemId === DUNHUANG_CARDBACK_ID) {
    return null;
  }
  if (slot !== 'table' && slot !== 'cardBack' && slot !== 'cardFace') return null;
  if (itemId === 'feng-ye-ci-a' || itemId === 'feng-ye-ci-b' || itemId === 'feng-ye-ci') {
    return 'feng-ye-ci';
  }
  const matched = ROLE_SKIN_REGISTRY.find(
    (sk) => sk.table === itemId || sk.cardBack === itemId || sk.cardFace === itemId,
  );
  return matched ? matched.id : null;
}

/** 判断玩家是否拥有某个全局槽位项（桌布/牌背/牌面等） */
export function isSlotItemOwned(
  profile: Pick<PlayerProfile, 'isAdmin' | 'unlockedSkins'> | null | undefined,
  slot: SkinSlot,
  itemId: string,
): boolean {
  const req = requiredRoleSkinForSlotItem(slot, itemId);
  if (!req) return true;
  return hasSkinOwnership(profile, req);
}

/** 切换账号 / 登录校验 / 管理员收回皮肤时，自动清理本地 localStorage 中当前账号未拥有的皮肤与桌布/牌背/牌面 */
export function pruneUnownedSkins(
  profile: Pick<PlayerProfile, 'isAdmin' | 'unlockedSkins'> | null | undefined,
): SkinLoadout {
  const cur = loadSkins();
  const nextRoleSkins: Record<string, string> = {};
  let changed = false;

  for (const [roleId, skinId] of Object.entries(cur.roleSkins)) {
    if (hasSkinOwnership(profile, skinId)) {
      nextRoleSkins[roleId] = skinId;
    } else {
      changed = true;
    }
  }

  const nextTable = isSlotItemOwned(profile, 'table', cur.table) ? cur.table : DEFAULT_SKIN_LOADOUT.table;
  const nextCardBack = isSlotItemOwned(profile, 'cardBack', cur.cardBack) ? cur.cardBack : DEFAULT_SKIN_LOADOUT.cardBack;
  const nextCardFace = isSlotItemOwned(profile, 'cardFace', cur.cardFace) ? cur.cardFace : DEFAULT_SKIN_LOADOUT.cardFace;
  if (nextTable !== cur.table || nextCardBack !== cur.cardBack || nextCardFace !== cur.cardFace) {
    changed = true;
  }

  if (!changed) return cur;
  return saveSkins({
    table: nextTable,
    cardBack: nextCardBack,
    cardFace: nextCardFace,
    roleSkins: nextRoleSkins,
  });
}

function isValidSkinId(slot: SkinSlot, id: unknown): id is string {
  return typeof id === 'string' && SKIN_REGISTRY.some((s) => s.slot === slot && s.id === id);
}

function sanitizeLoadout(raw: Partial<SkinLoadout> | null | undefined): SkinLoadout {
  const roleSkins: Record<string, string> = {};
  if (raw?.roleSkins && typeof raw.roleSkins === 'object') {
    for (const [k, v] of Object.entries(raw.roleSkins)) {
      if (typeof v === 'string' && v.trim()) {
        const trimmed = v.trim();
        // 兼容旧版 s1-limited 占位本地存档，无缝迁移至正式内测限定皮肤 ID
        if (trimmed === 's1-limited' && k === 'rf') roleSkins[k] = 'ying-chuixue';
        else if (trimmed === 's1-limited' && k === 'elmy') roleSkins[k] = 'tao-huamian';
        else roleSkins[k] = trimmed;
      }
    }
  }
  return {
    theme: isValidSkinId('theme', raw?.theme) ? raw.theme : DEFAULT_SKIN_LOADOUT.theme,
    backdrop: isValidSkinId('backdrop', raw?.backdrop) ? raw.backdrop : DEFAULT_SKIN_LOADOUT.backdrop,
    table: isValidSkinId('table', raw?.table) ? raw.table : DEFAULT_SKIN_LOADOUT.table,
    cardBack: isValidSkinId('cardBack', raw?.cardBack) ? raw.cardBack : DEFAULT_SKIN_LOADOUT.cardBack,
    cardFace: isValidSkinId('cardFace', raw?.cardFace) ? raw.cardFace : DEFAULT_SKIN_LOADOUT.cardFace,
    avatarFrame: isValidSkinId('avatarFrame', raw?.avatarFrame) ? raw.avatarFrame : DEFAULT_SKIN_LOADOUT.avatarFrame,
    roleSkins,
  };
}

let cachedLoadout: SkinLoadout | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

export function loadSkins(): SkinLoadout {
  if (cachedLoadout) return cachedLoadout;
  if (typeof window === 'undefined') return DEFAULT_SKIN_LOADOUT;
  try {
    const raw = window.localStorage.getItem(SKIN_STORAGE_KEY);
    if (!raw) {
      cachedLoadout = DEFAULT_SKIN_LOADOUT;
      return cachedLoadout;
    }
    const parsed = JSON.parse(raw) as Partial<SkinLoadout>;
    cachedLoadout = sanitizeLoadout(parsed);
    return cachedLoadout;
  } catch {
    cachedLoadout = DEFAULT_SKIN_LOADOUT;
    return cachedLoadout;
  }
}

export function applySkins(loadout?: SkinLoadout): SkinLoadout {
  const active = loadout ?? loadSkins();
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.theme = active.theme;
    root.dataset.backdrop = active.backdrop;
    root.dataset.table =
      activeOverrides?.table && isValidSkinId('table', activeOverrides.table)
        ? activeOverrides.table
        : active.table;
    root.dataset.cardback =
      activeOverrides?.cardBack && isValidSkinId('cardBack', activeOverrides.cardBack)
        ? activeOverrides.cardBack
        : active.cardBack;
    root.dataset.cardface =
      activeOverrides?.cardFace && isValidSkinId('cardFace', activeOverrides.cardFace)
        ? activeOverrides.cardFace
        : active.cardFace;
    root.dataset.avatarFrame = active.avatarFrame;

    const themeDef = SKIN_REGISTRY.find((s) => s.slot === 'theme' && s.id === active.theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && themeDef?.themeColor) {
      meta.setAttribute('content', themeDef.themeColor);
    }

    const activeSeason =
      getSeasonSkinById(activeOverrides?.seasonSkinId) ??
      getSeasonSkinById(loadActiveSeasonSkinId()) ??
      DEFAULT_SEASON_SKIN;
    applyDunhuangSkinVars(activeSeason, root);
  }
  return active;
}

export function setSkinOverrides(overrides: SkinOverrides | null): void {
  activeOverrides = overrides;
  applySkins();
}

export function saveSkins(patch: Partial<SkinLoadout>): SkinLoadout {
  const current = loadSkins();
  const next = sanitizeLoadout({
    ...current,
    ...patch,
    roleSkins: patch.roleSkins ? { ...patch.roleSkins } : current.roleSkins,
  });
  cachedLoadout = next;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SKIN_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore storage quota errors */
    }
  }
  applySkins(next);
  notify();
  return next;
}

export function resetSkins(): SkinLoadout {
  cachedLoadout = { ...DEFAULT_SKIN_LOADOUT, roleSkins: {} };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(SKIN_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }
  applySkins(cachedLoadout);
  notify();
  return cachedLoadout;
}

export function setRoleSkin(roleId: string, skinId: string | null): SkinLoadout {
  const current = loadSkins();
  const nextRoleSkins = { ...current.roleSkins };
  if (!skinId || skinId === 'default') delete nextRoleSkins[roleId];
  else nextRoleSkins[roleId] = skinId;
  return saveSkins({ roleSkins: nextRoleSkins });
}

export function getRoleSkinId(roleId: string, loadout?: SkinLoadout): string | undefined {
  const active = loadout ?? loadSkins();
  return active.roleSkins[roleId];
}

/** 解析某位玩家在房间/局内应展示的角色皮肤 ID：
 * - 本人或人机：读取本端皮肤配置；
 * - 线上真人对手：若其已同步皮肤则显示其所选皮肤，否则回落本端配置。 */
export function resolvePlayerSkinId(
  roleId: string,
  opts: { isMe: boolean; isBot?: boolean; remoteSkinId?: string },
  loadout?: SkinLoadout,
): string | undefined {
  const localSkin = getRoleSkinId(roleId, loadout);
  if (opts.isMe || opts.isBot) return localSkin;
  if (opts.remoteSkinId !== undefined) return opts.remoteSkinId;
  return localSkin;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSkins(): SkinLoadout {
  return useSyncExternalStore(subscribe, loadSkins, () => DEFAULT_SKIN_LOADOUT);
}

export function setActiveSeasonSkin(skinId: string): SeasonSkinConfig {
  const validId = saveActiveSeasonSkinId(skinId);
  const skin = getSeasonSkinById(validId) ?? DEFAULT_SEASON_SKIN;
  applyDunhuangSkinVars(skin);
  applySkins();
  return skin;
}

export function useActiveSeasonSkin(): SeasonSkinConfig {
  const id = useSyncExternalStore(
    subscribeActiveSeasonSkin,
    loadActiveSeasonSkinId,
    () => DEFAULT_SEASON_SKIN.id,
  );
  return getSeasonSkinById(id) ?? DEFAULT_SEASON_SKIN;
}
