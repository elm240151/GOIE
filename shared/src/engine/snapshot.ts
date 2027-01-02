import type { Card } from '../cards';
import type { AskKind, HeldGroup, StatusVfxType } from '../roles/types';
import type { Combo } from './combos';

/** 快照中的玩家状态元数据（表现层据此区分来源技能与专属特效） */
export interface PlayerStatusMeta {
  statusId: string;
  vfxType: StatusVfxType;
  label: string;
  title: string;
  sourceSkillName: string;
  roundsLeft?: number;
  pending?: boolean;
}

/** 快照中的信徒（莺酱）元信息 */
export interface BelieverMeta {
  ownerId: string;
  hostId: string;
  kind: 'native' | 'parasitic';
  minHand?: number;
}

export interface SnapshotPlayer {
  id: string;
  name: string;
  roleId: string;
  /** 手牌数；辛歼（神秘）对其他玩家为 -1（不可探查，客户端显示 ??） */
  handCount: number;
  /** 仅查看者本人的手牌（其他人 null） */
  hand: Card[] | null;
  connected: boolean;
  /** 已淘汰（座位保留但跳过） */
  eliminated: boolean;
  roleState: unknown;
  /** 通用次数校验器自动派生的技能剩余次数（仅声明了 SkillDef.limit 的技能） */
  skillRemaining?: Record<string, number | null>;
  /** 吐饼（R.F）：倒置成饼的张数（公开张数；牌面不可见、永久留桌） */
  pancakeCount: number;
  /** 尖叫（苗条）：扣置的张数（公开；牌面只对苗条自己可见） */
  heldCount: number;
  /** 尖叫（苗条）：扣置组明细（仅查看者本人可见，其他人 null） */
  held: HeldGroup[] | null;
  /** 尖叫（苗条）/ 传音（走读雪灾）：扣置组公开信息（每组类型 + 张数，所有人可见） */
  heldGroups: { kind: 'fanwen' | 'jianjiaoji' | 'zhuohen' | 'chuanyin'; count: number }[];
  /** 信徒（莺酱）：若该座位为召唤出的信徒，标明所属莺酱、宿主与类型 */
  believer?: BelieverMeta;
}

/** 快照中的询问元信息（完整载荷经 game:skill-ask 定向发给被问者） */
export interface PendingAskInfo {
  askId: string;
  playerId: string;
  kind: AskKind;
  prompt: string;
  timeoutMs: number;
  /** 同步投票（巨渊【暂信】）：这一问同时发给哪些人（还没投票的）；其他询问为空 */
  voters?: string[];
}

export interface GameSnapshot {
  phase: 'playing' | 'finished';
  /** 回合（轮）序号：每次新回合开始（含正常收轮、巨石夺权、约等收回起牌手）单调递增，供客户端严格同步清理上轮桌面记录 */
  roundSeq?: number;
  players: SnapshotPlayer[];
  deckCount: number;
  /** 弃牌堆张数（被压过的牌） */
  discardCount: number;
  /** 辛歼（神秘）：独立牌堆/弃牌堆张数——只对辛歼本人可见（其他人 null） */
  privateDeckCount: number | null;
  privateDiscardCount: number | null;
  /** 翻牌展示区（判定牌等公开牌，所有人可见；动作内须清空） */
  revealed: Card[];
  table: Combo | null;
  /** 桌面一手牌的归属者（含亢奋/再问归属改写；起牌前为 null；客户端宝贝预览门控用） */
  tableOwnerId: string | null;
  /** 上一手被压的牌型（端庄情况一接上一手、预览用；起牌时 null） */
  prevTable: Combo | null;
  /** 明置桌旁的边牌（再问补打等：随当前一手牌一起弃置，公开） */
  tableSide: Card[];
  /** 端庄（轴承）翻面：桌旁翻面牌 id（渲染为牌背） */
  tableSideHidden: number[];
  /** 弃牌暂存区（2026-10-06 用户规则）：本回合（轮）内公开弃置的牌（谁弃的、弃了什么全场可见——博弈信息），
   *  轮末随桌面牌一起进弃牌堆 */
  stagedDiscards: { playerId: string; cards: Card[] }[];
  /** 本回合已离开桌面的实体牌 id → 去向提示（澜直入弃牌堆/猜想替换/景仰交出、凌星静夜密贱、兰登伯爵范文、裸阳灼痕、大祖小祖贴牌等；客户端隐藏实体牌并仅留原牌文字提示） */
  tableRemovedCards?: Record<number, string>;
  /** 是否倒序（海棠洄游：出牌即切换，每轮恢复正序） */
  orderReversed: boolean;
  /** 答疑改点（修勾）：当前桌面一手牌的判定点数被改写（牌型不变）；null = 无改写 */
  tableRankNote: { rank: number } | null;
  /** 红楼梦（地坛）：被诅咒的玩家 id（含下一轮生效中；界面展示标记） */
  cursedPlayerIds: string[];
  /** 见习（陈正）：本回合罚站不得出牌的玩家 id（界面展示标记） */
  roundBannedIds: string[];
  /** 锁喉（南丁格尔）/ 滚出去（古董）：本回合仅不得出牌的玩家 id（不免疫技能；界面展示标记） */
  roundPlayOnlyBannedIds: string[];
  /** 滚出去（古董）：本回合失去所有技能的玩家 id（界面展示标记） */
  roundSkillsDisabledIds: string[];
  /** 迷雾（德育·常侍）：本回合公开展示的迷雾禁令牌（同花色/同点数禁出，王则全场禁出；轮末进弃牌堆） */
  fogCard: Card | null;
  /** 石巨（烟·雪灾）：各玩家身上的烟雾标记牌（明置，不计手牌，红+黑双色即淘汰） */
  smokeMarks: { playerId: string; cards: Card[] }[];
  /** 诱瑶（茕莜）：当前拥有「淑瑶」身份的玩家 id（无则 null） */
  shuYaoId: string | null;
  /** 温柔（组长）：本回合被标为「宝贝」的玩家 id（不得响应组长的出牌；界面展示标记） */
  babyIds: string[];
  /** 标宝贝者（组长本人）；宝贝响应桌面牌时与 tableOwnerId 同值即被拒 */
  babyOwnerId: string | null;
  /** 血压（硝烟）：受高血压保护的玩家 id（手牌 ≥8，其余人的技能不能对其生效；界面展示标记） */
  bpProtectedIds: string[];
  /** 石化（幻·乐山）：处于石化的玩家 id（被踢掉两轮，轮到他直接跳过；界面展示标记） */
  petrifiedIds: string[];
  /** 眠龙（修普诺斯）：处于睡眠的玩家 id（不能出牌/响应、不能被技能指定；界面展示标记） */
  asleepIds: string[];
  /** 眠龙（修普诺斯）：各玩家的睡眠之家（明置，全场可见；至多 6 张、不算手牌） */
  sleepHouses: { playerId: string; cards: Card[] }[];
  /** 星枢（嘟嘟可）：各玩家的星枢——张数公开，牌面只有本人可见（暗置区，含本人排序后的顺序） */
  starPivots: { playerId: string; count: number; cards: Card[] | null }[];
  /** 星枢（嘟嘟可）：已失去所有技能的玩家 id（星枢被摸空/翻空后） */
  skillsLostIds: string[];
  turnPlayerId: string | null;
  roundLeaderId: string;
  winnerId: string | null;
  /** 吐饼（R.F）：查看者本手吃过饼且不能过（只能打 2/炸弹；客户端禁用「过」并提示） */
  pancakeNoPass: boolean;
  /** 房导【传道】/【表彰】：当前场上的学员/荣誉学员列表 */
  directorStudents: { playerId: string; directorId: string; honorary: boolean }[];
  /** 房导【传道】/【表彰】：查看者此刻作为学员且有牌可响应，必须出牌（客户端禁用「过」） */
  directorMustPlay: boolean;
  /** 角色锁定技（苗条）：查看者此刻有能接的牌必须打出，不能跳过（客户端禁用「过」） */
  mustPlay?: boolean;
  /** 进步（兰登伯爵）：查看者手牌中被技能标记为「视作王」的牌 id */
  wildCardIds?: number[];
  /** 两面（屿昕）：查看者当前复制的老师技能列表 */
  copiedRoles?: { sourcePlayerId: string; roleId: string; roundsLeft: number }[];
  /** 必胜（屿昕）：查看者当前剩余【必胜】轮数 */
  biShengRounds?: number;
  /** 两面（屿昕）：当前被封锁技能的玩家 id 列表 */
  sealedSkillIds?: string[];
  /** 灼痕（裸阳）：各玩家的「灼」标记实体牌（明置，不算手牌） */
  zhuoMarks?: { playerId: string; cards: Card[] }[];
  /** 角色牌上的牌（按 zone 物理隔离，如 'da-zu'【阻滞】与 'xiao-zu'【阻止】互不干扰，明置公开、不计手牌、淘汰归回弃牌堆） */
  boardCards?: { playerId: string; zone: string; cards: Card[] }[];
  /** 德育（狄唙）：当前正置在他人面前的虚拟贴牌标记（实体牌仍留在狄唙手牌内，明置公开） */
  deYuMarks?: { ownerId: string; targetId: string; card: Card }[];
  /** 拙算（耿子）：查看者当前是否满足「全场最多（含并列）且本回合首次出牌」的斗地主规则激活态（服务端权威计算） */
  gengZiDdzActive?: boolean;
  /** 阴阳（老刘）：全局【阴阳】是否生效（花色坍缩为阳=红 / 阴=黑） */
  yinYangActive?: boolean;
  /** 怪气（老刘）：本回合截至目前已打出含阴阳属性牌的状态 */
  roundYinYang?: 'none' | 'pureYang' | 'pureYin' | 'mixed';
  /** 小花【鬼才】当前处于一次性约数/倍数响应武装中的玩家 id */
  guiCaiArmedId?: string | null;
  /** 神阿毛【AH！NO】单 J 全局出牌方向（1 = 顺时针，-1 = 逆时针，跨轮保持至再次打出单 J） */
  turnDirection?: 1 | -1;
  /** 神阿毛【AH！NO】当前桌面单王指定的花色（0=♠,1=♥,2=♣,3=♦；有新牌打出或收轮清除） */
  tableUnoSuit?: number | null;
  /** 神阿毛【AH！NO】当前回合是否已通过过牌摸过 1 张（摸完仍可继续出牌，再点过牌才真正结束回合） */
  unoDrawnThisTurn?: boolean;
  /** 神阿毛【AH！NO】当前桌面牌是否为起牌翻出的起始单牌且尚未询问过其他玩家 */
  unoStarterAwaitingOthers?: boolean;
  /** 神阿毛【勇者】已觉醒【乱战】的玩家 id 列表 */
  unoAwakenedIds?: string[];
  /** 炽白（裸阳）：查看者通过【炽白】永久获得的技能 key 列表 */
  grantedSkills?: string[];
  /** 脚滑男【务国】：当前拥有「国务卿」标记的玩家 id（无则 null） */
  secretaryId: string | null;
  /** 支枢【微面】：扣置或已翻开的暗牌（未翻开前仅本人可见牌面，他人仅见张数） */
  pivotHidden: { ownerId: string; count: number; cards: Card[] | null; revealed: boolean } | null;
  /** 纳什零世【记念】：全场失去技能剩余轮数（0 = 未封技） */
  globalSkillsDisabledRounds: number;
  /** 石化详情（含剩余轮数与来源技能名） */
  petrifiedDetails?: { playerId: string; roundsLeft: number; sourceSkillName: string }[];
  /** 诅咒/休学详情（区分地坛红楼梦与组长休学，含是否下轮生效中） */
  curseDetails?: { playerId: string; skillName: string; badgeLabel: string; pending: boolean }[];
  /** 仅禁出详情（区分锁喉/滚出去/黑肘/自禁来源） */
  playOnlyBanDetails?: { playerId: string; skillName: string; badgeLabel: string }[];
  /** 单轮失技详情（来源技能名） */
  roundSkillsDisabledDetails?: { playerId: string; skillName: string }[];
  /** 永久失技详情（来源技能名） */
  skillsLostDetails?: { playerId: string; skillName: string }[];
  /** 走读状态（走读柱/走读王/走读雪灾/走读无名等）：本回合是否走读中、剩余轮数、是否常驻、是否下轮待入走读 */
  zouduStates?: { playerId: string; active: boolean; roundsLeft: number; permanent: boolean; pending: boolean }[];
  /** 走读无名【只身】：查看者当前每次出牌最少总张数限制（如拥有「独」标记时为 2） */
  minPlayCards?: number;
  /** 抽你响应限制：当前桌面牌仅限该玩家响应 */
  tableResponderRestrict?: string | null;
  scoreDeltas: Record<string, number> | null;
  /** 跨局累计分 */
  totals: Record<string, number>;
  /** 待处理的技能询问（可能为 null） */
  pendingAsk: PendingAskInfo | null;
}
