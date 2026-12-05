import { $t } from '../../i18n';
import React, { useContext } from 'react';

import { openMenu } from '../uiStore';
import { CommitNumber } from '../DragNumber';
import { clampCanvasWidth, multiKey, NodeZ, type BlockToken, type LooseBlock as LooseBlockData, type PieceDrag } from './canvasShared';
import { num } from './WeightRows';
import { Piece } from './Piece';

export function LooseBlock({ b, selectedLoose, selectedNodes, pieceDrag, focusCanvas, selectNode, copyPiece, setLoose,
  startPieceDrag, setSelectedLoose, moveBlock }: {
  b: LooseBlockData; selectedLoose: string | null; selectedNodes: string[]; pieceDrag: PieceDrag | null;
  focusCanvas: () => void; selectNode: (nodeId: string | null, additive?: boolean) => void;
  copyPiece: (token: BlockToken) => void; setLoose: (update: (list: LooseBlockData[]) => LooseBlockData[]) => void;
  startPieceDrag: (token: BlockToken, e: React.PointerEvent<HTMLElement>) => void;
  setSelectedLoose: React.Dispatch<React.SetStateAction<string | null>>;
  moveBlock: (id: string, e: React.PointerEvent<HTMLElement>) => void;
}) {
  const z = useContext(NodeZ)(`loose:${b.id}`);
  return <Piece key={b.id} kind={b.kind} value={b.value} label={b.value === '*' ? $t('隨機') : b.label}
          data-loose-id={b.id} data-node={`loose:${b.id}`}
          className={`aeb-loose-block ${b.kind} ${selectedLoose === b.id || selectedNodes.includes(`loose:${b.id}`) ? 'selected' : ''} ${pieceDrag?.token.detachedId === b.id ? 'dragging' : ''}`}
          style={{ left: b.x, top: b.y, width: clampCanvasWidth('loose', b.width ?? 320), zIndex: z }}
          onClick={(e) => { e.stopPropagation();
            if (!(e.target as HTMLElement).closest('input, select, button')) focusCanvas(); }}
          onContextMenu={(e) => {
            e.preventDefault(); e.stopPropagation();
            selectNode(`loose:${b.id}`); focusCanvas();
            openMenu(e.clientX, e.clientY, [
              { label: $t('複製'), shortcut: 'Ctrl+C', action: () => copyPiece(b) },
              { separator: true },
              { label: $t('刪除'), shortcut: 'Del', danger: true, action: () => { setLoose((list) => list.filter((x) => x.id !== b.id)); selectNode(null); } },
            ]);
          }}
          onPointerDown={(e) => {
            if (selectedNodes.length > 1 && selectedNodes.includes(`loose:${b.id}`) && !multiKey(e)) moveBlock(`loose:${b.id}`, e);
            else startPieceDrag({ ...b, detachedId: b.id, fromZone: undefined }, e);
            if (!(e.target as HTMLElement).closest('input, select, button')) {
              if (!(selectedNodes.length > 1 && selectedNodes.includes(`loose:${b.id}`) && !multiKey(e))) selectNode(`loose:${b.id}`, multiKey(e));
              focusCanvas();
            }
          }}
          onRemove={(e) => { e.stopPropagation(); setLoose((list) => list.filter((x) => x.id !== b.id)); setSelectedLoose(null); }}
          controls={b.value === '*' || b.kind === 'pop' ? undefined : b.kind === 'fx' ? <>
            <select className="select" value={b.fx?.when ?? 'cut'} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
              onChange={(e) => setLoose((list) => list.map((item) => item.id === b.id ?
              { ...item, fx: { ...item.fx, moduleId: item.value, when: e.target.value as NonNullable<typeof b.fx>['when'], chance: item.fx?.chance ?? 1 } } : item))}>
              {['beat', 'cut', 'accent', 'drop', 'section'].map((v) => <option key={v} value={v}>{$t(v)}</option>)}
            </select>
            {num((b.fx?.chance ?? 1) * 100, (v) => setLoose((list) => list.map((item) => item.id === b.id ?
              { ...item, fx: { ...item.fx, moduleId: item.value, when: item.fx?.when ?? 'cut', chance: v / 100 } } : item)))}
          </> : <>
            <input className="aeb-piece-range" style={{ '--pct': `${b.percent ?? 25}%` } as React.CSSProperties} aria-label={b.label} type="range" min="0" max="100" step="1" value={b.percent ?? 25}
              onChange={(e) => setLoose((list) => list.map((item) => item.id === b.id ? { ...item, percent: +e.target.value } : item))} />
            <CommitNumber variant="text" value={Math.round(b.percent ?? 25)} min={0} max={100} step={1} decimals={0} suffix="%"
              onCommit={(v) => setLoose((list) => list.map((item) => item.id === b.id ? { ...item, percent: v } : item))} />
          </>} />;
}
