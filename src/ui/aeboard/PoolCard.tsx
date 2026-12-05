import { useDrag } from '../uiStore';
import type { DropHint } from './canvasShared';
import { $t } from '../../i18n';
import React from 'react';

import { Plus, X } from 'lucide-react';


import { type AeBlockPool, type AePoolKind } from '../../engine/autoEditSettings';

import { openMenu } from '../uiStore';


export function PoolDropSlot({ poolId, kind, count, dragHint, children }: {
  poolId: string; kind: AePoolKind; count: number; dragHint: DropHint | null;
  children: (hint: DropHint | null) => React.ReactNode;
}) {
  const externalDrop = useDrag((state) => {
    const target = state.drag?.target;
    return target?.kind === 'aePool' && target.poolId === poolId ? `${poolId}|${target.index ?? -1}` : '';
  });
  const index = Number(externalDrop.split('|')[1]);
  const hint = dragHint ?? (externalDrop ? { zoneId: poolId, kind, index: index >= 0 ? index : count, locked: false, pool: true } : null);
  return <BlockSlot kind={kind} empty={count === 0} drop={hint ? hint.locked ? 'locked' : 'over' : null}
    dataAttrs={{ 'data-ae-zone': poolId, 'data-ae-pool': '1' }}>{children(hint)}</BlockSlot>;
}

import { CanvasBlock, CardHeader, BlockSlot, ResizeHandles, kindIcon, pieceLabel, CANVAS_SIZE_LIMITS, type BlockToken, type PieceDrag, type SelectedPiece, type MoveBlock, type StartResize } from './canvasShared';
import { WeightRows } from './WeightRows';
import { openBlockPicker } from './blockPicker';

export function PoolBody({ pool, nameOf = (id: string) => pieceLabel(pool.kind, id), change, dragHint = null, dragId = null,
  selectedPieceId = null, onSelectPiece, onDuplicatePiece, onSavePiece, onPieceDown, onContextPiece, backpackSlot }: {
  pool: AeBlockPool; nameOf?: (id: string) => string; change: (w: Record<string, number>) => void;
  dragHint?: DropHint | null; dragId?: string | null; selectedPieceId?: string | null;
  onSelectPiece?: (token: BlockToken, additive?: boolean) => void; onDuplicatePiece?: (token: BlockToken) => void;
  onSavePiece?: (token: BlockToken) => void;
  onPieceDown?: (id: string, value: number, percent: number, e: React.PointerEvent<HTMLElement>) => void;
  onContextPiece?: (id: string, e: React.MouseEvent<HTMLDivElement>) => void;
  backpackSlot?: { itemId: string; index: number | null };
}) {
  const rows = (hint: DropHint | null) => <WeightRows values={pool.w} wildcard={false} names={nameOf} kind={pool.kind}
    canAddToAll={false} selectedPieceId={selectedPieceId} onSelectPiece={onSelectPiece}
    onDuplicatePiece={onDuplicatePiece} onSavePiece={onSavePiece} onContextPiece={onContextPiece}
    change={change} remove={(id) => { const w = { ...pool.w }; delete w[id]; change(w); }}
    dragId={dragId} dropIndex={backpackSlot ? backpackSlot.index : hint && !hint.locked ? hint.index : null} showContextMenu={!backpackSlot}
    onPieceDown={onPieceDown ?? (() => {})} />;
  return <div className="aeb-pool-body">{backpackSlot
    ? <BlockSlot kind={pool.kind} empty={Object.keys(pool.w).length === 0} drop={backpackSlot.index == null ? null : 'over'}
      dataAttrs={{ 'data-backpack-item': backpackSlot.itemId, 'data-backpack-card': pool.id }}>{rows(null)}</BlockSlot>
    : <PoolDropSlot poolId={pool.id} kind={pool.kind} count={Object.keys(pool.w).length} dragHint={dragHint}>{rows}</PoolDropSlot>}</div>;
}

export function PoolCards({ stPools, poolBox, defaultPoolIdFor, pieceDrag, selectedPiece, selectedNodes, selectNode, focusCanvas,
  setRenamingPool, setDefaultPool, removePool, resizeNode, moveBlock, renamingPool, renamePool, setSelectedPiece,
  duplicatePiece, savePiece, updatePoolWeights, startPieceDrag, onSave }: {
  stPools: AeBlockPool[];
  poolBox: (pool: AeBlockPool, idx: number) => { key: string; left: number; top: number; width: number; height?: number };
  defaultPoolIdFor: (kind: AePoolKind) => string | undefined;
  pieceDrag: PieceDrag | null; selectedPiece: SelectedPiece | null; selectedNodes: string[];
  selectNode: (id: string | null, additive?: boolean) => void; focusCanvas: () => void;
  setRenamingPool: React.Dispatch<React.SetStateAction<string | null>>;
  setDefaultPool: (kind: AePoolKind, id: string) => void;
  removePool: (id: string) => void; resizeNode: StartResize; moveBlock: MoveBlock;
  renamingPool: string | null; renamePool: (id: string, name: string) => void;
  setSelectedPiece: React.Dispatch<React.SetStateAction<SelectedPiece | null>>;
  updatePoolWeights: (id: string, w: Record<string, number>) => void;
  duplicatePiece: (token: BlockToken) => void; savePiece: (token: BlockToken) => void;
  startPieceDrag: (token: BlockToken, e: React.PointerEvent<HTMLElement>) => void;
  onSave: (id: string) => void;
}) {
  return stPools.map((pool, idx) => {
          const box = poolBox(pool, idx);
          const isDefault = pool.id === defaultPoolIdFor(pool.kind);
          const hint = pieceDrag?.drop?.pool && pieceDrag.drop.zoneId === pool.id && pieceDrag.drop.kind === pool.kind ? pieceDrag.drop : null;
          const dragId = pieceDrag?.token.fromPool === pool.id && pieceDrag.token.kind === pool.kind ? pieceDrag.token.value : null;
          const isSelPiece = selectedPiece?.zoneId === `pool:${pool.id}` && selectedPiece.kind === pool.kind ? selectedPiece.value : null;
          const itemLabel = (id: string) => pieceLabel(pool.kind, id);
          const openPoolAdd = (e: React.MouseEvent<HTMLButtonElement>) => {
            e.stopPropagation();
            openBlockPicker(pool.kind, (id) => updatePoolWeights(pool.id, { ...pool.w, [id]: 1 }),
              e.currentTarget, Object.keys(pool.w));
          };
          return <CanvasBlock key={pool.id} className={`aeb-settings-card aeb-pool-card ${pool.kind} ${isDefault ? 'is-default' : ''} ${box.height ? 'is-sized' : ''}`}
            dataAttrs={{ 'data-pool-id': pool.id, 'data-node': `pool:${pool.id}` }}
            style={{ left: box.left, top: box.top, width: box.width, minHeight: CANVAS_SIZE_LIMITS.pool.minH, ...(box.height ? { height: box.height } : {}) }}
            selected={selectedNodes.includes(`pool:${pool.id}`)}
            onSelect={(add) => selectNode(`pool:${pool.id}`, add)}
            onFocusCanvas={focusCanvas}
            onContextMenu={(e) => openMenu(e.clientX, e.clientY, [
              { label: $t('重新命名'), action: () => setRenamingPool(pool.id) },
              { label: $t('設為預設'), disabled: isDefault, action: () => setDefaultPool(pool.kind, pool.id) },
              { label: $t('放進背包'), action: () => onSave(`pool:${pool.id}`) },
              { separator: true },
              { label: $t('刪除'), shortcut: 'Del', danger: true, action: () => removePool(pool.id) },
            ])}
            resize={<ResizeHandles onStart={(dir, e) => resizeNode(box.key, dir, box.width, e)} />}>
            <CardHeader variant="pool" name={<>{kindIcon(pool.kind, 13)}
              {renamingPool === pool.id ? <input className="text-input aeb-footage-rename" autoFocus defaultValue={pool.name}
                onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') setRenamingPool(null); }}
                onBlur={(e) => { renamePool(pool.id, e.currentTarget.value); setRenamingPool(null); }} />
                : <strong onDoubleClick={(e) => { e.stopPropagation(); setRenamingPool(pool.id); }}>{pool.name}</strong>}</>}
              onMove={(e) => { moveBlock(box.key, e); focusCanvas(); }}>
              {isDefault && <span className="aeb-media-default-badge">{$t('預設')}</span>}
              <span className="spacer" />
              <button className="aeb-card-icon" title={$t('新增')} onClick={openPoolAdd}><Plus size={13} /></button>
              <button className="aeb-card-icon" title={$t('刪除')} onClick={(e) => { e.stopPropagation(); removePool(pool.id); }}><X size={13} /></button>
            </CardHeader>
            <PoolBody pool={pool} nameOf={itemLabel} change={(w) => updatePoolWeights(pool.id, w)} dragHint={hint}
              dragId={dragId} selectedPieceId={isSelPiece}
              onSelectPiece={(token) => setSelectedPiece({ ...token, zoneId: `pool:${pool.id}` })}
              onDuplicatePiece={duplicatePiece} onSavePiece={savePiece}
              onPieceDown={(id, value, percent, e) => startPieceDrag({ kind: pool.kind, value: id, label: itemLabel(id), fromPool: pool.id, weight: value, percent }, e)} />
          </CanvasBlock>;
        });
}
