// 角色：莺酱（教谕院 · 女性，本体）—— 技能【信徒】+【感化】。
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

interface YingJiangState {
  gate: string | null;
}

const yingJiang: RoleDef = {
  id: 'ying-jiang',
  name: '莺酱',
  skills: [
    {
      id: 'xin-tu',
      name: '信徒',
      locked: true,
      timing: [SKILL_TIMING.GAME_START, SKILL_TIMING.PLAY_PHASE],
      description: '每局自带一个位于你上家的原生信徒（手牌下限为 3）。当你接到自己信徒的牌时，全体信徒摸一张手牌。',
    },
    {
      id: 'gan-hua',
      name: '感化',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '当你压牌或被压牌时，可以感化对方，在其上家召唤一个寄生信徒（初始手牌 3）。信徒和宿主可互相透视手牌，手牌数为 0 或直接被宿主接牌时寄生消失。',
    },
  ],
  setup(): YingJiangState {
    return { gate: null };
  },
  hooks: {
    onDeal(ctx) {
      ctx.game.summonBeliever({
        hostId: ctx.self.id,
        kind: 'native',
        initialCards: 3,
        minHand: 3,
      });
    },
    afterPlay(ctx) {
      const st = ctx.state as YingJiangState;
      const phys = ctx.game.lastPlayPhysicalId();
      const prev = ctx.game.prevTableOwnerId();

      const doSummonParasite = (targetId: string) => {
        const target = ctx.game.players().find((p) => p.id === targetId);
        const bid = ctx.game.summonBeliever({
          hostId: targetId,
          kind: 'parasitic',
          initialCards: 3,
        });
        if (bid) {
          ctx.game.announce(
            'ying-jiang',
            'gan-hua',
            `【感化】${ctx.self.name} 感化了 ${target?.name ?? targetId}，在其上家召唤了寄生信徒！`,
          );
        }
      };

      // 障目（辛歼）猜牌回调阶段
      if (st.gate) {
        const targetId = st.gate;
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'gan-hua', () => {
          st.gate = null;
          doSummonParasite(targetId);
        });
        if (g) {
          if (!('ask' in g)) st.gate = null;
          return g;
        }
        st.gate = null;
        doSummonParasite(targetId);
        return;
      }

      // 【信徒】（锁定技）：莺酱接到自己信徒的牌时，全体信徒摸一张手牌
      if (!ctx.answer && phys === ctx.self.id && prev && ctx.game.believerOwnerOf(prev) === ctx.self.id) {
        const believers = ctx.game.believersOf(ctx.self.id);
        if (believers.length > 0) {
          for (const id of believers) ctx.game.draw(id, 1);
          ctx.game.announce(
            'ying-jiang',
            'xin-tu',
            `【信徒】${ctx.self.name} 接到了信徒的牌，全体信徒（${believers.length} 名）各摸 1 张牌！`,
          );
        }
        return;
      }

      // 【感化】（可选技）：莺酱压牌或被压牌时，可感化真实对手（同一宿主上限 1 个）
      let targetId: string | null = null;
      if (phys === ctx.self.id && prev && prev !== ctx.self.id) {
        targetId = prev;
      } else if (prev === ctx.self.id && phys && phys !== ctx.self.id) {
        targetId = phys;
      }
      if (!targetId) return;
      if (ctx.game.eliminated(targetId)) return;
      if (ctx.game.isBeliever(targetId)) return;
      if (ctx.game.bpProtected(targetId)) return;
      if (ctx.game.hasParasiticBeliever(targetId)) return;

      const target = ctx.game.players().find((p) => p.id === targetId);
      const a = ctx.answer;
      if (!a) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `是否发动【感化】，在 ${target?.name ?? targetId} 上家召唤一个寄生信徒（初始手牌 3）？`,
          },
        };
      }
      if (a.choice === 'decline') return;
      if (a.choice === 'yes') {
        st.gate = targetId;
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'gan-hua', () => {
          st.gate = null;
          doSummonParasite(targetId!);
        });
        if (g) {
          if (!('ask' in g)) st.gate = null;
          return g;
        }
        st.gate = null;
        doSummonParasite(targetId);
      }
    },
  },
};

export default yingJiang;
