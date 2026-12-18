// 全站皮肤/装扮槽位注册表与持久化（纯客户端，零规则侵入）。
import { useSyncExternalStore } from 'react';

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
    desc: '晨曦暖金桌布，缀以旭日与飞莺暗纹',
    preview:
      'radial-gradient(58% 58% at 50% 28%, rgba(255, 245, 200, 0.9) 0%, transparent 68%), linear-gradient(160deg, #f7e1a0 0%, #dfba64 55%, #c59535 100%)',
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
    desc: '鎏金旭日飞莺牌背，典雅温润',
    preview:
      'radial-gradient(55% 55% at 50% 30%, rgba(255, 241, 184, 0.55) 0%, transparent 66%), linear-gradient(155deg, #dfae4c 0%, #b67f20 55%, #7e5210 100%)',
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

  // ── 头像框（预留槽位） ──
  {
    id: 'default',
    slot: 'avatarFrame',
    name: '默认柔边',
    desc: '通透白描边与轻阴影',
    preview: 'linear-gradient(135deg, #ffffff 0%, #dce4f5 100%)',
  },
];

export interface RoleSkinDef {
  id: string;
  roleId: string;
  roleName: string;
  name: string;
  desc: string;
  preview: string;
  /** 皮肤品质标识（如 'FMVP'） */
  tier?: string;
  /** 装备该皮肤且本人使用该角色进入对局时，临时覆写的牌桌与牌背 */
  table?: string;
  cardBack?: string;
}

export const ROLE_SKIN_REGISTRY: readonly RoleSkinDef[] = [
  {
    id: 'qiyang-xilu',
    roleId: 'ying-jiang',
    roleName: '莺酱',
    name: '启阳晞露',
    tier: 'FMVP',
    desc: '晨曦破晓、朝露鎏金。选用莺酱出战时自动切换金色桌布与牌背。',
    preview:
      'radial-gradient(60% 60% at 28% 24%, #fff3c4 0%, rgba(255, 224, 130, 0.35) 55%, transparent 72%), linear-gradient(145deg, #e7be62 0%, #c68f2c 55%, #8f5f14 100%)',
    table: 'qiyang-xilu',
    cardBack: 'qiyang-xilu',
  },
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
}

let activeOverrides: SkinOverrides | null = null;

export function listSkinsBySlot(slot: SkinSlot): SkinDef[] {
  return SKIN_REGISTRY.filter((s) => s.slot === slot);
}

function isValidSkinId(slot: SkinSlot, id: unknown): id is string {
  return typeof id === 'string' && SKIN_REGISTRY.some((s) => s.slot === slot && s.id === id);
}

function sanitizeLoadout(raw: Partial<SkinLoadout> | null | undefined): SkinLoadout {
  const roleSkins: Record<string, string> = {};
  if (raw?.roleSkins && typeof raw.roleSkins === 'object') {
    for (const [k, v] of Object.entries(raw.roleSkins)) {
      if (typeof v === 'string' && v.trim()) roleSkins[k] = v.trim();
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
    root.dataset.cardface = active.cardFace;
    root.dataset.avatarFrame = active.avatarFrame;

    const themeDef = SKIN_REGISTRY.find((s) => s.slot === 'theme' && s.id === active.theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && themeDef?.themeColor) {
      meta.setAttribute('content', themeDef.themeColor);
    }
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

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSkins(): SkinLoadout {
  return useSyncExternalStore(subscribe, loadSkins, () => DEFAULT_SKIN_LOADOUT);
}
