// 角色：静仔 —— 双技能【懵懂】+【妄灾】（25-35.txt 第 29 号）。
// 【懵懂】若你一轮内没有出牌，轮末可以摸 1 张牌并累计 1 个「Jing」标记。
// 【妄灾】「Jing」累积到 X（X = 人数）时，可以令全场每人弃光手牌、摸回同样张数、再各摸 1 张
//         （2026-12-07 用户定稿：「重铸」= 弃光再摸回同样张数；额外那 1 张是**全场每人**都摸，
//          不是只有静仔摸）；发动后「Jing」清零。
import { ASK_TIMEOUT } from './skillTiming';
import { USAGE_SCOPE, type HookContext, type HookResult, type RoleDef, type SkillUsageLimit } from './types';

const MENG_DONG_PLAYED_LIMIT: SkillUsageLimit = {
  scope: USAGE_SCOPE.PER_ROUND,
  max: 1,
  poolKey: 'meng-dong-played',
};

interface JingZaiState {
  /** 「Jing」标记数 */
  marks: number;
  /** 本轮是否出过牌（含插队） */
  playedThisRound: boolean;
}

/** X = 游戏人数：攒够这么多个「Jing」就能发动【妄灾】 */
function threshold(ctx: HookContext): number {
  return Math.max(1, ctx.game.realPlayerCount());
}

const jingZai: RoleDef = {
  id: 'jing-zai',
  seatOrder: 29,
  name: '静仔',
  skills: [
    {
      id: 'meng-dong',
      name: '懵懂',
      description: '若你一轮内没有出牌，轮末可以摸 1 张牌并累计 1 个「Jing」标记',
    },
    {
      id: 'wang-zai',
      name: '妄灾',
      description:
        '「Jing」累积到 X（人数）时，可以令全场每人弃光手牌、摸回同样张数、再各摸 1 张（发动后标记清零）',
    },
  ],
  skillActions: [
    {
      skillId: 'wang-zai',
      when: 'myTurn',
      anyTime: true,
      label: '妄灾',
      // 攒够 X 个才能发动一次：显示能发几次
      remaining: (s, playerCount) => Math.floor((s as JingZaiState).marks / Math.max(1, playerCount)),
    },
  ],
  setup(): JingZaiState {
    return { marks: 0, playedThisRound: false };
  },
  hooks: {
    afterPlay(ctx) {
      const st = ctx.state as JingZaiState;
      // 出过牌（含插队/补打）就不算「一轮没出牌」
      if (ctx.game.lastPlayPhysicalId() === ctx.self.id) {
        st.playedThisRound = true;
        ctx.game.usage.consume('meng-dong', MENG_DONG_PLAYED_LIMIT);
      }
    },

    onRoundEnd(ctx): HookResult | void {
      const st = ctx.state as JingZaiState;
      if (ctx.game.eliminated(ctx.self.id)) return;
      // 第一拍：取本轮结果并复位（询问续跑时不重复复位）
      const played = !ctx.game.usage.canUse('meng-dong', MENG_DONG_PLAYED_LIMIT);
      if (!ctx.answer) st.playedThisRound = false;
      if (played) return;
      if (!ctx.answer) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `本轮你一张牌都没出，是否发动【懵懂】？摸 1 张并累计 1 个「Jing」（当前 ${st.marks}/${threshold(ctx)}）`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (ctx.answer.choice !== 'yes') return;
      ctx.game.draw(ctx.self.id, 1);
      st.marks++;
      ctx.game.announce('jing-zai', 'meng-dong', `【懵懂】摸 1 张，累计 ${st.marks} 个「Jing」`);
    },

    onSkillAction(ctx, req): HookResult | void {
      const st = ctx.state as JingZaiState;
      if (req.skillId !== 'wang-zai') return;
      const x = threshold(ctx);
      if (st.marks < x) return { ok: false, reason: `【妄灾】「Jing」还没攒够（${st.marks}/${x}）` };
      if (!ctx.answer) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `「Jing」已满 ${x} 个：是否发动【妄灾】？全场每人弃光手牌、摸回同样张数后再各摸 1 张`,
          },
        };
      }
      if (ctx.answer.choice !== 'yes') return;
      // 全场重铸：先记下每人的张数（弃牌后再读会变），再弃光、摸回 n + 1 张（统一跳过石化/血压/定向禁技/眠龙/见习/淑瑶庇护）
      const refill = ctx.game
        .players()
        .filter((p) => ctx.game.canSkillAffect(ctx.self.id, p.id, { includeSelf: true }))
        .map((p) => ({ id: p.id, n: ctx.game.handOf(p.id).length, ids: ctx.game.handOf(p.id).map((c) => c.id) }));
      for (const { id, ids } of refill) {
        if (ctx.game.phase() !== 'playing') break;
        if (ids.length > 0) ctx.game.discardFromHand(id, ids);
      }
      for (const { id, n } of refill) {
        if (ctx.game.phase() !== 'playing') break;
        ctx.game.draw(id, n + 1, { recastCount: n });
      }
      // 2026-12-07 用户定稿：只扣掉这次发动需要的 X 个，多余的「Jing」留着
      st.marks -= x;
      ctx.game.announce('jing-zai', 'wang-zai', `【妄灾】全场重铸手牌，各摸 1 张（扣 ${x} 个「Jing」）`);
    },
  },
};

export default jingZai;
