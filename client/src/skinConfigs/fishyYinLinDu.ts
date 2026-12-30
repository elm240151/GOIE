// 海棠（Fishy）珍品传说皮肤《银鳞渡》集中配置（无“限定”字样）。
// 视觉基调：现代国风苗疆青蓝银墨写意画卷——清透浅蓝、亮银苗饰、月白轻纱与烟雨吊脚楼风雨桥（零绿调）。
// 后续美术海报/破框透明底立绘/避面遮罩就位后，直接按约定文件名放入 client/public/skins/yinlindu/ 即可自动生效。

export const YIN_LIN_DU_SKIN_ID = 'yin-lin-du';
export const YIN_LIN_DU_ROLE_ID = 'fishy';

export const YIN_LIN_DU_CONFIG = {
  id: YIN_LIN_DU_SKIN_ID,
  roleId: YIN_LIN_DU_ROLE_ID,
  name: '银鳞渡',
  roleName: '海棠',
  tier: '珍品传说',
  tierTone: 'precious-silver' as const,
  entranceBannerMs: 1850,
  palette: {
    xuanWhite: '#f6fafc',
    mistBlue: '#b8d7e8',
    ceruleanInk: '#4c7b96',
    deepInkBlue: '#274d64',
    miaoSilver: '#eef5f9',
    brightSilver: '#ffffff',
  },
  assets: {
    /** 3D 全息闪卡主海报（缺省时自动回落至苗银水墨矢量封底） */
    posterImage: '/skins/yinlindu/poster.png',
    /** 破框透明底立绘（缺省时自动回落至海报/苗银蝶冠银鱼矢量立绘） */
    portraitImage: '/skins/yinlindu/portrait.png',
    /** 可选全息避面遮罩（缺省时使用内置羽化避面遮罩） */
    maskImage: '/skins/yinlindu/mask.png',
    /** 写意水墨苗疆牌桌实绘底图 */
    tableImage: '/skins/yinlindu/table.jpg',
    /** 苗银水墨牌背矢量资源 */
    cardBackSvg: '/skins/cardbacks/yin-lin-du.svg',
  },
} as const;

export function isYinLinDuSkin(roleId: string | undefined, skinId: string | undefined): boolean {
  return roleId === YIN_LIN_DU_ROLE_ID && skinId === YIN_LIN_DU_SKIN_ID;
}
