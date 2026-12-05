import { useDrag } from '../uiStore';
import type { DropHint } from './canvasShared';
import { $t } from '../../i18n';
import React from 'react';

import { GripVertical, Plus, X } from 'lucide-react';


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
  return <div className={`aeb-block-slot ${kind} ${count === 0 ? 'empty' : ''} ${hint ? (hint.locked ? 'drop-locked' : 'drop-over') : ''}`}
    data-slot-kind={kind} data-ae-zone={poolId} data-ae-pool="1">
    {count === 0 && <div className="aeb-block-slot-empty">{$t('拖曳項目至此')}</div>}
    {children(hint)}
  </div>;
}

import { CanvasBlock, ResizeHandles, kindIcon, pieceLabel, CANVAS_SIZE_LIMITS, type BlockToken, type PieceDrag, type SelectedPiece, type MoveBlock, type StartResize } from './canvasShared';
import { WeightRows } from './WeightRows';
import { openBlockPicker } from './blockPicker';

export function PoolCards({ stPools, poolBox, defaultPoolIdFor, pieceDrag, selectedPiece, selectedNodes, selectNode, focusCanvas,
  setRenamingPool, setDefaultPool, removePool, resizeNode, moveBlock, renamingPool, renamePool, setSelectedPiece,
  copyPiece, updatePoolWeights, startPieceDrag }: {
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
  copyPiece: (token: BlockToken) => void; updatePoolWeights: (id: string, w: Record<string, number>) => void;
  startPieceDrag: (token: BlockToken, e: React.PointerEvent<HTMLElement>) => void;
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
          const count = Object.keys(pool.w).length;
          return <CanvasBlock key={pool.id} className={`aeb-settings-card aeb-pool-card ${pool.kind} ${isDefault ? 'is-default' : ''} ${box.height ? 'is-sized' : ''}`}
            dataAttrs={{ 'data-pool-id': pool.id, 'data-node': `pool:${pool.id}` }}
            style={{ left: box.left, top: box.top, width: box.width, minHeight: CANVAS_SIZE_LIMITS.pool.minH, ...(box.height ? { height: box.height } : {}) }}
            selected={selectedNodes.includes(`pool:${pool.id}`)}
            onSelect={(add) => selectNode(`pool:${pool.id}`, add)}
            onFocusCanvas={focusCanvas}
            onContextMenu={(e) => openMenu(e.clientX, e.clientY, [
              { label: $t('重新命名'), action: () => setRenamingPool(pool.id) },
              { label: $t('設為預設'), disabled: isDefault, action: () => setDefaultPool(pool.kind, pool.id) },
              { separator: true },
              { label: $t('刪除'), shortcut: 'Del', danger: true, action: () => removePool(pool.id) },
            ])}
            resize={<ResizeHandles onStart={(dir, e) => resizeNode(box.key, dir, box.width, e)} />}>
            <header className="aeb-settings-title" title={$t('拖曳移動')} onPointerDown={(e) => { moveBlock(box.key, e); focusCanvas(); }}>
              <GripVertical size={13} />{kindIcon(pool.kind, 13)}
              {renamingPool === pool.id ? <input className="text-input aeb-footage-rename" autoFocus defaultValue={pool.name}
                onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') setRenamingPool(null); }}
                onBlur={(e) => { renamePool(pool.id, e.currentTarget.value); setRenamingPool(null); }} />
                : <strong onDoubleClick={(e) => { e.stopPropagation(); setRenamingPool(pool.id); }}>{pool.name}</strong>}
              {isDefault && <span className="aeb-media-default-badge">{$t('預設')}</span>}
              <span className="spacer" />
              <button className="aeb-card-icon" title={$t('新增')} onClick={openPoolAdd}><Plus size={13} /></button>
              <button className="aeb-card-icon" title={$t('刪除')} onClick={(e) => { e.stopPropagation(); removePool(pool.id); }}><X size={13} /></button>
            </header>
            <div className="aeb-pool-body">
              <PoolDropSlot poolId={pool.id} kind={pool.kind} count={count} dragHint={hint}>
                {(dropHint) => <>
                <WeightRows values={pool.w} wildcard={false} names={itemLabel} kind={pool.kind}
                  canAddToAll={false}
                  selectedPieceId={isSelPiece}
                  onSelectPiece={(token) => setSelectedPiece({ ...token, zoneId: `pool:${pool.id}` })}
                  onCopyPiece={copyPiece}
                  change={(w) => updatePoolWeights(pool.id, w)}
                  remove={(id) => { const w = { ...pool.w }; delete w[id]; updatePoolWeights(pool.id, w); }}
                  dragId={dragId} dropIndex={dropHint && !dropHint.locked ? dropHint.index : null}
                  onPieceDown={(id, value, percent, e) => startPieceDrag({ kind: pool.kind, value: id, label: itemLabel(id), fromPool: pool.id, weight: value, percent }, e)} />
                </>}
              </PoolDropSlot>
            </div>
          </CanvasBlock>;
        });
}
