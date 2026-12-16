// 前端战绩过滤重算工具：按用户勾选的有效场次实时聚合角色强度榜、玩家榜与纯 BP 房间整场战报
import {
  aggregateBpRoomStandings,
  getBpCharacter,
  getRole,
  roundHalf,
  type BpRoomReport,
  type PlayerRankStat,
  type RecentMatchReport,
  type RoleBpStat,
  type StatsSummaryAck,
} from '@gdys/shared';

function roundPct(num: number, den: number): number {
  if (den <= 0) return 0;
  return Math.round((num / den) * 1000) / 10;
}

function roleFactionOf(roleId: string): string {
  return getBpCharacter(roleId)?.faction ?? 'unknown';
}

function roleDisplayName(roleId: string): string {
  return getRole(roleId)?.name ?? getBpCharacter(roleId)?.name ?? (roleId || '白板');
}

/** 从全量 StatsSummaryAck 中剔除指定 matchId 后，按与服务端一致的口径重算统计 */
export function recomputeStatsExcluding(
  base: StatsSummaryAck,
  excludedIds: ReadonlySet<string>,
): StatsSummaryAck {
  if (excludedIds.size === 0) return base;

  const validMatches = base.recentMatches.filter((m) => !excludedIds.has(m.id));
  const matchModeTotal = validMatches.filter((m) => m.mode === 'match').length;
  const bpModeTotal = validMatches.filter((m) => m.mode === 'bp').length;
  const bpScope = validMatches.filter((m) => m.mode === 'match' || m.mode === 'bp');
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

  for (const m of validMatches) {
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

  // 重新过滤 bpRooms
  const bpRoomGroups = new Map<string, RecentMatchReport[]>();
  for (const m of validMatches) {
    if (m.mode !== 'bp') continue;
    const key = (m.bpRoomId ?? '').trim() || m.roomCode;
    if (!key) continue;
    const list = bpRoomGroups.get(key) ?? [];
    list.push(m);
    bpRoomGroups.set(key, list);
  }
  const bpRooms: BpRoomReport[] = [...bpRoomGroups.entries()]
    .map(([bpRoomId, list]) => {
      const sorted = [...list].sort(
        (a, b) => (a.gameNo ?? 0) - (b.gameNo ?? 0) || a.createdAt.localeCompare(b.createdAt),
      );
      return {
        bpRoomId,
        totalGames: sorted.length,
        startedAt: sorted[0]?.createdAt ?? '',
        updatedAt: sorted[sorted.length - 1]?.createdAt ?? '',
        standings: aggregateBpRoomStandings(sorted),
        games: sorted,
      };
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return {
    source: base.source,
    mode: base.mode,
    totalMatches: validMatches.length,
    matchModeTotal,
    bpModeTotal,
    roles,
    players,
    recentMatches: validMatches,
    bpRooms,
  };
}
