// 全角色元信息（阵营 / 性别 / 同源衍生关系）：单点真相，便于后续扩充与分组。
export type RoleFaction = 'top8' | 'teachers' | 'stars';
export type RoleGender = 'male' | 'female' | 'none' | 'custom';

export interface RoleMeta {
  /** 阵营：top8 = 前八席，teachers = 教谕院，stars = 群星署 */
  faction: RoleFaction;
  /** 性别：male = 男，female = 女，none = 无，custom = 自定（衍生形态自动继承同源本体性别） */
  gender: RoleGender;
  /** 若为衍生形态，指向其同源本体角色 id（选角台内折叠在本体的形态切换栏中） */
  originRoleId?: string;
}

export const ROLE_META: Record<string, RoleMeta> = {
  // ── 前八席（8） ──
  skywalker: { faction: 'top8', gender: 'male' },
  'elm-yao': { faction: 'top8', gender: 'male' },
  unhumanity: { faction: 'top8', gender: 'male' },
  flashpoint: { faction: 'top8', gender: 'male' },
  'yy-xue': { faction: 'top8', gender: 'male' },
  'cs-champion': { faction: 'top8', gender: 'male' },
  patrick: { faction: 'top8', gender: 'male' },
  zecheng: { faction: 'top8', gender: 'male' },

  // ── 教谕院（28） ──
  princess: { faction: 'teachers', gender: 'female' },
  queen: { faction: 'teachers', gender: 'female' },
  juyuan: { faction: 'teachers', gender: 'female' },
  'xiang-rui': { faction: 'teachers', gender: 'female' },
  leshan: { faction: 'teachers', gender: 'male' },
  antique: { faction: 'teachers', gender: 'female' },
  'bao-guo': { faction: 'teachers', gender: 'male' },
  captain: { faction: 'teachers', gender: 'male' },
  doggie: { faction: 'teachers', gender: 'female' },
  'duo-ge': { faction: 'teachers', gender: 'female' },
  fishy: { faction: 'teachers', gender: 'female' },
  'guo-tt': { faction: 'teachers', gender: 'female' },
  'king-nan': { faction: 'teachers', gender: 'female' },
  'miao-tiao': { faction: 'teachers', gender: 'female' },
  'sha-sha': { faction: 'teachers', gender: 'female' },
  unknown: { faction: 'teachers', gender: 'none' },
  'xiao-yan': { faction: 'teachers', gender: 'male' },
  'zu-zhang': { faction: 'teachers', gender: 'female' },
  qiong: { faction: 'teachers', gender: 'female' },
  yuxin: { faction: 'teachers', gender: 'female' },
  'ying-jiang': { faction: 'teachers', gender: 'female' },
  'zhong-ge': { faction: 'teachers', gender: 'male' },
  'ji-ji': { faction: 'teachers', gender: 'male' },
  'da-zu': { faction: 'teachers', gender: 'male' },
  'xiao-zu': { faction: 'teachers', gender: 'male' },
  xiao: { faction: 'teachers', gender: 'female' },
  'lao-liu': { faction: 'teachers', gender: 'male' },
  'geng-zi': { faction: 'teachers', gender: 'female' },

  // ── 群星署（20） ──
  starjolt: { faction: 'stars', gender: 'male' },
  sleepyhead: { faction: 'stars', gender: 'male' },
  'ms-qiu': { faction: 'stars', gender: 'female' },
  aesh: { faction: 'stars', gender: 'female' },
  amo: { faction: 'stars', gender: 'female' },
  button: { faction: 'stars', gender: 'female' },
  lam: { faction: 'stars', gender: 'female' },
  pivot: { faction: 'stars', gender: 'female' },
  rf: { faction: 'stars', gender: 'male' },
  su: { faction: 'stars', gender: 'female' },
  toto: { faction: 'stars', gender: 'male' },
  'xin-jian': { faction: 'stars', gender: 'female' },
  yicheng: { faction: 'stars', gender: 'male' },
  dreamer: { faction: 'stars', gender: 'male' },
  'qm-hou': { faction: 'stars', gender: 'male' },
  'xiao-hua': { faction: 'stars', gender: 'male' },
  'jiu-jiu': { faction: 'stars', gender: 'female' },
  'shen-nv': { faction: 'stars', gender: 'custom' },
  'di-di': { faction: 'stars', gender: 'male' },
  tiger: { faction: 'stars', gender: 'male' },

  // ── 衍生形态（24，继承同源本体阵营与性别） ──
  'false-skywalker': { faction: 'top8', gender: 'male', originRoleId: 'skywalker' },
  'smoke-skywalker': { faction: 'top8', gender: 'male', originRoleId: 'skywalker' },
  'elmy': { faction: 'top8', gender: 'male', originRoleId: 'elm-yao' },
  elmyyy: { faction: 'top8', gender: 'male', originRoleId: 'elm-yao' },
  'zoudu-elm-yao': { faction: 'top8', gender: 'male', originRoleId: 'elm-yao' },
  director: { faction: 'top8', gender: 'male', originRoleId: 'unhumanity' },
  'mou-unhumanity': { faction: 'top8', gender: 'male', originRoleId: 'unhumanity' },
  'mou-flashpoint': { faction: 'top8', gender: 'male', originRoleId: 'flashpoint' },
  'shadow-envoy': { faction: 'top8', gender: 'male', originRoleId: 'flashpoint' },
  'smoke-yy-xue': { faction: 'top8', gender: 'male', originRoleId: 'yy-xue' },
  'mou-yy-xue': { faction: 'top8', gender: 'male', originRoleId: 'yy-xue' },
  'zoudu-yy-xue': { faction: 'top8', gender: 'male', originRoleId: 'yy-xue' },
  'mou-cs-champion': { faction: 'top8', gender: 'male', originRoleId: 'cs-champion' },
  'mou-patrick': { faction: 'top8', gender: 'male', originRoleId: 'patrick' },
  'zoudu-patrick': { faction: 'top8', gender: 'male', originRoleId: 'patrick' },
  dukko: { faction: 'top8', gender: 'male', originRoleId: 'zecheng' },
  'nash-zero': { faction: 'top8', gender: 'male', originRoleId: 'zecheng' },
  nash: { faction: 'top8', gender: 'male', originRoleId: 'zecheng' },
  'zoudu-zecheng': { faction: 'top8', gender: 'male', originRoleId: 'zecheng' },
  'jing-zai': { faction: 'teachers', gender: 'female', originRoleId: 'princess' },
  conquer: { faction: 'teachers', gender: 'male', originRoleId: 'leshan' },
  man: { faction: 'stars', gender: 'male', originRoleId: 'rf' },
  'gang-dan': { faction: 'stars', gender: 'male', originRoleId: 'rf' },
  'mou-xiao-hua': { faction: 'stars', gender: 'male', originRoleId: 'xiao-hua' },
};

/** 查询角色所属的同源本体 id（衍生物返回其 originRoleId，本体返回自身 id） */
export function getRoleOriginId(roleId: string): string {
  return ROLE_META[roleId]?.originRoleId ?? roleId;
}

/** 查询角色元信息（含自动从同源本体继承阵营与性别的兜底） */
export function getRoleMeta(roleId: string): RoleMeta {
  const m = ROLE_META[roleId];
  if (!m) return { faction: 'stars', gender: 'none' };
  if (m.originRoleId && ROLE_META[m.originRoleId]) {
    const origin = ROLE_META[m.originRoleId]!;
    return { faction: origin.faction, gender: origin.gender, originRoleId: m.originRoleId };
  }
  return m;
}
