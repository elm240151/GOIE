// 角色：屿昕 Yuxin（教谕院 · 女性，本体）
// 【两面】对老师（教谕院）：当你出的牌被压时，可复制对方技能 2 回合（可叠加复制多名老师，共享次数与标记）。
//   对学生（前八席 + 群星署）：当你压对方牌时，可封锁对方技能 2 回合。
// 【档案】每轮开始（摸牌前）可选择跳过本轮（本轮不出牌，若为起牌者则顺延下家摸牌），自己摸 1 张牌并累积 1 个「档案」；
//   可随时消耗 4 个「档案」对任意存活他人发动【两面】。
// 【必胜】限定技（随时可点）：接下来的 6 回合无视接牌顺位（他人出牌有合法接牌即可抢先响应），
//   无限延续【两面】时长（暂停衰减）；6 回合结束后被踢出游戏。
import { getRoleMeta } from './meta';
import { ASK_TIMEOUT } from './skillTiming';
import type { HookContext, RoleDef } from './types';

interface YuxinState {
  archives: number;
  biShengUsed: boolean;
  roundSkipAsked: boolean;
  liangMianFlow: {
    kind: 'copy' | 'seal';
    targetId: string;
  } | null;
  spendFlow: boolean;
  gate?: { skillId: 'liang-mian' | 'dang-an'; targetId: string; spendArchive?: boolean } | null;
}

function isTeacherRole(roleId: string): boolean {
  return getRoleMeta(roleId).faction === 'teachers';
}

function applyLiangMian(ctx: HookContext, targetId: string): boolean {
  const target = ctx.game.players().find((p) => p.id === targetId);
  if (!target || ctx.game.eliminated(targetId)) return false;
  if (isTeacherRole(target.roleId)) {
    const ok = ctx.game.copyTeacherSkills(targetId, 2);
    if (ok) {
      ctx.game.announce('yuxin', 'liang-mian', `【两面】屿昕复制了 ${target.name}（老师）的技能 2 回合！`, {
        banner: true,
      });
    }
    return ok;
  }
  const ok = ctx.game.sealStudentSkills(targetId, 2);
  if (ok) {
    ctx.game.announce('yuxin', 'liang-mian', `【两面】屿昕封锁了 ${target.name}（学生）的技能 2 回合！`, {
      banner: true,
    });
  }
  return ok;
}

const yuxin: RoleDef = {
  id: 'yuxin',
  name: '屿昕',
  skills: [
    {
      id: 'liang-mian',
      name: '两面',
      description:
        '对老师（教谕院）：当你出的牌被压时，可复制其技能 2 回合（可叠加复制多名老师，共享次数与标记）；对学生（前八席/群星署）：当你压对方牌时，可封锁其技能 2 回合。',
    },
    {
      id: 'dang-an',
      name: '档案',
      description:
        '每轮开始时你可跳过本回合，摸 1 张牌并累积 1 个「档案」；可随时消耗 4 个「档案」，对任意一名其他角色发动【两面】。',
    },
    {
      id: 'bi-sheng',
      name: '必胜',
      description:
        '限定技：接下来的 6 回合你可以无视接牌顺位抢先接牌，并无限延续【两面】的持续时间；6 回合结束后你被踢出游戏。',
    },
  ],
  skillActions: [
    {
      skillId: 'dang-an',
      when: 'myTurn',
      anyTime: true,
      label: '消耗4档案发动两面',
      visible: (state: unknown) => ((state as YuxinState | undefined)?.archives ?? 0) >= 4,
    },
    {
      skillId: 'bi-sheng',
      when: 'myTurn',
      anyTime: true,
      label: '必胜（限定技）',
      remaining: (state: unknown) => ((state as YuxinState | undefined)?.biShengUsed ? 0 : 1),
    },
  ],
  setup(): YuxinState {
    return {
      archives: 0,
      biShengUsed: false,
      roundSkipAsked: false,
      liangMianFlow: null,
      spendFlow: false,
    };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as YuxinState;
      if (ctx.game.eliminated(ctx.self.id)) return;
      if (!st.roundSkipAsked) {
        st.roundSkipAsked = true;
        st.liangMianFlow = null;
        st.spendFlow = false;
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `【档案】是否跳过本回合？跳过则本轮不出牌，摸 1 张牌并累积 1 个档案（当前 ${st.archives} 个）`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      st.roundSkipAsked = false;
      if (ctx.answer?.choice === 'yes') {
        ctx.game.banPlayOnlyThisRound(ctx.self.id, {
          roleId: 'yuxin',
          skillId: 'dang-an',
          skillName: '档案',
          badgeLabel: '档案禁出',
        });
        ctx.game.draw(ctx.self.id, 1);
        st.archives++;
        ctx.game.announce('yuxin', 'dang-an', `【档案】屿昕跳过本回合，摸 1 张牌（档案：${st.archives}）`);
      }
    },

    afterPlay(ctx) {
      const st = ctx.state as YuxinState;
      if (ctx.game.eliminated(ctx.self.id)) return;

      if (st.gate?.skillId === 'liang-mian') {
        const { targetId } = st.gate;
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'liang-mian', () => {
          st.gate = null;
          applyLiangMian(ctx, targetId);
        });
        if (g) {
          if (st.gate && !('ask' in g)) st.gate = null;
          return g;
        }
        st.gate = null;
        return;
      }

      if (st.liangMianFlow) {
        const flow = st.liangMianFlow;
        st.liangMianFlow = null;
        if (ctx.answer?.choice === 'yes') {
          st.gate = { skillId: 'liang-mian', targetId: flow.targetId };
          const g = ctx.game.zhangMuCheck(ctx.self.id, flow.targetId, 'liang-mian', () => {
            st.gate = null;
            applyLiangMian(ctx, flow.targetId);
          });
          if (g) {
            if (st.gate && !('ask' in g)) st.gate = null;
            return g;
          }
          st.gate = null;
          applyLiangMian(ctx, flow.targetId);
        }
        return;
      }

      const prevOwner = ctx.game.prevTableOwnerId();
      const curOwner = ctx.game.roundLastPlayerId();
      if (!prevOwner || !curOwner || prevOwner === curOwner) return;

      // 情况 A：屿昕打出的牌被老师压住 → 可复制老师技能 2 轮
      if (prevOwner === ctx.self.id && ctx.game.canTarget(ctx.self.id, curOwner)) {
        const attacker = ctx.game.players().find((p) => p.id === curOwner);
        if (attacker && isTeacherRole(attacker.roleId)) {
          st.liangMianFlow = { kind: 'copy', targetId: curOwner };
          return {
            ok: true,
            ask: {
              kind: 'confirm',
              prompt: `【两面】你的牌被老师 ${attacker.name} 压住，是否复制其技能 2 回合？`,
              timeoutMs: ASK_TIMEOUT.QUICK,
            },
          };
        }
      }

      // 情况 B：屿昕压住学生的牌 → 可封锁学生技能 2 轮
      if (curOwner === ctx.self.id && ctx.game.canTarget(ctx.self.id, prevOwner)) {
        const victim = ctx.game.players().find((p) => p.id === prevOwner);
        if (victim && !isTeacherRole(victim.roleId)) {
          st.liangMianFlow = { kind: 'seal', targetId: prevOwner };
          return {
            ok: true,
            ask: {
              kind: 'confirm',
              prompt: `【两面】你压住了学生 ${victim.name} 的牌，是否封锁其技能 2 回合？`,
              timeoutMs: ASK_TIMEOUT.QUICK,
            },
          };
        }
      }
    },

    onSkillAction(ctx, req) {
      const st = ctx.state as YuxinState;
      if (ctx.game.eliminated(ctx.self.id)) return { ok: false, reason: '你已淘汰' };

      if (req.skillId === 'bi-sheng') {
        if (st.biShengUsed) return { ok: false, reason: '【必胜】每局游戏限用一次' };
        st.biShengUsed = true;
        ctx.game.activateBiSheng(6);
        ctx.game.announce(
          'yuxin',
          'bi-sheng',
          '【必胜】屿昕发动限定技！未来 6 回合无视接牌顺位且【两面】无限延续，6 回合后自动出局！',
          { banner: true },
        );
        return { ok: true };
      }

      if (req.skillId === 'dang-an') {
        if (st.gate?.skillId === 'dang-an') {
          const { targetId } = st.gate;
          const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'dang-an', () => {
            st.gate = null;
            if (st.archives >= 4 && applyLiangMian(ctx, targetId)) st.archives -= 4;
          });
          if (g) {
            if (st.gate && !('ask' in g)) st.gate = null;
            return g;
          }
          st.gate = null;
          return { ok: true };
        }
        if (!st.spendFlow) {
          if (st.archives < 4) return { ok: false, reason: '档案不足 4 个' };
          const candidates = ctx.game.eligibleTargets(ctx.self.id);
          if (candidates.length === 0) return { ok: false, reason: '场上暂无可选目标' };
          st.spendFlow = true;
          return {
            ok: true,
            ask: {
              kind: 'pickTarget',
              prompt: '【档案】消耗 4 个档案，选择一名其他角色对其发动【两面】',
              targetCandidates: candidates,
              declineAllowed: true,
            },
          };
        }

        st.spendFlow = false;
        if (ctx.answer?.choice === 'decline') return { ok: true };
        const tid = ctx.answer?.targetPlayerId ?? ctx.answer?.choice;
        if (!tid || st.archives < 4 || !ctx.game.canTarget(ctx.self.id, tid)) return { ok: true };
        st.gate = { skillId: 'dang-an', targetId: tid };
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'dang-an', () => {
          st.gate = null;
          if (st.archives >= 4 && applyLiangMian(ctx, tid)) st.archives -= 4;
        });
        if (g) {
          if (st.gate && !('ask' in g)) st.gate = null;
          return g;
        }
        st.gate = null;
        if (applyLiangMian(ctx, tid)) {
          st.archives -= 4;
        }
        return { ok: true };
      }
    },
  },
};

export default yuxin;
