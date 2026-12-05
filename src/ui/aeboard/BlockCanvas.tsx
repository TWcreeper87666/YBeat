import { AeFootagePanel } from '../AutoEditPanel';
import { $t } from '../../i18n';
import { useShallow } from 'zustand/react/shallow';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { AlertTriangle, Film, GripVertical, Lock, Music, X } from 'lucide-react';
import { onScopeKey } from '../keyScope';
import { displayName } from '../../i18n';
import { useStore, uid } from '../../store';
import { captureVideoFrameImage } from '../../engine/media';

import { useAutoEdit, setJointCutout, type AeBlockPool, type AeJointCard, type AePoolKind, type AeZone } from '../../engine/autoEditSettings';
import { jointSubjectSlots } from '../../engine/subjectPop';
import { aeSong, currentZones, editZones, resetZones, songSource, useAutoEditRun, zoneBeat, zoneTime } from '../../engine/autoEditApply';
import { blockLocked, defaultJoint, deleteZone, jointLinkStatus, moveZoneBoundary, splitZone, zoneBoundaryBeat } from '../../engine/aeBlocks';
import { applySettings, connectBoardZones, detachBoardZone, editBoard, editZoneCells, useAeBoardEdit } from '../../engine/aeBoardEdit';

import { openMenu, useLayout } from '../uiStore';
import { dragPan } from '../middlePan';

import { EnergyRuler, MusicWave } from './CanvasMedia';
import { MediaCutoutEditor } from '../CutoutEditor';

import { animDisplayName, isAutoAnim } from '../PopPicker';
import { SPEED_NAMES } from '../../engine/speedRamp';

import { fxCombo, usePrefs } from '../../prefs';

import { useSession } from '../../sessionStore';
import { useTakeScope } from '../takeScope';
import { timelineTimeBeat } from './beatView';


import { type DragPayload } from '../uiStore';
import { beatVariantOf } from '../../engine/beatRemap';

const MemoFootagePanel = React.memo(AeFootagePanel);

import { clock, pieceLabel, JOINT, BETWEEN, PX_PER_SEC, JOINT_TOP, TRACK_TOP, ZONE_TOP, TRACK_H, defaultWidthFor, bezierV, CanvasBlock, ResizeHandles, kindIcon, canvasSizeKind, clampCanvasWidth, clampCanvasHeight, multiKey, NodeZ, type BlockKind, type BlockToken, type LooseBlock, type PieceDrag, type Point, type MoveBlock, type SelectedPiece, type StartResize } from './canvasShared';
import { openBlockPicker } from './blockPicker';

import { ZoneCard } from './ZoneCard';
import { JointCard, type EditingJointMask } from './JointCard';
import { ShotTrack } from './ShotTrack';
import { PoolCards } from './PoolCard';
import { LooseBlock as LooseBlockView } from './LooseBlock';
import { usePieceDrag } from './usePieceDrag';
import { createPieceOperations } from './pieceActions';
import { createMusicGestures, editBeatAtTime, evenSplitItems, snapToTicks } from './musicGestures';
import { boardClipboardRef, createBoardClipboardActions } from './boardClipboard';
import { packLayout, type PackItem } from './packLayout';
export function BlockCanvas({ start, seek, emptyMessage }: { start: number; seek: (beat: number) => void; emptyMessage?: string | null }) {
  const { view, board, plan, prep, select } = useAeBoardEdit(useShallow((s) => ({ view: s.view, board: s.board, plan: s.plan, prep: s.prep, select: s.select })));
  const shape = useAutoEdit((s) => s.shape);
  const takeId = useAutoEdit((s) => s.lastTake?.id);
  const camera = useLayout((s) => s.aebCanvas);
  const viewport = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const linksRef = useRef<SVGSVGElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef(camera);
  const cameraChanged = useRef<(() => void) | null>(null);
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
    cameraChanged.current?.();
  };
  const canvas = useAutoEdit((s) => s.canvas);
  const positions = canvas?.pos ?? {};
  const sizes = canvas?.size ?? {};
  const setPositions = (pos: typeof positions) => {
    const st = useAutoEdit.getState();
    st.set({ canvas: { ...st.canvas, pos } });
  };
  const [draggingNode] = useState<string | null>(null);
  const looseByScope = canvas?.loose ?? {};
  const [selectedLoose, setSelectedLoose] = useState<string | null>(null);
  const [selectedPiece, setSelectedPiece] = useState<SelectedPiece | null>(null);
  const focusCanvas = useCallback(() => viewport.current?.focus({ preventScroll: true }), []);
  const [pieceDrag, setPieceDrag] = useState<PieceDrag | null>(null);
  const [editingMask, setEditingMask] = useState<EditingJointMask | null>(null);
  const [hoveredJointLink, setHoveredJointLink] = useState<{ cardId: string; x: number; y: number; reason: string; status: 'warn' | 'error' } | null>(null);
  const [panning] = useState(false);
  const didPan = useRef(false);
  const [jointHeights, setJointHeights] = useState<Record<string, number>>({});
  const onJointHeight = useCallback((id: string, height: number) => setJointHeights((heights) =>
    heights[id] === height ? heights : { ...heights, [id]: height }), []);
  const [trim, setTrim] = useState<{ edge: 'a' | 'b'; time: number } | null>(null);
  const [boundaryPreview, setBoundaryPreview] = useState<{ id: string; time: number } | null>(null);
  const zones = currentZones().list;
  const segmentZones = zones.map((z, i) => {
    if (boundaryPreview?.id === z.id) return { ...z, t0: boundaryPreview.time };
    if (boundaryPreview && zones[i + 1]?.id === boundaryPreview.id) return { ...z, t1: boundaryPreview.time };
    if (!trim) return z;
    if (trim.edge === 'a' && i === 0) return { ...z, t0: trim.time };
    if (trim.edge === 'b' && i === zones.length - 1) return { ...z, t1: trim.time };
    return z;
  });
  // 方塊被取代時仍留在畫布，只移除舊的音樂連線。
  const displayZones = segmentZones;
  const scope = takeId ?? view?.song.mediaId ?? 'draft';
  const widthFor = (z: AeZone) => clampCanvasWidth('zone', sizes[`${scope}:zone:${z.id}`]?.w ?? defaultWidthFor(z));
  const heightFor = (z: AeZone) => sizes[`${scope}:zone:${z.id}`]?.h == null ? undefined : clampCanvasHeight('zone', sizes[`${scope}:zone:${z.id}`]!.h!);
  let offset = trim?.edge === 'a' && zones[0] ? (trim.time - zones[0].t0) * PX_PER_SEC : 0;
  // 卡片併入其他方塊時，保留每段音樂原本的位置。
  const segmentLayout = segmentZones.map((z) => { const part = { left: offset, width: widthFor(z) }; offset += part.width + BETWEEN; return part; });
  const layout = displayZones.map((z) => segmentLayout[segmentZones.findIndex((segment) => segment.id === z.id)]);
  const canvasWidth = Math.max(200, offset - BETWEEN);
  const trackLeft = segmentLayout[0]?.left ?? 0;
  const trackSize = sizes[`${scope}:track`];
  const trackWidth = clampCanvasWidth('track', trackSize?.w ?? Math.max(320, canvasWidth - trackLeft));
  const trackH = clampCanvasHeight('track', trackSize?.h ?? TRACK_H);
  const loose = looseByScope[scope] ?? [];
  const setLoose = (update: (list: LooseBlock[]) => LooseBlock[]) => {
    const st = useAutoEdit.getState();
    st.set({ canvas: { ...st.canvas, loose: { ...st.canvas?.loose, [scope]: update(st.canvas?.loose?.[scope] ?? []) } } });
  };
  const position = (id: string): Point => {
    const point = positions[`${scope}:${id}`];
    return point && Number.isFinite(point.x) && Number.isFinite(point.y) ? point : { x: 0, y: 0 };
  };

  // 繪製與拖曳共用座標，連線才會跟著端點移動。
  const linkPaths = (moving?: Set<string>, dx = 0, dy = 0) => {
    const shift = (key: string) => moving?.has(key) ? { x: dx, y: dy } : { x: 0, y: 0 };
    const track = shift('track');
    const paths = { zones: {} as Record<string, string>, joints: {} as Record<string, string> };
    segmentZones.forEach((segment) => {
      const rootId = segment.groupId ?? segment.id;
      const i = displayZones.findIndex((z) => z.id === rootId);
      if (i < 0) return;
      const part = layout[i], pos = position(`zone:${rootId}`), delta = shift(`zone:${rootId}`);
      const targetX = part.left + pos.x + delta.x + part.width / 2;
      paths.zones[segment.id] = bezierV(timeX((segment.t0 + segment.t1) / 2) + track.x, trackY + track.y + trackH,
        targetX, ZONE_TOP + pos.y + delta.y);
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
  const updateLinksDOM = (ids: Set<string>, dx: number, dy: number) => {
    const svg = linksRef.current;
    if (!svg) return;
    const paths = linkPaths(ids, dx, dy);
    for (const [zoneId, d] of Object.entries(paths.zones))
      svg.querySelector<SVGPathElement>(`path[data-link-zone="${zoneId}"]`)?.setAttribute('d', d);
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
    const picked = selectedNodesRef.current;
    const draggedId = id === 'footage' ? 'footage:default' : id;
    const ids = picked.length > 1 && picked.includes(draggedId) ? picked : [draggedId];
    const root = contentRef.current;
    const elements = ids.map((item) => root?.querySelector<HTMLElement>(`[data-node="${CSS.escape(item)}"]`) ?? null);
    // 拖曳時用畫布座標算位移：縮放 / 平移畫布時方塊仍跟著游標
    const toCanvas = (cx: number, cy: number) => {
      const r = viewport.current!.getBoundingClientRect(), cam = cameraRef.current;
      return { x: (cx - r.left - cam.x) / cam.zoom, y: (cy - r.top - cam.y) / cam.zoom };
    };
    const x0 = e.clientX, y0 = e.clientY, p0 = toCanvas(x0, y0);
    let cx = x0, cy = y0, dx = 0, dy = 0, moved = false;
    const apply = () => {
      const p = toCanvas(cx, cy);
      dx = p.x - p0.x; dy = p.y - p0.y;
      elements.forEach((el) => { if (el) el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`; });
      updateLinksDOM(new Set(ids), dx, dy);
    };
    const move = (ev: PointerEvent) => {
      cx = ev.clientX; cy = ev.clientY;
      if (!moved && Math.hypot(cx - x0, cy - y0) < 4) return;
      if (!moved) {
        moved = true;
        elements.forEach((el) => el?.classList.add('dragging-node'));
        cameraChanged.current = apply;
      }
      apply();
    };
    const end = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      if (cameraChanged.current === apply) cameraChanged.current = null;
      elements.forEach((el) => {
        if (!el) return;
        if (moved) {
          el.style.left = `${(parseFloat(el.style.left) || 0) + dx}px`;
          el.style.top = `${(parseFloat(el.style.top) || 0) + dy}px`;
        }
        el.style.transform = '';
        el.classList.remove('dragging-node');
      });
      if (moved) {
        const st = useAutoEdit.getState();
        const next = { ...st.canvas?.pos };
        const looseIds = new Set(ids.filter((item) => item.startsWith('loose:')).map((item) => item.slice(6)));
        ids.filter((item) => !item.startsWith('loose:')).forEach((item) => {
          const key = `${scope}:${item === 'footage:default' ? 'footage' : item}`;
          const old = next[key] ?? { x: 0, y: 0 };
          next[key] = { x: old.x + dx, y: old.y + dy };
        });
        st.set({ canvas: { ...st.canvas, pos: next, ...(looseIds.size ? { loose: { ...st.canvas?.loose,
          [scope]: (st.canvas?.loose?.[scope] ?? []).map((b) => looseIds.has(b.id) ? { ...b, x: b.x + dx, y: b.y + dy } : b) } } : {}) } });
      }
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  };

  const resizeNode: StartResize = (id, dir, startWidth, e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const key = `${scope}:${id}`, x0 = e.clientX, y0 = e.clientY;
    const kind = canvasSizeKind(id);
    const nodeEl = (e.currentTarget as HTMLElement).parentElement;
    const startHeight = clampCanvasHeight(kind, sizes[key]?.h ?? nodeEl?.offsetHeight ?? 0);
    const initialPos = positions[key] ?? { x: 0, y: 0 };
    const hasE = dir.includes('e'), hasW = dir.includes('w'), hasS = dir.includes('s'), hasN = dir.includes('n');
    let nextSizes = sizes, nextPos = positions, moved = false;
    const move = (ev: PointerEvent) => {
      const z = cameraRef.current.zoom;
      const dx = (ev.clientX - x0) / z, dy = (ev.clientY - y0) / z;
      const prev = sizes[key] ?? {};
      let w = Math.round(clampCanvasWidth(kind, prev.w ?? startWidth));
      let h = prev.h === undefined ? undefined : Math.round(clampCanvasHeight(kind, prev.h));
      let px = initialPos.x, py = initialPos.y;
      if (hasE) w = Math.round(clampCanvasWidth(kind, startWidth + dx));
      else if (hasW) { w = Math.round(clampCanvasWidth(kind, startWidth - dx)); px = initialPos.x + (startWidth - w); }
      if (hasS) h = Math.round(clampCanvasHeight(kind, startHeight + dy));
      else if (hasN) { h = Math.round(clampCanvasHeight(kind, startHeight - dy)); py = initialPos.y + (startHeight - h); }
      moved = true;
      nextSizes = { ...sizes, [key]: { ...(w ? { w } : {}), ...(h ? { h } : {}) } };
      if (hasW || hasN) nextPos = { ...positions, [key]: { x: px, y: py } };
      if (nodeEl) {
        if (w) nodeEl.style.width = `${w}px`;
        // 第一次拉高度時 React 還沒加上 is-sized，先自己加，清單才會在框內捲動而不是凸出來
        if (h) { nodeEl.style.height = `${h}px`; nodeEl.classList.add('is-sized'); }
        if (hasW || hasN) nodeEl.style.transform = `translate3d(${px - initialPos.x}px, ${py - initialPos.y}px, 0)`;
      }
    };
    const end = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      if (nodeEl && moved) {
        const finalSize = nextSizes[key];
        nodeEl.style.width = `${finalSize?.w ?? Math.round(clampCanvasWidth(kind, startWidth))}px`;
        if (finalSize?.h !== undefined) nodeEl.style.height = `${finalSize.h}px`;
        if (hasW || hasN) {
          const finalPos = nextPos[key] ?? initialPos;
          nodeEl.style.left = `${(parseFloat(nodeEl.style.left) || 0) + finalPos.x - initialPos.x}px`;
          nodeEl.style.top = `${(parseFloat(nodeEl.style.top) || 0) + finalPos.y - initialPos.y}px`;
          nodeEl.style.transform = '';
        }
      }
      if (moved) {
        const st = useAutoEdit.getState();
        st.set({ canvas: { ...st.canvas, size: nextSizes, ...(hasW || hasN ? { pos: nextPos } : {}) } });
      }
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  };

  const footageSize = sizes[`${scope}:footage`];
  const footageWidth = clampCanvasWidth('footage', footageSize?.w ?? 340);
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
    const w = clampCanvasWidth('footage', sz?.w ?? 340), h = clampCanvasHeight('footage', sz?.h ?? 420);
    const shift = position(key);
    return { key, left: (emptyMessage ? 0 : -380) + shift.x, top: 400 + idx * 440 + shift.y, width: w, height: h };
  };
  const stPools = useAutoEdit((s) => s.pools) ?? [];
  const stDefaultPools = useAutoEdit((s) => s.defaultPools);
  const [renamingPool, setRenamingPool] = useState<string | null>(null);
  const poolBox = (pool: AeBlockPool, idx: number) => {
    const key = `pool:${pool.id}`;
    const sz = sizes[`${scope}:${key}`];
    const w = clampCanvasWidth('pool', sz?.w ?? 300);
    const h = sz?.h == null ? undefined : clampCanvasHeight('pool', sz.h);
    const shift = position(key);
    return { key, left: (emptyMessage ? 0 : -380) + shift.x, top: (idx * 220) + shift.y, width: w, height: h };
  };
  const defaultPoolIdFor = (kind: AePoolKind) => {
    const list = stPools.filter((p) => p.kind === kind);
    const cur = stDefaultPools?.[kind];
    return cur && list.some((p) => p.id === cur) ? cur : list[0]?.id;
  };
  const [selectedNodes, setSelectedNodes] = useState<string[]>([]);
  const selectedNodesRef = useRef(selectedNodes);
  selectedNodesRef.current = selectedNodes;
  const stPopVariants = useAutoEdit((s) => s.popVariants);
  const stPopOn = useAutoEdit((s) => s.popOn);
  const stPopsPer32 = useAutoEdit((s) => s.popsPer32);
  const stSpeedOn = useAutoEdit((s) => s.speedOn);
  const jointCards: AeJointCard[] = view?.song.jointCards ?? (
    view ? segmentZones.slice(1).filter((_, index) => !view.song.lockedEntrances?.includes(index + 1)).map((z) => {
      const j = view.song.joints?.[z.id] ?? defaultJoint(stPopVariants);
      return { id: `j_${z.id}`, zoneId: j.on ? z.id : undefined, locked: j.locked, pop: j.pop, speed: j.speed, seed: j.seed };
    }) : []
  );
  const getJointCards = () => {
    const s = aeSong(useStore.getState(), useAutoEdit.getState());
    if (!s) return [];
    if (s.jointCards) return s.jointCards;
    const pops = useAutoEdit.getState().popVariants;
    return currentZones().list.slice(1).filter((_, index) => !s.lockedEntrances?.includes(index + 1)).map((z) => {
      const j = s.joints?.[z.id] ?? defaultJoint(pops);
      return { id: `j_${z.id}`, zoneId: j.on ? z.id : undefined, locked: j.locked, pop: j.pop, speed: j.speed, seed: j.seed } satisfies AeJointCard;
    });
  };
  const entranceLocked = (index: number) => !!view?.song.lockedEntrances?.includes(index);
  const toggleEntranceLock = (index: number) => {
    const song = aeSong(useStore.getState(), useAutoEdit.getState());
    if (!song) return;
    const locked = song.lockedEntrances?.includes(index);
    const lockedEntrances = locked ? song.lockedEntrances?.filter((entry) => entry !== index)
      : [...(song.lockedEntrances ?? []), index];
    const cards = getJointCards();
    void editZoneCells(() => useAutoEdit.getState().set({ song: { ...song,
      lockedEntrances: lockedEntrances?.length ? lockedEntrances : undefined,
      jointCards: locked ? cards : cards.map((card) => card.zoneId === segmentZones[index].id ? { ...card, zoneId: undefined } : card) } }), 'joints');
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
    const w = clampCanvasWidth('joint', sizes[`${scope}:${key}`]?.w ?? JOINT);
    const h = clampCanvasHeight('joint', sizes[`${scope}:${key}`]?.h ?? jointHeights[card.id] ?? 220);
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
    if (posChanged) setPositions(nextPos);
    commitJointCards(next, true);
  };
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  type PortRole = 'track-zone' | 'zone-top' | 'joint' | 'track-joint';
  type LinkDrag = {
    kind: 'zone' | 'joint';
    from: PortRole;
    id?: string;
    x0: number; y0: number; x1: number; y1: number;
    dir: 1 | -1;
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
    const kind: LinkDrag['kind'] = from === 'joint' || from === 'track-joint' ? 'joint' : 'zone';
    const dir: 1 | -1 = from === 'track-zone' || from === 'joint' ? 1 : -1;
    const toCanvas = (cx: number, cy: number) => {
      const r = viewport.current!.getBoundingClientRect();
      return { x: (cx - r.left - cameraRef.current.x) / cameraRef.current.zoom, y: (cy - r.top - cameraRef.current.y) / cameraRef.current.zoom };
    };
    const findHit = (cx: number, cy: number, p: Point): Partial<LinkDrag> => {
      const els = document.elementsFromPoint(cx, cy);
      if (from === 'track-zone') {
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
          if (entranceLocked(i)) continue;
          const z = segmentZones[i], tx = timeX(z.t0), ty = trackY;
          if (Math.hypot(p.x - tx, p.y - ty) <= 32) return { hoverTrackJointId: z.id, x1: tx, y1: ty };
        }
        if (els.some((el) => el.classList.contains('aeb-track-stack')) && id) {
          let best: AeZone | undefined;
          let bestDist = Infinity;
          let bestIndex = -1;
          for (let i = 1; i < segmentZones.length; i++) {
            const z = segmentZones[i], dist = Math.abs(p.x - timeX(z.t0));
            if (dist < bestDist) { bestDist = dist; best = z; bestIndex = i; }
          }
          if (best && !entranceLocked(bestIndex)) return { hoverTrackJointId: best.id, x1: timeX(best.t0), y1: trackY };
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
      if (from === 'track-zone' && id && hit.hoverZoneId) {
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
  const poolKindLabel = (kind: AePoolKind) => $t(kind === 'tr' ? '轉場集合' : kind === 'speed' ? '變速集合' : '動畫集合');
  const addPool = (kind: AePoolKind, atX?: number, atY?: number) => {
    const id = uid();
    const st = useAutoEdit.getState();
    const cur = st.pools ?? [];
    const sameKind = cur.filter((p) => p.kind === kind);
    const idx = cur.length;
    if (atX !== undefined && atY !== undefined) {
      const baseLeft = emptyMessage ? 0 : -380;
      const baseTop = idx * 220;
      const nextPos = { ...positions, [`${scope}:pool:${id}`]: { x: atX - baseLeft, y: atY - baseTop } };
      setPositions(nextPos);
    }
    const nextPool: AeBlockPool = { id, kind, name: `${poolKindLabel(kind)} ${sameKind.length + 1}`, w: {} };
    useAutoEdit.getState().set({
      pools: [...cur, nextPool],
      ...(!st.defaultPools?.[kind] ? { defaultPools: { ...st.defaultPools, [kind]: id } } : {}),
    });
    selectNode(`pool:${id}`);
  };
  const renamePool = (id: string, name: string) => {
    const clean = name.trim();
    if (!clean) return;
    useAutoEdit.getState().set({ pools: (useAutoEdit.getState().pools ?? []).map((p) => (p.id === id ? { ...p, name: clean } : p)) });
  };
  const setDefaultPool = (kind: AePoolKind, id: string) => {
    void editZoneCells(() => {
      useAutoEdit.getState().set({ defaultPools: { ...useAutoEdit.getState().defaultPools, [kind]: id } });
    }, kind);
  };
  const updatePoolWeights = (id: string, w: Record<string, number>) => {
    const st = useAutoEdit.getState();
    const pool = (st.pools ?? []).find((p) => p.id === id);
    if (!pool) return;
    void editZoneCells(() => {
      useAutoEdit.getState().set({ pools: (useAutoEdit.getState().pools ?? []).map((p) => (p.id === id ? { ...p, w } : p)) });
    }, pool.kind);
  };
  const removePool = (id: string) => {
    const st = useAutoEdit.getState();
    const removed = (st.pools ?? []).find((p) => p.id === id);
    if (!removed) return;
    const next = (st.pools ?? []).filter((p) => p.id !== id);
    const nextDef = st.defaultPools ? { ...st.defaultPools } : undefined;
    if (nextDef && nextDef[removed.kind] === id) delete nextDef[removed.kind];
    void editZoneCells(() => {
      useAutoEdit.getState().set({
        pools: next.length ? next : undefined,
        defaultPools: nextDef && Object.keys(nextDef).length ? nextDef : undefined,
      });
      if (removed.kind === 'tr' || removed.kind === 'speed') {
        const row = removed.kind;
        editZones((list) => list.map((z) => {
          if (z.poolIds?.[row] !== id) return z;
          const nextPoolIds = { ...z.poolIds };
          delete nextPoolIds[row];
          return { ...z, poolIds: Object.keys(nextPoolIds).length ? nextPoolIds : undefined };
        }));
      }
      if (removed.kind === 'pop' || removed.kind === 'speed') {
        const key = removed.kind === 'pop' ? 'popPoolId' : 'speedPoolId';
        const cards: AeJointCard[] = getJointCards();
        if (cards.some((c) => c[key] === id)) {
          const curSong = aeSong(useStore.getState(), useAutoEdit.getState());
          if (curSong) useAutoEdit.getState().set({ song: { ...curSong, jointCards: cards.map((c) => c[key] === id ? { ...c, [key]: undefined } : c) } });
        }
      }
    }, removed.kind);
    if (selectedNodesRef.current.includes(`pool:${id}`)) selectNode(null);
  };

  const fit = useCallback(() => {
    const el = viewport.current; if (!el) return;
    let next: typeof camera;
    const nodes = Array.from(contentRef.current?.querySelectorAll<HTMLElement>('.aeb-footage-card, .aeb-pool-card, .aeb-canvas-joint, .aeb-canvas-card[data-ae-zone], .aeb-track-stack, .aeb-loose-block[data-loose-id]') ?? []);
    const minX = Math.min(0, ...nodes.map((node) => node.offsetLeft));
    const minY = Math.min(0, ...nodes.map((node) => node.offsetTop));
    const maxX = Math.max(footageWidth, ...nodes.map((node) => node.offsetLeft + node.offsetWidth));
    const maxY = Math.max(680, ...nodes.map((node) => node.offsetTop + node.offsetHeight));
    const zoom = Math.min(1, Math.max(.05, Math.min((el.clientWidth - 48) / (maxX - minX), (el.clientHeight - 48) / (maxY - minY))));
    next = { zoom, x: (el.clientWidth - (maxX - minX) * zoom) / 2 - minX * zoom, y: (el.clientHeight - (maxY - minY) * zoom) / 2 - minY * zoom };
    cameraRef.current = next;
    applyCameraDOM(next);
    useLayout.getState().set({ aebCanvas: next });
  }, [canvasWidth, emptyMessage, footageWidth]);
  const resetLayout = () => {
    const root = contentRef.current;
    if (!root) return;
    const measured: PackItem[] = [];
    const measure = (id: string, kind: PackItem['kind'], selector: string, w: number, x: number, y: number, group?: string) => {
      const node = root.querySelector<HTMLElement>(selector);
      if (!node) return;
      const oldWidth = node.style.width, oldHeight = node.style.height, oldMin = node.style.minHeight;
      const sized = node.classList.contains('is-sized');
      node.classList.remove('is-sized');
      node.style.width = `${w}px`; node.style.height = 'auto'; node.style.minHeight = '0';
      // 素材集合、音樂的預設高度是固定的，其他方塊照內容自然高度
      const h = kind === 'footage' ? 420 : kind === 'track' ? TRACK_H : clampCanvasHeight(kind, node.offsetHeight);
      measured.push({ id, kind, w, h, x: Number.isFinite(x) ? x : 0, y: Number.isFinite(y) ? y : 0, group });
      node.style.width = oldWidth; node.style.height = oldHeight; node.style.minHeight = oldMin;
      if (sized) node.classList.add('is-sized');
    };
    mediaSets.forEach((ms, idx) => measure(`footage:${ms.id}`, 'footage', `[data-media-set-id="${ms.id}"]`, 350, emptyMessage ? 0 : -380, 400 + idx * 440));
    stPools.forEach((pool, idx) => measure(`pool:${pool.id}`, 'pool', `[data-pool-id="${pool.id}"]`, 310, emptyMessage ? 0 : -380, idx * 220, pool.kind));
    // 重設後尺寸會清掉，分段位置與音樂寬度要用預設寬度重算，不能用目前（可能拉過）的
    let defaultOffset = trackLeft;
    const defaultLefts = segmentZones.map((zone) => { const left = defaultOffset; defaultOffset += clampCanvasWidth('zone', defaultWidthFor(zone)) + BETWEEN; return left; });
    const defaultCanvasWidth = Math.max(200, defaultOffset - BETWEEN);
    const defaultTrackWidth = clampCanvasWidth('track', Math.max(320, defaultCanvasWidth - trackLeft));
    if (view) measure('track', 'track', '.aeb-track-stack', defaultTrackWidth, trackLeft, TRACK_TOP);
    displayZones.forEach((zone) => measure(`zone:${zone.id}`, 'zone', `.aeb-canvas-card[data-ae-zone="${zone.id}"]`, clampCanvasWidth('zone', defaultWidthFor(zone)),
      defaultLefts[segmentZones.findIndex((segment) => segment.id === zone.id)], ZONE_TOP));
    jointCards.forEach((card) => {
      const zone = card.zoneId ? segmentZones.find((z, i) => i > 0 && z.id === card.zoneId) : undefined;
      const base = zone ? trackLeft + 21 + editFraction(zone.t0) * (defaultTrackWidth - 42) - JOINT / 2 : 0;
      measure(`joint:${card.id}`, 'joint', `[data-ae-joint-id="${card.id}"]`, JOINT, base, JOINT_TOP, card.zoneId ? 'linked' : 'unlinked');
    });
    loose.forEach((block) => measure(`loose:${block.id}`, 'loose', `[data-loose-id="${block.id}"]`, 320, block.x, block.y, block.kind));
    const packed = packLayout(measured);
    const nextPos = Object.fromEntries(Object.entries(positions).filter(([key]) => !key.startsWith(`${scope}:`)));
    const nextSize = Object.fromEntries(Object.entries(sizes).filter(([key]) => !key.startsWith(`${scope}:`)));
    const nextLoose = loose.map((block) => ({ ...block, width: 320, ...packed[`loose:${block.id}`] }));
    for (const item of measured) {
      if (item.kind === 'loose') continue;
      const point = packed[item.id];
      nextPos[`${scope}:${item.id === 'footage:default' ? 'footage' : item.id}`] = { x: point.x - item.x, y: point.y - item.y };
    }
    const st = useAutoEdit.getState();
    st.set({ canvas: { ...st.canvas, pos: nextPos, size: nextSize, loose: { ...st.canvas?.loose, [scope]: nextLoose } } });
    requestAnimationFrame(() => fit());
  };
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
    useLayout.getState().set({ aebCanvas: { zoom: .8, x: 24, y: 24 } }); }, [view?.song.mediaId]); // 初始可讀縮放比例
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
  // 對齊 .aeb-track-sections（軌道邊框內縮 20px）。
  const timeX = (time: number) => trackX + 21 + editFraction(time) * (trackWidth - 42);
  const addBlock = (kind: BlockKind, value: string, label: string, x: number, y: number) =>
    setLoose((list) => [...list, { id: uid(), kind, value, label, x, y, width: 320,
      ...(value === '*' ? {} : { percent: 25, weight: 1 }) }]);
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

  const poolDropRef = useRef<(event: Event) => void>(() => {});
  useEffect(() => {
    const drop = (event: Event) => poolDropRef.current(event);
    window.addEventListener('aeb-pool-drop', drop);
    return () => window.removeEventListener('aeb-pool-drop', drop);
  }, []);
  const { insertBlock, detachBlock } = createPieceOperations({ zones, board, getJointCards, updatePoolWeights,
    setLoose, setSelectedLoose, jointBox, addBlock, poolDropRef });
  const startPieceDrag = usePieceDrag({ zones, jointCards, board, getJointCards, setSelectedLoose, setPieceDrag, viewport, cameraRef, cameraChanged, insertBlock, detachBlock });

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
  const { changeCut, evenSplit, startDragCut, scrubMusic, startTrim } = createMusicGestures({
    view, source, prep, board, media, zones, cameraRef, setTrim, selectNode, focusCanvas, seek,
  });
  // ShotTrack 是 memo，傳穩定的函式
  const evenSplitRef = useRef(evenSplit);
  evenSplitRef.current = evenSplit;
  const stableEvenSplit = useCallback((b0: number, b1: number, parts: number) => void evenSplitRef.current(b0, b1, parts), []);
  const boundaryLocked = (index: number) => !!board?.locks?.includes('cuts') || index < 1 ||
    blockLocked(zones[index - 1], 'cuts', board?.locks) || blockLocked(zones[index], 'cuts', board?.locks);
  const boundaryBeat = (raw: number, index: number, alt: boolean) => {
    if (!source || !view) return raw;
    const min = zoneBeat(zones[index - 1].t0, source.beats, view.song.b) + 1;
    const max = zoneBeat(zones[index].t1, source.beats, view.song.b) - 1;
    return zoneBoundaryBeat(raw, min, max, source.beats, alt);
  };
  const startDragBoundary = (index: number, e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !source || !view || boundaryLocked(index)) return;
    const timeline = e.currentTarget.closest<HTMLElement>('.aeb-music-timeline');
    if (!timeline) return;
    e.preventDefault(); e.stopPropagation();
    const rect = timeline.getBoundingClientRect();
    const song = view.song, id = zones[index].id, original = zones[index].t0;
    if (zoneBeat(zones[index - 1].t0, source.beats, song.b) + 1 > zoneBeat(zones[index].t1, source.beats, song.b) - 1) return;
    let next = original, moved = false;
    const move = (ev: PointerEvent) => {
      const raw = editBeatAtTime(source, Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)) * (song.b - song.a));
      next = zoneTime(boundaryBeat(raw, index, ev.altKey), source.beats, song.b);
      moved = true;
      setBoundaryPreview({ id, time: next });
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      setBoundaryPreview(null);
      if (ev.type === 'pointerup' && moved && Math.abs(next - original) > .002)
        void editZoneCells(() => editZones((list) => moveZoneBoundary(list, id, next)), 'cuts', [zones[index - 1], zones[index]]);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  const copyPiece = (token: BlockToken) => {
    boardClipboardRef.current = { kind: 'piece', piece: { ...token } };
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
  const { copySelected, pasteBoard, duplicateSelected, deleteSelectedBoard } = createBoardClipboardActions({
    zones, selectedNodesRef, selectedPiece, selectedLoose, loose, getJointCards, commitJointCards, positions, setPositions,
    mediaSets, mediaBox, poolBox, jointBox, scope, emptyMessage, setLoose, setSelectedNodes, setSelectedLoose, setSelectedPiece,
    select, insertBlock, duplicatePiece, copyPiece, removeMediaSet, removePool, selectNode, board,
  });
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
  // 點到的物件移到最上層，順序跟專案一起存（不進復原記錄）
  const order = canvas?.order;
  const zFor = useCallback((node: string) => {
    const rank = order?.[`${scope}:${node}`];
    return rank == null ? undefined : 10 + rank;
  }, [order, scope]);
  const bringToFront = (node: string) => {
    const st = useAutoEdit.getState();
    const all = st.canvas?.order ?? {};
    const key = `${scope}:${node}`;
    const live = new Set([...contentRef.current?.querySelectorAll<HTMLElement>('[data-node]') ?? []].map((el) => `${scope}:${el.dataset.node}`));
    const mine = Object.entries(all).filter(([k]) => k.startsWith(`${scope}:`) && live.has(k)).sort((a, b) => a[1] - b[1]).map(([k]) => k);
    if (mine[mine.length - 1] === key) return;
    const next = Object.fromEntries(Object.entries(all).filter(([k]) => !k.startsWith(`${scope}:`)));
    [...mine.filter((k) => k !== key), key].forEach((k, i) => { next[k] = i + 1; });
    st.set({ canvas: { ...st.canvas, order: next } });
  };
  const onViewportPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    const node = e.button === 0 && !e.altKey ? (e.target as HTMLElement).closest<HTMLElement>('[data-node]')?.dataset.node : undefined;
    if (node) bringToFront(node);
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
      const base = multiKey(e) ? selectedNodesRef.current : [];
      const hitTest = (p1: Point) => {
        const mx0 = Math.min(p0.x, p1.x), mx1 = Math.max(p0.x, p1.x);
        const my0 = Math.min(p0.y, p1.y), my1 = Math.max(p0.y, p1.y);
        const hit: string[] = [];
        mediaSets.forEach((ms, idx) => {
          const box = mediaBox(ms.id, idx);
          if (box.left < mx1 && box.left + box.width > mx0 && box.top < my1 && box.top + box.height > my0) hit.push(`footage:${ms.id}`);
        });
        stPools.forEach((pool, idx) => {
          const box = poolBox(pool, idx);
          const ph = box.height ?? contentRef.current?.querySelector<HTMLElement>(`[data-pool-id="${pool.id}"]`)?.offsetHeight ?? 120;
          if (box.left < mx1 && box.left + box.width > mx0 && box.top < my1 && box.top + ph > my0) hit.push(`pool:${pool.id}`);
        });
        if (view && trackX < mx1 && trackX + trackWidth > mx0 && trackY < my1 && trackY + trackH > my0) hit.push('track');
        displayZones.forEach((z, i) => {
          if (layout[i]) {
            const pos = position(`zone:${z.id}`), zw = layout[i].width;
            const zh = heightFor(z) ?? contentRef.current?.querySelector<HTMLElement>(`.aeb-canvas-card[data-ae-zone="${z.id}"]`)?.offsetHeight ?? 320;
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
        const all = [...base, ...hit.filter((k) => !base.includes(k))];
        selectedNodesRef.current = all;
        setSelectedNodes(all);
        const looseHits = all.filter((k) => k.startsWith('loose:'));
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
      if (!e.ctrlKey && !e.shiftKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
        for (let node = e.target as HTMLElement | null; node && node !== el; node = node.parentElement) {
          if (!node.matches('.aeb-pool-body .aeb-block-slot, .aeb-canvas-field .aeb-block-slot, .ae-segs, .ae-cols, .aeb-card-fields')) continue;
          if (node.scrollHeight > node.clientHeight + 1) return;
        }
      }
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
  return <NodeZ.Provider value={zFor}><div className="aeb-canvas-shell">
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
        openMenu(sx, sy, [
          { label: $t('新增集合'), submenu: [
            { label: $t('素材集合'), action: () => addMediaSet(x, y) },
            { label: $t('轉場集合'), action: () => addPool('tr', x, y) },
            { label: $t('變速集合'), action: () => addPool('speed', x, y) },
            { label: $t('動畫集合'), action: () => addPool('pop', x, y) },
          ] },
          { label: $t('新增段落進場'), disabled: !view, action: () => addJointCard(x, y) },
          { label: $t('貼上'), shortcut: 'Ctrl+V', disabled: !boardClipboardRef.current || (boardClipboardRef.current.kind !== 'mediaSets' && boardClipboardRef.current.kind !== 'pools' && boardClipboardRef.current.kind !== 'jointCards' && boardClipboardRef.current.kind !== 'loose' && boardClipboardRef.current.kind !== 'multi' && boardClipboardRef.current.kind !== 'piece'), action: () => pasteBoard(x, y) },
          { separator: true },
          { label: $t('轉場'), action: () => openBlockPicker('tr', (id, label) => addBlock('tr', id, label, x, y), { x: sx, y: sy }) },
          { label: $t('特效'), action: () => openBlockPicker('fx', (id, label) => addBlock('fx', id, label, x, y), { x: sx, y: sy }) },
          { label: $t('變速'), action: () => openBlockPicker('speed', (id, label) => addBlock('speed', id, label, x, y), { x: sx, y: sy }) },
          { label: $t('跳出動畫'), action: () => openBlockPicker('pop', (id, label) => addBlock('pop', id, label, x, y), { x: sx, y: sy }) },
          { label: $t('隨機方塊'), action: () => addBlock('tr', '*', $t('隨機'), x, y) },
          { separator: true },
          { label: $t('重抽自動的'), disabled: !board || useAutoEditRun.getState().running, action: () => board && void editBoard(board, { cuts: true, shots: true, tr: true, fx: true }) },
          { label: $t('全部重抽'), disabled: !board || useAutoEditRun.getState().running, action: () => board && void editBoard(board, { all: true }) },
          { separator: true },
          { label: $t('符合畫面'), action: fit },
          { label: $t('重設方塊位置與大小'), action: resetLayout },
        ]);
      }}
      onDoubleClick={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('aeb-canvas-content')) fit(); }}
      onClick={(e) => { if (didPan.current) { didPan.current = false; return; }
        if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('aeb-canvas-content')) { if (!multiKey(e)) selectNode(null); } }}>
      <div ref={contentRef} className="aeb-canvas-content" style={{ transform: `translate3d(${cameraRef.current.x}px, ${cameraRef.current.y}px, 0) scale(${cameraRef.current.zoom})` }}>
        {mediaSets.map((ms, idx) => {
          const box = mediaBox(ms.id, idx);
          const isDefault = ms.id === defaultMediaSetId;
          return <CanvasBlock key={ms.id} className={`aeb-settings-card aeb-footage-card ${isDefault ? 'is-default' : ''}`}
            dataAttrs={{ 'data-media-set-id': ms.id, 'data-node': `footage:${ms.id}` }}
            style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
            selected={selectedNodes.includes(`footage:${ms.id}`)}
            onSelect={(add) => selectNode(`footage:${ms.id}`, add)}
            onFocusCanvas={focusCanvas}
            onContextMenu={(e) => openMenu(e.clientX, e.clientY, [
              { label: $t('重新命名'), action: () => setRenamingSet(ms.id) },
              { label: $t('設為預設'), disabled: isDefault, action: () => void editZoneCells(() => { useAutoEdit.getState().set({ defaultMediaSetId: ms.id }); }, 'shots') },
              { label: $t('複製'), shortcut: 'Ctrl+C', action: () => copySelected(ms.id) },
              ...(ms.id !== 'default' ? [{ separator: true as const }, { label: $t('刪除'), shortcut: 'Del', danger: true, action: () => removeMediaSet(ms.id) }] : []),
            ])}
            resize={<ResizeHandles onStart={(dir, e) => resizeNode(box.key, dir, box.width, e)} />}>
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
        <PoolCards stPools={stPools} poolBox={poolBox} defaultPoolIdFor={defaultPoolIdFor} pieceDrag={pieceDrag}
          selectedPiece={selectedPiece} selectedNodes={selectedNodes} selectNode={selectNode} focusCanvas={focusCanvas}
          setRenamingPool={setRenamingPool} setDefaultPool={setDefaultPool} removePool={removePool} resizeNode={resizeNode}
          moveBlock={moveBlock} renamingPool={renamingPool} renamePool={renamePool} setSelectedPiece={setSelectedPiece}
          copyPiece={copyPiece} updatePoolWeights={updatePoolWeights} startPieceDrag={startPieceDrag} />
        {emptyMessage && <div className="aeb-empty-hint" style={{ left: footageLeft + footageWidth + 32, top: footageTop }}>{emptyMessage}</div>}
        {!emptyMessage && <>
        <svg ref={linksRef} className="aeb-canvas-links" width={canvasWidth} height={ZONE_TOP + 150} aria-hidden="true">
          {segmentZones.map((z) => {
            return !z.unlinked && !segmentZones.find((root) => root.id === z.groupId)?.unlinked && <path key={z.id} className="aeb-link-interactive" data-link-zone={z.id}
              onClick={(e) => { e.stopPropagation(); removeZoneLink(z.id); }}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); openMenu(e.clientX, e.clientY, [{ label: $t('移除連線'), action: () => removeZoneLink(z.id) }]); }}
              d={drawnLinks.zones[z.id]} />;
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
          {mediaLink && <path className="aeb-link-draft" d={bezierV(mediaLink.x0, mediaLink.y0, mediaLink.x1, mediaLink.y1, mediaLink.dir)} />}
        </svg>
        {view && media && <CanvasBlock className="aeb-track-stack ae-song-drop" dataAttrs={{ 'data-node': 'track' }}
          style={{ left: trackX, top: trackY, width: trackWidth, height: trackH }}
          selected={selectedNodes.includes('track')}
          dragging={draggingNode === 'track'}
          onSelect={(add) => selectNode('track', add)}
          onFocusCanvas={focusCanvas}
          onContextMenu={(e) => openMenu(e.clientX, e.clientY, [
            ...(e.target instanceof Element && e.target.closest('.aeb-track-title') ? [
              { label: $t('重新自動分段'), disabled: currentZones().auto, action: () => void editZoneCells(resetZones, 'all') },
              { separator: true as const },
            ] : []),
            { label: $t('重抽自動的'), disabled: !board || useAutoEditRun.getState().running, action: () => board && void editBoard(board, { cuts: true, shots: true, tr: true, fx: true }) },
            { label: $t('全部重抽'), disabled: !board || useAutoEditRun.getState().running, action: () => board && void editBoard(board, { all: true }) },
          ])}
          ports={<>
            {segmentZones.map((z, i) => <React.Fragment key={z.id}>
              {i > 0 && <button type="button" className={`aeb-link-port top ${mediaLink?.kind === 'joint' && mediaLink.hoverTrackJointId === z.id ? 'active' : ''} ${entranceLocked(i) ? 'entrance-locked' : ''}`}
                style={{ left: timeX(z.t0) - trackX - 7 }}
                title={$t(entranceLocked(i) ? '鎖住入口' : '拖曳連線到段落進場，或點擊中斷連線')}
                onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); openMenu(e.clientX, e.clientY, [
                  { label: $t(entranceLocked(i) ? '解鎖入口' : '鎖住入口'), action: () => toggleEntranceLock(i) },
                ]); }}
                onPointerDown={(e) => !entranceLocked(i) && startPortLink('track-joint', z.id, timeX(z.t0), trackY, e, () => {
                  const linked = jointCards.find((c) => c.zoneId === z.id);
                  if (linked) setJointLink(linked.id, undefined);
                })}>{entranceLocked(i) && <Lock size={11} />}</button>}
              <button type="button" className={`aeb-link-port bottom ${mediaLink?.kind === 'zone' && mediaLink.hoverTrackZoneId === z.id ? 'active' : ''}`}
                style={{ left: timeX((z.t0 + z.t1) / 2) - trackX - 7 }}
                title={$t('拖曳連線到分段')}
                onPointerDown={(e) => startPortLink('track-zone', z.id, timeX((z.t0 + z.t1) / 2), trackY + trackH, e)} />
            </React.Fragment>)}
          </>}
          resize={<ResizeHandles onStart={(dir, e) => resizeNode('track', dir, trackWidth, e)} />}>
          <header className="aeb-track-title" title={$t('拖曳整塊')} onPointerDown={(e) => { moveBlock('track', e); focusCanvas(); }}>
            <GripVertical size={14} /><Music size={14} className="aeb-kind-icon" /><strong>{$t('音樂')} · {media.name}</strong>
            <span>{clock(trim?.edge === 'a' ? trim.time : view.song.a)} – {clock(trim?.edge === 'b' ? trim.time : view.song.b)}</span>
          </header>
          <div className="aeb-media-lanes">
            {source && <EnergyRuler source={source} music={view.music} a={trim?.edge === 'a' ? trim.time : view.song.a}
              b={trim?.edge === 'b' ? trim.time : view.song.b} width={trackWidth - 38} zoom={camera.zoom} shape={shape}
              onShape={(next) => { void applySettings({ shape: next }, 'fresh'); }} onScrub={scrubMusic} />}
            <article className="aeb-music-block">
              <div className="aeb-music-timeline" onPointerDown={scrubMusic}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (!source || board?.locks?.includes('cuts')) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  const raw = editBeatAtTime(source, Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (view.song.b - view.song.a));
                  void changeCut(snapToTicks(raw, source.beats.length, r.width, e.altKey), false);
                }}
                onContextMenu={(e) => {
                  e.preventDefault(); e.stopPropagation(); if (!source) return;
                  // 作用在滑鼠位置（吸附到尺標刻度，Alt 不吸附）；移除是右鍵按到的交界 / 切點，或在那個位置上的
                  const songEnd = view.song.b;
                  const r = e.currentTarget.getBoundingClientRect();
                  const point = snapToTicks(editBeatAtTime(source, Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (songEnd - view.song.a)),
                    source.beats.length, r.width, e.altKey);
                  const target = e.target instanceof Element ? e.target : null;
                  const zoneMarker = target?.closest<HTMLElement>('.aeb-wave-zones [data-zone-id]');
                  const cutMarker = target?.closest<HTMLElement>('.aeb-wave-cuts [data-beat]');
                  const boundaryIndex = zoneMarker ? zones.findIndex((z) => z.id === zoneMarker.dataset.zoneId)
                    : zones.findIndex((z, i) => i > 0 && Math.abs(zoneBeat(z.t0, source.beats, songEnd) - point) <= .125);
                  const cutBeat = cutMarker ? Number(cutMarker.dataset.beat) : (board?.cuts ?? []).find((b) => Math.abs(b - point) <= .125);
                  const splitIndex = zones.findIndex((z) => point >= zoneBeat(z.t0, source.beats, songEnd) + 1 && point <= zoneBeat(z.t1, source.beats, songEnd) - 1);
                  const cutsLocked = !!board?.locks?.includes('cuts');
                  // 平均切開滑鼠所在的分段（鏡頭的在鏡頭右鍵）
                  const headZone = zones.find((z) => zoneBeat(z.t0, source.beats, songEnd) <= point && point < zoneBeat(z.t1, source.beats, songEnd));
                  const inFixed = board?.fixedRanges?.some(([a, b]) => a <= point && point < b);
                  openMenu(e.clientX, e.clientY, [
                    { label: $t('新增分段交界'), disabled: splitIndex < 0 || cutsLocked || blockLocked(zones[splitIndex], 'cuts', board?.locks),
                      action: () => { if (splitIndex >= 0) void editZoneCells(() => editZones((list) => splitZone(list, zones[splitIndex].id, zoneTime(point, source.beats, songEnd), uid())), 'cuts', [zones[splitIndex]]); } },
                    { label: $t('移除分段交界'), disabled: boundaryIndex < 1 || boundaryLocked(boundaryIndex),
                      action: () => { if (boundaryIndex > 0) void editZoneCells(() => editZones((list) => deleteZone(list, zones[boundaryIndex].id)), 'cuts', [zones[boundaryIndex - 1], zones[boundaryIndex]]); } },
                    { separator: true },
                    { label: $t('平均切開'), disabled: cutsLocked || !headZone || blockLocked(headZone, 'cuts', board?.locks), submenu: headZone
                      ? evenSplitItems(zoneBeat(headZone.t0, source.beats, songEnd), zoneBeat(headZone.t1, source.beats, songEnd), stableEvenSplit) : [] },
                    ...(inFixed ? [{ label: $t('恢復自動切點'), disabled: cutsLocked, action: () => void evenSplit(point, point, 0) }] : []),
                    cutBeat === undefined
                      ? { label: $t('新增切點'), disabled: cutsLocked, action: () => void changeCut(point, false) }
                      : { label: $t('移除切點'), disabled: cutsLocked, action: () => void changeCut(cutBeat, true) }]);
                }}>
                <MusicWave media={media} a={trim?.edge === 'a' ? trim.time : view.song.a} b={trim?.edge === 'b' ? trim.time : view.song.b} />
                {source && <div className="aeb-wave-beats">{source.beats.map((beat, i) => {
                  const a = trim?.edge === 'a' ? trim.time : view.song.a, b = trim?.edge === 'b' ? trim.time : view.song.b;
                  const editedTime = view.song.a + source.time(i);
                  if (editedTime < a || editedTime > b) return null;
                  return <i key={i} style={{ left: `${(editedTime - a) / Math.max(.25, b - a) * 100}%` }}
                    title={`${$t('拍')} ${i + 1} · ${beat.t.toFixed(2)}s`} />;
                })}</div>}
                {source && <div className="aeb-wave-zones">{segmentZones.slice(1).map((zone) => {
                  const index = zones.findIndex((z) => z.id === zone.id);
                  return <i key={zone.id} data-zone-id={zone.id} className={boundaryLocked(index) ? 'locked' : ''}
                    style={{ left: `${editFraction(zone.t0) * 100}%` }}
                    title={$t('分段交界')} onPointerDown={(e) => startDragBoundary(index, e)}
                    onDoubleClick={(e) => e.stopPropagation()} />;
                })}</div>}
                {source && plan && <div className="aeb-wave-cuts">{plan.shots.filter((shot) => shot.b0 > .001).map((shot) =>
                  <i key={shot.b0} data-beat={shot.b0} style={{ left: `${source.time(shot.b0) / Math.max(.25, view.song.b - view.song.a) * 100}%` }}
                    title={`${$t('切點')} · ${shot.b0.toFixed(2)} ${$t('拍')}（${$t('拖曳移動，按住 Alt 不吸附')}）`}
                    onPointerDown={(e) => startDragCut(shot.b0, e)}
                    onDoubleClick={(e) => e.stopPropagation()} />)}</div>}
                <button className="aeb-music-handle start" title={$t('拖曳音樂方塊開頭')} onPointerDown={(e) => startTrim('a', e)} onClick={(e) => e.stopPropagation()} />
                <button className="aeb-music-handle end" title={$t('拖曳音樂方塊結尾')} onPointerDown={(e) => startTrim('b', e)} onClick={(e) => e.stopPropagation()} />
              </div>
            </article>
            {source && <div ref={playheadRef} className="aeb-song-head" style={{ left: `${source.time(getHead()) / Math.max(.25, view.song.b - view.song.a) * 100}%` }} />}
          </div>
          <ShotTrack seek={seek} onEvenSplit={stableEvenSplit} />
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
          return <JointCard key={card.id} card={card} left={box.baseLeft} width={box.width} height={sizes[`${scope}:joint:${card.id}`]?.h == null ? undefined : box.height}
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
            index={i} left={layout[i].left} width={layout[i].width} height={heightFor(z)}
            startPieceDrag={startPieceDrag} pieceDrag={pieceDrag} position={position} moveBlock={moveBlock} draggingNode={draggingNode} onResize={resizeNode}
            selectedPiece={selectedPiece} onSelectPiece={(p) => { selectedNodesRef.current = []; setSelectedNodes([]); select(null); setSelectedPiece(p); setSelectedLoose(null); focusCanvas(); }}
            onCopyPiece={copyPiece} onDuplicatePiece={(t) => duplicatePiece(t)}
            hoverTopPort={mediaLink?.kind === 'zone' && mediaLink.hoverZoneId === z.id}
            mediaSetOptions={mediaSets.map((s) => ({ id: s.id, name: s.name }))}
            defaultMediaSetId={defaultMediaSetId}
            onStartTopLink={(e) => startPortLink('zone-top', z.id, layout[i].left + layout[i].width / 2 + position(`zone:${z.id}`).x, ZONE_TOP + position(`zone:${z.id}`).y, e, () => {
              if (z.groupId) void detachBoardZone(z.id);
              else void editZoneCells(() => editZones((list) => list.map((item) => item.id === z.id ? { ...item, unlinked: item.unlinked ? undefined : true } : item)), 'all');
            })}
            isMarqueeSelected={selectedNodes.includes(`zone:${z.id}`)} onFocusCanvas={focusCanvas}
            onSelectNode={(add) => selectNode(`zone:${z.id}`, add)} />)}
        </>}
        {loose.map((b) => <LooseBlockView key={b.id} b={b} selectedLoose={selectedLoose} selectedNodes={selectedNodes}
          pieceDrag={pieceDrag} focusCanvas={focusCanvas} selectNode={selectNode} copyPiece={copyPiece} setLoose={setLoose} moveBlock={moveBlock}
          startPieceDrag={startPieceDrag} setSelectedLoose={setSelectedLoose} />)}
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
  </div></NodeZ.Provider>;
}
