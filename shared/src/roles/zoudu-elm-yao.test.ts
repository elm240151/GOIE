import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import qiong from './qiong';
import type { RoleDef, RoleRegistry } from './types';
import zouduElmYao from './zoudu-elm-yao';

const deck = buildDeck(3);
const pick = (rank: number, suit: number, copy = 0): Card =>
  deck.filter((c) => c.rank === rank && c.suit === suit)[copy]!;

function makeGame(
  hands: Record<string, Card[]>,
  startPlayerId = 'p0',
  extraRoles: Record<string, RoleDef> = {},
) {
  const ids = Object.keys(hands);
  const players: EnginePlayer[] = ids.map((id) => ({
    id,
    name: id,
    roleId: extraRoles[id]?.id ?? (id === 'p1' ? zouduElmYao.id : ''),
  }));
  const reg: RoleRegistry = new Map([[zouduElmYao.id, zouduElmYao]]);
  for (const r of Object.values(extraRoles)) reg.set(r.id, r);
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(209),
    startPlayerId,
    roles: reg,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

describe('走读柱（迟醒 + 走读 + 跋涉）', () => {
  it('【迟醒】违纪出牌包含桌面点数放行，下 3 回合进入走读；走读期间末位响应 + 二段弃摸 + 响应后立刻收轮', () => {
    // 4 人局：p0(白板)、p1(走读柱)、p2(白板)、p3(白板)
    const p0_5a = pick(5, 0), p0_7 = pick(7, 0), p0_13 = pick(13, 0);
    const p1_5b = pick(5, 1), p1_5c = pick(5, 2), p1_8 = pick(8, 0), p1_10 = pick(10, 0), p1_12 = pick(12, 0);
    const p2_9 = pick(9, 0), p2_11 = pick(11, 0);
    const p3_4 = pick(4, 0), p3_14 = pick(14, 0);

    const e = makeGame(
      {
        p0: [p0_5a, p0_7, p0_13],
        p1: [p1_5b, p1_5c, p1_8, p1_10, p1_12],
        p2: [p2_9, p2_11],
        p3: [p3_4, p3_14],
      },
      'p0',
    );

    // 第 1 轮：p0 打单 5，p1 用对 5（含点数 5，但非合法压单 5）违纪打出 → 放行并标记下 3 回合进入走读
    expect(e.playCards('p0', [p0_5a.id]).ok).toBe(true);
    const rPlay = e.playCards('p1', [p1_5b.id, p1_5c.id]);
    expect(rPlay.ok).toBe(true);

    // p1 此时尚未走读（下回合起生效），触发【跋涉】改点询问 → 放弃
    const askBaShe = e.currentAsk('p1');
    expect(askBaShe?.kind).toBe('choice');
    expect(e.resolveAsk('p1', { askId: askBaShe!.askId!, choice: '放弃' }).ok).toBe(true);

    // 其余人全过，第 1 轮结束 → tickZoudu 激活走读（剩 3 回合）
    expect(e.pass('p2').ok).toBe(true);
    expect(e.pass('p3').ok).toBe(true);
    expect(e.pass('p0').ok).toBe(true);

    const snapR2 = e.snapshotFor('p1');
    const zInfo = snapR2.zouduStates?.find((z) => z.playerId === 'p1');
    expect(zInfo?.active).toBe(true);
    expect(zInfo?.roundsLeft).toBe(3);

    // 第 2 轮：p1 起牌后（摸了 1 张），先让 p1 打单 10，p2 打单 11 压之，p3 过，p0 过 → 测试末位响应顺序：
    // 更直接：让 p1 领出 p1_10，p2 压 p2_11（此时桌面 owner=p2），顺序应跳过 p1 先问 p3 → p0 → 最后才问 p1！
    expect(snapR2.turnPlayerId).toBe('p1');
    expect(e.playCards('p1', [p1_10.id]).ok).toBe(true);
    expect(e.snapshotFor('p2').turnPlayerId).toBe('p2');
    expect(e.playCards('p2', [p2_11.id]).ok).toBe(true);

    // 桌面 owner=p2，顺序：p3 → p0 → 最后才轮到走读中的 p1！
    expect(e.snapshotFor('p3').turnPlayerId).toBe('p3');
    expect(e.pass('p3').ok).toBe(true);
    expect(e.snapshotFor('p0').turnPlayerId).toBe('p0');
    expect(e.pass('p0').ok).toBe(true);
    expect(e.snapshotFor('p1').turnPlayerId).toBe('p1');

    // p1 用单 Q（12）响应 p2 的单 J（11）→ 触发【走读】二段弃 1 令 p2 摸 1 + 响应后立刻收轮（不问 p3/p0）
    const p2HandBefore = e.snapshotFor('p2').players.find((p) => p.id === 'p2')!.handCount;
    const p1HandBefore = e.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount;
    expect(e.playCards('p1', [p1_12.id]).ok).toBe(true);

    const zAsk = e.currentAsk('p1');
    expect(zAsk?.kind).toBe('pickCards');
    expect(zAsk?.prompt).toContain('走读');
    expect(e.resolveAsk('p1', { askId: zAsk!.askId!, cardIds: [p1_8.id] }).ok).toBe(true);

    const afterZ = e.snapshotFor('p1');
    // p2 摸了 1 张
    expect(afterZ.players.find((p) => p.id === 'p2')!.handCount).toBe(p2HandBefore + 1);
    // 立刻收轮由 p1 拿牌权并摸 1 张起第 3 轮（所以 p1 手牌 = before - 1打出 - 1弃 + 1轮末摸牌 = before - 1）
    expect(afterZ.table).toBeNull();
    expect(afterZ.turnPlayerId).toBe('p1');
    expect(afterZ.players.find((p) => p.id === 'p1')!.handCount).toBe(p1HandBefore - 1);
    expect(afterZ.zouduStates?.find((z) => z.playerId === 'p1')?.roundsLeft).toBe(2);
  });

  it('【迟醒】场上存在茕莜时始终走读；【走读】响应后只剩 1 张手牌时整条弃摸效果不发动，直接立刻收轮', () => {
    // 场上存在茕莜（p2）：走读柱（p1）作为第二席衍生物同时成为永久淑瑶开局多摸 1 张，且始终处于走读状态！
    // p1 初始 2 张对 6 + 茕莜多摸 1 张 = 3 张；响应 p0 的对 5 打出对 6 后，恰好只剩 1 张手牌 → 整条弃摸不发动！
    // （把牌堆顶两张王放到 p2 手中，避免未洗牌牌堆顶连续摸出大小王触发起牌死锁顺延）
    const q1 = deck[160]!, q2 = deck[161]!;
    const b0_5a = pick(5, 0), b0_5b = pick(5, 1), b0_13 = pick(13, 0);
    const z1_6a = pick(6, 0), z1_6b = pick(6, 1);
    const e2 = makeGame(
      {
        p0: [b0_5a, b0_5b, b0_13],
        p1: [z1_6a, z1_6b],
        p2: [q1, q2],
      },
      'p0',
      { p2: qiong },
    );
    // 场上存在茕莜 → 开局即永久处于走读状态，且因淑瑶开局多摸 1 张共 3 张
    expect(e2.snapshotFor('p1').zouduStates?.find((z) => z.playerId === 'p1')?.permanent).toBe(true);
    expect(e2.snapshotFor('p1').players[1]!.handCount).toBe(3);

    expect(e2.playCards('p0', [b0_5a.id, b0_5b.id]).ok).toBe(true);
    // 跳过走读中的 p1，先问 p2
    expect(e2.snapshotFor('p2').turnPlayerId).toBe('p2');
    expect(e2.pass('p2').ok).toBe(true);
    expect(e2.snapshotFor('p1').turnPlayerId).toBe('p1');

    const p0Before = e2.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount;
    expect(e2.playCards('p1', [z1_6a.id, z1_6b.id]).ok).toBe(true);
    // 响应后只剩 1 张手牌，整条弃摸效果不发动，直接进入轮末（此时轮末问茕莜是否发动【刷透】）
    expect(e2.currentAsk('p1')).toBeNull();
    const shuaTouAsk = e2.currentAsk('p2');
    expect(shuaTouAsk?.prompt).toContain('刷透');
    expect(e2.resolveAsk('p2', { askId: shuaTouAsk!.askId!, choice: 'decline' }).ok).toBe(true);
    expect(e2.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount).toBe(p0Before);
    expect(e2.snapshotFor('p1').table).toBeNull();
    expect(e2.snapshotFor('p1').turnPlayerId).toBe('p1');
  });

  it('【跋涉】非走读每回合限一次：可改点自己打出的非单张手牌，或响应自己打出的单张手牌', () => {
    // 1. 改点测试：p1 起牌打对 5，用【跋涉】改按点数 K 判定
    const p1_5a = pick(5, 0), p1_5b = pick(5, 1), p1_9 = pick(9, 0);
    const p0_6a = pick(6, 0), p0_6b = pick(6, 1), p0_10 = pick(10, 0);
    const e1 = makeGame(
      {
        p0: [p0_6a, p0_6b, p0_10],
        p1: [p1_5a, p1_5b, p1_9],
      },
      'p1',
    );
    expect(e1.playCards('p1', [p1_5a.id, p1_5b.id]).ok).toBe(true);
    const ask = e1.currentAsk('p1');
    expect(ask?.kind).toBe('choice');
    expect(ask?.options).toContain('K');
    expect(e1.resolveAsk('p1', { askId: ask!.askId!, choice: 'K' }).ok).toBe(true);
    expect(e1.snapshotFor('p0').table?.rank).toBe(13);
    // 原来可压对 5 的对 6 现在压不过改点后的对 K
    expect(e1.playCards('p0', [p0_6a.id, p0_6b.id]).ok).toBe(false);

    // 2. 自接测试：p1 打单 5 后用【跋涉】压自己的单 5（出单 6），且每回合仅限一次（出完单 6 不再弹自接）
    const s1_5 = pick(5, 2), s1_6 = pick(6, 2), s1_7 = pick(7, 2), s1_12 = pick(12, 2);
    const e2 = makeGame(
      {
        p0: [pick(10, 1), pick(11, 1)],
        p1: [s1_5, s1_6, s1_7, s1_12],
      },
      'p1',
    );
    expect(e2.playCards('p1', [s1_5.id]).ok).toBe(true);
    const sfAsk = e2.currentAsk('p1');
    expect(sfAsk?.kind).toBe('selfFollow');
    expect(e2.resolveAsk('p1', { askId: sfAsk!.askId!, choice: 'yes', cardIds: [s1_6.id] }).ok).toBe(true);
    // 已消耗本回合【跋涉】，打出单 6 后即使手上有单 7 也不再询问自接，直接轮到 p0
    expect(e2.currentAsk('p1')).toBeNull();
    expect(e2.snapshotFor('p0').turnPlayerId).toBe('p0');
  });
});
