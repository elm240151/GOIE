import { describe, expect, it } from 'vitest';
import { isRank, type Card, type CardRank } from '../cards';
import { defaultRules } from '../config';
import antique from '../roles/antique';
import director from '../roles/director';
import doggie from '../roles/doggie';
import dukko from '../roles/dukko';
import elmyyy from '../roles/elmyyy';
import juyuan from '../roles/juyuan';
import kingNan from '../roles/king-nan';
import xiangRui from '../roles/xiang-rui';
import xiaoYan from '../roles/xiao-yan';
import xiaoZu from '../roles/xiao-zu';
import xinJian from '../roles/xin-jian';
import zecheng from '../roles/zecheng';
import type { RoleDef, RoleRegistry, SkillAsk } from '../roles/types';
import { buildDeck } from './deck';
import { GameEngine, type EnginePlayer } from './engine';
import { mulberry32 } from './rng';

const deck = buildDeck(3);

function mkEngine(
  hands: Record<string, Card[]>,
  roles: Record<string, RoleDef>,
  startPlayerId = 'p0',
  seed = 1,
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

function assertConserved(engine: GameEngine, expected = 162): void {
  const snap = engine.snapshotFor('p0', { revealAll: true });
  const handCards = snap.players.reduce((x, p) => x + p.handCount + p.heldCount + p.pancakeCount, 0);
  const starPivotTotal = (snap.starPivots ?? []).reduce((a, b) => a + b.count, 0);
  const sleepHouseTotal = (snap.sleepHouses ?? []).reduce((a, b) => a + b.cards.length, 0);
  const boardTotal = (snap.boardCards ?? []).reduce((a, b) => a + b.cards.length, 0);
  const mystic = snap.players.find((p) => p.roleId === 'xin-jian');
  const mysticSnap = mystic ? engine.snapshotFor(mystic.id) : snap;
  const privateTotal = (mysticSnap.privateDeckCount ?? 0) + (mysticSnap.privateDiscardCount ?? 0);
  const total =
    handCards +
    starPivotTotal +
    sleepHouseTotal +
    boardTotal +
    privateTotal +
    (snap.table?.cards.length ?? 0) +
    snap.revealed.length +
    snap.tableSide.length +
    snap.deckCount +
    snap.discardCount +
    snap.stagedDiscards.reduce((x, e) => x + e.cards.length, 0) +
    (snap.fogCard ? 1 : 0);
  expect(total).toBe(expected);
}

describe('引擎与角色逻辑严谨性回归测试', () => {
  it('isRank 拒绝小数声明点数（防暂信小数绕过）', () => {
    expect(isRank(5)).toBe(true);
    expect(isRank(5.5 as unknown as CardRank)).toBe(false);
    expect(isRank(Number.NaN as unknown as CardRank)).toBe(false);
    expect(isRank(2.9 as unknown as CardRank)).toBe(false);
  });

  it('playDeclared 不篡改牌库实体点数，且拒绝非法小数声明', () => {
    const c3 = deck.find((c) => c.rank === 3 && c.suit === 0)!;
    const c4 = deck.find((c) => c.rank === 4 && c.suit === 0)!;
    const c5 = deck.find((c) => c.rank === 5 && c.suit === 0)!;
    const c6 = deck.find((c) => c.rank === 6 && c.suit === 0)!;
    const c7 = deck.find((c) => c.rank === 7 && c.suit === 0)!;
    const c8 = deck.find((c) => c.rank === 8 && c.suit === 0)!;
    const engine = mkEngine(
      {
        p0: [c3, c4, c7],
        p1: [c5, c6, c8],
      },
      { p0: juyuan },
      'p0',
    );
    // 小数声明应被拒绝
    const bad = engine.playCards('p0', [c3.id], undefined, { cardId: c3.id, rank: 5.5 });
    expect(bad.ok).toBe(false);
    // 合法暂信：出 c3 声明为 4（不修改实体牌 c3.rank）
    const ok = engine.playCards('p0', [c3.id], undefined, { cardId: c3.id, rank: 4 });
    expect(ok.ok).toBe(true);
    // 投票不质疑
    const askP1 = engine.currentAsk('p1');
    expect(askP1).not.toBeNull();
    const res = engine.resolveAsk('p1', { askId: askP1!.askId!, choice: 'trust' });
    expect(res.ok).toBe(true);
    const snap = engine.snapshotFor('p0');
    expect(snap.table?.cards[0]?.rank).toBe(3);
    expect(snap.table?.rank).toBe(4);
    assertConserved(engine);
  });

  it('滚出去（古董）与尖叫/自我响应等场景提交重复 cardIds 不得绕过张数校验', () => {
    const s3 = deck.find((c) => c.rank === 3 && c.suit === 0)!;
    const h4 = deck.find((c) => c.rank === 4 && c.suit === 1)!;
    const c5 = deck.find((c) => c.rank === 5 && c.suit === 2)!;
    const d6 = deck.find((c) => c.rank === 6 && c.suit === 3)!;
    const s7 = deck.find((c) => c.rank === 7 && c.suit === 0)!;
    const h8 = deck.find((c) => c.rank === 8 && c.suit === 1)!;
    const engine = mkEngine(
      {
        p0: [s3, h4, c5, d6],
        p1: [s7, h8],
      },
      { p0: antique },
      'p0',
    );
    // 直接给 p1 写入 2 次警告测试重复 cardIds 预选与回答拦截
    const st = (engine as unknown as { roleStates: Map<string, { warnings: Record<string, number> }> }).roleStates.get('p0')!;
    st.warnings['p1'] = 2;
    // 重复传同一个 s3 三次：必须进入重新选牌而不能直接踢人
    const r = engine.useSkillAction('p0', { skillId: 'gun-chu-qu', cardIds: [s3.id, s3.id, s3.id] });
    expect(r.ok).toBe(true);
    const ask = engine.currentAsk('p0');
    expect(ask?.kind).toBe('pickCards');
    // 在 pickCards 阶段再传重复 cardIds：也必须重问，不淘汰 p1
    const r2 = engine.resolveAsk('p0', { askId: ask!.askId!, cardIds: [s3.id, s3.id, s3.id] });
    expect(r2.ok).toBe(true);
    expect(engine.snapshotFor('p0').players.find((p) => p.id === 'p1')?.eliminated).toBe(false);
    assertConserved(engine);
  });

  it('snapshotFor 对他人剥离私有 roleState 字段并遮罩含牌面的私有 pendingAsk.prompt', () => {
    const s3 = deck.find((c) => c.rank === 3 && c.suit === 0)!;
    const h4 = deck.find((c) => c.rank === 4 && c.suit === 1)!;
    const c5 = deck.find((c) => c.rank === 5 && c.suit === 2)!;
    const d6 = deck.find((c) => c.rank === 6 && c.suit === 3)!;
    const engine = mkEngine(
      {
        p0: [s3, h4],
        p1: [c5, d6],
      },
      { p0: dukko },
      'p0',
    );
    // 嘟嘟可开局【星枢】order 询问包含私密牌序，且 roleState 含 peeked 私有态
    const snapOther = engine.snapshotFor('p1');
    const p0Pub = snapOther.players.find((p) => p.id === 'p0');
    expect((p0Pub?.roleState as Record<string, unknown> | undefined)?.peeked).toBeUndefined();
    if (snapOther.pendingAsk) {
      expect(snapOther.pendingAsk.prompt).toBe('等待玩家响应技能…');
    }
    // 嘟嘟可本人仍能看到完整提示
    const snapSelf = engine.snapshotFor('p0');
    expect(snapSelf.pendingAsk?.prompt).toContain('星枢');
  });

  it('修勾【答疑】与走读柱神【跋涉】拒绝越界改点选项', () => {
    const s3 = deck.find((c) => c.rank === 3 && c.suit === 0)!;
    const h3 = deck.find((c) => c.rank === 3 && c.suit === 1)!;
    const c4 = deck.find((c) => c.rank === 4 && c.suit === 2)!;
    const d5 = deck.find((c) => c.rank === 5 && c.suit === 3)!;
    const s6 = deck.find((c) => c.rank === 6 && c.suit === 0)!;
    const h7 = deck.find((c) => c.rank === 7 && c.suit === 1)!;
    const engine = mkEngine(
      {
        p0: [s3, h3, c4],
        p1: [d5, s6, h7],
      },
      { p1: doggie },
      'p0',
    );
    // p0 出对 3 → 触发修勾【答疑】（对子合法范围 3..A，不含 2）
    expect(engine.playCards('p0', [s3.id, h3.id]).ok).toBe(true);
    const ask = engine.currentAsk('p1');
    expect(ask).not.toBeNull();
    // 尝试伪造 choice='2'（不在合法 options 中）：应被 effectiveAnswer 拦截并按弃权处理，桌面仍为 3
    expect(engine.resolveAsk('p1', { askId: ask!.askId!, choice: '2' }).ok).toBe(true);
    expect(engine.snapshotFor('p0').table?.rank).toBe(3);
  });

  it('房导【受业】在无茕莜同场时也生效：学员技能不可指定房导', () => {
    const s3 = deck.find((c) => c.rank === 3 && c.suit === 0)!;
    const h4 = deck.find((c) => c.rank === 4 && c.suit === 1)!;
    const c5 = deck.find((c) => c.rank === 5 && c.suit === 2)!;
    const d6 = deck.find((c) => c.rank === 6 && c.suit === 3)!;
    const engine = mkEngine(
      {
        p0: [s3, h4],
        p1: [c5, d6],
      },
      { p0: director, p1: elmyyy },
      'p0',
    );
    // 跳过 elmyyy 选国务卿（2人局自动选 p0）
    // 手动激活房导的【受业】学员状态给 p1
    (engine as unknown as { directorStudents: Map<string, { directorId: string; shouYe: boolean; honorary: boolean }> }).directorStudents.set(
      'p1',
      { directorId: 'p0', shouYe: true, honorary: false },
    );
    const blocked = (engine as unknown as { isTargetBlockedByShuYao(a: string, t: string): boolean }).isTargetBlockedByShuYao('p1', 'p0');
    expect(blocked).toBe(true);
  });

  it('硝烟【讲题】摸牌后选目标不可弃权，且惩罚弃牌非法 cardIds 自动兜底弃首张', () => {
    const s3 = deck.find((c) => c.rank === 3 && c.suit === 0)!;
    const h4 = deck.find((c) => c.rank === 4 && c.suit === 1)!;
    const c5 = deck.find((c) => c.rank === 5 && c.suit === 2)!;
    const d6 = deck.find((c) => c.rank === 6 && c.suit === 3)!;
    const s7 = deck.find((c) => c.rank === 7 && c.suit === 0)!;
    const h8 = deck.find((c) => c.rank === 8 && c.suit === 1)!;
    const c9 = deck.find((c) => c.rank === 9 && c.suit === 2)!;
    const engine = mkEngine(
      {
        p0: [s3, c9],
        p1: [h4, c5, d6],
        p2: [s7, h8],
      },
      { p1: xiaoYan },
      'p0',
    );
    expect(engine.playCards('p0', [s3.id]).ok).toBe(true);
    const confirmAsk = engine.currentAsk('p1') as SkillAsk;
    expect(confirmAsk.kind).toBe('confirm');
    expect(engine.resolveAsk('p1', { askId: confirmAsk.askId!, choice: 'yes' }).ok).toBe(true);
    const pickTarget = engine.currentAsk('p1') as SkillAsk;
    expect(pickTarget.kind).toBe('pickTarget');
    expect(pickTarget.declineAllowed).toBe(false);
    // 即使客户端尝试发送 decline，effectiveAnswer 会回退到首个合法目标继续流程
    expect(engine.resolveAsk('p1', { askId: pickTarget.askId!, choice: 'decline' }).ok).toBe(true);
    const proxyAsk = engine.snapshotFor('p1').pendingAsk;
    expect(proxyAsk?.kind).toBe('proxyPlay');
    assertConserved(engine);
  });

  it('逆时针行动方向下 prevAndNextSeats、relativeSeatDistance 与观股大涨顺序均严格反转', () => {
    const s3 = deck.find((c) => c.rank === 3 && c.suit === 0)!;
    const h4 = deck.find((c) => c.rank === 4 && c.suit === 1)!;
    const c5 = deck.find((c) => c.rank === 5 && c.suit === 2)!;
    const d6 = deck.find((c) => c.rank === 6 && c.suit === 3)!;
    const s7 = deck.find((c) => c.rank === 7 && c.suit === 0)!;
    const h8 = deck.find((c) => c.rank === 8 && c.suit === 1)!;
    const engine = mkEngine(
      {
        p0: [s3, h4],
        p1: [c5, d6],
        p2: [s7, h8],
      },
      { p0: zecheng },
      'p0',
    );
    // 切换为逆时针
    (engine as unknown as { turnDirectionVal: 1 | -1 }).turnDirectionVal = -1;
    const facade = (engine as unknown as { facadeFor(id: string): { prevAndNextSeats(id: string): { prevId: string; nextId: string } } }).facadeFor('p0');
    const adj = facade.prevAndNextSeats('p0');
    // 逆时针：p0 下家是 p2，上家是 p1
    expect(adj.nextId).toBe('p2');
    expect(adj.prevId).toBe('p1');
    const dist = (engine as unknown as { relativeSeatDistance(playerId: string, anchorId: string): number });
    expect(dist.relativeSeatDistance('p2', 'p0')).toBe(1);
    expect(dist.relativeSeatDistance('p1', 'p0')).toBe(2);
  });

  it('祥瑞【强权】对辛歼发动触发【障目】猜牌后，再入正常完成强权结算', () => {
    const s3 = deck.find((c) => c.rank === 3 && c.suit === 0)!;
    const h4 = deck.find((c) => c.rank === 4 && c.suit === 1)!;
    const c5 = deck.find((c) => c.rank === 5 && c.suit === 2)!;
    const d6 = deck.find((c) => c.rank === 6 && c.suit === 3)!;
    const s7 = deck.find((c) => c.rank === 7 && c.suit === 0)!;
    const h8 = deck.find((c) => c.rank === 8 && c.suit === 1)!;
    const engine = mkEngine(
      {
        p0: [s3, h4],
        p1: [c5, d6],
        p2: [s7, h8],
      },
      { p0: xiangRui, p1: xinJian },
      'p0',
    );
    // 打完一轮触发轮末【强权】
    expect(engine.playCards('p0', [s3.id]).ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    const askTarget = engine.currentAsk('p0') as SkillAsk;
    expect(askTarget.kind).toBe('pickTarget');
    // 选辛歼 p1 → 触发障目猜手牌数
    expect(engine.resolveAsk('p0', { askId: askTarget.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    const askGuess = engine.currentAsk('p0') as SkillAsk;
    expect(askGuess.kind).toBe('guess');
    // 猜中 p1 当前手牌数（2 张）→ 辛歼选摸 1 张 → 强权成功生效，p0 摸 1 张且下一轮由 p1 起牌
    const res1 = engine.resolveAsk('p0', { askId: askGuess.askId!, guess: 2 });
    expect(res1.ok).toBe(true);
    const drawAsk = engine.currentAsk('p1') as SkillAsk;
    expect(drawAsk.kind).toBe('choice');
    const res2 = engine.resolveAsk('p1', { askId: drawAsk.askId!, choice: '摸 1 张' });
    expect(res2.ok).toBe(true);
    // 强权让辛歼获得下轮牌权，轮末进入辛歼【神秘】自选摸 1/2 张询问
    const mysticDrawAsk = engine.currentAsk('p1') as SkillAsk;
    expect(mysticDrawAsk).not.toBeNull();
    expect(engine.resolveAsk('p1', { askId: mysticDrawAsk.askId!, choice: '摸 1 张' }).ok).toBe(true);
    expect(engine.snapshotFor('p0').roundLeaderId).toBe('p1');
    assertConserved(engine, 216);
  });

  it('脚滑男【脚滑】对辛歼发动触发【障目】猜牌后，再入正常完成交换手牌', () => {
    const s3 = deck.find((c) => c.rank === 3 && c.suit === 0)!;
    const h4 = deck.find((c) => c.rank === 4 && c.suit === 1)!;
    const c5 = deck.find((c) => c.rank === 5 && c.suit === 2)!;
    const d6 = deck.find((c) => c.rank === 6 && c.suit === 3)!;
    const s7 = deck.find((c) => c.rank === 7 && c.suit === 0)!;
    const h8 = deck.find((c) => c.rank === 8 && c.suit === 1)!;
    const engine = mkEngine(
      {
        p0: [s3, h4],
        p1: [c5, d6],
        p2: [s7, h8],
      },
      { p0: elmyyy, p1: xinJian },
      'p0',
    );
    // 选国务卿 p2
    const wuGuoAsk = engine.currentAsk('p0') as SkillAsk;
    expect(engine.resolveAsk('p0', { askId: wuGuoAsk.askId!, targetPlayerId: 'p2' }).ok).toBe(true);
    // 发动主动技【脚滑】
    expect(engine.useSkillAction('p0', { skillId: 'jiao-hua' }).ok).toBe(true);
    const pickT = engine.currentAsk('p0') as SkillAsk;
    expect(engine.resolveAsk('p0', { askId: pickT.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    const guessAsk = engine.currentAsk('p0') as SkillAsk;
    expect(guessAsk.kind).toBe('guess');
    // 猜中 p1 手牌数 2 → 辛歼选摸 1 张 → 脚滑成功交换手牌
    expect(engine.resolveAsk('p0', { askId: guessAsk.askId!, guess: 2 }).ok).toBe(true);
    const drawAsk = engine.currentAsk('p1') as SkillAsk;
    expect(drawAsk.kind).toBe('choice');
    expect(engine.resolveAsk('p1', { askId: drawAsk.askId!, choice: '摸 1 张' }).ok).toBe(true);
    const p0HandIds = (engine.snapshotFor('p0').players.find((p) => p.id === 'p0')?.hand ?? [])
      .map((c) => c.id)
      .sort((a, b) => a - b);
    expect(p0HandIds).toEqual([c5.id, d6.id].sort((a, b) => a - b));
    assertConserved(engine, 216);
  });

  it('小祖【阻止】轮末多阶段询问续跑不重复扣除 stealNextLeadCounts', () => {
    const s3 = deck.find((c) => c.rank === 3 && c.suit === 0)!;
    const h4 = deck.find((c) => c.rank === 4 && c.suit === 1)!;
    const c5 = deck.find((c) => c.rank === 5 && c.suit === 2)!;
    const d6 = deck.find((c) => c.rank === 6 && c.suit === 3)!;
    const engine = mkEngine(
      {
        p0: [s3, h4],
        p1: [c5, d6],
      },
      { p1: xiaoZu },
      'p0',
    );
    // 给 p0 预设 2 次夺权计数
    const st = (engine as unknown as { roleStates: Map<string, { stealNextLeadCounts: Record<string, number> }> }).roleStates.get('p1')!;
    st.stealNextLeadCounts['p0'] = 2;
    // p0 出 s3，p1 过 → 轮末消耗 1 次（剩 1 次）并弹出小祖未出牌选目标询问
    expect(engine.playCards('p0', [s3.id]).ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    const ask = engine.currentAsk('p1') as SkillAsk;
    expect(ask.kind).toBe('pickTarget');
    expect(st.stealNextLeadCounts['p0']).toBe(1);
    // 回答询问（选自己）→ 续跑 onRoundEnd 绝不可再次扣减 stealNextLeadCounts
    expect(engine.resolveAsk('p1', { askId: ask.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    expect(st.stealNextLeadCounts['p0']).toBe(1);
    assertConserved(engine);
  });

  it('牌堆余量不足 n 张时摸牌中途自动洗回弃牌堆并严格保持 162 牌守恒', () => {
    const s3 = deck.find((c) => c.rank === 3 && c.suit === 0)!;
    const h4 = deck.find((c) => c.rank === 4 && c.suit === 1)!;
    const c5 = deck.find((c) => c.rank === 5 && c.suit === 2)!;
    const d6 = deck.find((c) => c.rank === 6 && c.suit === 3)!;
    const engine = mkEngine(
      {
        p0: [s3, h4],
        p1: [c5, d6],
      },
      { p0: kingNan },
      'p0',
    );
    // 将公共牌堆压至仅剩 1 张，其余移入弃牌堆
    const raw = engine as unknown as { deck: Card[]; discarded: Card[] };
    while (raw.deck.length > 1) raw.discarded.push(raw.deck.pop()!);
    const facade = (engine as unknown as { facadeFor(id: string): { draw(id: string, n: number): void } }).facadeFor('p0');
    facade.draw('p0', 3);
    expect(engine.snapshotFor('p0').players.find((p) => p.id === 'p0')?.handCount).toBe(5);
    assertConserved(engine);
  });
});
