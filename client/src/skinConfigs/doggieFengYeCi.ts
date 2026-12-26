// 修勾（Doggie）「无双限定」双形态皮肤《枫夜辞》集中数据配置。
// 所有美术资源路径、双形态主题色、粒子与转场参数统一维护于此；
// 后续美术立绘/海报/遮罩图就位后，直接按约定文件名放入 client/public/assets/skins/doggie_fengyeci/ 即可自动生效。

export type FengYeCiForm = 'A' | 'B';

export interface FengYeCiFormConfig {
  id: FengYeCiForm;
  name: string;
  label: string;
  tableId: 'feng-ye-ci-a' | 'feng-ye-ci-b';
  primaryColor: string;
  accentColor: string;
  coreColor: string;
  tableImage: string;
  posterImage: string;
  maskImage: string;
  portraitImage: string;
  particleType: 'star-rain' | 'frosted-maple';
  transitionType: 'star-curtain' | 'autumn-wind';
}

export const FENG_YE_CI_SKIN_ID = 'feng-ye-ci';
export const FENG_YE_CI_ROLE_ID = 'doggie';
export const FENG_YE_CI_SERIAL_STORAGE_KEY = 'gdys.skin.fengyeci.serial.v1';
export const FENG_YE_CI_DEFAULT_SERIAL = 'No.001';

export const FENG_YE_CI_CONFIG = {
  id: FENG_YE_CI_SKIN_ID,
  roleId: FENG_YE_CI_ROLE_ID,
  name: '枫夜辞',
  roleName: '修勾',
  tier: '无双限定',
  tierTone: 'wushuang' as const,
  autoCycleMs: 7000,
  transitionMs: 720,
  manualCooldownMs: 5000,
  entranceBannerMs: 1550,
  bannerBustImage: '/assets/skins/doggie_fengyeci/portrait-a.png',
  forms: {
    A: {
      id: 'A',
      name: '幽夜微光',
      label: '形态 A · 幽夜微光',
      tableId: 'feng-ye-ci-a',
      primaryColor: '#4ea8de',
      accentColor: '#d9f2ff',
      coreColor: '#ffffff',
      tableImage: '/assets/skins/doggie_fengyeci/table-a.jpg',
      posterImage: '/assets/skins/doggie_fengyeci/portrait-a.png',
      maskImage: '/assets/skins/doggie_fengyeci/mask-a.png',
      portraitImage: '/assets/skins/doggie_fengyeci/portrait-a.png',
      particleType: 'star-rain',
      transitionType: 'star-curtain',
    },
    B: {
      id: 'B',
      name: '晚枫秋霜',
      label: '形态 B · 晚枫秋霜',
      tableId: 'feng-ye-ci-b',
      primaryColor: '#c42c34',
      accentColor: '#e9c46a',
      coreColor: '#fff4e0',
      tableImage: '/assets/skins/doggie_fengyeci/table-b.jpg?v=4',
      posterImage: '/assets/skins/doggie_fengyeci/portrait-b.png',
      maskImage: '/assets/skins/doggie_fengyeci/mask-b.png',
      portraitImage: '/assets/skins/doggie_fengyeci/portrait-b.png',
      particleType: 'frosted-maple',
      transitionType: 'autumn-wind',
    },
  } satisfies Record<FengYeCiForm, FengYeCiFormConfig>,
  triggerRules: {
    /** 局内开局默认形态 */
    initialForm: 'A' as FengYeCiForm,
    /** 每次发动【狂吠】交替切换形态 A <-> B */
    kuangFeiTogglesForm: true,
    /** 发动【答疑】保持当前形态并触发对应形态光效 */
    daYiKeepsForm: true,
  },
} as const;

export function isFengYeCiSkin(roleId: string | undefined, skinId: string | undefined): boolean {
  return roleId === FENG_YE_CI_ROLE_ID && skinId === FENG_YE_CI_SKIN_ID;
}

export function sanitizeWushuangSerial(raw: unknown): string {
  if (typeof raw !== 'string') return FENG_YE_CI_DEFAULT_SERIAL;
  const clean = raw.trim().replace(/[^A-Za-z0-9.#_-]/g, '').slice(0, 12);
  return clean || FENG_YE_CI_DEFAULT_SERIAL;
}

const serialListeners = new Set<() => void>();

export function loadWushuangSerial(): string {
  if (typeof window === 'undefined') return FENG_YE_CI_DEFAULT_SERIAL;
  try {
    return sanitizeWushuangSerial(window.localStorage.getItem(FENG_YE_CI_SERIAL_STORAGE_KEY));
  } catch {
    return FENG_YE_CI_DEFAULT_SERIAL;
  }
}

export function saveWushuangSerial(raw: string): string {
  const clean = sanitizeWushuangSerial(raw);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(FENG_YE_CI_SERIAL_STORAGE_KEY, clean);
    } catch {
      /* 忽略隐私模式限制 */
    }
  }
  for (const fn of serialListeners) fn();
  return clean;
}

export function subscribeWushuangSerial(fn: () => void): () => void {
  serialListeners.add(fn);
  return () => serialListeners.delete(fn);
}
