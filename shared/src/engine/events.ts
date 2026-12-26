import type { Card } from '../cards';
import type { Combo } from './combos';

// 引擎事件数据（判别联合）；GameEvent = 数据 + seq（单调递增供客户端排序）
export type GameEventData =
  | { type: 'game:started'; leaderId: string }
  | { type: 'deal:done' }
  | { type: 'turn:started'; playerId: string }
  | { type: 'cards:played'; playerId: string; combo: Combo; selfFollow?: boolean }
  | { type: 'table:attributed'; playerId: string; fromPlayerId: string; combo: Combo }
  | { type: 'table:side'; playerId: string; card: Card }
  | { type: 'passed'; playerId: string }
  | {
      type: 'round:ended';
      lastPlayerId: string;
      drew: number;
      ledBy?: string;
      byDeferred?: boolean;
      byRuChi?: boolean;
      takeoverKind?: 'curse' | 'forceLeader' | 'eliminated';
      takeoverSkillName?: string;
    }
  | { type: 'cards:drawn'; playerId: string; count: number }
  | {
      type: 'cards:revealed';
      playerId: string;
      cards: Card[];
      purpose: string;
      source?: 'deck' | 'hand';
      cardOwners?: { playerId: string; playerName: string; badge?: string }[];
    }
  | { type: 'pancake:flipped'; playerId: string; count: number }
  | { type: 'cards:held'; playerId: string; kind: 'fanwen' | 'jianjiaoji' | 'zhuohen' | 'chuanyin'; count: number }
  | { type: 'cards:heldBack'; playerId: string; count: number }
  | { type: 'cards:heldGiven'; playerId: string; toPlayerId: string; count: number }
  | { type: 'deck:recycled'; count: number }
  | { type: 'player:eliminated'; playerId: string; reason: string }
  | { type: 'believer:summoned'; believerId: string; ownerId: string; hostId: string; kind: 'native' | 'parasitic'; name: string }
  | { type: 'believer:removed'; believerId: string; ownerId: string; hostId: string; kind: 'native' | 'parasitic'; reason: string }
  | { type: 'player:petrified'; playerId: string; rounds: number; sourceSkillName?: string }
  | { type: 'cards:sleepHouse'; playerId: string; cards: Card[] }
  | { type: 'cards:starPivot'; playerId: string; count: number }
  | { type: 'player:skillsLost'; playerId: string; name: string; sourceSkillName?: string }
  | { type: 'skill:triggered'; playerId: string; roleId: string; skillId: string; text: string; privateTo?: string; banner?: boolean }
  | { type: 'skill:peek'; viewerId: string; targetId: string; cards: Card[]; sourceSkillName?: string }
  | { type: 'skill:peeked'; viewerId: string; targetId: string; sourceSkillName?: string }
  | { type: 'uno:window-started'; playerId: string; timeoutMs: number }
  | { type: 'game:error'; playerId: string; reason: string }
  | { type: 'game:ended'; winnerId: string | null; scoreDeltas: Record<string, number>; totals: Record<string, number> };

export type GameEvent = GameEventData & { seq: number };
