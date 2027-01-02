// 游戏桌：对手座位 + 中央牌区 + 手牌扇形点选 + 实时牌型预览 + 终局弹窗。
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { canDdzBeat, canSingleBeatPair, cardColor, cardLabel, cardMatchesUnoForcedSuit, defaultRules, formatAvgRank, getRole, isExactSameCombo, isJoker, isUnoSingleBeat, listPlayable, matchElementwiseDiff1, matchGuiCaiDivisorMultiple, ouYaCovers, parseCombo, rankLabel, SUITS, suitDisplayName, validateFlipResponse, yinYangSuit, type Card as CardT, type Combo, type Rank } from '@gdys/shared';
import { handLimitLabel, isLocalPlayerRevealer, useStore } from '../store';
import { getRoleSkinDef, getRoleSkinId, resolvePlayerSkinId, setSkinOverrides, useActiveSeasonSkin, useSkins } from '../skins';
import { DUNHUANG_TABLE_ID, getSeasonSkinById } from '../skinConfigs/seasonSkins';
import { DunhuangTableBackdrop } from '../components/DunhuangSkinLayer';
import { STR, TURN_SECONDS } from '../strings';
import { beatReason, finishHint, invalidReason } from '../beatHint';
import { parseComboWithWild, playableWithWild } from '../wild';
import { flyElementsFrom, flyOpeningDeal, type DealTarget } from '../utils/flyCard';
import Banner from '../components/Banner';
import Card from '../components/Card';
import ComboBadge from '../components/ComboBadge';
import Hand from '../components/Hand';
import PlayerSeat from '../components/PlayerSeat';
import RevealPanel from '../components/RevealPanel';
import RoleAvatar from '../components/RoleAvatar';
import RoundHistory from '../components/RoundHistory';
import SkinVfxOverlay from '../components/SkinVfxOverlay';
import DunhuangVfxOverlay from '../components/DunhuangVfxOverlay';
import FengYeCiCanvas from '../components/FengYeCiCanvas';
import MuYunYaoCanvas from '../components/MuYunYaoCanvas';
import YinLinDuCanvas from '../components/YinLinDuCanvas';
import HolographicSkinCard from '../components/HolographicSkinCard';
import {
  FengYeCiEntranceBanner,
  useWushuangSerial,
  WushuangPlayerIdentity,
  WushuangTierBadge,
} from '../components/WushuangShowcase';
import {
  MuYunYaoEntranceBanner,
  MuYunYaoHoloCard,
  MuYunYaoPlayerIdentity,
  SheepLimitedTierBadge,
} from '../components/MuYunYaoShowcase';
import {
  PreciousSilverTierBadge,
  YinLinDuEntranceBanner,
  YinLinDuHoloCard,
  YinLinDuPlayerIdentity,
} from '../components/YinLinDuShowcase';
import { isFengYeCiSkin, type FengYeCiForm } from '../skinConfigs/doggieFengYeCi';
import { isMuYunYaoSkin, MU_YUN_YAO_SKIN_ID } from '../skinConfigs/juyuanMuYunYao';
import { isYinLinDuSkin, YIN_LIN_DU_SKIN_ID } from '../skinConfigs/fishyYinLinDu';
import StatusBadges from '../components/StatusBadges';
import AskPanel, { getAskDeclineAction, isDirectHandPick } from '../components/AskPanel';
import Toast from '../components/Toast';

/** 按解析顺序还原一手牌的实体牌面（王标出所当点数，与 ComboBadge 同口径）——中央暂存区用真实牌面展示 */
function comboFaces(combo: Combo): { card: CardT; asRank?: Rank }[] {
  const used = new Set<number>();
  const out: { card: CardT; asRank?: Rank }[] = [];
  const plainJoker = !!combo.ddz || combo.type === 'singleJoker' || combo.type === 'jokerPair';
  for (const r of combo.resolved) {
    const c = combo.cards.find((x) => x.id === r.cardId);
    if (!c) continue;
    used.add(c.id);
    out.push(isJoker(c) && !plainJoker && r.rank <= 15 ? { card: c, asRank: r.rank as Rank } : { card: c });
  }
  for (const c of combo.cards) {
    if (!used.has(c.id)) out.push({ card: c });
  }
  return out;
}

export default function GameTable() {
  const room = useStore((s) => s.room);
  const snap = useStore((s) => s.snap);
  const myId = useStore((s) => s.myId);
  const connected = useStore((s) => s.connected);
  const selectedCardIds = useStore((s) => s.selectedCardIds);
  const toggleSelect = useStore((s) => s.toggleSelect);
  const play = useStore((s) => s.play);
  const pass = useStore((s) => s.pass);
  const rematch = useStore((s) => s.rematch);
  const leaveRoom = useStore((s) => s.leaveRoom);
  const tablePlayerId = useStore((s) => s.tablePlayerId);
  const tableSideCards = useStore((s) => s.tableSideCards);
  const stagedDiscards = useStore((s) => s.stagedDiscards);
  const useSkillAction = useStore((s) => s.useSkillAction);
  const revealed = useStore((s) => s.revealed);
  const revealMode = useStore((s) => s.revealMode);
  const revealFlippedCount = useStore((s) => s.revealFlippedCount);
  const revealStaging = useStore((s) => s.revealStaging);
  const flipNextRevealed = useStore((s) => s.flipNextRevealed);
  const toggleRevealMode = useStore((s) => s.toggleRevealMode);
  const roundPlayLog = useStore((s) => s.roundPlayLog);
  const judgedCards = useStore((s) => s.judgedCards);
  const handOrder = useStore((s) => s.handOrder);
  const organize = useStore((s) => s.organize);
  const toggleOrganize = useStore((s) => s.toggleOrganize);
  const sortHand = useStore((s) => s.sortHand);
  const swapHand = useStore((s) => s.swapHand);
  const clearSelection = useStore((s) => s.clearSelection);
  const toast = useStore((s) => s.toast);
  const enteredCardIds = useStore((s) => s.enteredCardIds);
  const freshCardIds = useStore((s) => s.freshCardIds);
  const flippedCardId = useStore((s) => s.flippedCardId);
  const toggleFlipSelect = useStore((s) => s.toggleFlipSelect);
  const turnSeq = useStore((s) => s.turnSeq);
  const setDevDraw = useStore((s) => s.setDevDraw);
  const skillAsk = useStore((s) => s.skillAsk);
  const lastPlayAt = useStore((s) => s.lastPlayAt);
  const answerSkill = useStore((s) => s.answerSkill);
  const askPickedIds = useStore((s) => s.askPickedIds);
  const toggleAskPick = useStore((s) => s.toggleAskPick);
  const askAlloc = useStore((s) => s.askAlloc);
  const allocStep = useStore((s) => s.allocStep);
  const askExchange = useStore((s) => s.askExchange);
  const setAskExchange = useStore((s) => s.setAskExchange);
  const askPreviewOption = useStore((s) => s.askPreviewOption);
  const petrifyAnim = useStore((s) => s.petrifyAnim);
  const curseActiveIds = useStore((s) => s.curseActiveIds);

  // 回合倒计时（以 turnSeq 为基准：同一玩家连续两轮持牌权也会重置；无轮次/终局清零）
  // 由局部倒计时组件按秒更新，避免 GameTable 每 250ms 全树重渲染导致操作卡顿
  const [deadline, setDeadline] = useState(0);

  // 尖叫（苗条）：查看扣置牌弹窗（点手牌上方的扣置牌背堆打开）
  const [heldViewOpen, setHeldViewOpen] = useState(false);

  // 我被淘汰：底部操作区抖动 1.2s
  const myElimTs = useStore((s) => (myId ? s.eliminatedAt[myId] : undefined));
  const [myElimPop, setMyElimPop] = useState(false);
  useEffect(() => {
    if (!myElimTs) return;
    setMyElimPop(true);
    const t = setTimeout(() => setMyElimPop(false), 1200);
    return () => clearTimeout(t);
  }, [myElimTs]);
  useEffect(() => {
    if (snap?.phase === 'playing' && snap?.turnPlayerId) {
      setDeadline(Date.now() + TURN_SECONDS * 1000);
    } else {
      setDeadline(0);
    }
  }, [snap?.turnPlayerId, snap?.phase, turnSeq]);

  const players = snap?.players ?? [];
  const me = players.find((p) => p.id === myId);
  // 秋小姐【翩跹】的「秋」标记：操作区常驻显示（座位徽章太小，用户反馈看不到）
  const qiuState =
    me?.roleId === 'ms-qiu'
      ? (me.roleState as { marks?: number; spent?: number; piaoxian?: boolean } | undefined)
      : undefined;
  // 静仔（29）的「Jing」标记：和秋标记同一套「小圆标 + 点开详情」，图标用龙卷风
  const jingState =
    me?.roleId === 'jing-zai' ? (me.roleState as { marks?: number } | undefined) : undefined;
  // 修普诺斯【眠龙】的睡眠之家（明置）：操作区小圆标，点开看牌面
  const asleepMe = !!me && (snap?.asleepIds?.includes(me.id) ?? false);
  const mySleepHouse = me ? (snap?.sleepHouses?.find((h) => h.playerId === me.id)?.cards ?? null) : null;
  // 嘟嘟可【星枢】：牌面只有本人可见（张数公开），操作区小圆标点开看自己的牌堆
  const myStarPivot = me ? (snap?.starPivots?.find((p) => p.playerId === me.id) ?? null) : null;
  const starPivotLost = !!me && (snap?.skillsLostIds?.includes(me.id) ?? false);
  // 房导【整备】：常驻显示奇想点数与已觉醒技能
  const directorState =
    me?.roleId === 'director'
      ? (me.roleState as
          | {
              whimsy?: number;
              awakened?: string[];
              insight?: string | null;
              pranks?: number;
              honored?: boolean;
              chuanDaoCharges?: number;
            }
          | undefined)
      : undefined;
  const amDirectorStudent = !!snap?.directorStudents?.some((s) => s.playerId === myId);
  const roomMe = room?.players.find((p) => p.id === myId); // 房间视图：含 isDev/devDraw（快照无）
  const myIdx = players.findIndex((p) => p.id === myId);
  const opponents =
    myIdx >= 0
      ? [...players.slice(myIdx + 1), ...players.slice(0, myIdx)]
      : players.filter((p) => p.id !== myId);
  const believerAutoPass = useStore((s) => s.believerAutoPass);
  const toggleBelieverAutoPass = useStore((s) => s.toggleBelieverAutoPass);
  const rawControlledBeliever = useMemo(
    () => players.find((p) => p.id === snap?.turnPlayerId && p.believer?.ownerId === myId),
    [players, snap?.turnPlayerId, myId],
  );
  const believerCantBeat = useMemo(() => {
    if (!rawControlledBeliever || !snap?.table || snap.phase !== 'playing') return false;
    return listPlayable(rawControlledBeliever.hand ?? [], snap.table, defaultRules, snap.orderReversed).length === 0;
  }, [rawControlledBeliever, snap?.table, snap?.phase, snap?.orderReversed]);
  const suppressBelieverView = believerAutoPass && believerCantBeat && room?.phase !== 'finished' && !skillAsk;
  const controlledBeliever = suppressBelieverView ? undefined : rawControlledBeliever;
  useEffect(() => {
    if (!suppressBelieverView || !rawControlledBeliever) return;
    const timer = setTimeout(() => {
      void pass();
    }, 60);
    return () => clearTimeout(timer);
  }, [suppressBelieverView, rawControlledBeliever?.id, pass]);
  const activeSeat = controlledBeliever ?? me;
  const activeSeatId = activeSeat?.id ?? '';
  useEffect(() => {
    clearSelection();
  }, [activeSeatId, clearSelection]);
  const proxyAskedBeliever = useMemo(() => {
    const pid = snap?.pendingAsk?.playerId;
    if (!pid || pid === myId) return undefined;
    return players.find((p) => p.id === pid && p.believer?.ownerId === myId);
  }, [players, snap?.pendingAsk?.playerId, myId]);
  const myTurn = snap?.phase === 'playing' && !!activeSeat && snap?.turnPlayerId === activeSeat.id;
  const myHand: readonly CardT[] = activeSeat?.hand ?? [];
  const myRoleId = me?.roleId ?? '';
  const myRole = getRole(myRoleId);
  const skins = useSkins();
  const syncRoleSkin = useStore((s) => s.syncRoleSkin);
  const doggieForms = useStore((s) => s.doggieForms);
  const doggieFormCooldownUntil = useStore((s) => s.doggieFormCooldownUntil);
  const toggleMyDoggieForm = useStore((s) => s.toggleMyDoggieForm);
  const myWushuangSerial = useWushuangSerial();
  const mySkinId = myRoleId ? getRoleSkinId(myRoleId, skins) : undefined;
  const myFycActive = isFengYeCiSkin(myRoleId, mySkinId);
  const myMyyActive = isMuYunYaoSkin(myRoleId, mySkinId);
  const myMyyJinSheng = myMyyActive && Boolean(me && !me.eliminated && me.handCount >= 7);
  const myYldActive = isYinLinDuSkin(myRoleId, mySkinId);
  const myFycForm: FengYeCiForm = doggieForms[myId] ?? 'A';
  const [fycCooldownLeft, setFycCooldownLeft] = useState(0);

  useEffect(() => {
    if (!myFycActive || doggieFormCooldownUntil <= Date.now()) {
      setFycCooldownLeft(0);
      return;
    }
    const tick = () => {
      const left = Math.max(0, Math.ceil((doggieFormCooldownUntil - Date.now()) / 1000));
      setFycCooldownLeft(left);
    };
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [myFycActive, doggieFormCooldownUntil]);

  useEffect(() => {
    const def = myRoleId ? getRoleSkinDef(myRoleId, mySkinId) : undefined;
    if (myFycActive) {
      setSkinOverrides({
        table: myFycForm === 'B' ? 'feng-ye-ci-b' : 'feng-ye-ci-a',
        cardBack: 'feng-ye-ci',
        cardFace: 'feng-ye-ci',
      });
    } else if (def && (def.table || def.cardBack || def.cardFace || def.seasonSkinId)) {
      setSkinOverrides({
        table: def.table,
        cardBack: def.cardBack,
        cardFace: def.cardFace,
        seasonSkinId: def.seasonSkinId,
      });
    } else {
      setSkinOverrides(null);
    }
  }, [myRoleId, mySkinId, myFycActive, myFycForm]);
  // 仅在离开牌桌卸载组件时清理皮肤覆写，避免切形态 A<->B 时短暂回落默认白底造成白屏闪烁
  useEffect(() => {
    return () => {
      setSkinOverrides(null);
    };
  }, []);
  useEffect(() => {
    if (!myRoleId) return;
    syncRoleSkin(
      mySkinId ?? 'default',
      myFycActive ? { serial: myWushuangSerial, form: myFycForm } : undefined,
    );
  }, [myRoleId, mySkinId, myFycActive, myWushuangSerial, myFycForm, syncRoleSkin]);
  const activeGlobalSeasonSkin = useActiveSeasonSkin();
  const myRoleSkinDef = myRoleId ? getRoleSkinDef(myRoleId, mySkinId) : undefined;
  const activeDunhuangSkin =
    myRoleSkinDef?.seasonSkinId
      ? getSeasonSkinById(myRoleSkinDef.seasonSkinId) ?? activeGlobalSeasonSkin
      : skins.table === DUNHUANG_TABLE_ID
        ? activeGlobalSeasonSkin
        : null;
  const showFycTableAmbient =
    myFycActive || skins.table === 'feng-ye-ci-a' || skins.table === 'feng-ye-ci-b';
  const showMyyTableAmbient = myMyyActive || skins.table === MU_YUN_YAO_SKIN_ID;
  const showYldTableAmbient = myYldActive || skins.table === YIN_LIN_DU_SKIN_ID;
  const anyMyyJinShengActive = Boolean(
    snap?.players.some((p) => {
      if (p.believer || p.eliminated || p.handCount < 7) return false;
      const rp = room?.players.find((x) => x.id === p.id);
      const sid = resolvePlayerSkinId(
        p.roleId,
        { isMe: p.id === myId, isBot: rp?.isBot ?? false, remoteSkinId: rp?.roleSkinId },
        skins,
      );
      return isMuYunYaoSkin(p.roleId, sid);
    }),
  );
  const activeFycTableForm: FengYeCiForm = myFycActive
    ? myFycForm
    : skins.table === 'feng-ye-ci-b'
      ? 'B'
      : 'A';
  const effRoles = useMemo(() => {
    if (controlledBeliever) return [];
    const list = myRole ? [myRole] : [];
    for (const cr of snap?.copiedRoles ?? []) {
      const def = getRole(cr.roleId);
      if (def) list.push(def);
    }
    return list;
  }, [controlledBeliever, myRole, snap?.copiedRoles]);
  const effSoloJoker = effRoles.some((r) => !!r.soloJoker);
  const effWildRanks = useMemo(() => {
    const set = new Set<Rank>();
    for (const r of effRoles) for (const wr of r.wildRanks ?? []) set.add(wr);
    return set.size > 0 ? [...set] : undefined;
  }, [effRoles]);
  const effStraightAsBomb = effRoles.some((r) => !!r.straightAsBomb);
  const effElmySplit = effRoles.some((r) => !!r.elmySplitResponse);
  const effCanFlip = effRoles.some((r) => !!r.canFlipResponse);
  const effDeclaration = effRoles.find((r) => !!r.declaration)?.declaration;
  const finished = room?.phase === 'finished';

  // 终局弹窗延迟 1.6s：先让桌面/出牌记录停留，看清最后打出的牌再盖弹窗（2026-12-06 用户反馈）
  const [showFinishModal, setShowFinishModal] = useState(false);
  useEffect(() => {
    if (!finished) {
      setShowFinishModal(false);
      return;
    }
    const t = setTimeout(() => setShowFinishModal(true), 1600);
    return () => clearTimeout(t);
  }, [finished]);

  // 先出牌、后询问（1.1s 闸门）：GameTable 的座位高亮/手牌直选与 AskPanel 同步显现
  const [askShown, setAskShown] = useState(false);
  const askId = skillAsk?.askId ?? '';
  useEffect(() => {
    if (!askId) {
      setAskShown(false);
      return;
    }
    const justPlayed = Date.now() - lastPlayAt < 1200;
    if (!justPlayed) {
      setAskShown(true);
      return;
    }
    setAskShown(false);
    const t = setTimeout(() => setAskShown(true), 1100);
    return () => clearTimeout(t);
  }, [askId, lastPlayAt]);

  const activeAsk = askShown ? skillAsk : null;
  const askDeclineAction = !finished && !revealStaging ? getAskDeclineAction(activeAsk) : null;
  const previewOptionCardIds = useMemo<number[]>(() => {
    if (!activeAsk?.optionCardIds || !activeAsk.options?.length) return [];
    const opt =
      activeAsk.options.length === 1
        ? activeAsk.options[0]!
        : askPreviewOption && activeAsk.options.includes(askPreviewOption)
          ? askPreviewOption
          : null;
    return opt ? (activeAsk.optionCardIds[opt] ?? []) : [];
  }, [activeAsk, askPreviewOption]);

  // ── 统一直接操作模式判定（全部派生自 activeAsk，不改任何规则语义）──
  const giveAsk =
    activeAsk && activeAsk.kind === 'distribute' && activeAsk.assignCards && !activeAsk.assignOptional ? activeAsk : null;
  const exchangeAsk =
    activeAsk && activeAsk.kind === 'distribute' && activeAsk.assignCards && activeAsk.assignOptional ? activeAsk : null;
  const pickTargetAsk = activeAsk && activeAsk.kind === 'pickTarget' ? activeAsk : null;
  const countDistAsk = activeAsk && activeAsk.kind === 'distribute' && !activeAsk.assignCards ? activeAsk : null;
  const directHandPickAsk = isDirectHandPick(activeAsk, myHand) ? activeAsk : null;
  const handComboAsk =
    activeAsk && (activeAsk.kind === 'cutIn' || activeAsk.kind === 'selfFollow' || activeAsk.kind === 'proxyPlay')
      ? activeAsk
      : null;

  const giveGiven = useStore((s) => s.giveGiven);
  const giveDrop = useStore((s) => s.giveDrop);
  /** 点选兜底：公主大风选一张手牌再点座位 / 党委博学选一张刚摸到的牌再点座位 */
  const [tapGiveCardId, setTapGiveCardId] = useState<number | null>(null);
  const [selectedDraftId, setSelectedDraftId] = useState<number | null>(null);
  useEffect(() => {
    setTapGiveCardId(null);
    setSelectedDraftId(null);
  }, [askId]);

  const [drag, setDrag] = useState<{
    mode: 'seat' | 'table';
    card: CardT;
    extraCount: number;
    dropLabel?: string;
    overSeat: string | null;
    overTable: boolean;
  } | null>(null);
  const dragGhostRef = useRef<HTMLDivElement | null>(null);
  const dragPosRef = useRef({ x: 0, y: 0 });
  /** 拖拽落点后短时间内屏蔽 click（防止松手触发点座位查看技能或重复点牌） */
  const suppressClickUntil = useRef(0);
  const dragActive = useRef(false);
  const dragCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => dragCleanup.current?.(), []);
  useEffect(() => {
    if (!activeAsk) dragCleanup.current?.();
  }, [activeAsk]);

  const seatAt = (x: number, y: number, allowAnySeat = false): string | null => {
    const el = document.elementFromPoint(x, y) as Element | null;
    const giveSeat = el?.closest('[data-give-seat]') as HTMLElement | null;
    if (giveSeat?.dataset.giveSeat) return giveSeat.dataset.giveSeat;
    if (allowAnySeat) {
      const seat = el?.closest('[data-seat-id]') as HTMLElement | null;
      return seat?.dataset.seatId ?? null;
    }
    return null;
  };

  const isOverTableDrop = (x: number, y: number, startY: number): boolean => {
    if (startY - y >= 56) return true;
    const el = document.elementFromPoint(x, y) as Element | null;
    return !!el?.closest('[data-table-drop]');
  };

  /** 通用卡片拖拽起手器：支持拖到座位（大风/博学）或向上拖到牌桌提交（技能/正常出牌） */
  const startCardDrag = (
    card: CardT,
    mode: 'seat' | 'table',
    ev: ReactPointerEvent<HTMLButtonElement>,
    onDropSeat?: (seatId: string) => void,
    onDropTable?: () => void,
    extraCount = 0,
    dropLabel?: string,
  ) => {
    if (dragActive.current) return;
    const startX = ev.clientX;
    const startY = ev.clientY;
    const isTouch = ev.pointerType !== 'mouse';
    let started = false;
    let holdTimer: ReturnType<typeof setTimeout> | null = null;

    let lastOverSeat: string | null = null;
    let lastOverTable = false;

    const begin = (x: number, y: number) => {
      started = true;
      dragActive.current = true;
      dragPosRef.current = { x, y };
      const allowAnySeat = mode === 'table' && !!onDropSeat;
      lastOverSeat = mode === 'seat' || allowAnySeat ? seatAt(x, y, allowAnySeat) : null;
      lastOverTable = mode === 'table' && !lastOverSeat ? isOverTableDrop(x, y, startY) : false;
      setDrag({
        mode,
        card,
        extraCount,
        dropLabel,
        overSeat: lastOverSeat,
        overTable: lastOverTable,
      });
      document.body.classList.add('is-card-dragging');
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
      dragActive.current = false;
      document.body.classList.remove('is-card-dragging');
      setDrag(null);
      dragCleanup.current = null;
    };

    const onMove = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - startX, e.clientY - startY);
      if (!started) {
        if (mode === 'table') {
          const dx = Math.abs(e.clientX - startX);
          const dy = Math.abs(e.clientY - startY);
          const up = startY - e.clientY;
          // 明显横向滑动 → 让出给手牌批量拖选
          if (dx >= 14 && dx > dy * 1.35) {
            cleanup();
            return;
          }
          // 向上或斜向上拖动 → 丝滑启动单/多张拖出
          if (up > (isTouch ? 16 : 12) && up >= dx * 0.9) {
            begin(e.clientX, e.clientY);
          }
        } else if (dist > (isTouch ? 10 : 16)) {
          if (isTouch) {
            cleanup();
            return;
          }
          begin(e.clientX, e.clientY);
        }
        if (!started) return;
      }
      dragPosRef.current = { x: e.clientX, y: e.clientY };
      if (dragGhostRef.current) {
        dragGhostRef.current.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0)`;
      }
      const allowAnySeat = mode === 'table' && !!onDropSeat;
      const nextOverSeat = mode === 'seat' || allowAnySeat ? seatAt(e.clientX, e.clientY, allowAnySeat) : null;
      const nextOverTable = mode === 'table' && !nextOverSeat ? isOverTableDrop(e.clientX, e.clientY, startY) : false;
      if (nextOverSeat !== lastOverSeat || nextOverTable !== lastOverTable) {
        lastOverSeat = nextOverSeat;
        lastOverTable = nextOverTable;
        setDrag((d) => (d ? { ...d, overSeat: nextOverSeat, overTable: nextOverTable } : d));
      }
    };

    const onUp = (e: PointerEvent) => {
      const didStart = started;
      const allowAnySeat = mode === 'table' && !!onDropSeat;
      const targetSeat = didStart && (mode === 'seat' || allowAnySeat) ? seatAt(e.clientX, e.clientY, allowAnySeat) : null;
      const hitTable = didStart && mode === 'table' && !targetSeat ? isOverTableDrop(e.clientX, e.clientY, startY) : false;
      cleanup();
      if (didStart) suppressClickUntil.current = Date.now() + 320;
      if (targetSeat) onDropSeat?.(targetSeat);
      else if (hitTable) onDropTable?.();
    };

    const onCancel = () => cleanup();

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    if (isTouch && mode === 'seat') {
      holdTimer = setTimeout(() => {
        holdTimer = null;
        if (!started) begin(startX, startY);
      }, 190);
    }
    dragCleanup.current = cleanup;
  };

  /** 手牌指针按下：大风拖到座位 / 技能选牌或插队狂吠代打向上拖到牌桌提交 */
  const onHandCardPointerDown = (cardId: number, ev: ReactPointerEvent<HTMLButtonElement>) => {
    const card = myHand.find((c) => c.id === cardId);
    if (!card) return;
    if (giveAsk) {
      if (giveGiven.some((g) => g.cardId === cardId)) return;
      startCardDrag(card, 'seat', ev, (seatId) => {
        setTapGiveCardId(null);
        giveDrop(cardId, seatId);
      });
      return;
    }
    if (directHandPickAsk) {
      const min = directHandPickAsk.min ?? 1;
      const max = directHandPickAsk.max ?? myHand.length;
      const bundle = askPickedIds.includes(cardId) ? askPickedIds : min === 1 ? [cardId] : [...askPickedIds, cardId];
      startCardDrag(
        card,
        'table',
        ev,
        undefined,
        () => {
          if (bundle.length >= min && bundle.length <= max) {
            void answerSkill({ askId: directHandPickAsk.askId, cardIds: bundle });
          }
        },
        Math.max(0, bundle.length - 1),
      );
      return;
    }
    if (handComboAsk) {
      const bundle = askPickedIds.includes(cardId) ? askPickedIds : [cardId];
      startCardDrag(
        card,
        'table',
        ev,
        undefined,
        () => {
          if (bundle.length > 0) {
            void answerSkill({ askId: handComboAsk.askId, choice: 'yes', cardIds: bundle });
          }
        },
        Math.max(0, bundle.length - 1),
      );
      return;
    }
    // 正常轮到自己出牌：按住已选牌组（或单张）向上拖到牌桌即可丝滑打出；
    // 大祖【阻滞】：直接拖到任意玩家头像松手即可一步完成「出牌 + 将按住的牌放到该角色牌上」
    if (myTurn && !finished && !skillAsk && !organize) {
      const inSelection = selectedCardIds.includes(cardId);
      const bundle = inSelection ? selectedCardIds : [cardId];
      const submitDraggedPlay = () => {
        const orderRev = snap?.orderReversed ?? false;
        const dragUnoActive =
          !!myRole?.unoRules &&
          !(snap?.skillsLostIds?.includes(myId)) &&
          !(snap?.roundSkillsDisabledIds?.includes(myId)) &&
          !(snap?.sealedSkillIds?.includes(myId)) &&
          (snap?.globalSkillsDisabledRounds ?? 0) === 0;
        const dragSoloJoker = effSoloJoker || dragUnoActive;
        const dragGuiCai = snap?.guiCaiArmedId === myId;
        if (inSelection) {
          const pickedCards = myHand.filter((c) => selectedCardIds.includes(c.id));
          if (parseComboWithWild(myHand, pickedCards, orderRev, dragSoloJoker, effWildRanks, snap?.table ?? null, effStraightAsBomb, effElmySplit, snap?.wildCardIds, dragGuiCai, undefined, !!snap?.gengZiDdzActive)) {
            void play();
            return true;
          }
          return false;
        }
        const singleCombo = parseComboWithWild(myHand, [card], orderRev, dragSoloJoker, effWildRanks, snap?.table ?? null, effStraightAsBomb, effElmySplit, snap?.wildCardIds, dragGuiCai, undefined, !!snap?.gengZiDdzActive);
        if (singleCombo) {
          useStore.setState({ selectedCardIds: [cardId] });
          void play();
          return true;
        }
        return false;
      };
      const isBoardDropRole = myRole?.id === 'da-zu' || myRole?.id === 'xiao-zu';
      const daZuDropSeat = isBoardDropRole
        ? (seatId: string) => {
            if (submitDraggedPlay()) {
              pendingDaZuDropRef.current = { seatId, cardId, at: Date.now() };
            }
          }
        : undefined;
      startCardDrag(
        card,
        'table',
        ev,
        daZuDropSeat,
        () => {
          pendingDaZuDropRef.current = null;
          submitDraggedPlay();
        },
        Math.max(0, bundle.length - 1),
        isBoardDropRole ? '拖到牌桌出牌 · 或直接拖到头像贴牌' : STR.game.playTableDropZone,
      );
    }
  };

  /** 党委【博学】刚摸到的牌拖到对手座位交换 */
  const onDraftPointerDown = (cardId: number, ev: ReactPointerEvent<HTMLButtonElement>) => {
    if (!exchangeAsk) return;
    const card = (exchangeAsk.cards ?? []).find((c) => c.id === cardId);
    if (!card) return;
    startCardDrag(card, 'seat', ev, (seatId) => {
      setSelectedDraftId(null);
      setAskExchange(cardId, seatId);
    });
  };

  /** 手牌点击：区分普通出牌、整理换位、技能直接选牌、公主大风点选兜底 */
  const onHandToggle = (cardId: number) => {
    if (Date.now() < suppressClickUntil.current) return;
    if (giveAsk) {
      if (giveGiven.some((g) => g.cardId === cardId)) return;
      setTapGiveCardId((cur) => (cur === cardId ? null : cardId));
      return;
    }
    if (directHandPickAsk) {
      const min = directHandPickAsk.min ?? 1;
      const max = directHandPickAsk.max ?? myHand.length;
      if (min === 1 && max === 1) {
        void answerSkill({ askId: directHandPickAsk.askId, cardIds: [cardId] });
      } else {
        toggleAskPick(cardId, max);
      }
      return;
    }
    if (handComboAsk) {
      toggleAskPick(cardId);
      return;
    }
    if (myTurn && !finished && !skillAsk) {
      if (organize) onOrganizeTap(cardId);
      else toggleSelect(cardId);
    }
  };

  // 直接操作手牌时的禁用牌列表（如引吭/再问/尖叫只允许选部分手牌，其余变暗不可选）
  const handDisabledIds = useMemo(() => {
    if (!directHandPickAsk?.cards) return undefined;
    const allowed = new Set(directHandPickAsk.cards.map((c) => c.id));
    return myHand.filter((c) => !allowed.has(c.id)).map((c) => c.id);
  }, [directHandPickAsk, myHand]);

  const givenCardIds = useMemo(() => giveGiven.map((g) => g.cardId), [giveGiven]);

  const fogBlockedIds = useMemo(() => {
    const fog = snap?.fogCard;
    if (!fog) return undefined;
    const yy = !!snap?.yinYangActive;
    return myHand
      .filter((c) => {
        if (isJoker(fog)) return true;
        if (yy) return yinYangSuit(c) === yinYangSuit(fog) || (!isJoker(c) && c.rank === fog.rank);
        if (isJoker(c)) return false;
        return c.suit === fog.suit || c.rank === fog.rank;
      })
      .map((c) => c.id);
  }, [snap?.fogCard, snap?.yinYangActive, myHand]);

  const canDeckFlip =
    revealMode === 'manual' &&
    isLocalPlayerRevealer(revealed, myId, players) &&
    !finished &&
    !!revealed &&
    revealed.source === 'deck' &&
    revealFlippedCount < revealed.cards.length;

  const handInteractive =
    !!giveAsk || !!directHandPickAsk || !!handComboAsk || (myTurn && !finished && !skillAsk);
  const directHandMax = directHandPickAsk ? (directHandPickAsk.max ?? myHand.length) : undefined;
  const handSwipeSelect =
    !giveAsk &&
    !organize &&
    (!!handComboAsk ||
      (!!directHandPickAsk && (directHandMax ?? 0) > 1) ||
      (myTurn && !finished && !skillAsk));

  // 中央暂存区（线下打牌感）：本回合所有打过的牌（含刚出的当前一手）+ 判定牌；
  // 回合结束统一弃置（roundPlayLog/judgedCards 随 round:ended 清空）；
  // 重连首快照日志为空时补当前桌面一手（谁出的由出牌记录条展示，暂存区不标名字）
  const pileEntries =
    snap?.table && roundPlayLog.length === 0
      ? [{ playerId: tablePlayerId ?? '', combo: snap.table }]
      : roundPlayLog;

  // 暂存区新增牌时滚到最底（新打的牌在摊开区的末尾，超高一屏时可滚动）；
  // 技能询问条出现时也滚一次——询问条会占掉牌桌高度，刚打出的牌不能被顶出可视区
  const pileRef = useRef<HTMLDivElement>(null);
  const latestItemRef = useRef<HTMLDivElement | null>(null);
  const stagedStripRef = useRef<HTMLDivElement | null>(null);
  const playMountedRef = useRef(false);
  const lastFlownPlayKeyRef = useRef('');
  const prevStagedCountRef = useRef(0);
  const openingDealtRef = useRef(false);

  const getOriginRect = (playerId: string): DOMRect | null => {
    if (!playerId) return null;
    if (playerId === myId) {
      const handEl = document.querySelector('[data-hand-anchor]');
      if (!handEl) return null;
      const r = handEl.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return null;
      return new DOMRect(r.left + r.width / 2 - 28, r.top + 8, 56, 78);
    }
    const safeId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(playerId) : playerId.replace(/"/g, '\\"');
    const seatEl = document.querySelector(`[data-seat-hand="${safeId}"]`) ?? document.querySelector(`[data-seat-id="${safeId}"]`);
    if (!seatEl) return null;
    const r = seatEl.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? r : null;
  };

  // 出牌飞落牌桌：自己手牌区 / 对手身前实体牌背 -> 中央暂存区最新一手
  const hasTable = Boolean(snap?.table);
  const latestPlay = pileEntries.length > 0 ? pileEntries[pileEntries.length - 1] : null;
  const latestPlayKey = latestPlay
    ? `${pileEntries.length}-${latestPlay.playerId}-${latestPlay.combo.cards.map((c) => c.id).join(',')}`
    : '';

  useLayoutEffect(() => {
    if (!playMountedRef.current) {
      playMountedRef.current = true;
      lastFlownPlayKeyRef.current = hasTable ? latestPlayKey : '';
      return;
    }
    if (!latestPlayKey || !hasTable || !latestPlay) {
      lastFlownPlayKeyRef.current = '';
      return;
    }
    if (latestPlayKey === lastFlownPlayKeyRef.current) return;
    if (!latestItemRef.current) return;
    const originRect = getOriginRect(latestPlay.playerId);
    if (!originRect) return;
    const cardEls = Array.from(
      latestItemRef.current.querySelectorAll<HTMLElement>('.table-pile-cards > .table-card-deal'),
    ).slice(0, 10);
    if (cardEls.length === 0) return;
    lastFlownPlayKeyRef.current = latestPlayKey;
    flyElementsFrom(cardEls, originRect, {
      staggerMs: 26,
      duration: 300,
      startScale: latestPlay.playerId === myId ? 0.84 : 0.62,
      rotate: latestPlay.playerId === myId ? -2.5 : -5,
    });
  }, [latestPlayKey, hasTable]);

  // 公开弃牌飞入暂存条
  useLayoutEffect(() => {
    const curLen = stagedDiscards.length;
    if (curLen === 0) {
      prevStagedCountRef.current = 0;
      return;
    }
    if (curLen <= prevStagedCountRef.current) {
      prevStagedCountRef.current = curLen;
      return;
    }
    const startIdx = prevStagedCountRef.current;
    prevStagedCountRef.current = curLen;
    if (!stagedStripRef.current) return;
    const entries = Array.from(stagedStripRef.current.querySelectorAll<HTMLElement>('.table-staged-entry'));
    for (let i = startIdx; i < curLen; i++) {
      const entryData = stagedDiscards[i];
      const entryEl = entries[i];
      if (!entryData || !entryEl) continue;
      const originRect = getOriginRect(entryData.playerId);
      if (!originRect) continue;
      const cards = Array.from(entryEl.querySelectorAll<HTMLElement>('.staged-card-tag')).slice(0, 10);
      flyElementsFrom(cards, originRect, {
        staggerMs: 28,
        duration: 280,
        startScale: 0.78,
        rotate: -5,
      });
    }
  }, [stagedDiscards.length]);

  // 开局利落轮转发牌（~0.9s，不阻断交互；断线重连进入已有进度局时自动跳过）
  useEffect(() => {
    if (!snap || snap.phase !== 'playing' || finished) {
      openingDealtRef.current = false;
      return;
    }
    if (openingDealtRef.current || myHand.length === 0) return;
    openingDealtRef.current = true;
    const isFreshOpening =
      pileEntries.length === 0 && (snap.discardCount ?? 0) === 0 && roundPlayLog.length === 0;
    if (!isFreshOpening) return;

    const raf = requestAnimationFrame(() => {
      const deckEl = document.querySelector('[data-deck-anchor]');
      if (!deckEl) return;
      const deckRect = deckEl.getBoundingClientRect();
      if (deckRect.width === 0 || deckRect.height === 0) return;

      const targets: DealTarget[] = [];
      const startIdx = Math.max(
        0,
        players.findIndex((p) => p.id === (snap.roundLeaderId || myId)),
      );
      for (let offset = 0; offset < players.length; offset++) {
        const p = players[(startIdx + offset) % players.length];
        if (!p || p.eliminated) continue;
        if (p.id === myId) {
          const handEl = document.querySelector('[data-hand-anchor]');
          if (handEl && myHand.length > 0) {
            const hr = handEl.getBoundingClientRect();
            if (hr.width > 0 && hr.height > 0) {
              targets.push({
                rect: new DOMRect(hr.left + hr.width / 2 - 28, hr.top + 8, 56, 78),
                count: myHand.length,
                isMe: true,
              });
            }
          }
        } else {
          const safeId =
            typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
              ? CSS.escape(p.id)
              : p.id.replace(/"/g, '\\"');
          const r = (document.querySelector(`[data-seat-hand="${safeId}"]`) ?? document.querySelector(`[data-seat-id="${safeId}"]`))?.getBoundingClientRect();
          const cnt = p.roleId === 'xin-jian' ? 5 : Math.max(0, p.handCount);
          if (r && r.width > 0 && r.height > 0 && cnt > 0) {
            targets.push({ rect: r, count: cnt, isMe: false });
          }
        }
      }
      if (targets.length > 0) {
        flyOpeningDeal(deckRect, targets);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [snap?.phase, finished, myHand.length]);
  useEffect(() => {
    const el = pileRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    // 询问条出现时牌桌高度被压缩：把最新一手滚进可视区。scrollIntoView 会连同
    // 询问期间的 .game-table（滚动容器）一起滚，避免只滚暂存区内部、最新一手仍被裁掉
    latestItemRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [pileEntries.length, judgedCards.length, skillAsk?.askId]);

  // 窗口尺寸变化（转屏、缩窗）后重新对齐最新一手，避免又被挤出可视区
  useEffect(() => {
    const onResize = () => latestItemRef.current?.scrollIntoView({ block: 'nearest' });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // 实时预览：所选牌 → parseCombo（与服务端同一套解析器；倒序随快照；单王按角色解锁）；
  // 端庄（轴承）翻面选中时走翻面接牌校验（与服务端同一套 validateFlipResponse）
  const rev = snap?.orderReversed ?? false;
  const canFlip =
    myTurn &&
    !finished &&
    (effCanFlip || (snap?.grantedSkills?.includes('duan-zhuang') ?? false)) &&
    snap?.table !== null;
  const preview = useMemo((): {
    selected: readonly CardT[];
    combo: ReturnType<typeof parseCombo>;
    hint: string | null;
    ouYa?: boolean;
    pancake?: boolean;
    danShen?: boolean;
    wuWen?: boolean;
  } => {
    const selected = myHand.filter((c) => selectedCardIds.includes(c.id));
    // 温柔（组长）：我是宝贝且桌面是组长的牌 → 不能出（服务端同口径拒绝；预览提示、出牌按钮禁用）
    const babyBlocked =
      myTurn &&
      !!snap?.table &&
      snap.babyIds.includes(myId) &&
      snap.tableOwnerId != null &&
      snap.tableOwnerId === snap.babyOwnerId;
    if (babyBlocked) return { selected, combo: null, hint: STR.game.preview.babyBlocked };
    if (flippedCardId != null && snap?.table) {
      if (selected.length === 0) return { selected, combo: null, hint: STR.game.flipPickCards };
      const res = validateFlipResponse(
        snap.table,
        snap.prevTable ?? null,
        flippedCardId,
        selected,
        defaultRules,
        rev,
        effSoloJoker
      );
      if (!res.ok) return { selected, combo: null, hint: res.reason };
      return { selected, combo: res.combo, hint: null };
    }
    if (selected.length === 0) return { selected, combo: null, hint: null };
    const myGuiCaiArmed = snap?.guiCaiArmedId === myId;
    const myUnoActive =
      !!myRole?.unoRules &&
      !(snap?.skillsLostIds?.includes(myId)) &&
      !(snap?.roundSkillsDisabledIds?.includes(myId)) &&
      !(snap?.sealedSkillIds?.includes(myId)) &&
      (snap?.globalSkillsDisabledRounds ?? 0) === 0;
    const myUnoAwakened = myUnoActive && (snap?.unoAwakenedIds?.includes(myId) ?? false);
    const myMouBoShiActive =
      !!myRole?.mouXiaoHuaBoShi &&
      !(snap?.roundSkillsDisabledIds?.includes(myId)) &&
      (snap?.globalSkillsDisabledRounds ?? 0) === 0 &&
      !(snap?.skillsLostIds?.includes(myId));
    const tableUnoSuit = snap?.tableUnoSuit ?? null;
    if (myMouBoShiActive && snap?.table && snap.table.type !== 'single') {
      return { selected, combo: null, hint: '【博识】你只能响应单牌' };
    }
    const myGengZiDdz = !!snap?.gengZiDdzActive;
    // 党委【闪击】：3 可当王用；德育·常侍【无问】：顺子视作同张数均数炸弹；界·柱神【巨能柱】/小花【鬼才】/谋·小花【博识】/耿子【拙算】斗地主
    const combo = parseComboWithWild(myHand, selected, rev, effSoloJoker || myUnoActive, effWildRanks, snap?.table ?? null, effStraightAsBomb, effElmySplit, snap?.wildCardIds, myGuiCaiArmed, myMouBoShiActive, myGengZiDdz);
    if (!combo) return { selected, combo: null, hint: invalidReason(selected) };
    // 迷雾（德育·常侍）：客户端预览同步校验本回合禁令
    const yy = !!snap?.yinYangActive;
    const fog = snap?.fogCard ?? null;
    if (fog) {
      if (isJoker(fog)) return { selected, combo: null, hint: STR.game.fogJokerRule };
      const fogSuit = suitDisplayName(fog.suit, yy);
      const fogRank = rankLabel(fog.rank);
      if (selected.some((c) => (yy ? yinYangSuit(c) === yinYangSuit(fog) : !isJoker(c) && c.suit === fog.suit))) {
        return { selected, combo: null, hint: STR.game.fogBlockedSuit.replace('{suit}', fogSuit) };
      }
      if (
        selected.some((c) => !isJoker(c) && c.rank === fog.rank) ||
        combo.resolved.some((r) => r.rank === fog.rank)
      ) {
        return { selected, combo: null, hint: STR.game.fogBlockedRank.replace('{rank}', fogRank) };
      }
    }
    const finish = myGengZiDdz ? null : finishHint(combo, myHand.length, rev);
    const warn = myGengZiDdz
      ? snap?.table && !canDdzBeat(combo, snap.table, defaultRules, rev)
        ? '【拙算】斗地主规则下压不过桌面牌型'
        : null
      : finish ?? beatReason(combo, snap?.table ?? null, rev);
    if (myGengZiDdz && !warn) {
      return { selected, combo, hint: `【拙算】斗地主：${combo.label}`, wuWen: true };
    }
    // 走读无名【只身】：拥有「独」标记时，起牌与接牌每次至少打出 2 张
    if (snap?.minPlayCards && snap.minPlayCards > 1 && combo.length < snap.minPlayCards) {
      return { selected, combo, hint: `【只身】拥有「独」标记时，每次至少打出 ${snap.minPlayCards} 张手牌` };
    }
    // 神阿毛【AH！NO】单王指定花色限制（对非神阿毛玩家生效；神阿毛走下方 UNO 校验）
    if (!myUnoActive && tableUnoSuit !== null && !cardMatchesUnoForcedSuit(selected, tableUnoSuit, yy)) {
      return { selected, combo, hint: `【AH！NO】桌面单王已指定花色 ${suitDisplayName(tableUnoSuit, yy)}，打出的牌须包含该花色` };
    }
    // 神阿毛【AH！NO】UNO 规则预览
    if (myUnoActive && !finish) {
      if (myHand.length === 1 && selected.length === 1 && isJoker(selected[0]!)) {
        return { selected, combo, hint: '【AH！NO】最后一张不能留王，不能以单王收尾' };
      }
      const unoHand20 = myHand.length === 20;
      const unoOwnMulti = snap?.tableOwnerId === myId && (snap?.table?.length ?? 0) >= 3;
      const singleOk = selected.length === 1 && isUnoSingleBeat(selected[0]!, snap?.table ?? null, tableUnoSuit, unoOwnMulti, yy);
      if (singleOk) {
        return { selected, combo, hint: unoOwnMulti ? '【AH！NO】同花色单牌衔接' : '【AH！NO】UNO 单牌响应', wuWen: true };
      }
      if (!unoHand20) {
        if (selected.length === 1) {
          return {
            selected,
            combo,
            hint: unoOwnMulti
              ? '【AH！NO】衔接自己的三张及以上手牌时，须打出含其中任意花色的单牌或王'
              : tableUnoSuit !== null
                ? `【AH！NO】桌面单王已指定花色 ${suitDisplayName(tableUnoSuit, yy)}，只能打出该花色单牌或王`
                : '【AH！NO】只能用同花色、同点数或王响应桌面单牌',
          };
        }
        const suitOk = tableUnoSuit === null || cardMatchesUnoForcedSuit(selected, tableUnoSuit, yy);
        if (!(myUnoAwakened && selected.length >= 3 && !warn && suitOk)) {
          return {
            selected,
            combo,
            hint: !suitOk
              ? `【AH！NO】桌面单王已指定花色 ${suitDisplayName(tableUnoSuit!, yy)}，打出的牌须包含该花色`
              : myUnoAwakened
                ? '【乱战】仅可打出 UNO 单牌或压过桌面的三张及以上牌型'
                : '【AH！NO】未觉醒时只能打出单牌',
          };
        }
      } else if (tableUnoSuit !== null && !cardMatchesUnoForcedSuit(selected, tableUnoSuit, yy)) {
        return { selected, combo, hint: `【AH！NO】桌面单王已指定花色 ${suitDisplayName(tableUnoSuit, yy)}，打出的牌须包含该花色` };
      }
    }
    // 谋·小花【博识】：响应单牌时 2~3 张点数和 mod 13 代替单牌打出
    if (myMouBoShiActive && snap?.table?.type === 'single' && !finish && combo.label.startsWith('博识单')) {
      return { selected, combo, hint: `【博识】${selected.length} 张牌点数和 mod 13 代替单牌打出`, wuWen: true };
    }
    // 鬼才（小花）：开启本手限定技后，逐张约数/倍数响应——「压不过」不再是警告
    if (myGuiCaiArmed && snap?.table && !finish && matchGuiCaiDivisorMultiple(selected, snap.table)) {
      return { selected, combo, hint: '【鬼才】约数/倍数逐张响应', wuWen: true };
    }
    // 射术（钢蛋）：响应时只能打出牌型、张数、点数完全一致的手牌（不要求花色）
    if (myRole?.exactMatchResponse && snap?.table && !finish) {
      if (isExactSameCombo(combo, snap.table)) {
        return { selected, combo, hint: '【射术】完全一致响应', ouYa: true };
      }
      return { selected, combo, hint: '【射术】响应时只能打出与桌面牌型、张数、点数完全一致的手牌' };
    }
    // 呕哑（玊）：接牌时包含桌面全部实际点数的任意合法牌型——无视管牌规则，「压不过」不再是警告
    if (warn && !finish && myRole?.ouYa && snap?.table && ouYaCovers(combo, snap.table)) {
      return { selected, combo, hint: STR.game.ouYaHint, ouYa: true };
    }
    // 现充（狄唙）：单牌接对子（不含对王；正序大一级或单 2，倒序小一级或单 3）
    if (
      warn &&
      !finish &&
      myRole?.singleBeatsPair &&
      !(snap?.skillsLostIds?.includes(myId)) &&
      !(snap?.roundSkillsDisabledIds?.includes(myId)) &&
      !(snap?.sealedSkillIds?.includes(myId)) &&
      (snap?.globalSkillsDisabledRounds ?? 0) === 0 &&
      snap?.table &&
      canSingleBeatPair(combo, snap.table, defaultRules, rev)
    ) {
      return { selected, combo, hint: '【现充】单牌接对子', ouYa: true };
    }
    // 迟醒（走读柱）：别人出牌后打出包含桌面点数的任意合法牌型（违纪，下 3 回合进入走读）
    if (
      warn &&
      !finish &&
      myRole?.id === 'zoudu-elm-yao' &&
      snap?.table &&
      tablePlayerId !== myId &&
      ouYaCovers(combo, snap.table)
    ) {
      return { selected, combo, hint: STR.game.chiXingHint, ouYa: true };
    }
    // 蛋神（首席 杰杰一世）：单 Q 压一切单牌、对 Q 压一切对子——「压不过」不再是警告
    if (
      warn &&
      !finish &&
      myRole?.id === 'skywalker' &&
      snap?.table &&
      combo.type === snap.table.type &&
      (combo.type === 'single' || combo.type === 'pair') &&
      combo.rank === 12
    ) {
      return { selected, combo, hint: STR.game.danShenHint, danShen: true };
    }
    // 吐饼（R.F）：无牌权响应时只能打 2/3 或炸弹——作为房导学员必出时不限制
    const rfRank = rev ? 3 : 15;
    if (
      myRole?.pancake &&
      snap?.table &&
      tablePlayerId !== myId &&
      !amDirectorStudent &&
      combo.type !== 'bomb' &&
      !((combo.type === 'single' || combo.type === 'pair') && combo.rank === rfRank)
    ) {
      return { selected, combo, hint: STR.game.rfRestrict.replace('{rank}', rev ? '3' : '2'), pancake: true };
    }
    // 界·柱神【巨能柱】：同牌型差 0/1 或多张逐一差 0/1 响应——「压不过」不再是警告
    if (effElmySplit && snap?.table && !finish) {
      if (snap.table.length >= 2 && selected.length === snap.table.length && (combo.type === 'gap' || (warn && matchElementwiseDiff1(selected, snap.table, rev)))) {
        return { selected, combo, hint: STR.game.elmySplitHint, wuWen: true };
      }
      if (warn && combo.type === snap.table.type && combo.length === snap.table.length && Math.abs(combo.rank - snap.table.rank) <= 1) {
        return { selected, combo, hint: STR.game.elmyDiffHint, wuWen: true };
      }
    }
    // 无问（德育·常侍）：顺子视作均数炸弹——保留顺子原牌型与实际炸弹提示
    if (!warn && effStraightAsBomb && combo.type === 'bomb' && combo.label.includes('视作')) {
      return {
        selected,
        combo,
        hint: STR.game.wuWenHint.replace('{n}', String(combo.length)).replace('{avg}', formatAvgRank(combo.rank)),
        wuWen: true,
      };
    }
    // 压不过但端庄可翻面 → 附翻面提示（防止没点桌面牌直接出导致「用不出」）
    const tip = warn && canFlip ? STR.game.flipSuggest : '';
    return { selected, combo, hint: warn ? STR.game.beatWarn.replace('{hint}', warn) + tip : null };
  }, [myHand, selectedCardIds, flippedCardId, snap?.table, snap?.prevTable, snap?.fogCard, snap?.yinYangActive, rev, myRole, effSoloJoker, effWildRanks, effStraightAsBomb, effElmySplit, canFlip, tablePlayerId, myTurn, myId, snap?.babyIds, snap?.babyOwnerId, snap?.tableOwnerId, snap?.wildCardIds, snap?.guiCaiArmedId, snap?.tableUnoSuit, snap?.unoAwakenedIds, snap?.skillsLostIds, snap?.roundSkillsDisabledIds, snap?.sealedSkillIds, snap?.globalSkillsDisabledRounds, snap?.gengZiDdzActive]);

  // 答疑改点：桌面牌型标签已按新点数重写（金色主显），小标展示原牌型（按实体牌重解析）
  const originalTableLabel =
    snap?.tableRankNote && snap?.table ? (parseCombo(snap.table.cards, defaultRules, rev)?.label ?? '') : '';

  const isLeader = snap?.table === null;
  const noPass = snap?.pancakeNoPass === true || snap?.directorMustPlay === true || snap?.mustPlay === true; // 吐饼 / 房导学员 / 苗条：能响应时不能过
  const turnPlayer = snap?.turnPlayerId ? players.find((p) => p.id === snap.turnPlayerId) : null;

  // 自动过牌：轮到我、桌面有牌、手里没有任何能管的组合时才自动过（随机 1.2–2s，避免对手用速度读牌）
  const autoPass = useStore((s) => s.autoPass);
  const toggleAutoPass = useStore((s) => s.toggleAutoPass);
  const noResponse = useMemo(() => {
    if (!autoPass || !myTurn || finished || !!skillAsk) return false;
    if (!snap?.table || noPass) return false;
    if (myHand.length === 0) return false;
    // 走读无名持有「独」标记且非走读时可主动用【无名】作王，不自动过牌抢节奏
    if (myRole?.id === 'zoudu-patrick') {
      const zp = me?.roleState as { duMarks?: number; inZoudu?: boolean; wuMingUsedRound?: boolean } | undefined;
      if (zp && !zp.inZoudu && (zp.duMarks ?? 0) > 0 && !zp.wuMingUsedRound) return false;
    }
    // 神女手握 2 且桌面为非 2/非 3 压一切单牌时可主动发动【金科】接牌，不自动过牌抢节奏
    if (myRole?.id === 'shen-nv' && snap.table.type === 'single' && myHand.some((c) => c.rank === 15)) {
      return false;
    }
    const playableList = playableWithWild(
      myHand,
      snap.table,
      rev,
      effSoloJoker,
      myRole?.mystic ?? false,
      effWildRanks,
      effStraightAsBomb,
      effElmySplit,
      snap?.wildCardIds,
      myRole?.exactMatchResponse,
      snap?.guiCaiArmedId === myId,
      {
        active:
          !!myRole?.unoRules &&
          !(snap?.skillsLostIds?.includes(myId)) &&
          !(snap?.roundSkillsDisabledIds?.includes(myId)) &&
          !(snap?.sealedSkillIds?.includes(myId)) &&
          (snap?.globalSkillsDisabledRounds ?? 0) === 0,
        awakened: snap?.unoAwakenedIds?.includes(myId) ?? false,
        tableUnoSuit: snap?.tableUnoSuit ?? null,
        allowMultiSuitMatch: snap?.tableOwnerId === myId && (snap?.table?.length ?? 0) >= 3,
        yinYang: !!snap?.yinYangActive,
      },
      !!myRole?.mouXiaoHuaBoShi &&
        !(snap?.roundSkillsDisabledIds?.includes(myId)) &&
        (snap?.globalSkillsDisabledRounds ?? 0) === 0 &&
        !(snap?.skillsLostIds?.includes(myId)),
      !!myRole?.singleBeatsPair &&
        !(snap?.skillsLostIds?.includes(myId)) &&
        !(snap?.roundSkillsDisabledIds?.includes(myId)) &&
        !(snap?.sealedSkillIds?.includes(myId)) &&
        (snap?.globalSkillsDisabledRounds ?? 0) === 0,
      !!snap?.gengZiDdzActive
    );
    const minPlay = snap?.minPlayCards ?? 0;
    return (minPlay > 1 ? playableList.filter((c) => c.length >= minPlay) : playableList).length === 0;
  }, [autoPass, myTurn, finished, skillAsk, snap?.table, snap?.tableOwnerId, snap?.minPlayCards, noPass, myHand, rev, myRole, me?.roleState, effSoloJoker, effWildRanks, effStraightAsBomb, effElmySplit, snap?.wildCardIds, snap?.guiCaiArmedId, snap?.tableUnoSuit, snap?.unoAwakenedIds, snap?.skillsLostIds, snap?.roundSkillsDisabledIds, snap?.sealedSkillIds, snap?.globalSkillsDisabledRounds, snap?.gengZiDdzActive, snap?.yinYangActive, myId]);
  const autoPassing = useRef(false);
  /** 大祖【阻滞】：拖牌直接到头像出牌时的自动续答队列（一步完成出牌 + 将整手牌放到该角色牌上） */
  const pendingDaZuDropRef = useRef<{ seatId: string; cardId: number; at: number } | null>(null);
  useEffect(() => {
    const pending = pendingDaZuDropRef.current;
    if (!pending || !skillAsk?.askId) return;
    if (Date.now() - pending.at > 4000) {
      pendingDaZuDropRef.current = null;
      return;
    }
    if (!skillAsk.prompt.includes('阻滞') && !skillAsk.prompt.includes('阻止')) return;
    if (skillAsk.kind === 'pickTarget' && skillAsk.targetCandidates?.includes(pending.seatId)) {
      pendingDaZuDropRef.current = null;
      void answerSkill({ askId: skillAsk.askId, targetPlayerId: pending.seatId });
    }
  }, [skillAsk, answerSkill]);
  useEffect(() => {
    if (!noResponse || selectedCardIds.length > 0) return;
    const wait = 1200 + Math.random() * 800;
    const timer = setTimeout(() => {
      if (autoPassing.current) return;
      autoPassing.current = true;
      void pass().finally(() => {
        autoPassing.current = false;
      });
    }, wait);
    return () => clearTimeout(timer);
  }, [noResponse, selectedCardIds.length, snap?.turnPlayerId, snap?.table?.label, myHand.length, snap?.unoDrawnThisTurn, pass]);

  // 主动技按钮（角色声明 skillActions + 屿昕【两面】复制老师的主动技，通用渲染）
  const skillActions = useMemo(() => {
    if (!me || finished) return [];
    const entries: {
      skillId: string;
      label: string;
      remainingFn?: (state: unknown, playerCount: number) => number | null;
      skillRemaining?: number | null;
      state: unknown;
      sourceRoleId?: string;
    }[] = [];
    const seen = new Set<string>();
    const mySkillsDisabledNow =
      (snap?.skillsLostIds?.includes(me.id) ?? false) ||
      (snap?.roundSkillsDisabledIds?.includes(me.id) ?? false) ||
      (snap?.sealedSkillIds?.includes(me.id) ?? false) ||
      (snap?.globalSkillsDisabledRounds ?? 0) > 0;
    const collect = (roleId: string, state: unknown, remainingMap?: Record<string, number | null>, tag?: string) => {
      const roleDef = getRole(roleId);
      for (const a of roleDef?.skillActions ?? []) {
        if (seen.has(a.skillId)) continue;
        if (a.hidden) continue;
        if (a.skillId === 'ah-no' && mySkillsDisabledNow) continue;
        if (a.visible && !a.visible(state, players.length)) continue;
        if (a.anyTime) {
          if (skillAsk && a.skillId !== 'ah-no') continue;
        } else {
          if (a.onlyWhenLeader && snap?.roundLeaderId !== me.id) continue;
          if (a.when === 'leading' && !(myTurn && snap?.table === null)) continue;
          if (a.when === 'myTurn' && !myTurn) continue;
          if (a.when === 'following' && !(myTurn && snap?.table !== null)) continue;
        }
        seen.add(a.skillId);
        const skillDef = roleDef?.skills.find((s) => s.id === a.skillId);
        entries.push({
          skillId: a.skillId,
          label: tag ? `${a.label}（${tag}）` : a.label,
          remainingFn: a.remaining ?? skillDef?.remaining,
          skillRemaining: remainingMap && a.skillId in remainingMap ? remainingMap[a.skillId] : undefined,
          state,
        });
      }
    };
    collect(me.roleId, me.roleState, me.skillRemaining);
    for (const cr of snap?.copiedRoles ?? []) {
      const srcPlayer = players.find((p) => p.id === cr.sourcePlayerId);
      const srcRoleName = getRole(cr.roleId)?.name ?? cr.roleId;
      collect(cr.roleId, srcPlayer?.roleState, srcPlayer?.skillRemaining, `${srcRoleName} ${cr.roundsLeft}轮`);
    }
    return entries;
  }, [me, finished, myTurn, snap?.table, snap?.roundLeaderId, snap?.copiedRoles, snap?.skillsLostIds, snap?.roundSkillsDisabledIds, snap?.sealedSkillIds, snap?.globalSkillsDisabledRounds, players, skillAsk]);

  // 我的技能说明（点开可读；当前可发动的高亮）
  const activeSkillIds = useMemo(() => new Set(skillActions.map((a) => a.skillId)), [skillActions]);
  const [expandedSkill, setExpandedSkill] = useState<string | null>(null);

  // 查看别人技能的弹窗（点对手座位打开）
  const [roleViewPlayer, setRoleViewPlayer] = useState<string | null>(null);

  // 整理手牌模式：点第一张选中，点第二张交换
  const [organizeSel, setOrganizeSel] = useState<number | null>(null);
  const handSelectedIds: number[] = giveAsk
    ? tapGiveCardId !== null
      ? [tapGiveCardId]
      : []
    : directHandPickAsk || handComboAsk
      ? askPickedIds
      : previewOptionCardIds.length > 0
        ? previewOptionCardIds
        : organize && organizeSel !== null
          ? [organizeSel]
          : selectedCardIds;
  // 秋小姐「秋」标记详情弹窗（小徽章点开）
  const [qiuDetailOpen, setQiuDetailOpen] = useState(false);
  const [jingDetailOpen, setJingDetailOpen] = useState(false);
  const [sleepDetailOpen, setSleepDetailOpen] = useState(false);
  // 嘟嘟可【星枢】详情弹窗（自己的牌堆，牌面只有本人可见）
  const [starDetailOpen, setStarDetailOpen] = useState(false);
  const [directorDetailOpen, setDirectorDetailOpen] = useState(false);
  /** 点别人的睡眠之家徽章：只读查看他明置的牌（明置区，所有人都能看） */
  const [peekSleepHouse, setPeekSleepHouse] = useState<string | null>(null);
  // 巨渊【暂信】：选好牌后点「暂信」，挑一张盖下并声明点数
  const [zanXinOpen, setZanXinOpen] = useState(false);
  const [zanXinCardId, setZanXinCardId] = useState<number | null>(null);
  const [zanXinRank, setZanXinRank] = useState<number>(3);
  const onOrganizeTap = (cardId: number) => {
    if (organizeSel === null) setOrganizeSel(cardId);
    else if (organizeSel === cardId) setOrganizeSel(null);
    else {
      swapHand(organizeSel, cardId);
      setOrganizeSel(null);
    }
  };

  // Esc 快捷关闭信息弹窗或清空选牌（不干扰技能询问）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (zanXinOpen) { setZanXinOpen(false); return; }
      if (roleViewPlayer) { setRoleViewPlayer(null); return; }
      if (peekSleepHouse) { setPeekSleepHouse(null); return; }
      if (heldViewOpen) { setHeldViewOpen(false); return; }
      if (qiuDetailOpen) { setQiuDetailOpen(false); return; }
      if (jingDetailOpen) { setJingDetailOpen(false); return; }
      if (sleepDetailOpen) { setSleepDetailOpen(false); return; }
      if (starDetailOpen) { setStarDetailOpen(false); return; }
      if (directorDetailOpen) { setDirectorDetailOpen(false); return; }
      if (expandedSkill) { setExpandedSkill(null); return; }
      if (!skillAsk && selectedCardIds.length > 0) clearSelection();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    zanXinOpen,
    roleViewPlayer,
    peekSleepHouse,
    heldViewOpen,
    qiuDetailOpen,
    jingDetailOpen,
    sleepDetailOpen,
    starDetailOpen,
    directorDetailOpen,
    expandedSkill,
    skillAsk,
    selectedCardIds.length,
    clearSelection,
  ]);

  // 过按钮防误触：已选牌时第一次点过只清选牌，3s 内再点才真正过牌
  const [passArmed, setPassArmed] = useState(false);
  useEffect(() => {
    if (!passArmed) return;
    const t = setTimeout(() => setPassArmed(false), 3000);
    return () => clearTimeout(t);
  }, [passArmed]);
  // 语境变化（换回合/桌面变化/新询问/开整理）→ 立即解除
  useEffect(() => {
    setPassArmed(false);
  }, [snap?.turnPlayerId, snap?.table, snap?.pendingAsk?.askId, snap?.phase, organize]);
  // 重新选牌 → 解除（杜绝"选好牌后误点一次就过"）
  useEffect(() => {
    if (selectedCardIds.length > 0) setPassArmed(false);
  }, [selectedCardIds]);
  const onPassClick = () => {
    if (passArmed && selectedCardIds.length === 0) {
      setPassArmed(false);
      void pass();
      return;
    }
    if (selectedCardIds.length > 0) {
      clearSelection();
      setPassArmed(true);
      toast('info', STR.game.passAgain);
      return;
    }
    void pass();
  };

  const footballCardVfx = useStore((s) => s.footballCardVfx);

  return (
    <div className={`screen game${activeAsk ? ' game-asking' : ''}`}>
      <Banner />
      <FengYeCiEntranceBanner />
      <MuYunYaoEntranceBanner />
      <YinLinDuEntranceBanner />
      <FengYeCiCanvas showTableAmbient={showFycTableAmbient} tableForm={activeFycTableForm} />
      <MuYunYaoCanvas showTableAmbient={showMyyTableAmbient} jinShengActive={anyMyyJinShengActive} />
      <YinLinDuCanvas showTableAmbient={showYldTableAmbient} orderReversed={Boolean(snap?.orderReversed)} />
      {activeDunhuangSkin && <DunhuangTableBackdrop skin={activeDunhuangSkin} />}
      <SkinVfxOverlay />
      <DunhuangVfxOverlay />
      {footballCardVfx && (
        <div
          key={footballCardVfx.id}
          className={`football-card-vfx is-${footballCardVfx.kind}`}
          aria-live="polite"
        >
          <div className="football-card-stage">
            {footballCardVfx.kind === 'red' ? (
              <div className="football-card-pair">
                <div className="football-card-rect card-yellow-ghost" />
                <div className="football-card-rect card-red-main">RED</div>
              </div>
            ) : footballCardVfx.kind === 'yellow' ? (
              <div className="football-card-rect card-yellow-main">YELLOW</div>
            ) : (
              <div className="football-card-rect card-clear-main">✓</div>
            )}
            <div className="football-card-title">
              {footballCardVfx.kind === 'red'
                ? '两黄变一红 · 红牌罚下！'
                : footballCardVfx.kind === 'yellow'
                  ? '黄牌警告！'
                  : '黄牌撤销'}
            </div>
            <div className="football-card-sub">{footballCardVfx.text}</div>
          </div>
        </div>
      )}

      <header className="game-top">
        <button className="btn btn-ghost" onClick={leaveRoom}>
          {STR.game.leave}
        </button>
        <span className="game-code">{room?.code ?? ''}</span>
        <span className="game-counts">
          <em>{STR.game.discard.replace('{n}', String(snap?.discardCount ?? 0))}</em>
        </span>
      </header>

      {/* 对手座位（移动端顶部横排，桌面端 ≥1000px 自动环绕牌桌左/上/右；点击查看技能） */}
      <div className="game-opponents">
        {(() => {
          const renderOpponentSeat = (p: (typeof opponents)[number]) => {
            const seatDropTarget =
              !p.eliminated &&
              ((!!giveAsk && (giveAsk.targetCandidates ?? []).includes(p.id)) ||
                (!!exchangeAsk && (exchangeAsk.targetCandidates ?? []).includes(p.id)));
            const seatGiveCount = giveAsk
              ? giveGiven.filter((g) => g.playerId === p.id).length
              : exchangeAsk
                ? Object.values(askExchange).filter((pid) => pid === p.id).length
                : 0;
            const isPickTarget =
              !p.eliminated && !!pickTargetAsk && (pickTargetAsk.targetCandidates ?? []).includes(p.id);
            const isCountDistTarget =
              !p.eliminated && !!countDistAsk && (countDistAsk.targetCandidates ?? []).includes(p.id);
            const tapGiveReady = seatDropTarget && (giveAsk ? tapGiveCardId !== null : selectedDraftId !== null);
            return (
              <PlayerSeat
                key={p.id}
                player={p}
                isMe={false}
                turnDeadline={snap?.turnPlayerId === p.id ? deadline : 0}
                giveTarget={seatDropTarget}
                giveOver={seatDropTarget && drag?.mode === 'seat' && drag.overSeat === p.id}
                giveCount={seatGiveCount}
                pickTarget={isPickTarget || isCountDistTarget || tapGiveReady}
                pickHint={
                  isCountDistTarget
                    ? STR.game.askSeatAllocHint
                    : STR.game.askSeatPickHint
                }
                allocCount={isCountDistTarget ? (askAlloc[p.id] ?? 0) : undefined}
                onAllocMinus={
                  isCountDistTarget ? () => allocStep(p.id, -1, countDistAsk.cardCount ?? 0) : undefined
                }
                onPickTarget={() => {
                  if (Date.now() < suppressClickUntil.current) return;
                  if (isPickTarget && pickTargetAsk) {
                    void answerSkill({ askId: pickTargetAsk.askId, targetPlayerId: p.id });
                  } else if (isCountDistTarget && countDistAsk) {
                    allocStep(p.id, 1, countDistAsk.cardCount ?? 0);
                  } else if (giveAsk && tapGiveCardId !== null) {
                    giveDrop(tapGiveCardId, p.id);
                    setTapGiveCardId(null);
                  } else if (exchangeAsk && selectedDraftId !== null) {
                    setAskExchange(selectedDraftId, p.id);
                    setSelectedDraftId(null);
                  }
                }}
                onView={() => {
                  if (Date.now() < suppressClickUntil.current) return;
                  setRoleViewPlayer(p.id);
                }}
                onSleepHouseView={() => setPeekSleepHouse(p.id)}
              />
            );
          };

          const leftOpps = opponents.length >= 2 ? opponents.slice(0, 1) : [];
          const rightOpps = opponents.length >= 2 ? opponents.slice(-1) : [];
          const topOpps =
            opponents.length === 1
              ? opponents
              : opponents.length >= 3
                ? opponents.slice(1, -1)
                : [];

          return (
            <>
              <div className="seats-left">{leftOpps.map(renderOpponentSeat)}</div>
              <div className="seats-top">{topOpps.map(renderOpponentSeat)}</div>
              <div className="seats-right">{rightOpps.map(renderOpponentSeat)}</div>
            </>
          );
        })()}
      </div>

      <div
        className={`game-table${drag?.mode === 'table' ? ' game-table-drop-active' : ''}${drag?.mode === 'table' && drag.overTable ? ' game-table-drop-over' : ''}`}
        data-table-drop="1"
      >
        {drag?.mode === 'table' && (
          <div className={`table-drop-banner${drag.overTable ? ' is-over' : ''}`}>
            {drag.dropLabel ?? STR.game.askTableDropZone}
            {drag.extraCount > 0 ? `（${drag.extraCount + 1} 张）` : ''}
          </div>
        )}
        {/* 本回合出牌记录条：每一手牌按时间序展示，回合结束统一弃置 */}
        <RoundHistory />
        {/* 中央实体双牌堆：厚度随 deckCount 变化的摸牌堆 + 实体弃牌堆；
            辛歼（神秘）另有独立牌堆/弃牌堆并排显示（只对本人可见） */}
        {!finished && (() => {
          // 牌堆翻牌冻结期内：每点一次牌堆顶，牌堆显示张数实时减 1，不提前暴露总翻牌数
          const deckCount = Math.max(
            0,
            (snap?.deckCount ?? 0) - (revealStaging && revealed?.source === 'deck' ? revealFlippedCount : 0),
          );
          const deckLayers = deckCount === 0 ? 0 : Math.min(6, Math.max(1, Math.ceil(deckCount / 22)));
          const discardCount = snap?.discardCount ?? 0;
          const discardLayers = discardCount === 0 ? 0 : Math.min(4, Math.max(1, Math.ceil(discardCount / 16)));
          const deckFlipLabel = revealFlippedCount === 0 ? STR.game.deckTapToFlip : STR.game.deckTapContinue;
          return (
            <div className="deck-row">
              <div
                className={`deck-zone${canDeckFlip ? ' deck-zone-flip-ready' : ''}`}
                role={canDeckFlip ? 'button' : undefined}
                tabIndex={canDeckFlip ? 0 : undefined}
                onClick={canDeckFlip ? flipNextRevealed : undefined}
                onKeyDown={
                  canDeckFlip
                    ? (ev) => {
                        if (ev.key === 'Enter' || ev.key === ' ') {
                          ev.preventDefault();
                          flipNextRevealed();
                        }
                      }
                    : undefined
                }
                title={canDeckFlip ? deckFlipLabel : STR.game.deckLeft.replace('{n}', String(deckCount))}
              >
                <div
                  className="deck-stack"
                  data-deck-anchor="1"
                  style={{ '--stack-layers': deckLayers } as React.CSSProperties}
                >
                  {deckLayers > 0 ? (
                    Array.from({ length: deckLayers }, (_, i) => {
                      const isTop = i === deckLayers - 1;
                      return (
                        <span
                          key={isTop ? `top-${deckCount}` : `under-${i}`}
                          className={`deck-back${isTop ? ' deck-back-top' : ''}`}
                          style={{ '--i': i } as React.CSSProperties}
                        />
                      );
                    })
                  ) : (
                    <span className="deck-back deck-back-empty" />
                  )}
                </div>
                {canDeckFlip && <span className="deck-flip-pill">👆 {deckFlipLabel}</span>}
                <em className="deck-count deck-count-pop" key={deckCount}>
                  {STR.game.deckLeft.replace('{n}', String(deckCount))}
                </em>
              </div>

              <div className="deck-zone discard-zone" title={STR.game.discard.replace('{n}', String(discardCount))}>
                <div className="discard-stack" data-discard-anchor="1">
                  {discardLayers > 0 ? (
                    Array.from({ length: discardLayers }, (_, i) => {
                      const isTop = i === discardLayers - 1;
                      return (
                        <span
                          key={isTop ? `dtop-${discardCount}` : `dunder-${i}`}
                          className={`discard-card${isTop ? ' discard-card-top' : ''}`}
                          style={{ '--di': i } as React.CSSProperties}
                        />
                      );
                    })
                  ) : (
                    <span className="discard-empty" aria-hidden="true">◇</span>
                  )}
                </div>
                <em className="deck-count">{STR.game.discard.replace('{n}', String(discardCount))}</em>
              </div>

              {(snap?.privateDeckCount != null || snap?.privateDiscardCount != null) && (
                <div className="deck-zone private-zone" title={STR.game.privateZoneTitle}>
                  <div className="deck-stack">
                    {(snap?.privateDeckCount ?? 0) > 0 ? (
                      Array.from({ length: Math.min(snap?.privateDeckCount ?? 0, 5) }, (_, i) => (
                        <span
                          key={i === 0 ? `ptop-${snap?.privateDeckCount ?? 0}` : `punder-${i}`}
                          className={`deck-back${i === 0 ? ' deck-back-top' : ''}`}
                          style={{ '--i': i } as React.CSSProperties}
                        />
                      ))
                    ) : (
                      <span className="deck-back deck-back-empty" />
                    )}
                  </div>
                  <em className="deck-count">{STR.game.privateDeck.replace('{n}', String(snap?.privateDeckCount ?? 0))}</em>
                  <em className="deck-count">{STR.game.privateDiscard.replace('{n}', String(snap?.privateDiscardCount ?? 0))}</em>
                </div>
              )}
            </div>
          );
        })()}

        <div className="table-stage">
        {snap?.table ? (
          <>
            {/* 中央暂存区（线下打牌感）：本回合所有打过的牌以真实牌面摊在场上——含刚出的当前一手
                （最新一手金框高亮，可点选翻面），谁出的看边上出牌记录条；回合结束统一弃置 */}
            {(pileEntries.length > 0 || judgedCards.length > 0) && (
              <div className="table-pile" ref={pileRef} data-table-pile="1" title={STR.game.pileTitle}>
                {pileEntries.map((entry, i) => {
                  const latest = i === pileEntries.length - 1;
                  // 答疑改点：最新一手主显改点后的新点数 label（金色），原牌型由旁边小标展示
                  const latestRetagged = latest && !!snap.tableRankNote;
                  const tilts = [-2.1, 1.5, -1.3, 1.9, -0.9, 1.2];
                  const tiltDeg = tilts[(entry.combo.cards[0]?.id ?? i) % tilts.length];
                  return (
                    <div
                      key={entry.combo.cards[0]?.id ?? i}
                      ref={latest ? latestItemRef : null}
                      style={{ '--tilt': `${tiltDeg}deg` } as React.CSSProperties}
                      className={
                        latest
                          ? `table-pile-item table-pile-item-latest${entry.combo.type === 'bomb' ? ' table-pile-item-bomb' : ''}`
                          : 'table-pile-item'
                      }
                    >
                      <div className="table-pile-cards">
                        {(() => {
                          const faces = comboFaces(entry.combo);
                          if (faces.length === 0) {
                            return (
                              <span className="table-card-ghost" title="实体牌已离桌，保留原牌型用于接牌判定">
                                <em className="table-card-ghost-face">{entry.combo.label}</em>
                                <em className="table-card-ghost-note">已离桌</em>
                              </span>
                            );
                          }
                          return faces.map((f, ci) => {
                            const removedNote = snap?.tableRemovedCards?.[f.card.id];
                            if (removedNote) {
                              const isRed =
                                (isJoker(f.card) && f.card.rank === 17) ||
                                (!isJoker(f.card) && (f.card.suit === 1 || f.card.suit === 3));
                              return (
                                <span
                                  key={f.card.id}
                                  className={`table-card-ghost${isRed ? ' is-red' : ''}`}
                                  title={`原牌 ${cardLabel(f.card)}${f.asRank ? `（当 ${rankLabel(f.asRank)}）` : ''} · ${removedNote}`}
                                >
                                  <em className="table-card-ghost-face">
                                    {cardLabel(f.card)}
                                    {f.asRank ? `→${rankLabel(f.asRank)}` : ''}
                                  </em>
                                  <em className="table-card-ghost-note">{removedNote}</em>
                                </span>
                              );
                            }
                            return (
                              <span
                                key={f.card.id}
                                className={latest ? 'table-card-deal' : undefined}
                                style={latest ? { animationDelay: `${Math.min(ci, 7) * 38}ms` } : undefined}
                              >
                                <Card
                                  card={f.card}
                                  asRank={f.asRank}
                                  onClick={latest && canFlip ? () => toggleFlipSelect(f.card.id) : undefined}
                                  faceDown={latest && flippedCardId === f.card.id}
                                />
                              </span>
                            );
                          });
                        })()}
                        {latest && tableSideCards.length > 0 && (
                          <span className="table-side">
                            {tableSideCards.map((c) => (
                              <Card key={c.id} card={c} faceDown={(snap?.tableSideHidden ?? []).includes(c.id)} />
                            ))}
                          </span>
                        )}
                      </div>
                      <div className="table-pile-meta">
                        {entry.playerId && (
                          <span className="table-pile-who">
                            {entry.playerId === myId
                              ? STR.room.you
                              : players.find((p) => p.id === entry.playerId)?.name ?? ''}
                          </span>
                        )}
                        <span className={`table-pile-label${latestRetagged ? ' table-pile-label-retagged' : ''}`}>
                          {latestRetagged ? (snap?.table?.label ?? entry.combo.label) : entry.combo.label}
                        </span>
                      </div>
                      {latest && snap.tableRankNote && (
                        <span
                          className="retag-badge"
                          title={STR.game.retagTitleNote
                            .replace('{rank}', rankLabel(snap.tableRankNote.rank as Rank))
                            .replace('{label}', originalTableLabel)}
                        >
                          {STR.game.retagFrom.replace('{label}', originalTableLabel)}
                        </span>
                      )}
                    </div>
                  );
                })}
                {judgedCards.length > 0 && (
                  <div className="table-pile-judged" title={STR.game.judgedTitle}>
                    <span className="table-pile-name">{STR.game.judgedLabel}</span>
                    <div className="table-pile-cards">
                      {judgedCards.map((c) => (
                        <Card key={c.id} card={c} />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
            {canFlip && (() => {
              const flippedCard = flippedCardId != null ? snap.table?.cards.find((c) => c.id === flippedCardId) : undefined;
              return (
                <div className="flip-hint">
                  {flippedCard
                    ? STR.game.flipPicked.replace('{label}', rankLabel(flippedCard.rank))
                    : STR.game.flipHint}
                </div>
              );
            })()}
          </>
        ) : (
          <div className="table-empty">{finished ? '' : STR.game.tableEmpty}</div>
        )}
        {/* 公开弃牌记录条：实体牌已进入弃牌堆，仅以轻量文字提示展示「刚刚弃了什么牌」 */}
        {!finished && stagedDiscards.length > 0 && (
          <div className="table-staged-strip" ref={stagedStripRef} title={STR.game.discardStageTitle}>
            <span className="table-pile-name">{STR.game.discardStageLabel}</span>
            {stagedDiscards.map((e, idx) => (
              <div className="table-staged-entry" key={`${e.playerId}-${idx}-${e.cards[0]?.id ?? 0}`}>
                <span className="table-pile-discard-owner">
                  {snap?.players.find((p) => p.id === e.playerId)?.name ?? ''}
                </span>
                <div className="table-staged-tags">
                  {e.cards.map((c) => {
                    const isRed =
                      (isJoker(c) && c.rank === 17) || (!isJoker(c) && (c.suit === 1 || c.suit === 3));
                    return (
                      <span key={c.id} className={`staged-card-tag${isRed ? ' is-red' : ''}`}>
                        {cardLabel(c)}
                      </span>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
        {!finished && snap?.fogCard && (
          <div className="table-fog-zone table-fog-banner" title={STR.game.fogTitle}>
            <div className="table-fog-meta">
              <span className="table-fog-badge">{STR.game.fogLabel}</span>
              <span className="table-fog-rule">
                {isJoker(snap.fogCard)
                  ? STR.game.fogJokerRule
                  : STR.game.fogBanRule
                      .replace('{suit}', suitDisplayName(snap.fogCard.suit, !!snap.yinYangActive))
                      .replace('{rank}', rankLabel(snap.fogCard.rank))}
              </span>
            </div>
            <div className="table-fog-card">
              <Card card={snap.fogCard} />
            </div>
          </div>
        )}
        {!finished && snap?.pivotHidden && !snap.pivotHidden.revealed && (
          <div className="table-fog-zone table-pivot-banner" title="支枢【微面】扣置暗牌：明牌被响应时立即翻开">
            <div className="table-fog-meta">
              <span className="table-fog-badge">🂠 支枢暗牌 ×{snap.pivotHidden.count}</span>
              <span className="table-fog-rule">
                {snap.pivotHidden.cards ? '（仅你可见牌面）' : '明牌被响应后翻开'}
              </span>
            </div>
            <div className="table-fog-card" style={{ display: 'flex', gap: 4 }}>
              {snap.pivotHidden.cards
                ? snap.pivotHidden.cards.map((c) => <Card key={c.id} card={c} />)
                : Array.from({ length: snap.pivotHidden.count }, (_, i) => (
                    <Card key={i} card={{ id: -4000 - i, deck: 0, suit: 0, rank: 3 }} faceDown />
                  ))}
            </div>
          </div>
        )}
        {!finished && (((snap?.globalSkillsDisabledRounds ?? 0) > 0) || rev || snap?.turnDirection === -1 || snap?.tableUnoSuit != null || snap?.yinYangActive) && (
          <div className="table-global-badges">
            {(snap?.globalSkillsDisabledRounds ?? 0) > 0 && (
              <div className="global-seal-badge" title={STR.game.globalSealTitle}>
                {STR.game.globalSealBadge.replace('{n}', String(snap!.globalSkillsDisabledRounds))}
              </div>
            )}
            {snap?.yinYangActive && (
              <div
                className="order-badge"
                title="老刘【阴阳】生效中：全场红牌（♥♦大王）视为阳，黑牌（♠♣小王）视为阴（神女玉律优先）；右侧显示本回合已打出牌的阴阳状态"
              >
                ☯ 阴阳 ·{' '}
                {snap.roundYinYang === 'pureYang'
                  ? '纯阳'
                  : snap.roundYinYang === 'pureYin'
                    ? '纯阴'
                    : snap.roundYinYang === 'mixed'
                      ? '阴阳'
                      : '未出牌'}
              </div>
            )}
            {rev && (
              <div className="order-badge" title={STR.game.orderBadgeTitle}>
                {STR.game.orderReversed}
              </div>
            )}
            {snap?.turnDirection === -1 && (
              <div className="order-badge" title="【AH！NO】单 J 回转出牌顺序（逆时针，跨轮持续至再次打出单 J）">
                ↺ 逆向出牌
              </div>
            )}
            {snap?.tableUnoSuit != null && (
              <div className="global-seal-badge" title="【AH！NO】单王指定花色：接此单王须按该花色响应">
                🎯 单王花色 {suitDisplayName(snap.tableUnoSuit, !!snap.yinYangActive)}
              </div>
            )}
          </div>
        )}
        <div className={`table-turn ${myTurn ? 'table-turn-me' : ''}`}>
          {finished
            ? ''
            : myTurn
              ? STR.game.yourTurn
              : turnPlayer
                ? STR.game.turnOf.replace('{name}', turnPlayer.name)
                : STR.game.waiting}
        </div>

        {/* 公开判定/展示牌：所有玩家可见，支持点牌堆顶逐张翻牌或自动翻开；退场淡出 */}
        <RevealPanel revealed={revealed} />
        </div>

        {/* 技能询问浮层宿主：贴在牌桌底边悬浮，不撑高 .game-bottom 避免 100dvh 网格溢出畸变 */}
        <div className="ask-overlay-host">
          {proxyAskedBeliever && activeAsk && (
            <div className="believer-proxy-ask-tag">代【{proxyAskedBeliever.name}】作答</div>
          )}
          <AskPanel
            shown={askShown}
            hideInlineDecline={!!askDeclineAction}
            onDraftPointerDown={exchangeAsk ? onDraftPointerDown : undefined}
            selectedDraftId={selectedDraftId}
            onSelectDraft={setSelectedDraftId}
          />
        </div>
      </div>

      {/* 出牌记录侧条：桌面端（≥1000px）右侧竖排；移动端隐藏（用牌桌顶部横条） */}
      <RoundHistory variant="side" />

      {(() => {
        const myPetrifyDetail = snap?.petrifiedDetails?.find((d) => d.playerId === myId);
        const myPetrified =
          !!me &&
          !me.eliminated &&
          (!!myPetrifyDetail || (snap?.petrifiedIds?.includes(myId) ?? false));
        const myPetrifyAnim = petrifyAnim[myId];
        const mySkillsSealed =
          !!me &&
          !me.eliminated &&
          ((snap?.roundSkillsDisabledIds?.includes(myId) ?? false) ||
            (snap?.skillsLostIds?.includes(myId) ?? false) ||
            (snap?.sealedSkillIds?.includes(myId) ?? false) ||
            (snap?.globalSkillsDisabledRounds ?? 0) > 0);
        return (
          <div
            className={`game-bottom${myTurn && !finished && !skillAsk ? ' game-bottom-myturn' : ''}${controlledBeliever ? ` game-bottom-believer ${controlledBeliever.believer?.kind === 'native' ? 'is-native' : 'is-parasitic'}` : ''}${myPetrified ? ' my-petrified' : ''}${myPetrifyAnim?.phase === 'enter' ? ' vfx-petrify-enter' : ''}${myPetrifyAnim?.phase === 'shatter' ? ' vfx-petrify-shatter' : ''}`}
            data-hand-anchor="1"
          >
            {(() => {
              if (!revealed?.cardOwners?.length) return null;
              const limit = revealed.source === 'deck' ? revealFlippedCount : revealed.cards.length;
              const idx = revealed.cardOwners.findIndex((o, i) => i < limit && o.playerId === myId);
              if (idx < 0 || !revealed.cards[idx]) return null;
              const owner = revealed.cardOwners[idx]!;
              const labelText = revealed.purpose.includes('拼点')
                ? '我的拼点牌'
                : `我的${revealed.purpose}牌`;
              return (
                <div className="my-contest-card" aria-label={labelText}>
                  <span className="my-contest-label">
                    {labelText}
                    {owner.badge ? ` ${owner.badge}` : ''}
                  </span>
                  <div className="my-contest-card-box">
                    <Card card={revealed.cards[idx]!} />
                    {owner.badge && <em className="contest-card-badge">{owner.badge}</em>}
                  </div>
                </div>
              );
            })()}
            <div className={`my-bar ${myElimPop ? 'my-bar-shake' : ''}`}>
              {controlledBeliever ? (
                <>
                  <span
                    className={`my-bar-oriole seat-avatar-oriole is-${controlledBeliever.believer?.kind ?? 'native'}`}
                    aria-hidden="true"
                  >
                    <svg viewBox="0 0 36 36" className="oriole-avatar-svg">
                      <circle cx="18" cy="18" r="16" className="oriole-halo" />
                      <path className="oriole-wing-back" d="M17 17 C12 10, 6 9, 3 12 C7 14, 11 17, 15 20 Z" />
                      <path
                        className="oriole-body"
                        d="M10 24 C14 23, 18 19, 22 15 C24 13, 27 12, 30 13 C28 15, 26 16, 25 18 C23 22, 18 25, 11 26 C9 26, 8 25, 10 24 Z"
                      />
                      <path className="oriole-wing-front" d="M17 18 C14 11, 9 7, 5 7 C9 11, 13 15, 18 19 Z" />
                      <path className="oriole-beak" d="M29.5 13 L33 13.8 L29.2 15 Z" />
                      <circle cx="26.5" cy="13.8" r="1" fill="#1f1815" />
                    </svg>
                  </span>
                  <span className="my-name">
                    <em className="my-believer-pill">代操中</em>
                    {controlledBeliever.name}
                    <em className="tag">
                      {controlledBeliever.believer?.kind === 'native'
                        ? `原生信徒 · 下限${controlledBeliever.believer.minHand ?? 3}`
                        : '寄生信徒 · 互透'}
                    </em>
                  </span>
                  <span className="my-handcount">×{controlledBeliever.handCount}/20</span>
                  <span className="my-self-summary">
                    本体：{me?.name}（×{me?.handCount ?? 0}）
                  </span>
                </>
              ) : (
                <>
                  {myRole && (
                    <button
                      type="button"
                      className={`my-bar-avatar-btn${me?.eliminated ? ' is-eliminated' : ''}`}
                      onClick={() => me && setRoleViewPlayer(me.id)}
                      title={STR.game.viewSkills}
                      aria-label={STR.game.viewSkills}
                    >
                      <RoleAvatar
                        role={myRole}
                        size="sm"
                        skinId={mySkinId}
                        fengYeCiForm={myFycActive ? myFycForm : undefined}
                        muYunYaoBreakout={myMyyActive}
                        jinShengActive={myMyyJinSheng}
                        yinLinDuBreakout={myYldActive}
                        orderReversed={Boolean(myYldActive && snap?.orderReversed)}
                        className="my-bar-avatar"
                      />
                      {me?.eliminated && (
                        <span className="seat-avatar-elim-mark" aria-hidden="true">
                          ✕
                        </span>
                      )}
                    </button>
                  )}
                  {myFycActive && (
                    <button
                      type="button"
                      className={`fyc-manual-switch-btn is-form-${myFycForm}`}
                      disabled={fycCooldownLeft > 0}
                      title={fycCooldownLeft > 0 ? `形态切换冷却中 (${fycCooldownLeft}s)` : '手动切换《枫夜辞》形态（5 秒防刷屏冷却）'}
                      onClick={() => toggleMyDoggieForm()}
                    >
                      {fycCooldownLeft > 0 ? `${fycCooldownLeft}s` : '⇄'}
                    </button>
                  )}
                  <span className="my-name">
                    {myFycActive ? (
                      <WushuangPlayerIdentity name={me?.name ?? ''} serial={myWushuangSerial} compact />
                    ) : myMyyActive ? (
                      <MuYunYaoPlayerIdentity name={me?.name ?? ''} compact />
                    ) : myYldActive ? (
                      <YinLinDuPlayerIdentity name={me?.name ?? ''} compact />
                    ) : (
                      me?.name
                    )}
                    <em className="tag">{myRole?.name ?? ''}</em>
                  </span>
                  <span className="my-handcount">
                    ×{me?.handCount ?? 0}/{handLimitLabel(me?.roleId ?? '')}
                  </span>
                  {(me?.pancakeCount ?? 0) > 0 && (
                    <span className="my-pancake" title={STR.game.pancakeTitle}>
                      {STR.game.pancakeBadge.replace('{n}', String(me?.pancakeCount ?? 0))}
                    </span>
                  )}
                  {me && snap && (
                    <StatusBadges
                      player={me}
                      snap={snap}
                      curseActiveIds={curseActiveIds}
                      isSelfBar
                      onBoardZoneClick={(zone) => {
                        if (finished || skillAsk) return;
                        if ((zone === 'xiao-zu' && me.roleId === 'xiao-zu') || (zone === 'da-zu' && me.roleId === 'da-zu')) {
                          void useSkillAction('zu-zhi');
                        }
                      }}
                    />
                  )}
                </>
              )}
              {myTurn && deadline > 0 && <MyTurnCountdown deadline={deadline} />}
              {roomMe?.isDev && (
                <label className="dev-draw-switch dev-draw-switch-game" title={STR.room.devDrawHint}>
                  <input
                    type="checkbox"
                    checked={roomMe.devDraw}
                    onChange={(e) => void setDevDraw(e.target.checked)}
                  />
                  <span className="dev-draw-label">{STR.room.devDraw}</span>
                </label>
              )}
            </div>

            {myPetrified && (
              <div className="my-petrify-banner">
                {STR.game.myPetrifyBanner.replace('{n}', String(myPetrifyDetail?.roundsLeft ?? '?'))}
              </div>
            )}

            {/* 我的技能：写在角色边上，可点开阅读；可发动时高亮 */}
            {myRole && myRole.skills.length > 0 && (
              <div className={`my-skills${mySkillsSealed ? ' skills-bar-sealed' : ''}`}>
            {myRole.skills.map((s) => {
              const active = !finished && activeSkillIds.has(s.id);
              const expanded = expandedSkill === s.id;
              // 被动技（无按钮）剩余次数：优先读取底层 SkillUsageTracker 派生值，其次回退角色回调
              const remaining =
                me?.skillRemaining && s.id in me.skillRemaining
                  ? me.skillRemaining[s.id]!
                  : s.remaining && me
                    ? s.remaining(me.roleState, players.length)
                    : null;
              const exhausted = remaining === 0;
              return (
                <div key={s.id} className={`my-skill ${active ? 'my-skill-active' : ''}`}>
                  <button
                    type="button"
                    className={`my-skill-chip ${exhausted ? 'my-skill-exhausted' : ''}`}
                    title={exhausted ? STR.game.skillUsedUp : undefined}
                    onClick={() => setExpandedSkill(expanded ? null : s.id)}
                  >
                    【{s.name}】
                    {remaining != null && remaining > 0 && (
                      <em className="my-skill-left">{STR.game.skillLeft.replace('{n}', String(remaining))}</em>
                    )}
                    {active && <em className="my-skill-ready">{STR.game.skillReady}</em>}
                    {s.locked && <em className="my-skill-locked">{STR.room.lockedSkill}</em>}
                  </button>
                  {expanded && <div className="my-skill-desc">{s.description}</div>}
                </div>
              );
            })}
          </div>
        )}

        <div className="preview-bar">
          {preview.combo ? (
            <>
              <ComboBadge combo={preview.combo} small />
              {preview.hint && (
                <span className={preview.ouYa || preview.pancake || preview.danShen || preview.wuWen ? 'preview-ouya' : 'preview-warn'}>{preview.hint}</span>
              )}
            </>
          ) : preview.hint ? (
            <span className="preview-error">{preview.hint}</span>
          ) : (
            <span className="preview-empty">
              {myTurn
                ? snap?.unoDrawnThisTurn
                  ? '【AH！NO】已摸 1 张：能出请直接出牌，否则再点「过」结束回合'
                  : STR.game.handPickHint
                : ''}
            </span>
          )}
          {selectedCardIds.length > 0 && !organize && !skillAsk && (
            <button type="button" className="btn btn-ghost btn-small preview-clear" onClick={clearSelection}>
              {STR.game.clearPick}
            </button>
          )}
        </div>

        {/* 整理手牌：开关 + 快捷排序 */}
        <div className="organize-bar">
          <button
            type="button"
            className={`btn btn-ghost btn-small ${organize ? 'organize-on' : ''}`}
            onClick={() => {
              setOrganizeSel(null);
              toggleOrganize();
            }}
          >
            🃏{STR.game.organize}
          </button>
          {/* 自动过牌：管不上时延迟 1-2 秒自动过（防止对手按出牌速度判断「要不起」） */}
          <button
            type="button"
            className={`btn btn-ghost btn-small ${autoPass ? 'organize-on' : ''}`}
            title={STR.game.autoPassHint}
            aria-pressed={autoPass}
            onClick={toggleAutoPass}
          >
            {autoPass ? '⚡' : '💤'}
            {STR.game.autoPass}
          </button>
          {/* 判定/亮牌翻开方式切换：点牌堆顶逐张翻牌 vs 自动逐张翻开 */}
          <button
            type="button"
            className={`btn btn-ghost btn-small ${revealMode === 'manual' ? 'organize-on' : ''}`}
            title={STR.game.revealModeHint}
            aria-pressed={revealMode === 'manual'}
            onClick={toggleRevealMode}
          >
            {revealMode === 'manual' ? `👆${STR.game.revealModeManual}` : `▶${STR.game.revealModeAuto}`}
          </button>
          {(me?.roleId === 'ying-jiang' || players.some((p) => p.believer?.ownerId === myId)) && (
            <button
              type="button"
              className={`btn btn-ghost btn-small ${believerAutoPass ? 'organize-on' : ''}`}
              title="开启后，信徒接不上桌面牌时自动过牌且不切换视角；关闭后仍切到信徒视角手动过牌"
              aria-pressed={believerAutoPass}
              onClick={toggleBelieverAutoPass}
            >
              {believerAutoPass ? '🕊️信徒自动过' : '🕊️手动过信徒'}
            </button>
          )}
          {jingState && (
            <button
              type="button"
              className={`game-qiu-chip${(jingState.marks ?? 0) >= players.length ? ' is-on' : ''}`}
              title={STR.game.jingTitle}
              onClick={() => setJingDetailOpen(true)}
            >
              <span className="game-qiu-chip-icon">🌪️</span>
              <b>{jingState.marks ?? 0}</b>
            </button>
          )}
          {qiuState && (
            <button
              type="button"
              className={`game-qiu-chip${qiuState.piaoxian ? ' is-on' : ''}`}
              title={STR.game.marksTitle}
              onClick={() => setQiuDetailOpen(true)}
            >
              <span className="game-qiu-chip-icon">🍂</span>
              <b>{qiuState.marks ?? 0}</b>
            </button>
          )}
          {mySleepHouse && (
            <button
              type="button"
              className={`game-qiu-chip${asleepMe ? ' is-on' : ''}`}
              title={STR.game.sleepHouseTitle}
              onClick={() => setSleepDetailOpen(true)}
            >
              <span className="game-qiu-chip-icon">🏠</span>
              <b>
                {mySleepHouse.length}/{SLEEP_HOUSE_MAX}
              </b>
            </button>
          )}
          {myStarPivot && (
            <button
              type="button"
              className={`game-qiu-chip${starPivotLost ? '' : ' is-on'}`}
              title={STR.game.starPivotTitle}
              onClick={() => setStarDetailOpen(true)}
            >
              <span className="game-qiu-chip-icon">🗂️</span>
              <b>{myStarPivot.count}</b>
            </button>
          )}
          {directorState && (
            <button
              type="button"
              className={`game-qiu-chip${(directorState.whimsy ?? 0) >= 5 || (directorState.awakened?.length ?? 0) > 0 ? ' is-on' : ''}`}
              title="查看房导奇想点数与已觉醒技能"
              onClick={() => setDirectorDetailOpen(true)}
            >
              <span className="game-qiu-chip-icon">💡</span>
              <b>
                奇想 {directorState.whimsy ?? 0}/5
                {(directorState.awakened?.length ?? 0) > 0
                  ? ` · ${directorState.awakened!.map((id) => DIRECTOR_AWAKENING_NAMES[id] ?? id).join('/')}`
                  : ' · 未觉醒'}
              </b>
            </button>
          )}
          {me?.roleId === 'man' && !!me.roleState && (
            <span
              className={`game-qiu-chip${(me.roleState as { awakened?: boolean }).awakened ? ' is-on' : ''}`}
              title="兰登伯爵【插队】与【进步】觉醒状态"
            >
              <span className="game-qiu-chip-icon">{(me.roleState as { awakened?: boolean }).awakened ? '✨' : '♟'}</span>
              <b>
                {(me.roleState as { awakened?: boolean }).awakened
                  ? '进步已觉醒'
                  : `插队 ${(me.roleState as { cutCount?: number }).cutCount ?? 0}/2`}
              </b>
            </span>
          )}
          {me?.roleId === 'qm-hou' && !!me.roleState && (() => {
            const st = me.roleState as { awakened?: boolean; skillCost?: number };
            const marks = snap?.zhuoMarks?.find((z) => z.playerId === me.id)?.cards.length ?? 0;
            const granted = snap?.grantedSkills ?? [];
            const nameMap: Record<string, string> = {
              'zhong-zhu': '中柱',
              'kuang-fei': '狂吠',
              'wu-ming': '无名',
              'guan-gu': '观股',
              'yin-ni': '隐匿',
              'jiang-ti': '讲题',
              'zan-xin': '暂信',
              'duan-zhuang': '端庄',
            };
            return (
              <span
                className={`game-qiu-chip${st.awakened ? ' is-on' : ''}`}
                title="裸阳【灼痕】与【炽白】觉醒状态"
              >
                <span className="game-qiu-chip-icon">☀️</span>
                <b>
                  灼 {marks}
                  {st.awakened ? ` · 已觉醒(技耗${st.skillCost ?? 3})` : ' · 未觉醒禁出(4灼觉醒)'}
                  {granted.length > 0 ? ` · [${granted.map((k) => nameMap[k] ?? k).join('/')}]` : ''}
                </b>
              </span>
            );
          })()}
          {me?.roleId === 'yuxin' && !!me.roleState && (
            <span
              className={`game-qiu-chip${(snap?.biShengRounds ?? 0) > 0 ? ' is-on' : ''}`}
              title="屿昕【档案】、【必胜】与【两面】复制状态"
            >
              <span className="game-qiu-chip-icon">{(snap?.biShengRounds ?? 0) > 0 ? '🔥' : '📁'}</span>
              <b>
                档案 {(me.roleState as { archives?: number }).archives ?? 0}
                {(snap?.biShengRounds ?? 0) > 0 ? ` · 必胜剩 ${snap!.biShengRounds} 轮` : ''}
                {(snap?.copiedRoles?.length ?? 0) > 0
                  ? ` · 复制 ${snap!.copiedRoles!.map((r) => `${getRole(r.roleId)?.name ?? r.roleId}(${r.roundsLeft}轮)`).join('/')}`
                  : ''}
              </b>
            </span>
          )}
          {organize && (
            <>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => sortHand('rank')}>
                {STR.game.sortRank}
              </button>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => sortHand('suit')}>
                {STR.game.sortSuit}
              </button>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => sortHand('color')}>
                {STR.game.sortColor}
              </button>
              <span className="organize-hint">{STR.game.organizeHint}</span>
            </>
          )}
        </div>

        {/* 尖叫（苗条）扣置区：手牌上方牌背堆（张数 + 类型），点开查看/收回 */}
        {me && (me.heldCount ?? 0) > 0 && (
          <div className="my-held" title={STR.game.heldViewHint} onClick={() => setHeldViewOpen(true)}>
            <span className="my-held-label">{STR.game.heldBadge}</span>
            <div className="my-held-cards">
              {Array.from({ length: Math.min(me.heldCount, 8) }, (_, i) => (
                <span key={i} className="my-held-cardback" />
              ))}
            </div>
            <span className="my-held-count">×{me.heldCount}</span>
          </div>
        )}

        {controlledBeliever && (
          <>
            <div
              key={controlledBeliever.id}
              className={`believer-control-banner ${controlledBeliever.believer?.kind === 'native' ? 'is-native' : 'is-parasitic'}`}
            >
              {controlledBeliever.believer?.kind === 'native'
                ? `正在代操【原生信徒】· 手牌下限 ${controlledBeliever.believer.minHand ?? 3}，莺酱接它的牌时全体信徒摸 1`
                : `正在代操【${controlledBeliever.name}】· 0 手牌或被宿主接牌时寄生消失`}
            </div>
            {me?.hand && me.hand.length > 0 && (
              <div className="believer-self-hand-strip" title="本体（莺酱）当前手牌预览，方便配合接牌">
                <span className="believer-self-label">本体手牌：</span>
                {me.hand.map((c) => (
                  <span
                    key={c.id}
                    className={`believer-self-chip ${c.suit === 1 || c.suit === 3 ? 'is-red' : ''}`}
                  >
                    {cardLabel(c)}
                  </span>
                ))}
              </div>
            )}
          </>
        )}

        <Hand
          cards={myHand}
          order={controlledBeliever ? null : handOrder}
          selectedIds={handSelectedIds}
          onToggle={handInteractive ? onHandToggle : undefined}
          onCardPointerDown={
            giveAsk || directHandPickAsk || handComboAsk || (myTurn && !finished && !skillAsk && !organize)
              ? onHandCardPointerDown
              : undefined
          }
          givenIds={givenCardIds}
          disabledIds={handDisabledIds}
          giveMode={!!giveAsk}
          swipeSelect={handSwipeSelect}
          maxSelect={directHandPickAsk ? directHandMax : undefined}
          enteredIds={enteredCardIds}
          freshIds={freshCardIds}
          wildIds={snap?.wildCardIds}
          fogBlockedIds={fogBlockedIds}
          cardTags={
            snap?.deYuMarks?.some((m) => m.ownerId === myId)
              ? Object.fromEntries(
                  snap.deYuMarks
                    .filter((m) => m.ownerId === myId)
                    .map((m) => [
                      m.card.id,
                      `德育→${snap.players.find((p) => p.id === m.targetId)?.name ?? ''}`,
                    ]),
                )
              : undefined
          }
        />

        <div className="game-actions">
          <button
            className="btn btn-primary btn-big"
            disabled={!myTurn || finished || !preview.combo || !!skillAsk}
            onClick={() => void play()}
          >
            {controlledBeliever ? '信徒出牌' : STR.game.play}
          </button>
          <button
            className={`btn btn-big ${askDeclineAction ? 'btn-ask-decline' : passArmed ? 'btn-warn' : 'btn-secondary'}`}
            disabled={!askDeclineAction && (!myTurn || finished || isLeader || noPass || !!skillAsk)}
            title={
              askDeclineAction
                ? STR.game.askDeclineShortcutHint
                : isLeader
                  ? '新一轮起牌者必须出牌'
                  : undefined
            }
            onClick={() => {
              if (askDeclineAction && activeAsk?.askId) {
                setPassArmed(false);
                void answerSkill({ askId: activeAsk.askId, choice: askDeclineAction.choice });
                return;
              }
              onPassClick();
            }}
          >
            {(() => {
              if (askDeclineAction) return askDeclineAction.label;
              const myUnoActiveNow =
                myTurn &&
                !controlledBeliever &&
                !!myRole?.unoRules &&
                !(snap?.skillsLostIds?.includes(myId)) &&
                !(snap?.roundSkillsDisabledIds?.includes(myId)) &&
                !(snap?.sealedSkillIds?.includes(myId)) &&
                (snap?.globalSkillsDisabledRounds ?? 0) === 0;
              const myUnoSingleTurn =
                myUnoActiveNow && (snap?.table?.type === 'single' || snap?.table?.type === 'singleJoker');
              const myUnoOwnMultiLoop =
                myUnoActiveNow &&
                snap?.tableOwnerId === myId &&
                !snap?.unoStarterAwaitingOthers &&
                (snap?.table?.length ?? 0) >= 3;
              const isUnoDrawAction =
                myUnoOwnMultiLoop ||
                (myUnoSingleTurn &&
                  ((snap?.tableOwnerId === myId && !snap?.unoStarterAwaitingOthers) || !snap?.unoDrawnThisTurn));
              if (snap?.pancakeNoPass) return STR.game.rfNoPass.replace('{rank}', rev ? '3' : '2');
              if (snap?.directorMustPlay || snap?.mustPlay) return '有牌必接';
              if (isLeader) return controlledBeliever ? '信徒须起牌' : STR.game.cannotPassLeader;
              if (isUnoDrawAction) return passArmed ? '确认摸 1 张' : '摸 1 张';
              if (myUnoSingleTurn && snap?.unoDrawnThisTurn) return passArmed ? STR.game.passConfirm : '过（已摸1）';
              if (passArmed) return controlledBeliever ? '确认信徒过牌' : STR.game.passConfirm;
              return controlledBeliever ? '信徒过牌' : STR.game.pass;
            })()}
          </button>
          {(effDeclaration || (snap?.grantedSkills?.includes('zan-xin') ?? false)) &&
            myTurn &&
            !finished &&
            !skillAsk &&
            selectedCardIds.length > 0 && (
            <button
              className="btn btn-big btn-gold"
              onClick={() => {
                const first = selectedCardIds.find((id) => {
                  const c = myHand.find((x) => x.id === id);
                  return c && !isJoker(c);
                });
                setZanXinCardId(first ?? null);
                setZanXinRank((preview.combo?.rank as number | undefined) ?? 3);
                setZanXinOpen(true);
              }}
            >
              ⚡{STR.game.zanXin}
            </button>
          )}
        </div>

        {skillActions.length > 0 && (
          <div className="skill-actions">
            {skillActions.map((a) => {
              const remaining =
                a.skillRemaining !== undefined
                  ? a.skillRemaining
                  : a.remainingFn
                    ? a.remainingFn(a.state, players.length)
                    : null;
              const exhausted = remaining === 0;
              return (
                <button
                  key={a.skillId}
                  className={`btn btn-gold${exhausted ? '' : ' skill-ready'}`}
                  disabled={exhausted}
                  title={exhausted ? STR.game.skillUsedUp : undefined}
                  onClick={() => void useSkillAction(a.skillId)}
                >
                  ⚡{a.label}
                  {remaining != null && remaining > 0 ? STR.game.skillLeft.replace('{n}', String(remaining)) : ''}
                </button>
              );
            })}
          </div>
        )}
          </div>
        );
      })()}

      {finished && room && showFinishModal && <FinishedModal />}

      {/* 拖拽中的幽灵牌：直接改 transform 跟手，pointer-events:none 不影响 elementFromPoint 落点判定 */}
      {drag && (
        <div
          ref={dragGhostRef}
          className={`card-drag-ghost${drag.overSeat || drag.overTable ? ' is-over' : ''}`}
          style={{ transform: `translate3d(${dragPosRef.current.x}px, ${dragPosRef.current.y}px, 0)` }}
        >
          <div className="card-drag-ghost-inner">
            {drag.extraCount > 0 && <span className="card-drag-stack-bg" aria-hidden="true" />}
            <Card card={drag.card} />
            {drag.extraCount > 0 && <span className="card-drag-count">×{drag.extraCount + 1}</span>}
          </div>
        </div>
      )}

      <PeekModal />

      <RoleViewModal playerId={roleViewPlayer} onClose={() => setRoleViewPlayer(null)} />

      <QiuMarksModal
        open={qiuDetailOpen}
        state={qiuState}
        onClose={() => setQiuDetailOpen(false)}
      />

      <JingMarksModal
        open={jingDetailOpen}
        marks={jingState?.marks ?? 0}
        threshold={players.length}
        onClose={() => setJingDetailOpen(false)}
      />

      <HeldViewModal open={heldViewOpen} onClose={() => setHeldViewOpen(false)} />

      <SleepHouseModal
        open={sleepDetailOpen}
        cards={mySleepHouse ?? []}
        asleep={asleepMe}
        onClose={() => setSleepDetailOpen(false)}
      />

      {/* 查看别人的睡眠之家（明置区，点座位上的 🏠 徽章） */}
      <SleepHouseModal
        open={!!peekSleepHouse}
        name={peekSleepHouse ? players.find((p) => p.id === peekSleepHouse)?.name : undefined}
        cards={snap?.sleepHouses?.find((h) => h.playerId === peekSleepHouse)?.cards ?? []}
        asleep={!!peekSleepHouse && (snap?.asleepIds?.includes(peekSleepHouse) ?? false)}
        onClose={() => setPeekSleepHouse(null)}
      />

      <StarPivotModal
        open={starDetailOpen}
        count={myStarPivot?.count ?? 0}
        lost={starPivotLost}
        onClose={() => setStarDetailOpen(false)}
      />
      <DirectorDetailModal
        open={directorDetailOpen}
        state={directorState}
        onClose={() => setDirectorDetailOpen(false)}
      />
      <ZanXinModal
        open={zanXinOpen}
        cards={myHand.filter((c) => selectedCardIds.includes(c.id))}
        cardId={zanXinCardId}
        rank={zanXinRank}
        onPickCard={setZanXinCardId}
        onPickRank={setZanXinRank}
        onCancel={() => setZanXinOpen(false)}
        onConfirm={() => {
          if (zanXinCardId == null) return;
          setZanXinOpen(false);
          void play({ cardId: zanXinCardId, rank: zanXinRank });
        }}
      />

      {!connected && (
        <div className="reconnect-overlay">
          <div className="reconnect-box">{STR.game.reconnect}</div>
        </div>
      )}
    </div>
  );
}

/** 秋小姐「秋」标记详情（点操作区小徽章打开）：数量、本轮可用数、规则说明 */
function QiuMarksModal({
  open,
  state,
  onClose,
}: {
  open: boolean;
  state: { marks?: number; spent?: number; piaoxian?: boolean } | undefined;
  onClose: () => void;
}) {
  if (!open || !state) return null;
  const marks = state.marks ?? 0;
  const left = Math.max(0, 3 - (state.spent ?? 0));
  return (
    <div className="modal-overlay overlay-in" onClick={onClose}>
      <div className="modal modal-in qiu-marks-modal" onClick={(ev) => ev.stopPropagation()}>
        <h2 className="qiu-marks-title">🍂 {STR.game.marksDetailTitle.replace('{n}', String(marks))}</h2>
        <p className="qiu-marks-line">
          {state.piaoxian
            ? STR.game.marksDetailIn.replace('{n}', String(left))
            : STR.game.marksDetailOut}
        </p>
        <p className="qiu-marks-note">{STR.game.marksDetailRule}</p>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {STR.game.marksDetailClose}
        </button>
      </div>
    </div>
  );
}

/** 静仔「Jing」标记详情（点操作区小圆标打开）：数量、还差几个、规则说明 */
function JingMarksModal({
  open,
  marks,
  threshold,
  onClose,
}: {
  open: boolean;
  marks: number;
  threshold: number;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div className="modal-overlay overlay-in" onClick={onClose}>
      <div className="modal modal-in qiu-marks-modal" onClick={(ev) => ev.stopPropagation()}>
        <h2 className="qiu-marks-title">🌪️ {STR.game.jingDetailTitle.replace('{n}', String(marks))}</h2>
        <p className="qiu-marks-line">
          {STR.game.jingDetailLine
            .replace('{x}', String(Math.max(1, threshold)))
            .replace('{left}', String(Math.max(0, Math.max(1, threshold) - marks)))}
        </p>
        <p className="qiu-marks-note">{STR.game.jingDetailRule}</p>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {STR.game.jingDetailClose}
        </button>
      </div>
    </div>
  );
}

/** 修普诺斯「睡眠之家」详情（点操作区小圆标打开）：明置的牌面、状态与规则说明 */
const SLEEP_HOUSE_MAX = 6;

function SleepHouseModal({
  open,
  name,
  cards,
  asleep,
  onClose,
}: {
  open: boolean;
  /** 看别人的睡眠之家时显示名字；自己的不传 */
  name?: string;
  cards: readonly CardT[];
  asleep: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  const title = name
    ? STR.game.sleepHousePeekTitle.replace('{name}', name).replace('{n}', String(cards.length))
    : STR.game.sleepHouseDetailTitle.replace('{n}', String(cards.length));
  return (
    <div className="modal-overlay overlay-in" onClick={onClose}>
      <div className="modal modal-in qiu-marks-modal sleep-house-modal" onClick={(ev) => ev.stopPropagation()}>
        <h2 className="qiu-marks-title">🏠 {title}</h2>
        {name ? null : (
          <p className="qiu-marks-line">{asleep ? STR.game.sleepHouseDetailIn : STR.game.sleepHouseDetailOut}</p>
        )}
        {cards.length > 0 ? (
          <div className="sleep-house-cards">
            {cards.map((c) => (
              <Card key={c.id} card={c} />
            ))}
          </div>
        ) : (
          <p className="qiu-marks-note">{STR.game.sleepHouseEmpty}</p>
        )}
        <p className="qiu-marks-note">{STR.game.sleepHouseDetailRule}</p>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {STR.game.marksDetailClose}
        </button>
      </div>
    </div>
  );
}

/** 嘟嘟可【星枢】：自己的私有牌堆（牌面只有本人可见，张数公开） */
function StarPivotModal({
  open,
  count,
  lost,
  onClose,
}: {
  open: boolean;
  count: number;
  lost: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div className="modal-overlay overlay-in" onClick={onClose}>
      <div className="modal modal-in qiu-marks-modal sleep-house-modal" onClick={(ev) => ev.stopPropagation()}>
        <h2 className="qiu-marks-title">🗂️ {STR.game.starPivotDetailTitle.replace('{n}', String(count))}</h2>
        <p className="qiu-marks-line">{lost ? STR.game.starPivotDetailLost : STR.game.starPivotDetailIn}</p>
        {count > 0 ? (
          <div className="sleep-house-cards">
            {Array.from({ length: count }, (_, i) => (
              <Card key={i} card={{ id: -3000 - i, deck: 0, suit: 0, rank: 3 }} faceDown />
            ))}
          </div>
        ) : (
          <p className="qiu-marks-note">{STR.game.starPivotEmpty}</p>
        )}
        <p className="qiu-marks-note">{STR.game.starPivotDetailRule}</p>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {STR.game.marksDetailClose}
        </button>
      </div>
    </div>
  );
}

const DIRECTOR_AWAKENING_NAMES: Record<string, string> = {
  'duo-ren': '多人',
  'chao-liang': '超量',
  'bao-mi': '保密',
  'shou-ye': '受业',
  'jie-huo': '解惑',
};

const DIRECTOR_AWAKENING_LIST: { id: string; name: string; desc: string }[] = [
  { id: 'duo-ren', name: '多人', desc: '【传道】可多指定 1 名学员' },
  { id: 'chao-liang', name: '超量', desc: '【传道】限存次数 +1（上限 2）' },
  { id: 'bao-mi', name: '保密', desc: '【传道】时可私密查看学员手牌' },
  { id: 'shou-ye', name: '受业', desc: '学员结业前技能无法对你发动' },
  { id: 'jie-huo', name: '解惑', desc: '【传道】时可与学员等量交换手牌' },
];

function DirectorDetailModal({
  open,
  state,
  onClose,
}: {
  open: boolean;
  state:
    | {
        whimsy?: number;
        awakened?: string[];
        insight?: string | null;
        pranks?: number;
        honored?: boolean;
        chuanDaoCharges?: number;
      }
    | undefined;
  onClose: () => void;
}) {
  if (!open || !state) return null;
  const insightLabel =
    state.insight === 'lead'
      ? '（1）拥有牌权时获 3 点奇想'
      : state.insight === 'idle'
        ? '（2）一回合未出牌获 2 点奇想'
        : state.insight === 'beat'
          ? '（3）压别人手牌记双方张数奇想'
          : '未选定（第 2 轮开始时三选一）';
  const awakened = new Set(state.awakened ?? []);
  return (
    <div className="modal-overlay overlay-in" onClick={onClose}>
      <div className="modal modal-in qiu-marks-modal" onClick={(ev) => ev.stopPropagation()}>
        <h2 className="qiu-marks-title">💡 房导 · 备课状态</h2>
        <p className="qiu-marks-line">奇想点数：{state.whimsy ?? 0} / 5（每满 5 点觉醒 1 项并 +1 次传道）</p>
        <p className="qiu-marks-line">顿悟方式：{insightLabel}</p>
        <p className="qiu-marks-line">
          {state.honored
            ? '状态：已发动【表彰】（失去传道与猿啼）'
            : `传道次数：${state.chuanDaoCharges ?? 0} ｜ 猿啼捣乱：${state.pranks ?? 0} / 3`}
        </p>
        <div className="qiu-marks-note" style={{ textAlign: 'left', marginTop: 8 }}>
          {DIRECTOR_AWAKENING_LIST.map((a) => {
            const on = awakened.has(a.id);
            return (
              <div key={a.id} style={{ opacity: on ? 1 : 0.55, marginBottom: 4 }}>
                {on ? '✓' : '○'} 【{a.name}】{a.desc}
              </div>
            );
          })}
        </div>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {STR.game.marksDetailClose}
        </button>
      </div>
    </div>
  );
}

/** 巨渊【暂信】：挑一张盖下、声明点数（其余人同时选择质疑/暂信） */
const ZAN_XIN_RANKS: number[] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

function ZanXinModal({
  open,
  cards,
  cardId,
  rank,
  onPickCard,
  onPickRank,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  cards: CardT[];
  cardId: number | null;
  rank: number;
  onPickCard: (id: number) => void;
  onPickRank: (rank: number) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!open) return null;
  const pickable = cards.filter((c) => !isJoker(c));
  return (
    <div className="modal-overlay overlay-in" onClick={onCancel}>
      <div className="modal modal-in qiu-marks-modal zanxin-modal" onClick={(ev) => ev.stopPropagation()}>
        <h2 className="qiu-marks-title">⚡ {STR.game.zanXinTitle}</h2>
        <p className="qiu-marks-note">{STR.game.zanXinHint}</p>
        <p className="zanxin-label">{STR.game.zanXinPickCard}</p>
        <div className="zanxin-cards">
          {pickable.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`btn btn-small ${c.id === cardId ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => onPickCard(c.id)}
            >
              {rankLabel(c.rank)}
              {SUITS[c.suit]}
            </button>
          ))}
        </div>
        <p className="zanxin-label">{STR.game.zanXinPickRank}</p>
        <div className="zanxin-ranks">
          {ZAN_XIN_RANKS.map((r) => (
            <button
              key={r}
              type="button"
              className={`btn btn-small ${r === rank ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => onPickRank(r)}
            >
              {rankLabel(r as Rank)}
            </button>
          ))}
        </div>
        <div className="zanxin-actions">
          <button type="button" className="btn btn-primary" disabled={cardId == null} onClick={onConfirm}>
            {STR.game.zanXinConfirm}
          </button>
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            {STR.game.zanXinCancel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 窃笑（轴承）/ 保密（房导）：私密查看目标手牌的弹窗（服务端定向发我，其余人不可见；支持多人同时查看）；退场淡出 0.25s */
function PeekModal() {
  const peekedHands = useStore((s) => s.peekedHands);
  const snap = useStore((s) => s.snap);
  const closePeek = useStore((s) => s.closePeek);
  const [last, setLast] = useState(peekedHands);
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (peekedHands.length > 0) {
      setLast(peekedHands);
      setClosing(false);
      return;
    }
    if (last.length === 0) return;
    setClosing(true);
    const t = setTimeout(() => {
      setLast([]);
      setClosing(false);
    }, 250);
    return () => clearTimeout(t);
  }, [peekedHands]);
  if (last.length === 0) return null;
  return (
    <div className={`modal-overlay overlay-in ${closing ? 'overlay-closing' : ''}`} onClick={closePeek}>
      <div className={`modal peek-modal modal-in ${closing ? 'modal-closing' : ''}`} onClick={(ev) => ev.stopPropagation()}>
        {last.map((entry, idx) => {
          const targetName = snap?.players.find((p) => p.id === entry.targetId)?.name ?? STR.game.opponentFallback;
          return (
            <div key={entry.targetId} style={idx > 0 ? { marginTop: 12 } : undefined}>
              <h2 className="peek-title">
                {STR.game.peekTitle
                  .replace('{skill}', entry.sourceSkillName ?? '窃笑')
                  .replace('{name}', targetName)}
              </h2>
              <div className="peek-cards">
                {entry.cards.map((c) => (
                  <Card key={c.id} card={c} />
                ))}
              </div>
            </div>
          );
        })}
        <button type="button" className="btn btn-primary" onClick={closePeek}>
          {STR.game.peekClose}
        </button>
      </div>
    </div>
  );
}

/** 别人的角色技能（点对手座位打开）：角色名 + 技能名/说明（锁定技标注） */
function RoleViewModal({ playerId, onClose }: { playerId: string | null; onClose: () => void }) {
  const snap = useStore((s) => s.snap);
  const room = useStore((s) => s.room);
  const myId = useStore((s) => s.myId);
  const skins = useSkins();
  if (!playerId) return null;
  const player = snap?.players.find((p) => p.id === playerId);
  const role = getRole(player?.roleId ?? '');
  if (!player || !role) return null;
  const roomPlayer = room?.players.find((p) => p.id === player.id);
  const resolvedSkinId = resolvePlayerSkinId(
    role.id,
    { isMe: player.id === myId, isBot: roomPlayer?.isBot ?? false, remoteSkinId: roomPlayer?.roleSkinId },
    skins,
  );
  const activeSkinDef = getRoleSkinDef(role.id, resolvedSkinId);
  const isFmvp = activeSkinDef?.tier === 'FMVP';
  return (
    <div className="modal-overlay overlay-in" onClick={onClose}>
      <div className="modal role-view-modal modal-in" onClick={(ev) => ev.stopPropagation()}>
        <div className="role-view-head">
          <RoleAvatar role={role} size="md" skinId={resolvedSkinId} className="role-view-avatar" />
          <div className="role-view-head-meta">
            <h2 className="role-view-title">
              {STR.game.roleTitle.replace('{name}', player.name).replace('{role}', role.name)}
            </h2>
            {role.unimplemented && (
              <div className="role-view-skin-row">
                <span className="detail-unimplemented-tag">{STR.room.roleUnimplemented}</span>
              </div>
            )}
            {activeSkinDef && (
              <div className="role-view-skin-row">
                {activeSkinDef.tier && (
                  <span
                    className={`skin-tier-badge is-compact${activeSkinDef.tierTone ? ` is-tone-${activeSkinDef.tierTone}` : ''}${isFmvp ? ' is-fmvp' : ''}`}
                  >
                    {activeSkinDef.tier}
                  </span>
                )}
                <span className="role-view-skin-name">{activeSkinDef.name}</span>
              </div>
            )}
          </div>
        </div>
        {role.skills.map((s) => (
          <div key={s.id} className="role-skill-block">
            <div className="role-skill">
              【{s.name}】{s.locked ? STR.room.lockedSkill : ''}
            </div>
            <div className="role-desc">{s.description}</div>
          </div>
        ))}
        {/* 开发者账号（Elm / 挂哥）或公开手牌角色（星劫【自信】）：快照带全手牌，弹窗里直接看牌 */}
        {player.hand && player.hand.length > 0 && (
          <div className="role-skill-block">
            <div className="role-skill">{role.publicHand ? STR.game.publicHandSection : STR.game.devHandSection}</div>
            <div className="peek-cards">
              {player.hand.map((c) => (
                <Card key={c.id} card={c} />
              ))}
            </div>
          </div>
        )}
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {STR.game.peekClose}
        </button>
      </div>
    </div>
  );
}

/** 尖叫（苗条）：查看自己的扣置牌——牌面摊开 + 收回（全部收回手牌）/ 放回（保持扣置） */
function HeldViewModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const snap = useStore((s) => s.snap);
  const myId = useStore((s) => s.myId);
  const useSkillAction = useStore((s) => s.useSkillAction);
  const me = snap?.players.find((p) => p.id === myId);
  const held = me?.held ?? null;
  const heldCount = me?.heldCount ?? 0;
  const pendingAsk = snap?.pendingAsk ?? null;
  // 收回成功后扣置归零 → 自动关闭
  useEffect(() => {
    if (open && heldCount === 0) onClose();
  }, [open, heldCount]);
  if (!open || !held || held.length === 0) return null;
  return (
    <div className="modal-overlay overlay-in" onClick={onClose}>
      <div className="modal held-modal modal-in" onClick={(ev) => ev.stopPropagation()}>
        <h2 className="peek-title">
          {held.every((g) => g.kind === 'zhuohen')
            ? STR.game.heldViewZhuohenTitle
            : held.every((g) => g.kind === 'chuanyin')
              ? STR.game.heldViewChuanyinTitle
              : STR.game.heldViewTitle}
        </h2>
        {held.map((g, i) => (
          <div key={i} className="held-group">
            <span className="held-group-kind">
              {STR.game.heldGroupLine
                .replace(
                  '{kind}',
                  g.kind === 'fanwen'
                    ? STR.game.heldFanwen
                    : g.kind === 'zhuohen'
                      ? STR.game.heldZhuohen
                      : g.kind === 'chuanyin'
                        ? STR.game.heldChuanyin
                        : STR.game.heldJianjiaoji
                )
                .replace('{n}', String(g.cards.length))}
            </span>
            <div className="peek-cards">
              {g.cards.map((c) => (
                <Card key={c.id} card={c} />
              ))}
            </div>
          </div>
        ))}
        <div className="held-actions">
          {!held.every((g) => g.kind === 'chuanyin') && (
            <button
              type="button"
              className="btn btn-primary"
              title={pendingAsk ? STR.game.heldAskBusy : STR.game.heldTakeBackHint}
              disabled={pendingAsk !== null}
              onClick={() => void useSkillAction(held.every((g) => g.kind === 'zhuohen') ? 'zhuo-hen' : 'jian-jiao')}
            >
              {STR.game.heldTakeBack}
            </button>
          )}
          <button type="button" className="btn btn-ghost" title={STR.game.heldPutBackHint} onClick={onClose}>
            {STR.game.heldPutBack}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 终局弹窗：胜负 + 记分表 + 终局摊牌（全部玩家剩余手牌） + 再来一局投票 */
function FinishedModal() {
  const room = useStore((s) => s.room)!;
  const snap = useStore((s) => s.snap);
  const myId = useStore((s) => s.myId);
  const rematch = useStore((s) => s.rematch);
  const leaveRoom = useStore((s) => s.leaveRoom);
  const skins = useSkins();
  const myWushuangSerial = useWushuangSerial();
  const winner = room.players.find((p) => p.id === room.winnerId);
  const winnerSkinId = winner
    ? resolvePlayerSkinId(
        winner.roleId,
        { isMe: winner.id === myId, isBot: winner.isBot, remoteSkinId: winner.roleSkinId },
        skins,
      )
    : undefined;
  const isWushuangVictory = Boolean(winner && isFengYeCiSkin(winner.roleId, winnerSkinId));
  const isMuYunYaoVictory = Boolean(winner && isMuYunYaoSkin(winner.roleId, winnerSkinId));
  const isYinLinDuVictory = Boolean(winner && isYinLinDuSkin(winner.roleId, winnerSkinId));
  const winnerSerial =
    winner?.id === myId ? myWushuangSerial : (winner?.roleSkinSerial ?? 'No.001');
  const voted = room.rematchVotes.includes(myId);
  const votedCount = room.rematchVotes.length;
  const total = room.players.length;

  return (
    <div className="modal-overlay overlay-in">
      <div
        className={`modal finish-modal modal-in${isWushuangVictory ? ' is-wushuang-victory' : ''}${isMuYunYaoVictory ? ' is-myy-victory' : ''}${isYinLinDuVictory ? ' is-yld-victory' : ''}`}
      >
        {isWushuangVictory && <HolographicSkinCard variant="backdrop" autoCycle />}
        {isMuYunYaoVictory && <MuYunYaoHoloCard variant="backdrop" />}
        {isYinLinDuVictory && <YinLinDuHoloCard variant="backdrop" />}
        {isWushuangVictory && (
          <div className="finish-wushuang-head">
            <WushuangTierBadge />
            <span className="ws-serial-pill">
              <i aria-hidden="true">❖</i>
              <span>{winnerSerial}</span>
            </span>
          </div>
        )}
        {isMuYunYaoVictory && (
          <div className="finish-myy-head">
            <SheepLimitedTierBadge />
          </div>
        )}
        {isYinLinDuVictory && (
          <div className="finish-yld-head">
            <PreciousSilverTierBadge />
          </div>
        )}
        <h2 className={winner ? 'finish-win' : 'finish-draw'}>
          {winner ? STR.game.winnerTitle.replace('{name}', winner.name) : STR.game.drawTitle}
        </h2>
        <h3>{STR.game.scoreTitle}</h3>
        <table className="score-table">
          <thead>
            <tr>
              <th>{STR.scoreboard.players}</th>
              <th>剩余手牌</th>
              <th>±</th>
              <th>{STR.game.totalLabel}</th>
            </tr>
          </thead>
          <tbody>
            {room.players.map((p) => {
              const sp = snap?.players.find((x) => x.id === p.id);
              const cards = sp?.hand ? [...sp.hand].sort((a, b) => a.rank - b.rank || a.suit - b.suit) : null;
              const pSkinId = resolvePlayerSkinId(
                p.roleId,
                { isMe: p.id === myId, isBot: p.isBot, remoteSkinId: p.roleSkinId },
                skins,
              );
              const pIsWushuang = isFengYeCiSkin(p.roleId, pSkinId);
              const pIsMuYunYao = isMuYunYaoSkin(p.roleId, pSkinId);
              const pIsYinLinDu = isYinLinDuSkin(p.roleId, pSkinId);
              const pSerial = p.id === myId ? myWushuangSerial : (p.roleSkinSerial ?? 'No.001');
              return (
                <tr key={p.id} className={p.id === room.winnerId ? 'score-row-winner' : ''}>
                  <td>
                    {pIsWushuang ? (
                      <WushuangPlayerIdentity name={p.name} serial={pSerial} compact />
                    ) : pIsMuYunYao ? (
                      <MuYunYaoPlayerIdentity name={p.name} compact />
                    ) : pIsYinLinDu ? (
                      <YinLinDuPlayerIdentity name={p.name} compact />
                    ) : (
                      p.name
                    )}
                    <em className="score-role">{getRole(p.roleId)?.name ?? ''}</em>
                  </td>
                  <td className="finish-hand-cell">
                    {sp?.eliminated ? (
                      <span className="finish-hand-empty">已淘汰</span>
                    ) : cards && cards.length > 0 ? (
                      <div className="finish-hand-chips">
                        {cards.map((c) => (
                          <span
                            key={c.id}
                            className={`finish-hand-chip ${cardColor(c) === 'red' ? 'is-red' : ''}`}
                          >
                            {cardLabel(c)}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="finish-hand-empty">已出完</span>
                    )}
                  </td>
                  <td className={p.id === room.winnerId ? 'score-plus' : 'score-minus'}>
                    {room.scoreDeltas?.[p.id] ?? 0}
                  </td>
                  <td>{room.totals[p.id] ?? 0}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="finish-actions">
          <button className="btn btn-primary btn-big" disabled={voted} onClick={() => void rematch()}>
            {voted ? STR.game.rematchVoted.replace('{voted}', String(votedCount)).replace('{total}', String(total)) : STR.game.rematch}
          </button>
          <button className="btn btn-ghost" onClick={leaveRoom}>
            {STR.game.leaveRoom}
          </button>
        </div>
        {votedCount > 0 && !voted && (
          <p className="finish-votes">
            {STR.game.rematchWaiting.replace('{voted}', String(votedCount)).replace('{total}', String(total))}
          </p>
        )}
      </div>
    </div>
  );
}

/** 自己回合局部倒计时：每秒变化时更新自身，避免 GameTable 整桌重渲染 */
function MyTurnCountdown({ deadline }: { deadline: number }) {
  const [left, setLeft] = useState(() => Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
  useEffect(() => {
    setLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    if (deadline <= 0) return;
    const t = setInterval(() => {
      const next = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setLeft((prev) => (prev === next ? prev : next));
    }, 500);
    return () => clearInterval(t);
  }, [deadline]);
  return <span className={`my-countdown ${left <= 5 ? 'urgent' : ''}`}>⏱ {left}s</span>;
}
