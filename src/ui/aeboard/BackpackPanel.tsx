import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { $t } from '../../i18n';
import { openMenu, promptDialog, useLayout } from '../uiStore';
import { LabelSplit } from '../tl/TimelineFrame';
import { CanvasBlock, CardHeader, BlockSlot, kindIcon, pieceLabel, type BlockKind } from './canvasShared';
import { Piece } from './Piece';
import { PieceControls } from './PieceControls';
import { JointChoiceField, JointChoiceSlot, JointPoolSelect } from './JointCard';
import { PoolBody } from './PoolCard';
import { ZoneField, ZoneFxPiece } from './ZoneCard';
import { openBlockPicker } from './blockPicker';
import { WeightRows } from './WeightRows';
import { liftDraggedCard } from '../dragActual';
import { canvasZoom, onCanvasZoom } from './canvasZoom';
import { clearTrash, hoverTrash, overTrash } from './trash';
import { CutsControl, RateControl } from './ZoneSettingsControls';
import type { BlockToken, LooseBlock } from './canvasShared';
import { poolsOfKind, useAutoEdit, type AeBlockPool, type AeJointCard } from '../../engine/autoEditSettings';
import { useBackpack, type BackpackData, type BackpackItem } from './backpack';
import { backpackAccepts, backpackPiece, type BackpackPiece } from './backpack';
import { boardClipboardRef, copyFromBackpack } from './boardClipboard';
import { onScopeKey } from '../keyScope';
import { backpackDropAt, backpackDropRef, setBackpackDrop } from './fieldDrop';
import { uid } from '../../store';

type Selection = { itemId: string; piece?: BackpackPiece };
const selectionKey = (s: Selection) => s.piece ? `${s.itemId}:${s.piece.cardId ?? ''}:${s.piece.kind}:${s.piece.value}:${s.piece.index ?? ''}` : s.itemId;
type PreviewContext = { itemId: string; selected: Selection[]; select: (entry: Selection, additive: boolean) => void;
  drag: (ref: BackpackPiece, e: React.PointerEvent<HTMLElement>) => void; hint: typeof backpackDropRef.current };
const PreviewSelection = createContext<PreviewContext | null>(null);
const usePreview = () => useContext(PreviewSelection)!;
const pieceRef = (itemId: string, kind: BlockKind, value: string, cardId?: string, index?: number): BackpackPiece =>
  ({ itemId, kind, value, cardId, index });
const isSelected = (selected: Selection[], ref: BackpackPiece) => selected.some((s) => s.piece && selectionKey(s) === selectionKey({ itemId: ref.itemId, piece: ref }));
function pieceMenu(e: React.MouseEvent, ref: BackpackPiece, select: PreviewContext['select']) {
  e.preventDefault(); e.stopPropagation(); select({ itemId: ref.itemId, piece: ref }, false);
  openMenu(e.clientX, e.clientY, [
    { label: $t('再製'), shortcut: 'Ctrl+D', action: () => { const item = useBackpack.getState().items.find((x) => x.id === ref.itemId); const piece = item && backpackPiece(item, ref, pieceLabel); if (piece) useBackpack.getState().add(piece.label, { kind: 'piece', piece }); } },
    { label: $t('刪除'), shortcut: 'Del', danger: true, action: () => useBackpack.getState().removePiece(ref) },
  ]);
}

const category = (item: BackpackItem) => item.data.kind === 'pools' ? '集合'
  : item.data.kind === 'jointCards' ? '段落進場'
  : item.data.kind === 'zone' ? '分段設定'
  : item.data.kind === 'multi' ? '一組' : '積木';

function PreviewPiece({ kind, value, block, change, remove, cardId, index }: { kind: BlockKind; value: string; block?: BlockToken | LooseBlock; change?: (next: BlockToken | LooseBlock) => void; remove?: () => void; cardId?: string; index?: number }) {
  const ctx = usePreview(); const ref = pieceRef(ctx.itemId, kind, value, cardId, index);
  return <Piece kind={kind} value={value} label={pieceLabel(kind, value)}
    className={`aeb-loose-block ${kind} ${isSelected(ctx.selected, ref) ? 'selected' : ''}`}
    onClick={(e) => { e.stopPropagation(); ctx.select({ itemId: ctx.itemId, piece: ref }, e.ctrlKey || e.metaKey || e.shiftKey); }}
    onPointerDown={(e) => ctx.drag(ref, e)} onContextMenu={(e) => pieceMenu(e, ref, ctx.select)} controls={block && change
      ? <PieceControls block={{ id: 'backpack', x: 0, y: 0, ...block } as LooseBlock} change={(next) => change(next)} /> : null}
    onRemove={remove ?? (() => useBackpack.getState().removePiece(ref))} />;
}

function PoolPreview({ pool, name, change }: { pool: AeBlockPool; name: string; change: (next: AeBlockPool) => void }) {
  const ctx = usePreview(); const hint = ctx.hint?.itemId === ctx.itemId && ctx.hint.cardId === pool.id && ctx.hint.kind === pool.kind ? ctx.hint : null;
  return <CanvasBlock className={`aeb-settings-card aeb-pool-card ${pool.kind}`} style={{}} bubbleEvents>
    <CardHeader variant="pool" name={<>{kindIcon(pool.kind, 13)}<strong>{name}</strong></>}><span className="spacer" />
      <button className="aeb-card-icon" title={$t('新增')} onClick={(e) => { e.stopPropagation();
        openBlockPicker(pool.kind, (id) => change({ ...pool, w: { ...pool.w, [id]: 1 } }), e.currentTarget, Object.keys(pool.w));
      }}><Plus size={13} /></button></CardHeader>
    <PoolBody pool={pool} change={(w) => change({ ...pool, w })} backpackSlot={{ itemId: ctx.itemId, index: hint?.index ?? null }}
        selectedPieceId={Object.keys(pool.w).find((id) => isSelected(ctx.selected, pieceRef(ctx.itemId, pool.kind, id, pool.id)))}
        onSelectPiece={(token, additive) => ctx.select({ itemId: ctx.itemId, piece: pieceRef(ctx.itemId, pool.kind, token.value, pool.id) }, !!additive)}
        onContextPiece={(id, e) => pieceMenu(e, pieceRef(ctx.itemId, pool.kind, id, pool.id), ctx.select)}
        onDuplicatePiece={(token) => useBackpack.getState().add(token.label, { kind: 'piece', piece: token })}
        onPieceDown={(id, _value, _percent, e) => ctx.drag(pieceRef(ctx.itemId, pool.kind, id, pool.id), e)} />
  </CanvasBlock>;
}

function JointPreview({ card, name, change }: { card: AeJointCard; name: string; change: (next: AeJointCard) => void }) {
  const ctx = usePreview();
  const poolSelect = (kind: 'pop' | 'speed') => {
    const st = useAutoEdit.getState();
    const pools = poolsOfKind(st, kind);
    const key = kind === 'pop' ? 'popPoolId' : 'speedPoolId';
    return <JointPoolSelect pools={pools} defaultId={st.defaultPools?.[kind]} value={card[key]}
      onChange={(id) => change({ ...card, [key]: id })} />;
  };
  return <CanvasBlock className="aeb-canvas-card aeb-canvas-joint" style={{}} bubbleEvents>
    <CardHeader variant="joint" name={<strong>{name}</strong>} />
    <div className="aeb-card-fields aeb-joint-body">{(['pop', 'speed'] as const).map((kind) => <JointChoiceField key={kind} kind={kind}
      poolSelect={poolSelect(kind)}
      onPick={(e) => { e.stopPropagation(); openBlockPicker(kind, (id) => change({ ...card, [kind]: { [id]: 1 } }),
        e.currentTarget, [], Object.keys(card[kind])[0]); }}
      slot={(() => {
          const value = Object.keys(card[kind])[0];
          const ref = pieceRef(ctx.itemId, kind, value ?? '', card.id);
          return <JointChoiceSlot kind={kind} cardId={card.id} id={value} label={value ? pieceLabel(kind, value) : ''}
            selected={isSelected(ctx.selected, ref)} drop={ctx.hint?.itemId === ctx.itemId && ctx.hint.cardId === card.id && ctx.hint.kind === kind ? 'over' : null}
            dataAttrs={{ 'data-backpack-item': ctx.itemId, 'data-backpack-card': card.id }}
            onSelect={(e) => { e.stopPropagation(); ctx.select({ itemId: ctx.itemId, piece: ref }, e.ctrlKey || e.metaKey || e.shiftKey); }}
            onPointerDown={(e) => ctx.drag(ref, e)} onContextMenu={(e) => pieceMenu(e, ref, ctx.select)}
            onRemove={() => change({ ...card, [kind]: {} })} />;
        })()} />)}</div>
  </CanvasBlock>;
}

type ZoneSettings = Extract<BackpackData, { kind: 'zone' }>['zone'];
function ZonePreview({ zone, name, change }: { zone: ZoneSettings; name: string; change: (next: ZoneSettings) => void }) {
  const ctx = usePreview();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const toggle = (row: string) => setCollapsed((old) => ({ ...old, [row]: !old[row] }));
  const rows = (kind: 'tr' | 'speed') => <WeightRows values={zone[kind].w} names={(id) => pieceLabel(kind, id)} kind={kind} wildcard={kind === 'tr'}
    change={(w) => change({ ...zone, [kind]: { ...zone[kind], w } })}
    remove={(id) => { const w = { ...zone[kind].w }; delete w[id]; change({ ...zone, [kind]: { ...zone[kind], w } }); }}
    dragId={null} dropIndex={ctx.hint?.itemId === ctx.itemId && ctx.hint.kind === kind ? ctx.hint.index : null}
    onPieceDown={(id, _value, _percent, e) => ctx.drag(pieceRef(ctx.itemId, kind, id), e)} canAddToAll={false}
    selectedPieceId={Object.keys(zone[kind].w).find((id) => isSelected(ctx.selected, pieceRef(ctx.itemId, kind, id)))}
    onSelectPiece={(token, additive) => ctx.select({ itemId: ctx.itemId, piece: pieceRef(ctx.itemId, kind, token.value) }, !!additive)}
    onContextPiece={(id, e) => pieceMenu(e, pieceRef(ctx.itemId, kind, id), ctx.select)}
    onDuplicatePiece={(token) => useBackpack.getState().add(token.label, { kind: 'piece', piece: token })} />;
  return <CanvasBlock className="aeb-canvas-card" style={{}} bubbleEvents>
    <CardHeader variant="zone" name={<strong>{name}</strong>} />
    <div className="aeb-card-fields">
      <ZoneField row="cuts" label="切點" collapsed={!!collapsed.cuts} onToggle={() => toggle('cuts')}
        summary={zone.cuts.mode === 'beats' ? `${zone.cuts.beats ?? 2} ${$t('拍')}` : $t(zone.cuts.mode === 'energy' ? '能量' : '鼓點')}>
        <CutsControl cuts={zone.cuts} change={(cuts) => change({ ...zone, cuts })} />
      </ZoneField>
      {(['tr', 'speed'] as const).map((kind) => <ZoneField key={kind} row={kind} label={kind === 'tr' ? '轉場' : '變速'}
        collapsed={!!collapsed[kind]} onToggle={() => toggle(kind)}
        summary={`${Object.keys(zone[kind].w).length} · ${Math.round(zone[kind].rate * 100)}%`}
        actions={<button title={$t('新增')} onClick={(e) => { e.stopPropagation(); openBlockPicker(kind,
            (id) => change({ ...zone, [kind]: { ...zone[kind], w: { ...zone[kind].w, [id]: 1 } } }),
            e.currentTarget, Object.keys(zone[kind].w)); }}><Plus size={13} /></button>}>
        {kind === 'tr'
          ? <RateControl kind="tr" value={zone.tr} change={(tr) => change({ ...zone, tr })} />
          : <RateControl kind="speed" value={zone.speed} change={(speed) => change({ ...zone, speed })} />}
        <BlockSlot kind={kind} empty={Object.keys(zone[kind].w).length === 0}
          drop={ctx.hint?.itemId === ctx.itemId && ctx.hint.kind === kind ? 'over' : null}
          dataAttrs={{ 'data-backpack-item': ctx.itemId }}>{rows(kind)}</BlockSlot>
      </ZoneField>)}
      <ZoneField row="fx" label="特效" summary={String(zone.fx.length)} collapsed={!!collapsed.fx} onToggle={() => toggle('fx')}
        actions={<button title={$t('新增')} onClick={(e) => { e.stopPropagation(); openBlockPicker('fx',
          (id) => change({ ...zone, fx: [...zone.fx, { moduleId: id, when: 'cut', chance: 1 }] }),
          e.currentTarget, zone.fx.map((fx) => fx.moduleId)); }}><Plus size={13} /></button>}>
        <BlockSlot kind="fx" empty={zone.fx.length === 0} drop={ctx.hint?.itemId === ctx.itemId && ctx.hint.kind === 'fx' ? 'over' : null}
          dataAttrs={{ 'data-backpack-item': ctx.itemId }}><div className="aeb-canvas-fx">{zone.fx.map((fx, i) => <React.Fragment key={`${fx.moduleId}:${i}`}>
          {ctx.hint?.itemId === ctx.itemId && ctx.hint.kind === 'fx' && ctx.hint.index === i && <div className="aeb-drop-line" />}
          <ZoneFxPiece fx={fx} label={pieceLabel('fx', fx.moduleId)}
            selected={isSelected(ctx.selected, pieceRef(ctx.itemId, 'fx', fx.moduleId, undefined, i))}
            onSelect={(e) => { e.stopPropagation(); ctx.select({ itemId: ctx.itemId, piece: pieceRef(ctx.itemId, 'fx', fx.moduleId, undefined, i) }, e.ctrlKey || e.metaKey || e.shiftKey); }}
            onPointerDown={(e) => ctx.drag(pieceRef(ctx.itemId, 'fx', fx.moduleId, undefined, i), e)}
            onContextMenu={(e) => pieceMenu(e, pieceRef(ctx.itemId, 'fx', fx.moduleId, undefined, i), ctx.select)}
            onChange={(next) => change({ ...zone, fx: zone.fx.map((old, j) => j === i ? next : old) })}
            onRemove={() => change({ ...zone, fx: zone.fx.filter((_, j) => j !== i) })} /></React.Fragment>)}
          {ctx.hint?.itemId === ctx.itemId && ctx.hint.kind === 'fx' && ctx.hint.index === zone.fx.length && <div className="aeb-drop-line" />}</div></BlockSlot>
      </ZoneField>
    </div>
  </CanvasBlock>;
}

function BackpackPreview({ item }: { item: BackpackItem }) {
  const data = item.data;
  const update = (change: (data: BackpackData) => BackpackData) => useBackpack.getState().update(item.id, change);
  if (data.kind === 'piece') return <PreviewPiece kind={data.piece.kind} value={data.piece.value}
    block={data.piece} change={(next) => update((old) => {
      if (old.kind !== 'piece') return old;
      const { id: _id, x: _x, y: _y, ...piece } = next as LooseBlock;
      return { ...old, piece: piece as BlockToken };
    })} />;
  if (data.kind === 'loose') return <div className="aeb-backpack-stack">{data.items.map((b) =>
    <PreviewPiece key={b.id} kind={b.kind} value={b.value} block={b} cardId={b.id}
      change={(next) => update((old) => old.kind === 'loose' ? { ...old, items: old.items.map((x) => x.id === b.id ? next as LooseBlock : x) } : old)} />)}</div>;
  if (data.kind === 'pools') return <div className="aeb-backpack-stack">{data.items.map((pool) =>
    <PoolPreview key={pool.id} pool={pool} name={data.items.length === 1 ? item.name : pool.name}
      change={(next) => update((old) => old.kind === 'pools' ? { ...old, items: old.items.map((x) => x.id === pool.id ? next : x) } : old)} />)}</div>;
  if (data.kind === 'jointCards') return <div className="aeb-backpack-stack">{data.items.map((card) =>
    <JointPreview key={card.id} card={card} name={data.items.length === 1 ? item.name : card.name || $t('段落進場')}
      change={(next) => update((old) => old.kind === 'jointCards' ? { ...old, items: old.items.map((x) => x.id === card.id ? next : x) } : old)} />)}</div>;
  if (data.kind === 'zone') return <ZonePreview name={item.name} zone={data.zone}
    change={(zone) => update((old) => old.kind === 'zone' ? { ...old, zone } : old)} />;
  return <CanvasBlock className="aeb-canvas-card" style={{}} bubbleEvents>
    <CardHeader variant="group" name={<strong>{item.name}</strong>} />
    <div className="aeb-card-fields aeb-backpack-stack">
    {data.pools?.map((pool) => <PoolPreview key={pool.id} pool={pool} name={pool.name}
      change={(next) => update((old) => old.kind === 'multi' ? { ...old, pools: old.pools?.map((x) => x.id === pool.id ? next : x) } : old)} />)}
    {data.jointCards?.map((card) => <JointPreview key={card.id} card={card} name={card.name || $t('段落進場')}
      change={(next) => update((old) => old.kind === 'multi' ? { ...old, jointCards: old.jointCards?.map((x) => x.id === card.id ? next : x) } : old)} />)}
    {data.loose?.map((b) => <PreviewPiece key={b.id} kind={b.kind} value={b.value} block={b} cardId={b.id}
      change={(next) => update((old) => old.kind === 'multi' ? { ...old, loose: old.loose?.map((x) => x.id === b.id ? next as LooseBlock : x) } : old)} />)}
    </div>
  </CanvasBlock>;
}

/** 抓住的點離左上角多遠（背包沒有縮放 = 畫布座標），放下時對齊用；base = 離開畫布時的大小 */
function grabOf(el: HTMLElement, x: number, y: number) {
  const r = el.getBoundingClientRect();
  return { base: 1, grab: { x: x - r.left, y: y - r.top } };
}
/** 分段設定只能套到畫布上既有的分段：拖曳中標出指標下的分段卡片 */
let zoneTarget: HTMLElement | null = null;
function hoverZone(x: number, y: number) {
  const card = document.elementsFromPoint(x, y).map((el) => el.closest<HTMLElement>('.aeb-canvas-viewport [data-node^="zone:"]')).find(Boolean) ?? null;
  if (card === zoneTarget) return;
  zoneTarget?.classList.remove('drop-target');
  zoneTarget = card;
  zoneTarget?.classList.add('drop-target');
}
const overCanvas = (x: number, y: number) => {
  const canvas = document.querySelector<HTMLElement>('.aeb-canvas-viewport');
  return !!canvas && document.elementsFromPoint(x, y).some((el) => el === canvas || canvas.contains(el));
};

function dragBackpackItem(item: BackpackItem, e: React.PointerEvent<HTMLDivElement>) {
  if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, select, textarea, .dragnum')) return;
  const source = e.currentTarget;
  const x0 = e.clientX, y0 = e.clientY;
  const { base, grab } = grabOf(source, x0, y0);
  let lifted: ReturnType<typeof liftDraggedCard> = null;
  let over = false;
  const offZoom = onCanvasZoom(() => lifted?.setScale(over ? canvasZoom() : base));
  const move = (ev: PointerEvent) => {
    if (!lifted) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      lifted = liftDraggedCard(source, x0, y0, false);
    }
    over = overCanvas(ev.clientX, ev.clientY);
    lifted?.setScale(over ? canvasZoom() : base);
    lifted?.move(ev.clientX, ev.clientY);
    hoverTrash(ev.clientX, ev.clientY);
    if (item.data.kind === 'zone') hoverZone(ev.clientX, ev.clientY);
  };
  const end = (ev: PointerEvent) => {
    offZoom();
    clearTrash();
    if (item.data.kind === 'zone') hoverZone(-1, -1);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    if (lifted && ev.type === 'pointerup' && overTrash(ev.clientX, ev.clientY)) useBackpack.getState().remove(item.id);
    else if (lifted && ev.type === 'pointerup') window.dispatchEvent(new CustomEvent('aeb-backpack-item-drop',
      { detail: { id: item.id, x: ev.clientX, y: ev.clientY, grab, target: document.elementFromPoint(ev.clientX, ev.clientY) } }));
    lifted?.restore();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

export function BackpackPanel() {
  const items = useBackpack((s) => s.items);
  const [selected, setSelected] = useState<Selection[]>([]);
  const selectedRef = useRef(selected); selectedRef.current = selected;
  const [hint, setHint] = useState(backpackDropRef.current);
  useEffect(() => { backpackDropRef.notify = () => setHint(backpackDropRef.current); return () => { backpackDropRef.notify = null; }; }, []);
  useEffect(() => { const clear = () => setSelected([]); window.addEventListener('aeb-canvas-selected', clear); return () => window.removeEventListener('aeb-canvas-selected', clear); }, []);
  const selectEntry = (entry: Selection, additive: boolean) => {
    window.dispatchEvent(new Event('aeb-backpack-selected'));
    setSelected((prev) => { const key = selectionKey(entry); return additive
      ? prev.some((s) => selectionKey(s) === key) ? prev.filter((s) => selectionKey(s) !== key) : [...prev, entry] : [entry]; });
  };
  const copySelection = () => {
    const entries = selectedRef.current;
    if (entries.length > 1) {
      const pools: AeBlockPool[] = [], jointCards: AeJointCard[] = [], loose: LooseBlock[] = [];
      for (const entry of entries) {
        const item = useBackpack.getState().items.find((x) => x.id === entry.itemId);
        if (!item) continue;
        const data = item.data, piece = entry.piece && backpackPiece(item, entry.piece, pieceLabel);
        if (piece) loose.push({ id: uid(), kind: piece.kind, value: piece.value, label: piece.label, x: 0, y: 0, weight: piece.weight, percent: piece.percent, fx: piece.fx });
        else if (data.kind === 'pools') pools.push(...structuredClone(data.items));
        else if (data.kind === 'jointCards') jointCards.push(...structuredClone(data.items));
        else if (data.kind === 'loose') loose.push(...structuredClone(data.items));
        else if (data.kind === 'multi') { pools.push(...structuredClone(data.pools ?? [])); jointCards.push(...structuredClone(data.jointCards ?? [])); loose.push(...structuredClone(data.loose ?? [])); }
      }
      if (pools.length || jointCards.length || loose.length) copyFromBackpack({ kind: 'multi', pools, jointCards, loose, points: {} });
      return;
    }
    if (!entries.length) return;
    const entry = entries[0], item = useBackpack.getState().items.find((x) => x.id === entry.itemId);
    if (!item) return;
    const piece = entry.piece && backpackPiece(item, entry.piece, pieceLabel);
    copyFromBackpack(piece ? { kind: 'piece', piece: structuredClone(piece) } : structuredClone(item.data));
  };
  const duplicateSelection = () => {
    for (const entry of selectedRef.current) {
      const item = useBackpack.getState().items.find((x) => x.id === entry.itemId);
      if (!item) continue;
      const piece = entry.piece && backpackPiece(item, entry.piece, pieceLabel);
      if (piece) useBackpack.getState().add(piece.label, { kind: 'piece', piece });
      else useBackpack.getState().duplicate(item.id);
    }
  };
  const deleteSelection = () => {
    for (const entry of selectedRef.current) entry.piece
      ? useBackpack.getState().removePiece(entry.piece) : useBackpack.getState().remove(entry.itemId);
    setSelected([]);
  };
  const pasteSelection = () => {
    const clip = boardClipboardRef.current;
    if (!clip) return;
    const entry = selectedRef.current.length === 1 ? selectedRef.current[0] : null;
    const item = entry && useBackpack.getState().items.find((x) => x.id === entry.itemId);
    const cardId = entry?.piece?.cardId ?? (item?.data.kind === 'pools' && item.data.items.length === 1 ? item.data.items[0].id
      : item?.data.kind === 'jointCards' && item.data.items.length === 1 ? item.data.items[0].id : undefined);
    if (clip.kind === 'piece' && item && backpackAccepts(item, clip.piece.kind, cardId))
      useBackpack.getState().insertPiece(item.id, clip.piece, cardId);
    else useBackpack.getState().add(clip.kind === 'piece' ? clip.piece.label : item?.name ?? $t('背包'), clip);
  };
  const keyHandler = useRef<(e: KeyboardEvent) => boolean>(() => false);
  keyHandler.current = (e) => {
    if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return false;
    const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
    if (mod && key === 'c') { e.preventDefault(); copySelection(); return true; }
    if (mod && key === 'v') { e.preventDefault(); pasteSelection(); return true; }
    if (mod && key === 'd') { e.preventDefault(); duplicateSelection(); return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); return true; }
    return false;
  };
  useEffect(() => onScopeKey('aeb-backpack', (e) => keyHandler.current(e)), []);
  const dragPiece = (ref: BackpackPiece, e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, select, textarea, .dragnum')) return;
    e.stopPropagation();
    const source = e.currentTarget, x0 = e.clientX, y0 = e.clientY;
    const sourceSlot = source.closest<HTMLElement>('.aeb-block-slot[data-backpack-item]');
    const sourceIndex = sourceSlot ? Array.from(sourceSlot.querySelectorAll('.aeb-piece[data-piece-id]')).indexOf(source) : -1;
    const item = useBackpack.getState().items.find((x) => x.id === ref.itemId);
    const piece = item && backpackPiece(item, ref, pieceLabel);
    if (!piece) return;
    const { base, grab } = grabOf(source, x0, y0);
    let lifted: ReturnType<typeof liftDraggedCard> = null;
    let over = false;
    const offZoom = onCanvasZoom(() => lifted?.setScale(over ? canvasZoom() : base));
    const move = (ev: PointerEvent) => {
      if (!lifted && Math.hypot(ev.clientX - x0, ev.clientY - y0) >= 4) lifted = liftDraggedCard(source, x0, y0, false);
      over = overCanvas(ev.clientX, ev.clientY);
      lifted?.setScale(over ? canvasZoom() : base);
      lifted?.move(ev.clientX, ev.clientY);
      if (lifted) { setBackpackDrop(backpackDropAt(piece, ev.clientX, ev.clientY)); hoverTrash(ev.clientX, ev.clientY); }
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      offZoom();
      setBackpackDrop(null);
      clearTrash();
      if (lifted && ev.type === 'pointerup') {
        const target = backpackDropAt(piece, ev.clientX, ev.clientY);
        if (overTrash(ev.clientX, ev.clientY)) useBackpack.getState().removePiece(ref);
        else if (target) {
          const sameSlot = target.itemId === ref.itemId && target.cardId === ref.cardId && target.kind === ref.kind;
          const index = sameSlot && sourceIndex >= 0 && target.index > sourceIndex ? target.index - 1 : target.index;
          useBackpack.getState().removePiece(ref);
          useBackpack.getState().insertPiece(target.itemId, piece, target.cardId, index);
        } else if (document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.aeb-canvas-viewport'))
          window.dispatchEvent(new CustomEvent('aeb-backpack-piece-drop', { detail: { piece, x: ev.clientX, y: ev.clientY, grab, target: document.elementFromPoint(ev.clientX, ev.clientY) } }));
        else if (document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.aeb-backpack')) {
          useBackpack.getState().removePiece(ref);
          useBackpack.getState().add(piece.label, { kind: 'piece', piece });
        }
      }
      lifted?.restore();
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  };
  const width = useLayout((s) => s.aebBackpackPx);
  const asideRef = useRef<HTMLElement>(null);
  const [filter, setFilter] = useState('全部');
  const tabs = ['全部', '集合', '段落進場', '積木', '分段設定', '一組'];
  return <aside ref={asideRef} className="aeb-backpack lib" style={{ width }} data-key-scope="aeb-backpack" tabIndex={0}>
    <LabelSplit className="aeb-backpack-split" width={width} min={180} max={480}
      onChange={(px) => { if (asideRef.current) asideRef.current.style.width = `${px}px`; }}
      onCommit={(aebBackpackPx) => useLayout.getState().set({ aebBackpackPx })}
      right={() => document.querySelector('.aeb-canvas-workspace')!.getBoundingClientRect().right} />
    <div className="lib-bar">{$t('背包')}</div>
    <div className="lib-filter">{tabs.map((tab) => <button key={tab} className={filter === tab ? 'on' : ''} onClick={() => setFilter(tab)}>{$t(tab)}</button>)}</div>
    <div className="lib-body">{items.filter((item) => filter === '全部' || category(item) === filter).map((item) =>
      <PreviewSelection.Provider key={item.id} value={{ itemId: item.id, selected, select: selectEntry, drag: dragPiece, hint }}>
      <div className={`aeb-backpack-item ${selected.some((s) => s.itemId === item.id && !s.piece) ? 'selected' : ''}`}
        onClick={(e) => selectEntry({ itemId: item.id }, e.ctrlKey || e.metaKey || e.shiftKey)}
        onPointerDown={(e) => dragBackpackItem(item, e)}
        onContextMenu={(e) => { e.preventDefault(); selectEntry({ itemId: item.id }, false); openMenu(e.clientX, e.clientY, [
        { label: $t('重新命名'), action: async () => { const name = await promptDialog({ title: $t('重新命名'), value: item.name }); if (name) useBackpack.getState().rename(item.id, name); } },
        { label: $t('再製'), shortcut: 'Ctrl+D', action: () => useBackpack.getState().duplicate(item.id) },
        { label: $t('刪除'), shortcut: 'Del', danger: true, action: () => useBackpack.getState().remove(item.id) },
      ]); }}>
        <BackpackPreview item={item} />
      </div></PreviewSelection.Provider>)}</div>
  </aside>;
}
