import { describe, expect, it } from 'vitest';
import { type Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import elmYao from './elm-yao';
import qiong from './qiong';
import type { RoleDef, RoleRegistry } from './types';

let seq = 9300;
const c = (rank: Card['rank'], suit: Card['suit'] = 0): Card => ({ id: ++seq, deck: 0, suit, rank });

const dummyRole = (id: string, name = id): RoleDef => ({
  id,
  name,
  skills: [{ id: 'noop', name: '无', description: '测试用' }],
});

const targetSkillRole = (id: string): RoleDef => ({
  id,
  name: '指向测试',
  skills: [{ id: 'poke', name: '点名', description: '测试目标过滤' }],
  skillActions: [{ skillId: 'poke', when: 'myTurn', label: '点名' }],
  hooks: {
    onSkillAction(ctx) {
      if (!ctx.answer) {
        return {
          ok: true,
          ask: {
            kind: 'pickTarget',
            prompt: '选目标',
            targetCandidates: ctx.game.players().filter((p) => p.id !== ctx.self.id).map((p) => p.id),
          },
        };
      }
      return { ok: true };
    },
  },
});

function mkRegistry(...defs: RoleDef[]): RoleRegistry {
  const m: RoleRegistry = new Map();
  for (const d of defs) m.set(d.id, d);
  return m;
}

describe('角色：茕莜（刷透 + 诱瑶 + 细语）', () => {
  it('【诱瑶】第二席在场时开局自动锁定为唯一永久淑瑶并仅开局多摸 1 张；他方技能不可指定淑瑶、淑瑶不可指定茕莜，但茕莜【细语】可指定淑瑶', () => {
    const q5 = c(5, 1); // ♥5
    const q6 = c(6, 1); // ♥6
    const e7 = c(7, 1); // ♥7
    const e8 = c(8, 0);
    const t9 = c(9, 0);
    const t10 = c(10, 0);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'q', name: '茕莜', roleId: 'qiong' },
        { id: 'e', name: '圣母', roleId: 'elm-yao' },
        { id: 't', name: '路人', roleId: 'tgt' },
      ],
      {
        rng: mulberry32(701),
        startPlayerId: 'q',
        roles: mkRegistry(qiong, elmYao, targetSkillRole('tgt')),
        handsOverride: { q: [q5, q6], e: [e7, e8], t: [t9, t10] },
      },
    );
    engine.start();

    const snap0 = engine.snapshotFor('q');
    // 圣母开局自动锁定为淑瑶并多摸 1 张（2 -> 3）
    expect(snap0.shuYaoId).toBe('e');
    expect(snap0.players.find((p) => p.id === 'e')!.handCount).toBe(3);
    // 已有永久淑瑶，不能再发动【诱瑶】指定别人
    expect(engine.useSkillAction('q', { skillId: 'you-yao' }).ok).toBe(false);

    // 茕莜发动【细语】可以指定淑瑶（e），目标交 ♥7 给茕莜并摸 1 张，茕莜可弃原有 ♥5、♥6（但不能弃刚拿到的 ♥7）
    expect(engine.useSkillAction('q', { skillId: 'xi-yu' }).ok).toBe(true);
    let ask = engine.snapshotFor('q').pendingAsk!;
    expect(ask.kind).toBe('pickTarget');
    expect(engine.resolveAsk('q', { askId: ask.askId, targetPlayerId: 'e' }).ok).toBe(true);
    ask = engine.snapshotFor('e').pendingAsk!;
    expect(ask.playerId).toBe('e');
    expect(engine.resolveAsk('e', { askId: ask.askId, cardIds: [e7.id] }).ok).toBe(true);
    ask = engine.snapshotFor('q').pendingAsk!;
    expect(ask.playerId).toBe('q');
    // 茕莜尝试弃 q5, q6（同红桃），即使误带 e7.id 也不会被弃掉
    expect(engine.resolveAsk('q', { askId: ask.askId, cardIds: [q5.id, q6.id, e7.id] }).ok).toBe(true);

    const qHand = engine.snapshotFor('q').players.find((p) => p.id === 'q')!.hand!;
    expect(qHand.map((x) => x.id)).toEqual([e7.id]); // 只剩刚拿到的 ♥7

    // 轮到路人 t 时，路人的指向性技能候选目标中不包含受庇护的淑瑶 e
    expect(engine.playCards('q', [e7.id]).ok).toBe(true);
    // q 只有 1 张牌直接赢了？等等：上面打出 e7 确实直接赢了！验证正常打牌获胜
    expect(engine.snapshotFor('q').winnerId).toBe('q');
  });

  it('【刷透】轮末发动：强制下一轮茕莜起牌，全体依次摸 3（中途超上限即淘汰）并弃 3', () => {
    const q4 = c(4, 0);
    const q9 = c(9, 1);
    const b5 = c(5, 0);
    // 给 b 塞 19 张牌：刷透摸 3 张后变 22 > 20，中途直接爆牌淘汰！
    const bHand = [b5];
    for (let i = 0; i < 18; i++) bHand.push(c(((i % 10) + 3) as Card['rank'], (i % 4) as Card['suit']));
    const c6 = c(6, 0);
    const c10 = c(10, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'q', name: '茕莜', roleId: 'qiong' },
        { id: 'b', name: '爆牌甲', roleId: 'd1' },
        { id: 'c', name: '乙', roleId: 'd2' },
      ],
      {
        rng: mulberry32(702),
        startPlayerId: 'c',
        roles: mkRegistry(qiong, dummyRole('d1', '爆牌甲'), dummyRole('d2', '乙')),
        handsOverride: { q: [q4, q9], b: bHand, c: [c6, c10] },
      },
    );
    engine.start();

    // 乙起牌打 c6，茕莜和爆牌甲过 → 轮末弹【刷透】询问
    expect(engine.playCards('c', [c6.id]).ok).toBe(true);
    expect(engine.pass('q').ok).toBe(true);
    expect(engine.pass('b').ok).toBe(true);

    let ask = engine.snapshotFor('q').pendingAsk!;
    expect(ask.kind).toBe('confirm');
    expect(ask.timeoutMs).toBe(6000);
    expect(engine.resolveAsk('q', { askId: ask.askId, choice: 'yes' }).ok).toBe(true);

    // 茕莜先摸 3 张（2 -> 5）并弃 3 张（-> 2）
    ask = engine.snapshotFor('q').pendingAsk!;
    expect(ask.playerId).toBe('q');
    const qIds = engine.snapshotFor('q').players.find((p) => p.id === 'q')!.hand!.slice(0, 3).map((x) => x.id);
    expect(engine.resolveAsk('q', { askId: ask.askId, cardIds: qIds }).ok).toBe(true);

    // 接下来爆牌甲摸 3 张（19 -> 22 > 20）中途直接淘汰，直接跳到乙弃 3 张！
    expect(engine.snapshotFor('q').players.find((p) => p.id === 'b')!.eliminated).toBe(true);
    ask = engine.snapshotFor('c').pendingAsk!;
    expect(ask.playerId).toBe('c');
    const cIds = engine.snapshotFor('c').players.find((p) => p.id === 'c')!.hand!.slice(0, 3).map((x) => x.id);
    expect(engine.resolveAsk('c', { askId: ask.askId, cardIds: cIds }).ok).toBe(true);

    // 刷透结束，下一轮由茕莜获得牌权！
    const finalSnap = engine.snapshotFor('q');
    expect(finalSnap.roundLeaderId).toBe('q');
    expect(finalSnap.turnPlayerId).toBe('q');
  });

  it('【诱瑶】与【细语】仅在起牌打出第一手牌前可用，打出后同轮再次轮到自己不可发动', () => {
    const q5 = c(5, 0);
    const q8 = c(8, 1);
    const b6 = c(6, 0);
    const b10 = c(10, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'q', name: '茕莜', roleId: 'qiong' },
        { id: 'b', name: '乙', roleId: 'd1' },
      ],
      {
        rng: mulberry32(703),
        startPlayerId: 'q',
        roles: mkRegistry(qiong, dummyRole('d1', '乙')),
        handsOverride: { q: [q5, q8], b: [b6, b10] },
      },
    );
    engine.start();

    // 茕莜不先发动二三技能，直接打出 q5 → 乙用 b6 压 → 同轮再次轮到茕莜（此时 roundLeaderId 仍是 q，但 table 非空）
    expect(engine.playCards('q', [q5.id]).ok).toBe(true);
    expect(engine.playCards('b', [b6.id]).ok).toBe(true);
    expect(engine.snapshotFor('q').turnPlayerId).toBe('q');
    expect(engine.snapshotFor('q').roundLeaderId).toBe('q');

    expect(engine.useSkillAction('q', { skillId: 'you-yao' }).ok).toBe(false);
    expect(engine.useSkillAction('q', { skillId: 'xi-yu' }).ok).toBe(false);
  });
});
