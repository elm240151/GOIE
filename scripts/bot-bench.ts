// 人机策略 A/B 基准：同一引擎、4 座、2 个新策略 vs 2 个旧策略（「第一个合法组合」）。
// 统计每方胜率与平均出牌手数，并做交替座位的公平对照。
// 用法：npx tsx scripts/bot-bench.ts [局数，默认 300]
import { defaultRules } from '../shared/src/config';
import { listPlayable } from '../shared/src/engine/combos';
import { GameEngine, type ActionResult } from '../shared/src/engine/engine';
import { mulberry32 } from '../shared/src/engine/rng';
import { planBotTurn, viewFromSnapshot } from '../server/src/bot';

const GAMES = Number(process.argv[2] ?? 300);
const STEP_CAP = 30_000;

/** 旧策略：按 listPlayable 顺序取第一个能成功打出的组合，打不出就过 */
function oldAct(engine: GameEngine, pid: string): ActionResult | null {
  const snap = engine.snapshotFor(pid);
  const me = snap.players.find((p) => p.id === pid);
  if (!me?.hand) return null;
  const combos = listPlayable(me.hand, snap.table, defaultRules, snap.orderReversed, engine.soloJokerAllowed(pid));
  for (const combo of combos) {
    const r = engine.playCards(pid, combo.cards.map((c) => c.id));
    if (r.ok) return r;
  }
  const p = engine.pass(pid);
  return p.ok ? p : null;
}

/** 新策略：bot.ts 的 planBotTurn（过牌/出牌取最优） */
function newAct(engine: GameEngine, pid: string): ActionResult | null {
  const snap = engine.snapshotFor(pid);
  const plan = planBotTurn(viewFromSnapshot(snap, pid, { soloJoker: engine.soloJokerAllowed(pid) }));
  if (plan.pass) {
    const p = engine.pass(pid);
    if (p.ok) return p;
  }
  for (const combo of plan.plays) {
    const r = engine.playCards(pid, combo.cards.map((c) => c.id));
    if (r.ok) return r;
  }
  const p = engine.pass(pid);
  return p.ok ? p : null;
}

interface Result {
  winner: string;
  winnerSeat: number;
  newWon: boolean;
  actions: number;
  playsByWinner: number;
}

function runGame(seed: number, newSeats: number[]): Result {
  const ids = ['p0', 'p1', 'p2', 'p3'];
  const players = ids.map((id, i) => ({ id, name: `P${i}`, roleId: '' }));
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(seed),
    startPlayerId: ids[seed % ids.length]!,
    roles: new Map(),
    scores: {},
  });
  engine.start();
  engine.drainEvents();

  let actions = 0;
  const playCounts: Record<string, number> = {};
  for (let step = 0; step < STEP_CAP; step++) {
    if (engine.isFinished) break;
    const turnId = engine.snapshotFor(ids[0]!).turnPlayerId;
    if (!turnId) throw new Error(`第 ${seed} 局无回合玩家`);
    const isNew = newSeats.includes(ids.indexOf(turnId));
    const r = isNew ? newAct(engine, turnId) : oldAct(engine, turnId);
    if (!r) throw new Error(`第 ${seed} 局 ${turnId} 无动作可做`);
    if (!r.ok) throw new Error(`第 ${seed} 局动作被拒：${r.reason}`);
    actions++;
    for (const e of r.events) {
      if (e.type === 'cards:played') playCounts[e.playerId] = (playCounts[e.playerId] ?? 0) + 1;
    }
    engine.drainEvents();
  }
  const snap = engine.snapshotFor(ids[0]!);
  const winner = snap.winnerId;
  if (!winner) throw new Error(`第 ${seed} 局未结束（步数用尽），actions=${actions}`);
  const winnerSeat = ids.indexOf(winner);
  return {
    winner,
    winnerSeat,
    newWon: newSeats.includes(winnerSeat),
    actions,
    playsByWinner: playCounts[winner] ?? 0,
  };
}

const results: Result[] = [];
export interface BenchStats {
  games: number;
  newWins: number;
  bySeat: number[];
  avgActions: number;
  avgPlays: number;
}

export function runBench(games: number): BenchStats {
  results.length = 0;
  for (let i = 0; i < games; i++) {
    // 交替座位消除先手/座位偏差：偶数局新策略坐 0/2，奇数局坐 1/3
    const newSeats = i % 2 === 0 ? [0, 2] : [1, 3];
    results.push(runGame(1000 + i, newSeats));
  }
  const newWins = results.filter((r) => r.newWon).length;
  const bySeat = [0, 0, 0, 0];
  for (const r of results) bySeat[r.winnerSeat]!++;
  return {
    games,
    newWins,
    bySeat,
    avgActions: results.reduce((s, r) => s + r.actions, 0) / results.length,
    avgPlays: results.reduce((s, r) => s + r.playsByWinner, 0) / results.length,
  };
}

export function printBench(stats: BenchStats): void {
  const { games, newWins, bySeat, avgActions, avgPlays } = stats;
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  console.log(`局数：${games}（4 座，2 新 2 旧，交替座位）`);
  console.log(`新策略胜场：${newWins} / ${games} = ${pct(newWins / games)}（随机基准 50%）`);
  console.log(`按座位胜场：${bySeat.map((n, i) => `P${i}=${n}`).join('  ')}`);
  console.log(`平均动作数：${avgActions.toFixed(1)}  平均胜者出牌手数：${avgPlays.toFixed(1)}`);
}

// tsx 直接运行时执行；被测试 import 时用 runBench/printBench
if (process.argv[1] && /bot-bench\.ts$/.test(process.argv[1].replace(/\\/g, '/'))) {
  printBench(runBench(GAMES));
}
