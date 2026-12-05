import React from 'react';
import { $t } from '../../i18n';
import { CommitNumber } from '../DragNumber';
import { num } from './WeightRows';
import type { LooseBlock } from './canvasShared';

export function PieceControls({ block, change }: { block: LooseBlock; change: (next: LooseBlock) => void }) {
  if (block.value === '*' || block.kind === 'pop') return null;
  if (block.kind === 'fx') return <>
    <select className="select" value={block.fx?.when ?? 'cut'} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
      onChange={(e) => change({ ...block, fx: { ...block.fx, moduleId: block.value, when: e.target.value as NonNullable<typeof block.fx>['when'], chance: block.fx?.chance ?? 1 } })}>
      {['beat', 'cut', 'accent', 'drop', 'section'].map((v) => <option key={v} value={v}>{$t(v)}</option>)}
    </select>
    {num((block.fx?.chance ?? 1) * 100, (v) => change({ ...block, fx: { ...block.fx, moduleId: block.value, when: block.fx?.when ?? 'cut', chance: v / 100 } }))}
  </>;
  return <>
    <input className="aeb-piece-range" style={{ '--pct': `${block.percent ?? 25}%` } as React.CSSProperties} aria-label={block.label} type="range" min="0" max="100" step="1" value={block.percent ?? 25}
      onChange={(e) => change({ ...block, percent: +e.target.value })} />
    <CommitNumber variant="text" value={Math.round(block.percent ?? 25)} min={0} max={100} step={1} decimals={0} suffix="%"
      onCommit={(v) => change({ ...block, percent: v })} />
  </>;
}
