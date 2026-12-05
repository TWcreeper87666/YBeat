import { $t } from '../../i18n';
import React, { useRef, useState } from 'react';


import { useAutoEdit } from '../../engine/autoEditSettings';

import { editZones } from '../../engine/autoEditApply';
import { blockLocked, filledZone, zoneTemplate } from '../../engine/aeBlocks';
import { editZoneCells, useAeBoardEdit } from '../../engine/aeBoardEdit';

import { openMenu } from '../uiStore';

import { CommitNumber } from '../DragNumber';

import { type BlockToken } from './canvasShared';
import { Piece } from './Piece';
export const num = (value: number, commit: (v: number) => void, max = 100, disabled = false) =>
  <CommitNumber variant="text" value={Math.round(value)} min={0} max={max} step={1} decimals={0} suffix="%" disabled={disabled} onCommit={commit} />;

export function CommitRange({ value, commit, label }: { value: number; commit: (v: number) => void; label: string }) {
  const [draft, setDraft] = useState<{ base: number; preview: number } | null>(null);
  const latest = useRef<{ base: number; preview: number } | null>(null);
  const shown = draft?.base === value ? draft.preview : value;
  const finish = () => {
    const next = latest.current;
    latest.current = null;
    if (next?.base === value && Math.abs(next.preview - value) > 1e-6) commit(next.preview);
    setDraft(null);
  };
  return <input className="aeb-piece-range" style={{ '--pct': `${shown}%` } as React.CSSProperties} aria-label={label} type="range" min="0" max="100" step="1" value={shown}
    onChange={(e) => { const next = { base: value, preview: +e.target.value }; latest.current = next; setDraft(next); }}
    onPointerUp={finish} onKeyUp={finish} onBlur={finish} />;
}

export function withWildcardAuto(w: Record<string, number>, ensure = false): Record<string, number> {
  void ensure;
  return w;
}

export function weightsAtPercent(values: Record<string, number>, id: string, percent: number, ensureWildcard = false): Record<string, number> {
  const base = values;
  const fraction = Math.max(0, Math.min(1, percent / 100));
  if (fraction === 0) return withWildcardAuto({ ...base, [id]: 0 }, ensureWildcard);
  if (fraction === 1) return withWildcardAuto(Object.fromEntries(Object.keys(base).map((key) => [key, key === id ? 1 : 0])), ensureWildcard);
  const others = Object.keys(base).filter((key) => key !== id);
  if (!others.length) return withWildcardAuto({ ...base, [id]: 1 }, ensureWildcard);
  const next = { ...base };
  if (others.every((key) => !next[key])) others.forEach((key) => { next[key] = 1; });
  const otherTotal = others.reduce((sum, key) => sum + Math.max(0, next[key]), 0);
  next[id] = otherTotal * fraction / (1 - fraction);
  return withWildcardAuto(next, ensureWildcard);
}

export function WeightRows({ values, wildcard = false, names, change, remove, onPieceDown, dragId, dropIndex, kind, selectedPieceId, onSelectPiece, onDuplicatePiece, onSavePiece, canAddToAll = true, disabled = false, showContextMenu = true, onContextPiece }: {
  values: Record<string, number>; wildcard?: boolean; names: (id: string) => string;
  change: (next: Record<string, number>) => void; remove: (id: string) => void;
  onPieceDown: (id: string, value: number, percent: number, e: React.PointerEvent<HTMLElement>) => void;
  dragId: string | null; dropIndex: number | null;
  kind: 'tr' | 'speed' | 'pop';
  selectedPieceId?: string | null;
  onSelectPiece?: (token: BlockToken, additive?: boolean) => void;
  onDuplicatePiece?: (token: BlockToken) => void;
  onSavePiece?: (token: BlockToken) => void;
  canAddToAll?: boolean;
  disabled?: boolean;
  showContextMenu?: boolean;
  onContextPiece?: (id: string, e: React.MouseEvent<HTMLDivElement>) => void;
}) {
  const [draft, setDraft] = useState<{ base: Record<string, number>; w: Record<string, number> } | null>(null);
  const draftRef = useRef<{ base: Record<string, number>; w: Record<string, number> } | null>(null);
  const gestureBase = useRef(values);
  const shown = draft?.base === values ? draft.w : values;
  const rawEntries = Object.entries(shown);
  const entries: [string, number][] = rawEntries;
  const total = entries.reduce((sum, [, v]) => sum + Math.max(0, v), 0);
  const pctFor = (_id: string, v: number) => total ? v / total * 100 : 0;
  const effectiveDrop = dropIndex;
  const preview = (id: string, percent: number) => {
    const next = weightsAtPercent(gestureBase.current, id, percent, wildcard);
    const entry = { base: values, w: next }; draftRef.current = entry; setDraft(entry);
  };
  const finish = () => {
    const entry = draftRef.current;
    draftRef.current = null;
    if (entry?.base === values && entry.w !== values) change(entry.w);
    setDraft(null);
  };
  return <div className="aeb-canvas-weights">
    {entries.map(([id, v], i) => {
      const pct = pctFor(id, v);
      return <React.Fragment key={id}>
        {effectiveDrop === i && <div className="aeb-drop-line" />}
        <Piece kind={kind} value={id} label={names(id)} className={`aeb-canvas-weight ${dragId === id ? 'dragging' : ''} ${selectedPieceId === id ? 'selected' : ''}`}
          data-piece-id={id}
          onClick={(e) => { e.stopPropagation(); onSelectPiece?.({ kind, value: id, label: names(id), weight: v, percent: pct }, e.ctrlKey || e.metaKey || e.shiftKey); }}
          onPointerDown={(e) => onPieceDown(id, v, pct, e)}
          onContextMenu={onContextPiece ? (e) => onContextPiece(id, e) : showContextMenu ? (e: React.MouseEvent<HTMLDivElement>) => {
            e.preventDefault(); e.stopPropagation();
            const token: BlockToken = { kind, value: id, label: names(id), weight: v, percent: pct };
            onSelectPiece?.(token);
            openMenu(e.clientX, e.clientY, [
              { label: $t('再製'), shortcut: 'Ctrl+D', action: () => onDuplicatePiece?.(token) },
              ...(onSavePiece ? [{ label: $t('放進背包'), action: () => onSavePiece(token) }] : []),
              ...(canAddToAll && kind !== 'pop' ? [{ label: $t('加到所有分段'), action: () => void editZoneCells(() => editZones((list) => list.map((z) => {
                const block = filledZone(z, zoneTemplate(useAutoEdit.getState()));
                const row = kind;
                if (blockLocked(z, row, useAeBoardEdit.getState().board?.locks)) return z;
                return row === 'tr' ? { ...z, tr: { ...block.tr, w: { ...block.tr.w, [id]: v } } }
                  : { ...z, speed: { ...block.speed, w: { ...block.speed.w, [id]: v } } };
              })), 'all') }] : []),
              { separator: true as const }, { label: $t('刪除'), shortcut: 'Del', danger: true, action: () => remove(id) },
            ]);
          } : undefined} onRemove={() => remove(id)} controls={<>
          <input className="aeb-piece-range" style={{ '--pct': `${pct}%` } as React.CSSProperties} aria-label={names(id)} type="range" min="0" max="100" step={1} value={pct} disabled={disabled}
            onPointerDown={() => { gestureBase.current = shown; }}
            onFocus={() => { gestureBase.current = shown; }}
            onChange={(e) => preview(id, +e.target.value)} onPointerUp={finish} onKeyUp={finish} onBlur={finish} />
          <CommitNumber variant="text" value={Math.round(pct)} min={0} max={100} step={1} decimals={0} suffix="%" disabled={disabled}
            onCommit={(n) => { const next = weightsAtPercent(shown, id, n, wildcard); change(next); draftRef.current = null; setDraft(null); }} />
        </>} />
      </React.Fragment>;
    })}
    {effectiveDrop === entries.length && <div className="aeb-drop-line" />}
  </div>;
}

