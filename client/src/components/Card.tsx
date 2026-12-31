// 单张牌面。王：双角标「王」+ 中央星徽与大小徽章，颜色用共享 cardColor（大王红、小王黑）。
import { cardColor, isJoker, JOKER_BIG, rankLabel, SUITS, type Card as CardT, type Rank } from '@gdys/shared';
import { memo, type PointerEvent as ReactPointerEvent } from 'react';
import { STR } from '../strings';

interface Props {
  card: CardT;
  /** 作为百搭实际充当的点数（预览用） */
  asRank?: Rank;
  selected?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  /** 牌背（端庄翻面牌：翻面后公开可见，但只显示牌背） */
  faceDown?: boolean;
  /** 按下即开始拖拽（公主【大风】拖牌给座位）：有它时按钮保持可用，否则 disabled 按钮不派发 pointer 事件 */
  onPointerDown?: (ev: ReactPointerEvent<HTMLButtonElement>) => void;
  /** 变暗（已经拖给别人的牌） */
  dimmed?: boolean;
  /** 技能标记为「视作王」（兰登伯爵【进步】♦） */
  wildMarked?: boolean;
  /** 附加技能角标（如狄唙【德育】虚拟贴牌去向标注） */
  tagLabel?: string;
}

export default memo(function Card({ card, asRank, selected, onClick, disabled, faceDown, onPointerDown, dimmed, wildMarked, tagLabel }: Props) {
  const joker = isJoker(card);
  const red = cardColor(card) === 'red';
  const label = asRank !== undefined ? rankLabel(asRank) : rankLabel(card.rank);
  const interactive = !!onClick || !!onPointerDown;
  if (faceDown) {
    return (
      <button
        type="button"
        className="card card-back"
        data-card-id={card.id}
        disabled={!interactive}
        onClick={onClick}
        onPointerDown={onPointerDown}
      >
        <span className="card-center card-back-mark">✦</span>
      </button>
    );
  }
  const cls = [
    'card',
    red ? 'card-red' : 'card-black',
    joker ? 'card-joker' : '',
    selected ? 'card-selected' : '',
    dimmed ? 'card-dimmed' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button
      type="button"
      className={cls}
      data-card-id={card.id}
      onClick={onClick}
      onPointerDown={onPointerDown}
      disabled={disabled || !interactive}
    >
      {joker ? (
        <>
          <span className="card-corner">{STR.game.cardJokerLabel}</span>
          <span className="card-corner card-corner-br">{STR.game.cardJokerLabel}</span>
          <span className="card-center joker-center">
            <span className="joker-star">✦</span>
            <span className="joker-tag">{card.rank === JOKER_BIG ? STR.game.cardJokerBig : STR.game.cardJokerSmall}</span>
          </span>
          {asRank !== undefined && <em className="card-as-rank">{STR.game.cardAsRank.replace('{label}', label)}</em>}
          {wildMarked && <em className="card-as-rank">视作王</em>}
          {!wildMarked && tagLabel && <em className="card-as-rank">{tagLabel}</em>}
        </>
      ) : (
        <>
          <span className="card-corner">
            <span>{label}</span>
            <span className="card-corner-suit">{SUITS[card.suit]}</span>
          </span>
          <span className="card-center">{SUITS[card.suit]}</span>
          <span className="card-corner card-corner-br" aria-hidden="true">
            <span>{label}</span>
            <span className="card-corner-suit">{SUITS[card.suit]}</span>
          </span>
          {asRank !== undefined && <em className="card-as-rank">{STR.game.cardAsRank.replace('{label}', label)}</em>}
          {wildMarked && <em className="card-as-rank">视作王</em>}
          {!wildMarked && tagLabel && <em className="card-as-rank">{tagLabel}</em>}
        </>
      )}
    </button>
  );
});
