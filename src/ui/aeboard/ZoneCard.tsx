import { $t } from '../../i18n';
import { useShallow } from 'zustand/react/shallow';
import React, { useRef, useState } from 'react';

import { ChevronDown, ChevronRight, Dices, Lock, MoreHorizontal, Plus, Unlock } from 'lucide-react';

import { displayName } from '../../i18n';
import { useStore } from '../../store';

import { useAutoEdit, saveZoneStyle, poolsOfKind, poolWeights, type AeZone } from '../../engine/autoEditSettings';

import { currentZones, editZones, songSource, zoneBeat } from '../../engine/autoEditApply';
import { applyTemplate, blockLocked, deleteZone, filledZone, rerollZone, zoneTemplate, type BlockRow } from '../../engine/aeBlocks';
import { connectBoardZones, editZoneCells, useAeBoardEdit } from '../../engine/aeBoardEdit';

import { openMenu } from '../uiStore';


import { useDrag } from '../uiStore';
import { openBlockPicker } from './blockPicker';
import { Piece } from './Piece';

import { CanvasBlock, CardHeader, CanvasField, BlockSlot, ResizeHandles, useFieldMins, pieceLabel, ZONE_TOP, CANVAS_SIZE_LIMITS, type BlockKind, type BlockToken, type DropHint, type PieceDrag, type Point, type MoveBlock, type StartResize, type SelectedPiece } from './canvasShared';
import { WeightRows, num } from './WeightRows';
import { boardClipboardRef, copyZoneSection, isZoneSection, pasteZoneSection } from './boardClipboard';
import { clock } from './canvasShared';
import { CutsControl, RateControl } from './ZoneSettingsControls';
export function ZoneFxPiece({ fx, label, selected, dragging, onSelect, onPointerDown, onContextMenu, onRemove, onChange, disabled = false, zoneId }: {
  fx: AeZone['fx'][number]; label: string; selected?: boolean; dragging?: boolean;
  onSelect?: React.MouseEventHandler<HTMLDivElement>; onPointerDown?: React.PointerEventHandler<HTMLDivElement>;
  onContextMenu?: React.MouseEventHandler<HTMLDivElement>; onRemove: () => void;
  onChange: (fx: AeZone['fx'][number]) => void; disabled?: boolean; zoneId?: string;
}) {
  return <Piece kind="fx" value={fx.moduleId} label={label} className={`${dragging ? 'dragging' : ''} ${selected ? 'selected' : ''}`}
    data-ae-zone={zoneId} data-ae-row={zoneId ? `fx:${fx.moduleId}` : undefined}
    onClick={onSelect} onPointerDown={onPointerDown} onContextMenu={onContextMenu} onRemove={onRemove} controls={<>
      <select className="select" value={fx.when} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
        onChange={(e) => onChange({ ...fx, when: e.target.value as typeof fx.when })}>
        {['beat', 'cut', 'accent', 'drop', 'section'].map((v) => <option key={v} value={v}>{$t(v)}</option>)}</select>
      {num(fx.chance * 100, (v) => onChange({ ...fx, chance: v / 100 }), 100, disabled)}
    </>} />;
}
export function ZoneField({ row, label, summary, children, collapsed = false, className = '', dataAttrs, onSelect, onContextMenu, onToggle, actions }: {
  row: 'cuts' | 'shots' | BlockKind; label: string; summary?: string; children: React.ReactNode;
  collapsed?: boolean; className?: string; dataAttrs?: Record<string, string>;
  onSelect?: () => void; onContextMenu?: React.MouseEventHandler<HTMLElement>; onToggle?: () => void;
  actions?: React.ReactNode;
}) {
  return <CanvasField row={row} label={label} summary={summary} className={`${className} ${collapsed ? 'collapsed' : ''}`}
    dataAttrs={dataAttrs} onClick={onSelect} onContextMenu={onContextMenu}
    headerClick={(e) => { e.stopPropagation(); onSelect?.(); }}
    beforeIcon={onToggle && <button type="button" className="aeb-field-toggle" title={$t(collapsed ? '展開' : '收合')}
      onClick={(e) => { e.stopPropagation(); onToggle(); onSelect?.(); }}>
      {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}</button>}
    actions={actions}>{!collapsed && children}</CanvasField>;
}
export function ZoneCard({ zone, segments, index, left, width, height, startPieceDrag, pieceDrag, position, moveBlock, draggingNode, onResize, selectedPiece, onSelectPiece, onDuplicatePiece, onSavePiece, hoverTopPort, onStartTopLink, isMarqueeSelected, onFocusCanvas, onSelectNode, mediaSetOptions, defaultMediaSetId, onSave }: {
  zone: AeZone; segments: AeZone[]; index: number; left: number; width: number; height?: number;
  startPieceDrag: (token: BlockToken, e: React.PointerEvent<HTMLElement>) => void;
  pieceDrag: PieceDrag | null;
  position: (id: string) => Point; moveBlock: MoveBlock; draggingNode: string | null;
  onResize: StartResize;
  selectedPiece?: SelectedPiece | null;
  onSelectPiece?: (piece: SelectedPiece) => void;
  onDuplicatePiece?: (token: BlockToken) => void;
  onSavePiece?: (token: BlockToken) => void;
  hoverTopPort?: boolean;
  onStartTopLink?: (e: React.PointerEvent<HTMLElement>) => void;
  isMarqueeSelected?: boolean;
  onFocusCanvas?: () => void;
  onSelectNode?: (additive: boolean) => void;
  mediaSetOptions?: { id: string; name: string }[];
  defaultMediaSetId?: string;
  onSave: (id: string) => void;
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [renaming, setRenaming] = useState(false);
  const toggleField = (row: BlockRow) => setCollapsed((c) => ({ ...c, [row]: !c[row] }));
  const st = useAutoEdit(useShallow((s) => ({ params: s.params, rules: s.rules, trWeights: s.trWeights, peak: s.peak, speedVariants: s.speedVariants, speedIntensity: s.speedIntensity, speedEvery: s.speedEvery, speedsPer32: s.speedsPer32, recipe: s.recipe, myStyles: s.myStyles, pools: s.pools, defaultPools: s.defaultPools })));
  const { board, plan, view, selection, select } = useAeBoardEdit(useShallow((s) => ({ board: s.board, plan: s.plan, view: s.view, selection: s.selection, select: s.select })));
  const externalDrop = useDrag((state) => {
    const target = state.drag?.target;
    return target?.kind === 'aeCell' && target.zoneId === zone.id ? `${target.row.split(':')[0]}|${target.index ?? -1}` : '';
  });
  const [externalRow, externalIndexText] = externalDrop.split('|');
  const externalIndex = Number(externalIndexText);
  const source = view && songSource(useStore.getState(), view.song);
  const block = filledZone(zone, zoneTemplate(st));
  const b0 = source && view ? zoneBeat(zone.t0, source.beats, view.song.b) : 0;
  const b1 = source && view ? zoneBeat(zone.t1, source.beats, view.song.b) : 0;
  const selected = isMarqueeSelected || selection?.kind === 'column' && selection.zoneId === zone.id || selection?.kind === 'zone' && selection.id === zone.id;
  const locked = (row: BlockRow | 'all') => blockLocked(zone, row as BlockRow, board?.locks);
  const edit = (row: string, change: (z: AeZone) => AeZone) => {
    if (locked(row as BlockRow)) return;
    void editZoneCells(() => editZones((list) => list.map((z) => z.id === zone.id ? change(z) : z)), row);
  };
  const patch = (row: 'cuts' | 'tr' | 'speed' | 'fx', value: AeZone[typeof row]) => edit(row, (z) => ({ ...z, [row]: value }));
  const roll = (row: BlockRow | 'all', all = false) => void editZoneCells(() => editZones((list) => list.map((z) =>
    (all || z.id === zone.id || (row === 'shots' || row === 'all') && z.groupId === zone.id)
      ? z.groupId === zone.id && locked('shots') ? z
        : rerollZone(z, z.groupId === zone.id && row === 'all' ? 'shots' : row === 'joints' ? 'all' : row, board?.locks) : z)), row);
  const rollSegmentShots = (id: string) => { if (!locked('shots')) void editZoneCells(() => editZones((list) => list.map((z) =>
    z.id === id ? rerollZone(z, 'shots', board?.locks) : z)), 'shots'); };
  const lock = (row: BlockRow | 'all') => void editZoneCells(() => editZones((list) => list.map((z) => z.id !== zone.id ? z :
    { ...z, locks: z.locks?.includes(row) ? z.locks.filter((v) => v !== row) : [...(z.locks ?? []), row] })), row);

  const openAddMenu = (row: 'tr' | 'fx' | 'speed', e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (locked(row)) return;
    const add = (id: string) => {
      if (row === 'tr') patch('tr', { ...block.tr, w: { ...block.tr.w, [id]: 1 }, rate: Math.max(block.tr.rate, .25) });
      else if (row === 'speed') patch('speed', { ...block.speed, w: { ...block.speed.w, ...('*' in block.speed.w ? { '*': 0 } : {}), [id]: 1 }, rate: Math.max(block.speed.rate, .25) });
      else patch('fx', [...block.fx, { moduleId: id, when: 'cut', chance: 1 }]);
    };
    openBlockPicker(row, (id) => add(id), e.currentTarget,
      row === 'fx' ? block.fx.map((fx) => fx.moduleId) : Object.keys(block[row].w));
  };

  const dropFor = (row: BlockKind): DropHint | null =>
    locked(row as BlockRow) ? null : pieceDrag?.drop && pieceDrag.drop.zoneId === zone.id && pieceDrag.drop.kind === row ? pieceDrag.drop
      : externalRow === row ? { zoneId: zone.id, kind: row,
        index: externalIndex >= 0 ? externalIndex : row === 'fx' ? block.fx.length
          : row === 'tr' ? Object.keys(block.tr.w).length : Object.keys(block.speed.w).length,
        locked: row === 'pop' } : null;

  const field = (row: BlockRow, label: string, body: React.ReactNode, summary: string, addKind?: 'tr' | 'fx' | 'speed') => {
    const isFieldSelected = selection?.kind === 'cell' && selection.zoneId === zone.id && selection.row === row;
    const isCollapsed = !!collapsed[row];
    return <ZoneField row={row as BlockKind | 'cuts' | 'shots'} label={label} summary={summary} className={`${locked(row) ? 'locked' : ''} ${isFieldSelected ? 'selected' : ''} ${externalRow === row && dropFor(row as BlockKind) ? 'external-drop-over' : ''}`}
      collapsed={isCollapsed} dataAttrs={{ 'data-ae-zone': zone.id }} onSelect={() => select({ kind: 'cell', zoneId: zone.id, row })}
      onToggle={() => toggleField(row)}
      onContextMenu={(e) => { if (!isZoneSection(row)) return; e.preventDefault(); e.stopPropagation();
        select({ kind: 'cell', zoneId: zone.id, row });
        openMenu(e.clientX, e.clientY, [
          { label: $t('複製設定'), shortcut: 'Ctrl+C', action: () => copyZoneSection(zone, row) },
          { label: $t('貼上設定'), shortcut: 'Ctrl+V', disabled: locked(row) || boardClipboardRef.current?.kind !== 'section' || boardClipboardRef.current.row !== row,
            action: () => { const clip = boardClipboardRef.current; if (clip?.kind === 'section' && clip.row === row) edit(row, (z) => pasteZoneSection(z, clip)); } },
        ]);
      }} actions={<>
        {addKind && <button title={$t('新增')} disabled={locked(row)} onClick={(e) => openAddMenu(addKind, e)}><Plus size={13} /></button>}
        <button className={`aeb-lock-btn ${locked(row) ? 'on' : ''}`} title={$t(locked(row) ? '解鎖' : '鎖住')} onClick={(e) => { e.stopPropagation(); lock(row); }}>{locked(row) ? <Lock size={13} /> : <Unlock size={13} />}</button>
        <button title={$t('重抽')} disabled={locked(row)} onClick={(e) => { e.stopPropagation(); roll(row, e.shiftKey); }}><Dices size={13} /></button>
      </>}>{body}</ZoneField>;
  };

  const name = (id: string) => pieceLabel('tr', id);
  const speedLabel = (id: string) => pieceLabel('speed', id);
  const slot = (row: BlockKind, empty: boolean, children: React.ReactNode) => {
    const hint = dropFor(row);
    return <BlockSlot kind={row} empty={empty} drop={hint ? hint.locked ? 'locked' : 'over' : null}
      dataAttrs={{ 'data-ae-zone': zone.id }}>{children}</BlockSlot>;
  };

  const valuesFor = (row: 'tr' | 'speed') => poolWeights(st, row, zone.poolIds?.[row], block[row].w, true);
  const detachPoolPatch = (row: 'tr' | 'speed', w: Record<string, number>) => {
    edit(row, (z) => {
      const nextPoolIds = z.poolIds ? { ...z.poolIds } : undefined;
      if (nextPoolIds) delete nextPoolIds[row];
      return {
        ...z,
        [row]: { ...block[row], w },
        poolIds: nextPoolIds && Object.keys(nextPoolIds).length ? nextPoolIds : undefined,
      };
    });
  };
  const poolSelect = (row: 'tr' | 'speed') => {
    const list = poolsOfKind(st, row);
    if (list.length <= 1) return null;
    const defId = st.defaultPools?.[row] && list.some((p) => p.id === st.defaultPools?.[row]) ? st.defaultPools[row] : list[0].id;
    const cur = zone.poolIds?.[row];
    const value = cur && list.some((p) => p.id === cur) ? cur : 'custom';
    return <label className="aeb-zone-pool-row">
      <span>{$t('集合')}</span>
      <select className="select aeb-zone-pool-select" disabled={locked(row)} value={value}
        onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          const nextId = e.target.value;
          edit(row, (z) => {
            if (nextId === 'custom') {
              const nextPoolIds = z.poolIds ? { ...z.poolIds } : undefined;
              if (nextPoolIds) delete nextPoolIds[row];
              return { ...z, [row]: { ...block[row], w: { ...valuesFor(row) } }, poolIds: nextPoolIds && Object.keys(nextPoolIds).length ? nextPoolIds : undefined };
            }
            return { ...z, poolIds: { ...z.poolIds, [row]: nextId } };
          });
        }}>
        {list.map((p) => <option key={p.id} value={p.id}>{p.id === defId ? `${p.name} (${$t('預設')})` : p.name}</option>)}
        <option value="custom">{$t('自訂')}</option>
      </select>
    </label>;
  };

  const weights = (row: 'tr' | 'speed') => {
    const hint = dropFor(row);
    const dragId = pieceDrag?.token.fromZone === zone.id && pieceDrag.token.kind === row ? pieceDrag.token.value : null;
    const isSelPiece = selectedPiece?.zoneId === zone.id && selectedPiece?.kind === row ? selectedPiece.value : null;
    const curW = valuesFor(row);
    return <WeightRows values={curW} wildcard={row === 'tr'} names={row === 'tr' ? name : speedLabel}
      kind={row}
      disabled={locked(row)}
      selectedPieceId={isSelPiece}
      onSelectPiece={(token) => onSelectPiece?.({ ...token, zoneId: zone.id })}
      onDuplicatePiece={onDuplicatePiece}
      onSavePiece={onSavePiece}
      change={(w) => detachPoolPatch(row, w)}
      remove={(id) => { const w = { ...curW }; delete w[id as keyof typeof w]; detachPoolPatch(row, w); }}
      dragId={dragId} dropIndex={hint && !hint.locked ? hint.index : null}
      onPieceDown={(id, value, percent, e) => startPieceDrag({ kind: row, value: id,
        label: row === 'tr' ? name(id) : speedLabel(id), fromZone: zone.id, weight: value, percent }, e)} />;
  };

  const merge = () => void connectBoardZones(zone.id);
  const remove = () => { if (index > 0) void editZoneCells(() => editZones((list) => deleteZone(list, zone.id)), 'cuts'); };
  const cardRef = useRef<HTMLElement>(null);
  useFieldMins(cardRef, !!height);
  const shift = position(`zone:${zone.id}`);
  const fxHint = dropFor('fx');
  const trCount = Object.keys(valuesFor('tr')).length;
  const speedCount = Object.keys(valuesFor('speed')).length;
  const segmentBeats = segments.map((segment) => ({ segment,
    a: source && view ? zoneBeat(segment.t0, source.beats, view.song.b) : 0,
    b: source && view ? zoneBeat(segment.t1, source.beats, view.song.b) : 0 }));
  const zoneShots = plan?.shots.filter((s) => segmentBeats.some(({ a, b }) => s.b0 >= a - 1e-5 && s.b0 < b - 1e-5)) ?? [];
  const pinnedCount = board ? zoneShots.filter((s) => board.shots.some((p) => Math.abs(p.b0 - s.b0) < 1e-5)).length : 0;
  const cutsSummary = block.cuts.mode === 'beats' ? `${block.cuts.beats ?? 2} ${$t('拍')}` : $t(block.cuts.mode === 'energy' ? '能量' : '鼓點');
  const shotsSummary = `${zoneShots.length}${pinnedCount ? ` · ${pinnedCount}📌` : ''}`;
  const trSummary = `${trCount} · ${Math.round(block.tr.rate * 100)}%`;
  const speedSummary = `${speedCount} · ${Math.round(block.speed.rate * 100)}%`;
  const fxSummary = `${block.fx.length}`;
  const zoneTitle = zone.name || `${String.fromCharCode(65 + index)} ${$t(index === 0 ? '前奏' : '分段')}`;
  const openZoneMenuAt = (x: number, y: number) => openMenu(x, y, [
    { label: $t('重新命名'), action: () => setRenaming(true) },
    { label: $t('複製設定'), shortcut: 'Ctrl+C', action: () => { boardClipboardRef.current = { kind: 'zone', zone: { cuts: structuredClone(block.cuts), tr: structuredClone(block.tr), speed: structuredClone(block.speed), fx: structuredClone(block.fx), ...(zone.mediaSetId ? { mediaSetId: zone.mediaSetId } : {}) } }; } },
    { label: $t('放進背包'), action: () => onSave(`zone:${zone.id}`) },
    { label: $t('貼上設定'), shortcut: 'Ctrl+V', disabled: locked('all') || boardClipboardRef.current?.kind !== 'zone', action: () => { const clip = boardClipboardRef.current; if (clip?.kind === 'zone') edit('all', (z) => ({ ...z, ...structuredClone(clip.zone) })); } },
    { separator: true },
    { label: $t('連接下一段'), disabled: locked('all') || !currentZones().list.some((z) => z.t0 > zone.t0 && (z.groupId ?? z.id) !== zone.id), action: () => merge() },
    { label: $t('模板與 AI'), submenu: [
      { label: $t('套用目前模板'), action: () => void editZoneCells(() => editZones((list) => list.map((z) => z.id === zone.id ?
        applyTemplate(z, zoneTemplate(st), board?.locks) : z)), 'all') },
      { label: $t('另存模板'), action: () => { const n = window.prompt($t('模板名稱')); if (n?.trim()) saveZoneStyle(n.trim(), zone); } },
      { label: $t('給 AI 的指示'), action: () => { const p = window.prompt($t('給 AI 的指示'), zone.prompt ?? ''); if (p !== null) edit('all', (z) => ({ ...z, prompt: p || undefined })); } },
    ] },
    { separator: true },
    { label: $t('刪除'), shortcut: 'Del', danger: true, disabled: index === 0 || locked('all'), action: () => remove() },
  ]);
  return <CanvasBlock cardRef={cardRef} className={`aeb-canvas-card ${height ? 'is-sized' : ''}`}
    dataAttrs={{ 'data-ae-zone': zone.id, 'data-ae-row': 'auto', 'data-node': `zone:${zone.id}` }}
    style={{ left: left + shift.x, top: ZONE_TOP + shift.y, width, minHeight: CANVAS_SIZE_LIMITS.zone.minH, ...(height ? { height } : {}) }}
    selected={selected} locked={locked('all')} dragging={draggingNode === `zone:${zone.id}`}
    onMove={(e) => moveBlock(`zone:${zone.id}`, e)}
    onSelect={(additive) => onSelectNode ? onSelectNode(additive) : select({ kind: 'column', zoneId: zone.id })}
    onFocusCanvas={onFocusCanvas}
    onContextMenu={(e) => openZoneMenuAt(e.clientX, e.clientY)}
    ports={<button type="button" className={`aeb-link-port top aeb-zone-port ${hoverTopPort ? 'active' : ''}`}
      title={$t('拖曳連線到軌道，或點擊切換連線')}
      onPointerDown={onStartTopLink} />}
    resize={<ResizeHandles onStart={(dir, e) => onResize(`zone:${zone.id}`, dir, width, e)} />}>
    <CardHeader variant="zone" onMove={(e) => { moveBlock(`zone:${zone.id}`, e); onFocusCanvas?.(); }} name={renaming ? <input className="text-input aeb-footage-rename" autoFocus defaultValue={zoneTitle}
        onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') setRenaming(false); }}
        onBlur={(e) => { const v = e.currentTarget.value.trim(); setRenaming(false); edit('all', (z) => ({ ...z, name: v || undefined })); }} />
        : <strong onDoubleClick={(e) => { e.stopPropagation(); setRenaming(true); }}>{zoneTitle}</strong>}>
      <span>{segments.length > 1 ? `${segments.length} ${$t('段落')}` : `${clock(zone.t0)}–${clock(zone.t1)} · ${Math.round(b1 - b0)} ${$t('拍')}`}</span><span className="spacer" />
      <button className={`aeb-lock-btn ${locked('all') ? 'on' : ''}`} title={$t(locked('all') ? '解鎖' : '鎖住')} onClick={(e) => { e.stopPropagation(); lock('all'); }}>{locked('all') ? <Lock size={14} /> : <Unlock size={14} />}</button>
      <button title={$t('重抽')} disabled={locked('all')} onClick={(e) => { e.stopPropagation(); roll('all'); }}><Dices size={14} /></button>
      <button title={$t('更多')} onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); openZoneMenuAt(r.left, r.bottom); }}><MoreHorizontal size={16} /></button></CardHeader>
    <div className="aeb-card-fields">
      {field('cuts', '切點', <CutsControl cuts={block.cuts} change={(cuts) => patch('cuts', cuts)} disabled={locked('cuts')} />, cutsSummary)}
      {field('shots', '鏡頭', <div className="aeb-canvas-control">
        {segmentBeats.map(({ segment, a, b }) => <div key={segment.id} className="aeb-shot-segment">
          <span>{segments.length > 1 ? `${clock(segment.t0)}–${clock(segment.t1)} · ` : ''}{plan?.shots.filter((s) => s.b0 >= a - 1e-5 && s.b0 < b - 1e-5).length ?? 0} {$t('鏡頭')}</span>
          <button title={$t('重抽這段鏡頭')} disabled={locked('shots')} onClick={(e) => { e.stopPropagation(); rollSegmentShots(segment.id); }}><Dices size={13} /></button>
        </div>)}
        {pinnedCount > 0 && <span>· {pinnedCount} 📌</span>}
        {mediaSetOptions && mediaSetOptions.length > 1 && <label className="aeb-zone-pool-row">
          <span>{$t('素材')}</span>
          <select className="select aeb-zone-pool-select" disabled={locked('shots')}
            value={zone.mediaSetId && mediaSetOptions.some((s) => s.id === zone.mediaSetId) ? zone.mediaSetId : (defaultMediaSetId ?? 'default')}
            onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              const nextId = e.target.value;
              edit('shots', (z) => {
                if (nextId === (defaultMediaSetId ?? 'default')) { const { mediaSetId: _, ...rest } = z; return rest; }
                return { ...z, mediaSetId: nextId };
              });
            }}>
            {mediaSetOptions.map((s) => <option key={s.id} value={s.id}>
              {s.id === (defaultMediaSetId ?? 'default') ? `${s.name} (${$t('預設')})` : s.name}
            </option>)}
          </select>
        </label>}
      </div>, shotsSummary)}
      {field('tr', '轉場', <><RateControl kind="tr" value={block.tr} change={(tr) => patch('tr', tr)} disabled={locked('tr')}>{poolSelect('tr')}</RateControl>{slot('tr', trCount === 0, weights('tr'))}</>, trSummary, 'tr')}
      {field('speed', '變速', <><RateControl kind="speed" value={block.speed} change={(speed) => patch('speed', speed)} disabled={locked('speed')}>{poolSelect('speed')}</RateControl>{slot('speed', speedCount === 0, weights('speed'))}</>, speedSummary, 'speed')}
      {field('fx', '特效', slot('fx', block.fx.length === 0, <div className="aeb-canvas-fx">
        {block.fx.map((fx, i) => {
          const isDragging = pieceDrag?.token.fromZone === zone.id && pieceDrag.token.kind === 'fx' && pieceDrag.token.value === fx.moduleId;
          return <React.Fragment key={`${fx.moduleId}:${i}`}>
            {fxHint && !fxHint.locked && fxHint.index === i && <div className="aeb-drop-line" />}
            <ZoneFxPiece fx={fx} label={name(fx.moduleId)} dragging={isDragging} zoneId={zone.id}
              selected={selectedPiece?.zoneId === zone.id && selectedPiece.kind === 'fx' && selectedPiece.value === fx.moduleId}
              disabled={locked('fx')}
              onSelect={(e) => { e.stopPropagation(); onSelectPiece?.({ kind: 'fx', value: fx.moduleId, label: name(fx.moduleId), zoneId: zone.id, fx }); }}
              onPointerDown={(e) => startPieceDrag({ kind: 'fx', value: fx.moduleId, label: name(fx.moduleId), fromZone: zone.id, fx }, e)}
              onContextMenu={(e) => {
                e.preventDefault(); e.stopPropagation();
                const token: BlockToken = { kind: 'fx', value: fx.moduleId, label: name(fx.moduleId), fx };
                onSelectPiece?.({ ...token, zoneId: zone.id });
                openMenu(e.clientX, e.clientY, [
                  { label: $t('再製'), shortcut: 'Ctrl+D', action: () => onDuplicatePiece?.(token) },
                  { label: $t('放進背包'), action: () => onSavePiece?.(token) },
                  { label: $t('加到所有分段'), action: () =>
                    void editZoneCells(() => editZones((list) => list.map((z) => blockLocked(z, 'fx', board?.locks) ? z :
                      { ...z, fx: [...filledZone(z, zoneTemplate(useAutoEdit.getState())).fx.filter((r) => r.moduleId !== fx.moduleId), { ...fx }] })), 'fx') },
                  { separator: true },
                  { label: $t('刪除'), shortcut: 'Del', danger: true, disabled: locked('fx'), action: () => patch('fx', block.fx.filter((r) => r !== fx)) },
                ]);
              }} onRemove={() => patch('fx', block.fx.filter((r) => r !== fx))}
              onChange={(next) => patch('fx', block.fx.map((r) => r === fx ? next : r))} />
          </React.Fragment>;
        })}
        {fxHint && !fxHint.locked && fxHint.index === block.fx.length && <div className="aeb-drop-line" />}
      </div>), fxSummary, 'fx')}
    </div>
  </CanvasBlock>;
}

