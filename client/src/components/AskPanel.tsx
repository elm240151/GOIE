// 技能询问：折叠条 + 底部应答抽屉（2026-12-06 用户反馈：询问不能挡住别人刚出的牌）。
// 简单询问（确认）在条上直接应答；需要选择/多步的询问**自动展开**抽屉（2026-12-08 用户反馈：
// 「展开应答」这一步很多余），抽屉可以收起再看牌桌。询问到达时座位/技能条发光 + 短提示音（可静音）。
// 先后顺序（用户定稿）：先在牌桌出牌区看到刚打出的牌，1.1s 后才出现询问条（见 ASK_SHOW_DELAY_MS）。
// 询问完整载荷由服务端定向发送（game:skill-ask），超时服务端自动按弃权处理。
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getRole,
  JOKER_BIG,
  JOKER_SMALL,
  RANK_2,
  RANK_3,
  suitChoices,
  type Card as CardT,
  type CardRank,
  type Combo,
  type DevCardSpec,
  type SkillAsk,
  type Suit,
} from '@gdys/shared';
import { playableWithWild } from '../wild';
import { useStore } from '../store';
import { STR } from '../strings';
import Card from './Card';
import DragSortCards from './DragSortCards';

/** 自定义摸牌（Elm）选牌网格：4 花色 × 3~2 全部点数 + 大小王（虚拟牌面，仅用于展示与选择） */
const DEV_SWAP_GRID: DevCardSpec[] = [
  ...Array.from({ length: 4 }, (_, suit) =>
    Array.from({ length: RANK_2 - RANK_3 + 1 }, (_, i) => ({ suit: suit as Suit, rank: RANK_3 + i })),
  ).flat(),
  { joker: JOKER_SMALL },
  { joker: JOKER_BIG },
];

/** 提示音开关（localStorage 持久化；沙箱 iframe 读不到时按开启处理） */
const SOUND_KEY = 'gdys.askSound';

function readSoundOn(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

function writeSoundOn(on: boolean) {
  try {
    localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
  } catch {
    /* 忽略：隐私模式/沙箱下不持久化 */
  }
}

/** 短促「叮」：WebAudio 合成，不引入音频文件；浏览器拦截自动播放时静默失败 */
let dingCtx: AudioContext | null = null;

function playDing() {
  try {
    const w = window as unknown as { webkitAudioContext?: typeof AudioContext };
    const Ctx = window.AudioContext ?? w.webkitAudioContext;
    if (!Ctx) return;
    // 复用同一个 AudioContext：每次新建会撞浏览器「页面内上下文数」上限
    dingCtx ??= new Ctx();
    if (dingCtx.state === 'suspended') void dingCtx.resume();
    const osc = dingCtx.createOscillator();
    const gain = dingCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    const t0 = dingCtx.currentTime;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.16, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
    osc.connect(gain);
    gain.connect(dingCtx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.22);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  } catch {
    /* 忽略 */
  }
}

/** 从提示文案里提取【技能名】，取不到就显示通用标题 */
function skillTagOf(prompt: string): string | null {
  const m = /【(.+?)】/.exec(prompt);
  return m?.[1] ?? null;
}

/** 倒计时（秒）：用询问自带超时毫秒数 */
function useAskCountdown(ask: SkillAsk | null): number | null {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!ask?.timeoutMs) {
      setLeft(null);
      return;
    }
    const deadline = Date.now() + ask.timeoutMs;
    setLeft(Math.max(0, Math.ceil(ask.timeoutMs / 1000)));
    const t = setInterval(() => {
      const l = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setLeft(l);
      if (l <= 0) clearInterval(t);
    }, 250);
    return () => clearInterval(t);
  }, [ask]);
  return left;
}

/** 选牌网格（pickCards / 插队用手牌）；hidden = 盲抽只看牌背（如骚骚摸对面牌） */
function PickGrid({
  cards,
  picked,
  onToggle,
  hidden,
}: {
  cards: readonly CardT[];
  picked: number[];
  onToggle: (id: number) => void;
  hidden?: boolean;
}) {
  return (
    <div className="ask-cards">
      {cards.map((c) =>
        hidden ? (
          <button
            key={c.id}
            type="button"
            className={`cardback ${picked.includes(c.id) ? 'cardback-selected' : ''}`}
            onClick={() => onToggle(c.id)}
            title={STR.game.cardBack}
          />
        ) : (
          <Card key={c.id} card={c} selected={picked.includes(c.id)} onClick={() => onToggle(c.id)} />
        ),
      )}
    </div>
  );
}

/** 询问出现前的空档：先让「刚打出的牌」在牌桌上落定，再弹询问（2026-12-06 用户：先看牌再决定） */
const ASK_SHOW_DELAY_MS = 1100;

export default function AskPanel() {
  const ask = useStore((s) => s.skillAsk);
  const snap = useStore((s) => s.snap);
  const myId = useStore((s) => s.myId);
  const answerSkill = useStore((s) => s.answerSkill);
  const giveGiven = useStore((s) => s.giveGiven);
  const giveUndo = useStore((s) => s.giveUndo);
  const left = useAskCountdown(ask);

  // 退场两阶段：淡出期间继续渲染最后一份询问（last），0.25s 后卸载
  const [last, setLast] = useState<SkillAsk | null>(ask);
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (ask) {
      setLast(ask);
      setClosing(false);
      return;
    }
    if (!last) return;
    setClosing(true);
    const t = setTimeout(() => {
      setLast(null);
      setClosing(false);
      setShown(false);
    }, 250);
    return () => clearTimeout(t);
  }, [ask]);

  // 先出牌、后询问：刚有牌落桌时，先静默 ASK_SHOW_DELAY_MS 让牌桌把上一手渲染出来
  const [shown, setShown] = useState(false);
  const askId = ask?.askId;
  const lastPlayAt = useStore((s) => s.lastPlayAt);
  useEffect(() => {
    if (!askId || shown) return;
    const justPlayed = Date.now() - lastPlayAt < 1200;
    const t = setTimeout(() => setShown(true), justPlayed ? ASK_SHOW_DELAY_MS : 0);
    return () => clearTimeout(t);
  }, [askId, shown, lastPlayAt]);

  const myHand = useMemo(() => snap?.players.find((p) => p.id === myId)?.hand ?? [], [snap, myId]);
  const [picked, setPicked] = useState<number[]>([]);
  /** 分配面板（星劫【水题】）：目标玩家 id → 分给他几张（只定数量，哪张随机） */
  const [alloc, setAlloc] = useState<Record<string, number>>({});
  /** 逐张指定面板（公主【大风】）：牌 id → 目标玩家 id */
  const [dist, setDist] = useState<Record<number, string>>({});
  /** 【大风】是否展开「分开给」：默认一键全给一个人 */
  const [split, setSplit] = useState(false);
  /** 【大风】拖拽模式的兜底：改用点选面板 */
  const [usePanel, setUsePanel] = useState(false);
  /** 星枢（嘟嘟可）排序：当前牌序（空 = 还没动过，用引擎给的顺序） */
  const [sortOrder, setSortOrder] = useState<number[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [soundOn, setSoundOn] = useState(readSoundOn);
  const soundRef = useRef(soundOn);
  soundRef.current = soundOn;

  // 每次新询问：重置选择、**始终先弹窄条**（不自动展开——展开会盖住自己的手牌，2026-12-08 用户反馈）
  const askKey = ask?.askId ?? '';
  useEffect(() => {
    setPicked([]);
    setAlloc({});
    setDist({});
    setSplit(false);
    setUsePanel(false);
    setSortOrder([]);
    setExpanded(false);
    if (!askKey) return;
    if (soundRef.current) playDing();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askKey]);

  // 无名【插队】：直接把「能接的组合」列成按钮，一点即接（原来要先展开、再点牌、再点确定）
  const me = snap?.players.find((p) => p.id === myId);
  const myRole = getRole(me?.roleId ?? '');
  const rev = snap?.orderReversed ?? false;
  const table = snap?.table ?? null;
  const cutInCombos = useMemo<Combo[]>(() => {
    if (last?.kind !== 'cutIn' || !table) return [];
    const tableSuits = new Set<number>();
    for (const c of table.cards) for (const s of suitChoices(c)) tableSuits.add(s);
    return playableWithWild(myHand, table, rev, myRole?.soloJoker ?? false, myRole?.mystic ?? false, myRole?.wildRanks)
      .filter((c) => c.cards.some((card) => suitChoices(card).some((s) => tableSuits.has(s))))
      .slice(0, 12);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last?.askId, table, myHand, rev, myRole]);

  if (!last || last.askId === '' || !shown) return null;

  const min = last.min ?? 1;
  const max = last.max ?? myHand.length;
  const toggle = (id: number) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const answer = (payload: {
    choice?: string;
    cardIds?: number[];
    targetPlayerId?: string;
    guess?: number;
    swapSpec?: DevCardSpec;
    allocation?: Record<string, number>;
    distribution?: Record<string, string>;
    order?: number[];
  }) => void answerSkill({ askId: last.askId, ...payload });

  const tag = skillTagOf(last.prompt);
  const title = tag ? `【${tag}】` : STR.game.askGenericSkill;


  let body: React.ReactNode;
  let canSubmit = false;
  /** 分配面板还剩几张没分（>0 时「确定」按钮直接写出还差多少，避免点了没反应） */
  let distRest = 0;
  switch (last.kind) {
    case 'confirm':
      body = null;
      canSubmit = true;
      break;
    case 'suit':
    case 'choice':
      body = (
        <div className="ask-options">
          {(last.options ?? []).map((o) => (
            <button key={o} className="btn btn-primary ask-option" onClick={() => answer({ choice: o })}>
              {o}
            </button>
          ))}
        </div>
      );
      break;
    case 'ballot':
      // 暂信（巨渊）：全场同时投票，两个大按钮直接提交，不需要额外确认
      body = (
        <div className="ask-options">
          <button className="btn btn-primary ask-option" onClick={() => answer({ choice: 'challenge' })}>
            {STR.game.ballotChallenge}
          </button>
          <button className="btn btn-secondary ask-option" onClick={() => answer({ choice: 'accept' })}>
            {STR.game.ballotAccept}
          </button>
        </div>
      );
      break;
    case 'pickCards': {
      const cards = last.cards ?? myHand;
      // 只选 1 张的询问（引吭弃牌、隐匿换牌、观股选牌…）：点一张直接提交，省掉「确定」
      const single = min === 1 && max === 1;
      body = (
        <PickGrid
          cards={cards}
          picked={single ? [] : picked}
          onToggle={(id) => (single ? answer({ cardIds: [id] }) : toggle(id))}
          hidden={last.hidden}
        />
      );
      canSubmit = picked.length >= min && picked.length <= max;
      break;
    }
    case 'pickTarget':
      body = (
        <div className="ask-options">
          {(last.targetCandidates ?? []).map((pid) => {
            const p = snap?.players.find((x) => x.id === pid);
            const n = p && p.handCount >= 0 ? String(p.handCount) : '??'; // 辛歼（神秘）手牌数不可探查
            return (
              <button key={pid} className="btn btn-primary ask-option" onClick={() => answer({ targetPlayerId: pid })}>
                {p ? STR.game.pickTargetLabel.replace('{name}', p.name).replace('{n}', n) : pid}
              </button>
            );
          })}
        </div>
      );
      break;
    case 'distribute': {
      // 两种变体：
      //  · 星劫【水题】：只决定「每个人几张」，牌面不展示、具体哪张随机（2026-12-07 用户定稿）
      //  · 公主【大风】assignCards：逐张指定这张给谁（牌面展示，答案走 distribution）
      if (last.assignCards) {
        // 党委【博学】assignOptional（2026-12-08 用户「交换牌有点繁琐，简化一下」）：
        // 一张一屏：刚摸到的牌逐行列出，点「给谁」就换一张，换完点「换完了」——不再一问一答循环。
        if (last.assignOptional) {
          const cards = last.cards ?? [];
          const targets = last.targetCandidates ?? [];
          const assignedCards = cards.filter((c) => !!dist[c.id]);
          body = (
            <div className="ask-assign">
              <p className="ask-assign-count">{STR.game.exchangePicked.replace('{n}', String(assignedCards.length))}</p>
              <div className="ask-assign-split">
                {cards.map((c) => (
                  <div key={c.id} className="ask-assign-row">
                    <Card card={c} />
                    <div className="ask-assign-pills">
                      {targets.map((pid) => {
                        const p = snap?.players.find((x) => x.id === pid);
                        const on = dist[c.id] === pid;
                        return (
                          <button
                            key={pid}
                            type="button"
                            className={`btn btn-small ${on ? 'btn-primary' : 'btn-secondary'}`}
                            onClick={() =>
                              setDist((d) => {
                                const next = { ...d };
                                if (next[c.id] === pid) delete next[c.id];
                                else next[c.id] = pid;
                                return next;
                              })
                            }
                          >
                            {p?.name ?? pid}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
          break;
        }
        // 一步式：点选 3 张 → 点目标就发出去（不换页、不再点「确定」）
        const cards = last.cards ?? myHand;
        const targets = last.targetCandidates ?? [];
        const pickedCards = picked
          .map((id) => cards.find((c) => c.id === id))
          .filter((c): c is CardT => !!c);
        const assignedCount = new Set(picked.filter((id) => dist[id]).map((id) => dist[id]!)).size;
        const pickOne = (id: number) =>
          setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 3 ? p : [...p, id]));
        /** 一键全给：3 张都给同一个人，点了直接提交 */
        const giveAllTo = (pid: string) => {
          const distribution: Record<string, string> = {};
          for (const id of picked) distribution[String(id)] = pid;
          answer({ cardIds: picked, distribution });
        };
        /** 分开给：指定一张；三张都指定完就自动提交 */
        const giveOneTo = (id: number, pid: string) => {
          const next = { ...dist, [id]: pid };
          setDist(next);
          if (picked.length === 3 && picked.every((x) => next[x])) {
            const distribution: Record<string, string> = {};
            for (const x of picked) distribution[String(x)] = next[x]!;
            answer({ cardIds: picked, distribution });
          }
        };
        body = (
          <div className="ask-assign">
            <p className="ask-assign-count">
              {STR.game.assignPicked.replace('{n}', String(picked.length))}
              {picked.length < 3
                ? ` · ${STR.game.assignPickMore.replace('{n}', String(3 - picked.length))}`
                : split && assignedCount > 0
                  ? ` · ${STR.game.assignDrawHint.replace('{x}', String(assignedCount)).replace('{n}', String(Math.max(0, 4 - assignedCount)))}`
                  : ''}
            </p>
            <PickGrid cards={cards} picked={picked} onToggle={pickOne} />
            {picked.length === 3 &&
              (split ? (
                <div className="ask-assign-split">
                  {pickedCards.map((c) => (
                    <div key={c.id} className="ask-assign-row">
                      <Card card={c} />
                      <div className="ask-assign-pills">
                        {targets.map((pid) => {
                          const p = snap?.players.find((x) => x.id === pid);
                          const on = dist[c.id] === pid;
                          return (
                            <button
                              key={pid}
                              type="button"
                              className={`btn btn-small ${on ? 'btn-primary' : 'btn-secondary'}`}
                              onClick={() => giveOneTo(c.id, pid)}
                            >
                              {p?.name ?? pid}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="ask-assign-quick">
                  <span className="ask-assign-quick-label">{STR.game.assignAllToPrefix}</span>
                  {targets.map((pid) => {
                    const p = snap?.players.find((x) => x.id === pid);
                    return (
                      <button key={pid} type="button" className="btn btn-primary btn-small" onClick={() => giveAllTo(pid)}>
                        {STR.game.assignAllTo.replace('{name}', p?.name ?? pid)}
                      </button>
                    );
                  })}
                </div>
              ))}
            {picked.length === 3 && (
              <button type="button" className="btn btn-secondary btn-small ask-assign-toggle" onClick={() => setSplit((v) => !v)}>
                {split ? STR.game.assignMerge : STR.game.assignSplit}
              </button>
            )}
          </div>
        );
        canSubmit = false; // 这个变体没有「确定」按钮，点目标即提交
        break;
      }
      const total = last.cardCount ?? 0;
      const targets = last.targetCandidates ?? [];
      const assigned = targets.reduce((sum, pid) => sum + (alloc[pid] ?? 0), 0);
      const rest = total - assigned;
      // 平均分：基础张数平分，余数依次给前面的人（2 人局一点即完）
      const evenOut = () => {
        const base = Math.floor(total / targets.length);
        let extra = total % targets.length;
        const next: Record<string, number> = {};
        for (const pid of targets) {
          const n = base + (extra > 0 ? 1 : 0);
          if (extra > 0) extra--;
          next[pid] = n;
        }
        setAlloc(next);
      };
      body = (
        <div className="ask-distribute">
          <div className="ask-alloc-head">
            <span className={rest === 0 ? 'ask-alloc-ok' : 'ask-alloc-rest'}>
              {STR.game.distributeLeft.replace('{n}', String(rest))}
            </span>
            <button type="button" className="btn btn-small btn-secondary" onClick={evenOut}>
              {STR.game.distributeEven}
            </button>
          </div>
          {targets.map((pid) => {
            const p = snap?.players.find((x) => x.id === pid);
            const n = alloc[pid] ?? 0;
            return (
              <div key={pid} className="ask-alloc-row">
                <span className="ask-alloc-name">{p?.name ?? pid}</span>
                <div className="ask-alloc-ctrl">
                  <button
                    type="button"
                    className="btn btn-small btn-secondary"
                    disabled={n <= 0}
                    aria-label={STR.game.distributeMinus}
                    onClick={() => setAlloc((a) => ({ ...a, [pid]: n - 1 }))}
                  >
                    −
                  </button>
                  <span className="ask-alloc-count">{n}</span>
                  <button
                    type="button"
                    className="btn btn-small btn-secondary"
                    disabled={rest <= 0}
                    aria-label={STR.game.distributePlus}
                    onClick={() => setAlloc((a) => ({ ...a, [pid]: n + 1 }))}
                  >
                    ＋
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      );
      canSubmit = total > 0 && rest === 0;
      distRest = Math.max(0, rest);
      break;
    }
    case 'guess':
      // 障目（辛歼）：猜对方手牌数 1-20，点数字直接提交（超时服务端按猜错处理）
      body = (
        <div className="guess-grid">
          {Array.from({ length: (last.max ?? 20) - (last.min ?? 1) + 1 }, (_, i) => (last.min ?? 1) + i).map((n) => (
            <button key={n} className="btn btn-primary guess-cell" onClick={() => answer({ guess: n })}>
              {n}
            </button>
          ))}
        </div>
      );
      break;
    case 'cutIn':
      // 直接列「能接的组合」，一点即接（2026-12-08 用户反馈：先展开、再挑牌、再确定太麻烦）
      body = (
        <div className="ask-cutin">
          {cutInCombos.length > 0 ? (
            <>
              <p className="ask-hint">{STR.game.cutInQuick}</p>
              <div className="ask-cutin-list">
                {cutInCombos.map((c) => (
                  <button
                    key={c.cards.map((x) => x.id).join('-')}
                    className="btn btn-primary ask-cutin-btn"
                    onClick={() => answer({ choice: 'yes', cardIds: c.cards.map((x) => x.id) })}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              <p className="ask-hint">{STR.game.cutInManual}</p>
            </>
          ) : null}
          <PickGrid cards={myHand} picked={picked} onToggle={toggle} />
        </div>
      );
      canSubmit = picked.length > 0;
      break;
    case 'selfFollow':
      body = <PickGrid cards={myHand} picked={picked} onToggle={toggle} />;
      canSubmit = picked.length > 0;
      break;
    case 'proxyPlay':
      body = <PickGrid cards={myHand} picked={picked} onToggle={toggle} />;
      canSubmit = picked.length > 0;
      break;
    case 'order': {
      // 星枢（嘟嘟可）：拖动排序决定摸牌顺序（2026-12-09 用户要求善用拖动）
      const cards = last.cards ?? [];
      const list = sortOrder.length > 0 ? sortOrder : cards.map((c) => c.id);
      body = <DragSortCards cards={cards} order={list} onChange={setSortOrder} faceDown={!!last.faceDown} />;
      canSubmit = list.length === cards.length;
      break;
    }
    case 'devSwap':
      body = (
        <div className="dev-swap">
          <div className="dev-swap-cur">
            <span className="dev-swap-cur-label">{STR.game.devSwapKeep}</span>
            {(last.cards ?? []).map((c) => (
              <Card key={c.id} card={c} />
            ))}
          </div>
          <div className="dev-swap-grid">
            {DEV_SWAP_GRID.map((spec, i) => {
              const card: CardT =
                'joker' in spec
                  ? { id: -1000 - i, deck: 0, suit: 0, rank: spec.joker as CardRank }
                  : { id: -2000 - i, deck: 0, suit: spec.suit, rank: spec.rank as CardRank };
              return <Card key={card.id} card={card} onClick={() => answer({ swapSpec: spec })} />;
            })}
          </div>
        </div>
      );
      break;
  }

  // pickTarget 无弃权按钮（历史行为）；declineAllowed: false 的询问（讲题惩罚、法音弃牌、处分等
  // 对别人产生的效果）不可弃权——服务端同样按默认作答兜底（2026-10-06 用户确认）
  // 例外：角色显式声明 declineAllowed: true（如秋小姐轮末「弃标记」可以放弃，2026-12-07 用户要求）
  const showDecline =
    last.declineAllowed === true ||
    (last.kind !== 'pickTarget' && last.kind !== 'distribute' && last.declineAllowed !== false);
  const urgent = left !== null && left <= 5;
  const quickOptions = last.kind === 'suit' || last.kind === 'choice' ? (last.options ?? []) : [];
  const quickSimple = last.kind === 'confirm' || (quickOptions.length > 0 && quickOptions.length <= 4);

  const declineButton = (cls: string) =>
    showDecline ? (
      <button className={cls} onClick={() => answer({ choice: 'decline' })}>
        {last.kind === 'proxyPlay' ? STR.game.declineProxy : STR.game.decline}
      </button>
    ) : null;

  // 公主【大风】：默认走「拖牌到座位」，条上只显示进度与撤销；点「改用点选」才切回面板
  // 党委【博学】assignOptional 不走拖拽：它是一屏「逐张点目标」+ 随时「换完了」，牌可以只换一部分
  const isGive = !!last.assignCards && !last.assignOptional;
  const giveDragMode = isGive && !usePanel;
  const giveProgressText = STR.game.giveProgress.replace('{n}', String(giveGiven.length));
  const giveFull = giveGiven.length >= 3;
  const giveText = giveFull ? STR.game.giveFull : STR.game.giveDragTip;

  return (
    <>
      {/* 折叠条：贴在牌桌下方，不遮挡中央牌桌 */}
      <div
        className={`ask-bar ${closing ? 'ask-bar-closing' : ''} ${urgent ? 'ask-bar-urgent' : ''}`}
        role="status"
        aria-live="polite"
      >
        {/* 点标题/提示也能展开（很多人点了整条没反应，2026-12-07 用户反馈） */}
        <span
          className="ask-bar-main"
          onClick={() => {
            if (giveDragMode) return; // 拖拽模式下别展开抽屉，否则会盖住手牌
            setExpanded(true);
          }}
          title={giveDragMode ? giveText : last.prompt}
        >
          <span className="ask-bar-title">⚡ {giveDragMode ? `${title} · ${giveProgressText}` : title}</span>
          <span className={`ask-bar-prompt${giveDragMode ? ' ask-bar-prompt-give' : ''}`}>
            {giveDragMode ? giveText : last.prompt}
            {!giveDragMode && !quickSimple && !expanded && (
              <span className="ask-bar-more">{STR.game.askOpenHint}</span>
            )}
          </span>
        </span>
        {left !== null && (
          <span className={`ask-countdown ${urgent ? 'ask-urgent' : ''}`}>
            {urgent ? STR.game.askTimeoutSoon : `${left}s`}
          </span>
        )}
        <span className="ask-bar-actions">
          {giveDragMode ? (
            <>
              {giveGiven.length > 0 && (
                <button className="btn btn-secondary" onClick={giveUndo} title={STR.game.giveUndoTip}>
                  {STR.game.giveUndo}
                </button>
              )}
              <button
                className="btn btn-primary"
                onClick={() => {
                  setUsePanel(true);
                  setExpanded(true);
                }}
              >
                {STR.game.giveUsePanel}
              </button>
              {declineButton('btn btn-secondary')}
            </>
          ) : (
            <>
              {quickSimple && !expanded && last.kind === 'confirm' && (
                <>
                  <button className="btn btn-primary" onClick={() => answer({ choice: 'yes' })}>
                    {STR.game.confirm}
                  </button>
                  {declineButton('btn btn-secondary')}
                </>
              )}
              {quickSimple &&
                !expanded &&
                quickOptions.map((o) => (
                  <button key={o} className="btn btn-gold ask-quick-option" onClick={() => answer({ choice: o })}>
                    {o}
                  </button>
                ))}
              {!quickSimple && declineButton('btn btn-secondary')}
              {expanded && (
                <button className="btn btn-secondary" onClick={() => setExpanded(false)}>
                  {STR.game.askCollapse}
                </button>
              )}
            </>
          )}
          <button
            className="btn btn-ghost ask-sound-btn"
            title={soundOn ? STR.game.askSoundOn : STR.game.askSoundOff}
            onClick={() => {
              const next = !soundOn;
              setSoundOn(next);
              writeSoundOn(next);
            }}
          >
            {soundOn ? '🔔' : '🔕'}
          </button>
        </span>
      </div>

      {/* 底部应答抽屉：盖住手牌/操作区，牌桌仍可见 */}
      {expanded && (
        <>
          <div className="ask-sheet-backdrop" />
          <div className="ask-sheet" role="dialog" aria-label={STR.game.askBarTitle}>
            <div className="ask-sheet-head">
              <span className="ask-title">⚡ {title}</span>
              {left !== null && (
                <span className={`ask-countdown ${urgent ? 'ask-urgent' : ''}`}>
                  {urgent ? STR.game.askTimeoutSoon : `${left}s`}
                </span>
              )}
            </div>
            <div className="ask-sheet-body">
              <p className="ask-prompt">{last.prompt}</p>
              {last.kind === 'cutIn' && <p className="ask-hint">{STR.game.cutInHint}</p>}
              {last.kind === 'guess' && (
                <p className="ask-hint">
                  {STR.game.guessHint.replace('{min}', String(last.min ?? 1)).replace('{max}', String(last.max ?? 20))}
                </p>
              )}
              {last.kind === 'selfFollow' && <p className="ask-hint">{STR.game.selfFollowHint}</p>}
              {last.kind === 'proxyPlay' && <p className="ask-hint">{STR.game.proxyPlayHint}</p>}
              {last.kind === 'pickCards' && (
                <p className="ask-hint">
                  {(last.hidden ? STR.game.pickHiddenHint : STR.game.pickHint)
                    .replace('{n}', String(picked.length))
                    .replace('{min}', String(min))
                    .replace('{max}', String(max))}
                </p>
              )}
              {last.kind === 'devSwap' && <p className="ask-hint">{STR.game.devSwapHint}</p>}
              {last.kind === 'distribute' && (
                <p className="ask-hint">{last.assignCards ? STR.game.assignHint : STR.game.distributeHint}</p>
              )}
              {body}
            </div>
            <div className="ask-sheet-foot ask-actions">
              {showDecline && (
                <button className="btn btn-secondary" onClick={() => answer({ choice: 'decline' })}>
                  {last.kind === 'proxyPlay' ? STR.game.declineProxy : STR.game.decline}
                </button>
              )}
              {last.kind === 'confirm' && (
                <button className="btn btn-primary" onClick={() => answer({ choice: 'yes' })}>
                  {STR.game.confirm}
                </button>
              )}
              {(last.kind === 'cutIn' || last.kind === 'selfFollow' || last.kind === 'proxyPlay') && (
                <button className="btn btn-primary" disabled={!canSubmit} onClick={() => answer({ choice: 'yes', cardIds: picked })}>
                  {STR.game.confirm}
                </button>
              )}
              {last.kind === 'pickCards' && (
                <button className="btn btn-primary" disabled={!canSubmit} onClick={() => answer({ cardIds: picked })}>
                  {STR.game.submit}
                </button>
              )}
              {last.kind === 'order' && (
                <button
                  className="btn btn-primary"
                  disabled={!canSubmit}
                  onClick={() =>
                    answer({ order: sortOrder.length > 0 ? sortOrder : (last.cards ?? []).map((c) => c.id) })
                  }
                >
                  {STR.game.confirm}
                </button>
              )}
              {last.kind === 'distribute' && !last.assignCards && (
                <button
                  className="btn btn-primary"
                  disabled={!canSubmit}
                  onClick={() => answer({ allocation: alloc })}
                >
                  {distRest > 0 ? STR.game.distributeSubmitRest.replace('{n}', String(distRest)) : STR.game.submit}
                </button>
              )}
              {last.kind === 'distribute' && last.assignCards && last.assignOptional && (
                <button
                  className="btn btn-primary"
                  onClick={() =>
                    answer({
                      cardIds: Object.keys(dist).map(Number),
                      distribution: { ...dist },
                    })
                  }
                >
                  {STR.game.exchangeDone}
                </button>
              )}
              {last.kind === 'devSwap' && (
                <>
                  <button className="btn btn-secondary" onClick={() => answer({ choice: 'keep' })}>
                    {STR.game.devSwapKeep}
                  </button>
                  <button className="btn btn-primary" onClick={() => answer({ choice: 'restKeep' })}>
                    {STR.game.devSwapRestKeep}
                  </button>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
