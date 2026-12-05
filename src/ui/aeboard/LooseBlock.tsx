import { $t } from '../../i18n';
import React, { useContext } from 'react';

import { openMenu } from '../uiStore';
import { clampCanvasWidth, multiKey, NodeZ, pieceLabel, type BlockToken, type LooseBlock as LooseBlockData, type PieceDrag } from './canvasShared';
import { Piece } from './Piece';
import { PieceControls } from './PieceControls';

export function LooseBlock({ b, selectedLoose, selectedNodes, pieceDrag, focusCanvas, selectNode, duplicatePiece, setLoose,
  startPieceDrag, setSelectedLoose, moveBlock, onSave }: {
  b: LooseBlockData; selectedLoose: string | null; selectedNodes: string[]; pieceDrag: PieceDrag | null;
  focusCanvas: () => void; selectNode: (nodeId: string | null, additive?: boolean) => void;
  duplicatePiece: (token: BlockToken) => void; setLoose: (update: (list: LooseBlockData[]) => LooseBlockData[]) => void;
  startPieceDrag: (token: BlockToken, e: React.PointerEvent<HTMLElement>) => void;
  setSelectedLoose: React.Dispatch<React.SetStateAction<string | null>>;
  moveBlock: (id: string, e: React.PointerEvent<HTMLElement>) => void;
  onSave: (id: string) => void;
}) {
  const z = useContext(NodeZ)(`loose:${b.id}`);
  return <Piece key={b.id} kind={b.kind} value={b.value} label={pieceLabel(b.kind, b.value)}
          data-loose-id={b.id} data-node={`loose:${b.id}`}
          className={`aeb-loose-block ${b.kind} ${selectedLoose === b.id || selectedNodes.includes(`loose:${b.id}`) ? 'selected' : ''} ${pieceDrag?.token.detachedId === b.id ? 'dragging' : ''}`}
          style={{ left: b.x, top: b.y, width: clampCanvasWidth('loose', b.width ?? 320), zIndex: z }}
          onClick={(e) => { e.stopPropagation();
            if (!(e.target as HTMLElement).closest('input, select, button')) focusCanvas(); }}
          onContextMenu={(e) => {
            e.preventDefault(); e.stopPropagation();
            if (!selectedNodes.includes(`loose:${b.id}`)) selectNode(`loose:${b.id}`); focusCanvas();
            openMenu(e.clientX, e.clientY, [
              { label: $t('再製'), shortcut: 'Ctrl+D', action: () => duplicatePiece(b) },
              { label: $t('放進背包'), action: () => onSave(`loose:${b.id}`) },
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
          controls={<PieceControls block={b} change={(next) => setLoose((list) => list.map((item) => item.id === b.id ? next : item))} />} />;
}
