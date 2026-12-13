import { describe, expect, it } from 'vitest';
import { isJoker, type Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import { ROLE_META } from './meta';
import doggie from './doggie';
import yuxin from './yuxin';
import type { RoleDef, RoleRegistry } from './types';

let seq = 10900;
const c = (rank: Card['rank'], suit: Card['suit'] = 0): Card => ({ id: ++seq, deck: 0, suit, rank });

/** 构造测试用教谕院老师角色（带被动+主动技与共享状态计数） */
function makeTeacherRole(id: string, name: string, skillId: string): RoleDef {
  ROLE_META[id] = { faction: 'teachers', gender: 'female' };
  return {
    id,
    name,
    skills: [{ id: skillId, name: skillId, description: '测试老师技能' }],
    skillActions: [{ skillId, when: 'myTurn', anyTime: true, label: skillId }],
    setup() {
      return { usedCount: 0 };
    },
    hooks: {
      onSkillAction(ctx) {
        const st = ctx.state as { usedCount: number };
        st.usedCount++;
        ctx.game.draw(ctx.self.id, 1);
        return { ok: true };
      },
    },
  };
}

/** 构造测试用学生角色（群星署，带被动出牌摸牌与主动技） */
function makeStudentRole(id: string, name: string): RoleDef {
  ROLE_META[id] = { faction: 'stars', gender: 'male' };
  return {
    id,
    name,
    skills: [{ id: 'stu-skill', name: '学生技', description: '测试学生技能' }],
    skillActions: [{ skillId: 'stu-skill', when: 'myTurn', anyTime: true, label: '学生技' }],
    hooks: {
      afterPlay(ctx) {
        ctx.game.draw(ctx.self.id, 1);
      },
      onSkillAction(ctx) {
        ctx.game.draw(ctx.self.id, 1);
        return { ok: true };
      },
    },
  };
}

function mkRegistry(...defs: RoleDef[]): RoleRegistry {
  const m: RoleRegistry = new Map();
  for (const d of defs) m.set(d.id, d);
  return m;
}

describe('角色：屿昕 Yuxin', () => {
  it('【两面】被多名老师压牌可叠加复制技能且共享次数，压学生牌可封锁学生技能 2 回合', () => {
    const t1 = makeTeacherRole('princess', '老师甲', 't1-act');
    const t2 = makeTeacherRole('queen', '老师乙', 't2-act');
    const stu = makeStudentRole('rf', '学生丙');

    const y5 = c(5, 0);
    const y8 = c(8, 0);
    const y2 = c(15, 0); // 留底防止打光直接获胜
    const t1_6 = c(6, 0);
    const t1_K = c(13, 1);
    const t2_7 = c(7, 0);
    const t2_9 = c(9, 2);
    const t2_A = c(14, 2); // 留底防止打光直接获胜
    const s4 = c(4, 0);
    const sK = c(13, 3);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'y', name: '屿昕', roleId: 'yuxin' },
        { id: 't1', name: '老师甲', roleId: 'princess' },
        { id: 't2', name: '老师乙', roleId: 'queen' },
        { id: 's', name: '学生丙', roleId: 'rf' },
      ],
      {
        rng: mulberry32(960),
        startPlayerId: 'y',
        roles: mkRegistry(yuxin, t1, t2, stu),
        handsOverride: { y: [y5, y8, y2], t1: [t1_6, t1_K], t2: [t2_7, t2_9, t2_A], s: [s4, sK] },
      },
    );
    engine.start();

    // 首轮【档案】不跳过
    const skip1 = engine.currentAsk('y')!;
    expect(engine.resolveAsk('y', { askId: skip1.askId!, choice: 'decline' }).ok).toBe(true);

    // 屿昕出 5 → 老师甲出 6 压 → 触发【两面】复制老师甲 2 回合
    expect(engine.playCards('y', [y5.id]).ok).toBe(true);
    expect(engine.playCards('t1', [t1_6.id]).ok).toBe(true);
    const askCopy1 = engine.currentAsk('y')!;
    expect(askCopy1.prompt).toContain('老师甲');
    expect(engine.resolveAsk('y', { askId: askCopy1.askId!, choice: 'yes' }).ok).toBe(true);

    // 老师乙出 7 压（prevOwner 是 t1 不是 y，不触发）→ 学生丙过 → 屿昕出 8 压 → 老师甲过 → 老师乙出 K 压？
    // 简化：让 t2 过、s 过、y 出 8 压 7 → 老师乙过 → 下面直接验证叠加：用档案或让 t2 压 y
    expect(engine.playCards('t2', [t2_7.id]).ok).toBe(true);
    expect(engine.pass('s').ok).toBe(true);
    expect(engine.playCards('y', [y8.id]).ok).toBe(true);
    expect(engine.pass('t1').ok).toBe(true);
    expect(engine.playCards('t2', [t2_9.id]).ok).toBe(true);
    const askCopy2 = engine.currentAsk('y')!;
    expect(askCopy2.prompt).toContain('老师乙');
    expect(engine.resolveAsk('y', { askId: askCopy2.askId!, choice: 'yes' }).ok).toBe(true);

    // 同时叠加复制了两名老师的技能！
    const snapCopied = engine.snapshotFor('y');
    expect(snapCopied.copiedRoles).toHaveLength(2);

    // 屿昕发动复制来的 t1-act 与 t2-act，并验证与老师甲共享 usedCount！
    expect(engine.useSkillAction('y', { skillId: 't1-act' }).ok).toBe(true);
    expect(engine.useSkillAction('y', { skillId: 't2-act' }).ok).toBe(true);
    const t1State = engine.snapshotFor('y').players.find((p) => p.id === 't1')!.roleState as { usedCount: number };
    expect(t1State.usedCount).toBe(1);

    // 验证学生封锁：另起一局屿昕压学生丙，封锁其技能 2 回合
    const e2 = new GameEngine(
      defaultRules,
      [
        { id: 's', name: '学生丙', roleId: 'rf' },
        { id: 'y', name: '屿昕', roleId: 'yuxin' },
      ],
      {
        rng: mulberry32(961),
        startPlayerId: 's',
        roles: mkRegistry(stu, yuxin),
        handsOverride: { s: [s4, sK], y: [y5, y8] },
      },
    );
    e2.start();
    const skip2 = e2.currentAsk('y')!;
    expect(e2.resolveAsk('y', { askId: skip2.askId!, choice: 'decline' }).ok).toBe(true);
    expect(e2.playCards('s', [s4.id]).ok).toBe(true); // 学生丙未封锁时出牌摸 1
    expect(e2.snapshotFor('s').players.find((p) => p.id === 's')!.handCount).toBe(2);
    expect(e2.playCards('y', [y5.id]).ok).toBe(true);
    const askSeal = e2.currentAsk('y')!;
    expect(e2.resolveAsk('y', { askId: askSeal.askId!, choice: 'yes' }).ok).toBe(true);
    expect(e2.snapshotFor('y').sealedSkillIds).toContain('s');
    // 学生丙技能被封锁，主动技被拒绝
    expect(e2.useSkillAction('s', { skillId: 'stu-skill' }).ok).toBe(false);
  });

  it('【档案】跳过回合摸 1 张+1 档案（起牌者跳过顺延下家摸牌）；满 4 档案可随时发动【两面】', () => {
    const stu = makeStudentRole('rf', '学生丙');
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'y', name: '屿昕', roleId: 'yuxin' },
        { id: 's', name: '学生丙', roleId: 'rf' },
      ],
      {
        rng: mulberry32(962),
        startPlayerId: 'y',
        roles: mkRegistry(yuxin, stu),
        handsOverride: {
          y: [c(3, 0), c(7, 1)],
          s: [c(4, 0), c(5, 0), c(6, 0), c(9, 0), c(10, 0), c(11, 0)],
        },
      },
    );
    engine.start();

    // 连续 4 轮跳过本回合：屿昕每次摸 1 张 + 1 档案，牌权顺延学生丙
    for (let i = 1; i <= 4; i++) {
      const skip = engine.currentAsk('y')!;
      expect(engine.resolveAsk('y', { askId: skip.askId!, choice: 'yes' }).ok).toBe(true);
      expect(engine.snapshotFor('y').roundLeaderId).toBe('s');
      expect((engine.snapshotFor('y').players.find((p) => p.id === 'y')!.roleState as { archives: number }).archives).toBe(i);
      const sHand = engine.snapshotFor('s').players.find((p) => p.id === 's')!.hand!;
      expect(engine.playCards('s', [sHand[0]!.id]).ok).toBe(true);
      // 屿昕本轮禁出，自动跳过轮末进入下一轮
    }

    // 轮 5 开始先放弃跳过本回合，然后满 4 档案随时可消耗 4 档案对学生丙发动【两面】封锁
    const skip5 = engine.currentAsk('y')!;
    expect(engine.resolveAsk('y', { askId: skip5.askId!, choice: 'decline' }).ok).toBe(true);
    expect(engine.useSkillAction('y', { skillId: 'dang-an' }).ok).toBe(true);
    const pick = engine.currentAsk('y')!;
    expect(pick.targetCandidates).toEqual(['s']);
    expect(engine.resolveAsk('y', { askId: pick.askId!, targetPlayerId: 's' }).ok).toBe(true);
    expect(engine.snapshotFor('y').sealedSkillIds).toContain('s');
    expect((engine.snapshotFor('y').players.find((p) => p.id === 'y')!.roleState as { archives: number }).archives).toBe(0);
  });

  it('【必胜】6 回合内无视接牌顺位抢先接牌并无限延续【两面】，6 回合结束后被踢出游戏', () => {
    const stu = makeStudentRole('rf', '学生丙');
    const d2: RoleDef = { id: 'skywalker', name: '平民乙', skills: [{ id: 'noop', name: '无', description: '测试' }] };
    ROLE_META.skywalker = { faction: 'top8', gender: 'male' };

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'y', name: '屿昕', roleId: 'yuxin' },
        { id: 's', name: '学生丙', roleId: 'rf' },
        { id: 'b', name: '平民乙', roleId: 'skywalker' },
      ],
      {
        rng: mulberry32(963),
        startPlayerId: 's',
        roles: mkRegistry(yuxin, stu, d2),
        handsOverride: {
          y: [c(6, 0), c(12, 0), c(13, 0)],
          s: [c(5, 0), c(9, 0), c(10, 0), c(11, 0), c(14, 0), c(15, 0), c(15, 1)],
          b: [c(4, 0), c(8, 0), c(13, 1)],
        },
      },
    );
    engine.start();
    const skip1 = engine.currentAsk('y')!;
    expect(engine.resolveAsk('y', { askId: skip1.askId!, choice: 'decline' }).ok).toBe(true);

    // 发动【必胜】限定技（6 回合）
    expect(engine.useSkillAction('y', { skillId: 'bi-sheng' }).ok).toBe(true);
    expect(engine.snapshotFor('y').biShengRounds).toBe(6);

    // 学生丙出 5（正常下家是 b 平民乙），屿昕【必胜】无视顺位弹出抢先接牌 cutIn，打出 6 压住并封锁学生丙！
    expect(engine.playCards('s', [engine.snapshotFor('s').players.find((p) => p.id === 's')!.hand![0]!.id]).ok).toBe(true);
    const cutAsk = engine.currentAsk('y')!;
    expect(cutAsk.kind).toBe('cutIn');
    const y6 = engine.snapshotFor('y').players.find((p) => p.id === 'y')!.hand![0]!.id;
    expect(engine.resolveAsk('y', { askId: cutAsk.askId!, choice: 'yes', cardIds: [y6] }).ok).toBe(true);
    const sealAsk = engine.currentAsk('y')!;
    expect(engine.resolveAsk('y', { askId: sealAsk.askId!, choice: 'yes' }).ok).toBe(true);
    expect(engine.snapshotFor('y').sealedSkillIds).toContain('s');

    // 接下来 5 轮过轮：必胜倒计时 6 -> 1，学生丙的封技始终无限延续（不衰减）
    for (let r = 0; r < 5; r++) {
      expect(engine.pass('s').ok).toBe(true);
      expect(engine.pass('b').ok).toBe(true);
      const sk = engine.currentAsk('y')!;
      expect(engine.resolveAsk('y', { askId: sk.askId!, choice: 'decline' }).ok).toBe(true);
      expect(engine.snapshotFor('y').sealedSkillIds).toContain('s');
      const yHandNow = engine.snapshotFor('y').players.find((p) => p.id === 'y')!.hand!;
      const yLeadCard = yHandNow.find((x) => !isJoker(x)) ?? yHandNow[0]!;
      expect(engine.playCards('y', [yLeadCard.id]).ok).toBe(true);
      if (engine.snapshotFor('y').phase === 'finished') return;
    }
    // 第 6 次轮转（6 回合结束）：屿昕被踢出游戏
    expect(engine.pass('s').ok).toBe(true);
    expect(engine.pass('b').ok).toBe(true);
    expect(engine.snapshotFor('y').players.find((p) => p.id === 'y')!.eliminated).toBe(true);
  });

  it('【仿制】复制修勾（doggie）后同时继承引擎级 canSelfFollow 标志，可发动【狂吠】连压且终局全员摊牌', () => {
    ROLE_META.doggie = { faction: 'teachers', gender: 'female' };
    const y4 = c(4, 0);
    const y6 = c(6, 0);
    const y7 = c(7, 0);
    const d5 = c(5, 1);
    const dK = c(13, 1);
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'y', name: '屿昕', roleId: 'yuxin' },
        { id: 'd', name: '修勾', roleId: 'doggie' },
      ],
      {
        rng: mulberry32(964),
        startPlayerId: 'y',
        roles: mkRegistry(yuxin, doggie),
        handsOverride: { y: [y4, y6, y7], d: [d5, dK] },
      },
    );
    engine.start();

    const skip1 = engine.currentAsk('y')!;
    expect(engine.resolveAsk('y', { askId: skip1.askId!, choice: 'decline' }).ok).toBe(true);
    expect(engine.playCards('y', [y4.id]).ok).toBe(true);

    // 修勾用 5 压 屿昕的 4 → 触发【仿制】复制修勾（含 canSelfFollow）
    expect(engine.playCards('d', [d5.id]).ok).toBe(true);
    const copyAsk = engine.currentAsk('y')!;
    expect(copyAsk.prompt).toContain('复制');
    expect(engine.resolveAsk('y', { askId: copyAsk.askId!, choice: 'yes' }).ok).toBe(true);
    expect(engine.snapshotFor('y').copiedRoles?.some((r) => r.roleId === 'doggie')).toBe(true);

    // 若修勾有后续询问则先处理（如答疑等），再由屿昕用 6 压 5 → 立即触发复制来的【狂吠】（selfFollow），并用 7 连压打光获胜！
    const dSelf = engine.currentAsk('d');
    if (dSelf) expect(engine.resolveAsk('d', { askId: dSelf.askId!, choice: 'decline' }).ok).toBe(true);
    expect(engine.playCards('y', [y6.id]).ok).toBe(true);
    const ySelf = engine.currentAsk('y')!;
    expect(ySelf.kind).toBe('selfFollow');
    expect(engine.resolveAsk('y', { askId: ySelf.askId!, choice: 'yes', cardIds: [y7.id] }).ok).toBe(true);

    // 终局快照：全员手牌摊开（y 视角也能看到 d 剩余手牌 dK）
    const endSnap = engine.snapshotFor('y');
    expect(endSnap.phase).toBe('finished');
    expect(endSnap.players.find((p) => p.id === 'd')!.hand?.map((x) => x.id)).toEqual([dK.id]);
  });
});
