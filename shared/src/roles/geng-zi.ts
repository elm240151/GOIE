// 角色：耿子（教谕院 · 女老师）—— 技能【拙算】【自疑】。
// 定稿口径（2026-12-31 用户确认）：
// ·【拙算】锁定技：
//   - 初始手牌 17 张（先手 20 张），常驻手牌上限 30 张；
//   - 当手牌数为全场最多（含并列最多，按服务端真实手牌数判）时：
//     ① 轮末获得牌权时改为摸 2 张牌（非全场最多时降回常规 1 张）；
//     ② 每回合第一次出牌采用完整斗地主出牌规则（王不当百搭、4 张起炸、光三非炸弹、豁免留 2/留 3、
//        倒序同步反转点数大小；不限恰好大一级，任意更大同型即可压；支持单王小<大、对子、光三、三带一/二、
//        顺子≥5、连对≥3 对、飞机不带/带单/带对、四带两单/两对、4 张+炸弹、王炸）；
//        其余玩家面对斗地主专属牌型（光三/三带/飞机/四带二）除界柱/轴承/玊等技能外只能炸掉，王炸最大不可被炸；
//     ③ 本回合第二次及以后出牌（或手牌非全场最多时）恢复普通干瞪眼规则（3 张起炸）。
// ·【自疑】锁定触发（非亡语）：
//   - 轮到耿子自己面对当前桌面牌时，若其手牌数为全场最多（含并列）且此时无任何合法响应
//     （含本轮尚未使用的【拙算】斗地主规则），则摸 1 张牌（随后正常过牌或出新摸到的牌）；
//   - 若存在合法响应则不触发，手动点过牌也无需摸牌。
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const gengZi: RoleDef = {
  id: 'geng-zi',
  name: '耿子',
  handLimit: 30,
  initialHandFirst: 20,
  initialHandOther: 17,
  gengZiDdz: true,
  skills: [
    {
      id: 'zhuo-suan',
      name: '拙算',
      locked: true,
      timing: [SKILL_TIMING.GAME_START, SKILL_TIMING.DRAW_PHASE, SKILL_TIMING.PLAY_PHASE],
      description:
        '锁定技。初始手牌 17 张（先手 20 张），常驻手牌上限 30 张。当你手牌数为全场最多（含并列）时：获得牌权摸 2 张牌（非最多时摸 1 张）；每回合第一次出牌获得完整斗地主出牌规则（王不当百搭、4 张起炸、豁免留 2，含光三/三带一/三带二/飞机/四带二/王炸，王炸最大不可被炸）。',
    },
    {
      id: 'zi-yi',
      name: '自疑',
      locked: true,
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '锁定技。轮到你响应当前桌面牌时，若你手牌数为全场最多（含并列）且无任何合法响应（含当前可用的斗地主规则），你摸 1 张牌；有合法响应时可主动过牌且不摸牌。',
    },
  ],
  hooks: {
    onTurnStart(ctx) {
      if (ctx.answer) return;
      if (ctx.game.eliminated(ctx.self.id)) return;
      if (ctx.game.turnPlayerId() !== ctx.self.id) return;
      if (!ctx.game.table()) return;
      if (!ctx.game.isMaxHand(ctx.self.id)) return;
      if (ctx.game.hasLegalResponse(ctx.self.id)) return;
      ctx.game.draw(ctx.self.id, 1);
      ctx.game.announce('geng-zi', 'zi-yi', `【自疑】${ctx.self.name} 无法响应当前牌面，摸 1 张牌`);
    },
  },
};

export default gengZi;
