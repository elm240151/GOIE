// Supabase 云端战绩入库与 BP/胜率统计聚合；未配置环境变量时自动降级跳过，不影响正常游玩。
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  aggregateBpRoomStandings,
  getRole,
  getRoleMeta,
  roundHalf,
  type BpRoomReport,
  type MatchMode,
  type PlayerRankStat,
  type RecentMatchBan,
  type RecentMatchPlayer,
  type RecentMatchReport,
  type RoleBpStat,
  type SessionRecord,
  type StatsModeFilter,
  type StatsSummaryAck,
} from '@gdys/shared';

export interface MatchBanInput {
  roleId: string;
  roleName: string;
  bannedByPlayerId: string | null;
  bannedByName: string;
  bannedByFaction: string;
  banOrder: number;
}

export interface MatchPlayerInput {
  playerId: string;
  playerName: string;
  roleId: string;
  roleName: string;
  faction: string;
  pickOrder: number | null;
  isWinner: boolean;
  scoreDelta: number;
  baseScore?: number;
  tributeCount?: number;
  tributeScore?: number;
  remainingCards: number;
  isEliminated: boolean;
}

export interface MatchAnalyticsInput {
  roomCode: string;
  bpRoomId?: string | null;
  gameNo?: number | null;
  mode: MatchMode;
  durationSeconds: number;
  totalRounds: number;
  winnerPlayerId: string | null;
  winnerName: string | null;
  winnerRoleId: string | null;
  winnerRoleName: string | null;
  winnerFaction: string | null;
  /** 纯 BP 模式的手动备注（可选） */
  note?: string | null;
  players: MatchPlayerInput[];
  bans: MatchBanInput[];
}

export interface StatsViewerFilter {
  playerId: string;
  isAdmin: boolean;
}

export interface AnalyticsStore {
  readonly enabled: boolean;
  recordMatch(input: MatchAnalyticsInput): Promise<void>;
  getSummary(mode: StatsModeFilter, viewer?: StatsViewerFilter): Promise<StatsSummaryAck>;
  deleteMatches?(ids: string[]): Promise<number>;
  deleteBpRoom?(bpRoomId: string): Promise<number>;
}

/** 按查看者权限过滤战绩行：普通玩家只看包含自己 player_id 的对局，管理员看全服 */
export function filterMatchRowsForViewer(
  matches: RawMatchRow[],
  viewer?: StatsViewerFilter,
): RawMatchRow[] {
  if (!viewer || viewer.isAdmin) return matches;
  const pid = viewer.playerId;
  return matches.filter((m) => m.players.some((p) => p.playerId === pid));
}

export interface RawMatchRow {
  id: string;
  room_code: string;
  bp_room_id?: string | null;
  game_no?: number | null;
  mode: MatchMode;
  duration_seconds: number;
  total_rounds: number;
  winner_name: string | null;
  winner_role_name: string | null;
  note?: string | null;
  created_at: string;
  players: RecentMatchPlayer[];
  bans: RecentMatchBan[];
}

function roundPct(num: number, den: number): number {
  if (den <= 0) return 0;
  return Math.round((num / den) * 1000) / 10;
}

function roleDisplayName(roleId: string): string {
  if (!roleId) return '白板';
  return getRole(roleId)?.name ?? roleId;
}

function roleFactionOf(roleId: string): string {
  if (!roleId) return 'unknown';
  return getRoleMeta(roleId).faction;
}

/** 从标准化对局明细聚合角色 BP/胜率榜、玩家胜率榜与近期战报 */
export function computeAnalyticsFromRecords(
  matches: RawMatchRow[],
  modeFilter: StatsModeFilter,
  source: 'supabase' | 'local',
): StatsSummaryAck {
  const allMatchModeMatches = matches.filter((m) => m.mode === 'match');
  const allBpModeMatches = matches.filter((m) => m.mode === 'bp');
  const matchModeTotal = allMatchModeMatches.length;
  const bpModeTotal = allBpModeMatches.length;
  const bpCapableMatches = matches.filter((m) => m.mode === 'match' || m.mode === 'bp');
  const scoped =
    modeFilter === 'match' ? allMatchModeMatches : modeFilter === 'bp' ? allBpModeMatches : matches;
  // Ban / 出场率统计的范围：比赛模式 + 纯 BP 模式（按视图筛选）
  const bpScope =
    modeFilter === 'match' ? allMatchModeMatches : modeFilter === 'bp' ? allBpModeMatches : bpCapableMatches;
  const bpScopeTotal = bpScope.length;

  const roleMap = new Map<
    string,
    {
      roleId: string;
      roleName: string;
      faction: string;
      picks: number;
      wins: number;
      matchPicks: number;
      matchWins: number;
      /** 在比赛模式 + 纯 BP 模式里的出场次数（BP 参与率分子） */
      bpPicks: number;
      banCount: number;
      bannedMatchIds: Set<string>;
    }
  >();

  const ensureRole = (roleId: string, roleName?: string, faction?: string) => {
    const id = roleId || 'blank';
    let cur = roleMap.get(id);
    if (!cur) {
      cur = {
        roleId: id,
        roleName: roleName || roleDisplayName(roleId),
        faction: faction || roleFactionOf(roleId),
        picks: 0,
        wins: 0,
        matchPicks: 0,
        matchWins: 0,
        bpPicks: 0,
        banCount: 0,
        bannedMatchIds: new Set<string>(),
      };
      roleMap.set(id, cur);
    }
    return cur;
  };

  const playerMap = new Map<
    string,
    {
      playerName: string;
      totalGames: number;
      wins: number;
      totalScore: number;
      roleCounts: Map<string, { roleName: string; count: number }>;
    }
  >();

  for (const m of scoped) {
    for (const p of m.players) {
      const r = ensureRole(p.roleId, p.roleName, p.faction);
      r.picks++;
      if (p.isWinner) r.wins++;
      if (m.mode === 'match') {
        r.matchPicks++;
        if (p.isWinner) r.matchWins++;
      }
      if (m.mode === 'match' || m.mode === 'bp') r.bpPicks++;

      const pname = p.playerName || '匿名玩家';
      let ps = playerMap.get(pname);
      if (!ps) {
        ps = {
          playerName: pname,
          totalGames: 0,
          wins: 0,
          totalScore: 0,
          roleCounts: new Map(),
        };
        playerMap.set(pname, ps);
      }
      ps.totalGames++;
      if (p.isWinner) ps.wins++;
      ps.totalScore = roundHalf(ps.totalScore + p.scoreDelta);
      const rc = ps.roleCounts.get(p.roleId || 'blank');
      if (rc) rc.count++;
      else ps.roleCounts.set(p.roleId || 'blank', { roleName: p.roleName || roleDisplayName(p.roleId), count: 1 });
    }
  }

  // Ban 统计统计比赛模式 + 纯 BP 模式下的 Ban 位数据（方便在全部/比赛/纯BP 各视图下查看 BP 热度）
  for (const m of bpScope) {
    for (const b of m.bans) {
      const r = ensureRole(b.roleId, b.roleName, roleFactionOf(b.roleId));
      r.banCount++;
      r.bannedMatchIds.add(m.id);
    }
  }

  const roles: RoleBpStat[] = [...roleMap.values()]
    .map((r) => ({
      roleId: r.roleId,
      roleName: r.roleName,
      faction: r.faction,
      picks: r.picks,
      wins: r.wins,
      winRatePct: roundPct(r.wins, r.picks),
      matchPicks: r.matchPicks,
      matchWins: r.matchWins,
      banCount: r.banCount,
      banRatePct: roundPct(r.bannedMatchIds.size, bpScopeTotal),
      bpPresencePct: roundPct(r.bpPicks + r.bannedMatchIds.size, bpScopeTotal),
    }))
    .sort((a, b) => b.picks - a.picks || b.winRatePct - a.winRatePct || b.banCount - a.banCount);

  const players: PlayerRankStat[] = [...playerMap.values()]
    .map((p) => {
      let favId = '';
      let favName = '—';
      let favCount = -1;
      for (const [rid, info] of p.roleCounts) {
        if (info.count > favCount) {
          favCount = info.count;
          favId = rid;
          favName = info.roleName;
        }
      }
      return {
        playerName: p.playerName,
        totalGames: p.totalGames,
        wins: p.wins,
        winRatePct: roundPct(p.wins, p.totalGames),
        totalScore: p.totalScore,
        favoriteRoleId: favId,
        favoriteRoleName: favName,
      };
    })
    .sort((a, b) => b.wins - a.wins || b.winRatePct - a.winRatePct || b.totalScore - a.totalScore);

  const recentMatches: RecentMatchReport[] = [...scoped]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 300)
    .map((m) => ({
      id: m.id,
      roomCode: m.room_code,
      bpRoomId: m.bp_room_id ?? null,
      gameNo: m.game_no ?? null,
      mode: m.mode,
      durationSeconds: m.duration_seconds,
      totalRounds: m.total_rounds,
      winnerName: m.winner_name,
      winnerRoleName: m.winner_role_name,
      note: m.note ?? null,
      createdAt: m.created_at,
      players: m.players,
      bans: [...m.bans].sort((a, b) => a.banOrder - b.banOrder),
    }));

  // 按纯 BP 房间聚合整场多局战报
  const bpRoomGroups = new Map<string, RecentMatchReport[]>();
  for (const m of allBpModeMatches) {
    const key = (m.bp_room_id ?? '').trim() || m.room_code;
    if (!key) continue;
    const list = bpRoomGroups.get(key) ?? [];
    list.push({
      id: m.id,
      roomCode: m.room_code,
      bpRoomId: key,
      gameNo: m.game_no ?? null,
      mode: m.mode,
      durationSeconds: m.duration_seconds,
      totalRounds: m.total_rounds,
      winnerName: m.winner_name,
      winnerRoleName: m.winner_role_name,
      note: m.note ?? null,
      createdAt: m.created_at,
      players: m.players,
      bans: [...m.bans].sort((a, b) => a.banOrder - b.banOrder),
    });
    bpRoomGroups.set(key, list);
  }
  const bpRooms: BpRoomReport[] = [...bpRoomGroups.entries()]
    .map(([bpRoomId, list]) => {
      const sortedGames = [...list].sort(
        (a, b) => (a.gameNo ?? 0) - (b.gameNo ?? 0) || a.createdAt.localeCompare(b.createdAt),
      );
      return {
        bpRoomId,
        totalGames: sortedGames.length,
        startedAt: sortedGames[0]?.createdAt ?? '',
        updatedAt: sortedGames[sortedGames.length - 1]?.createdAt ?? '',
        standings: aggregateBpRoomStandings(sortedGames),
        games: sortedGames,
      };
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return {
    source,
    mode: modeFilter,
    totalMatches: scoped.length,
    matchModeTotal,
    bpModeTotal,
    roles,
    players,
    recentMatches,
    bpRooms,
  };
}

/** 把本地 sessions.json 展开成标准战绩行（供降级聚合 / 与纯 BP 本地战绩合并） */
export function buildSessionMatchRows(sessions: SessionRecord[]): RawMatchRow[] {
  const rows: RawMatchRow[] = [];
  for (const s of sessions) {
    for (const r of s.rounds) {
      if (!r.winnerId) continue;
      const winPlayer = r.players.find((p) => p.id === r.winnerId);
      rows.push({
        id: `${s.id}#${r.round}`,
        room_code: s.roomCode,
        mode: s.mode,
        duration_seconds: 0,
        total_rounds: 1,
        winner_name: winPlayer?.name ?? null,
        winner_role_name: winPlayer ? roleDisplayName(winPlayer.roleId) : null,
        created_at: r.endedAt,
        players: r.players.map((p, idx) => ({
          playerId: p.accountId ?? p.id,
          playerName: p.name,
          roleId: p.roleId,
          roleName: roleDisplayName(p.roleId),
          faction: roleFactionOf(p.roleId),
          pickOrder: s.mode === 'match' ? idx + 1 : null,
          isWinner: p.id === r.winnerId,
          scoreDelta: p.score,
          remainingCards: 0,
        })),
        bans: (r.bannedRoleIds ?? []).map((rid, idx) => ({
          roleId: rid,
          roleName: roleDisplayName(rid),
          bannedByName: '—',
          bannedByFaction: 'unknown',
          banOrder: idx + 1,
        })),
      });
    }
  }
  return rows;
}

/** 未配置 Supabase 时从本地 sessions.json 降级聚合统计 */
export function computeAnalyticsFromSessions(
  sessions: SessionRecord[],
  modeFilter: StatsModeFilter,
): StatsSummaryAck {
  return computeAnalyticsFromRecords(buildSessionMatchRows(sessions), modeFilter, 'local');
}

export class SupabaseAnalyticsStore implements AnalyticsStore {
  readonly enabled: boolean;
  private readonly client: SupabaseClient | null;

  constructor(opts: { url?: string; serviceRoleKey?: string; client?: SupabaseClient } = {}) {
    if (opts.client) {
      this.client = opts.client;
      this.enabled = true;
      return;
    }
    const url = (opts.url ?? process.env.SUPABASE_URL ?? '').trim();
    const key = (opts.serviceRoleKey ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
    if (!url || !key) {
      this.client = null;
      this.enabled = false;
      return;
    }
    this.client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    this.enabled = true;
  }

  async recordMatch(input: MatchAnalyticsInput): Promise<void> {
    if (!this.client) return;
    try {
      const baseRow = {
        room_code: input.roomCode,
        mode: input.mode,
        duration_seconds: Math.max(0, Math.round(input.durationSeconds)),
        total_rounds: Math.max(1, Math.round(input.totalRounds)),
        winner_player_id: input.winnerPlayerId,
        winner_name: input.winnerName,
        winner_role_id: input.winnerRoleId,
        winner_role_name: input.winnerRoleName,
        winner_faction: input.winnerFaction,
      };
      const note = (input.note ?? '').trim();
      const bpRoomId = (input.bpRoomId ?? '').trim();
      const gameNo = input.gameNo ?? null;
      let insertRow: Record<string, unknown> = {
        ...baseRow,
        ...(note ? { note } : {}),
        ...(bpRoomId ? { bp_room_id: bpRoomId } : {}),
        ...(gameNo != null ? { game_no: gameNo } : {}),
      };
      let { data: matchRow, error: matchErr } = await this.client
        .from('matches')
        .insert(insertRow)
        .select('id')
        .single();
      // 旧库还没执行 schema 升级（缺 note/bp_room_id/game_no 列）时，退回基础列再写一次，保证战绩不丢
      if (matchErr && /note|bp_room_id|game_no|column/i.test(matchErr.message ?? '')) {
        insertRow = baseRow;
        ({ data: matchRow, error: matchErr } = await this.client
          .from('matches')
          .insert(insertRow)
          .select('id')
          .single());
      }

      if (matchErr || !matchRow?.id) {
        console.error('[Supabase] matches 写入失败:', matchErr?.message ?? 'missing id');
        return;
      }
      const matchId = String(matchRow.id);

      if (input.players.length > 0) {
        const fullPlayers = input.players.map((p) => ({
          match_id: matchId,
          player_id: p.playerId,
          player_name: p.playerName,
          role_id: p.roleId,
          role_name: p.roleName,
          faction: p.faction,
          pick_order: p.pickOrder,
          is_winner: p.isWinner,
          score_delta: p.scoreDelta,
          base_score: p.baseScore ?? p.scoreDelta,
          tribute_count: p.tributeCount ?? 0,
          tribute_score: p.tributeScore ?? 0,
          remaining_cards: p.remainingCards,
          is_eliminated: p.isEliminated,
        }));
        let { error: playersErr } = await this.client.from('match_players').insert(fullPlayers);
        // 旧库还没升级致敬列或 score_delta 仍为 integer 时，降级为兼容写入
        if (playersErr && /base_score|tribute|column|integer|numeric/i.test(playersErr.message ?? '')) {
          const fallbackPlayers = input.players.map((p) => ({
            match_id: matchId,
            player_id: p.playerId,
            player_name: p.playerName,
            role_id: p.roleId,
            role_name: p.roleName,
            faction: p.faction,
            pick_order: p.pickOrder,
            is_winner: p.isWinner,
            score_delta: Math.round(p.scoreDelta),
            remaining_cards: p.remainingCards,
            is_eliminated: p.isEliminated,
          }));
          ({ error: playersErr } = await this.client.from('match_players').insert(fallbackPlayers));
        }
        if (playersErr) console.error('[Supabase] match_players 写入失败:', playersErr.message);
      }

      if (input.bans.length > 0) {
        const { error: bansErr } = await this.client.from('match_bans').insert(
          input.bans.map((b) => ({
            match_id: matchId,
            role_id: b.roleId,
            role_name: b.roleName,
            banned_by_player_id: b.bannedByPlayerId,
            banned_by_name: b.bannedByName,
            banned_by_faction: b.bannedByFaction,
            ban_order: b.banOrder,
          })),
        );
        if (bansErr) console.error('[Supabase] match_bans 写入失败:', bansErr.message);
      }
    } catch (e) {
      console.error('[Supabase] recordMatch 异常:', e);
    }
  }

  async getSummary(mode: StatsModeFilter, viewer?: StatsViewerFilter): Promise<StatsSummaryAck> {
    if (!this.client) {
      return computeAnalyticsFromRecords([], mode, 'local');
    }
    // 权限隔离：普通玩家先从 match_players 筛出包含自己 player_id 的 match_id 集合
    let allowedMatchIds: string[] | null = null;
    if (viewer && !viewer.isAdmin) {
      const { data: myRows, error: myErr } = await this.client
        .from('match_players')
        .select('match_id')
        .eq('player_id', viewer.playerId);
      if (myErr) {
        throw new Error(myErr.message);
      }
      const idSet = new Set<string>();
      for (const r of myRows ?? []) {
        if (r?.match_id) idSet.add(String(r.match_id));
      }
      allowedMatchIds = [...idSet];
      if (allowedMatchIds.length === 0) {
        return computeAnalyticsFromRecords([], mode, 'supabase');
      }
    }

    const baseCols = 'id, room_code, mode, duration_seconds, total_rounds, winner_name, winner_role_name, created_at';
    let matchRows: any[] | null = null;
    let mErr: any = null;
    let firstQuery = this.client
      .from('matches')
      .select(`id, room_code, bp_room_id, game_no, mode, duration_seconds, total_rounds, winner_name, winner_role_name, note, created_at`)
      .order('created_at', { ascending: false })
      .limit(300);
    if (allowedMatchIds !== null) {
      firstQuery = firstQuery.in('id', allowedMatchIds);
    }
    const first = await firstQuery;
    matchRows = first.data ?? null;
    mErr = first.error;
    // 旧库还没执行 schema 升级（缺 note/bp_room_id/game_no 列）时退回基础列查询
    if (mErr && /note|bp_room_id|game_no|column/i.test(mErr.message ?? '')) {
      let fallbackQuery = this.client
        .from('matches')
        .select(baseCols)
        .order('created_at', { ascending: false })
        .limit(300);
      if (allowedMatchIds !== null) {
        fallbackQuery = fallbackQuery.in('id', allowedMatchIds);
      }
      const fallback = await fallbackQuery;
      matchRows = fallback.data ?? null;
      mErr = fallback.error;
    }

    if (mErr || !matchRows) {
      throw new Error(mErr?.message ?? 'Supabase 查询 matches 失败');
    }

    const matchIds = matchRows.map((m) => String(m.id));
    if (matchIds.length === 0) {
      return computeAnalyticsFromRecords([], mode, 'supabase');
    }

    const [playerResFirst, { data: banRows, error: bErr }] = await Promise.all([
      this.client
        .from('match_players')
        .select(
          'match_id, player_id, player_name, role_id, role_name, faction, pick_order, is_winner, score_delta, base_score, tribute_count, tribute_score, remaining_cards',
        )
        .in('match_id', matchIds),
      this.client
        .from('match_bans')
        .select('match_id, role_id, role_name, banned_by_name, banned_by_faction, ban_order')
        .in('match_id', matchIds),
    ]);

    let playerRows: any[] | null = playerResFirst.data ?? null;
    let pErr = playerResFirst.error;
    if (pErr && /base_score|tribute|column/i.test(pErr.message ?? '')) {
      const fallbackPlayers = await this.client
        .from('match_players')
        .select('match_id, player_id, player_name, role_id, role_name, faction, pick_order, is_winner, score_delta, remaining_cards')
        .in('match_id', matchIds);
      playerRows = fallbackPlayers.data ?? null;
      pErr = fallbackPlayers.error;
    }

    if (pErr) throw new Error(pErr.message);
    if (bErr) throw new Error(bErr.message);

    const playersByMatch = new Map<string, RecentMatchPlayer[]>();
    for (const pr of playerRows ?? []) {
      const mid = String(pr.match_id);
      const list = playersByMatch.get(mid) ?? [];
      list.push({
        ...(pr.player_id != null ? { playerId: String(pr.player_id) } : {}),
        playerName: String(pr.player_name ?? ''),
        roleId: String(pr.role_id ?? ''),
        roleName: String(pr.role_name ?? ''),
        faction: String(pr.faction ?? 'unknown'),
        pickOrder: pr.pick_order == null ? null : Number(pr.pick_order),
        isWinner: Boolean(pr.is_winner),
        scoreDelta: Number(pr.score_delta ?? 0),
        remainingCards: Number(pr.remaining_cards ?? 0),
        ...(pr.base_score != null ? { baseScore: Number(pr.base_score) } : {}),
        ...(pr.tribute_count != null ? { tributeCount: Number(pr.tribute_count) } : {}),
        ...(pr.tribute_score != null ? { tributeScore: Number(pr.tribute_score) } : {}),
      });
      playersByMatch.set(mid, list);
    }

    const bansByMatch = new Map<string, RecentMatchBan[]>();
    for (const br of banRows ?? []) {
      const mid = String(br.match_id);
      const list = bansByMatch.get(mid) ?? [];
      list.push({
        roleId: String(br.role_id ?? ''),
        roleName: String(br.role_name ?? ''),
        bannedByName: String(br.banned_by_name ?? '—'),
        bannedByFaction: String(br.banned_by_faction ?? 'unknown'),
        banOrder: Number(br.ban_order ?? 0),
      });
      bansByMatch.set(mid, list);
    }

    const normalized: RawMatchRow[] = matchRows.map((m) => {
      const id = String(m.id);
      return {
        id,
        room_code: String(m.room_code ?? ''),
        bp_room_id: m.bp_room_id ? String(m.bp_room_id) : null,
        game_no: m.game_no != null ? Number(m.game_no) : null,
        mode: m.mode === 'match' ? 'match' : m.mode === 'bp' ? 'bp' : 'casual',
        duration_seconds: Number(m.duration_seconds ?? 0),
        total_rounds: Number(m.total_rounds ?? 1),
        winner_name: m.winner_name ? String(m.winner_name) : null,
        winner_role_name: m.winner_role_name ? String(m.winner_role_name) : null,
        note: m.note ? String(m.note) : null,
        created_at: String(m.created_at ?? ''),
        players: playersByMatch.get(id) ?? [],
        bans: bansByMatch.get(id) ?? [],
      };
    });

    return computeAnalyticsFromRecords(normalized, mode, 'supabase');
  }

  async deleteMatches(ids: string[]): Promise<number> {
    if (!this.client || ids.length === 0) return 0;
    const { data, error } = await this.client.from('matches').delete().in('id', ids).select('id');
    if (error) throw new Error(error.message);
    return Array.isArray(data) ? data.length : 0;
  }

  async deleteBpRoom(bpRoomId: string): Promise<number> {
    if (!this.client || !bpRoomId) return 0;
    const deletedIds = new Set<string>();
    const byBpRoom = await this.client
      .from('matches')
      .delete()
      .eq('mode', 'bp')
      .eq('bp_room_id', bpRoomId)
      .select('id');
    if (byBpRoom.error && !/bp_room_id|column/i.test(byBpRoom.error.message ?? '')) {
      throw new Error(byBpRoom.error.message);
    }
    if (!byBpRoom.error && Array.isArray(byBpRoom.data)) {
      for (const row of byBpRoom.data) deletedIds.add(String(row.id));
    }

    const byRoomCode = await this.client
      .from('matches')
      .delete()
      .eq('mode', 'bp')
      .eq('room_code', bpRoomId)
      .select('id');
    if (byRoomCode.error) throw new Error(byRoomCode.error.message);
    if (Array.isArray(byRoomCode.data)) {
      for (const row of byRoomCode.data) deletedIds.add(String(row.id));
    }
    return deletedIds.size;
  }
}
