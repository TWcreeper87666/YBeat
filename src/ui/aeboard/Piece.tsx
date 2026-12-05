import React from 'react';
import { Dices, GripVertical } from 'lucide-react';
import { $t } from '../../i18n';
import { kindIcon, type BlockKind } from './canvasShared';

type PieceProps = React.HTMLAttributes<HTMLDivElement> & {
  kind: BlockKind;
  value: string;
  label: string;
  controls?: React.ReactNode;
  onRemove?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  removeDisabled?: boolean;
  'data-piece-id'?: string;
};

export function Piece({ kind, value, label, controls, onRemove, removeDisabled, className = '', ...props }: PieceProps) {
  return <div {...props} className={`aeb-piece ${value === '*' ? 'aeb-random-block' : ''} ${className}`} data-piece-id={value}>
    <GripVertical size={12} className="aeb-piece-grip" />
    {value === '*' ? <Dices size={11} className="aeb-kind-icon" /> : kindIcon(kind)}
    <span className="aeb-piece-name" title={label}>{label}</span>
    {controls && <div className="aeb-piece-controls">{controls}</div>}
    {onRemove && <button className="aeb-piece-remove" title={$t('刪除')} disabled={removeDisabled}
      onClick={(e) => { e.stopPropagation(); onRemove(e); }}>×</button>}
  </div>;
}
