// 纯 BP 模拟器 / 线下辅助器角色池（来自 角色大全.xlsx，含尚未上线引擎的新角色）
// 与引擎角色重名（或别名）的条目直接沿用引擎 roleId，以便 BP 战绩与线上统计打通。
import rawPool from '../../bp-characters.json';

export type BpFaction = 'top8' | 'teachers' | 'stars' | 'unknown' | 'groups';

export interface BpCharacter {
  /** 引擎 roleId（已上线角色）或 bp:<角色名>（未上线新角色） */
  id: string;
  /** 角色大全里的显示名 */
  name: string;
  /** 已上线角色在引擎中的正式名（可能带席次前缀） */
  engineName?: string;
  faction: BpFaction;
  gender: string;
  /** 同源系列 id（同一行“本体 + 衍生物”共享） */
  seriesId: string;
  /** 同源本体名（用于界面展示） */
  seriesName: string;
  /** 本局该系列最多能被选几次：前八席 2 次，其余 1 次 */
  seriesLimit: number;
  /** 是否已有正式对局引擎实现 */
  engine: boolean;
}

export interface BpFactionDef {
  id: BpFaction;
  label: string;
}

interface RawPool {
  version: number;
  source: string;
  factions: BpFactionDef[];
  characters: BpCharacter[];
}

const pool = rawPool as unknown as RawPool;

export const BP_POOL_SOURCE: string = pool.source;

export const BP_FACTION_LABEL: Record<BpFaction, string> = {
  top8: '前八席',
  teachers: '教谕院',
  stars: '群星署',
  unknown: '无阵营',
  groups: '群星群像',
};

export const BP_FACTIONS: readonly BpFactionDef[] = pool.factions.map((f) => ({
  id: f.id,
  label: BP_FACTION_LABEL[f.id] ?? f.label,
}));

/** 阵营代码 → 中文名（未知代码原样返回） */
export function bpFactionLabel(faction: string): string {
  if (faction in BP_FACTION_LABEL) return BP_FACTION_LABEL[faction as BpFaction];
  return faction || '—';
}

export const BP_CHARACTERS: readonly BpCharacter[] = pool.characters;

const byId = new Map<string, BpCharacter>();
for (const c of BP_CHARACTERS) byId.set(c.id, c);

export function getBpCharacter(id: string): BpCharacter | undefined {
  return byId.get(id);
}

export function listBpCharacters(): readonly BpCharacter[] {
  return BP_CHARACTERS;
}
