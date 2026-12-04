import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { create } from 'zustand';
import { AlertTriangle, ArrowLeftRight, Camera, ChevronDown, ChevronRight, Clapperboard, Dices, Film, Gauge, GripVertical, ImagePlus, Layers, Link2, Lock, MoreHorizontal, Music, Plus, Scissors, Sparkles, Unlock, X, Zap } from 'lucide-react';
import { onScopeKey } from '../keyScope';
import { $t, displayName } from '../../i18n';
import { useStore, uid, type Media } from '../../store';
import { captureVideoFrameImage } from '../../engine/media';
import { trackHistory } from '../../engine/history';
import { useAutoEdit, saveZoneStyle, jointCutout, setJointCutout, type AeJointCard, type AeMediaSet, type AeZone } from '../../engine/autoEditSettings';
import { jointSubjectSlots } from '../../engine/subjectPop';
import { aeSong, canReplaceLast, currentZones, editZones, planBoard, songSource, takeItems, useAutoEditRun, zoneBeat, zoneTime } from '../../engine/autoEditApply';
import { applyTemplate, blockLocked, defaultJoint, deleteZone, filledZone, jointLinkStatus, rerollJointCard, rerollZone, splitZone, zoneTemplate, type BlockRow } from '../../engine/aeBlocks';
import { applySettings, applySong, connectBoardZones, detachBoardZone, editBoard, editZoneCells, setBoardShotPinned, useAeBoardEdit } from '../../engine/aeBoardEdit';
import { pickBoardShot } from '../../engine/aeSwap';
import { pinBoardShot } from './trackLayout';
import { beatSeconds } from './beatView';
import { openShotFocus } from '../LeadDialog';
import { openMenu, useLayout } from '../uiStore';
import { dragPan } from '../middlePan';
import { useMediaCache } from '../../engine/mediaCache';
import { ensureMatte, matteAt, MATTE_SIZE, useMatte } from '../../engine/matte';
import { editedMatte, slotEdit, type CutoutFix } from '../../engine/cutoutEdit';
import { scoreMatte } from '../../engine/subjectPop';
import { matteDataId } from '../../engine/finalMatte';
import { EnergyRuler, MusicWave, ShotFrame } from './CanvasMedia';
import { MediaCutoutEditor } from '../CutoutEditor';
import { AnimMediaPicker } from '../AnimMediaPicker';
import { CommitNumber } from '../DragNumber';
import { Seg } from '../Toggle';
import { SPEED_NAMES, SPEED_VARIANTS, type SpeedVariant } from '../../engine/speedRamp';
import { ALL_ANIM_TEMPLATES, ANIM_GROUPS, animDisplayName, isAutoAnim, templateName } from '../PopPicker';
import { BUILTIN_COMBOS } from '../../modules/combos';
import { fxCombo, usePrefs } from '../../prefs';
import { setScrubbing } from '../../engine/audio';
import { useSession } from '../../sessionStore';
import { useTakeScope } from '../takeScope';
import { timelineTimeBeat } from './beatView';
import { revealMedia } from '../Dock';
import { AeFootagePanel } from '../AutoEditPanel';
import { openPicker } from '../Library';
import { ModuleLibrary } from '../LeftPanel';
import { startLibraryDrag } from '../dnd';
import { liftDraggedCard } from '../dragActual';
import { useDrag, type DragPayload } from '../uiStore';
import { beatModuleId, beatVariantOf } from '../../engine/beatRemap';

const MemoFootagePanel = React.memo(AeFootagePanel);

import type { AeJoint } from '../../engine/autoEditSettings';
const JOINT = 220, BETWEEN = 120, PX_PER_SEC = 16;
const JOINT_TOP = 0, TRACK_TOP = 400, ZONE_TOP = 870, TRACK_H = 310;
const defaultWidthFor = (zone: AeZone) => Math.max(640, Math.min(760, 600 + (zone.t1 - zone.t0) * 6));
const bezierH = (x0: number, y0: number, x1: number, y1: number, dir0: 1 | -1 = 1) => {
  const dx = Math.max(40, Math.abs(x1 - x0) * 0.45);
  return `M ${x0} ${y0} C ${x0 + dir0 * dx} ${y0}, ${x1 - dir0 * dx} ${y1}, ${x1} ${y1}`;
};
const bezierV = (x0: number, y0: number, x1: number, y1: number, dir0: 1 | -1 = 1) => {
  const dy = Math.max(36, Math.abs(y1 - y0) * 0.45);
  return `M ${x0} ${y0} C ${x0} ${y0 + dir0 * dy}, ${x1} ${y1 - dir0 * dy}, ${x1} ${y1}`;
};
type BlockKind = 'tr' | 'fx' | 'speed' | 'pop';
type BlockToken = { kind: BlockKind; value: string; label: string; detachedId?: string; fromZone?: string; fromJoint?: string;
  weight?: number; percent?: number; fx?: AeZone['fx'][number] };
type LooseBlock = BlockToken & { id: string; x: number; y: number; width?: number };
type DropHint = { zoneId: string; kind: BlockKind; index: number; locked: boolean; joint?: boolean };
type PieceDrag = { token: BlockToken; drop: DropHint | null };
type Point = { x: number; y: number };
type Size = { w?: number; h?: number };
type ResizeDir = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';
type MoveBlock = (id: string, e: React.PointerEvent<HTMLElement>) => void;
type SelectedPiece = BlockToken & { zoneId?: string; jointId?: string };
const kindIcon = (kind: BlockKind | 'cuts' | 'shots', size = 11) => {
  if (kind === 'tr') return <ArrowLeftRight size={size} className="aeb-kind-icon" />;
  if (kind === 'speed') return <Gauge size={size} className="aeb-kind-icon" />;
  if (kind === 'fx') return <Sparkles size={size} className="aeb-kind-icon" />;
  if (kind === 'pop') return <Clapperboard size={size} className="aeb-kind-icon" />;
  if (kind === 'cuts') return <Scissors size={size} className="aeb-kind-icon" />;
  return <Camera size={size} className="aeb-kind-icon" />;
};
type StartResize = (id: string, dir: ResizeDir, startWidth: number, e: React.PointerEvent<HTMLElement>, maxWidth?: number, minHeight?: number) => void;
const POS_KEY = 'ybeat-ae-node-positions';
const SIZE_KEY = 'ybeat-ae-node-sizes';
const LOOSE_KEY = 'ybeat-ae-loose-blocks';
type BoardClipboard =
  | { kind: 'mediaSets'; items: AeMediaSet[] }
  | { kind: 'jointCards'; items: AeJointCard[] }
  | { kind: 'loose'; items: LooseBlock[] }
  | { kind: 'zone'; zone: Pick<AeZone, 'cuts' | 'tr' | 'speed' | 'fx' | 'mediaSetId'> }
  | { kind: 'section'; row: ZoneSection; settings: Partial<Pick<AeZone, 'cuts' | 'tr' | 'speed' | 'fx' | 'mediaSetId'>> }
  | { kind: 'piece'; piece: BlockToken }
  | { kind: 'multi'; mediaSets?: AeMediaSet[]; jointCards?: AeJointCard[]; loose?: LooseBlock[] };
let boardClipboard: BoardClipboard | null = null;
type ZoneSection = 'cuts' | 'shots' | 'tr' | 'speed' | 'fx';
const isZoneSection = (row: string): row is ZoneSection => ['cuts', 'shots', 'tr', 'speed', 'fx'].includes(row);
const copyZoneSection = (zone: AeZone, row: ZoneSection) => {
  const block = filledZone(zone, zoneTemplate(useAutoEdit.getState()));
  boardClipboard = { kind: 'section', row, settings: row === 'shots'
    ? { mediaSetId: zone.mediaSetId }
    : { [row]: structuredClone(block[row]) } };
};
const pasteZoneSection = (zone: AeZone, clip: Extract<BoardClipboard, { kind: 'section' }>): AeZone =>
  ({ ...zone, ...structuredClone(clip.settings) });

function CanvasBlock({
  className, style, dataAttrs, cardRef, selected, dragging, locked,
  onSelect, onContextMenu, onFocusCanvas, children, ports, resize,
}: {
  className: string;
  style: React.CSSProperties;
  dataAttrs?: Record<string, string>;
  cardRef?: React.Ref<HTMLElement>;
  selected?: boolean;
  dragging?: boolean;
  locked?: boolean;
  onSelect?: (additive: boolean) => void;
  onContextMenu?: (e: React.MouseEvent<HTMLElement>) => void;
  onFocusCanvas?: () => void;
  children: React.ReactNode;
  ports?: React.ReactNode;
  resize?: React.ReactNode;
}) {
  return <article ref={cardRef}
    className={`${className} ${selected ? 'selected' : ''} ${locked ? 'locked' : ''} ${dragging ? 'dragging-node' : ''}`}
    style={style}
    {...dataAttrs}
    onPointerDown={(e) => {
      e.stopPropagation();
      const target = e.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable]')) return;
      if (target.closest('.aeb-link-port, .aeb-shot-block, header button, .aeb-card-icon, .aeb-piece button, .aeb-field-toggle')) return;
      onSelect?.(e.shiftKey);
      onFocusCanvas?.();
    }}
    onClick={(e) => {
      e.stopPropagation();
      if (!(e.target as HTMLElement).closest('input, textarea, select, button, [contenteditable]')) onFocusCanvas?.();
    }}
    onContextMenu={(e) => {
      if (!onContextMenu) return;
      const title = e.currentTarget.querySelector(':scope > header');
      if (!title?.contains(e.target as Node)) {
        // 內容區只有自己提供複製等操作的 section / piece 才開選單。
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      onSelect?.(false);
      onFocusCanvas?.();
      onContextMenu(e);
    }}>
    {ports}
    {children}
    {resize}
  </article>;
}
const RESIZE_DIRS: ResizeDir[] = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'];

function ResizeHandles({ onStart }: { onStart: (dir: ResizeDir, e: React.PointerEvent<HTMLElement>) => void }) {
  return <>{RESIZE_DIRS.map((dir) => <div key={dir} className={`aeb-resize-handle ${dir}`}
    title={$t('拖曳調整大小')} onPointerDown={(e) => onStart(dir, e)} />)}</>;
}

function readSizes(): Record<string, Size> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SIZE_KEY) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).flatMap(([k, v]) => {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 200) return [[k, { w: v }]];
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const s = v as Size;
        const clean: Size = {};
        if (typeof s.w === 'number' && Number.isFinite(s.w) && s.w >= 200) clean.w = s.w;
        if (typeof s.h === 'number' && Number.isFinite(s.h) && s.h >= 120) clean.h = s.h;
        if (clean.w || clean.h) return [[k, clean]];
      }
      return [];
    }));
  } catch { return {}; }
}

function readLoose(): Record<string, LooseBlock[]> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(LOOSE_KEY) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, blocks]) => Array.isArray(blocks)).map(([scope, blocks]) =>
      [scope, (blocks as LooseBlock[]).filter((b) => b && typeof b.id === 'string' &&
        ['tr', 'speed', 'fx', 'pop'].includes(b.kind) && Number.isFinite(b.x) && Number.isFinite(b.y))]));
  } catch { return {}; }
}
const useLooseBlocks = create<{ byScope: Record<string, LooseBlock[]> }>(() => ({ byScope: readLoose() }));
trackHistory(
  'aeLooseBlocks',
  useLooseBlocks,
  (s) => ({ byScope: s.byScope }),
  (v) => useLooseBlocks.setState({ byScope: v.byScope as Record<string, LooseBlock[]> }),
);
useLooseBlocks.subscribe((s) => localStorage.setItem(LOOSE_KEY, JSON.stringify(s.byScope)));
function readPositions(): Record<string, Point> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(POS_KEY) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, point]) => !!point && typeof point === 'object' &&
      Number.isFinite((point as Point).x) && Number.isFinite((point as Point).y))) as Record<string, Point>;
  } catch { return {}; }
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const editBeatAtTime = (source: NonNullable<ReturnType<typeof songSource>>, local: number) => {
  const n = source.beats.length;
  for (let i = 1; i <= n; i++) {
    const t = source.time(i);
    if (t >= local) {
      const prior = source.time(i - 1);
      return i - 1 + (t > prior ? Math.max(0, Math.min(1, (local - prior) / (t - prior))) : 0);
    }
  }
  return n;
};
const num = (value: number, commit: (v: number) => void, max = 100) =>
  <CommitNumber variant="text" value={Math.round(value)} min={0} max={max} step={1} decimals={0} suffix="%" onCommit={commit} />;

function CommitRange({ value, commit, label }: { value: number; commit: (v: number) => void; label: string }) {
  const [preview, setPreview] = useState(value);
  const draft = useRef(value);
  const committed = useRef(value);
  useEffect(() => { setPreview(value); draft.current = value; committed.current = value; }, [value]);
  const finish = () => { if (Math.abs(draft.current - committed.current) > 1e-6) {
    committed.current = draft.current; commit(draft.current);
  } };
  return <input aria-label={label} type="range" min="0" max="100" step="1" value={preview}
    onChange={(e) => { draft.current = +e.target.value; setPreview(draft.current); }}
    onPointerUp={finish} onKeyUp={finish} onBlur={finish} />;
}

function withWildcardAuto(w: Record<string, number>, ensure = false): Record<string, number> {
  void ensure;
  return w;
}

function weightsAtPercent(values: Record<string, number>, id: string, percent: number, ensureWildcard = false): Record<string, number> {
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

function WeightRows({ values, wildcard = false, names, change, remove, onPieceDown, dragId, dropIndex, kind, selectedPieceId, onSelectPiece, onCopyPiece, onDuplicatePiece }: {
  values: Record<string, number>; wildcard?: boolean; names: (id: string) => string;
  change: (next: Record<string, number>) => void; remove: (id: string) => void;
  onPieceDown: (id: string, value: number, percent: number, e: React.PointerEvent<HTMLElement>) => void;
  dragId: string | null; dropIndex: number | null;
  kind: 'tr' | 'speed';
  selectedPieceId?: string | null;
  onSelectPiece?: (token: BlockToken) => void;
  onCopyPiece?: (token: BlockToken) => void;
  onDuplicatePiece?: (token: BlockToken) => void;
}) {
  const [draft, setDraft] = useState(values);
  const draftRef = useRef(values);
  const gestureBase = useRef(values);
  const committed = useRef(values);
  useEffect(() => { setDraft(values); draftRef.current = values; gestureBase.current = values; committed.current = values; }, [values]);
  const rawEntries = Object.entries(draft);
  const entries: [string, number][] = rawEntries;
  const total = entries.reduce((sum, [, v]) => sum + Math.max(0, v), 0);
  const pctFor = (_id: string, v: number) => total ? v / total * 100 : 0;
  const effectiveDrop = dropIndex;
  const preview = (id: string, percent: number) => {
    const next = weightsAtPercent(gestureBase.current, id, percent, wildcard);
    draftRef.current = next; setDraft(next);
  };
  const finish = () => { if (draftRef.current !== committed.current) {
    committed.current = draftRef.current; change(draftRef.current);
  } };
  return <div className="aeb-canvas-weights">
    {entries.map(([id, v], i) => {
      const random = id === '*';
      const pct = pctFor(id, v);
      return <React.Fragment key={id}>
        {effectiveDrop === i && <div className="aeb-drop-line" />}
        <div className={`aeb-canvas-weight aeb-piece ${random ? 'aeb-random-block' : ''} ${dragId === id ? 'dragging' : ''} ${selectedPieceId === id ? 'selected' : ''}`}
          data-piece-id={id}
          onClick={(e) => { e.stopPropagation(); onSelectPiece?.({ kind, value: id, label: names(id), weight: v, percent: pct }); }}
          onPointerDown={(e) => onPieceDown(id, v, pct, e)}
          onContextMenu={(e) => {
            e.preventDefault(); e.stopPropagation();
            const token: BlockToken = { kind, value: id, label: names(id), weight: v, percent: pct };
            onSelectPiece?.(token);
            openMenu(e.clientX, e.clientY, [
              { label: $t('複製'), shortcut: 'Ctrl+C', action: () => onCopyPiece?.(token) },
              { label: $t('加到所有分段'), action: () => void editZoneCells(() => editZones((list) => list.map((z) => {
                const block = filledZone(z, zoneTemplate(useAutoEdit.getState()));
                const row = kind;
                if (blockLocked(z, row, useAeBoardEdit.getState().board?.locks)) return z;
                return row === 'tr' ? { ...z, tr: { ...block.tr, w: { ...block.tr.w, [id]: v } } }
                  : { ...z, speed: { ...block.speed, w: { ...block.speed.w, [id]: v } } };
              })), 'all') },
              { separator: true }, { label: $t('刪除'), shortcut: 'Del', danger: true, action: () => remove(id) },
            ]);
          }}>
          <GripVertical size={12} className="aeb-piece-grip" />
          {kindIcon(kind)}
          <span title={names(id)}>{names(id)}</span>
          <input aria-label={names(id)} type="range" min="0" max="100" step={1} value={pct}
            onPointerDown={() => { gestureBase.current = draftRef.current; }}
            onChange={(e) => preview(id, +e.target.value)} onPointerUp={finish} onKeyUp={finish} onBlur={finish} />
          <CommitNumber variant="text" value={Math.round(pct)} min={0} max={100} step={1} decimals={0} suffix="%"
            onCommit={(n) => { const next = weightsAtPercent(draftRef.current, id, n, wildcard); draftRef.current = next; setDraft(next); committed.current = next; change(next); }} />
          <button title={$t('刪除')} onClick={() => remove(id)}>×</button>
        </div>
      </React.Fragment>;
    })}
    {effectiveDrop === entries.length && <div className="aeb-drop-line" />}
  </div>;
}

function ZoneCard({ zone, segments, index, left, width, height, getHead, startPieceDrag, pieceDrag, position, moveBlock, draggingNode, onResize, selectedPiece, onSelectPiece, onCopyPiece, onDuplicatePiece, hoverTopPort, hoverLeftPort, onStartTopLink, onStartLeftLink, isMarqueeSelected, onFocusCanvas, onSelectNode }: {
  zone: AeZone; segments: AeZone[]; index: number; left: number; width: number; height?: number; getHead: () => number;
  startPieceDrag: (token: BlockToken, e: React.PointerEvent<HTMLElement>) => void;
  pieceDrag: PieceDrag | null;
  position: (id: string) => Point; moveBlock: MoveBlock; draggingNode: string | null;
  onResize: StartResize;
  selectedPiece?: SelectedPiece | null;
  onSelectPiece?: (piece: SelectedPiece) => void;
  onCopyPiece?: (token: BlockToken) => void;
  onDuplicatePiece?: (token: BlockToken) => void;
  hoverTopPort?: boolean;
  hoverLeftPort?: boolean;
  onStartTopLink?: (e: React.PointerEvent<HTMLElement>) => void;
  onStartLeftLink?: (e: React.PointerEvent<HTMLElement>) => void;
  isMarqueeSelected?: boolean;
  onFocusCanvas?: () => void;
  onSelectNode?: (additive: boolean) => void;
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [renaming, setRenaming] = useState(false);
  const toggleField = (row: BlockRow) => setCollapsed((c) => ({ ...c, [row]: !c[row] }));
  const st = useAutoEdit();
  const { board, plan, view, selection, select } = useAeBoardEdit();
  const externalDrop = useDrag((state) => {
    const target = state.drag?.target;
    return target?.kind === 'aeCell' && target.zoneId === zone.id ? `${target.row.split(':')[0]}|${target.index ?? -1}` : '';
  });
  const [externalRow, externalIndexText] = externalDrop.split('|');
  const externalIndex = Number(externalIndexText);
  const modules = useStore((s) => s.modules);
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
    const r = e.currentTarget.getBoundingClientRect();
    if (row === 'tr') {
      const items = modules.filter((m) => m.kind === 'transition' && !(m.id in block.tr.w));
      openMenu(r.left, r.bottom, [
        ...(!('*' in block.tr.w) ? [{ label: $t('隨機'), action: () => patch('tr', { ...block.tr, w: { ...block.tr.w, '*': 1 }, rate: Math.max(block.tr.rate, .25) }) }] : []),
        ...items.map((m) => ({ label: displayName(m.name), action: () => patch('tr', { ...block.tr, w: { ...block.tr.w, [m.id]: 1 }, rate: Math.max(block.tr.rate, .25) }) })),
      ]);
    } else if (row === 'speed') {
      const beatItems = SPEED_VARIANTS.filter((v) => !(v in block.speed.w)).map((v: SpeedVariant) => ({
        label: $t(SPEED_NAMES[v]),
        action: () => patch('speed', { ...block.speed, w: { ...block.speed.w, ...('*' in block.speed.w ? { '*': 0 } : {}), [v]: 1 }, rate: Math.max(block.speed.rate, .25) }),
      }));
      const modItems = modules.filter((m) => m.kind === 'remap' && m.id !== 'remap-beat' && m.id !== 'remap-none' && !beatVariantOf(m.id) && !(m.id in block.speed.w)).map((m) => ({
        label: displayName(m.name),
        action: () => patch('speed', { ...block.speed, w: { ...block.speed.w, ...('*' in block.speed.w ? { '*': 0 } : {}), [m.id]: 1 }, rate: Math.max(block.speed.rate, .25) }),
      }));
      const items = [...(!('*' in block.speed.w) ? [{ label: $t('隨機'), action: () => patch('speed', { ...block.speed, w: { ...block.speed.w, '*': 1 }, rate: Math.max(block.speed.rate, .25) }) }] : []),
        ...beatItems, ...(beatItems.length && modItems.length ? [{ separator: true as const }] : []), ...modItems];
      openMenu(r.left, r.bottom, items.length ? items : [{ label: $t('已全部加入'), disabled: true, action: () => {} }]);
    } else {
      const used = new Set(block.fx.map((fx) => fx.moduleId));
      const modItems = modules.filter((m) => m.kind === 'effect' && !used.has(m.id)).map((m) => ({
        label: displayName(m.name),
        action: () => patch('fx', [...block.fx, { moduleId: m.id, when: 'cut' as const, chance: 1 }]),
      }));
      const comboItems = [...usePrefs.getState().fxCombos, ...BUILTIN_COMBOS].filter((c) => !used.has(c.id)).map((c) => ({
        label: displayName(c.name),
        action: () => patch('fx', [...block.fx, { moduleId: c.id, when: 'cut' as const, chance: 1 }]),
      }));
      const items = [...(!used.has('*') ? [{ label: $t('隨機'), action: () => patch('fx', [...block.fx, { moduleId: '*', when: 'cut' as const, chance: 1 }]) }] : []),
        ...modItems, ...(modItems.length && comboItems.length ? [{ separator: true as const }] : []), ...comboItems];
      openMenu(r.left, r.bottom, items.length ? items : [{ label: $t('已全部加入'), disabled: true, action: () => {} }]);
    }
  };

  const field = (row: BlockRow, label: string, body: React.ReactNode, summary: string, addKind?: 'tr' | 'fx' | 'speed') => {
    const isFieldSelected = selection?.kind === 'cell' && selection.zoneId === zone.id && selection.row === row;
    const isCollapsed = !!collapsed[row];
    return <section className={`aeb-canvas-field ${locked(row) ? 'locked' : ''} ${isFieldSelected ? 'selected' : ''} ${isCollapsed ? 'collapsed' : ''} ${externalRow === row ? 'external-drop-over' : ''}`}
      data-ae-zone={zone.id} data-ae-row={row} onClick={() => select({ kind: 'cell', zoneId: zone.id, row })}
      onContextMenu={(e) => { if (!isZoneSection(row)) return; e.preventDefault(); e.stopPropagation();
        select({ kind: 'cell', zoneId: zone.id, row });
        openMenu(e.clientX, e.clientY, [
          { label: $t('複製設定'), shortcut: 'Ctrl+C', action: () => copyZoneSection(zone, row) },
          { label: $t('貼上設定'), shortcut: 'Ctrl+V', disabled: locked(row) || boardClipboard?.kind !== 'section' || boardClipboard.row !== row,
            action: () => { const clip = boardClipboard; if (clip?.kind === 'section' && clip.row === row) edit(row, (z) => pasteZoneSection(z, clip)); } },
        ]);
      }}>
      <header onClick={(e) => { e.stopPropagation(); select({ kind: 'cell', zoneId: zone.id, row }); }}>
        <button type="button" className="aeb-field-toggle" title={$t(isCollapsed ? '展開' : '收合')}
          onClick={(e) => { e.stopPropagation(); toggleField(row); select({ kind: 'cell', zoneId: zone.id, row }); }}>
          {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
        </button>
        {kindIcon(row as BlockKind | 'cuts' | 'shots', 12)}
        <strong>{$t(label)}</strong>
        {summary && <span className="aeb-field-summary">{summary}</span>}
        <span className="spacer" />
        {addKind && <button title={$t('新增')} disabled={locked(row)} onClick={(e) => openAddMenu(addKind, e)}><Plus size={13} /></button>}
        <button title={$t(locked(row) ? '解鎖' : '鎖住')} onClick={(e) => { e.stopPropagation(); lock(row); }}>{locked(row) ? <Lock size={13} /> : <Unlock size={13} />}</button>
        <button title={$t('重抽')} disabled={locked(row)} onClick={(e) => { e.stopPropagation(); roll(row, e.shiftKey); }}><Dices size={13} /></button>
      </header>
      {!isCollapsed && body}
    </section>;
  };

  const name = (id: string) => id === '*' ? $t('隨機') : displayName(modules.find((m) => m.id === id)?.name ?? fxCombo(id)?.name ?? id);
  const speedLabel = (id: string) => (SPEED_NAMES[id as SpeedVariant] ? $t(SPEED_NAMES[id as SpeedVariant]) : name(id));
  const dropFor = (row: BlockKind): DropHint | null =>
    pieceDrag?.drop && pieceDrag.drop.zoneId === zone.id && pieceDrag.drop.kind === row ? pieceDrag.drop
      : externalRow === row ? { zoneId: zone.id, kind: row,
        index: externalIndex >= 0 ? externalIndex : row === 'fx' ? block.fx.length
          : row === 'tr' ? Object.keys(block.tr.w).length : Object.keys(block.speed.w).length,
        locked: row === 'pop' || locked(row) } : null;

  const slot = (row: BlockKind, empty: boolean, children: React.ReactNode) => {
    const hint = dropFor(row);
    return <div className={`aeb-block-slot ${row} ${empty ? 'empty' : ''} ${hint ? (hint.locked ? 'drop-locked' : 'drop-over') : ''}`}
      data-slot-kind={row} data-ae-zone={zone.id}>
      {empty && <div className="aeb-block-slot-empty">{$t('拖曳項目至此')}</div>}
      {children}
    </div>;
  };

  const weights = (row: 'tr' | 'speed') => {
    const hint = dropFor(row);
    const dragId = pieceDrag?.token.fromZone === zone.id && pieceDrag.token.kind === row ? pieceDrag.token.value : null;
    const isSelPiece = selectedPiece?.zoneId === zone.id && selectedPiece?.kind === row ? selectedPiece.value : null;
    return <WeightRows values={block[row].w} wildcard={row === 'tr'} names={row === 'tr' ? name : speedLabel}
      kind={row}
      selectedPieceId={isSelPiece}
      onSelectPiece={(token) => onSelectPiece?.({ ...token, zoneId: zone.id })}
      onCopyPiece={onCopyPiece}
      onDuplicatePiece={onDuplicatePiece}
      change={(w) => patch(row, { ...block[row], w })}
      remove={(id) => { const w = { ...block[row].w }; delete w[id as keyof typeof w]; patch(row, { ...block[row], w }); }}
      dragId={dragId} dropIndex={hint && !hint.locked ? hint.index : null}
      onPieceDown={(id, value, percent, e) => startPieceDrag({ kind: row, value: id,
        label: row === 'tr' ? name(id) : speedLabel(id), fromZone: zone.id, weight: value, percent }, e)} />;
  };

  const split = () => {
    if (!source || !view) return;
    const t = zoneTime(getHead(), source.beats, view.song.b);
    const segment = segments.find((s) => t > s.t0 + .1 && t < s.t1 - .1);
    if (!segment) return;
    const id = uid();
    void editZoneCells(() => editZones((list) => splitZone(list, segment.id, t, id)), 'cuts');
  };
  const merge = () => void connectBoardZones(zone.id);
  const remove = () => { if (index > 0) void editZoneCells(() => editZones((list) => deleteZone(list, zone.id)), 'cuts'); };
  const shift = position(`zone:${zone.id}`);
  const fxHint = dropFor('fx');
  const trCount = Object.keys(block.tr.w).length;
  const speedCount = Object.keys(block.speed.w).length;
  const segmentBeats = segments.map((segment) => ({ segment,
    a: source && view ? zoneBeat(segment.t0, source.beats, view.song.b) : 0,
    b: source && view ? zoneBeat(segment.t1, source.beats, view.song.b) : 0 }));
  const zoneShots = plan?.shots.filter((s) => segmentBeats.some(({ a, b }) => s.b0 >= a - 1e-5 && s.b0 < b - 1e-5)) ?? [];
  const pinnedCount = board ? zoneShots.filter((s) => board.shots.some((p) => Math.abs(p.b0 - s.b0) < 1e-5)).length : 0;
  const linkedMediaSet = zone.mediaSetId ? (zone.mediaSetId === 'default' ? { id: 'default', name: st.defaultMediaSetName || $t('素材') } : st.mediaSets?.find((s) => s.id === zone.mediaSetId)) : undefined;
  const cutsSummary = block.cuts.mode === 'beats' ? `${block.cuts.beats ?? 2} ${$t('拍')}` : $t(block.cuts.mode === 'energy' ? '能量' : '鼓點');
  const shotsSummary = `${zoneShots.length}${pinnedCount ? ` · ${pinnedCount}📌` : ''}`;
  const trSummary = `${trCount} · ${Math.round(block.tr.rate * 100)}%`;
  const speedSummary = `${speedCount} · ${Math.round(block.speed.rate * 100)}%`;
  const fxSummary = `${block.fx.length}`;
  const zoneTitle = zone.name || `${String.fromCharCode(65 + index)} ${$t(index === 0 ? '前奏' : '分段')}`;
  const openZoneMenuAt = (x: number, y: number) => openMenu(x, y, [
    { label: $t('重新命名'), action: () => setRenaming(true) },
    { label: $t('複製設定'), shortcut: 'Ctrl+C', action: () => { boardClipboard = { kind: 'zone', zone: { cuts: structuredClone(block.cuts), tr: structuredClone(block.tr), speed: structuredClone(block.speed), fx: structuredClone(block.fx), ...(zone.mediaSetId ? { mediaSetId: zone.mediaSetId } : {}) } }; } },
    { label: $t('貼上設定'), shortcut: 'Ctrl+V', disabled: locked('all') || boardClipboard?.kind !== 'zone', action: () => { const clip = boardClipboard; if (clip?.kind === 'zone') edit('all', (z) => ({ ...z, ...structuredClone(clip.zone) })); } },
    { separator: true },
    { label: $t('在播放頭切開'), shortcut: 'S', disabled: locked('all'), action: () => split() },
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
  return <CanvasBlock className="aeb-canvas-card"
    dataAttrs={{ 'data-ae-zone': zone.id, 'data-ae-row': 'auto' }}
    style={{ left: left + shift.x, top: ZONE_TOP + shift.y, width, ...(height ? { height } : {}) }}
    selected={selected} locked={locked('all')} dragging={draggingNode === `zone:${zone.id}`}
    onSelect={(additive) => onSelectNode ? onSelectNode(additive) : select({ kind: 'column', zoneId: zone.id })}
    onFocusCanvas={onFocusCanvas}
    onContextMenu={(e) => openZoneMenuAt(e.clientX, e.clientY)}
    ports={<>
      <button type="button" className={`aeb-link-port top aeb-zone-port ${hoverTopPort ? 'active' : ''}`}
        title={$t('拖曳連線到軌道，或點擊切換連線')}
        onPointerDown={onStartTopLink} />
      <button type="button" className={`aeb-link-port left ${hoverLeftPort ? 'active' : ''}`}
        style={{ top: 24, marginTop: -6 }}
        title={$t('拖曳連線到素材集合，或點擊恢復預設')}
        onPointerDown={onStartLeftLink} />
    </>}
    resize={<ResizeHandles onStart={(dir, e) => onResize(`zone:${zone.id}`, dir, width, e, 920, 140)} />}>
    <header className="aeb-canvas-card-title" title={$t('拖曳移動')} onPointerDown={(e) => { moveBlock(`zone:${zone.id}`, e); onFocusCanvas?.(); }}>
      <GripVertical size={13} /><Layers size={13} className="aeb-kind-icon" />
      {renaming ? <input className="text-input aeb-footage-rename" autoFocus defaultValue={zoneTitle}
        onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') setRenaming(false); }}
        onBlur={(e) => { const v = e.currentTarget.value.trim(); setRenaming(false); edit('all', (z) => ({ ...z, name: v || undefined })); }} />
        : <strong onDoubleClick={(e) => { e.stopPropagation(); setRenaming(true); }}>{zoneTitle}</strong>}
      <span>{segments.length > 1 ? `${segments.length} ${$t('段落')}` : `${clock(zone.t0)}–${clock(zone.t1)} · ${Math.round(b1 - b0)} ${$t('拍')}`}</span><span className="spacer" />
      <button title={$t(locked('all') ? '解鎖' : '鎖住')} onClick={(e) => { e.stopPropagation(); lock('all'); }}>{locked('all') ? <Lock size={14} /> : <Unlock size={14} />}</button>
      <button title={$t('重抽')} disabled={locked('all')} onClick={(e) => { e.stopPropagation(); roll('all'); }}><Dices size={14} /></button>
      <button title={$t('更多')} onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); openZoneMenuAt(r.left, r.bottom); }}><MoreHorizontal size={16} /></button></header>
    <div className="aeb-card-fields">
      {field('cuts', '切點', <div className="aeb-canvas-control"><Seg value={block.cuts.mode} on={(mode) => patch('cuts', { ...block.cuts, mode })}
        opts={[{ v: 'beats', label: $t('每 N 拍') }, { v: 'energy', label: $t('能量') }, { v: 'drum', label: $t('鼓點') }]} />
        {block.cuts.mode === 'beats' && <CommitNumber variant="text" value={block.cuts.beats ?? 2} min={1} max={32} step={1} decimals={0}
          onCommit={(beats) => patch('cuts', { ...block.cuts, beats })} />}
        <label>{$t('變化')} {num(block.cuts.jitter * 100, (v) => patch('cuts', { ...block.cuts, jitter: v / 100 }))}</label></div>, cutsSummary)}
      {field('shots', '鏡頭', <div className="aeb-canvas-control">
        {segmentBeats.map(({ segment, a, b }) => <div key={segment.id} className="aeb-shot-segment">
          <span>{segments.length > 1 ? `${clock(segment.t0)}–${clock(segment.t1)} · ` : ''}{plan?.shots.filter((s) => s.b0 >= a - 1e-5 && s.b0 < b - 1e-5).length ?? 0} {$t('鏡頭')}</span>
          <button title={$t('重抽這段鏡頭')} disabled={locked('shots')} onClick={(e) => { e.stopPropagation(); rollSegmentShots(segment.id); }}><Dices size={13} /></button>
        </div>)}
        {pinnedCount > 0 && <span>· {pinnedCount} 📌</span>}
        {linkedMediaSet && <span className="aeb-zone-media-tag" title={$t('指定素材集合')}>
          <Link2 size={11} />{linkedMediaSet.name}
          <button title={$t('恢復預設素材')} disabled={locked('shots')} onClick={(e) => {
            e.stopPropagation();
            edit('shots', (z) => { const { mediaSetId: _, ...rest } = z; return rest; });
          }}>×</button>
        </span>}
      </div>, shotsSummary)}
      {field('tr', '轉場', <><div className="aeb-canvas-control"><label>{$t('頻率')} {num(block.tr.rate * 100, (v) => patch('tr', { ...block.tr, rate: v / 100 }))}</label></div>{slot('tr', trCount === 0, weights('tr'))}</>, trSummary, 'tr')}
      {field('speed', '變速', <><div className="aeb-canvas-control"><label>{$t('頻率')} {num(block.speed.rate * 100, (v) => patch('speed', { ...block.speed, rate: v / 100 }))}</label>
        <label>{$t('強度')} {num(block.speed.intensity * 100, (v) => patch('speed', { ...block.speed, intensity: v / 100 }))}</label></div>{slot('speed', speedCount === 0, weights('speed'))}</>, speedSummary, 'speed')}
      {field('fx', '特效', slot('fx', block.fx.length === 0, <div className="aeb-canvas-fx">
        {block.fx.map((fx, i) => {
          const isDragging = pieceDrag?.token.fromZone === zone.id && pieceDrag.token.kind === 'fx' && pieceDrag.token.value === fx.moduleId;
          return <React.Fragment key={`${fx.moduleId}:${i}`}>
            {fxHint && !fxHint.locked && fxHint.index === i && <div className="aeb-drop-line" />}
            <div className={`aeb-piece ${fx.moduleId === '*' ? 'aeb-random-block' : ''} ${isDragging ? 'dragging' : ''} ${selectedPiece?.zoneId === zone.id && selectedPiece.kind === 'fx' && selectedPiece.value === fx.moduleId ? 'selected' : ''}`} data-piece-id={fx.moduleId}
              data-ae-zone={zone.id} data-ae-row={`fx:${fx.moduleId}`}
              onClick={(e) => { e.stopPropagation(); onSelectPiece?.({ kind: 'fx', value: fx.moduleId, label: name(fx.moduleId), zoneId: zone.id, fx }); }}
              onPointerDown={(e) => startPieceDrag({ kind: 'fx', value: fx.moduleId, label: name(fx.moduleId), fromZone: zone.id, fx }, e)}
              onContextMenu={(e) => {
                e.preventDefault(); e.stopPropagation();
                const token: BlockToken = { kind: 'fx', value: fx.moduleId, label: name(fx.moduleId), fx };
                onSelectPiece?.({ ...token, zoneId: zone.id });
                openMenu(e.clientX, e.clientY, [
                  { label: $t('複製'), shortcut: 'Ctrl+C', action: () => onCopyPiece?.(token) },
                  { label: $t('加到所有分段'), action: () =>
                    void editZoneCells(() => editZones((list) => list.map((z) => blockLocked(z, 'fx', board?.locks) ? z :
                      { ...z, fx: [...filledZone(z, zoneTemplate(useAutoEdit.getState())).fx.filter((r) => r.moduleId !== fx.moduleId), { ...fx }] })), 'fx') },
                  { separator: true },
                  { label: $t('刪除'), shortcut: 'Del', danger: true, disabled: locked('fx'), action: () => patch('fx', block.fx.filter((r) => r !== fx)) },
                ]);
              }}>
              <GripVertical size={12} className="aeb-piece-grip" />
              {kindIcon('fx')}
              <span title={name(fx.moduleId)}>{name(fx.moduleId)}</span>
              <select className="select" value={fx.when} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
                onChange={(e) => patch('fx', block.fx.map((r) => r === fx ? { ...r, when: e.target.value as typeof r.when } : r))}>
                {['beat', 'cut', 'accent', 'drop', 'section'].map((v) => <option key={v} value={v}>{$t(v)}</option>)}</select>
              {num(fx.chance * 100, (v) => patch('fx', block.fx.map((r) => r === fx ? { ...r, chance: v / 100 } : r)))}
              <button title={$t('刪除')} onClick={() => patch('fx', block.fx.filter((r) => r !== fx))}>×</button>
            </div>
          </React.Fragment>;
        })}
        {fxHint && !fxHint.locked && fxHint.index === block.fx.length && <div className="aeb-drop-line" />}
      </div>), fxSummary, 'fx')}
    </div>
  </CanvasBlock>;
}

const EMPTY_FIX: CutoutFix[] = [];
const jointFrames = new Map<string, HTMLCanvasElement>();
const jointPreviews = new Map<string, { canvas: HTMLCanvasElement; matte?: Uint8Array }>();
function remember<K, V>(cache: Map<K, V>, key: K, value: V, limit: number) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > limit) cache.delete(cache.keys().next().value!);
}

const JointMaskPreview = React.memo(function JointMaskPreview({ media, time, fix }: { media: Media; time: number; fix?: CutoutFix[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [frameVer, setFrameVer] = useState(0);
  const t = media.kind === 'image' ? 0 : time;
  useMatte((s) => s.ver);
  const ai = matteAt(media, t);
  const frameKey = `${media.id}|${media.url}|${t}`;
  const previewKey = `${frameKey}|${media.width}x${media.height}|${ai ? `${ai.idx}:${matteDataId(ai.data)}` : 'none'}|${JSON.stringify(fix ?? EMPTY_FIX)}`;
  useEffect(() => {
    if (!ai) void ensureMatte(media, [t]);
  }, [media, t, !ai]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let alive = true;
    if (jointFrames.has(frameKey)) return;
    const save = (source: CanvasImageSource, width: number, height: number) => {
      if (!alive || !width || !height) return;
      const scale = Math.min(1, 320 / Math.max(width, height));
      const snap = document.createElement('canvas');
      snap.width = Math.max(1, Math.round(width * scale));
      snap.height = Math.max(1, Math.round(height * scale));
      snap.getContext('2d')?.drawImage(source, 0, 0, snap.width, snap.height);
      remember(jointFrames, frameKey, snap, 32);
      setFrameVer((v) => v + 1);
    };
    if (media.kind === 'image') {
      const img = new Image();
      img.onload = () => save(img, img.naturalWidth, img.naturalHeight);
      img.src = media.url;
      return () => { alive = false; };
    }
    const video = document.createElement('video');
    const release = () => {
      video.pause();
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.removeAttribute('src');
      video.load();
    };
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onloadedmetadata = () => {
      if (alive) video.currentTime = Math.max(0, Math.min(media.duration || t, t));
    };
    video.onseeked = () => {
      if (!alive || !video.videoWidth || !video.videoHeight) return;
      save(video, video.videoWidth, video.videoHeight);
      release();
    };
    video.src = media.url;
    return () => { alive = false; release(); };
  }, [frameKey, media.kind, media.duration, t]);
  useLayoutEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const cached = jointPreviews.get(previewKey);
    if (cached && cached.matte === ai?.data) {
      c.width = cached.canvas.width; c.height = cached.canvas.height;
      c.getContext('2d')?.drawImage(cached.canvas, 0, 0);
      return;
    }
    const frame = jointFrames.get(frameKey);
    if (!frame) { c.getContext('2d')?.clearRect(0, 0, c.width, c.height); return; }
    const w = frame.width, h = frame.height;
    const output = document.createElement('canvas');
    output.width = w; output.height = h;
    const g = output.getContext('2d');
    if (!g) return;
    g.drawImage(frame, 0, 0);
    if (ai) {
      const aspect = (media.width || w) / Math.max(1, media.height || h);
      const data = fix?.length
        ? editedMatte({ data: ai.data, size: MATTE_SIZE }, fix, aspect, `joint:${frameKey}:${ai.idx}:${matteDataId(ai.data)}`)
        : ai.data;
      const S = fix?.length ? Math.round(Math.sqrt(data.length)) : MATTE_SIZE;
      const maskCanvas = document.createElement('canvas');
      maskCanvas.width = S;
      maskCanvas.height = S;
      const imgData = maskCanvas.getContext('2d')!.createImageData(S, S);
      for (let i = 0; i < data.length; i++) {
        imgData.data[i * 4] = imgData.data[i * 4 + 1] = imgData.data[i * 4 + 2] = 255;
        imgData.data[i * 4 + 3] = data[i];
      }
      maskCanvas.getContext('2d')!.putImageData(imgData, 0, 0);
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(maskCanvas, 0, 0, w, h);
      g.globalCompositeOperation = 'source-over';
      const box = scoreMatte(data, S).bbox;
      const bw = box[2] - box[0], bh = box[3] - box[1];
      if (bw > 0 && bh > 0) {
        const zoom = Math.min(4, 0.84 / Math.max(bw, bh));
        if (zoom > 1) {
          const centered = document.createElement('canvas');
          centered.width = w; centered.height = h;
          const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
          centered.getContext('2d')?.drawImage(output, (0.5 - cx * zoom) * w, (0.5 - cy * zoom) * h, zoom * w, zoom * h);
          output.getContext('2d')?.clearRect(0, 0, w, h);
          output.getContext('2d')?.drawImage(centered, 0, 0);
        }
      }
    }
    remember(jointPreviews, previewKey, { canvas: output, matte: ai?.data }, 64);
    c.width = w; c.height = h;
    c.getContext('2d')?.drawImage(output, 0, 0);
  }, [frameVer, previewKey, frameKey, ai, fix, media.width, media.height]);
  return <canvas ref={canvasRef} className="ae-lead-cutout" />;
});

type EditingJointMask = { cardId: string; slotIdx: number; mediaId: string; time: number; fix: CutoutFix[]; commitOnClean?: boolean };

function JointCard({ card, left, width, height, position, moveBlock, draggingNode, onHeight, startPieceDrag, pieceDrag, onResize, onStartLink, hoverPort, linkIssue, selectedPiece, onSelectPiece, onCopyPiece, onDuplicatePiece, isMarqueeSelected, onFocusCanvas, onSelectNode, onEditMask, onChange, onCopy, onDelete }: {
  card: AeJointCard; left: number; width: number; height?: number; position: (id: string) => Point;
  moveBlock: MoveBlock; draggingNode: string | null; onHeight: (id: string, height: number) => void;
  startPieceDrag: (token: BlockToken, e: React.PointerEvent<HTMLElement>) => void;
  pieceDrag: PieceDrag | null;
  onResize: StartResize;
  onStartLink?: (e: React.PointerEvent<HTMLElement>) => void;
  hoverPort?: boolean;
  linkIssue?: { status: 'ok' | 'warn' | 'error'; reason: string | null };
  selectedPiece?: SelectedPiece | null;
  onSelectPiece?: (piece: SelectedPiece) => void;
  onCopyPiece?: (token: BlockToken) => void;
  onDuplicatePiece?: (token: BlockToken) => void;
  isMarqueeSelected?: boolean;
  onFocusCanvas?: () => void;
  onSelectNode?: (additive: boolean) => void;
  onEditMask: (req: EditingJointMask) => void;
  onChange: (next: AeJointCard) => void;
  onCopy: () => void;
  onDelete: () => void;
}) {
  const cardRef = useRef<HTMLElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [maskTab, setMaskTab] = useState(0);
  const maskDropSlot = useDrag((state) => state.drag?.target?.kind === 'aeJointMask' && state.drag.target.cardId === card.id
    ? state.drag.target.slotIdx : -1);
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const measure = () => onHeight(card.id, el.offsetHeight);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [card.id, onHeight]);
  const { view, plan, prep, selection, select } = useAeBoardEdit();
  const storeMedia = useStore((s) => s.media);
  const takeId = useAutoEdit((s) => s.lastTake?.id);
  const selected = isMarqueeSelected || selection?.kind === 'joint' && selection.zoneId === card.id;
  const change = (next: AeJointCard) => { if (!card.locked) onChange(next); };
  const lock = () => onChange({ ...card, locked: card.locked ? undefined : true });
  const popId = Object.entries(card.pop).find(([, v]) => (v ?? 0) > 0)?.[0];
  const speedId = Object.entries(card.speed).find(([, v]) => (v ?? 0) > 0)?.[0];
  const maskSlots = jointSubjectSlots(card.pop, usePrefs.getState().animPresets);
  const source = view && songSource(useStore.getState(), view.song);
  const linkedZone = card.zoneId ? currentZones().list.find((z) => z.id === card.zoneId) : undefined;
  const linkedBeat = linkedZone && source && view ? zoneBeat(linkedZone.t0, source.beats, view.song.b) : null;
  const activePop = linkedBeat !== null && plan ? plan.pops.find((p) => Math.abs(p.b1 - linkedBeat) < 1e-3) : undefined;
  const takeAnimSlots = (() => {
    if (!takeId || !activePop || !source) return undefined;
    const anim = takeItems(null, takeId).anims.find((a) => Math.abs(a.start - source.time(activePop.b0)) < 1e-3);
    return anim?.slots.filter((sl) => sl.role === 'subject' && sl.cutout?.mode !== 'off');
  })();
  const maskAt = (slotIdx: number) => {
    const cutout = jointCutout(card, slotIdx);
    const plannedId = [activePop?.mediaId, ...(activePop?.extraMediaIds ?? [])][slotIdx];
    const footage = plannedId ? prep?.media.find((m) => m.id === plannedId) ?? view?.media.find((m) => m.id === plannedId) : undefined;
    const realId = footage && 'srcId' in footage && typeof footage.srcId === 'string' ? footage.srcId : plannedId?.split('@')[0];
    const takeSlot = takeAnimSlots?.[slotIdx];
    const media = storeMedia.find((m) => m.id === (cutout?.mediaId ?? realId ?? takeSlot?.mediaId));
    const time = media?.kind === 'video' ? cutout?.time ?? takeSlot?.sourceTime ?? (footage && 'from' in footage && typeof footage.from === 'number' ? footage.from : 0) : 0;
    return { cutout, media, time, fix: cutout ? cutout.fix ?? EMPTY_FIX : takeSlot ? slotEdit(takeSlot)?.fix ?? EMPTY_FIX : EMPTY_FIX };
  };
  const openAsImage = async (slotIdx: number, m: Media, t: number, fix: CutoutFix[], commitOnClean: boolean) => {
    if (m.kind === 'image') {
      onEditMask({ cardId: card.id, slotIdx, mediaId: m.id, time: 0, fix, commitOnClean });
      return;
    }
    const img = await captureVideoFrameImage(m, t);
    if (img) onEditMask({ cardId: card.id, slotIdx, mediaId: img.id, time: 0, fix, commitOnClean: true });
  };
  const pickMaskMedia = (slotIdx: number, anchor: HTMLElement) => {
    if (card.locked) return;
    openPicker(anchor, $t('選擇素材'), (close) => <AnimMediaPicker onPick={(id) => {
      close();
      const picked = useStore.getState().media.find((m) => m.id === id);
      if (picked) void openAsImage(slotIdx, picked, 0, [], true);
    }} />);
  };
  const openMaskEdit = (slotIdx: number, anchor: HTMLElement) => {
    if (card.locked) return;
    const { media, time, fix } = maskAt(slotIdx);
    if (media) void openAsImage(slotIdx, media, time, fix, false);
    else pickMaskMedia(slotIdx, anchor);
  };
  const hintFor = (kind: 'pop' | 'speed') =>
    pieceDrag?.drop && pieceDrag.drop.joint && pieceDrag.drop.zoneId === card.id && pieceDrag.drop.kind === kind ? pieceDrag.drop : null;
  const pickMenu = (kind: 'pop' | 'speed', e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (card.locked) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (kind === 'pop') {
      const presets = usePrefs.getState().animPresets;
      openMenu(r.left, r.bottom, [
        ...ANIM_GROUPS.map((g) => ({
          label: g.label(),
          submenu: g.items.map((v) => ({
            label: templateName(v)!, checked: v === popId,
            action: () => change({ ...card, pop: { [v]: 1 } }),
          })),
        })),
        ...(presets.length ? [{ separator: true as const }, {
          label: $t('我的動畫'),
          submenu: presets.map((p) => {
            const id = `my:${p.id}`;
            return { label: p.name, checked: id === popId, action: () => change({ ...card, pop: { [id]: 1 } }) };
          }),
        }] : []),
      ]);
    } else {
      const otherBeat = SPEED_VARIANTS.filter((v) => v !== 'hitRamp' && v !== 'tapeStop' && v !== 'whooshRamp');
      const otherRemaps = useStore.getState().modules.filter((m) => m.kind === 'remap' && m.id !== 'remap-none' && m.id !== 'remap-beat' && !beatVariantOf(m.id));
      openMenu(r.left, r.bottom, [
        ...(['hitRamp', 'tapeStop', 'whooshRamp'] as const).map((v) => ({
          label: $t(SPEED_NAMES[v]), checked: v === speedId,
          action: () => change({ ...card, speed: { [v]: 1 } }),
        })),
        { separator: true as const },
        {
          label: $t('跟拍'),
          submenu: otherBeat.map((v) => ({
            label: $t(SPEED_NAMES[v]), checked: v === speedId,
            action: () => change({ ...card, speed: { [v]: 1 } }),
          })),
        },
        ...(otherRemaps.length ? [{
          label: $t('變速'),
          submenu: otherRemaps.map((m) => ({
            label: displayName(m.name), checked: m.id === speedId,
            action: () => change({ ...card, speed: { [m.id]: 1 } }),
          })),
        }] : []),
      ]);
    }
  };
  const singleSlot = (kind: 'pop' | 'speed', id: string | undefined, label: string) => {
    const hint = hintFor(kind);
    const isDragging = pieceDrag?.token.fromJoint === card.id && pieceDrag.token.kind === kind && pieceDrag.token.value === id;
    const isSel = selectedPiece?.jointId === card.id && selectedPiece.kind === kind && selectedPiece.value === id;
    return <div className={`aeb-block-slot ${kind} ${!id ? 'empty' : ''} ${hint ? (hint.locked ? 'drop-locked' : 'drop-over') : ''}`}
      data-slot-kind={kind} data-ae-zone={card.id} data-ae-joint="1">
      {!id ? <div className="aeb-block-slot-empty">{$t('拖曳取代')}</div> : (
        <div className={`aeb-canvas-weight aeb-piece ${isDragging ? 'dragging' : ''} ${isSel ? 'selected' : ''}`} data-piece-id={id}
          onClick={(e) => { e.stopPropagation(); onSelectPiece?.({ kind, value: id, label, jointId: card.id }); }}
          onPointerDown={(e) => startPieceDrag({ kind, value: id, label, fromJoint: card.id }, e)}
          onContextMenu={(e) => {
            e.preventDefault(); e.stopPropagation();
            const token: BlockToken = { kind, value: id, label };
            onSelectPiece?.({ ...token, jointId: card.id });
            openMenu(e.clientX, e.clientY, [
              { label: $t('複製'), shortcut: 'Ctrl+C', action: () => onCopyPiece?.(token) },
              { separator: true },
              { label: $t('移除'), shortcut: 'Del', danger: true, disabled: !!card.locked, action: () => change(kind === 'pop' ? { ...card, pop: {} } : { ...card, speed: {} }) },
            ]);
          }}>
          <GripVertical size={12} className="aeb-piece-grip" />
          {kindIcon(kind)}
          <span title={label}>{label}</span>
          <button title={$t('移除')} disabled={!!card.locked} onClick={(e) => {
            e.stopPropagation();
            change(kind === 'pop' ? { ...card, pop: {} } : { ...card, speed: {} });
          }}>×</button>
        </div>
      )}
    </div>;
  };
  const rerollJoint = () => {
    const pops = [...ALL_ANIM_TEMPLATES, ...usePrefs.getState().animPresets.map((p) => `my:${p.id}`)];
    const speeds = [...SPEED_VARIANTS, ...useStore.getState().modules.filter((m) => m.kind === 'remap' && m.id !== 'remap-none' && m.id !== 'remap-beat' && !beatVariantOf(m.id)).map((m) => m.id)];
    change(rerollJointCard(card, pops, speeds));
  };
  const shift = position(`joint:${card.id}`);
  const title = card.name || $t('段落進場');
  return <CanvasBlock cardRef={cardRef} className="aeb-canvas-card aeb-canvas-joint"
    dataAttrs={{ 'data-ae-joint-id': card.id, 'data-ae-row': 'joints' }}
    style={{ left: left + shift.x, top: JOINT_TOP + shift.y, width, ...(height ? { height } : {}) }}
    selected={selected} locked={card.locked} dragging={draggingNode === `joint:${card.id}`}
    onSelect={(additive) => onSelectNode ? onSelectNode(additive) : select({ kind: 'joint', zoneId: card.id })}
    onFocusCanvas={onFocusCanvas}
    onContextMenu={(e) => {
      openMenu(e.clientX, e.clientY, [
        { label: $t('重新命名'), action: () => setRenaming(true) },
        { label: $t('複製'), shortcut: 'Ctrl+C', action: onCopy },
        { separator: true },
        { label: $t('刪除'), shortcut: 'Del', danger: true, action: onDelete },
      ]);
    }}
    ports={onStartLink && <button type="button" className={`aeb-link-port bottom aeb-joint-port ${hoverPort ? 'active' : ''} ${linkIssue && linkIssue.status !== 'ok' ? `is-${linkIssue.status}` : ''}`} title={linkIssue?.reason ?? $t('拖曳連線到軌道以啟用')} onPointerDown={onStartLink} />}
    resize={<ResizeHandles onStart={(dir, e) => onResize(`joint:${card.id}`, dir, width, e, 640, 220)} />}>
    <header className="aeb-canvas-card-title" title={$t('拖曳移動')} onPointerDown={(e) => { moveBlock(`joint:${card.id}`, e); onFocusCanvas?.(); }}>
      <GripVertical size={13} /><Zap size={13} className="aeb-kind-icon" />
      {renaming ? <input className="text-input aeb-footage-rename" autoFocus defaultValue={title}
        onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') setRenaming(false); }}
        onBlur={(e) => { const v = e.currentTarget.value.trim(); setRenaming(false); onChange({ ...card, name: v || undefined }); }} />
        : <strong onDoubleClick={(e) => { e.stopPropagation(); setRenaming(true); }}>{title}</strong>}
      <span className="spacer" />
      <button title={$t(card.locked ? '解鎖' : '鎖定')} onClick={(e) => { e.stopPropagation(); lock(); }}>{card.locked ? <Lock size={14} /> : <Unlock size={14} />}</button>
      <button title={$t('重骰')} disabled={card.locked} onClick={(e) => { e.stopPropagation(); rerollJoint(); }}><Dices size={14} /></button>
    </header>
    <div className="aeb-card-fields aeb-joint-body">
      <section className="aeb-canvas-field" data-ae-row="pop">
        <header>{kindIcon('pop', 12)}<strong>{$t('跳出動畫')}</strong><span className="spacer" /><button title={$t('選擇')} disabled={!!card.locked} onClick={(e) => pickMenu('pop', e)}><Plus size={13} /></button></header>
        {singleSlot('pop', popId, popId ? animDisplayName(popId) : '')}
      </section>
      <section className="aeb-canvas-field" data-ae-row="speed">
        <header>{kindIcon('speed', 12)}<strong>{$t('進場變速')}</strong><span className="spacer" /><button title={$t('選擇')} disabled={!!card.locked} onClick={(e) => pickMenu('speed', e)}><Plus size={13} /></button></header>
        {singleSlot('speed', speedId, speedId ? (SPEED_NAMES[speedId as SpeedVariant] ? $t(SPEED_NAMES[speedId as SpeedVariant]) : displayName(useStore.getState().modules.find((m) => m.id === speedId)?.name ?? speedId)) : '')}
      </section>
      {!!maskSlots.length && (() => {
        const activeIdx = Math.min(maskTab, maskSlots.length - 1);
        const { cutout, media, time, fix } = maskAt(activeIdx);
        return <section className="ae-lead-wrap ae-joint-masks" aria-label={$t('遮罩')}>
          <div className="ae-joint-masks-head"><ImagePlus size={13} /><strong>{$t('遮罩')}</strong><span className="spacer" /><span className="ae-joint-mask-count">{maskSlots.length}</span></div>
          {maskSlots.length > 1 && (
            <div className="ae-mask-tabs" role="tablist" onPointerDown={(e) => e.stopPropagation()}>
              {maskSlots.map((slot, idx) => (
                <button key={slot.key || idx} type="button" role="tab" aria-selected={idx === activeIdx}
                  className={`ae-mask-tab ${idx === activeIdx ? 'on' : ''}`}
                  onClick={(e) => { e.stopPropagation(); setMaskTab(idx); }}>
                  <span>{$t('遮罩')} {idx + 1}</span>{jointCutout(card, idx) && <small className="ae-mask-edited">{$t('自訂')}</small>}
                </button>
              ))}
            </div>
          )}
          <div className={`ae-lead-card lib-thumb ${maskDropSlot === activeIdx ? 'drop-here' : ''}`} role="button" tabIndex={0}
            data-ae-joint-mask={card.id} data-ae-mask-slot={activeIdx} data-ae-mask-locked={card.locked ? '1' : '0'}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); openMaskEdit(activeIdx, e.currentTarget); }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (card.locked) return;
              const anchor = e.currentTarget;
              openMenu(e.clientX, e.clientY, [
                ...(media ? [{ label: $t('修正遮罩'), action: () => openMaskEdit(activeIdx, anchor) }] : []),
                { label: $t('選擇素材'), action: () => pickMaskMedia(activeIdx, anchor) },
                ...(cutout ? [{ separator: true as const }, { label: $t('清除'), danger: true, action: () => change(setJointCutout(card, activeIdx, null)) }] : []),
              ]);
            }}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openMaskEdit(activeIdx, e.currentTarget); } }}>
            {media ? <>
              <JointMaskPreview media={media} time={time} fix={fix} />
              {cutout && <button type="button" className="ec-icon ae-lead-clear" title={$t('清除')} disabled={!!card.locked}
                onClick={(e) => { e.stopPropagation(); change(setJointCutout(card, activeIdx, null)); }}><X size={15} /></button>}
            </> : <span><ImagePlus size={26} />{maskSlots.length > 1 ? `${$t('遮罩')} ${activeIdx + 1}` : $t('遮罩')}</span>}
          </div>
        </section>;
      })()}
    </div>
  </CanvasBlock>;
}

const ShotTrack = React.memo(function ShotTrack({ seek }: { seek: (b: number) => void }) {
  useMediaCache((s) => s.entries);
  const st = useAutoEdit();
  const { board, plan, view, selection, select } = useAeBoardEdit();
  const source = view && songSource(useStore.getState(), view.song);
  const zones = currentZones().list;
  if (!source || !view || !plan) return null;
  return <div className="aeb-shot-lane" data-ae-row="shots">
    <div className="aeb-shot-track">{plan.shots.map((shot) => {
      const media = view.media.find((m) => m.id === shot.mediaId) ?? useStore.getState().media.find((m) => m.id === shot.mediaId),
        pin = board?.shots.find((s) => Math.abs(s.b0 - shot.b0) < 1e-5);
      const zone = zones.find((z) => shot.b0 >= zoneBeat(z.t0, source.beats, view.song.b) - 1e-5 && shot.b0 < zoneBeat(z.t1, source.beats, view.song.b) - 1e-5);
      const locked = !zone || blockLocked(zone, 'shots', board?.locks);
      const duration = Math.max(.25, view.song.b - view.song.a);
      return <div key={shot.b0} role="button" tabIndex={0} className={`aeb-shot-block ${pin ? 'pinned' : ''} ${selection?.kind === 'shot' && selection.beats.includes(shot.b0) ? 'selected' : ''}`}
        style={{ left: `${source.time(shot.b0) / duration * 100}%`, width: `${Math.max(0, source.time(shot.b1) - source.time(shot.b0)) / duration * 100}%` }}
        data-b0={shot.b0}
        onClick={(e) => { e.stopPropagation(); select({ kind: 'shot', beats: [shot.b0] }); seek(shot.b0); }}
        onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select({ kind: 'shot', beats: [shot.b0] }); seek(shot.b0); } }}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); select({ kind: 'shot', beats: [shot.b0] });
          openMenu(e.clientX, e.clientY, [
            { label: $t('換一個'), disabled: locked, action: () => { const pick = pickBoardShot(plan.shots, plan.shots.indexOf(shot), view.media,
              beatSeconds(source, shot.b1) - beatSeconds(source, shot.b0), st.direction);
              if (pick && board) void editBoard(pinBoardShot(board, shot.b0, pick.mediaId, pick.in)); } },
            { label: $t(pin ? '解除固定' : '固定'), disabled: locked, action: () => { setBoardShotPinned(shot.b0, !pin); } },
            { label: $t('對焦'), disabled: locked, action: () => openShotFocus({ b0: shot.b0, mediaId: pin?.mediaId ?? shot.mediaId, start: pin?.in ?? shot.in, focus: pin?.focus }) },
            { label: $t('在素材分頁顯示'), action: () => revealMedia(media && 'srcId' in media && typeof media.srcId === 'string' ? media.srcId : media?.id ?? shot.mediaId) },
          ]); }}>
        <ShotFrame media={media} time={shot.in} />
        {pin && <button type="button" className="aeb-shot-unlock" title={$t('解除固定')} aria-label={$t('解除固定')} disabled={locked}
          onClick={(e) => { e.stopPropagation(); setBoardShotPinned(shot.b0, false); }}>
          <Lock size={20} strokeWidth={2.3} />
        </button>}
      </div>;
    })}</div>
  </div>;
});

export function BlockCanvas({ start, seek, emptyMessage }: { start: number; seek: (beat: number) => void; emptyMessage?: string | null }) {
  const { view, board, plan, prep, select } = useAeBoardEdit();
  const shape = useAutoEdit((s) => s.shape);
  const takeId = useAutoEdit((s) => s.lastTake?.id);
  const camera = useLayout((s) => s.aebCanvas);
  const viewport = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const linksRef = useRef<SVGSVGElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef(camera);
  const prevCamera = useRef(camera);
  if (prevCamera.current !== camera) {
    prevCamera.current = camera;
    cameraRef.current = camera;
  }
  const wheelCommitRef = useRef<number | null>(null);
  const gridStep = (zoom: number) => {
    let step = 80 * zoom;
    while (step < 40) step *= 2;
    return step;
  };
  const applyCameraDOM = (cam: typeof camera) => {
    if (contentRef.current) contentRef.current.style.transform = `translate3d(${cam.x}px, ${cam.y}px, 0) scale(${cam.zoom})`;
    const pct = document.querySelector('.aeb-canvas-toolbar .aeb-zoom-pct');
    if (pct) pct.textContent = `${Math.round(cam.zoom * 100)}%`;
    if (viewport.current) {
      const step = gridStep(cam.zoom);
      viewport.current.style.backgroundPosition = `${cam.x}px ${cam.y}px`;
      viewport.current.style.backgroundSize = `${step}px ${step}px`;
    }
  };
  const [positions, setPositions] = useState(readPositions);
  const [sizes, setSizes] = useState(readSizes);
  const [draggingNode] = useState<string | null>(null);
  const looseByScope = useLooseBlocks((s) => s.byScope);
  const [selectedLoose, setSelectedLoose] = useState<string | null>(null);
  const [selectedPiece, setSelectedPiece] = useState<SelectedPiece | null>(null);
  const focusCanvas = useCallback(() => viewport.current?.focus({ preventScroll: true }), []);
  const [pieceDrag, setPieceDrag] = useState<PieceDrag | null>(null);
  const [editingMask, setEditingMask] = useState<EditingJointMask | null>(null);
  const [hoveredJointLink, setHoveredJointLink] = useState<{ cardId: string; x: number; y: number; reason: string; status: 'warn' | 'error' } | null>(null);
  const [panning, setPanning] = useState(false);
  const didPan = useRef(false);
  const [jointHeights, setJointHeights] = useState<Record<string, number>>({});
  const onJointHeight = useCallback((id: string, height: number) => setJointHeights((heights) =>
    heights[id] === height ? heights : { ...heights, [id]: height }), []);
  const [trim, setTrim] = useState<{ edge: 'a' | 'b'; time: number } | null>(null);
  const zones = currentZones().list;
  const segmentZones = zones.map((z, i) => {
    if (!trim) return z;
    if (trim.edge === 'a' && i === 0) return { ...z, t0: trim.time };
    if (trim.edge === 'b' && i === zones.length - 1) return { ...z, t1: trim.time };
    return z;
  });
  // A replaced block stays on the canvas; only its old music connection goes away.
  const displayZones = segmentZones;
  const scope = takeId ?? view?.song.mediaId ?? 'draft';
  const widthFor = (z: AeZone) => sizes[`${scope}:zone:${z.id}`]?.w ?? defaultWidthFor(z);
  const heightFor = (z: AeZone) => sizes[`${scope}:zone:${z.id}`]?.h;
  let offset = trim?.edge === 'a' && zones[0] ? (trim.time - zones[0].t0) * PX_PER_SEC : 0;
  // Keep every music segment's original slot when its card joins another block.
  const segmentLayout = segmentZones.map((z) => { const part = { left: offset, width: widthFor(z) }; offset += part.width + BETWEEN; return part; });
  const layout = displayZones.map((z) => segmentLayout[segmentZones.findIndex((segment) => segment.id === z.id)]);
  const canvasWidth = Math.max(200, offset - BETWEEN);
  const trackLeft = segmentLayout[0]?.left ?? 0;
  const trackSize = sizes[`${scope}:track`];
  const trackWidth = trackSize?.w ?? Math.max(320, canvasWidth - trackLeft);
  const trackH = trackSize?.h ?? TRACK_H;
  const loose = looseByScope[scope] ?? [];
  const setLoose = (update: (list: LooseBlock[]) => LooseBlock[]) =>
    useLooseBlocks.setState((all) => ({ byScope: { ...all.byScope, [scope]: update(all.byScope[scope] ?? []) } }));
  const position = (id: string): Point => positions[`${scope}:${id}`] ?? { x: 0, y: 0 };

  // Render and drag use the same geometry, so every connected path follows its endpoints.
  const linkPaths = (moving?: string, dx = 0, dy = 0) => {
    const shift = (key: string) => moving === key ? { x: dx, y: dy } : { x: 0, y: 0 };
    const track = shift('track');
    const paths = { footage: '', zones: {} as Record<string, string>, media: {} as Record<string, string>, joints: {} as Record<string, string> };
    const fromBox = (box: ReturnType<typeof mediaBox>) => {
      const delta = shift(box.key);
      return { x: box.left + box.width + delta.x, y: box.top + box.height / 2 + delta.y };
    };
    const defaultFrom = fromBox(defaultMediaBox);
    paths.footage = bezierH(defaultFrom.x, defaultFrom.y, trackX + track.x, trackY + track.y + trackH / 2);
    segmentZones.forEach((segment) => {
      const rootId = segment.groupId ?? segment.id;
      const i = displayZones.findIndex((z) => z.id === rootId);
      if (i < 0) return;
      const part = layout[i], pos = position(`zone:${rootId}`), delta = shift(`zone:${rootId}`);
      const targetX = part.left + pos.x + delta.x + part.width / 2;
      paths.zones[segment.id] = bezierV(timeX((segment.t0 + segment.t1) / 2) + track.x, trackY + track.y + trackH,
        targetX, ZONE_TOP + pos.y + delta.y);
    });
    displayZones.forEach((z, i) => {
      if (z.groupId) return;
      const part = layout[i], pos = position(`zone:${z.id}`), delta = shift(`zone:${z.id}`);
      const zx = part.left + pos.x + delta.x, zy = ZONE_TOP + pos.y + delta.y;
      const setIdx = z.mediaSetId ? mediaSets.findIndex((s) => s.id === z.mediaSetId) : -1;
      if (setIdx >= 0) {
        const from = fromBox(mediaBox(mediaSets[setIdx].id, setIdx));
        paths.media[z.id] = bezierH(from.x, from.y, zx, zy + 24);
      }
    });
    jointCards.forEach((card) => {
      const zIdx = card.zoneId ? segmentZones.findIndex((z, i) => i > 0 && z.id === card.zoneId) : -1;
      if (zIdx < 1) return;
      const delta = shift(`joint:${card.id}`);
      paths.joints[card.id] = bezierV(jointCenterX(card) + delta.x, jointBottomY(card) + delta.y,
        timeX(segmentZones[zIdx].t0) + track.x, trackY + track.y);
    });
    return paths;
  };
  const updateLinksDOM = (id: string, dx: number, dy: number) => {
    const svg = linksRef.current;
    if (!svg) return;
    const paths = linkPaths(id, dx, dy);
    svg.querySelector<SVGPathElement>('path[data-link-footage="1"]')?.setAttribute('d', paths.footage);
    for (const [zoneId, d] of Object.entries(paths.zones))
      svg.querySelector<SVGPathElement>(`path[data-link-zone="${zoneId}"]`)?.setAttribute('d', d);
    for (const [zoneId, d] of Object.entries(paths.media))
      svg.querySelector<SVGPathElement>(`path[data-link-zone-media="${zoneId}"]`)?.setAttribute('d', d);
    for (const [cardId, d] of Object.entries(paths.joints))
      svg.querySelector<SVGPathElement>(`path[data-link-joint="${cardId}"]`)?.setAttribute('d', d);
  };
  const removeZoneLink = (id: string) => {
    const zone = segmentZones.find((item) => item.id === id);
    if (zone?.groupId) void detachBoardZone(id);
    else void editZoneCells(() => editZones((list) => list.map((item) => item.id === id ? { ...item, unlinked: true } : item)), 'all');
  };

  const moveBlock: MoveBlock = (id, e) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, select, textarea, .dragnum')) return;
    const nodeEl = (e.currentTarget as HTMLElement).closest<HTMLElement>('.aeb-canvas-card, .aeb-canvas-joint, .aeb-track-stack, .aeb-settings-card');
    const key = `${scope}:${id}`, initial = positions[key] ?? { x: 0, y: 0 };
    const x0 = e.clientX, y0 = e.clientY;
    let dx = 0, dy = 0, moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      if (!moved) { moved = true; nodeEl?.classList.add('dragging-node'); }
      const z = cameraRef.current.zoom;
      dx = (ev.clientX - x0) / z;
      dy = (ev.clientY - y0) / z;
      if (nodeEl) nodeEl.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      updateLinksDOM(id, dx, dy);
    };
    const end = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      if (nodeEl) { nodeEl.style.transform = ''; nodeEl.classList.remove('dragging-node'); }
      if (moved) {
        const next = { ...positions, [key]: { x: initial.x + dx, y: initial.y + dy } };
        setPositions(next);
        localStorage.setItem(POS_KEY, JSON.stringify(next));
      }
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  };

  const resizeNode: StartResize = (id, dir, startWidth, e, maxWidth = 920, minHeight = 140) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const key = `${scope}:${id}`, x0 = e.clientX, y0 = e.clientY;
    const nodeEl = (e.currentTarget as HTMLElement).parentElement;
    const startHeight = sizes[key]?.h ?? nodeEl?.offsetHeight ?? minHeight;
    const initialPos = positions[key] ?? { x: 0, y: 0 };
    const hasE = dir.includes('e'), hasW = dir.includes('w'), hasS = dir.includes('s'), hasN = dir.includes('n');
    let nextSizes = sizes, nextPos = positions, moved = false, raf = 0;
    const move = (ev: PointerEvent) => {
      const z = cameraRef.current.zoom;
      const dx = (ev.clientX - x0) / z, dy = (ev.clientY - y0) / z;
      const prev = sizes[key] ?? {};
      let w = prev.w, h = prev.h;
      let px = initialPos.x, py = initialPos.y;
      if (hasE) w = Math.round(Math.max(260, Math.min(maxWidth, startWidth + dx)));
      else if (hasW) { w = Math.round(Math.max(260, Math.min(maxWidth, startWidth - dx))); px = initialPos.x + (startWidth - w); }
      if (hasS) h = Math.round(Math.max(minHeight, Math.min(1400, startHeight + dy)));
      else if (hasN) { h = Math.round(Math.max(minHeight, Math.min(1400, startHeight - dy))); py = initialPos.y + (startHeight - h); }
      moved = true;
      nextSizes = { ...sizes, [key]: { ...(w ? { w } : {}), ...(h ? { h } : {}) } };
      if (hasW || hasN) nextPos = { ...positions, [key]: { x: px, y: py } };
      if (!raf) raf = requestAnimationFrame(() => {
        raf = 0;
        setSizes(nextSizes);
        if (hasW || hasN) setPositions(nextPos);
      });
    };
    const end = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      if (raf) { cancelAnimationFrame(raf); setSizes(nextSizes); if (hasW || hasN) setPositions(nextPos); }
      if (moved) {
        localStorage.setItem(SIZE_KEY, JSON.stringify(nextSizes));
        if (hasW || hasN) localStorage.setItem(POS_KEY, JSON.stringify(nextPos));
      }
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  };

  const footageSize = sizes[`${scope}:footage`];
  const footageWidth = footageSize?.w ?? 340;
  const footageHeight = footageSize?.h ?? 420;
  const footageShift = position('footage');
  const footageLeft = (emptyMessage ? 0 : -380) + footageShift.x;
  const footageTop = 400 + footageShift.y;

  const stMediaSets = useAutoEdit((s) => s.mediaSets);
  const stDefaultSetId = useAutoEdit((s) => s.defaultMediaSetId);
  const stDefaultSetName = useAutoEdit((s) => s.defaultMediaSetName);
  const [renamingSet, setRenamingSet] = useState<string | null>(null);
  const mediaSets = [
    { id: 'default', name: stDefaultSetName || $t('素材') },
    ...(stMediaSets ?? []).map((s) => ({ id: s.id, name: s.name })),
  ];
  const renameMediaSet = (id: string, name: string) => {
    const clean = name.trim();
    if (!clean) return;
    if (id === 'default') useAutoEdit.getState().set({ defaultMediaSetName: clean });
    else useAutoEdit.getState().set({ mediaSets: (useAutoEdit.getState().mediaSets ?? []).map((s) => (s.id === id ? { ...s, name: clean } : s)) });
  };
  const defaultMediaSetId = mediaSets.some((s) => s.id === stDefaultSetId) ? stDefaultSetId! : 'default';
  const mediaBox = (id: string, idx: number) => {
    const key = id === 'default' ? 'footage' : `footage:${id}`;
    const sz = sizes[`${scope}:${key}`];
    const w = sz?.w ?? 340, h = sz?.h ?? 420;
    const shift = position(key);
    return { key, left: (emptyMessage ? 0 : -380) + shift.x, top: 400 + idx * 440 + shift.y, width: w, height: h };
  };
  const defaultMediaIdx = Math.max(0, mediaSets.findIndex((s) => s.id === defaultMediaSetId));
  const defaultMediaBox = mediaBox(defaultMediaSetId, defaultMediaIdx);
  const [selectedNodes, setSelectedNodes] = useState<string[]>([]);
  const selectedNodesRef = useRef(selectedNodes);
  selectedNodesRef.current = selectedNodes;
  const stPopVariants = useAutoEdit((s) => s.popVariants);
  const stPopOn = useAutoEdit((s) => s.popOn);
  const stPopsPer32 = useAutoEdit((s) => s.popsPer32);
  const stSpeedOn = useAutoEdit((s) => s.speedOn);
  const jointCards: AeJointCard[] = view?.song.jointCards ?? (
    view ? segmentZones.slice(1).map((z) => {
      const j = view.song.joints?.[z.id] ?? defaultJoint(stPopVariants);
      return { id: `j_${z.id}`, zoneId: j.on ? z.id : undefined, locked: j.locked, pop: j.pop, speed: j.speed, seed: j.seed };
    }) : []
  );
  const getJointCards = () => {
    const s = aeSong(useStore.getState(), useAutoEdit.getState());
    if (!s) return [];
    if (s.jointCards) return s.jointCards;
    const pops = useAutoEdit.getState().popVariants;
    return currentZones().list.slice(1).map((z) => {
      const j = s.joints?.[z.id] ?? defaultJoint(pops);
      return { id: `j_${z.id}`, zoneId: j.on ? z.id : undefined, locked: j.locked, pop: j.pop, speed: j.speed, seed: j.seed } satisfies AeJointCard;
    });
  };
  const commitJointCards = (next: AeJointCard[], rerender = true, jointMask?: { cardId: string; slotIdx: number }) => {
    const s = aeSong(useStore.getState(), useAutoEdit.getState());
    if (!s) return;
    if (rerender) void editZoneCells(() => useAutoEdit.getState().set({ song: { ...s, jointCards: next } }), 'joints', undefined, jointMask);
    else useAutoEdit.getState().set({ song: { ...s, jointCards: next } });
  };
  useEffect(() => {
    let active = true;
    const onMaskDrop = (event: Event) => {
      const { cardId, slotIdx, mediaId } = (event as CustomEvent<{ cardId: string; slotIdx: number; mediaId: string }>).detail;
      const card = getJointCards().find((item) => item.id === cardId);
      const media = useStore.getState().media.find((item) => item.id === mediaId);
      if (!card || card.locked || !media || media.kind === 'audio' ||
        !Number.isInteger(slotIdx) || slotIdx < 0 || slotIdx >= jointSubjectSlots(card.pop, usePrefs.getState().animPresets).length) return;
      void (async () => {
        const image = media.kind === 'video' ? await captureVideoFrameImage(media, 0) : media;
        const current = getJointCards().find((item) => item.id === cardId);
        if (active && image && current && !current.locked)
          setEditingMask({ cardId, slotIdx, mediaId: image.id, time: 0, fix: [], commitOnClean: true });
      })();
    };
    window.addEventListener('aeb-joint-mask-drop', onMaskDrop);
    return () => { active = false; window.removeEventListener('aeb-joint-mask-drop', onMaskDrop); };
  });
  const jointBaseLeft = (card: AeJointCard) => {
    const zId = card.zoneId ?? (card.id.startsWith('j_') ? card.id.slice(2) : undefined);
    const z = zId ? segmentZones.find((d, i) => i > 0 && d.id === zId) : undefined;
    return z ? timeX(z.t0) - JOINT / 2 : 0;
  };
  const jointBox = (card: AeJointCard) => {
    const baseLeft = jointBaseLeft(card);
    const key = `joint:${card.id}`;
    const shift = position(key);
    const w = sizes[`${scope}:${key}`]?.w ?? JOINT;
    const h = sizes[`${scope}:${key}`]?.h ?? jointHeights[card.id] ?? 180;
    return { baseLeft, left: baseLeft + shift.x, top: JOINT_TOP + shift.y, width: w, height: h };
  };
  const jointCenterX = (card: AeJointCard) => { const b = jointBox(card); return b.left + b.width / 2; };
  const jointBottomY = (card: AeJointCard) => { const b = jointBox(card); return b.top + b.height; };
  const setJointLink = (cardId: string, nextZoneId: string | undefined) => {
    const list = getJointCards();
    const nextPos = { ...positions };
    let posChanged = false;
    const next = list.map((c) => {
      const targetZone = c.id === cardId ? nextZoneId : c.zoneId === nextZoneId && nextZoneId ? undefined : c.zoneId;
      if (targetZone === c.zoneId) return c;
      const updated = { ...c, zoneId: targetZone };
      const curBox = jointBox(c);
      const nextBase = jointBaseLeft(updated);
      nextPos[`${scope}:joint:${c.id}`] = { x: curBox.left - nextBase, y: curBox.top - JOINT_TOP };
      posChanged = true;
      return updated;
    });
    if (posChanged) { setPositions(nextPos); localStorage.setItem(POS_KEY, JSON.stringify(nextPos)); }
    commitJointCards(next, true);
  };
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  type PortRole = 'media' | 'track-media' | 'zone-media' | 'track-zone' | 'zone-top' | 'joint' | 'track-joint';
  type LinkDrag = {
    kind: 'media' | 'zone' | 'joint';
    from: PortRole;
    id?: string;
    x0: number; y0: number; x1: number; y1: number;
    dir: 1 | -1;
    hoverMediaId?: string | null;
    hoverTrackMedia?: boolean;
    hoverZoneId?: string | null;
    hoverTrackZoneId?: string | null;
    hoverTrackJointId?: string | null;
    hoverJointId?: string | null;
  };
  const [mediaLink, setMediaLink] = useState<LinkDrag | null>(null);
  const startPortLink = (from: PortRole, id: string | undefined, x0: number, y0: number, e: React.PointerEvent<HTMLElement>, onClickOnly?: () => void) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    focusCanvas();
    const kind: LinkDrag['kind'] = from === 'media' || from === 'track-media' || from === 'zone-media' ? 'media' : from === 'joint' || from === 'track-joint' ? 'joint' : 'zone';
    const dir: 1 | -1 = from === 'media' || from === 'track-zone' || from === 'joint' ? 1 : -1;
    const toCanvas = (cx: number, cy: number) => {
      const r = viewport.current!.getBoundingClientRect();
      return { x: (cx - r.left - cameraRef.current.x) / cameraRef.current.zoom, y: (cy - r.top - cameraRef.current.y) / cameraRef.current.zoom };
    };
    const findHit = (cx: number, cy: number, p: Point): Partial<LinkDrag> => {
      const els = document.elementsFromPoint(cx, cy);
      if (from === 'media') {
        for (let i = 0; i < displayZones.length; i++) {
          const z = displayZones[i], zx = layout[i].left + position(`zone:${z.id}`).x, zy = ZONE_TOP + position(`zone:${z.id}`).y + 24;
          if (Math.hypot(p.x - zx, p.y - zy) <= 32) return { hoverZoneId: z.id, x1: zx, y1: zy };
        }
        if (Math.hypot(p.x - trackX, p.y - (trackY + trackH / 2)) <= 36) return { hoverTrackMedia: true, x1: trackX, y1: trackY + trackH / 2 };
        const zoneEl = els.find((el) => (el as HTMLElement).dataset?.aeZone && el.classList.contains('aeb-canvas-card') && !el.classList.contains('aeb-canvas-joint')) as HTMLElement | undefined;
        if (zoneEl?.dataset.aeZone) {
          const i = displayZones.findIndex((z) => z.id === zoneEl.dataset.aeZone);
          if (i >= 0) return { hoverZoneId: displayZones[i].id, x1: layout[i].left + position(`zone:${displayZones[i].id}`).x, y1: ZONE_TOP + position(`zone:${displayZones[i].id}`).y + 24 };
        }
        if (els.some((el) => el.classList.contains('aeb-track-stack'))) return { hoverTrackMedia: true, x1: trackX, y1: trackY + trackH / 2 };
      } else if (from === 'track-media' || from === 'zone-media') {
        for (let i = 0; i < mediaSets.length; i++) {
          const box = mediaBox(mediaSets[i].id, i), mx = box.left + box.width, my = box.top + box.height / 2;
          if (Math.hypot(p.x - mx, p.y - my) <= 36) return { hoverMediaId: mediaSets[i].id, x1: mx, y1: my };
        }
        const setEl = els.find((el) => (el as HTMLElement).dataset?.mediaSetId) as HTMLElement | undefined;
        if (setEl?.dataset.mediaSetId) {
          const idx = mediaSets.findIndex((s) => s.id === setEl.dataset.mediaSetId);
          if (idx >= 0) { const box = mediaBox(mediaSets[idx].id, idx); return { hoverMediaId: mediaSets[idx].id, x1: box.left + box.width, y1: box.top + box.height / 2 }; }
        }
      } else if (from === 'track-zone') {
        for (let i = 0; i < displayZones.length; i++) {
          const z = displayZones[i], px = layout[i].left + layout[i].width / 2 + position(`zone:${z.id}`).x, py = ZONE_TOP + position(`zone:${z.id}`).y;
          if (Math.hypot(p.x - px, p.y - py) <= 32) return { hoverZoneId: z.id, x1: px, y1: py };
        }
        const zoneEl = els.find((el) => (el as HTMLElement).dataset?.aeZone && el.classList.contains('aeb-canvas-card') && !el.classList.contains('aeb-canvas-joint')) as HTMLElement | undefined;
        if (zoneEl?.dataset.aeZone) {
          const i = displayZones.findIndex((z) => z.id === zoneEl.dataset.aeZone);
          if (i >= 0) return { hoverZoneId: displayZones[i].id, x1: layout[i].left + layout[i].width / 2 + position(`zone:${displayZones[i].id}`).x, y1: ZONE_TOP + position(`zone:${displayZones[i].id}`).y };
        }
      } else if (from === 'zone-top') {
        for (let i = 0; i < segmentZones.length; i++) {
          const z = segmentZones[i], tx = timeX((z.t0 + z.t1) / 2), ty = trackY + trackH;
          if (Math.hypot(p.x - tx, p.y - ty) <= 32) return { hoverTrackZoneId: z.id, x1: tx, y1: ty };
        }
        if (els.some((el) => el.classList.contains('aeb-track-stack')) && id) {
          const z = segmentZones.reduce<AeZone | undefined>((best, candidate) =>
            !best || Math.abs(timeX((candidate.t0 + candidate.t1) / 2) - p.x) < Math.abs(timeX((best.t0 + best.t1) / 2) - p.x)
              ? candidate : best, undefined);
          if (z) return { hoverTrackZoneId: z.id, x1: timeX((z.t0 + z.t1) / 2), y1: trackY + trackH };
        }
      } else if (from === 'joint') {
        for (let i = 1; i < segmentZones.length; i++) {
          const z = segmentZones[i], tx = timeX(z.t0), ty = trackY;
          if (Math.hypot(p.x - tx, p.y - ty) <= 32) return { hoverTrackJointId: z.id, x1: tx, y1: ty };
        }
        if (els.some((el) => el.classList.contains('aeb-track-stack')) && id) {
          let best: AeZone | undefined;
          let bestDist = Infinity;
          for (let i = 1; i < segmentZones.length; i++) {
            const z = segmentZones[i], dist = Math.abs(p.x - timeX(z.t0));
            if (dist < bestDist) { bestDist = dist; best = z; }
          }
          if (best) return { hoverTrackJointId: best.id, x1: timeX(best.t0), y1: trackY };
        }
      } else if (from === 'track-joint') {
        for (const card of jointCards) {
          const jx = jointCenterX(card), jy = jointBottomY(card);
          if (Math.hypot(p.x - jx, p.y - jy) <= 32) return { hoverJointId: card.id, x1: jx, y1: jy };
        }
        const jEl = els.find((el) => (el as HTMLElement).dataset?.aeJointId && el.classList.contains('aeb-canvas-joint')) as HTMLElement | undefined;
        if (jEl?.dataset.aeJointId) {
          const card = jointCards.find((c) => c.id === jEl.dataset.aeJointId);
          if (card) return { hoverJointId: card.id, x1: jointCenterX(card), y1: jointBottomY(card) };
        }
      }
      return {};
    };
    const sx = e.clientX, sy = e.clientY;
    let moved = false;
    const p0 = toCanvas(sx, sy);
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
      moved = true;
      const p = toCanvas(ev.clientX, ev.clientY);
      const hit = findHit(ev.clientX, ev.clientY, p);
      setMediaLink({ kind, from, id, x0, y0, x1: p.x, y1: p.y, dir, ...hit });
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      setMediaLink(null);
      if (!moved) { onClickOnly?.(); return; }
      const p = toCanvas(ev.clientX, ev.clientY);
      const hit = findHit(ev.clientX, ev.clientY, p);
      if (from === 'media' && id) {
        if (hit.hoverZoneId) void editZoneCells(() => editZones((list) => list.map((z) => z.id === hit.hoverZoneId ? { ...z, mediaSetId: id } : z)), 'shots');
        else if (hit.hoverTrackMedia) void editZoneCells(() => { useAutoEdit.getState().set({ defaultMediaSetId: id }); }, 'shots');
      } else if (from === 'track-media' && hit.hoverMediaId) {
        void editZoneCells(() => { useAutoEdit.getState().set({ defaultMediaSetId: hit.hoverMediaId! }); }, 'shots');
      } else if (from === 'zone-media' && id && hit.hoverMediaId) {
        void editZoneCells(() => editZones((list) => list.map((z) => z.id === id ? { ...z, mediaSetId: hit.hoverMediaId! } : z)), 'shots');
      } else if (from === 'track-zone' && id && hit.hoverZoneId) {
        if (hit.hoverZoneId === id) {
          if (segmentZones.find((zone) => zone.id === id)?.groupId) void detachBoardZone(id);
          else void editZoneCells(() => editZones((list) => list.map((z) => z.id === id ? (() => { const { unlinked: _, ...rest } = z; return rest; })() : z)), 'all');
        }
        else void connectBoardZones(hit.hoverZoneId, id);
      } else if (from === 'zone-top' && id && hit.hoverTrackZoneId) {
        if (hit.hoverTrackZoneId === id) {
          if (segmentZones.find((zone) => zone.id === id)?.groupId) void detachBoardZone(id);
          else void editZoneCells(() => editZones((list) => list.map((z) => z.id === id ? (() => { const { unlinked: _, ...rest } = z; return rest; })() : z)), 'all');
        }
        else void connectBoardZones(id, hit.hoverTrackZoneId);
      } else if (from === 'joint' && id && hit.hoverTrackJointId) {
        setJointLink(id, hit.hoverTrackJointId);
      } else if (from === 'track-joint' && id && hit.hoverJointId) {
        setJointLink(hit.hoverJointId, id);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  const addMediaSet = (atX?: number, atY?: number) => {
    const id = uid();
    const cur = useAutoEdit.getState().mediaSets ?? [];
    const idx = cur.length + 1;
    if (atX !== undefined && atY !== undefined) {
      const baseLeft = emptyMessage ? 0 : -380;
      const baseTop = 260 + idx * 440;
      const nextPos = { ...positions, [`${scope}:footage:${id}`]: { x: atX - baseLeft, y: atY - baseTop } };
      setPositions(nextPos);
      localStorage.setItem(POS_KEY, JSON.stringify(nextPos));
    }
    useAutoEdit.getState().set({ mediaSets: [...cur, { id, name: `${$t('素材')} ${idx + 1}`, pick: 'list', segs: [] }] });
  };
  const addJointCard = (atX?: number, atY?: number) => {
    const id = uid();
    const list = getJointCards();
    const def = defaultJoint(stPopVariants);
    const card: AeJointCard = {
      id,
      name: `${$t('段落進場')} ${list.length + 1}`,
      pop: def.pop,
      speed: def.speed,
      seed: Math.random() * 0x100000000 >>> 0,
    };
    if (atX !== undefined && atY !== undefined) {
      const nextPos = { ...positions, [`${scope}:joint:${id}`]: { x: atX, y: atY - JOINT_TOP } };
      setPositions(nextPos);
      localStorage.setItem(POS_KEY, JSON.stringify(nextPos));
    }
    commitJointCards([...list, card], false);
    selectNode(`joint:${id}`);
  };
  const removeJointCard = (id: string) => {
    const list = getJointCards();
    const removed = list.find((c) => c.id === id);
    if (!removed) return;
    commitJointCards(list.filter((c) => c.id !== id), !!removed.zoneId);
    if (selectedNodesRef.current.includes(`joint:${id}`)) selectNode(null);
  };
  const removeMediaSet = (id: string) => {
    const st = useAutoEdit.getState();
    const next = (st.mediaSets ?? []).filter((s) => s.id !== id);
    void editZoneCells(() => {
      useAutoEdit.getState().set({
        mediaSets: next.length ? next : undefined,
        ...(st.defaultMediaSetId === id ? { defaultMediaSetId: undefined } : {}),
      });
      editZones((list) => list.map((z) => z.mediaSetId === id ? (() => { const { mediaSetId: _, ...rest } = z; return rest; })() : z));
    }, 'shots');
  };

  const fit = useCallback(() => {
    const el = viewport.current; if (!el) return;
    let next: typeof camera;
    if (emptyMessage) {
      const totalH = 680;
      const zoom = Math.min(1, Math.max(.5, Math.min((el.clientWidth - 48) / footageWidth, (el.clientHeight - 48) / totalH)));
      next = { zoom, x: Math.max(24, (el.clientWidth - footageWidth * zoom) / 2), y: 24 };
    } else {
      const minX = -380, totalW = canvasWidth - minX, height = ZONE_TOP + 530;
      const zoom = Math.min(1, Math.max(.05, Math.min((el.clientWidth - 48) / totalW, (el.clientHeight - 48) / height)));
      next = { zoom, x: Math.max(24, (el.clientWidth - totalW * zoom) / 2) - minX * zoom, y: 24 };
    }
    cameraRef.current = next;
    applyCameraDOM(next);
    useLayout.getState().set({ aebCanvas: next });
  }, [canvasWidth, emptyMessage, footageWidth]);
  const zoomBy = useCallback((factor: number) => {
    const el = viewport.current; if (!el) return;
    const cur = cameraRef.current;
    const px = el.clientWidth / 2, py = el.clientHeight / 2;
    const z = Math.max(.05, Math.min(2.5, cur.zoom * factor));
    const k = z / cur.zoom;
    const next = { zoom: z, x: px - (px - cur.x) * k, y: py - (py - cur.y) * k };
    cameraRef.current = next;
    applyCameraDOM(next);
    useLayout.getState().set({ aebCanvas: next });
  }, []);
  useEffect(() => {
    const onZoom = (e: Event) => zoomBy((e as CustomEvent<number>).detail);
    window.addEventListener('ae-board-fit', fit);
    window.addEventListener('ae-board-zoom', onZoom);
    return () => {
      window.removeEventListener('ae-board-fit', fit);
      window.removeEventListener('ae-board-zoom', onZoom);
    };
  }, [fit, zoomBy]);
  useLayoutEffect(() => { if (view && camera.zoom === 1 && camera.x === 24 && camera.y === 24)
    useLayout.getState().set({ aebCanvas: { zoom: .8, x: 24, y: 24 } }); }, [view?.song.mediaId]); // readable initial scale
  const source = view && songSource(useStore.getState(), view.song);
  const media = useStore((s) => s.media.find((m) => m.id === view?.song.mediaId));
  const getHead = useCallback(() => {
    if (!source) return 0;
    const sc = useTakeScope.getState();
    const curTakeId = useAutoEdit.getState().lastTake?.id;
    const t = sc.id === curTakeId ? sc.time : useSession.getState().time;
    return timelineTimeBeat(source, t, start);
  }, [source, start]);

  useEffect(() => {
    let lastShotB0: number | null = null;
    let lastZoneId: string | null = null;
    const sync = () => {
      if (!source || !view) return;
      const h = getHead();
      const dur = Math.max(.25, view.song.b - view.song.a);
      if (playheadRef.current) playheadRef.current.style.left = `${source.time(h) / dur * 100}%`;
      const shotB0 = plan?.shots.find((s) => h >= s.b0 && h < s.b1)?.b0 ?? null;
      if (shotB0 !== lastShotB0) {
        lastShotB0 = shotB0;
        contentRef.current?.querySelectorAll<HTMLElement>('.aeb-shot-block').forEach((el) => {
          el.classList.toggle('playing', shotB0 !== null && Math.abs(Number(el.dataset.b0) - shotB0) < 1e-5);
        });
      }
      const zoneId = zones.find((z) => h >= zoneBeat(z.t0, source.beats, view.song.b) && h < zoneBeat(z.t1, source.beats, view.song.b))?.id ?? null;
      if (zoneId !== lastZoneId) {
        lastZoneId = zoneId;
        contentRef.current?.querySelectorAll<HTMLElement>('.aeb-canvas-card').forEach((el) => {
          el.classList.toggle('playing', zoneId !== null && el.dataset.aeZone === zoneId);
        });
      }
    };
    sync();
    const u1 = useTakeScope.subscribe(sync);
    const u2 = useSession.subscribe(sync);
    return () => { u1(); u2(); };
  }, [source, view, plan, zones, getHead]);
  const trackShift = position('track'), trackX = trackLeft + trackShift.x, trackY = TRACK_TOP + trackShift.y;
  const editFraction = (time: number) => source && view ? source.time(zoneBeat(time, source.beats, view.song.b)) / Math.max(.25, view.song.b - view.song.a) : 0;
  // Match .aeb-track-sections (20px inset inside the track's 1px border).
  const timeX = (time: number) => trackX + 21 + editFraction(time) * (trackWidth - 42);
  const addBlock = (kind: BlockKind, value: string, label: string, x: number, y: number) =>
    setLoose((list) => [...list, { id: uid(), kind, value, label, x, y, width: 320, percent: 25, weight: 1 }]);
  const externalDropRef = useRef<(event: Event) => void>(() => {});
  externalDropRef.current = (event: Event) => {
    const { payload, point } = (event as CustomEvent<{ payload: DragPayload; point: { x: number; y: number; grabX?: number; grabY?: number; label?: string } }>).detail;
    const box = viewport.current?.getBoundingClientRect();
    if (!box) return;
    const cam = cameraRef.current;
    const x = (point.x - box.left - cam.x) / cam.zoom - (point.grabX ?? 160);
    const y = (point.y - box.top - cam.y) / cam.zoom - (point.grabY ?? 12);
    if (payload.kind === 'anim') {
      if (isAutoAnim(payload.id))
        addBlock('pop', payload.id, point.label ?? animDisplayName(payload.id), x, y);
    } else if (payload.kind === 'module') {
      const module = useStore.getState().modules.find((item) => item.id === payload.id);
      if (payload.moduleKind === 'remap') {
        if (payload.id === 'remap-none' || payload.id === 'remap-beat') return;
        const variant = beatVariantOf(payload.id);
        addBlock('speed', variant ?? payload.id, variant ? $t(SPEED_NAMES[variant]) : (point.label ?? displayName(module?.name ?? payload.id)), x, y);
      } else addBlock(payload.moduleKind === 'transition' ? 'tr' : 'fx', payload.id,
        point.label ?? displayName(module?.name ?? fxCombo(payload.id)?.name ?? payload.id), x, y);
    }
  };
  useEffect(() => {
    const drop = (event: Event) => externalDropRef.current(event);
    window.addEventListener('aeb-external-block-drop', drop);
    return () => window.removeEventListener('aeb-external-block-drop', drop);
  }, []);

  const insertBlock = (item: BlockToken, zoneId: string, insertIndex?: number, isJoint?: boolean, targetKind?: BlockKind) => {
    const row = targetKind ?? item.kind;
    if (isJoint) {
      if (row !== 'pop' && row !== 'speed') return;
      const list = getJointCards();
      const targetCard = list.find((c) => c.id === zoneId);
      if (!targetCard || targetCard.locked) return;
      const linkedZone = targetCard.zoneId ? zones.find((z) => z.id === targetCard.zoneId) : undefined;
      if (linkedZone && blockLocked(linkedZone, 'joints', board?.locks)) return;
      if (item.fromJoint === zoneId) return;
      if (item.fromJoint) {
        const fj = list.find((c) => c.id === item.fromJoint);
        if (fj?.locked) return;
      }
      if (item.fromZone) {
        const from = zones.find((z) => z.id === item.fromZone);
        if (from && blockLocked(from, row === 'pop' ? 'joints' : row, board?.locks)) return;
      }
      const applyJoint = () => {
        if (item.fromZone && row === 'speed') {
          editZones((zs) => zs.map((z) => {
            if (z.id !== item.fromZone) return z;
            const block = filledZone(z, zoneTemplate(useAutoEdit.getState()));
            const w: Record<string, number> = { ...block.speed.w }; delete w[item.value];
            return { ...z, speed: { ...block.speed, w: withWildcardAuto(w) } };
          }));
        }
        const curList = getJointCards();
        const curTarget = curList.find((c) => c.id === zoneId) ?? targetCard;
        const oldId = row === 'pop'
          ? Object.entries(curTarget.pop).find(([, v]) => (v ?? 0) > 0)?.[0]
          : Object.entries(curTarget.speed).find(([, v]) => (v ?? 0) > 0)?.[0];
        if (oldId && oldId !== item.value) {
          const oldLabel = row === 'pop' ? animDisplayName(oldId)
            : SPEED_NAMES[oldId as SpeedVariant] ? $t(SPEED_NAMES[oldId as SpeedVariant]) : displayName(useStore.getState().modules.find((m) => m.id === oldId)?.name ?? oldId);
          const box = jointBox(curTarget);
          addBlock(row, oldId, oldLabel, box.left + box.width + 16, box.top + (row === 'pop' ? 46 : 112));
        }
        const nextList = curList.map((c) => {
          if (c.id === item.fromJoint) return row === 'pop' ? { ...c, pop: {} } : { ...c, speed: {} };
          if (c.id === zoneId) return row === 'pop'
            ? { ...c, pop: { [item.value]: 1 } as typeof curTarget.pop }
            : { ...c, speed: { [item.value]: 1 } as typeof curTarget.speed };
          return c;
        });
        const curSong = aeSong(useStore.getState(), useAutoEdit.getState());
        if (curSong) useAutoEdit.getState().set({ song: { ...curSong, jointCards: nextList } });
        if (item.detachedId) setLoose((lb) => lb.filter((b) => b.id !== item.detachedId));
      };
      const needsRender = !!targetCard.zoneId || !!item.fromZone || !!list.find((c) => c.id === item.fromJoint)?.zoneId;
      if (needsRender) void editZoneCells(applyJoint, 'joints');
      else applyJoint();
      setSelectedLoose(null);
      return;
    }

    const target = zones.find((z) => z.id === zoneId);
    if (!target) return;

    if (row === 'pop') return;
    const from = zones.find((z) => z.id === item.fromZone);
    if (blockLocked(target, row, board?.locks) || from && blockLocked(from, item.kind === 'pop' ? 'joints' : item.kind, board?.locks)) return;

    if (item.fromZone === zoneId && item.kind === row) {
      const block = filledZone(target, zoneTemplate(useAutoEdit.getState()));
      if (row === 'fx') {
        const oldIdx = block.fx.findIndex((fx) => fx.moduleId === item.value);
        if (oldIdx === -1) return;
        const nextFx = [...block.fx];
        const [moved] = nextFx.splice(oldIdx, 1);
        const toIdx = insertIndex === undefined ? nextFx.length : Math.max(0, Math.min(nextFx.length, oldIdx < insertIndex ? insertIndex - 1 : insertIndex));
        if (toIdx === oldIdx) return;
        nextFx.splice(toIdx, 0, moved);
        void editZoneCells(() => editZones((list) => list.map((z) => z.id === zoneId ? { ...z, fx: nextFx } : z)), row);
      } else {
        const raw = Object.entries(block[row].w);
        const entries: [string, number][] = raw[0]?.[0] === '*' || !('*' in block[row].w) ? raw : [['*', block[row].w['*']], ...raw.filter(([k]) => k !== '*')];
        const oldIdx = entries.findIndex(([k]) => k === item.value);
        if (oldIdx === -1) return;
        const [moved] = entries.splice(oldIdx, 1);
        const minIdx = entries[0]?.[0] === '*' ? 1 : 0;
        const toIdx = insertIndex === undefined ? entries.length : Math.max(minIdx, Math.min(entries.length, oldIdx < insertIndex ? insertIndex - 1 : insertIndex));
        if (toIdx === oldIdx) return;
        entries.splice(toIdx, 0, moved);
        void editZoneCells(() => editZones((list) => list.map((z) => z.id === zoneId ? { ...z, [row]: { ...block[row], w: Object.fromEntries(entries) } } : z)), row);
      }
      return;
    }

    void editZoneCells(() => {
      if (item.fromJoint && row === 'speed') {
        const curSong = aeSong(useStore.getState(), useAutoEdit.getState());
        const list = getJointCards();
        const fj = list.find((c) => c.id === item.fromJoint);
        if (curSong && fj && !fj.locked) {
          useAutoEdit.getState().set({ song: { ...curSong, jointCards: list.map((c) => c.id === fj.id ? { ...c, speed: {} } : c) } });
        }
      }
      editZones((list) => list.map((z) => {
        const block = filledZone(z, zoneTemplate(useAutoEdit.getState()));
        if (z.id === item.fromZone && z.id !== zoneId) {
          if (item.kind === 'fx') return { ...z, fx: block.fx.filter((fx) => fx.moduleId !== item.value) };
          if (item.kind === 'pop') return z;
          const w: Record<string, number> = { ...block[item.kind].w }; delete w[item.value];
          return { ...z, [item.kind]: { ...block[item.kind], w } };
        }
        if (z.id !== zoneId) return z;
        const sourceRemoved: AeZone = z.id === item.fromZone && item.kind !== row
          ? item.kind === 'fx' ? { ...z, fx: block.fx.filter((fx) => fx.moduleId !== item.value) }
            : item.kind === 'pop' ? z : { ...z, [item.kind]: { ...block[item.kind], w: Object.fromEntries(Object.entries(block[item.kind].w).filter(([id]) => id !== item.value)) } }
          : z;
        if (row === 'fx') {
          const filtered = block.fx.filter((fx) => fx.moduleId !== item.value);
          const idx = insertIndex === undefined ? filtered.length : Math.max(0, Math.min(filtered.length, insertIndex));
          filtered.splice(idx, 0, item.fx ?? { moduleId: item.value, when: 'cut' as const, chance: 1 });
          return { ...sourceRemoved, fx: filtered };
        }
        const nextW = item.percent === undefined
          ? withWildcardAuto({ ...block[row].w, [item.value]: item.weight ?? 1 }, row === 'tr')
          : weightsAtPercent({ ...block[row].w, [item.value]: 0 }, item.value, item.percent, row === 'tr');
        const rawWithout = Object.entries(nextW).filter(([k]) => k !== item.value);
        const without: [string, number][] = rawWithout[0]?.[0] === '*' || !('*' in nextW) ? rawWithout : [['*', nextW['*']], ...rawWithout.filter(([k]) => k !== '*')];
        const minIdx = without[0]?.[0] === '*' ? 1 : 0;
        const idx = insertIndex === undefined ? without.length : Math.max(minIdx, Math.min(without.length, insertIndex));
        without.splice(idx, 0, [item.value, nextW[item.value]]);
        return { ...sourceRemoved, [row]: { ...block[row], w: Object.fromEntries(without), rate: Math.max(block[row].rate, .25) } };
      }));
      if (item.detachedId) setLoose((list) => list.filter((b) => b.id !== item.detachedId));
    }, row);
    setSelectedLoose(null);
  };

  const detachBlock = (item: BlockToken, x: number, y: number) => {
    if (item.detachedId) {
      setLoose((list) => list.map((b) => b.id === item.detachedId ? { ...b, x, y } : b));
      return;
    }
    if (item.fromJoint) {
      const song = aeSong(useStore.getState(), useAutoEdit.getState());
      const list = getJointCards();
      const fj = list.find((c) => c.id === item.fromJoint);
      if (!song || !fj || fj.locked) return;
      const id = uid();
      const apply = () => {
        useAutoEdit.getState().set({
          song: { ...song, jointCards: list.map((c) => c.id === fj.id ? (item.kind === 'pop' ? { ...c, pop: {} } : { ...c, speed: {} }) : c) },
        });
        setLoose((lb) => [...lb, { ...item, fromZone: undefined, fromJoint: undefined, detachedId: undefined, id, x, y, width: item.kind === 'pop' ? 180 : 320 }]);
      };
      if (fj.zoneId) void editZoneCells(apply, 'joints');
      else apply();
      setSelectedLoose(id);
      return;
    }
    if (item.kind === 'pop') return;
    const from = zones.find((z) => z.id === item.fromZone);
    if (!from || blockLocked(from, item.kind, board?.locks)) return;
    const kind = item.kind;
    const id = uid();
    void editZoneCells(() => {
      editZones((list) => list.map((z) => {
        if (z.id !== item.fromZone) return z;
        const block = filledZone(z, zoneTemplate(useAutoEdit.getState()));
        if (kind === 'fx') return { ...z, fx: block.fx.filter((fx) => fx.moduleId !== item.value) };
        const w: Record<string, number> = { ...block[kind].w }; delete w[item.value];
        return { ...z, [kind]: { ...block[kind], w: withWildcardAuto(w, kind === 'tr') } };
      }));
      setLoose((list) => [...list, { ...item, fromZone: undefined, fromJoint: undefined, detachedId: undefined, id, x, y, width: 320 }]);
    }, kind);
    setSelectedLoose(id);
  };


  const startPieceDrag = (token: BlockToken, e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, select, textarea, .dragnum')) return;
    if (token.fromZone && token.kind !== 'pop') {
      const from = zones.find((z) => z.id === token.fromZone);
      if (from && blockLocked(from, token.kind, board?.locks)) return;
    }
    if (token.fromJoint) {
      const fj = getJointCards().find((c) => c.id === token.fromJoint);
      const lz = fj?.zoneId ? zones.find((z) => z.id === fj.zoneId) : undefined;
      if (fj?.locked || (lz && blockLocked(lz, 'joints', board?.locks))) return;
    }
    e.stopPropagation();
    const piece = e.currentTarget;
    const rect = piece.getBoundingClientRect();
    const grabX = e.clientX - rect.left, grabY = e.clientY - rect.top;
    const x0 = e.clientX, y0 = e.clientY;
    let active = false;
    let lifted: ReturnType<typeof liftDraggedCard> = null;
    let lastDrop: DropHint | null = null;
    type CachedSlot = { zoneId: string; kind: BlockKind; locked: boolean; joint: boolean; rect: DOMRect; midpoints: number[] };
    let cachedSlots: CachedSlot[] = [];
    const buildCache = () => {
      cachedSlots = [];
      const selector = token.value === '*'
        ? '.aeb-block-slot[data-slot-kind="tr"], .aeb-block-slot[data-slot-kind="speed"], .aeb-block-slot[data-slot-kind="fx"]'
        : `.aeb-block-slot[data-slot-kind="${token.kind}"]`;
      for (const slot of document.querySelectorAll<HTMLElement>(selector)) {
        const zoneId = slot.dataset.aeZone;
        if (!zoneId) continue;
        const kind = slot.dataset.slotKind as BlockKind;
        const isJoint = slot.dataset.aeJoint === '1';
        if (token.value === '*' && isJoint) continue;
        if (isJoint) {
          const card = jointCards.find((c) => c.id === zoneId);
          const lz = card?.zoneId ? zones.find((z) => z.id === card.zoneId) : undefined;
          const locked = !card || !!card.locked || (!!lz && blockLocked(lz, 'joints', board?.locks));
          cachedSlots.push({ zoneId, kind, locked, joint: true, rect: slot.getBoundingClientRect(), midpoints: [] });
          continue;
        }
        const target = zones.find((z) => z.id === zoneId);
        const locked = token.kind === 'pop' || !target || blockLocked(target, kind === 'pop' ? 'joints' : kind, board?.locks);
        const midpoints = isJoint ? [] : Array.from(slot.querySelectorAll<HTMLElement>('.aeb-piece[data-piece-id]')).map((el) => {
          const pr = el.getBoundingClientRect();
          return pr.top + pr.height / 2;
        });
        cachedSlots.push({ zoneId, kind, locked, joint: isJoint, rect: slot.getBoundingClientRect(), midpoints });
      }
    };
    const hitCached = (cx: number, cy: number): DropHint | null => {
      for (const s of cachedSlots) {
        if (cx < s.rect.left - 8 || cx > s.rect.right + 8 || cy < s.rect.top - 8 || cy > s.rect.bottom + 8) continue;
        let index = 0;
        for (const mid of s.midpoints) if (cy > mid) index++;
        return { zoneId: s.zoneId, kind: s.kind, index, locked: s.locked, joint: s.joint };
      }
      return null;
    };
    const sameDrop = (a: DropHint | null, b: DropHint | null) =>
      a === b || (!!a && !!b && a.zoneId === b.zoneId && a.kind === b.kind && a.index === b.index && a.locked === b.locked && a.joint === b.joint);

    const move = (ev: PointerEvent) => {
      if (!active) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        active = true;
        lifted = liftDraggedCard(piece, x0, y0);
        buildCache();
        lifted?.move(ev.clientX, ev.clientY);
        if (token.detachedId) setSelectedLoose(token.detachedId);
        lastDrop = hitCached(ev.clientX, ev.clientY);
        setPieceDrag({ token, drop: lastDrop });
        return;
      }
      lifted?.move(ev.clientX, ev.clientY);
      const nextDrop = hitCached(ev.clientX, ev.clientY);
      if (!sameDrop(lastDrop, nextDrop)) {
        lastDrop = nextDrop;
        setPieceDrag({ token, drop: nextDrop });
      }
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      if (!active) return;
      // Commit the source and destination in one render while the drag copy still covers the piece.
      try {
        flushSync(() => {
          setPieceDrag(null);
          if (ev.type === 'pointercancel') return;
          if (lastDrop && !lastDrop.locked) {
            insertBlock(token, lastDrop.zoneId, lastDrop.index, lastDrop.joint, lastDrop.kind);
          } else if (!lastDrop && viewport.current) {
            const vr = viewport.current.getBoundingClientRect();
            if (ev.clientX >= vr.left && ev.clientX <= vr.right && ev.clientY >= vr.top && ev.clientY <= vr.bottom) {
              const cam = cameraRef.current;
              detachBlock(token, (ev.clientX - vr.left - grabX - cam.x) / cam.zoom, (ev.clientY - vr.top - grabY - cam.y) / cam.zoom);
            }
          }
        });
      } finally { lifted?.restore(); }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  const snapBeat = (raw: number, n: number, noSnap = false) => {
    const clamped = Math.max(.125, Math.min(n - .125, raw));
    if (noSnap) return Math.round(clamped * 16) / 16;
    const nearest = Math.round(clamped);
    if (nearest >= 1 && nearest <= n - 1 && Math.abs(clamped - nearest) <= .28) return nearest;
    return Math.max(.125, Math.min(n - .125, Math.round(clamped * 4) / 4));
  };

  const changeCut = async (beat: number, remove = false, replaceBeat?: number) => {
    if (!view || !source || !prep || board?.locks?.includes('cuts')) return;
    const n = source.beats.length;
    const cut = Math.max(.125, Math.min(n - .125, Math.round(beat * 16) / 16));
    const current = board ?? { n, shots: [] };
    const cuts = (current.cuts ?? []).filter((b) =>
      Math.abs(b - cut) > .08 && (replaceBeat === undefined || Math.abs(b - replaceBeat) > .08));
    if (!remove) cuts.push(cut);
    cuts.sort((a, b) => a - b);
    const shots = replaceBeat === undefined ? current.shots
      : current.shots.map((s) => Math.abs(s.b0 - replaceBeat) < 1e-5 ? { ...s, b0: cut } : s);
    const next = { ...current, cuts, shots };
    if (canReplaceLast() && board) { await editBoard(next, {}, { fresh: true }); return; }
    const result = planBoard(prep, next, {}, false);
    await applySong({ ...view.song, board: result.board, plan: result.plan });
  };

  const startDragCut = (oldBeat: number, e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !source || !view || board?.locks?.includes('cuts')) return;
    e.preventDefault(); e.stopPropagation();
    const cutEl = e.currentTarget;
    const timeline = cutEl.closest<HTMLElement>('.aeb-music-timeline');
    if (!timeline) return;
    const r = timeline.getBoundingClientRect();
    const n = source.beats.length, dur = Math.max(.25, view.song.b - view.song.a);
    let targetBeat = oldBeat, moved = false;
    const x0 = e.clientX;
    cutEl.classList.add('dragging');
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return;
      moved = true;
      const frac = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      const raw = editBeatAtTime(source, frac * dur);
      targetBeat = snapBeat(raw, n, ev.altKey);
      cutEl.style.left = `${source.time(targetBeat) / dur * 100}%`;
      cutEl.classList.toggle('snapped', !ev.altKey && Math.abs(targetBeat - Math.round(targetBeat)) < 1e-4);
    };
    const end = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      cutEl.classList.remove('dragging', 'snapped');
      if (moved && Math.abs(targetBeat - oldBeat) > .01) void changeCut(targetBeat, false, oldBeat);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  };
  const scrubMusic = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !source || !view) return;
    e.preventDefault(); e.stopPropagation();
    selectNode('track', e.shiftKey);
    focusCanvas();
    const r = e.currentTarget.getBoundingClientRect();
    let moved = false;
    const x0 = e.clientX;
    const seekAt = (clientX: number) => {
      const fraction = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
      seek(editBeatAtTime(source, fraction * (view.song.b - view.song.a)));
    };
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) >= 2) { moved = true; setScrubbing(true); }
      seekAt(ev.clientX);
    };
    seekAt(e.clientX);
    const up = () => {
      setScrubbing(false);
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };
  const startTrim = (edge: 'a' | 'b', e: React.PointerEvent) => {
    if (!view || !media?.duration || !zones.length) return;
    e.preventDefault(); e.stopPropagation();
    const song = view.song, originTime = edge === 'a' ? song.a : song.b, x0 = e.clientX;
    let next = originTime, raf = 0;
    const move = (ev: PointerEvent) => {
      const min = edge === 'a' ? 0 : zones[zones.length - 1].t0 + .25;
      const max = edge === 'a' ? zones[0].t1 - .25 : media.duration;
      next = Math.max(min, Math.min(max, originTime + (ev.clientX - x0) / (PX_PER_SEC * cameraRef.current.zoom)));
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; setTrim({ edge, time: next }); });
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      if (raf) cancelAnimationFrame(raf);
      setTrim(null);
      if (Math.abs(next - originTime) < .01) return;
      const edited = zones.map((z, i) => edge === 'a' && i === 0 ? { ...z, t0: next }
        : edge === 'b' && i === zones.length - 1 ? { ...z, t1: next } : z);
      void applySong({ ...song, a: edge === 'a' ? next : song.a, b: edge === 'b' ? next : song.b,
        zones: edited, board: undefined, plan: undefined });
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const selectNode = useCallback((nodeId: string | null, additive = false) => {
    setSelectedPiece(null);
    if (!nodeId) {
      selectedNodesRef.current = [];
      setSelectedNodes([]);
      setSelectedLoose(null);
      select(null);
      return;
    }
    const prev = selectedNodesRef.current;
    const next = additive ? (prev.includes(nodeId) ? prev.filter((k) => k !== nodeId) : [...prev, nodeId]) : [nodeId];
    selectedNodesRef.current = next;
    setSelectedNodes(next);
    const looseHits = next.filter((k) => k.startsWith('loose:'));
    setSelectedLoose(looseHits.length === 1 ? looseHits[0].slice(6) : null);
    if (next.length === 1) {
      if (next[0].startsWith('zone:')) select({ kind: 'column', zoneId: next[0].slice(5) });
      else if (next[0].startsWith('joint:')) select({ kind: 'joint', zoneId: next[0].slice(6) });
      else select(null);
    } else {
      select(null);
    }
  }, [select]);
  const copyPiece = (token: BlockToken) => {
    boardClipboard = { kind: 'piece', piece: { ...token } };
  };
  const duplicatePiece = (token: BlockToken, x?: number, y?: number) => {
    const sel = useAeBoardEdit.getState().selection;
    const zIdx = sel?.kind === 'column' ? displayZones.findIndex((z) => z.id === sel.zoneId) : -1;
    const px = x ?? (zIdx >= 0 ? layout[zIdx].left + layout[zIdx].width + 16 : 80);
    const py = y ?? (zIdx >= 0 ? ZONE_TOP + position(`zone:${displayZones[zIdx].id}`).y + 40 : 80);
    const id = uid();
    setLoose((list) => [...list, { id, kind: token.kind, value: token.value, label: token.label, x: px, y: py, width: 320, percent: token.percent ?? 25, weight: token.weight ?? 1, ...(token.fx ? { fx: { ...token.fx } } : {}) }]);
    selectNode(`loose:${id}`);
  };
  const copySelected = (overrideSetId?: string, overrideJointId?: string) => {
    const st = useAutoEdit.getState();
    const sel = useAeBoardEdit.getState().selection;
    const curSel = selectedNodesRef.current;
    if (!overrideSetId && !overrideJointId && sel?.kind === 'cell' && isZoneSection(sel.row)) {
      const zone = zones.find((z) => z.id === sel.zoneId);
      if (zone) copyZoneSection(zone, sel.row);
      return;
    }
    if (!overrideSetId && !overrideJointId && selectedPiece) {
      copyPiece(selectedPiece);
      return;
    }
    const setIds = overrideSetId ? [overrideSetId] : overrideJointId ? [] : curSel.filter((k) => k.startsWith('footage:')).map((k) => k.slice(8));
    const jointIds = overrideJointId ? [overrideJointId] : overrideSetId ? [] : curSel.filter((k) => k.startsWith('joint:')).map((k) => k.slice(6));
    if (!overrideSetId && !overrideJointId && !jointIds.length && sel?.kind === 'joint' && curSel.length === 0) jointIds.push(sel.zoneId);
    const looseIds = overrideSetId || overrideJointId ? [] : curSel.filter((k) => k.startsWith('loose:')).map((k) => k.slice(6));
    if (!looseIds.length && selectedLoose && !overrideSetId && !overrideJointId) looseIds.push(selectedLoose);
    const sets: AeMediaSet[] = setIds.map((id) => id === 'default'
      ? { id: 'default', name: st.defaultMediaSetName || $t('素材'), pick: st.pick, segs: structuredClone(st.segs), order: st.order, analyze: st.analyze, lead: st.lead ? structuredClone(st.lead) : null }
      : structuredClone(st.mediaSets?.find((s) => s.id === id))).filter((x): x is AeMediaSet => !!x);
    const copiedJoints = getJointCards().filter((c) => jointIds.includes(c.id)).map((c) => structuredClone(c));
    const copiedLoose = loose.filter((b) => looseIds.includes(b.id)).map((b) => ({ ...b }));
    const kinds = [sets.length > 0, copiedJoints.length > 0, copiedLoose.length > 0].filter(Boolean).length;
    if (kinds > 1) {
      boardClipboard = { kind: 'multi', mediaSets: sets, jointCards: copiedJoints, loose: copiedLoose };
      return;
    }
    if (sets.length) { boardClipboard = { kind: 'mediaSets', items: sets }; return; }
    if (copiedJoints.length) { boardClipboard = { kind: 'jointCards', items: copiedJoints }; return; }
    if (copiedLoose.length) { boardClipboard = { kind: 'loose', items: copiedLoose }; return; }
    const zoneId = !overrideSetId && !overrideJointId ? (curSel.find((k) => k.startsWith('zone:'))?.slice(5) ?? (sel?.kind === 'column' ? sel.zoneId : undefined)) : undefined;
    if (zoneId) {
      const z = zones.find((x) => x.id === zoneId);
      if (z) {
        const b = filledZone(z, zoneTemplate(st));
        boardClipboard = { kind: 'zone', zone: { cuts: structuredClone(b.cuts), tr: structuredClone(b.tr), speed: structuredClone(b.speed), fx: structuredClone(b.fx), ...(z.mediaSetId ? { mediaSetId: z.mediaSetId } : {}) } };
      }
    }
  };
  const pasteBoard = (atX?: number, atY?: number) => {
    const clip = boardClipboard;
    if (!clip) return;
    const st = useAutoEdit.getState();
    const sel = useAeBoardEdit.getState().selection;
    const curSel = selectedNodesRef.current;
    if (clip.kind === 'section') {
      if (sel?.kind === 'cell' && sel.row === clip.row) {
        void editZoneCells(() => editZones((list) => list.map((z) => z.id === sel.zoneId && !blockLocked(z, clip.row, board?.locks)
          ? pasteZoneSection(z, clip) : z)), clip.row);
      }
      return;
    }
    if (clip.kind === 'piece') {
      const zTarget = atX === undefined ? (sel?.kind === 'column' ? sel.zoneId : curSel.find((k) => k.startsWith('zone:'))?.slice(5)) : undefined;
      const jTarget = atX === undefined ? (sel?.kind === 'joint' ? sel.zoneId : curSel.find((k) => k.startsWith('joint:'))?.slice(6)) : undefined;
      if (jTarget && (clip.piece.kind === 'pop' || clip.piece.kind === 'speed')) {
        insertBlock({ ...clip.piece, fromZone: undefined, fromJoint: undefined, detachedId: undefined }, jTarget, undefined, true);
        return;
      }
      if (zTarget && clip.piece.kind !== 'pop') {
        insertBlock({ ...clip.piece, fromZone: undefined, fromJoint: undefined, detachedId: undefined }, zTarget);
        return;
      }
      duplicatePiece(clip.piece, atX, atY);
      return;
    }
    if (clip.kind === 'zone') {
      const targetZoneIds = [...new Set([
        ...curSel.filter((k) => k.startsWith('zone:')).map((k) => k.slice(5)),
        ...(sel?.kind === 'column' ? [sel.zoneId] : []),
      ])];
      if (targetZoneIds.length) {
        void editZoneCells(() => editZones((list) => list.map((z) => targetZoneIds.includes(z.id) ? { ...z, ...structuredClone(clip.zone) } : z)), 'all');
      }
      return;
    }
    const setsToPaste = clip.kind === 'mediaSets' ? clip.items : clip.kind === 'multi' ? clip.mediaSets ?? [] : [];
    const jointsToPaste = clip.kind === 'jointCards' ? clip.items : clip.kind === 'multi' ? clip.jointCards ?? [] : [];
    const looseToPaste = clip.kind === 'loose' ? clip.items : clip.kind === 'multi' ? clip.loose ?? [] : [];
    const nextSel: string[] = [];
    const nextPos = { ...positions };
    let posChanged = false;
    if (setsToPaste.length) {
      const cur = st.mediaSets ?? [];
      const added: AeMediaSet[] = [];
      setsToPaste.forEach((ms, i) => {
        const id = uid();
        added.push({ ...structuredClone(ms), id, name: `${ms.name} ${$t('複製')}`, segs: ms.segs.map((g) => ({ ...g, id: uid() })) });
        const srcIdx = ms.id === 'default' ? 0 : mediaSets.findIndex((s) => s.id === ms.id);
        const srcBox = mediaBox(ms.id, Math.max(0, srcIdx));
        const targetIdx = mediaSets.length + i;
        const baseTop = 400 + targetIdx * 440;
        const targetLeft = atX ?? srcBox.left + 36;
        const targetTop = atY ?? srcBox.top + 36;
        nextPos[`${scope}:footage:${id}`] = { x: targetLeft - (emptyMessage ? 0 : -380), y: targetTop - baseTop };
        posChanged = true;
        nextSel.push(`footage:${id}`);
      });
      useAutoEdit.getState().set({ mediaSets: [...cur, ...added] });
    }
    if (jointsToPaste.length) {
      const cur = getJointCards();
      const added: AeJointCard[] = [];
      jointsToPaste.forEach((c, i) => {
        const id = uid();
        const baseName = c.name || $t('段落進場');
        const copy: AeJointCard = {
          ...structuredClone(c),
          id,
          zoneId: undefined,
          name: `${baseName} ${$t('複製')}`,
        };
        const srcBox = jointBox(c);
        const targetLeft = (atX ?? srcBox.left + 36) + 24 * i;
        const targetTop = (atY ?? srcBox.top + 36) + 24 * i;
        nextPos[`${scope}:joint:${id}`] = { x: targetLeft, y: targetTop - JOINT_TOP };
        posChanged = true;
        added.push(copy);
        nextSel.push(`joint:${id}`);
      });
      commitJointCards([...cur, ...added], false);
    }
    if (posChanged) {
      setPositions(nextPos);
      localStorage.setItem(POS_KEY, JSON.stringify(nextPos));
    }
    if (looseToPaste.length) {
      const added = looseToPaste.map((b, i) => {
        const id = uid();
        nextSel.push(`loose:${id}`);
        const baseX = b.x || 120, baseY = b.y || 120;
        return { ...b, id, x: (atX ?? baseX + 24) + 24 * i, y: (atY ?? baseY + 24) + 24 * i };
      });
      setLoose((list) => [...list, ...added]);
    }
    if (nextSel.length) {
      selectedNodesRef.current = nextSel;
      setSelectedNodes(nextSel);
      if (nextSel.length === 1 && nextSel[0].startsWith('joint:')) select({ kind: 'joint', zoneId: nextSel[0].slice(6) });
      else select(null);
    }
  };
  const duplicateSelected = (overrideSetId?: string, overrideJointId?: string) => {
    const sel = useAeBoardEdit.getState().selection;
    if (!overrideSetId && !overrideJointId && selectedPiece) {
      duplicatePiece(selectedPiece);
      return;
    }
    if (!overrideSetId && !overrideJointId && sel?.kind === 'column') {
      const z = zones.find((x) => x.id === sel.zoneId);
      if (z && z.t1 - z.t0 > 0.25) {
        const mid = (z.t0 + z.t1) / 2, id = uid();
        const b = filledZone(z, zoneTemplate(useAutoEdit.getState()));
        void editZoneCells(() => editZones((list) => splitZone(list, z.id, mid, id).map((item) => item.id === id ? { ...item, cuts: structuredClone(b.cuts), tr: structuredClone(b.tr), speed: structuredClone(b.speed), fx: structuredClone(b.fx), ...(z.mediaSetId ? { mediaSetId: z.mediaSetId } : {}) } : item)), 'all');
        return;
      }
    }
    copySelected(overrideSetId, overrideJointId);
    pasteBoard();
  };
  const deleteSelectedBoard = () => {
    if (selectedPiece) {
      if (selectedPiece.zoneId) {
        const z = zones.find((item) => item.id === selectedPiece.zoneId);
        const k = selectedPiece.kind;
        if (z && k !== 'pop' && !blockLocked(z, k, board?.locks)) {
          const block = filledZone(z, zoneTemplate(useAutoEdit.getState()));
          if (k === 'fx') {
            void editZoneCells(() => editZones((list) => list.map((item) => item.id === z.id ? { ...item, fx: block.fx.filter((r) => r.moduleId !== selectedPiece.value) } : item)), 'fx');
          } else {
            const w = { ...block[k].w };
            delete w[selectedPiece.value as keyof typeof w];
            void editZoneCells(() => editZones((list) => list.map((item) => item.id === z.id ? { ...item, [k]: { ...block[k], w: withWildcardAuto(w, k === 'tr') } } : item)), k);
          }
        }
      } else if (selectedPiece.jointId) {
        const curList = getJointCards();
        const j = curList.find((c) => c.id === selectedPiece.jointId);
        if (j && !j.locked) {
          commitJointCards(curList.map((c) => c.id === j.id ? (selectedPiece.kind === 'pop' ? { ...c, pop: {} } : { ...c, speed: {} }) : c), !!j.zoneId);
        }
      }
      setSelectedPiece(null);
      return true;
    }
    const curSel = selectedNodesRef.current;
    const looseIds = new Set(curSel.filter((k) => k.startsWith('loose:')).map((k) => k.slice(6)));
    if (selectedLoose) looseIds.add(selectedLoose);
    const setIds = curSel.filter((k) => k.startsWith('footage:') && k !== 'footage:default').map((k) => k.slice(8));
    const jointIds = curSel.filter((k) => k.startsWith('joint:')).map((k) => k.slice(6));
    const zoneIds = curSel.filter((k) => k.startsWith('zone:')).map((k) => k.slice(5)).filter((id) => zones.findIndex((z) => z.id === id) > 0);
    if (looseIds.size || setIds.length || jointIds.length || zoneIds.length) {
      if (looseIds.size) { setLoose((list) => list.filter((b) => !looseIds.has(b.id))); setSelectedLoose(null); }
      for (const id of setIds) removeMediaSet(id);
      if (jointIds.length) {
        const curList = getJointCards();
        const rerender = curList.some((c) => jointIds.includes(c.id) && !!c.zoneId);
        commitJointCards(curList.filter((c) => !jointIds.includes(c.id)), rerender);
      }
      for (const id of zoneIds) {
        const z = zones.find((x) => x.id === id);
        if (z && !blockLocked(z, 'cuts', board?.locks) && !z.locks?.includes('all')) void editZoneCells(() => editZones((list) => deleteZone(list, id)), 'cuts');
      }
      selectNode(null);
      return true;
    }
    return false;
  };
  const keyHandlerRef = useRef<(e: KeyboardEvent) => boolean>(() => false);
  keyHandlerRef.current = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return false;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'c') { e.preventDefault(); copySelected(); return true; }
    if (mod && k === 'v') { e.preventDefault(); pasteBoard(); return true; }
    if (mod && k === 'd') { e.preventDefault(); duplicateSelected(); return true; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && deleteSelectedBoard()) { e.preventDefault(); return true; }
    return false;
  };
  useEffect(() => onScopeKey('aeboard', (e) => keyHandlerRef.current(e)), []);
  const startCanvasPan = (e: React.PointerEvent<HTMLElement>) => {
    let lastDx = 0, lastDy = 0;
    dragPan(e.nativeEvent, (dx, dy) => {
      const cur = cameraRef.current;
      const next = { ...cur, x: cur.x + dx - lastDx, y: cur.y + dy - lastDy };
      lastDx = dx; lastDy = dy;
      cameraRef.current = next;
      applyCameraDOM(next);
    }, () => useLayout.getState().set({ aebCanvas: cameraRef.current }));
  };
  const onViewportPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      e.preventDefault();
      e.stopPropagation();
      startCanvasPan(e);
    }
  };
  const onViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (!target.closest('input, textarea, select, button')) e.currentTarget.focus();
    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      startCanvasPan(e);
      return;
    }
    const isBg = e.target === e.currentTarget || target.classList.contains('aeb-canvas-content') || target.classList.contains('aeb-canvas-links');
    if (e.button === 0 && isBg) {
      const vr = viewport.current!.getBoundingClientRect();
      const toCanvas = (cx: number, cy: number) => ({
        x: (cx - vr.left - cameraRef.current.x) / cameraRef.current.zoom,
        y: (cy - vr.top - cameraRef.current.y) / cameraRef.current.zoom,
      });
      const x0 = e.clientX, y0 = e.clientY;
      const p0 = toCanvas(x0, y0);
      let moved = false;
      didPan.current = false;
      const hitTest = (p1: Point) => {
        const mx0 = Math.min(p0.x, p1.x), mx1 = Math.max(p0.x, p1.x);
        const my0 = Math.min(p0.y, p1.y), my1 = Math.max(p0.y, p1.y);
        const hit: string[] = [];
        mediaSets.forEach((ms, idx) => {
          const box = mediaBox(ms.id, idx);
          if (box.left < mx1 && box.left + box.width > mx0 && box.top < my1 && box.top + box.height > my0) hit.push(`footage:${ms.id}`);
        });
        displayZones.forEach((z, i) => {
          if (layout[i]) {
            const pos = position(`zone:${z.id}`), zw = layout[i].width, zh = heightFor(z) ?? 320;
            const zl = layout[i].left + pos.x, zt = ZONE_TOP + pos.y;
            if (zl < mx1 && zl + zw > mx0 && zt < my1 && zt + zh > my0) hit.push(`zone:${z.id}`);
          }
        });
        jointCards.forEach((card) => {
          const jb = jointBox(card);
          if (jb.left < mx1 && jb.left + jb.width > mx0 && jb.top < my1 && jb.top + jb.height > my0) hit.push(`joint:${card.id}`);
        });
        loose.forEach((b) => {
          const bw = b.width ?? 320, bh = 28;
          if (b.x < mx1 && b.x + bw > mx0 && b.y < my1 && b.y + bh > my0) hit.push(`loose:${b.id}`);
        });
        selectedNodesRef.current = hit;
        setSelectedNodes(hit);
        const looseHits = hit.filter((k) => k.startsWith('loose:'));
        setSelectedLoose(looseHits.length === 1 ? looseHits[0].slice(6) : null);
        setSelectedPiece(null);
      };
      const move = (ev: PointerEvent) => {
        if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        if (!moved) { moved = true; didPan.current = true; }
        const p1 = toCanvas(ev.clientX, ev.clientY);
        setMarquee({ x0: p0.x, y0: p0.y, x1: p1.x, y1: p1.y });
        hitTest(p1);
      };
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
        setMarquee(null);
        if (moved) hitTest(toCanvas(ev.clientX, ev.clientY));
      };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    }
  };

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const scrollBox = (e.target as HTMLElement).closest<HTMLElement>('.ae-segs, .ae-cols, .aeb-card-fields');
      if (scrollBox && !e.ctrlKey && scrollBox.scrollHeight > scrollBox.clientHeight + 2) return;
      e.preventDefault();
      const cur = cameraRef.current;
      let next: typeof cur;
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        next = { ...cur, x: cur.x - (e.shiftKey ? e.deltaY : e.deltaX) };
      } else {
        const r = el.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
        const z = Math.max(.05, Math.min(2.5, cur.zoom * Math.exp(-e.deltaY * .001))), k = z / cur.zoom;
        next = { zoom: z, x: px - (px - cur.x) * k, y: py - (py - cur.y) * k };
      }
      cameraRef.current = next;
      applyCameraDOM(next);
      if (wheelCommitRef.current) clearTimeout(wheelCommitRef.current);
      wheelCommitRef.current = window.setTimeout(() => { wheelCommitRef.current = null; useLayout.getState().set({ aebCanvas: cameraRef.current }); }, 120);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const drawnLinks = linkPaths();
  return <div className="aeb-canvas-shell">
    <div ref={viewport} className={`aeb-canvas-viewport ae-segs-drop ${panning ? 'panning' : ''}`} tabIndex={0}
      style={{ backgroundPosition: `${cameraRef.current.x}px ${cameraRef.current.y}px`, backgroundSize: `${gridStep(cameraRef.current.zoom)}px ${gridStep(cameraRef.current.zoom)}px` }}
      onPointerDownCapture={onViewportPointerDownCapture}
      onMouseDownCapture={(e) => { if (e.button === 1) e.preventDefault(); }}
      onAuxClickCapture={(e) => { if (e.button === 1) e.preventDefault(); }}
      onPointerDown={onViewportPointerDown}
      onContextMenu={(e) => { if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains('aeb-canvas-content')) return;
        e.preventDefault(); const r = e.currentTarget.getBoundingClientRect();
        const cam = cameraRef.current;
        const sx = e.clientX, sy = e.clientY;
        const x = (sx - r.left - cam.x) / cam.zoom, y = (sy - r.top - cam.y) / cam.zoom;
        const modName = (id: string) => displayName(useStore.getState().modules.find((m) => m.id === id)?.name ?? fxCombo(id)?.name ?? id);
        const otherRemaps = useStore.getState().modules.filter((m) => m.kind === 'remap' && m.id !== 'remap-beat' && m.id !== 'remap-none' && !beatVariantOf(m.id));
        const animPresets = usePrefs.getState().animPresets;
        openMenu(sx, sy, [
          { label: $t('新增素材集合'), action: () => addMediaSet(x, y) },
          { label: $t('新增段落進場'), disabled: !view, action: () => addJointCard(x, y) },
          { label: $t('貼上'), shortcut: 'Ctrl+V', disabled: !boardClipboard || (boardClipboard.kind !== 'mediaSets' && boardClipboard.kind !== 'jointCards' && boardClipboard.kind !== 'loose' && boardClipboard.kind !== 'multi' && boardClipboard.kind !== 'piece'), action: () => pasteBoard(x, y) },
          { separator: true },
          { label: $t('轉場'), action: () => openPicker(null, $t('轉場'), (close) => (
            <ModuleLibrary kind="transition" onPick={(id) => { addBlock('tr', id, modName(id), x, y); close(); }} />
          ), { x: sx, y: sy }) },
          { label: $t('特效'), action: () => openPicker(null, $t('特效'), (close) => (
            <ModuleLibrary kind="effect" allowCombos onPick={(id) => { addBlock('fx', id, modName(id), x, y); close(); }} />
          ), { x: sx, y: sy }) },
          { label: $t('變速'), action: () => openPicker(null, $t('變速'), (close) => (
            <div className="aeb-picker-list">
              {SPEED_VARIANTS.map((v) => (
                <button key={v} type="button" onPointerDown={(e) => startLibraryDrag(e,
                  { kind: 'module', id: beatModuleId(v), moduleKind: 'remap' }, $t(SPEED_NAMES[v]))}
                  onClick={() => { addBlock('speed', v, $t(SPEED_NAMES[v]), x, y); close(); }}>
                  {kindIcon('speed', 13)}<span>{$t(SPEED_NAMES[v])}</span>
                </button>
              ))}
              {otherRemaps.map((m) => {
                const label = displayName(m.name);
                return <button key={m.id} type="button" onPointerDown={(e) => startLibraryDrag(e,
                  { kind: 'module', id: m.id, moduleKind: 'remap' }, label)}
                  onClick={() => { addBlock('speed', m.id, label, x, y); close(); }}>
                  {kindIcon('speed', 13)}<span>{label}</span>
                </button>;
              })}
            </div>
          ), { w: 220, x: sx, y: sy }) },
          { label: $t('跳出動畫'), submenu: [
            ...ANIM_GROUPS.map((g) => ({ label: g.label(), submenu: g.items.map((v) => ({
              label: templateName(v)!, action: () => addBlock('pop', v, templateName(v)!, x, y),
            })) })),
            ...(animPresets.length ? [{ label: $t('我的動畫'), submenu: animPresets.map((p) => ({
              label: p.name, action: () => addBlock('pop', `my:${p.id}`, p.name, x, y),
            })) }] : []),
          ] },
          { separator: true },
          { label: $t('重抽自動的'), disabled: !board || useAutoEditRun.getState().running, action: () => board && void editBoard(board, { cuts: true, shots: true, tr: true, fx: true }) },
          { label: $t('全部重抽'), disabled: !board || useAutoEditRun.getState().running, action: () => board && void editBoard(board, { all: true }) },
          { separator: true },
          { label: $t('符合畫面'), action: fit },
          { label: $t('重設方塊位置與大小'), action: () => {
            const nextPos = Object.fromEntries(Object.entries(positions).filter(([key]) => !key.startsWith(`${scope}:`)));
            setPositions(nextPos); localStorage.setItem(POS_KEY, JSON.stringify(nextPos));
            const nextSize = Object.fromEntries(Object.entries(sizes).filter(([key]) => !key.startsWith(`${scope}:`)));
            setSizes(nextSize); localStorage.setItem(SIZE_KEY, JSON.stringify(nextSize));
          } },
        ]);
      }}
      onDoubleClick={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('aeb-canvas-content')) fit(); }}
      onClick={(e) => { if (didPan.current) { didPan.current = false; return; }
        if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('aeb-canvas-content')) selectNode(null); }}>
      <div ref={contentRef} className="aeb-canvas-content" style={{ transform: `translate3d(${cameraRef.current.x}px, ${cameraRef.current.y}px, 0) scale(${cameraRef.current.zoom})` }}>
        {mediaSets.map((ms, idx) => {
          const box = mediaBox(ms.id, idx);
          const isDefault = ms.id === defaultMediaSetId;
          return <CanvasBlock key={ms.id} className={`aeb-settings-card aeb-footage-card ${isDefault ? 'is-default' : ''}`}
            dataAttrs={{ 'data-media-set-id': ms.id }}
            style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
            selected={selectedNodes.includes(`footage:${ms.id}`)}
            onSelect={(add) => selectNode(`footage:${ms.id}`, add)}
            onFocusCanvas={focusCanvas}
            onContextMenu={(e) => openMenu(e.clientX, e.clientY, [
              { label: $t('重新命名'), action: () => setRenamingSet(ms.id) },
              { label: $t('複製'), shortcut: 'Ctrl+C', action: () => copySelected(ms.id) },
              ...(ms.id !== 'default' ? [{ separator: true as const }, { label: $t('刪除'), shortcut: 'Del', danger: true, action: () => removeMediaSet(ms.id) }] : []),
            ])}
            ports={!emptyMessage && <button type="button" className={`aeb-link-port right ${mediaLink?.kind === 'media' && mediaLink.hoverMediaId === ms.id ? 'active' : ''}`}
              title={$t('拖曳連線到分段或軌道')}
              onPointerDown={(e) => startPortLink('media', ms.id, box.left + box.width, box.top + box.height / 2, e)} />}
            resize={<ResizeHandles onStart={(dir, e) => resizeNode(box.key, dir, box.width, e, 760, 220)} />}>
            <header className="aeb-settings-title" title={$t('拖曳移動')} onPointerDown={(e) => { moveBlock(box.key, e); focusCanvas(); }}>
              <GripVertical size={13} /><Film size={13} className="aeb-kind-icon" />
              {renamingSet === ms.id ? <input className="text-input aeb-footage-rename" autoFocus defaultValue={ms.name}
                onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') setRenamingSet(null); }}
                onBlur={(e) => { renameMediaSet(ms.id, e.currentTarget.value); setRenamingSet(null); }} />
                : <strong onDoubleClick={(e) => { e.stopPropagation(); setRenamingSet(ms.id); }}>{ms.name}</strong>}
              {isDefault && <span className="aeb-media-default-badge">{$t('預設')}</span>}
              <span className="spacer" />
              {ms.id !== 'default' && <button className="aeb-card-icon" title={$t('刪除素材集合')} onClick={(e) => { e.stopPropagation(); removeMediaSet(ms.id); }}><X size={13} /></button>}
            </header>
            <div className="aeb-settings-body"><MemoFootagePanel setId={ms.id} /></div>
          </CanvasBlock>;
        })}
        {emptyMessage && <div className="aeb-empty-hint" style={{ left: footageLeft + footageWidth + 32, top: footageTop }}>{emptyMessage}</div>}
        {!emptyMessage && <>
        <svg ref={linksRef} className="aeb-canvas-links" width={canvasWidth} height={ZONE_TOP + 150} aria-hidden="true">
          {view && media && <path data-link-footage="1" d={drawnLinks.footage} />}
          {segmentZones.map((z) => {
            return !z.unlinked && !segmentZones.find((root) => root.id === z.groupId)?.unlinked && <path key={z.id} className="aeb-link-interactive" data-link-zone={z.id}
              onClick={(e) => { e.stopPropagation(); removeZoneLink(z.id); }}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); openMenu(e.clientX, e.clientY, [{ label: $t('移除連線'), action: () => removeZoneLink(z.id) }]); }}
              d={drawnLinks.zones[z.id]} />;
          })}
          {displayZones.filter((z) => !z.groupId).map((z) => {
            const setIdx = z.mediaSetId ? mediaSets.findIndex((s) => s.id === z.mediaSetId) : -1;
            const srcBox = setIdx >= 0 ? mediaBox(mediaSets[setIdx].id, setIdx) : null;
            return srcBox && <path key={z.id} className="aeb-media-link aeb-link-interactive" data-link-zone-media={z.id}
                onClick={(e) => { e.stopPropagation(); void editZoneCells(() => editZones((list) => list.map((item) => item.id === z.id ? (() => { const { mediaSetId: _, ...rest } = item; return rest; })() : item)), 'shots'); }}
                onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); openMenu(e.clientX, e.clientY, [{ label: $t('移除連線'), action: () => void editZoneCells(() => editZones((list) => list.map((item) => item.id === z.id ? (() => { const { mediaSetId: _, ...rest } = item; return rest; })() : item)), 'shots') }]); }}
                d={drawnLinks.media[z.id]} />;
          })}
          {jointCards.map((card) => {
            const zIdx = card.zoneId ? segmentZones.findIndex((d, i) => i > 0 && d.id === card.zoneId) : -1;
            if (zIdx < 1) return null;
            const z = segmentZones[zIdx];
            const b0 = source && view ? zoneBeat(z.t0, source.beats, view.song.b) : 0;
            const b1 = source && view ? zoneBeat(z.t1, source.beats, view.song.b) : 0;
            const root = z.groupId ? segmentZones.find((candidate) => candidate.id === z.groupId) ?? z : z;
            const statusInfo = jointLinkStatus({
              card, beat: b0,
              zoneSkipped: !!z.unlinked || !!root.unlinked || b1 - b0 < 0.25,
              plan, popOn: stPopOn, popsPer32: stPopsPer32, popVariants: stPopVariants, speedOn: stSpeedOn,
            });
            const updateHover = (e: React.PointerEvent<SVGPathElement>) => {
              if (statusInfo.status === 'ok' || !statusInfo.reason || !viewport.current) { setHoveredJointLink(null); return; }
              const vr = viewport.current.getBoundingClientRect();
              setHoveredJointLink({ cardId: card.id, x: e.clientX - vr.left, y: e.clientY - vr.top, reason: statusInfo.reason, status: statusInfo.status });
            };
            return <path key={`jl:${card.id}`}
              className={`aeb-joint-link aeb-link-interactive ${statusInfo.status !== 'ok' ? `is-${statusInfo.status}` : ''}`}
              data-link-joint={card.id}
              onPointerEnter={updateHover}
              onPointerMove={updateHover}
              onPointerLeave={() => setHoveredJointLink((cur) => cur?.cardId === card.id ? null : cur)}
              onClick={(e) => { e.stopPropagation(); setHoveredJointLink(null); setJointLink(card.id, undefined); }}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setHoveredJointLink(null); openMenu(e.clientX, e.clientY, [{ label: $t('移除連線'), action: () => setJointLink(card.id, undefined) }]); }}
              d={drawnLinks.joints[card.id]}>
              {statusInfo.reason && <title>{statusInfo.reason}</title>}
            </path>;
          })}
          {mediaLink && <path className="aeb-link-draft" d={mediaLink.kind === 'joint' || mediaLink.kind === 'zone' ? bezierV(mediaLink.x0, mediaLink.y0, mediaLink.x1, mediaLink.y1, mediaLink.dir) : bezierH(mediaLink.x0, mediaLink.y0, mediaLink.x1, mediaLink.y1, mediaLink.dir)} />}
        </svg>
        {view && media && <CanvasBlock className="aeb-track-stack ae-song-drop"
          style={{ left: trackX, top: trackY, width: trackWidth, height: trackH }}
          selected={selectedNodes.includes('track')}
          dragging={draggingNode === 'track'}
          onSelect={(add) => selectNode('track', add)}
          onFocusCanvas={focusCanvas}
          onContextMenu={(e) => openMenu(e.clientX, e.clientY, [
            { label: $t('重抽自動的'), disabled: !board || useAutoEditRun.getState().running, action: () => board && void editBoard(board, { cuts: true, shots: true, tr: true, fx: true }) },
            { label: $t('全部重抽'), disabled: !board || useAutoEditRun.getState().running, action: () => board && void editBoard(board, { all: true }) },
          ])}
          ports={<>
            <button type="button" className={`aeb-link-port left ${mediaLink?.kind === 'media' && mediaLink.hoverTrackMedia ? 'active' : ''}`}
              title={$t('拖曳連線到素材集合')}
              onPointerDown={(e) => startPortLink('track-media', undefined, trackX, trackY + trackH / 2, e)} />
            {segmentZones.map((z, i) => <React.Fragment key={z.id}>
              {i > 0 && <button type="button" className={`aeb-link-port top ${mediaLink?.kind === 'joint' && mediaLink.hoverTrackJointId === z.id ? 'active' : ''}`}
                style={{ left: timeX(z.t0) - trackX - 7 }}
                title={$t('拖曳連線到段落進場，或點擊中斷連線')}
                onPointerDown={(e) => startPortLink('track-joint', z.id, timeX(z.t0), trackY, e, () => {
                  const linked = jointCards.find((c) => c.zoneId === z.id);
                  if (linked) setJointLink(linked.id, undefined);
                })} />}
              <button type="button" className={`aeb-link-port bottom ${mediaLink?.kind === 'zone' && mediaLink.hoverTrackZoneId === z.id ? 'active' : ''}`}
                style={{ left: timeX((z.t0 + z.t1) / 2) - trackX - 7 }}
                title={$t('拖曳連線到分段')}
                onPointerDown={(e) => startPortLink('track-zone', z.id, timeX((z.t0 + z.t1) / 2), trackY + trackH, e)} />
            </React.Fragment>)}
          </>}
          resize={<ResizeHandles onStart={(dir, e) => resizeNode('track', dir, trackWidth, e, 4000, 250)} />}>
          <header className="aeb-track-title" title={$t('拖曳整塊')} onPointerDown={(e) => { moveBlock('track', e); focusCanvas(); }}>
            <GripVertical size={14} /><Music size={14} className="aeb-kind-icon" /><strong>{$t('音樂')} · {media.name}</strong>
            <span>{clock(trim?.edge === 'a' ? trim.time : view.song.a)} – {clock(trim?.edge === 'b' ? trim.time : view.song.b)}</span>
          </header>
          <div className="aeb-media-lanes">
            {source && <EnergyRuler source={source} music={view.music} a={trim?.edge === 'a' ? trim.time : view.song.a}
              b={trim?.edge === 'b' ? trim.time : view.song.b} width={trackWidth - 38} shape={shape}
              onShape={(next) => { void applySettings({ shape: next }, 'fresh'); }} onScrub={scrubMusic} />}
            <article className="aeb-music-block">
              <div className="aeb-music-timeline" onPointerDown={scrubMusic}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (!source || board?.locks?.includes('cuts')) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  const raw = editBeatAtTime(source, Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (view.song.b - view.song.a));
                  void changeCut(snapBeat(raw, source.beats.length, e.altKey), false);
                }}
                onContextMenu={(e) => {
                  e.preventDefault(); e.stopPropagation(); if (!source) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  const beat = snapBeat(editBeatAtTime(source, Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (view.song.b - view.song.a)), source.beats.length, e.altKey);
                  const exists = (board?.cuts ?? []).some((b) => Math.abs(b - beat) <= .125);
                  openMenu(e.clientX, e.clientY, [{ label: $t(exists ? '移除切點' : '新增切點'),
                    disabled: !!board?.locks?.includes('cuts'), action: () => void changeCut(beat, exists) }]);
                }}>
                <MusicWave media={media} a={trim?.edge === 'a' ? trim.time : view.song.a} b={trim?.edge === 'b' ? trim.time : view.song.b} />
                {source && <div className="aeb-wave-beats">{source.beats.map((beat, i) => {
                  const a = trim?.edge === 'a' ? trim.time : view.song.a, b = trim?.edge === 'b' ? trim.time : view.song.b;
                  const editedTime = view.song.a + source.time(i);
                  if (editedTime < a || editedTime > b) return null;
                  return <i key={i} style={{ left: `${(editedTime - a) / Math.max(.25, b - a) * 100}%` }}
                    title={`${$t('拍')} ${i + 1} · ${beat.t.toFixed(2)}s`} />;
                })}</div>}
                {source && plan && <div className="aeb-wave-cuts">{plan.shots.filter((shot) => shot.b0 > .001).map((shot) =>
                  <i key={shot.b0} style={{ left: `${source.time(shot.b0) / Math.max(.25, view.song.b - view.song.a) * 100}%` }}
                    title={`${$t('切點')} · ${shot.b0.toFixed(2)} ${$t('拍')}（${$t('拖曳移動，按住 Alt 不吸附')}）`}
                    onPointerDown={(e) => startDragCut(shot.b0, e)}
                    onDoubleClick={(e) => e.stopPropagation()} />)}</div>}
                <button className="aeb-music-handle start" title={$t('拖曳音樂方塊開頭')} onPointerDown={(e) => startTrim('a', e)} onClick={(e) => e.stopPropagation()} />
                <button className="aeb-music-handle end" title={$t('拖曳音樂方塊結尾')} onPointerDown={(e) => startTrim('b', e)} onClick={(e) => e.stopPropagation()} />
              </div>
            </article>
            {source && <div ref={playheadRef} className="aeb-song-head" style={{ left: `${source.time(getHead()) / Math.max(.25, view.song.b - view.song.a) * 100}%` }} />}
          </div>
          <ShotTrack seek={seek} />
          <div className="aeb-track-sections">{segmentZones.map((z, i) => <div className="aeb-section-band" key={z.id}
            style={{ left: `${editFraction(z.t0) * 100}%`, width: `${(editFraction(z.t1) - editFraction(z.t0)) * 100}%` }}>
            <span>{String.fromCharCode(65 + i)} · {clock(z.t0)}–{clock(z.t1)}</span>
          </div>)}</div>
        </CanvasBlock>}
        {jointCards.map((card) => {
          const box = jointBox(card);
          const zIdx = card.zoneId ? segmentZones.findIndex((d, i) => i > 0 && d.id === card.zoneId) : -1;
          const z = zIdx > 0 ? segmentZones[zIdx] : undefined;
          const b0 = z && source && view ? zoneBeat(z.t0, source.beats, view.song.b) : 0;
          const b1 = z && source && view ? zoneBeat(z.t1, source.beats, view.song.b) : 0;
          const root = z?.groupId ? segmentZones.find((candidate) => candidate.id === z.groupId) ?? z : z;
          const linkIssue = z ? jointLinkStatus({
            card, beat: b0,
            zoneSkipped: !!z.unlinked || !!root?.unlinked || b1 - b0 < 0.25,
            plan, popOn: stPopOn, popsPer32: stPopsPer32, popVariants: stPopVariants, speedOn: stSpeedOn,
          }) : undefined;
          return <JointCard key={card.id} card={card} left={box.baseLeft} width={box.width} height={sizes[`${scope}:joint:${card.id}`]?.h}
            position={position} moveBlock={moveBlock} draggingNode={draggingNode} onHeight={onJointHeight}
            linkIssue={linkIssue}
            onChange={(next) => {
              const contentChanged = next.pop !== card.pop || next.speed !== card.speed || next.seed !== card.seed || next.cutout !== card.cutout || next.cutouts !== card.cutouts;
              commitJointCards(getJointCards().map((c) => c.id === card.id ? next : c), !!card.zoneId && contentChanged);
            }}
            startPieceDrag={startPieceDrag} pieceDrag={pieceDrag} onResize={resizeNode}
            selectedPiece={selectedPiece} onSelectPiece={(p) => { selectedNodesRef.current = []; setSelectedNodes([]); select(null); setSelectedPiece(p); setSelectedLoose(null); focusCanvas(); }}
            onCopyPiece={copyPiece} onDuplicatePiece={(t) => duplicatePiece(t)}
            isMarqueeSelected={selectedNodes.includes(`joint:${card.id}`)} onFocusCanvas={focusCanvas}
            onSelectNode={(add) => selectNode(`joint:${card.id}`, add)}
            hoverPort={mediaLink?.kind === 'joint' && mediaLink.hoverJointId === card.id}
            onEditMask={setEditingMask}
            onCopy={() => copySelected(undefined, card.id)}
            onDelete={() => removeJointCard(card.id)}
            onStartLink={(e) => startPortLink('joint', card.id, jointCenterX(card), jointBottomY(card), e, () => {
              if (card.zoneId) setJointLink(card.id, undefined);
            })} />;
        })}
        {displayZones.map((z, i) => <ZoneCard key={z.id} zone={z} segments={z.groupId ? [z] : segmentZones.filter((segment) => (segment.groupId ?? segment.id) === z.id)}
            index={i} left={layout[i].left} width={layout[i].width} height={heightFor(z)} getHead={getHead}
            startPieceDrag={startPieceDrag} pieceDrag={pieceDrag} position={position} moveBlock={moveBlock} draggingNode={draggingNode} onResize={resizeNode}
            selectedPiece={selectedPiece} onSelectPiece={(p) => { selectedNodesRef.current = []; setSelectedNodes([]); select(null); setSelectedPiece(p); setSelectedLoose(null); focusCanvas(); }}
            onCopyPiece={copyPiece} onDuplicatePiece={(t) => duplicatePiece(t)}
            hoverTopPort={mediaLink?.kind === 'zone' && mediaLink.hoverZoneId === z.id}
            hoverLeftPort={mediaLink?.kind === 'media' && mediaLink.hoverZoneId === z.id}
            onStartTopLink={(e) => startPortLink('zone-top', z.id, layout[i].left + layout[i].width / 2 + position(`zone:${z.id}`).x, ZONE_TOP + position(`zone:${z.id}`).y, e, () => {
              if (z.groupId) void detachBoardZone(z.id);
              else void editZoneCells(() => editZones((list) => list.map((item) => item.id === z.id ? { ...item, unlinked: item.unlinked ? undefined : true } : item)), 'all');
            })}
            onStartLeftLink={(e) => startPortLink('zone-media', z.id, layout[i].left + position(`zone:${z.id}`).x, ZONE_TOP + position(`zone:${z.id}`).y + 24, e, () => {
              if (z.mediaSetId) void editZoneCells(() => editZones((list) => list.map((item) => item.id === z.id ? (() => { const { mediaSetId: _, ...rest } = item; return rest; })() : item)), 'shots');
            })}
            isMarqueeSelected={selectedNodes.includes(`zone:${z.id}`)} onFocusCanvas={focusCanvas}
            onSelectNode={(add) => selectNode(`zone:${z.id}`, add)} />)}
        </>}
        {loose.map((b) => <div key={b.id}
          data-loose-id={b.id}
          className={`aeb-loose-block aeb-piece ${b.kind} ${b.value === '*' ? 'aeb-random-block' : ''} ${selectedLoose === b.id || selectedNodes.includes(`loose:${b.id}`) ? 'selected' : ''} ${pieceDrag?.token.detachedId === b.id ? 'dragging' : ''}`}
          style={{ left: b.x, top: b.y, width: b.width ?? 320 }}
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
          onPointerDown={(e) => { startPieceDrag({ ...b, detachedId: b.id, fromZone: undefined }, e); if (!(e.target as HTMLElement).closest('input, select, button')) { selectNode(`loose:${b.id}`, e.shiftKey); focusCanvas(); } }}>
          <GripVertical size={12} className="aeb-piece-grip" />
          {kindIcon(b.kind)}
          <span title={b.label}>{b.label}</span>
          {b.kind === 'pop' ? null : b.kind === 'fx' ? <>
            <select className="select" value={b.fx?.when ?? 'cut'} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
              onChange={(e) => setLoose((list) => list.map((item) => item.id === b.id ?
              { ...item, fx: { ...item.fx, moduleId: item.value, when: e.target.value as NonNullable<typeof b.fx>['when'], chance: item.fx?.chance ?? 1 } } : item))}>
              {['beat', 'cut', 'accent', 'drop', 'section'].map((v) => <option key={v} value={v}>{$t(v)}</option>)}
            </select>
            {num((b.fx?.chance ?? 1) * 100, (v) => setLoose((list) => list.map((item) => item.id === b.id ?
              { ...item, fx: { ...item.fx, moduleId: item.value, when: item.fx?.when ?? 'cut', chance: v / 100 } } : item)))}
          </> : <>
            <input aria-label={b.label} type="range" min="0" max="100" step="1" value={b.percent ?? 25}
              onChange={(e) => setLoose((list) => list.map((item) => item.id === b.id ? { ...item, percent: +e.target.value } : item))} />
            <CommitNumber variant="text" value={Math.round(b.percent ?? 25)} min={0} max={100} step={1} decimals={0} suffix="%"
              onCommit={(v) => setLoose((list) => list.map((item) => item.id === b.id ? { ...item, percent: v } : item))} />
          </>}
          <button title={$t('刪除')} onClick={(e) => { e.stopPropagation(); setLoose((list) => list.filter((x) => x.id !== b.id)); setSelectedLoose(null); }}>×</button>
        </div>)}
        {marquee && <div className="aeb-marquee" style={{
          left: Math.min(marquee.x0, marquee.x1), top: Math.min(marquee.y0, marquee.y1),
          width: Math.abs(marquee.x1 - marquee.x0), height: Math.abs(marquee.y1 - marquee.y0),
        }} />}
      </div>
      {hoveredJointLink && (
        <div className={`aeb-joint-tooltip is-${hoveredJointLink.status}`}
          style={{ left: hoveredJointLink.x, top: hoveredJointLink.y }}>
          <AlertTriangle size={13} />
          <span>{hoveredJointLink.reason}</span>
        </div>
      )}
    </div>
    {editingMask && createPortal(<MediaCutoutEditor
      mediaId={editingMask.mediaId}
      time={editingMask.time}
      init={editingMask.fix}
      commitOnClean={editingMask.commitOnClean}
      onCommit={(nextFix) => {
        const list = getJointCards();
        const target = list.find((c) => c.id === editingMask.cardId);
        if (!target || target.locked) return;
        const next = setJointCutout(target, editingMask.slotIdx, {
            mediaId: editingMask.mediaId,
            ...(editingMask.time ? { time: editingMask.time } : {}),
            ...(nextFix.length ? { fix: nextFix } : {}),
          });
        commitJointCards(list.map((c) => c.id === target.id ? next : c), !!target.zoneId,
          { cardId: target.id, slotIdx: editingMask.slotIdx });
      }}
      onClose={() => setEditingMask(null)}
    />, document.body)}
  </div>;
}
