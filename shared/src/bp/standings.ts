// 纯 BP 房间多局战绩整合与致敬计分纯函数（前后端与统计中心共用）
import type { BpRoomReport, BpRoomStanding, RecentMatchReport } from '../protocol/messages';

/** 每收到 1 次赛后致敬的加分 */
export const BP_TRIBUTE_BONUS = 0.5;

/** 保留 1 位小数（避免 0.5 累加产生浮点尾差） */
export function roundHalf(n: number): number {
  return Math.round(n * 10) / 10;
}

/** 格式化 BP 积分（正数带 +，整数不带 .0，半数带 .5） */
export function formatBpScore(n: number): string {
  const v = roundHalf(n);
  const abs = Math.abs(v);
  const body = Number.isInteger(abs) ? String(abs) : abs.toFixed(1);
  if (v > 0) return `+${body}`;
  if (v < 0) return `-${body}`;
  return '0';
}

export interface ComputedSeatScore {
  seatId: string;
  playerName: string;
  isWinner: boolean;
  baseScore: number;
  tributeCount: number;
  tributeScore: number;
  totalScore: number;
}

/** 计算单局纯 BP 得分：基础胜负分 + 零和致敬分（对方 +0.5，自己 -0.5，不可点自己） */
export function computeBpGameScores(
  seats: readonly { id: string; name: string }[],
  winnerSeatId: string | null,
  tributes: Record<string, string>,
): ComputedSeatScore[] {
  const seatSet = new Set(seats.map((s) => s.id));
  const receivedCounts = new Map<string, number>();
  const givenCounts = new Map<string, number>();
  for (const [fromId, toId] of Object.entries(tributes)) {
    if (!fromId || !toId || fromId === toId) continue;
    if (!seatSet.has(fromId) || !seatSet.has(toId)) continue;
    receivedCounts.set(toId, (receivedCounts.get(toId) ?? 0) + 1);
    givenCounts.set(fromId, (givenCounts.get(fromId) ?? 0) + 1);
  }
  const hasWinner = !!winnerSeatId && seatSet.has(winnerSeatId);
  const others = Math.max(0, seats.length - 1);
  return seats.map((s) => {
    const isWinner = hasWinner && s.id === winnerSeatId;
    const baseScore = hasWinner ? (isWinner ? others : -1) : 0;
    const received = receivedCounts.get(s.id) ?? 0;
    const given = givenCounts.get(s.id) ?? 0;
    const tributeScore = roundHalf((received - given) * BP_TRIBUTE_BONUS);
    return {
      seatId: s.id,
      playerName: s.name,
      isWinner,
      baseScore,
      tributeCount: received,
      tributeScore,
      totalScore: roundHalf(baseScore + tributeScore),
    };
  });
}

export interface GameScoreSource {
  players: readonly {
    playerName: string;
    isWinner: boolean;
    baseScore?: number;
    tributeCount?: number;
    tributeScore?: number;
    totalScore?: number;
    scoreDelta?: number;
  }[];
}

/** 聚合同一房间多局的积分榜（按总积分 → 胜场 → 获致敬次数 → 局数降序） */
export function aggregateBpRoomStandings(games: readonly GameScoreSource[]): BpRoomStanding[] {
  const map = new Map<
    string,
    {
      playerName: string;
      games: number;
      wins: number;
      baseScore: number;
      tributeCount: number;
      tributeScore: number;
      totalScore: number;
    }
  >();

  for (const g of games) {
    for (const p of g.players) {
      const name = p.playerName || '匿名玩家';
      const cur = map.get(name) ?? {
        playerName: name,
        games: 0,
        wins: 0,
        baseScore: 0,
        tributeCount: 0,
        tributeScore: 0,
        totalScore: 0,
      };
      const total = p.totalScore ?? p.scoreDelta ?? 0;
      const tCount = p.tributeCount ?? 0;
      const tScore = p.tributeScore ?? 0;
      const bScore = p.baseScore ?? roundHalf(total - tScore);
      cur.games += 1;
      if (p.isWinner) cur.wins += 1;
      cur.baseScore = roundHalf(cur.baseScore + bScore);
      cur.tributeCount += tCount;
      cur.tributeScore = roundHalf(cur.tributeScore + tScore);
      cur.totalScore = roundHalf(cur.totalScore + total);
      map.set(name, cur);
    }
  }

  return [...map.values()]
    .map((p) => ({
      ...p,
      winRatePct: p.games > 0 ? Math.round((p.wins / p.games) * 1000) / 10 : 0,
    }))
    .sort(
      (a, b) =>
        b.totalScore - a.totalScore ||
        b.wins - a.wins ||
        b.tributeCount - a.tributeCount ||
        b.games - a.games ||
        a.playerName.localeCompare(b.playerName),
    );
}

/** 生成整场房间战报摘要文本（可直接复制分享到群聊） */
export function formatBpRoomSummaryText(report: BpRoomReport): string {
  const lines: string[] = [];
  lines.push(`【干瞪眼 · 纯 BP 整场战报】房间 ${report.bpRoomId}（共 ${report.totalGames} 局）`);
  lines.push('── 总积分榜 ──');
  report.standings.forEach((s, i) => {
    lines.push(
      `${i + 1}. ${s.playerName}：总分 ${formatBpScore(s.totalScore)}（基础 ${formatBpScore(s.baseScore)} / 致敬 ${s.tributeCount}次 ${formatBpScore(s.tributeScore)}）· ${s.wins}/${s.games} 胜（${s.winRatePct}%）`,
    );
  });
  if (report.games.length > 0) {
    lines.push('── 各局明细 ──');
    report.games.forEach((g, idx) => {
      const no = g.gameNo ?? idx + 1;
      const picks = g.players
        .map((p) => {
          const t = p.tributeCount ? `·赞${p.tributeCount}` : '';
          return `${p.playerName}(${p.roleName}:${formatBpScore(p.scoreDelta)}${t})`;
        })
        .join(' | ');
      const bans = g.bans.length > 0 ? ` | Ban: ${g.bans.map((b) => b.roleName).join('、')}` : '';
      lines.push(`第${no}局：${g.winnerName ?? '—'} 胜（${g.winnerRoleName ?? '—'}）｜ ${picks}${bans}`);
    });
  }
  return lines.join('\n');
}

/** 生成整场房间整合 CSV 数据（含总积分汇总 + 各局明细） */
export function buildBpRoomCsvData(report: BpRoomReport): {
  headers: string[];
  rows: (string | number)[][];
} {
  const headers = [
    '记录类型',
    '房间号',
    '局号',
    '玩家/排名',
    '角色',
    '胜负/胜率',
    '基础分',
    '获致敬次数',
    '致敬加分',
    '总积分',
    '本局Ban位',
    '时间/备注',
  ];
  const rows: (string | number)[][] = [];
  report.standings.forEach((s, idx) => {
    rows.push([
      '总积分汇总',
      report.bpRoomId,
      `共${report.totalGames}局`,
      `#${idx + 1} ${s.playerName}`,
      '—',
      `${s.wins}/${s.games}胜(${s.winRatePct}%)`,
      s.baseScore,
      s.tributeCount,
      s.tributeScore,
      s.totalScore,
      '—',
      report.updatedAt,
    ]);
  });

  report.games.forEach((g: RecentMatchReport, idx: number) => {
    const no = g.gameNo ?? idx + 1;
    const banStr = g.bans.map((b) => `#${b.banOrder}${b.roleName}(${b.bannedByName})`).join(' | ');
    for (const p of g.players) {
      const tCount = p.tributeCount ?? 0;
      const tScore = p.tributeScore ?? roundHalf(tCount * BP_TRIBUTE_BONUS);
      const bScore = p.baseScore ?? roundHalf(p.scoreDelta - tScore);
      rows.push([
        '小局明细',
        report.bpRoomId,
        `第${no}局`,
        p.playerName,
        p.roleName,
        p.isWinner ? '胜' : '负',
        bScore,
        tCount,
        tScore,
        p.scoreDelta,
        banStr || '—',
        [g.createdAt, g.note].filter(Boolean).join(' · '),
      ]);
    }
  });

  return { headers, rows };
}
