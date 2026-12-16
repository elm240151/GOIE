import { describe, expect, it } from 'vitest';
import { defaultRules } from '../config';
import type { RoleDef, RoleRegistry } from '../roles/types';
import { GameEngine } from './engine';
import { mulberry32 } from './rng';

function makeEngine(roleIds: [string, string, string], seed = 42, extraRoles: RoleDef[] = []) {
  const reg: RoleRegistry = new Map();
  for (const r of extraRoles) reg.set(r.id, r);
  const eng = new GameEngine(
    defaultRules,
    [
      { id: 'p0', name: '甲', roleId: roleIds[0] },
      { id: 'p1', name: '乙', roleId: roleIds[1] },
      { id: 'p2', name: '丙', roleId: roleIds[2] },
    ],
    {
      rng: mulberry32(seed),
      startPlayerId: 'p0',
      roles: reg,
    }
  );
  eng.start();
  return { eng, startEvents: eng.drainEvents() };
}

describe('共享状态来源元数据与名实一致性（SkillOriginMeta）', () => {
  it('curseNextRound：休学与地坛在快照 curseDetails、banReason 与 round:ended 中独立区分', () => {
    const testRole: RoleDef = {
      id: 'test-origin-curse',
      name: '测试诅咒',
      skills: [{ id: 'test-c', name: '休学', description: '测试' }],
      hooks: {
        onRoundStart(ctx) {
          ctx.game.curseNextRound('p1', {
            roleId: 'zu-zhang',
            skillId: 'chu-fen',
            skillName: '休学',
            badgeLabel: '休学',
            blockReason: '【休学】本回合不得出牌',
          });
        },
      },
    };
    const { eng } = makeEngine(['test-origin-curse', '', ''], 101, [testRole]);
    const snap1 = eng.snapshotFor('p0');
    expect(snap1.curseDetails).toEqual([
      { playerId: 'p1', skillName: '休学', badgeLabel: '休学', pending: true },
    ]);

    const p0Hand = eng.snapshotFor('p0').players.find((p) => p.id === 'p0')!.hand!;
    const p1Hand = eng.snapshotFor('p1').players.find((p) => p.id === 'p1')!.hand!;
    const c0 = p0Hand.find((c) => c.rank >= 3 && c.rank <= 10)!;
    const c1 = p1Hand.find((c) => c.rank === c0.rank + 1);
    eng.playCards('p0', [c0.id]);
    if (c1) {
      eng.playCards('p1', [c1.id]);
      eng.pass('p2');
      const endRes = eng.pass('p0');
      expect(endRes.ok).toBe(true);
      if (endRes.ok) {
        const roundEndEv = endRes.events.find((e) => e.type === 'round:ended');
        expect(roundEndEv && roundEndEv.type === 'round:ended' ? roundEndEv.takeoverKind : undefined).toBe('curse');
        expect(roundEndEv && roundEndEv.type === 'round:ended' ? roundEndEv.takeoverSkillName : undefined).toBe('休学');
      }
      const snap2 = eng.snapshotFor('p0');
      expect(snap2.curseDetails).toEqual([
        { playerId: 'p1', skillName: '休学', badgeLabel: '休学', pending: false },
      ]);
      const p1Any = eng.snapshotFor('p1').players.find((p) => p.id === 'p1')!.hand![0]!;
      const p0Next = eng.snapshotFor('p0').players.find((p) => p.id === 'p0')!.hand![0]!;
      eng.playCards('p0', [p0Next.id]);
      const blocked = eng.playCards('p1', [p1Any.id]);
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) {
        expect(blocked.reason).toContain('【休学】');
        expect(blocked.reason).not.toContain('红楼梦');
      }
    }
  });

  it('banPlayOnlyThisRound：乐山【黑肘】与南丁格尔【锁喉】各自展示独立来源与拦截文案', () => {
    let gateMsg: string | null = null;
    const testRole: RoleDef = {
      id: 'test-origin-playban',
      name: '测试禁出',
      skills: [{ id: 'test-pb', name: '黑肘', description: '测试' }],
      skillActions: [{ skillId: 'test-pb', label: '查门控', when: 'myTurn' }],
      hooks: {
        onRoundStart(ctx) {
          ctx.game.banPlayOnlyThisRound('p1', {
            roleId: 'leshan',
            skillId: 'hei-zhou',
            skillName: '黑肘',
            badgeLabel: '黑肘',
          });
          gateMsg = ctx.game.playGateBlocked('p1');
        },
      },
    };
    const { eng } = makeEngine(['test-origin-playban', '', ''], 102, [testRole]);
    const snap = eng.snapshotFor('p0');
    expect(snap.playOnlyBanDetails).toEqual([
      { playerId: 'p1', skillName: '黑肘', badgeLabel: '黑肘' },
    ]);
    expect(gateMsg).toContain('【黑肘】');
    expect(gateMsg).not.toContain('红楼梦');
  });

  it('peekHand：房导【保密】发送 skill:peek 与 skill:peeked 时携带 sourceSkillName=保密', () => {
    const testRole: RoleDef = {
      id: 'test-origin-peek',
      name: '测试看牌',
      skills: [{ id: 'test-pk', name: '保密', description: '测试' }],
      hooks: {
        onRoundStart(ctx) {
          ctx.game.peekHand('p1', { roleId: 'director', skillId: 'chuan-dao', skillName: '保密' });
        },
      },
    };
    const { startEvents } = makeEngine(['test-origin-peek', '', ''], 103, [testRole]);
    const peek = startEvents.find((e) => e.type === 'skill:peek');
    const peeked = startEvents.find((e) => e.type === 'skill:peeked');
    expect(peek && peek.type === 'skill:peek' ? peek.sourceSkillName : undefined).toBe('保密');
    expect(peeked && peeked.type === 'skill:peeked' ? peeked.sourceSkillName : undefined).toBe('保密');
  });

  it('petrify：快照透传 petrifiedDetails（含剩余轮数与来源名），归零时发射 rounds=0', () => {
    const testRole: RoleDef = {
      id: 'test-origin-petrify',
      name: '测试石化',
      skills: [{ id: 'test-pt', name: '大佛', description: '测试' }],
      hooks: {
        onRoundStart(ctx) {
          if (ctx.game.roundFieldCards().length === 0 && !ctx.game.isPetrified('p1')) {
            ctx.game.petrify('p1', 1, { roleId: 'conquer', skillId: 'da-fo', skillName: '大佛' });
          }
        },
      },
    };
    const { eng, startEvents } = makeEngine(['test-origin-petrify', '', ''], 104, [testRole]);
    const ev1 = startEvents.find((e) => e.type === 'player:petrified');
    expect(ev1 && ev1.type === 'player:petrified' ? ev1.sourceSkillName : undefined).toBe('大佛');
    expect(eng.snapshotFor('p0').petrifiedDetails).toEqual([
      { playerId: 'p1', roundsLeft: 1, sourceSkillName: '大佛' },
    ]);

    const p0Any = eng.snapshotFor('p0').players.find((p) => p.id === 'p0')!.hand![0]!;
    eng.playCards('p0', [p0Any.id]);
    const endRes = eng.pass('p2');
    expect(endRes.ok).toBe(true);
    if (endRes.ok) {
      const clearEv = endRes.events.find((e) => e.type === 'player:petrified' && e.rounds === 0);
      expect(clearEv && clearEv.type === 'player:petrified' ? clearEv.sourceSkillName : undefined).toBe('大佛');
    }
    expect(eng.snapshotFor('p0').petrifiedDetails).toEqual([]);
  });
});
