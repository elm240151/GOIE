// 敦煌壁画主题赛季皮肤配置表（S1–S5，共 10 款）。
// 所有皮肤差异均由此配置表驱动：主色（--skin-accent）、牌背纹章、牌桌暗纹、特效微粒子、状态蒙版暗纹。
// 角色头像/立绘暂不替换（预留 avatarUrl?: string 字段，未填时默认回落角色原头像）。

export type SeasonCode = 'S1' | 'S2' | 'S3' | 'S4' | 'S5';

export interface SeasonSkinConfig {
  id: string;
  season: SeasonCode;
  characterId: string;
  name: string;
  accentColor: string;
  avatarUrl?: string;
  /** 牌背专属元素：牌背正中央的专属极简线稿纹章 SVG（stroke 走 currentColor，跟随 --skin-accent） */
  cardBackEmblemSvg: string;
  /** 牌桌专属元素：牌桌中央或侧边的专属背景/边角装饰元素 SVG */
  tableElementSvg: string;
  /** 特效专属元素：技能触发时的专属微粒子 SVG */
  fxParticleSvg: string;
  /** 可选：用于石化/见习等状态蒙版的叠加暗纹 SVG */
  maskPatternSvg?: string;
  /** 展示辅助元信息（供选肤界面与配置驱动渲染使用，不写死在组件内） */
  characterName: string;
  colorName: string;
  desc: string;
  defaultStatusLabel?: string;
  defaultTokenName?: string;
}

export const DUNHUANG_TABLE_ID = 'dunhuang-mural';
export const DUNHUANG_CARDBACK_ID = 'dunhuang-mural';
export const DUNHUANG_ACTIVE_SKIN_KEY = 'gdys.dunhuang.activeSkin.v1';

/** 将 #RRGGBB 解析为 "r, g, b" 字符串，便于 CSS rgba(var(--skin-accent-rgb), a) 复用 */
export function hexToRgbTuple(hex: string): string {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return '210, 183, 138';
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `${r}, ${g}, ${b}`;
}

/** 将使用 currentColor 的 SVG 转为着色后的 data URI，用于 CSS 牌背/桌面背景槽位 */
export function svgToColoredDataUri(svg: string, color: string): string {
  const colored = svg.replace(/currentColor/g, color);
  return `url("data:image/svg+xml,${encodeURIComponent(colored)}")`;
}

export const SEASON_SKINS: readonly SeasonSkinConfig[] = [
  // ═══════════════════════════════════════════════════════════════
  // S1
  // ═══════════════════════════════════════════════════════════════
  {
    id: 'dunhuang-s1-shenluyao',
    season: 'S1',
    characterId: 'elm-yao',
    characterName: '圣母',
    name: '神鹿谣',
    accentColor: '#D2B78A',
    colorName: '泥金暖杏',
    desc: '九色鹿壁画神韵：对称几何鹿角、流云星点与暖杏泥金线稿。',
    defaultTokenName: '鹿印',
    cardBackEmblemSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="0.95" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="60" cy="60" r="46" stroke-opacity="0.32" stroke-dasharray="2 4"/>
      <path d="M60 88 C52 76 42 66 36 52 C32 42 35 30 43 22 M39 45 C31 41 25 36 22 29 M41 34 C46 31 49 26 50 19"/>
      <path d="M60 88 C68 76 78 66 84 52 C88 42 85 30 77 22 M81 45 C89 41 95 36 98 29 M79 34 C74 31 71 26 70 19"/>
      <path d="M48 76 L60 94 L72 76 L60 66 Z" stroke-opacity="0.8"/>
      <path d="M60 36 L62.5 43.5 L70 46 L62.5 48.5 L60 56 L57.5 48.5 L50 46 L57.5 43.5 Z" fill="currentColor" fill-opacity="0.22"/>
      <circle cx="60" cy="24" r="1.4" fill="currentColor" stroke="none"/>
      <circle cx="31" cy="22" r="1.2" fill="currentColor" stroke="none"/>
      <circle cx="89" cy="22" r="1.2" fill="currentColor" stroke="none"/>
      <circle cx="60" cy="100" r="1.3" fill="currentColor" stroke="none"/>
    </svg>`,
    tableElementSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 420" fill="none" stroke="currentColor" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round">
      <g opacity="0.72">
        <path d="M400 320 C360 282 328 242 312 186 C302 152 312 114 338 86 M320 166 C292 152 270 134 256 108 M328 128 C346 118 358 100 362 78"/>
        <path d="M400 320 C440 282 472 242 488 186 C498 152 488 114 462 86 M480 166 C508 152 530 134 544 108 M472 128 C454 118 442 100 438 78"/>
        <circle cx="400" cy="210" r="124" stroke-opacity="0.35" stroke-dasharray="3 7"/>
        <path d="M120 264 C168 232 222 238 264 258 C294 272 332 270 364 252" stroke-opacity="0.55"/>
        <path d="M680 264 C632 232 578 238 536 258 C506 272 468 270 436 252" stroke-opacity="0.55"/>
        <path d="M150 286 C204 264 248 276 286 290" stroke-opacity="0.38"/>
        <path d="M650 286 C596 264 552 276 514 290" stroke-opacity="0.38"/>
        <path d="M400 138 L404 150 L416 154 L404 158 L400 170 L396 158 L384 154 L396 150 Z" fill="currentColor" fill-opacity="0.18"/>
        <circle cx="294" cy="96" r="2" fill="currentColor" stroke="none"/>
        <circle cx="506" cy="96" r="2" fill="currentColor" stroke="none"/>
        <circle cx="400" cy="76" r="2.2" fill="currentColor" stroke="none"/>
      </g>
    </svg>`,
    fxParticleSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round">
      <path d="M16 25 C13 20 10 16 9 11 C8.5 8 10 6 12 4 M10 13 C7 11.5 6 10 5 8"/>
      <path d="M16 25 C19 20 22 16 23 11 C23.5 8 22 6 20 4 M22 13 C25 11.5 26 10 27 8"/>
      <circle cx="16" cy="9" r="1.5" fill="currentColor" stroke="none"/>
      <circle cx="16" cy="27" r="1.1" fill="currentColor" stroke="none"/>
    </svg>`,
  },
  {
    id: 'dunhuang-s1-feitianyin',
    season: 'S1',
    characterId: 'zecheng',
    characterName: '肖亡',
    name: '飞天引',
    accentColor: '#C96A5B',
    colorName: '敦煌朱砂',
    desc: '莫高窟飞天反弹琵琶：流云长帛、极简琵琶轮廓与敦煌朱砂细线。',
    defaultTokenName: '帛韵',
    cardBackEmblemSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="0.95" stroke-linecap="round" stroke-linejoin="round">
      <path d="M18 78 C36 42 54 34 74 44 C88 50 96 42 104 28"/>
      <path d="M16 92 C40 60 66 56 84 68 C94 74 102 68 106 58" stroke-opacity="0.65"/>
      <path d="M60 22 L60 44 M56 26 L64 26 M57 32 L63 32"/>
      <path d="M60 44 C72 48 77 62 74 76 C71 88 65 96 60 98 C55 96 49 88 46 76 C43 62 48 48 60 44 Z" fill="currentColor" fill-opacity="0.08"/>
      <line x1="60" y1="44" x2="60" y2="94" stroke-opacity="0.7"/>
      <line x1="54" y1="80" x2="66" y2="80"/>
      <circle cx="60" cy="64" r="3" stroke-opacity="0.8"/>
      <circle cx="96" cy="34" r="1.4" fill="currentColor" stroke="none"/>
      <circle cx="24" cy="70" r="1.4" fill="currentColor" stroke="none"/>
    </svg>`,
    tableElementSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 420" fill="none" stroke="currentColor" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round">
      <path d="M36 318 C160 198 292 126 424 196 C532 254 646 218 764 104"/>
      <path d="M52 344 C182 232 308 164 438 228 C544 280 652 246 754 140" stroke-opacity="0.62"/>
      <path d="M98 112 C214 156 322 104 440 132 C552 158 656 120 726 76" stroke-opacity="0.44" stroke-dasharray="6 6"/>
      <g transform="translate(400 210) rotate(-18)" opacity="0.76">
        <path d="M0 -68 L0 -32 M-6 -60 L6 -60"/>
        <path d="M0 -32 C18 -24 26 -2 22 22 C18 44 8 58 0 62 C-8 58 -18 44 -22 22 C-26 -2 -18 -24 0 -32 Z" fill="currentColor" fill-opacity="0.06"/>
        <line x1="0" y1="-32" x2="0" y2="56" stroke-opacity="0.6"/>
        <circle cx="0" cy="4" r="5"/>
      </g>
    </svg>`,
    fxParticleSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 32" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round">
      <path d="M3 24 C11 10 21 8 33 12"/>
      <path d="M6 27 C14 16 22 14 31 17" stroke-opacity="0.55"/>
      <circle cx="32" cy="12" r="1.6" fill="currentColor" stroke="none"/>
    </svg>`,
  },

  // ═══════════════════════════════════════════════════════════════
  // S2
  // ═══════════════════════════════════════════════════════════════
  {
    id: 'dunhuang-s2-huxuandiao',
    season: 'S2',
    characterId: 'ms-qiu',
    characterName: '秋小姐',
    name: '胡旋调',
    accentColor: '#C88A65',
    colorName: '赭石秋杏',
    desc: '唐风胡旋舞毯：同心旋纹、八瓣几何花毯与赭石秋杏暖意。',
    defaultTokenName: '秋旋',
    cardBackEmblemSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="60" cy="60" r="44"/>
      <circle cx="60" cy="60" r="34" stroke-dasharray="4 4" stroke-opacity="0.7"/>
      <circle cx="60" cy="60" r="20"/>
      <circle cx="60" cy="60" r="6" fill="currentColor" fill-opacity="0.22"/>
      <path d="M60 16 C70 28 70 40 60 54 C50 40 50 28 60 16 Z"/>
      <path d="M60 104 C70 92 70 80 60 66 C50 80 50 92 60 104 Z"/>
      <path d="M16 60 C28 50 40 50 54 60 C40 70 28 70 16 60 Z"/>
      <path d="M104 60 C92 50 80 50 66 60 C80 70 92 70 104 60 Z"/>
      <path d="M29 29 L43 43 M91 29 L77 43 M29 91 L43 77 M91 91 L77 77" stroke-opacity="0.72"/>
    </svg>`,
    tableElementSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 420" fill="none" stroke="currentColor" stroke-width="0.85" stroke-linecap="round" stroke-linejoin="round">
      <g transform="translate(400 210)">
        <circle r="158" stroke-opacity="0.5"/>
        <circle r="138" stroke-dasharray="3 6" stroke-opacity="0.65"/>
        <circle r="102" stroke-opacity="0.55"/>
        <circle r="62" stroke-dasharray="5 5" stroke-opacity="0.55"/>
        <polygon points="0,-138 98,-98 138,0 98,98 0,138 -98,98 -138,0 -98,-98" stroke-opacity="0.45"/>
        <polygon points="0,-102 72,-72 102,0 72,72 0,102 -72,72 -102,0 -72,-72" transform="rotate(22.5)" stroke-opacity="0.45"/>
        <path d="M0 -138 C24 -94 24 -48 0 0 C-24 -48 -24 -94 0 -138 Z" stroke-opacity="0.45"/>
        <path d="M0 138 C24 94 24 48 0 0 C-24 48 -24 94 0 138 Z" stroke-opacity="0.45"/>
        <path d="M-138 0 C-94 -24 -48 -24 0 0 C-48 24 -94 24 -138 0 Z" stroke-opacity="0.45"/>
        <path d="M138 0 C94 -24 48 -24 0 0 C48 24 94 24 138 0 Z" stroke-opacity="0.45"/>
      </g>
    </svg>`,
    fxParticleSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="0.95" stroke-linecap="round">
      <circle cx="16" cy="16" r="10" stroke-dasharray="8 4"/>
      <path d="M16 7 L20 16 L16 25 L12 16 Z" fill="currentColor" fill-opacity="0.22"/>
      <circle cx="16" cy="16" r="2" fill="currentColor" stroke="none"/>
    </svg>`,
  },
  {
    id: 'dunhuang-s2-luanniaoqu',
    season: 'S2',
    characterId: 'cs-champion',
    characterName: '企鹅',
    name: '鸾鸟曲',
    accentColor: '#6E9E8E',
    colorName: '敦煌石绿',
    desc: '青鸾展尾清歌：交错舒展尾羽、轻盈羽翼流线与石绿矿彩。',
    defaultTokenName: '鸾羽',
    cardBackEmblemSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="0.95" stroke-linecap="round" stroke-linejoin="round">
      <path d="M32 96 C38 66 56 42 86 24 C74 52 58 76 32 96 Z" fill="currentColor" fill-opacity="0.08"/>
      <path d="M88 96 C82 66 64 42 34 24 C46 52 62 76 88 96 Z" fill="currentColor" fill-opacity="0.08"/>
      <path d="M32 96 C46 72 64 48 86 24"/>
      <path d="M88 96 C74 72 56 48 34 24"/>
      <path d="M60 98 C56 74 56 46 60 20 C64 46 64 74 60 98 Z" stroke-opacity="0.72"/>
      <circle cx="60" cy="36" r="3.2"/>
      <circle cx="44" cy="40" r="2" stroke-opacity="0.75"/>
      <circle cx="76" cy="40" r="2" stroke-opacity="0.75"/>
    </svg>`,
    tableElementSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 420" fill="none" stroke="currentColor" stroke-width="0.95" stroke-linecap="round">
      <g opacity="0.82">
        <path d="M52 178 C118 112 192 84 282 82 C222 122 152 158 52 178 Z" fill="currentColor" fill-opacity="0.06"/>
        <path d="M68 134 C142 78 218 54 308 58" stroke-opacity="0.68"/>
        <path d="M92 204 C162 156 232 134 310 132" stroke-opacity="0.48"/>
        <path d="M748 178 C682 112 608 84 518 82 C578 122 648 158 748 178 Z" fill="currentColor" fill-opacity="0.06"/>
        <path d="M732 134 C658 78 582 54 492 58" stroke-opacity="0.68"/>
        <path d="M708 204 C638 156 568 134 490 132" stroke-opacity="0.48"/>
        <path d="M350 94 C374 72 426 72 450 94" stroke-opacity="0.58"/>
        <circle cx="400" cy="76" r="2.2" fill="currentColor" stroke="none" opacity="0.6"/>
      </g>
    </svg>`,
    fxParticleSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="0.95" stroke-linecap="round">
      <path d="M7 25 C10 15 16 9 25 6 C22 15 16 21 7 25 Z" fill="currentColor" fill-opacity="0.22"/>
      <path d="M7 25 L25 6"/>
      <path d="M13 19 L17 19 M16 15 L20 15" stroke-opacity="0.7"/>
    </svg>`,
  },

  // ═══════════════════════════════════════════════════════════════
  // S3
  // ═══════════════════════════════════════════════════════════════
  {
    id: 'dunhuang-s3-yimaxing',
    season: 'S3',
    characterId: 'qm-hou',
    characterName: '裸阳',
    name: '翼马行',
    accentColor: '#D4A259',
    colorName: '日耀泥金',
    desc: '天马巡日壁画：展开双翼、日轮刻度与锐利日耀泥金光羽。',
    defaultTokenName: '灼日',
    cardBackEmblemSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="0.95" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="60" cy="44" r="14"/>
      <circle cx="60" cy="44" r="20" stroke-dasharray="2 5" stroke-opacity="0.7"/>
      <path d="M60 18 L60 23 M60 65 L60 70 M34 44 L39 44 M81 44 L86 44"/>
      <path d="M54 58 C38 52 24 44 14 32 C18 52 26 66 44 76 L54 70"/>
      <path d="M66 58 C82 52 96 44 106 32 C102 52 94 66 76 76 L66 70"/>
      <path d="M46 66 L22 52 M48 73 L28 65 M74 66 L98 52 M72 73 L92 65" stroke-opacity="0.7"/>
      <path d="M60 66 L66 86 L60 100 L54 86 Z" fill="currentColor" fill-opacity="0.16"/>
    </svg>`,
    tableElementSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 420" fill="none" stroke="currentColor" stroke-width="0.9" stroke-linecap="round">
      <g transform="translate(400 184)">
        <circle r="68"/>
        <circle r="92" stroke-dasharray="2 8" stroke-opacity="0.65"/>
        <path d="M0 -110 L0 -80 M0 80 L0 110 M-110 0 L-80 0 M80 0 L110 0 M-76 -76 L-56 -56 M76 -76 L56 -56 M-76 76 L-56 56 M76 76 L56 56" stroke-opacity="0.6"/>
        <path d="M-86 10 C-158 -6 -222 -36 -288 -82 C-262 -10 -208 42 -118 68"/>
        <path d="M-98 26 C-164 16 -218 -6 -264 -38" stroke-opacity="0.65"/>
        <path d="M-108 44 C-166 42 -210 28 -244 8" stroke-opacity="0.45"/>
        <path d="M86 10 C158 -6 222 -36 288 -82 C262 -10 208 42 118 68"/>
        <path d="M98 26 C164 16 218 -6 264 -38" stroke-opacity="0.65"/>
        <path d="M108 44 C166 42 210 28 244 8" stroke-opacity="0.45"/>
      </g>
    </svg>`,
    fxParticleSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round">
      <path d="M5 26 L18 11 L27 5 L21 16 L5 26 Z" fill="currentColor" fill-opacity="0.26"/>
      <line x1="8" y1="23" x2="24" y2="8"/>
    </svg>`,
  },
  {
    id: 'dunhuang-s3-qingshifu',
    season: 'S3',
    characterId: 'conquer',
    characterName: '幻·乐山',
    name: '青狮赋',
    accentColor: '#6B8E82',
    colorName: '青绿石色',
    desc: '石窟青狮护法：对称忍冬卷云狮纹、石窟几何暗纹与裂石石化暗纹。',
    defaultStatusLabel: '石化',
    defaultTokenName: '狮印',
    cardBackEmblemSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="0.95" stroke-linecap="round" stroke-linejoin="round">
      <path d="M60 22 L84 38 L84 74 L60 98 L36 74 L36 38 Z" stroke-opacity="0.6"/>
      <path d="M60 32 C48 32 42 40 42 48 C42 54 47 58 52 56 C49 52 52 46 56 46"/>
      <path d="M60 32 C72 32 78 40 78 48 C78 54 73 58 68 56 C71 52 68 46 64 46"/>
      <path d="M46 62 C36 62 30 70 34 78 C38 84 48 82 52 76"/>
      <path d="M74 62 C84 62 90 70 86 78 C82 84 72 82 68 76"/>
      <path d="M60 48 L68 60 L60 72 L52 60 Z" fill="currentColor" fill-opacity="0.2"/>
      <circle cx="52" cy="48" r="1.4" fill="currentColor" stroke="none"/>
      <circle cx="68" cy="48" r="1.4" fill="currentColor" stroke="none"/>
      <path d="M52 84 C56 88 64 88 68 84"/>
    </svg>`,
    tableElementSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 420" fill="none" stroke="currentColor" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round">
      <path d="M220 352 L220 156 C220 82 302 44 400 44 C498 44 580 82 580 156 L580 352" stroke-opacity="0.52"/>
      <path d="M254 352 L254 166 C254 106 320 74 400 74 C480 74 546 106 546 166 L546 352" stroke-opacity="0.34" stroke-dasharray="4 6"/>
      <path d="M112 220 C138 190 176 196 184 222 C190 242 168 256 154 244 C144 236 150 220 162 222"/>
      <path d="M688 220 C662 190 624 196 616 222 C610 242 632 256 646 244 C656 236 650 220 638 222"/>
      <path d="M342 296 L400 256 L458 296 L400 336 Z" stroke-opacity="0.45"/>
    </svg>`,
    fxParticleSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round">
      <path d="M6 20 C8 12 16 10 22 14 C26 17 24 23 19 23 C15 23 14 19 17 17"/>
      <circle cx="25" cy="10" r="1.4" fill="currentColor" stroke="none"/>
    </svg>`,
    maskPatternSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round">
      <path d="M10 18 L46 36 L68 12 L108 32"/>
      <path d="M46 36 L34 74 L62 96 L94 70 L68 12"/>
      <path d="M34 74 L8 92 M62 96 L56 116 M94 70 L116 84 M46 36 L82 48 L94 70" stroke-opacity="0.72"/>
      <polygon points="46,36 82,48 62,96 34,74" fill="currentColor" fill-opacity="0.08" stroke="none"/>
    </svg>`,
  },

  // ═══════════════════════════════════════════════════════════════
  // S4
  // ═══════════════════════════════════════════════════════════════
  {
    id: 'dunhuang-s4-xingguanji',
    season: 'S4',
    characterId: 'mou-unhumanity',
    characterName: '谋·儒艮',
    name: '星官记',
    accentColor: '#5B82A6',
    colorName: '敦煌石青',
    desc: '敦煌古星图卷：浑天仪刻度环、二十八宿连线与石青星芒。',
    defaultTokenName: '星宿',
    cardBackEmblemSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="60" cy="60" r="44"/>
      <circle cx="60" cy="60" r="36" stroke-dasharray="2 4" stroke-opacity="0.65"/>
      <ellipse cx="60" cy="60" rx="44" ry="18" transform="rotate(-28 60 60)" stroke-opacity="0.78"/>
      <ellipse cx="60" cy="60" rx="44" ry="18" transform="rotate(28 60 60)" stroke-opacity="0.52"/>
      <path d="M36 44 L54 36 L68 50 L84 42 L76 74 L52 80 L40 66" stroke-opacity="0.88"/>
      <circle cx="36" cy="44" r="2" fill="currentColor" stroke="none"/>
      <circle cx="54" cy="36" r="2.2" fill="currentColor" stroke="none"/>
      <circle cx="68" cy="50" r="2.5" fill="currentColor" stroke="none"/>
      <circle cx="84" cy="42" r="2" fill="currentColor" stroke="none"/>
      <circle cx="76" cy="74" r="2" fill="currentColor" stroke="none"/>
      <circle cx="52" cy="80" r="1.8" fill="currentColor" stroke="none"/>
      <circle cx="40" cy="66" r="1.8" fill="currentColor" stroke="none"/>
    </svg>`,
    tableElementSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 420" fill="none" stroke="currentColor" stroke-width="0.9" stroke-linecap="round">
      <g transform="translate(400 202)">
        <circle r="136" stroke-opacity="0.52"/>
        <circle r="118" stroke-opacity="0.32" stroke-dasharray="2 6"/>
        <ellipse rx="136" ry="52" transform="rotate(-24)" stroke-opacity="0.58"/>
        <ellipse rx="136" ry="52" transform="rotate(24)" stroke-opacity="0.44"/>
        <line x1="0" y1="-152" x2="0" y2="152" stroke-opacity="0.36"/>
        <circle r="16" stroke-opacity="0.55"/>
        <circle r="3" fill="currentColor" stroke="none" opacity="0.72"/>
      </g>
    </svg>`,
    fxParticleSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="0.95" stroke-linecap="round">
      <path d="M16 4 L18.4 13.6 L28 16 L18.4 18.4 L16 28 L13.6 18.4 L4 16 L13.6 13.6 Z" fill="currentColor" fill-opacity="0.24"/>
      <path d="M5 26 C11 22 21 10 27 6" stroke-opacity="0.65" stroke-dasharray="2 3"/>
    </svg>`,
  },
  {
    id: 'dunhuang-s4-kongqueyin',
    season: 'S4',
    characterId: 'yy-xue',
    characterName: '雪灾天使',
    name: '孔雀吟',
    accentColor: '#4E8B91',
    colorName: '孔雀石青',
    desc: '藻井孔雀翎眼：同心椭圆翎羽、扇形尾羽几何与孔雀石青微光。',
    defaultTokenName: '翎眼',
    cardBackEmblemSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="0.95" stroke-linecap="round" stroke-linejoin="round">
      <path d="M60 18 C82 28 92 52 84 78 C78 92 68 100 60 104 C52 100 42 92 36 78 C28 52 38 28 60 18 Z"/>
      <ellipse cx="60" cy="54" rx="20" ry="28" stroke-opacity="0.78"/>
      <ellipse cx="60" cy="52" rx="12" ry="17" fill="currentColor" fill-opacity="0.12"/>
      <ellipse cx="60" cy="50" rx="5.5" ry="8" fill="currentColor" fill-opacity="0.28"/>
      <line x1="60" y1="68" x2="60" y2="104"/>
      <path d="M46 84 L60 92 L74 84 M42 74 L60 82 L78 74" stroke-opacity="0.6"/>
    </svg>`,
    tableElementSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 420" fill="none" stroke="currentColor" stroke-width="0.85" stroke-linecap="round">
      <g transform="translate(400 318)">
        <path d="M-260 0 A260 260 0 0 1 260 0" stroke-opacity="0.42"/>
        <path d="M-196 0 A196 196 0 0 1 196 0" stroke-opacity="0.34" stroke-dasharray="3 6"/>
        <g transform="rotate(-48)"><line x1="0" y1="-64" x2="0" y2="-238" stroke-opacity="0.5"/><ellipse cx="0" cy="-212" rx="15" ry="24" stroke-opacity="0.65"/><ellipse cx="0" cy="-214" rx="6.5" ry="10" fill="currentColor" fill-opacity="0.14"/></g>
        <g transform="rotate(-24)"><line x1="0" y1="-64" x2="0" y2="-250" stroke-opacity="0.55"/><ellipse cx="0" cy="-224" rx="15" ry="24" stroke-opacity="0.7"/><ellipse cx="0" cy="-226" rx="6.5" ry="10" fill="currentColor" fill-opacity="0.16"/></g>
        <g><line x1="0" y1="-64" x2="0" y2="-258" stroke-opacity="0.6"/><ellipse cx="0" cy="-232" rx="17" ry="26" stroke-opacity="0.76"/><ellipse cx="0" cy="-234" rx="7.5" ry="11" fill="currentColor" fill-opacity="0.18"/></g>
        <g transform="rotate(24)"><line x1="0" y1="-64" x2="0" y2="-250" stroke-opacity="0.55"/><ellipse cx="0" cy="-224" rx="15" ry="24" stroke-opacity="0.7"/><ellipse cx="0" cy="-226" rx="6.5" ry="10" fill="currentColor" fill-opacity="0.16"/></g>
        <g transform="rotate(48)"><line x1="0" y1="-64" x2="0" y2="-238" stroke-opacity="0.5"/><ellipse cx="0" cy="-212" rx="15" ry="24" stroke-opacity="0.65"/><ellipse cx="0" cy="-214" rx="6.5" ry="10" fill="currentColor" fill-opacity="0.14"/></g>
      </g>
    </svg>`,
    fxParticleSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="0.95">
      <ellipse cx="16" cy="15" rx="8" ry="11"/>
      <ellipse cx="16" cy="14" rx="4.2" ry="6" fill="currentColor" fill-opacity="0.28"/>
      <line x1="16" y1="22" x2="16" y2="30" stroke-linecap="round"/>
    </svg>`,
  },

  // ═══════════════════════════════════════════════════════════════
  // S5
  // ═══════════════════════════════════════════════════════════════
  {
    id: 'dunhuang-s5-xianhepian',
    season: 'S5',
    characterId: 'skywalker',
    characterName: '杰杰一世',
    name: '仙鹤篇',
    accentColor: '#9AA4AB',
    colorName: '月白银灰',
    desc: '云中仙鹤白描：极简折线展翅鹤影、疏朗流云与月白银灰羽屑。',
    defaultTokenName: '鹤影',
    cardBackEmblemSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="0.95" stroke-linecap="round" stroke-linejoin="round">
      <path d="M16 46 L52 58 L60 40 L68 58 L104 46 L72 68 L60 94 L48 68 Z" fill="currentColor" fill-opacity="0.08"/>
      <path d="M60 40 L60 22 L66 26"/>
      <path d="M26 52 L50 62 M94 52 L70 62" stroke-opacity="0.68"/>
      <path d="M36 92 C48 86 72 86 84 92" stroke-opacity="0.55"/>
      <circle cx="60" cy="24" r="1.4" fill="currentColor" stroke="none"/>
    </svg>`,
    tableElementSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 420" fill="none" stroke="currentColor" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round">
      <g opacity="0.76">
        <path d="M92 126 L168 152 L190 122 L208 152 L286 126 L216 168 L190 212 L164 168 Z" fill="currentColor" fill-opacity="0.04"/>
        <path d="M534 268 L604 290 L622 264 L638 290 L708 268 L644 304 L622 342 L600 304 Z" fill="currentColor" fill-opacity="0.04"/>
        <path d="M72 284 C146 254 218 258 282 280 C330 296 382 292 436 270" stroke-opacity="0.5"/>
        <path d="M446 138 C516 112 586 118 648 138 C684 150 718 148 748 134" stroke-opacity="0.5"/>
      </g>
    </svg>`,
    fxParticleSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="0.95" stroke-linecap="round" stroke-linejoin="round">
      <path d="M4 18 L15 15 L18 9 L20 15 L28 13 L19 20 L15 25 L14 19 Z" fill="currentColor" fill-opacity="0.22"/>
      <path d="M5 26 C12 24 20 24 27 26" stroke-opacity="0.55"/>
    </svg>`,
  },
  {
    id: 'dunhuang-s5-baixiangsong',
    season: 'S5',
    characterId: 'bao-guo',
    characterName: '陈正',
    name: '白象颂',
    accentColor: '#C8AE7D',
    colorName: '象牙泥金',
    desc: '普贤六牙白象莲座：莲座宝瓶、宝相花几何与淡金见习暗纹。',
    defaultStatusLabel: '见习',
    defaultTokenName: '莲印',
    cardBackEmblemSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="0.95" stroke-linecap="round" stroke-linejoin="round">
      <path d="M52 24 L68 24 M55 24 L53 38 C42 44 40 62 48 74 L72 74 C80 62 78 44 67 38 L65 24" fill="currentColor" fill-opacity="0.08"/>
      <path d="M46 48 C34 46 28 54 32 62 C36 68 44 66 47 60"/>
      <path d="M74 48 C86 46 92 54 88 62 C84 68 76 66 73 60"/>
      <path d="M28 84 C40 76 50 76 60 84 C70 76 80 76 92 84 C80 94 70 96 60 90 C50 96 40 94 28 84 Z"/>
      <path d="M40 96 L80 96" stroke-opacity="0.72"/>
      <circle cx="60" cy="54" r="5" fill="currentColor" fill-opacity="0.2"/>
      <circle cx="60" cy="18" r="1.5" fill="currentColor" stroke="none"/>
    </svg>`,
    tableElementSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 420" fill="none" stroke="currentColor" stroke-width="0.85" stroke-linecap="round" stroke-linejoin="round">
      <g transform="translate(400 216)">
        <circle r="134" stroke-opacity="0.44"/>
        <circle r="92" stroke-opacity="0.52" stroke-dasharray="3 5"/>
        <circle r="44" stroke-opacity="0.62"/>
        <path d="M0 -134 C22 -102 22 -68 0 -44 C-22 -68 -22 -102 0 -134 Z" stroke-opacity="0.55"/>
        <path d="M0 134 C22 102 22 68 0 44 C-22 68 -22 102 0 134 Z" stroke-opacity="0.55"/>
        <path d="M-134 0 C-102 -22 -68 -22 -44 0 C-68 22 -102 22 -134 0 Z" stroke-opacity="0.55"/>
        <path d="M134 0 C102 -22 68 -22 44 0 C68 22 102 22 134 0 Z" stroke-opacity="0.55"/>
        <path d="M-95 -95 C-62 -86 -42 -66 -31 -31 C-66 -42 -86 -62 -95 -95 Z" stroke-opacity="0.45"/>
        <path d="M95 -95 C62 -86 42 -66 31 -31 C66 -42 86 -62 95 -95 Z" stroke-opacity="0.45"/>
        <path d="M-95 95 C-62 86 -42 66 -31 31 C-66 42 -86 62 -95 95 Z" stroke-opacity="0.45"/>
        <path d="M95 95 C62 86 42 66 31 31 C66 42 86 62 95 95 Z" stroke-opacity="0.45"/>
      </g>
      <path d="M168 340 C248 314 328 318 400 340 C472 318 552 314 632 340" stroke-opacity="0.5"/>
    </svg>`,
    fxParticleSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="0.95" stroke-linecap="round">
      <path d="M16 5 C22 11 23 19 16 27 C9 19 10 11 16 5 Z" fill="currentColor" fill-opacity="0.24"/>
      <path d="M16 9 L16 23" stroke-opacity="0.7"/>
    </svg>`,
    maskPatternSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="0.85" stroke-linecap="round">
      <circle cx="60" cy="60" r="46" stroke-dasharray="3 5" stroke-opacity="0.7"/>
      <path d="M60 14 C70 30 70 46 60 60 C50 46 50 30 60 14 Z" fill="currentColor" fill-opacity="0.06"/>
      <path d="M60 106 C70 90 70 74 60 60 C50 74 50 90 60 106 Z" fill="currentColor" fill-opacity="0.06"/>
      <path d="M14 60 C30 50 46 50 60 60 C46 70 30 70 14 60 Z" fill="currentColor" fill-opacity="0.06"/>
      <path d="M106 60 C90 50 74 50 60 60 C74 70 90 70 106 60 Z" fill="currentColor" fill-opacity="0.06"/>
      <circle cx="60" cy="60" r="14" stroke-opacity="0.8"/>
    </svg>`,
  },
];

export const DEFAULT_SEASON_SKIN: SeasonSkinConfig = SEASON_SKINS[0]!;

export function getSeasonSkinById(id: string | undefined): SeasonSkinConfig | undefined {
  if (!id) return undefined;
  return SEASON_SKINS.find((s) => s.id === id);
}

export function getSeasonSkinByCharacter(characterId: string | undefined): SeasonSkinConfig | undefined {
  if (!characterId) return undefined;
  return SEASON_SKINS.find((s) => s.characterId === characterId);
}

const activeSkinListeners = new Set<() => void>();
let cachedActiveSeasonSkinId: string | null = null;

export function loadActiveSeasonSkinId(): string {
  if (cachedActiveSeasonSkinId) return cachedActiveSeasonSkinId;
  if (typeof window === 'undefined') return DEFAULT_SEASON_SKIN.id;
  try {
    const raw = window.localStorage.getItem(DUNHUANG_ACTIVE_SKIN_KEY);
    if (raw && getSeasonSkinById(raw)) {
      cachedActiveSeasonSkinId = raw;
      return raw;
    }
  } catch {
    /* ignore storage errors */
  }
  cachedActiveSeasonSkinId = DEFAULT_SEASON_SKIN.id;
  return cachedActiveSeasonSkinId;
}

export function saveActiveSeasonSkinId(skinId: string): string {
  const valid = getSeasonSkinById(skinId) ? skinId : DEFAULT_SEASON_SKIN.id;
  cachedActiveSeasonSkinId = valid;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DUNHUANG_ACTIVE_SKIN_KEY, valid);
    } catch {
      /* ignore */
    }
  }
  for (const fn of activeSkinListeners) fn();
  return valid;
}

export function subscribeActiveSeasonSkin(fn: () => void): () => void {
  activeSkinListeners.add(fn);
  return () => activeSkinListeners.delete(fn);
}

/** 注入当前敦煌皮肤的 CSS 变量到指定元素（默认 document.documentElement） */
export function applyDunhuangSkinVars(
  skin: SeasonSkinConfig,
  target?: HTMLElement | null,
): void {
  const el = target ?? (typeof document !== 'undefined' ? document.documentElement : null);
  if (!el) return;
  el.style.setProperty('--skin-accent', skin.accentColor);
  el.style.setProperty('--skin-accent-rgb', hexToRgbTuple(skin.accentColor));
  el.style.setProperty('--dh-emblem-url', svgToColoredDataUri(skin.cardBackEmblemSvg, skin.accentColor));
  el.style.setProperty('--dh-table-el-url', svgToColoredDataUri(skin.tableElementSvg, skin.accentColor));
}
