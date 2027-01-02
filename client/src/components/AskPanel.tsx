// 技能询问：直觉交互条 + 内联浮层牌盘 + 兜底抽屉。
// 核心原则：
// 1. 先出牌、后询问：由 GameTable 按 ASK_SHOW_DELAY_MS 控制 shown，确保先看清牌桌再出现。
// 2. 不遮手牌：选己方手牌/插队/狂吠/代打直接操作真实手牌（支持向上拖到牌桌提交）；
//    选目标/分牌数量直接点高亮座位；公主大风/党委博学支持拖牌到座位；
//    confirm/ballot/suit/choice 直接在条内一键应答；非手牌/盲抽在条上方轻浮牌盘点选；
//    仅大面板（猜数 1-20 / 星枢 8 张拖动排序 / 开发者 54 格换牌 / 列表兜底）使用抽屉。
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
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

/** 自定义摸牌（Elm）选牌网格：4 花色 × 3~2 全部点数 + 大小王 */
const DEV_SWAP_GRID: DevCardSpec[] = [
  ...Array.from({ length: 4 }, (_, suit) =>
    Array.from({ length: RANK_2 - RANK_3 + 1 }, (_, i) => ({ suit: suit as Suit, rank: RANK_3 + i })),
  ).flat(),
  { joker: JOKER_SMALL },
  { joker: JOKER_BIG },
];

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
    /* 忽略 */
  }
}

let dingCtx: AudioContext | null = null;

function playDing() {
  try {
    const w = window as unknown as { webkitAudioContext?: typeof AudioContext };
    const Ctx = window.AudioContext ?? w.webkitAudioContext;
    if (!Ctx) return;
    dingCtx ??= new Ctx();
    if (dingCtx.state === 'suspended') void dingCtx.resume();
    const t0 = dingCtx.currentTime;
    // 温润双音风铃（C6 -> E6），比单频蜂鸣更柔和悦耳
    const notes = [
      { freq: 1046.5, start: 0, dur: 0.16, peak: 0.09 },
      { freq: 1318.5, start: 0.065, dur: 0.22, peak: 0.08 },
    ];
    for (const n of notes) {
      const osc = dingCtx.createOscillator();
      const gain = dingCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = n.freq;
      gain.gain.setValueAtTime(0.0001, t0 + n.start);
      gain.gain.exponentialRampToValueAtTime(n.peak, t0 + n.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.start + n.dur);
      osc.connect(gain);
      gain.connect(dingCtx.destination);
      osc.start(t0 + n.start);
      osc.stop(t0 + n.start + n.dur + 0.02);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
    }
  } catch {
    /* 忽略 */
  }
}

function skillTagOf(prompt: string): string | null {
  const m = /【(.+?)】/.exec(prompt);
  return m?.[1] ?? null;
}

/** 仅在最后 5 秒进入紧迫态；摸牌/翻牌暂停期间（paused=true）冻结倒计时，不偷走玩家思考时间 */
function useAskUrgent(ask: SkillAsk | null, paused: boolean): boolean {
  const [urgent, setUrgent] = useState(false);
  const askId = ask?.askId ?? '';
  const timeoutMs = ask?.timeoutMs ?? 0;
  const remainingRef = useRef(0);
  const prevAskIdRef = useRef('');

  useEffect(() => {
    if (!askId || timeoutMs <= 0) {
      prevAskIdRef.current = '';
      remainingRef.current = 0;
      setUrgent(false);
      return;
    }
    if (prevAskIdRef.current !== askId) {
      prevAskIdRef.current = askId;
      remainingRef.current = timeoutMs;
      setUrgent(timeoutMs <= 5000);
    }
    if (paused) return;
    const rem = remainingRef.current;
    if (rem <= 5000) {
      setUrgent(true);
      return;
    }
    const startedAt = Date.now();
    const t = setTimeout(() => {
      remainingRef.current = 5000;
      setUrgent(true);
    }, rem - 5000);
    return () => {
      clearTimeout(t);
      remainingRef.current = Math.max(0, rem - (Date.now() - startedAt));
    };
  }, [askId, timeoutMs, paused]);
  return urgent;
}

/** 独立秒级倒计时徽章：摸牌/翻牌期间自动暂停不扣秒，恢复后从原剩余时间继续 */
const AskCountdownSec = memo(function AskCountdownSec({
  askId,
  timeoutMs,
  paused,
}: {
  askId: string;
  timeoutMs: number;
  paused: boolean;
}) {
  const remainingRef = useRef(timeoutMs);
  const prevAskIdRef = useRef(askId);
  const [left, setLeft] = useState<number>(() => Math.ceil(timeoutMs / 1000));

  useEffect(() => {
    if (prevAskIdRef.current !== askId) {
      prevAskIdRef.current = askId;
      remainingRef.current = timeoutMs;
      setLeft(Math.ceil(timeoutMs / 1000));
    }
    if (paused) return;
    let lastTick = Date.now();
    const t = setInterval(() => {
      const now = Date.now();
      remainingRef.current = Math.max(0, remainingRef.current - (now - lastTick));
      lastTick = now;
      const next = Math.max(0, Math.ceil(remainingRef.current / 1000));
      setLeft((prev) => (prev === next ? prev : next));
      if (next <= 0) clearInterval(t);
    }, 250);
    return () => {
      clearInterval(t);
      remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - lastTick));
    };
  }, [askId, timeoutMs, paused]);

  const urgent = left <= 5;
  return (
    <span
      className={`ask-countdown ${urgent ? 'ask-urgent' : ''}${paused ? ' ask-countdown-paused' : ''}`}
      title={paused ? '摸牌中，技能倒计时已暂停' : urgent ? STR.game.askTimeoutSoon : undefined}
    >
      {paused ? `⏸ ${left}s` : `${left}s`}
    </span>
  );
});

/** 判断花色选项是否为红（♥ / ♦ / 红桃 / 方块 / 老刘【阴阳】阳） */
function isRedSuitOption(label: string): boolean {
  return label.includes('♥') || label.includes('♦') || label.includes('红') || label.includes('方') || label.includes('阳');
}

/** 选牌网格（盲抽牌背 / 外部牌盘 / 抽屉兜底；多选模式支持滑动连续勾选） */
function PickGrid({
  cards,
  picked,
  onToggle,
  hidden,
  multiSelect = false,
  maxSelect,
}: {
  cards: readonly CardT[];
  picked: number[];
  onToggle: (id: number) => void;
  hidden?: boolean;
  multiSelect?: boolean;
  maxSelect?: number;
}) {
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [isSwiping, setIsSwiping] = useState(false);
  const suppressClickUntil = useRef(0);
  const latestRef = useRef({ cards, picked, onToggle, multiSelect, maxSelect });
  latestRef.current = { cards, picked, onToggle, multiSelect, maxSelect };

  useEffect(() => {
    const gridEl = gridRef.current;
    if (!gridEl) return;
    let activeCleanup: (() => void) | null = null;

    const onPointerDown = (ev: PointerEvent) => {
      const { cards: curCards, picked: curPicked, multiSelect: curMulti } = latestRef.current;
      if (!curMulti) return;
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;

      const targetEl = ev.target as Element | null;
      const startSlot = targetEl?.closest?.('[data-pick-card-id]') as HTMLElement | null;
      const startCardId = startSlot?.dataset.pickCardId ? Number(startSlot.dataset.pickCardId) : null;
      const startIdx = startCardId !== null ? curCards.findIndex((c) => c.id === startCardId) : -1;

      if (ev.pointerType === 'mouse') ev.preventDefault();

      activeCleanup?.();
      const startX = ev.clientX;
      const startY = ev.clientY;
      const wantSelected = startCardId !== null ? !curPicked.includes(startCardId) : true;
      const localSelected = new Set(curPicked);
      let swiping = false;
      let lastIdx = startIdx;
      let lastTop: number | null = startSlot ? startSlot.getBoundingClientRect().top : null;

      const applyTarget = (cid: number) => {
        const st = latestRef.current;
        if (localSelected.has(cid) === wantSelected) return;
        if (wantSelected && st.maxSelect !== undefined && localSelected.size >= st.maxSelect) return;
        if (wantSelected) localSelected.add(cid);
        else localSelected.delete(cid);
        st.onToggle(cid);
      };

      const enterSwipe = () => {
        if (swiping) return;
        swiping = true;
        setIsSwiping(true);
        if (startCardId !== null) applyTarget(startCardId);
      };

      const onMove = (e: PointerEvent) => {
        const el = document.elementFromPoint(e.clientX, e.clientY) as Element | null;
        const slot = el?.closest?.('[data-pick-card-id]') as HTMLElement | null;
        const hitId = slot?.dataset.pickCardId ? Number(slot.dataset.pickCardId) : null;

        if (!swiping) {
          if (startCardId !== null) {
            const dx = Math.abs(e.clientX - startX);
            const dy = Math.abs(e.clientY - startY);
            if (e.pointerType !== 'mouse' && dy > 10 && dy > dx * 1.4) {
              cleanup();
              return;
            }
            if (Math.hypot(dx, dy) < 10) return;
            enterSwipe();
          } else {
            if (hitId === null) return;
            enterSwipe();
          }
        }

        if (hitId === null || !slot) return;
        const curList = latestRef.current.cards;
        const hitIdx = curList.findIndex((c) => c.id === hitId);
        if (hitIdx < 0) return;
        const hitTop = slot.getBoundingClientRect().top;

        if (lastIdx >= 0 && lastTop !== null && Math.abs(hitTop - lastTop) < 20) {
          const lo = Math.min(lastIdx, hitIdx);
          const hi = Math.max(lastIdx, hitIdx);
          for (let i = lo; i <= hi; i++) applyTarget(curList[i]!.id);
        } else {
          applyTarget(hitId);
        }
        lastIdx = hitIdx;
        lastTop = hitTop;
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        setIsSwiping(false);
        activeCleanup = null;
      };

      const onUp = () => {
        const didSwipe = swiping;
        cleanup();
        if (didSwipe) suppressClickUntil.current = Date.now() + 300;
      };

      const onCancel = () => cleanup();

      activeCleanup = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    };

    gridEl.addEventListener('pointerdown', onPointerDown);
    return () => {
      gridEl.removeEventListener('pointerdown', onPointerDown);
      activeCleanup?.();
    };
  }, []);

  const handleClick = (id: number) => {
    if (Date.now() < suppressClickUntil.current) return;
    onToggle(id);
  };

  return (
    <div
      ref={gridRef}
      className={`ask-cards${multiSelect ? ' ask-cards-multi' : ''}${isSwiping ? ' ask-cards-swiping' : ''}`}
      onDragStart={(ev) => ev.preventDefault()}
    >
      {cards.map((c) =>
        hidden ? (
          <span key={c.id} className="ask-pick-slot" data-pick-card-id={c.id}>
            <button
              type="button"
              className={`cardback ${picked.includes(c.id) ? 'cardback-selected' : ''}`}
              onClick={() => handleClick(c.id)}
              title={STR.game.cardBack}
            />
          </span>
        ) : (
          <span key={c.id} className="ask-pick-slot" data-pick-card-id={c.id}>
            <Card card={c} selected={picked.includes(c.id)} onClick={() => handleClick(c.id)} />
          </span>
        ),
      )}
    </div>
  );
}

const EXPLICIT_DECLINE_OPTIONS = ['放弃', '不发动', '不交牌', '不交换'] as const;

/** 计算某个技能询问是否可放弃及其提交载荷（AskPanel 与底部「过→放弃」快捷键共用口径） */
export function getAskDeclineAction(ask: SkillAsk | null): { choice: string; label: string } | null {
  if (!ask || !ask.askId) return null;
  if (ask.kind === 'ballot' || ask.kind === 'guess' || ask.kind === 'devSwap') return null;
  if (ask.kind === 'distribute') {
    // 党委【博学】用「换完了」；水题/共舞为强制分配；仅显式 declineAllowed=true 的拖牌分配可放弃
    if (ask.assignCards && ask.assignOptional) return null;
    if (!ask.assignCards) return null;
    return ask.declineAllowed === true ? { choice: 'decline', label: STR.game.decline } : null;
  }
  if (ask.kind === 'pickTarget') {
    return ask.declineAllowed === true ? { choice: 'decline', label: STR.game.decline } : null;
  }
  if (ask.declineAllowed === false) {
    // 组长【处分】等为免重复按钮设 declineAllowed:false，但选项本身含显式放弃项
    if (ask.kind === 'choice' && ask.options?.length) {
      const explicit = EXPLICIT_DECLINE_OPTIONS.find((opt) => ask.options!.includes(opt));
      if (explicit) return { choice: explicit, label: explicit };
    }
    return null;
  }
  return {
    choice: 'decline',
    label: ask.kind === 'proxyPlay' ? STR.game.declineProxy : STR.game.decline,
  };
}

/** 判断本次 pickCards 是否可以直接在玩家真实手牌中完成 */
export function isDirectHandPick(ask: SkillAsk | null, myHand: readonly CardT[]): boolean {
  if (!ask || ask.kind !== 'pickCards' || ask.hidden) return false;
  if (!ask.cards) return true;
  const handIds = new Set(myHand.map((c) => c.id));
  return ask.cards.length > 0 && ask.cards.every((c) => handIds.has(c.id));
}

export interface AskPanelProps {
  /** 是否已过「先出牌、后询问」延迟闸门 */
  shown: boolean;
  /** 底部「过」键已切换为当前询问的「放弃/不出」快捷键时，隐藏内联询问条上的重复放弃按钮 */
  hideInlineDecline?: boolean;
  /** 党委【博学】拖牌到座位：按下刚摸到的牌开始拖拽 */
  onDraftPointerDown?: (cardId: number, ev: ReactPointerEvent<HTMLButtonElement>) => void;
  /** 党委【博学】点选 fallback：当前高亮准备点座位换出的牌 id */
  selectedDraftId?: number | null;
  onSelectDraft?: (cardId: number | null) => void;
}

function AskPanel({ shown, hideInlineDecline = false, onDraftPointerDown, selectedDraftId, onSelectDraft }: AskPanelProps) {
  const ask = useStore((s) => s.skillAsk);
  const snap = useStore((s) => s.snap);
  const myId = useStore((s) => s.myId);
  const answerSkill = useStore((s) => s.answerSkill);
  const giveGiven = useStore((s) => s.giveGiven);
  const giveUndo = useStore((s) => s.giveUndo);
  const askPickedIds = useStore((s) => s.askPickedIds);
  const askAlloc = useStore((s) => s.askAlloc);
  const allocStep = useStore((s) => s.allocStep);
  const allocEven = useStore((s) => s.allocEven);
  const askExchange = useStore((s) => s.askExchange);
  const setAskExchange = useStore((s) => s.setAskExchange);
  const askPreviewOption = useStore((s) => s.askPreviewOption);
  const setAskPreviewOption = useStore((s) => s.setAskPreviewOption);
  const revealStaging = useStore((s) => s.revealStaging);
  const drawBusy = useStore((s) => s.drawBusy);
  const timerPaused = !shown || revealStaging || drawBusy;
  const urgent = useAskUrgent(ask, timerPaused);

  // 退场淡出缓冲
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
    }, 220);
    return () => clearTimeout(t);
  }, [ask]);

  const myHand = useMemo(() => snap?.players.find((p) => p.id === myId)?.hand ?? [], [snap, myId]);
  /** 仅用于外部牌盘多选 / 公主大风点选兜底 */
  const [trayPicked, setTrayPicked] = useState<number[]>([]);
  const [dist, setDist] = useState<Record<number, string>>({});
  const [split, setSplit] = useState(false);
  const [usePanel, setUsePanel] = useState(false);
  const [sortOrder, setSortOrder] = useState<number[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [soundOn, setSoundOn] = useState(readSoundOn);
  const soundRef = useRef(soundOn);
  soundRef.current = soundOn;

  const askKey = ask?.askId ?? '';
  useEffect(() => {
    setTrayPicked([]);
    setDist({});
    setSplit(false);
    setUsePanel(false);
    setSortOrder([]);
    setExpanded(false);
    if (!askKey) return;
    if (soundRef.current) playDing();
  }, [askKey]);

  const me = snap?.players.find((p) => p.id === myId);
  const myRole = getRole(me?.roleId ?? '');
  const rev = snap?.orderReversed ?? false;
  const table = snap?.table ?? null;
  const cutInCombos = useMemo<Combo[]>(() => {
    if (last?.kind !== 'cutIn' || !table) return [];
    const all = playableWithWild(myHand, table, rev, myRole?.soloJoker ?? false, myRole?.mystic ?? false, myRole?.wildRanks);
    if (myRole?.canFreeCutIn) return all.slice(0, 12);
    const tableSuits = new Set<number>();
    for (const c of table.cards) for (const s of suitChoices(c)) tableSuits.add(s);
    return all
      .filter((c) => c.cards.some((card) => suitChoices(card).some((s) => tableSuits.has(s))))
      .slice(0, 12);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last?.askId, table, myHand, rev, myRole]);

  if (!last || last.askId === '' || !shown) return null;

  const min = last.min ?? 1;
  const max = last.max ?? myHand.length;
  const toggleTray = (id: number) =>
    setTrayPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= max ? p : [...p, id]));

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
  const showDecline =
    last.declineAllowed === true ||
    (last.kind !== 'pickTarget' && last.kind !== 'distribute' && last.declineAllowed !== false);
  const timeoutMs = last.timeoutMs ?? 0;

  const declineButton = (cls: string) =>
    !hideInlineDecline && showDecline ? (
      <button type="button" className={cls} onClick={() => answer({ choice: 'decline' })}>
        {last.kind === 'proxyPlay' ? STR.game.declineProxy : STR.game.decline}
      </button>
    ) : null;

  // ── 分类各询问的交互形态 ──
  const directHandPick = isDirectHandPick(last, myHand);
  const externalCardTray = last.kind === 'pickCards' && !directHandPick;
  const singlePick = last.kind === 'pickCards' && min === 1 && max === 1;
  const isHandComboAsk = last.kind === 'cutIn' || last.kind === 'selfFollow' || last.kind === 'proxyPlay';
  const isGive = last.kind === 'distribute' && !!last.assignCards && !last.assignOptional;
  const giveDragMode = isGive && !usePanel;
  const isExchange = last.kind === 'distribute' && !!last.assignCards && !!last.assignOptional;
  const isCountDist = last.kind === 'distribute' && !last.assignCards;
  const isInlineOptions = last.kind === 'suit' || last.kind === 'choice';
  const rawOptions = isInlineOptions ? (last.options ?? []) : [];
  // 当底部「过」键已负责放弃当前询问时，同步隐藏 choice 选项里的显式「放弃/不发动/不交牌/不交换」，保证全屏只有一个放弃键
  const options =
    hideInlineDecline && getAskDeclineAction(last)
      ? rawOptions.filter((o) => !EXPLICIT_DECLINE_OPTIONS.includes(o as (typeof EXPLICIT_DECLINE_OPTIONS)[number]))
      : rawOptions;
  const hasOptionPreview = isInlineOptions && !!last.optionCardIds;
  const activePreviewOpt = hasOptionPreview
    ? options.length === 1
      ? options[0]!
      : askPreviewOption && options.includes(askPreviewOption)
        ? askPreviewOption
        : null
    : null;
  const previewCardCount = activePreviewOpt ? (last.optionCardIds?.[activePreviewOpt]?.length ?? 0) : 0;
  const needSheet = last.kind === 'guess' || last.kind === 'order' || last.kind === 'devSwap';

  // 数量分配（星劫水题 / 秋小姐共舞余数）统计
  const distTotal = isCountDist ? (last.cardCount ?? 0) : 0;
  const distTargets = isCountDist ? (last.targetCandidates ?? []) : [];
  const distAssigned = distTargets.reduce((sum, pid) => sum + (askAlloc[pid] ?? 0), 0);
  const distRest = Math.max(0, distTotal - distAssigned);

  // 公主大风拖拽进度
  const giveProgressText = STR.game.giveProgress.replace('{n}', String(giveGiven.length));
  const giveFull = giveGiven.length >= 3;
  const giveText = giveFull ? STR.game.giveFull : STR.game.giveDragTip;

  // 党委博学换牌进度
  const exchangeCards = isExchange ? (last.cards ?? []) : [];
  const exchangeCount = Object.keys(askExchange).length;

  // ── 仅在需要兜底抽屉时渲染 sheet body（guess / order / devSwap / 公主点选兜底 / 分配列表兜底） ──
  let sheetBody: React.ReactNode = null;
  let sheetCanSubmit = false;
  if (expanded) {
    if (last.kind === 'guess') {
      sheetBody = (
        <div className="guess-grid">
          {Array.from({ length: (last.max ?? 20) - (last.min ?? 1) + 1 }, (_, i) => (last.min ?? 1) + i).map((n) => (
            <button key={n} type="button" className="btn btn-primary guess-cell" onClick={() => answer({ guess: n })}>
              {n}
            </button>
          ))}
        </div>
      );
    } else if (last.kind === 'order') {
      const cards = last.cards ?? [];
      const list = sortOrder.length > 0 ? sortOrder : cards.map((c) => c.id);
      sheetBody = <DragSortCards cards={cards} order={list} onChange={setSortOrder} faceDown={!!last.faceDown} />;
      sheetCanSubmit = list.length === cards.length;
    } else if (last.kind === 'devSwap') {
      sheetBody = (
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
    } else if (isGive) {
      const cards = last.cards ?? myHand;
      const targets = last.targetCandidates ?? [];
      const pickedCards = trayPicked.map((id) => cards.find((c) => c.id === id)).filter((c): c is CardT => !!c);
      const assignedCount = new Set(trayPicked.filter((id) => dist[id]).map((id) => dist[id]!)).size;
      const pickOne = (id: number) =>
        setTrayPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 3 ? p : [...p, id]));
      const giveAllTo = (pid: string) => {
        const distribution: Record<string, string> = {};
        for (const id of trayPicked) distribution[String(id)] = pid;
        answer({ cardIds: trayPicked, distribution });
      };
      const giveOneTo = (id: number, pid: string) => {
        const next = { ...dist, [id]: pid };
        setDist(next);
        if (trayPicked.length === 3 && trayPicked.every((x) => next[x])) {
          const distribution: Record<string, string> = {};
          for (const x of trayPicked) distribution[String(x)] = next[x]!;
          answer({ cardIds: trayPicked, distribution });
        }
      };
      sheetBody = (
        <div className="ask-assign">
          <p className="ask-assign-count">
            {STR.game.assignPicked.replace('{n}', String(trayPicked.length))}
            {trayPicked.length < 3
              ? ` · ${STR.game.assignPickMore.replace('{n}', String(3 - trayPicked.length))}`
              : split && assignedCount > 0
                ? ` · ${STR.game.assignDrawHint.replace('{x}', String(assignedCount)).replace('{n}', String(Math.max(0, 4 - assignedCount)))}`
                : ''}
          </p>
          <PickGrid cards={cards} picked={trayPicked} onToggle={pickOne} multiSelect maxSelect={3} />
          {trayPicked.length === 3 &&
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
          {trayPicked.length === 3 && (
            <button type="button" className="btn btn-secondary btn-small ask-assign-toggle" onClick={() => setSplit((v) => !v)}>
              {split ? STR.game.assignMerge : STR.game.assignSplit}
            </button>
          )}
        </div>
      );
    } else if (isCountDist) {
      sheetBody = (
        <div className="ask-distribute">
          <div className="ask-alloc-head">
            <span className={distRest === 0 ? 'ask-alloc-ok' : 'ask-alloc-rest'}>
              {STR.game.distributeLeft.replace('{n}', String(distRest))}
            </span>
            <button type="button" className="btn btn-small btn-secondary" onClick={() => allocEven(distTargets, distTotal)}>
              {STR.game.distributeEven}
            </button>
          </div>
          {distTargets.map((pid) => {
            const p = snap?.players.find((x) => x.id === pid);
            const n = askAlloc[pid] ?? 0;
            return (
              <div key={pid} className="ask-alloc-row">
                <span className="ask-alloc-name">{p?.name ?? pid}</span>
                <div className="ask-alloc-ctrl">
                  <button
                    type="button"
                    className="btn btn-small btn-secondary"
                    disabled={n <= 0}
                    aria-label={STR.game.distributeMinus}
                    onClick={() => allocStep(pid, -1, distTotal)}
                  >
                    −
                  </button>
                  <span className="ask-alloc-count">{n}</span>
                  <button
                    type="button"
                    className="btn btn-small btn-secondary"
                    disabled={distRest <= 0}
                    aria-label={STR.game.distributePlus}
                    onClick={() => allocStep(pid, 1, distTotal)}
                  >
                    ＋
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      );
      sheetCanSubmit = distTotal > 0 && distRest === 0;
    }
  }

  return (
    <div className="ask-dock">
      {/* ① 外部牌盘 / 盲抽牌背：轻浮在询问条上方，永不遮挡自己的真实手牌 */}
      {externalCardTray && (
        <div className="ask-inline-tray">
          <PickGrid
            cards={last.cards ?? []}
            picked={singlePick ? [] : trayPicked}
            onToggle={(id) => (singlePick ? answer({ cardIds: [id] }) : toggleTray(id))}
            hidden={last.hidden}
            multiSelect={!singlePick && max > 1}
            maxSelect={singlePick ? 1 : max}
          />
        </div>
      )}

      {/* ② 党委【博学】：刚摸到的牌直接列在条上方，拖到对手座位（或点牌再点座位）即标记交换 */}
      {isExchange && exchangeCards.length > 0 && (
        <div className="ask-inline-tray ask-exchange-tray">
          <div className="ask-exchange-cards">
            {exchangeCards.map((c) => {
              const targetPid = askExchange[c.id];
              const targetName = targetPid ? snap?.players.find((p) => p.id === targetPid)?.name : null;
              const isSel = selectedDraftId === c.id;
              return (
                <div key={c.id} className={`ask-exchange-slot${targetName ? ' is-assigned' : ''}`}>
                  <Card
                    card={c}
                    selected={isSel}
                    onClick={() => onSelectDraft?.(isSel ? null : c.id)}
                    onPointerDown={onDraftPointerDown ? (ev) => onDraftPointerDown(c.id, ev) : undefined}
                  />
                  {targetName && (
                    <button
                      type="button"
                      className="ask-exchange-tag"
                      title={STR.game.askExchangeCancel}
                      onClick={() => setAskExchange(c.id, null)}
                    >
                      → {targetName} ×
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ③ 无名【插队】：快捷可接组合胶囊行，一点即接（下方手牌同时可直接选牌/拖牌） */}
      {last.kind === 'cutIn' && cutInCombos.length > 0 && (
        <div className="ask-inline-strip">
          {cutInCombos.map((c) => (
            <button
              key={c.cards.map((x) => x.id).join('-')}
              type="button"
              className="btn btn-gold btn-small ask-cutin-pill"
              onClick={() => answer({ choice: 'yes', cardIds: c.cards.map((x) => x.id) })}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}

      {/* ④ 主询问条：顶部细倒计时条 + 清晰指令 + 一键应答区 */}
      <div
        className={`ask-bar ${closing ? 'ask-bar-closing' : ''} ${urgent ? 'ask-bar-urgent' : ''}`}
        role="status"
        aria-live="polite"
      >
        {timeoutMs > 0 && (
          <div className="ask-progress-track" aria-hidden="true">
            <div
              key={last.askId}
              className={`ask-progress-fill${urgent ? ' is-urgent' : ''}`}
              style={{
                animationDuration: `${timeoutMs}ms`,
                animationPlayState: timerPaused ? 'paused' : 'running',
              }}
            />
          </div>
        )}

        <div className="ask-bar-top">
          <span
            className={`ask-bar-main${needSheet ? ' ask-bar-clickable' : ''}`}
            onClick={() => {
              if (needSheet) setExpanded((v) => !v);
            }}
            title={giveDragMode ? giveText : last.prompt}
          >
            <span className="ask-bar-title">
              ⚡ {giveDragMode ? `${title} · ${giveProgressText}` : title}
            </span>
            <span className={`ask-bar-prompt${giveDragMode ? ' ask-bar-prompt-give' : ''}`}>
              {giveDragMode
                ? giveText
                : isExchange
                  ? `${STR.game.askExchangeDragHint}（${exchangeCount}/${exchangeCards.length}）`
                  : isCountDist
                    ? `${STR.game.distributeLeft.replace('{n}', String(distRest))} · ${STR.game.askDistSeatTip}`
                    : directHandPick && singlePick
                      ? `${last.prompt} · ${STR.game.askDragUpHint}`
                      : last.prompt}
              {needSheet && !expanded && <span className="ask-bar-more">{STR.game.askOpenHint}</span>}
            </span>
          </span>

          {timeoutMs > 0 && <AskCountdownSec askId={last.askId ?? ''} timeoutMs={timeoutMs} paused={timerPaused} />}

          <span className="ask-bar-actions">
            {/* confirm */}
            {last.kind === 'confirm' && (
              <>
                <button type="button" className="btn btn-primary" onClick={() => answer({ choice: 'yes' })}>
                  {STR.game.confirm}
                </button>
                {declineButton('btn btn-secondary')}
              </>
            )}

            {/* ballot（巨渊暂信 / 谋·雪灾盲猜花色）：直接条上投票 */}
            {last.kind === 'ballot' &&
              (last.options?.includes('challenge') ? (
                <>
                  <button type="button" className="btn btn-primary" onClick={() => answer({ choice: 'challenge' })}>
                    {STR.game.ballotChallenge}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => answer({ choice: 'accept' })}>
                    {STR.game.ballotAccept}
                  </button>
                </>
              ) : (
                (last.options ?? []).map((o) => (
                  <button
                    key={o}
                    type="button"
                    className={`btn btn-secondary ${o === '♥' || o === '♦' ? 'suit-red' : ''}`}
                    onClick={() => answer({ choice: o })}
                  >
                    {o}
                  </button>
                ))
              ))}

            {/* suit / choice（≤4 个放同行；>4 个放下方紧凑胶囊行；带 optionCardIds 时先点选抬牌预览再点确定） */}
            {isInlineOptions && options.length <= 4 && (
              <>
                {options.map((o) => {
                  const isSel = hasOptionPreview && activePreviewOpt === o;
                  return (
                    <button
                      key={o}
                      type="button"
                      className={`btn btn-gold ask-quick-option${last.kind === 'suit' && isRedSuitOption(o) ? ' ask-suit-red' : ''}${isSel ? ' ask-option-selected' : ''}`}
                      aria-pressed={hasOptionPreview ? isSel : undefined}
                      onClick={() => (hasOptionPreview ? setAskPreviewOption(o) : answer({ choice: o }))}
                    >
                      {o}
                    </button>
                  );
                })}
                {hasOptionPreview && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!activePreviewOpt}
                    onClick={() => activePreviewOpt && answer({ choice: activePreviewOpt })}
                  >
                    {STR.game.confirm}
                    {previewCardCount > 0 ? `（${previewCardCount}张）` : ''}
                  </button>
                )}
                {declineButton('btn btn-secondary')}
              </>
            )}
            {isInlineOptions && options.length > 4 && (
              <>
                {hasOptionPreview && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!activePreviewOpt}
                    onClick={() => activePreviewOpt && answer({ choice: activePreviewOpt })}
                  >
                    {STR.game.confirm}
                    {previewCardCount > 0 ? `（${previewCardCount}张）` : ''}
                  </button>
                )}
                {declineButton('btn btn-secondary')}
              </>
            )}

            {/* pickTarget：座位直接高亮可点 + 选自己/快捷胶囊 + 放弃 */}
            {last.kind === 'pickTarget' && (
              <>
                {(last.targetCandidates ?? []).includes(myId) && (
                  <button type="button" className="btn btn-gold" onClick={() => answer({ targetPlayerId: myId })}>
                    {STR.game.askPickSelf}
                  </button>
                )}
                {declineButton('btn btn-secondary')}
              </>
            )}

            {/* 直接操作己方手牌（pickCards） */}
            {directHandPick && (
              <>
                {!singlePick && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={askPickedIds.length < min || askPickedIds.length > max}
                    onClick={() => answer({ cardIds: askPickedIds })}
                  >
                    {STR.game.submit}（{askPickedIds.length}/{max}）
                  </button>
                )}
                {declineButton('btn btn-secondary')}
              </>
            )}

            {/* 外部牌盘多选（观股大跌选 2 张等） */}
            {externalCardTray && (
              <>
                {!singlePick && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={trayPicked.length < min || trayPicked.length > max}
                    onClick={() => answer({ cardIds: trayPicked })}
                  >
                    {STR.game.submit}（{trayPicked.length}/{max}）
                  </button>
                )}
                {declineButton('btn btn-secondary')}
              </>
            )}

            {/* 插队 / 狂吠 / 讲题代打：直接选真实手牌 + 条上确认 */}
            {isHandComboAsk && (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={askPickedIds.length === 0}
                  onClick={() => answer({ choice: 'yes', cardIds: askPickedIds })}
                >
                  {STR.game.confirm}
                  {askPickedIds.length > 0 ? `（${askPickedIds.length}）` : ''}
                </button>
                {last.kind === 'cutIn' && myRole?.canFreeCutIn && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => answer({ choice: 'skipRound' })}
                  >
                    {STR.game.cutInSkipRound}
                  </button>
                )}
                {declineButton('btn btn-secondary')}
              </>
            )}

            {/* 公主【大风】拖牌到座位 */}
            {giveDragMode && (
              <>
                {giveGiven.length > 0 && (
                  <button type="button" className="btn btn-secondary" onClick={giveUndo} title={STR.game.giveUndoTip}>
                    {STR.game.giveUndo}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setUsePanel(true);
                    setExpanded(true);
                  }}
                >
                  {STR.game.giveUsePanel}
                </button>
                {declineButton('btn btn-secondary')}
              </>
            )}

            {/* 党委【博学】换完了 */}
            {isExchange && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() =>
                  answer({
                    cardIds: Object.keys(askExchange).map(Number),
                    distribution: { ...askExchange },
                  })
                }
              >
                {STR.game.exchangeDone}
              </button>
            )}

            {/* 星劫【水题】/ 秋小姐【共舞】：点座位 +1 或平均分，一键提交 */}
            {isCountDist && (
              <>
                <button type="button" className="btn btn-secondary" onClick={() => allocEven(distTargets, distTotal)}>
                  {STR.game.distributeEven}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={distTotal <= 0 || distRest !== 0}
                  onClick={() => answer({ allocation: askAlloc })}
                >
                  {distRest > 0 ? STR.game.distributeSubmitRest.replace('{n}', String(distRest)) : STR.game.submit}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setExpanded((v) => !v)}>
                  {expanded ? STR.game.askCollapse : STR.game.askOpenPanel}
                </button>
              </>
            )}

            {/* 需要抽屉的询问（guess / order / devSwap） */}
            {needSheet && (
              <>
                {declineButton('btn btn-secondary')}
                {expanded && (
                  <button type="button" className="btn btn-secondary" onClick={() => setExpanded(false)}>
                    {STR.game.askCollapse}
                  </button>
                )}
              </>
            )}

            <button
              type="button"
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

        {/* >4 个选项（如修勾答疑 3~A / 党委摸 1..6）：直接折行平铺在条内，免开弹窗 */}
        {isInlineOptions && options.length > 4 && (
          <div className="ask-bar-pills">
            {options.map((o) => {
              const isSel = hasOptionPreview && activePreviewOpt === o;
              return (
                <button
                  key={o}
                  type="button"
                  className={`btn btn-gold btn-small${isSel ? ' ask-option-selected' : ''}`}
                  aria-pressed={hasOptionPreview ? isSel : undefined}
                  onClick={() => (hasOptionPreview ? setAskPreviewOption(o) : answer({ choice: o }))}
                >
                  {o}
                </button>
              );
            })}
          </div>
        )}

        {/* pickTarget 快捷目标胶囊（既可直接点上方高亮座位，也可直接点这里） */}
        {last.kind === 'pickTarget' && (
          <div className="ask-bar-pills">
            {(last.targetCandidates ?? [])
              .filter((pid) => pid !== myId)
              .map((pid) => {
                const p = snap?.players.find((x) => x.id === pid);
                const n = p && p.handCount >= 0 ? String(p.handCount) : '??';
                return (
                  <button
                    key={pid}
                    type="button"
                    className="btn btn-primary btn-small"
                    onClick={() => answer({ targetPlayerId: pid })}
                  >
                    {p ? STR.game.pickTargetLabel.replace('{name}', p.name).replace('{n}', n) : pid}
                  </button>
                );
              })}
          </div>
        )}
      </div>

      {/* ⑤ 兜底抽屉：Portal 挂到 document.body，避免被祖先 backdrop-filter/overflow 捕获导致位置畸变 */}
      {expanded &&
        sheetBody &&
        typeof document !== 'undefined' &&
        createPortal(
          <>
            <div className="ask-sheet-backdrop" onClick={() => setExpanded(false)} />
            <div className="ask-sheet" role="dialog" aria-label={STR.game.askBarTitle}>
              <div className="ask-sheet-head">
                <span className="ask-title">⚡ {title}</span>
                {timeoutMs > 0 && <AskCountdownSec askId={last.askId ?? ''} timeoutMs={timeoutMs} paused={timerPaused} />}
                <button type="button" className="btn btn-ghost btn-small ask-sheet-close" onClick={() => setExpanded(false)}>
                  {STR.game.askCollapse}
                </button>
              </div>
              <div className="ask-sheet-body">
                <p className="ask-prompt">{last.prompt}</p>
                {last.kind === 'guess' && (
                  <p className="ask-hint">
                    {STR.game.guessHint.replace('{min}', String(last.min ?? 1)).replace('{max}', String(last.max ?? 20))}
                  </p>
                )}
                {last.kind === 'devSwap' && <p className="ask-hint">{STR.game.devSwapHint}</p>}
                {last.kind === 'distribute' && (
                  <p className="ask-hint">{last.assignCards ? STR.game.assignHint : STR.game.distributeHint}</p>
                )}
                {sheetBody}
              </div>
              <div className="ask-sheet-foot ask-actions">
                {showDecline && (
                  <button type="button" className="btn btn-secondary" onClick={() => answer({ choice: 'decline' })}>
                    {STR.game.decline}
                  </button>
                )}
                {last.kind === 'order' && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!sheetCanSubmit}
                    onClick={() =>
                      answer({ order: sortOrder.length > 0 ? sortOrder : (last.cards ?? []).map((c) => c.id) })
                    }
                  >
                    {STR.game.confirm}
                  </button>
                )}
                {isCountDist && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!sheetCanSubmit}
                    onClick={() => answer({ allocation: askAlloc })}
                  >
                    {distRest > 0 ? STR.game.distributeSubmitRest.replace('{n}', String(distRest)) : STR.game.submit}
                  </button>
                )}
                {last.kind === 'devSwap' && (
                  <>
                    <button type="button" className="btn btn-secondary" onClick={() => answer({ choice: 'keep' })}>
                      {STR.game.devSwapKeep}
                    </button>
                    <button type="button" className="btn btn-primary" onClick={() => answer({ choice: 'restKeep' })}>
                      {STR.game.devSwapRestKeep}
                    </button>
                  </>
                )}
              </div>
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}

export default memo(AskPanel);
