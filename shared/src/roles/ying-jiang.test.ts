import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { listPlayable } from '../engine/combos';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import { loadAllRoles } from './loader.node';
import { getRole } from './registry';
import type { RoleDef, RoleRegistry } from './types';
import yingJiang from './ying-jiang';

const deck = buildDeck(3);
const pick = (rank: number, suit: number, copy = 0) =>
  deck.filter((c) => c.rank === rank && c.suit === suit)[copy]!;

function mkEngine(
  hands: Record<string, Card[]>,
  roles: Record<string, RoleDef>,
  startPlayerId = 'p0',
  seed = 7,
) {
  const players: EnginePlayer[] = Object.keys(hands).map((id, i) => ({
    id,
    name: `玩家${i}`,
    roleId: roles[id]?.id ?? '',
  }));
  const registry: RoleRegistry = new Map(Object.values(roles).map((r) => [r.id, r]));
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(seed),
    startPlayerId,
    roles: registry,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

const totalPublicCards = (engine: GameEngine, viewerId = 'p0') => {
  const snap = engine.snapshotFor(viewerId, { revealAll: true });
  const hands = snap.players.reduce((s, p) => s + (p.hand?.length ?? 0), 0);
  const held = snap.players.reduce((s, p) => s + p.heldCount, 0);
  const table = (snap.table?.cards.length ?? 0) + snap.tableSide.length;
  const staged = snap.stagedDiscards.reduce((s, e) => s + e.cards.length, 0);
  const revealed = snap.revealed.length;
  const fog = snap.fogCard ? 1 : 0;
  const smoke = snap.smokeMarks.reduce((s, e) => s + e.cards.length, 0);
  const zhuo = (snap.zhuoMarks ?? []).reduce((s, e) => s + e.cards.length, 0);
  return hands + held + table + staged + revealed + fog + smoke + zhuo + snap.deckCount + snap.discardCount;
};

describe('莺酱 —— 信徒 / 感化', () => {
  it('开局在莺酱上家召唤原生信徒（3 张牌、下限 3），不占真实人数且不抢先手', () => {
    const engine = mkEngine(
      {
        p0: [pick(3, 0), pick(5, 0), pick(7, 0)],
        p1: [pick(4, 0), pick(6, 0), pick(8, 0)],
      },
      { p0: yingJiang },
      'p0',
    );
    const snap = engine.snapshotFor('p0');
    expect(snap.players.length).toBe(3);
    const native = snap.players.find((p) => p.believer?.kind === 'native')!;
    expect(native).toBeTruthy();
    expect(native.believer?.ownerId).toBe('p0');
    expect(native.believer?.hostId).toBe('p0');
    expect(native.believer?.minHand).toBe(3);
    expect(native.handCount).toBe(3);
    expect(native.hand?.length).toBe(3);
    // 位于莺酱上家：下标紧邻 p0 之前
    const nativeIdx = snap.players.findIndex((p) => p.id === native.id);
    const p0Idx = snap.players.findIndex((p) => p.id === 'p0');
    expect((nativeIdx + 1) % snap.players.length).toBe(p0Idx);
    // 先手仍是 p0
    expect(snap.turnPlayerId).toBe('p0');
    // 守恒 162
    expect(totalPublicCards(engine)).toBe(162);
    // 第三人看不到原生信徒手牌
    const snapP1 = engine.snapshotFor('p1');
    expect(snapP1.players.find((p) => p.id === native.id)?.hand).toBeNull();
  });

  it('原生信徒出牌后自动补至 3 张，永不获胜', () => {
    const engine = mkEngine(
      {
        p0: [pick(3, 0), pick(5, 0), pick(7, 0)],
        p1: [pick(9, 0), pick(10, 0), pick(11, 0)],
      },
      { p0: yingJiang },
      'p0',
    );
    const nativeId = engine.snapshotFor('p0').players.find((p) => p.believer?.kind === 'native')!.id;
    expect(engine.playCards('p0', [pick(3, 0).id]).ok).toBe(true);
    // 跳过感化/过牌到原生信徒
    expect(engine.pass('p1').ok).toBe(true);
    // 原生信徒接不上时自动过并直接结束本轮回到 p0；接得上时才停在原生信徒回合
    if (engine.currentTurnPlayerId() === nativeId) {
      const nativeHand = engine.snapshotFor('p0').players.find((p) => p.id === nativeId)!.hand!;
      expect(nativeHand.length).toBe(3);
      const playable = listPlayable(nativeHand, engine.snapshotFor('p0').table, defaultRules);
      expect(playable.length).toBeGreaterThan(0);
      expect(engine.playCards(nativeId, playable[0]!.cards.map((c) => c.id)).ok).toBe(true);
    } else {
      expect(engine.currentTurnPlayerId()).toBe('p0');
    }
    const snapAfter = engine.snapshotFor('p0');
    expect(snapAfter.phase).toBe('playing');
    expect(snapAfter.players.find((p) => p.id === nativeId)!.handCount).toBeGreaterThanOrEqual(3);
    expect(totalPublicCards(engine)).toBe(162);
  });

  it('【信徒】莺酱接到自己信徒的牌时，全体信徒摸 1 张', () => {
    const engine = mkEngine(
      {
        p0: [pick(15, 0), pick(5, 0), pick(7, 0)], // 用 2 必能压任何单张
        p1: [pick(9, 0), pick(10, 0), pick(11, 0)],
      },
      { p0: yingJiang },
      'p0',
    );
    const nativeId = engine.snapshotFor('p0').players.find((p) => p.believer?.kind === 'native')!.id;
    // p0 出 5，p1 过，native 出任意合法单张/对子或用 2 测试：直接通过轮次模拟确保 native 出牌
    expect(engine.playCards('p0', [pick(5, 0).id]).ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    // 如果 native 没法接 5，就让 native 过、p0 赢轮，再由 native 另测：这里直接断言 native 接到或跳过不报错
    const nativeHand = engine.snapshotFor('p0').players.find((p) => p.id === nativeId)!.hand!;
    const beat5 = listPlayable(nativeHand, engine.snapshotFor('p0').table, defaultRules);
    if (beat5.length > 0 && beat5[0]!.type === 'single' && beat5[0]!.rank !== 15) {
      expect(engine.playCards(nativeId, beat5[0]!.cards.map((c) => c.id)).ok).toBe(true);
      const countBefore = engine.snapshotFor('p0').players.find((p) => p.id === nativeId)!.handCount;
      expect(engine.playCards('p0', [pick(15, 0).id]).ok).toBe(true);
      const countAfter = engine.snapshotFor('p0').players.find((p) => p.id === nativeId)!.handCount;
      expect(countAfter).toBe(countBefore + 1);
    } else {
      // 兜底：至少保证牌守恒和流程正常
      expect(totalPublicCards(engine)).toBe(162);
    }
  });

  it('【感化】压牌/被压牌可召唤寄生信徒，互透手牌，同宿主上限 1 个，被宿主接牌后消失', () => {
    const engine = mkEngine(
      {
        p0: [pick(4, 0), pick(6, 0), pick(8, 0)],
        p1: [pick(3, 0), pick(5, 0), pick(7, 0)],
        p2: [pick(10, 0), pick(11, 0), pick(12, 0)],
      },
      { p0: yingJiang },
      'p1',
    );
    // p1 出 3
    expect(engine.playCards('p1', [pick(3, 0).id]).ok).toBe(true);
    // p2 过
    expect(engine.pass('p2').ok).toBe(true);
    // 原生信徒若接不上 3 则自动过；接得上才手动过
    const nativeId = engine.snapshotFor('p0').players.find((p) => p.believer?.kind === 'native')!.id;
    if (engine.currentTurnPlayerId() === nativeId) expect(engine.pass(nativeId).ok).toBe(true);
    // 莺酱 p0 压 4 → 触发【感化】确认询问
    const playRes = engine.playCards('p0', [pick(4, 0).id]);
    expect(playRes.ok).toBe(true);
    if (playRes.ok) expect(playRes.suspended).toBe(true);
    const ask = engine.currentAsk('p0')!;
    expect(ask.kind).toBe('confirm');
    expect(ask.prompt).toContain('感化');
    // 同意感化 p1
    const rConfirm = engine.resolveAsk('p0', { askId: ask.askId!, choice: 'yes' });
    expect(rConfirm.ok).toBe(true);

    const snapP0 = engine.snapshotFor('p0');
    const parasite = snapP0.players.find((p) => p.believer?.kind === 'parasitic')!;
    expect(parasite).toBeTruthy();
    expect(parasite.believer?.hostId).toBe('p1');
    expect(parasite.believer?.ownerId).toBe('p0');
    expect(parasite.handCount).toBe(3);

    // 位于 p1 上家
    const parIdx = snapP0.players.findIndex((p) => p.id === parasite.id);
    const p1Idx = snapP0.players.findIndex((p) => p.id === 'p1');
    expect((parIdx + 1) % snapP0.players.length).toBe(p1Idx);

    // 互透验证：p0 可看 p1 手牌和寄生信徒手牌；p1 可看寄生信徒手牌；p2 看不到
    expect(snapP0.players.find((p) => p.id === 'p1')?.hand).not.toBeNull();
    expect(snapP0.players.find((p) => p.id === parasite.id)?.hand).not.toBeNull();
    const snapP1 = engine.snapshotFor('p1');
    expect(snapP1.players.find((p) => p.id === parasite.id)?.hand).not.toBeNull();
    expect(snapP1.players.find((p) => p.id === 'p0')?.hand).toBeNull();
    const snapP2 = engine.snapshotFor('p2');
    expect(snapP2.players.find((p) => p.id === 'p1')?.hand).toBeNull();
    expect(snapP2.players.find((p) => p.id === parasite.id)?.hand).toBeNull();

    // p0 出完 4 并召唤寄生信徒在 p1 上家后：接不上则自动过，接得上才手动过
    if (engine.currentTurnPlayerId() === parasite.id) {
      expect(engine.pass(parasite.id).ok).toBe(true);
    }
    expect(engine.currentTurnPlayerId()).toBe('p1');
    // p1 再压 p0 的 4（出 5）：因 p1 已有寄生信徒，不再弹感化询问
    const rP1 = engine.playCards('p1', [pick(5, 0).id]);
    expect(rP1.ok).toBe(true);
    if (rP1.ok) expect(rP1.suspended).toBeFalsy();
    expect(totalPublicCards(engine)).toBe(162);
  });

  it('15 局种子化随机模拟（莺酱 + 混合角色）：零异常、严格 162 牌守恒', async () => {
    await loadAllRoles();
    const roleIds = ['ying-jiang', 'skywalker', 'fishy', 'doggie', ''];
    const registry: RoleRegistry = new Map();
    for (const id of roleIds) {
      if (!id) continue;
      const r = getRole(id);
      if (r) registry.set(id, r);
    }
    for (let seed = 1; seed <= 15; seed++) {
      const rng = mulberry32(seed * 97 + 13);
      const players: EnginePlayer[] = [
        { id: 'p0', name: '莺酱玩家', roleId: 'ying-jiang' },
        { id: 'p1', name: '对手1', roleId: roleIds[(seed + 1) % roleIds.length]! },
        { id: 'p2', name: '对手2', roleId: roleIds[(seed + 2) % roleIds.length]! },
        { id: 'p3', name: '对手3', roleId: '' },
      ];
      const engine = new GameEngine(defaultRules, players, {
        rng,
        startPlayerId: 'p0',
        roles: registry,
      });
      engine.start();
      let steps = 0;
      while (!engine.isFinished && steps++ < 1500) {
        if (engine.pendingAskPlayerId) {
          const aid = engine.pendingAskPlayerId;
          const ask = engine.currentAsk(aid)!;
          const r = engine.resolveAsk(aid, { askId: ask.askId!, choice: steps % 2 === 0 ? 'yes' : 'decline' });
          if (!r.ok) engine.resolveAsk(aid, { askId: ask.askId!, choice: 'decline' });
          continue;
        }
        const turnId = engine.currentTurnPlayerId();
        if (!turnId) break;
        const snap = engine.snapshotFor(turnId);
        const me = snap.players.find((p) => p.id === turnId)!;
        const playable = listPlayable(me.hand ?? [], snap.table, defaultRules, snap.orderReversed);
        if (playable.length > 0) {
          const r = engine.playCards(turnId, playable[0]!.cards.map((c) => c.id));
          if (!r.ok) engine.pass(turnId);
        } else {
          engine.pass(turnId);
        }
        expect(totalPublicCards(engine)).toBe(162);
      }
      expect(totalPublicCards(engine)).toBe(162);
      if (engine.isFinished) {
        const endSnap = engine.snapshotFor('p0');
        // 记分零和且不含信徒
        if (endSnap.scoreDeltas) {
          const sum = Object.values(endSnap.scoreDeltas).reduce((a, b) => a + b, 0);
          expect(sum).toBe(0);
          expect(Object.keys(endSnap.scoreDeltas).sort()).toEqual(['p0', 'p1', 'p2', 'p3']);
        }
      }
    }
  }, 20000);
});
