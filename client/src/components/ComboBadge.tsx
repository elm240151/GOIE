// 牌型徽章：显示牌型名（如"对7""顺子 3-4-5-6"）+ 解析后的牌面（王显示其补的位置），点数下方带花色。
// 端庄（轴承）翻面模式：onCardClick 存在时每张牌可点选翻面，选中的牌显示「背」。
import type { Combo } from '@gdys/shared';
import { cardColor, isJoker, rankLabel, SUITS } from '@gdys/shared';
import { STR } from '../strings';

const TYPE_CLASS: Record<Combo['type'], string> = {
  single: 'combo-single',
  pair: 'combo-pair',
  straight: 'combo-straight',
  consecutivePairs: 'combo-cp',
  bomb: 'combo-bomb',
  singleJoker: 'combo-single',
  jokerPair: 'combo-pair',
  gap: 'combo-gap',
  ddz: 'combo-straight',
};

interface Props {
  combo: Combo;
  small?: boolean;
  /** 答疑改点：牌型标签已按新点数重写，金色高亮显示 */
  retagged?: boolean;
  /** 端庄（轴承）翻面：提供后每张牌可点选翻面 */
  onCardClick?: (cardId: number) => void;
  /** 当前选中的翻面牌 id */
  flippedCardId?: number | null;
}

export default function ComboBadge({ combo, small, retagged, onCardClick, flippedCardId }: Props) {
  // 按解析结果重建牌面顺序（王放到它补的位置）；斗地主/单王/对王/王炸直接展示原牌面不补「当 X」
  const plainJoker = !!combo.ddz || combo.type === 'singleJoker' || combo.type === 'jokerPair';
  const usedIds = new Set<number>();
  const cards: (Combo['cards'][number] & { asRank?: Combo['rank'] })[] = [];
  for (const r of combo.resolved) {
    const c = combo.cards.find((x) => x.id === r.cardId);
    if (!c) continue;
    usedIds.add(c.id);
    cards.push(isJoker(c) && !plainJoker && r.rank <= 15 ? { ...c, asRank: r.rank } : { ...c, asRank: undefined });
  }
  for (const c of combo.cards) {
    if (!usedIds.has(c.id)) cards.push({ ...c, asRank: undefined });
  }
  const typeCls = combo.ddzKind === 'rocket' ? 'combo-bomb' : TYPE_CLASS[combo.type];
  return (
    <span className={`combo-badge ${typeCls} ${small ? 'combo-small' : ''} ${retagged ? 'combo-retagged' : ''}`}>
      <span className="combo-label">{combo.label}</span>
      <span className="combo-cards">
        {cards.map((c, i) => {
          const flipped = !!onCardClick && c.id === flippedCardId;
          const mini = (
            <>
              {flipped ? STR.game.comboBack : c.asRank !== undefined ? rankLabel(c.asRank) : rankLabel(c.rank)}
              {!flipped && !isJoker(c) && <i className="combo-suit">{SUITS[c.suit]}</i>}
              {!flipped && c.asRank !== undefined && <i className="combo-wild-mark">{STR.game.comboWild}</i>}
            </>
          );
          const colorCls = cardColor(c) === 'red' ? 'mini-red' : 'mini-black';
          return onCardClick ? (
            <button
              key={c.id}
              type="button"
              className={`combo-mini combo-mini-btn ${flipped ? 'combo-mini-flipped' : ''} ${colorCls}`}
              onClick={() => onCardClick(c.id)}
            >
              {mini}
            </button>
          ) : (
            <span key={i} className={`combo-mini ${colorCls}`}>
              {mini}
            </span>
          );
        })}
      </span>
    </span>
  );
}
