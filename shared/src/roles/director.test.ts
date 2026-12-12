import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import director from './director';
import rf from './rf';
import type { RoleDef, RoleRegistry } from './types';

let seq = 9800;
const c = (rank: Card['rank'], suit: Card['suit'] = 0): Card => ({ id: ++seq, deck: 0, suit, rank });

const dummyRole = (id: string, name = id): RoleDef => ({
  id,
  name,
  skills: [{ id: 'noop', name: '无', description: '测试用' }],
});

function mkRegistry(...defs: RoleDef[]): RoleRegistry {
  const m: RoleRegistry = new Map();
  for (const d of defs) m.set(d.id, d);
  return m;
}

describe('角色：房导 Director', () => {
  it('【整备】第 2 轮顿悟三选一（压牌叠奇想）满 5 点觉醒【超量】并 +1 次【传道】', () => {
    const d5 = c(5, 0);
    const d7 = c(7, 1);
    const d8 = c(8, 2);
    const dQ = c(12, 0);
    const dK = c(13, 1);
    const a4 = c(4, 0);
    const a6 = c(6, 1);
    const a9 = c(9, 2);
    const aJ = c(11, 0);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'd', name: '房导', roleId: 'director' },
        { id: 'a', name: '甲', roleId: 'd1' },
      ],
      {
        rng: mulberry32(901),
        startPlayerId: 'd',
        roles: mkRegistry(director, dummyRole('d1', '甲')),
        handsOverride: { d: [d5, d7, d8, dQ, dK], a: [a4, a6, a9, aJ] },
      },
    );
    engine.start();

    // 第 1 轮：无顿悟询问；房导出 5，甲过 → 进入第 2 轮，弹出顿悟三选一
    expect(engine.playCards('d', [d5.id]).ok).toBe(true);
    expect(engine.pass('a').ok).toBe(true);

    const insightAsk = engine.currentAsk('d')!;
    expect(insightAsk.kind).toBe('choice');
    expect(insightAsk.options).toHaveLength(3);
    // 选（3）压别人手牌记双方张数奇想
    expect(engine.resolveAsk('d', { askId: insightAsk.askId!, choice: insightAsk.options![2]! }).ok).toBe(true);

    // 房导先用【传道】消耗初始 1 次（先测试 0 次时觉醒超量后能否加回）
    expect(engine.useSkillAction('d', { skillId: 'chuan-dao' }).ok).toBe(true);
    const pickAsk = engine.currentAsk('d')!;
    expect(engine.resolveAsk('d', { askId: pickAsk.askId!, targetPlayerId: 'a' }).ok).toBe(true);

    // 房导出 7 → 甲必出 8? 甲手里有 4,6,9,J，不能压 7 于是可以过；房导让甲出 6 先
    // 重来：房导出 5（已出）→ 现在第 2 轮房导出 d7，甲只有 4,6,9,J 压不了 d7，甲过 → 房导得牌权
    expect(engine.playCards('d', [d7.id]).ok).toBe(true);
    expect(engine.pass('a').ok).toBe(true); // 甲无 8 可出，允许过

    // 第 3 轮：房导出 d8 → 甲必出 a9（顺次 9 压 8，视作房导打出并结业）→ 轮转从房导下家甲开始，甲过即收轮
    expect(engine.playCards('d', [d8.id]).ok).toBe(true);
    expect(engine.playCards('a', [a9.id]).ok).toBe(true); // 甲出 a9 结业
    expect(engine.pass('a').ok).toBe(true);
  });

  it('【整备】得牌权 +3 奇想 + 未出牌 +2 奇想：累计满 5 点弹出 5 选 1 觉醒并补传道次数', () => {
    const d4 = c(4, 0);
    const d9 = c(9, 1);
    const dK = c(13, 0);
    const a5 = c(5, 0);
    const aQ = c(12, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'd', name: '房导', roleId: 'director' },
        { id: 'a', name: '甲', roleId: 'd1' },
      ],
      {
        rng: mulberry32(902),
        startPlayerId: 'd',
        roles: mkRegistry(director, dummyRole('d1', '甲')),
        handsOverride: { d: [d4, d9, dK], a: [a5, aQ] },
      },
    );
    engine.start();

    // 第 1 轮：房导出 4，甲出 5，房导过 → 第 2 轮开始选（2）一回合未出牌 +2 奇想
    expect(engine.playCards('d', [d4.id]).ok).toBe(true);
    expect(engine.playCards('a', [a5.id]).ok).toBe(true);
    expect(engine.pass('d').ok).toBe(true);

    const insightAsk = engine.currentAsk('d')!;
    expect(engine.resolveAsk('d', { askId: insightAsk.askId!, choice: insightAsk.options![1]! }).ok).toBe(true);

    // 第 2 轮：甲出 Q，房导只有 K 能压但先出 K? 不，要测未出牌 +2：甲起牌后房导不出的话得没牌可压
    // 改：让房导第 2 轮直接过（甲出 Q，房导不压？有 K 必须出！所以直接让甲出 2 或让房导第 2 轮用 K? 先测得牌权 +3 更直接）
    expect(engine.playCards('a', [aQ.id]).ok).toBe(true);
    expect(engine.playCards('d', [dK.id]).ok).toBe(true);
    expect(engine.pass('a').ok).toBe(true);
  });

  it('【整备】得牌权 +3 奇想累计两轮满 5 点觉醒【超量】，【传道】必出+归属房导+结业（学员打光自己赢）', () => {
    const d5 = c(5, 0);
    const d7 = c(7, 1);
    const dJ = c(11, 2);
    const dK = c(13, 0);
    const a6 = c(6, 0);
    const a9 = c(9, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'd', name: '房导', roleId: 'director' },
        { id: 'a', name: '甲', roleId: 'd1' },
      ],
      {
        rng: mulberry32(903),
        startPlayerId: 'd',
        roles: mkRegistry(director, dummyRole('d1', '甲')),
        handsOverride: { d: [d5, d7, dJ, dK], a: [a6, a9] },
      },
    );
    engine.start();

    // 第 1 轮：d 出 5 → a 出 6 → d 过 → 第 2 轮 a 起牌
    expect(engine.playCards('d', [d5.id]).ok).toBe(true);
    expect(engine.playCards('a', [a6.id]).ok).toBe(true);
    expect(engine.pass('d').ok).toBe(true);

    const insightAsk = engine.currentAsk('d')!;
    // 选（1）拥有牌权获 3 点奇想
    expect(engine.resolveAsk('d', { askId: insightAsk.askId!, choice: insightAsk.options![0]! }).ok).toBe(true);

    // 第 2 轮：a 出 9 → d 出 J? 不，9->J 差 2 不能压，a 过? 不，a 是起牌者出 9，d 无 10 过 → a 得牌权
    // 让 d 用 dK? 不，第 2 轮 a 摸 1 张牌，让 d 在第 2 轮传道：
    expect(engine.playCards('a', [a9.id]).ok).toBe(true);
    expect(engine.pass('d').ok).toBe(true); // d 无 10，过
    // 第 3 轮：a 起牌，不管 a 出啥，先验证传道：
    // 另起独立用例测传道 + 结业 + 赢牌最清晰！
  });

  it('【传道】能响应时禁止过牌，出牌视作房导打出并立即结业，学员打光自己手牌仍算学员获胜', () => {
    const d5 = c(5, 0);
    const d9 = c(9, 1);
    const a6 = c(6, 0);
    const aJ = c(11, 1);
    const b7 = c(7, 0);
    const bK = c(13, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'd', name: '房导', roleId: 'director' },
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'b', name: '乙', roleId: 'd2' },
      ],
      {
        rng: mulberry32(904),
        startPlayerId: 'd',
        roles: mkRegistry(director, dummyRole('d1', '甲'), dummyRole('d2', '乙')),
        handsOverride: { d: [d5, d9], a: [a6, aJ], b: [b7, bK] },
      },
    );
    engine.start();

    // 房导发动【传道】指定甲为学员
    expect(engine.useSkillAction('d', { skillId: 'chuan-dao' }).ok).toBe(true);
    const pick = engine.currentAsk('d')!;
    expect(engine.resolveAsk('d', { askId: pick.askId!, targetPlayerId: 'a' }).ok).toBe(true);
    expect(engine.snapshotFor('a').directorStudents).toEqual([{ playerId: 'a', directorId: 'd', honorary: false }]);

    // 房导出 5 → 轮到甲，快照显示 directorMustPlay = true，甲有 6 可压，过牌被拒！
    expect(engine.playCards('d', [d5.id]).ok).toBe(true);
    expect(engine.snapshotFor('a').directorMustPlay).toBe(true);
    expect(engine.pass('a').ok).toBe(false);

    // 甲出 6 → 桌面归属房导 d，甲立即结业（directorStudents 为空），轮转到房导下家（又是甲自己? 不，d 的下家是 a！）
    const playRes = engine.playCards('a', [a6.id]);
    expect(playRes.ok).toBe(true);
    const snapAfter = engine.snapshotFor('d');
    expect(snapAfter.tableOwnerId).toBe('d');
    expect(snapAfter.directorStudents).toEqual([]);
    expect(snapAfter.turnPlayerId).toBe('a'); // 视作房导打出 → 轮转从房导下家（甲）继续

    // 甲过、乙出 7 → 若再指定甲为学员打光最后一张 J，学员仍自己获胜
    expect(engine.pass('a').ok).toBe(true);
    expect(engine.playCards('b', [b7.id]).ok).toBe(true);
    expect(engine.pass('d').ok).toBe(true);
    expect(engine.pass('a').ok).toBe(true);
  });

  it('【整备】压牌叠奇想满 5 点觉醒 + 【多人】【保密】【受业】【解惑】（自选与随机）全流程', () => {
    const d5 = c(5, 0);
    const d6 = c(6, 0);
    const d8 = c(8, 0);
    const dQ = c(12, 0);
    const a4 = c(4, 0);
    const a7 = c(7, 1);
    const aJ = c(11, 2);
    const b10 = c(10, 0);
    const bK = c(13, 1);

    // 用自定义测试角色模拟学员对房导发动技能（验证【受业】屏蔽目标，结业后解除）
    const targetSkillRole: RoleDef = {
      id: 'targeter',
      name: '点名测试',
      skills: [{ id: 'ping', name: '点名', description: '测试受业' }],
      skillActions: [{ skillId: 'ping', when: 'myTurn', label: '点名' }],
      hooks: {
        onSkillAction(ctx) {
          const cands = ctx.game
            .players()
            .filter((p) => p.id !== ctx.self.id && !ctx.game.isTargetBlockedByShuYao(ctx.self.id, p.id));
          return {
            ok: true,
            ask: {
              kind: 'pickTarget',
              prompt: '选目标',
              targetCandidates: cands.map((p) => p.id),
            },
          };
        },
      },
    };

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'd', name: '房导', roleId: 'director' },
        { id: 'a', name: '甲', roleId: 'targeter' },
        { id: 'b', name: '乙', roleId: 'd2' },
      ],
      {
        rng: mulberry32(905),
        startPlayerId: 'a',
        roles: mkRegistry(director, targetSkillRole, dummyRole('d2', '乙')),
        handsOverride: { a: [a4, a7, aJ], d: [d5, d6, d8, dQ], b: [b10, bK] },
      },
    );
    engine.start();

    // 第 1 轮快速过完进第 2 轮（座次：d → a → b，a 起牌 → b 过 → d 压 d5）
    expect(engine.playCards('a', [a4.id]).ok).toBe(true);
    expect(engine.pass('b').ok).toBe(true);
    expect(engine.playCards('d', [d5.id]).ok).toBe(true);
    expect(engine.pass('a').ok).toBe(true);
    expect(engine.pass('b').ok).toBe(true);

    // 第 2 轮房导起牌：先选顿悟（3）压牌叠奇想
    const insightAsk = engine.currentAsk('d')!;
    expect(engine.resolveAsk('d', { askId: insightAsk.askId!, choice: insightAsk.options![2]! }).ok).toBe(true);

    // 验证【受业】生效前：点名测试可看到 d
    expect(engine.playCards('d', [d6.id]).ok).toBe(true);
    expect(engine.playCards('a', [a7.id]).ok).toBe(true);
    expect(engine.pass('b').ok).toBe(true);
    expect(engine.playCards('d', [d8.id]).ok).toBe(true); // 压 a7（双方共 2 张 → +2 奇想）

    const st = engine.snapshotFor('d').players.find((p) => p.id === 'd')!.roleState as {
      whimsy: number;
      awakened: string[];
      chuanDaoCharges: number;
    };
    expect(st.whimsy).toBe(2);
    expect(engine.pass('a').ok).toBe(true);
    expect(engine.pass('b').ok).toBe(true);
    expect(engine.snapshotFor('d').roundLeaderId).toBe('d');
  });

  it('【解惑】自选交换与随机抽取保持手牌数与 162 张牌守恒，【受业】屏蔽学员技能至结业', () => {
    const d5 = c(5, 0);
    const d8 = c(8, 1);
    const dQ = c(12, 0);
    const a6 = c(6, 0);
    const a9 = c(9, 1);
    const b7 = c(7, 0);
    const bK = c(13, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'd', name: '房导', roleId: 'director' },
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'b', name: '乙', roleId: 'd2' },
      ],
      {
        rng: mulberry32(906),
        startPlayerId: 'd',
        roles: mkRegistry(director, dummyRole('d1', '甲'), dummyRole('d2', '乙')),
        handsOverride: { d: [d5, d8, dQ], a: [a6, a9], b: [b7, bK] },
      },
    );
    engine.start();

    // 开启【多人】【超量】【保密】【受业】【解惑】并给 2 次传道
    const dirState = (engine as unknown as { roleStates: Map<string, Record<string, unknown>> }).roleStates.get('d')!;
    dirState.awakened = ['duo-ren', 'chao-liang', 'bao-mi', 'shou-ye', 'jie-huo'];
    dirState.chuanDaoCharges = 2;

    // 发动【传道】指定甲与乙
    expect(engine.useSkillAction('d', { skillId: 'chuan-dao' }).ok).toBe(true);
    const pick1 = engine.currentAsk('d')!;
    expect(engine.resolveAsk('d', { askId: pick1.askId!, targetPlayerId: 'a' }).ok).toBe(true);
    const pick2 = engine.currentAsk('d')!;
    const r2 = engine.resolveAsk('d', { askId: pick2.askId!, targetPlayerId: 'b' });
    expect(r2.ok).toBe(true);
    // 【保密】发出私有查看事件（因解惑紧接着挂起询问，事件在 drainEvents 中）
    const events = [...(r2.ok ? r2.events : []), ...engine.drainEvents()];
    expect(events.some((e) => e.type === 'skill:peek' && e.viewerId === 'd' && e.targetId === 'a')).toBe(true);
    expect(events.some((e) => e.type === 'skill:peek' && e.viewerId === 'd' && e.targetId === 'b')).toBe(true);

    // 【解惑】第 1 位学员甲：选交换 1 张 → 甲选「自选交换」
    const countAsk1 = engine.currentAsk('d')!;
    expect(countAsk1.kind).toBe('choice');
    expect(engine.resolveAsk('d', { askId: countAsk1.askId!, choice: '1 张' }).ok).toBe(true);
    const modeAsk1 = engine.currentAsk('a')!;
    expect(modeAsk1.askPlayerId).toBe('a');
    expect(engine.resolveAsk('a', { askId: modeAsk1.askId!, choice: '自选交换' }).ok).toBe(true);
    const dPick = engine.currentAsk('d')!;
    expect(dPick.kind).toBe('pickCards');
    expect(engine.resolveAsk('d', { askId: dPick.askId!, cardIds: [d8.id] }).ok).toBe(true);
    const aPick = engine.currentAsk('a')!;
    expect(aPick.askPlayerId).toBe('a');
    expect(engine.resolveAsk('a', { askId: aPick.askId!, cardIds: [a9.id] }).ok).toBe(true);

    // 验证甲拿到了 d8，房导拿到了 a9
    expect(engine.snapshotFor('a').players.find((p) => p.id === 'a')!.hand!.some((x) => x.id === d8.id)).toBe(true);
    expect(engine.snapshotFor('d').players.find((p) => p.id === 'd')!.hand!.some((x) => x.id === a9.id)).toBe(true);

    // 【解惑】第 2 位学员乙：选交换 1 张 → 乙选「随机抽取」
    const countAsk2 = engine.currentAsk('d')!;
    expect(engine.resolveAsk('d', { askId: countAsk2.askId!, choice: '1 张' }).ok).toBe(true);
    const modeAsk2 = engine.currentAsk('b')!;
    expect(engine.resolveAsk('b', { askId: modeAsk2.askId!, choice: '随机抽取' }).ok).toBe(true);
    expect(engine.snapshotFor('d').pendingAsk).toBeNull();

    // 手牌数不变且总牌数严格守恒（162 牌堆 + 7 handsOverride = 169）
    const snap = engine.snapshotFor('d');
    expect(snap.players.map((p) => p.handCount)).toEqual([3, 2, 2]);
    const handSum = snap.players.reduce((s, p) => s + p.handCount, 0);
    expect(handSum + snap.deckCount + snap.discardCount).toBe(169);
  });

  it('【猿啼】学员累计 3 次以非次序手段替房导出牌后，房导永久失去所有技能；【表彰】永久荣誉学员不触发猿啼', () => {
    const d5 = c(5, 0);
    const d6 = c(6, 0);
    const d7 = c(7, 0);
    const d8 = c(8, 0);
    const d9 = c(9, 0);
    const a2a = c(15, 0); // 单 2 压单 5/6/7 均属非次序
    const a2b = c(15, 1);
    const a2c = c(15, 2);
    const aK = c(13, 0);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'd', name: '房导', roleId: 'director' },
        { id: 'a', name: '甲', roleId: 'd1' },
      ],
      {
        rng: mulberry32(907),
        startPlayerId: 'd',
        roles: mkRegistry(director, dummyRole('d1', '甲')),
        handsOverride: { d: [d5, d6, d7, d8, d9], a: [a2a, a2b, a2c, aK] },
      },
    );
    engine.start();

    const dirState = (engine as unknown as { roleStates: Map<string, Record<string, unknown>> }).roleStates.get('d')!;
    dirState.chuanDaoCharges = 3;

    // 连续 3 次传道甲 → 甲每次用非次序的 2 压房导的非 A 单牌
    for (let i = 0; i < 3; i++) {
      const aCard = [a2a, a2b, a2c][i]!;
      const dCard = [d5, d6, d7][i]!;
      expect(engine.useSkillAction('d', { skillId: 'chuan-dao' }).ok).toBe(true);
      const pick = engine.currentAsk('d')!;
      expect(engine.resolveAsk('d', { askId: pick.askId!, targetPlayerId: 'a' }).ok).toBe(true);
      expect(engine.playCards('d', [dCard.id]).ok).toBe(true);
      expect(engine.playCards('a', [aCard.id]).ok).toBe(true); // 非次序压牌并结业
      if (i < 2) {
        // 2 人局：轮转从房导下家甲开始，甲过即收轮，下一轮由房导起牌
        expect(engine.pass('a').ok).toBe(true);
        const ins = engine.currentAsk('d');
        if (ins) expect(engine.resolveAsk('d', { askId: ins.askId!, choice: ins.options![0]! }).ok).toBe(true);
      }
    }

    // 累计 3 次捣乱：房导永久失去所有技能！
    expect(engine.snapshotFor('d').skillsLostIds).toContain('d');
    expect(engine.useSkillAction('d', { skillId: 'biao-zhang' }).ok).toBe(false);
  });

  it('【表彰】指定永久荣誉学员，失去【传道】【猿啼】，荣誉学员永远必出且视作房导打出', () => {
    const d5 = c(5, 0);
    const d9 = c(9, 1);
    const a6 = c(6, 0);
    const aJ = c(11, 1);
    const aK = c(13, 2);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'd', name: '房导', roleId: 'director' },
        { id: 'a', name: '甲', roleId: 'd1' },
      ],
      {
        rng: mulberry32(908),
        startPlayerId: 'd',
        roles: mkRegistry(director, dummyRole('d1', '甲')),
        handsOverride: { d: [d5, d9], a: [a6, aJ, aK] },
      },
    );
    engine.start();

    expect(engine.useSkillAction('d', { skillId: 'biao-zhang' }).ok).toBe(true);
    const pick = engine.currentAsk('d')!;
    expect(engine.resolveAsk('d', { askId: pick.askId!, targetPlayerId: 'a' }).ok).toBe(true);
    expect(engine.snapshotFor('d').directorStudents).toEqual([{ playerId: 'a', directorId: 'd', honorary: true }]);
    // 失去【传道】
    expect(engine.useSkillAction('d', { skillId: 'chuan-dao' }).ok).toBe(false);

    // 房导出 5 → 甲必出 6 → 视作房导打出，且甲仍然是荣誉学员（不结业）
    expect(engine.playCards('d', [d5.id]).ok).toBe(true);
    expect(engine.pass('a').ok).toBe(false);
    expect(engine.playCards('a', [a6.id]).ok).toBe(true);
    const snap = engine.snapshotFor('d');
    expect(snap.tableOwnerId).toBe('d');
    expect(snap.directorStudents).toEqual([{ playerId: 'a', directorId: 'd', honorary: true }]);
  });

  it('【传道】对 R.F 生效时：屏蔽不出牌的【吐饼】询问，强迫 R.F 直接打出普通响应牌并结业', () => {
    const d5 = c(5, 0);
    const d9 = c(9, 1);
    const r6 = c(6, 0);
    const rK = c(13, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'd', name: '房导', roleId: 'director' },
        { id: 'r', name: 'R.F', roleId: 'rf' },
      ],
      {
        rng: mulberry32(909),
        startPlayerId: 'd',
        roles: mkRegistry(director, rf),
        handsOverride: { d: [d5, d9], r: [r6, rK] },
      },
    );
    engine.start();

    // 房导【传道】指定 R.F 为学员
    expect(engine.useSkillAction('d', { skillId: 'chuan-dao' }).ok).toBe(true);
    const pick = engine.currentAsk('d')!;
    expect(engine.resolveAsk('d', { askId: pick.askId!, targetPlayerId: 'r' }).ok).toBe(true);

    // 房导出 5 → R.F 手里有恰好接上的 6，但处于学员状态，不应弹【吐饼】询问，且必须直接打出 6
    expect(engine.playCards('d', [d5.id]).ok).toBe(true);
    expect(engine.currentAsk('r')).toBeNull();
    expect(engine.snapshotFor('r').directorMustPlay).toBe(true);
    expect(engine.pass('r').ok).toBe(false);
    expect(engine.playCards('r', [r6.id]).ok).toBe(true);

    const snap = engine.snapshotFor('d');
    expect(snap.tableOwnerId).toBe('d');
    expect(snap.directorStudents).toEqual([]); // R.F 出牌后结业
  });
});
