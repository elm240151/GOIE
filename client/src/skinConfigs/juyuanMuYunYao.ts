// 巨渊（Honesty）次顶级限定皮肤《牧云谣》（羊年限定）集中配置。
// 视觉基调：法式古典童话绘本风——午后晴窗花房、奶油白蕾丝、复古木钢琴、草莓火漆、七彩棱镜光斑与云朵小羊。
// 后续美术海报/破框透明底立绘/桌布原画就位后，直接按约定文件名放入 client/public/skins/muyunyao/ 即可自动生效。

export const MU_YUN_YAO_SKIN_ID = 'mu-yun-yao';
export const MU_YUN_YAO_ROLE_ID = 'juyuan';

export const MU_YUN_YAO_CONFIG = {
  id: MU_YUN_YAO_SKIN_ID,
  roleId: MU_YUN_YAO_ROLE_ID,
  name: '牧云谣',
  roleName: '巨渊',
  tier: '羊年限定',
  tierTone: 'sheep-limited' as const,
  entranceBannerMs: 1750,
  palette: {
    creamWool: '#fdf8f2',
    walnutDark: '#3d2b22',
    linenShadow: '#261c17',
    strawberryRose: '#d95358',
    champagneGold: '#e6c280',
    prismViolet: '#c6a8ff',
    prismAqua: '#9ee6ee',
    prismPeach: '#f7c1b0',
  },
  assets: {
    /** 3D 全息闪卡主海报（缺省时自动回落至法式绘本矢量封底） */
    posterImage: '/skins/muyunyao/poster.png',
    /** 破框透明底立绘（缺省时自动回落至角色原头像/法式童话矢量立绘） */
    portraitImage: '/skins/muyunyao/portrait.png',
    /** 可选全息避面遮罩（缺省时使用内置羽化避面遮罩） */
    maskImage: '/skins/muyunyao/mask.png',
    /** 可选实绘桌布底图（缺省时使用内置暗调复古羊皮纸+立体童话书图层） */
    tableImage: '/skins/muyunyao/table.jpg',
    /** 牌背矢量资源 */
    cardBackSvg: '/skins/cardbacks/mu-yun-yao.svg',
  },
} as const;

export function isMuYunYaoSkin(roleId: string | undefined, skinId: string | undefined): boolean {
  return roleId === MU_YUN_YAO_ROLE_ID && skinId === MU_YUN_YAO_SKIN_ID;
}
