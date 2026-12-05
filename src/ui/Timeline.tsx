import { thumbOf, peaksOf, peaksPerSecOf, useMediaCache } from '../engine/mediaCache';
import { useSession } from '../sessionStore';
import { TRACK_SCALE } from '../engine/tracks';
import { ClipBars } from './clipBars';
import { snapActive } from './snapKey';
import { templateName } from './PopPicker';
import { imageMenu } from './animImageMenu';
import { openEditorWindow } from './EditorWindow';
import { clickTransition, copyTransition, hasTransitionClipboard, pasteTransition, removeTransitions, useTrSel } from './trSelect';
import { $t, displayName } from '../i18n';
import { Repeat, ArrowLeftRight, ArrowRightLeft, CircleDashed, Eye, EyeOff, FastForward, Film, Gauge, Magnet, Minus, MoveHorizontal, Music, Plus, Redo2, Replace, Scissors, Sparkles, TriangleAlert, Undo2, Volume2, VolumeX, Group, Link2, ArrowRightFromLine, ArrowRightToLine, Drum, ChevronDown, Lock, Unlock, ScanFace, Crosshair, Layers, Wand2 } from 'lucide-react';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import {
  trSelId, type TrScope, type TrSide,
  clipAudioInput,
  KIND_OF, LIST, TRACK_H, fxLevel, itemSpeed, keyOf, laneOf, mediaUsable, parseKey, projectDuration, spansOf, stretchPatch, trackAt, trackIndex, trackLocked, useStore, displayRows,
  type AnyItem, type AnimItem, type AudioClip, type Clip, type DropFit, type FxItem, type ItemType, type Media, type PasteResult, type PlacementGhost, type TrackKind, type Tracks, type TimelineDropMode,
} from '../store';
import { sortClips, transitionWindow, makeCtx, type TrWindow } from '../engine/renderer';
import { cutPoints, cutTracks, triggerBeats, triggerMarks } from '../engine/trigger';
import { nextStart, prevEnd, selectedItemsAtTime, spansOverlap, type Span } from '../engine/overlap';
import { markerSnapPoints, snapTargetIfApplied } from '../engine/snap';
import { plainSpeed } from '../engine/remap';
import { audioBufferPeak, audioWaveformGain, getAudioBuffer, setScrubbing, waveformLevels } from '../engine/audio';
import { audioLocalTime, audioShiftIn, audioSourceEnd, audioWaveformSourceTimes } from '../engine/audioFx';
import { useBeatVersion } from '../engine/beats';
import { fps, PPS_MAX, PPS_MIN, rulerLabel, rulerSteps, snapFrame } from '../engine/rulerTicks';
import { undo, redo, useHistory, beginHistoryTransaction, endHistoryTransaction } from '../engine/history';
import { relinkWithPicker } from '../engine/media';
import { projectRestored } from '../engine/project';
import { rememberScroll, savedScroll } from './timelineView';
import { revealMedia, useDock } from './Dock';
import { panScroll } from './middlePan';
import { alignSelectedAnims } from '../engine/animPlace';
import { animBeatsAligned } from '../engine/animation';
import { alignBeatRemap, beatModuleId, beatRemapAligned } from '../engine/beatRemap';
import { takeById } from '../engine/takes';
import { expandBlock } from '../engine/takeExpand';
import { LabelSplit } from './tl/TimelineFrame';
import { aeSong, songSource, useAutoEdit } from '../engine/autoEditApply';
import { findGroup } from './dockTree';
import { openTake, songKey } from '../engine/autoEditSettings';
import { shapeMusic } from '../engine/energyShape';
import { confirmDialog, openMenu, promptDialog, stopPreviewFx, toast, useDrag, useLayout, useReveal, useSnapLine, useMenu, useTrimView, type MenuItem } from './uiStore';
import { itemName } from './names';
import { clickTrack, moveRows, moveRowsToEnd, parseRowKey, rowKey, useTrackSel, type Row } from './trackSel';
import { closeSource } from './SourcePanel';
import { beatLead, beatSnapPoints, fitToBeats, getBeats, splitAtBeats, useBeats } from './beatGrid';
import { beatSource } from '../engine/beats';
import { useSubjectStatus } from './subjectUi';
import { sourceTime, tracking } from '../engine/follow';
import { faceDone, useFaces } from '../engine/face';
import { boxCoverage, useBoxTracks } from '../engine/boxTrack';
import { marqueeClamp } from './marqueeClamp';
import { useResolvedTheme } from '../prefs';
import { wheelViewAction } from './wheelView';
import { focusSection } from './EffectControls';
import { selectedItemRange } from './timelineSelection';

const SNAP_PX = 8;
/** 時間軸預設長度（秒）；專案比這個長才依專案長度延伸 */
const MIN_LEN = 60;
// 特效軌也放轉場方塊，所以軌道叫「效果」（跟 Premiere 的效果面板一樣，包含特效與轉場）
const NAMES: Record<TrackKind, string> = { fx: $t('效果'), video: $t('影片'), audio: $t('音訊') };
const ICONS: Record<TrackKind, React.ReactNode> = { fx: <Sparkles size={13} />, video: <Film size={13} />, audio: <Music size={13} /> };

const showSnap = (t: number | null) => useSnapLine.getState().t !== t && useSnapLine.setState({ t });
const usePlacementPreview = create<{ owner: string | null; items: PlacementGhost[] }>(() => ({ owner: null, items: [] }));
let placementMenuId = 0;

function placementChoices(fit: DropFit | null, choose: (mode: TimelineDropMode) => void, cancel: () => void, replace?: () => void): MenuItem[] {
  return [
    { label: $t('覆蓋'), action: () => choose('overwrite') },
    ...(replace ? [{ label: $t('取代'), action: replace }] : []),
    { label: $t('插入'), action: () => choose('insert') },
    { label: $t('插入並移動所有軌道'), action: () => choose('insertAll') },
    { label: $t('修剪以符合長度'), action: fit ? () => choose('trimFit') : undefined },
    { label: $t('加速以符合長度'), action: fit?.speed ? () => choose('speedFit') : undefined },
    { label: $t('取消'), action: cancel },
  ];
}

const openPlacementMenu = (x: number, y: number, items: MenuItem[], owner?: string) => openMenu(x + 32, y + 24, items, owner);

/** 放置會重疊時：顯示放置位置並讓使用者選擇處理方式（replace：取代游標下的片段） */
export function showPendingPlacement(result: Pick<PasteResult, 'fit' | 'preview'>, x: number, y: number, choose: (mode: TimelineDropMode) => void, replace?: () => void) {
  const owner = `timeline-placement-${++placementMenuId}`;
  const clear = () => {
    if (usePlacementPreview.getState().owner === owner) usePlacementPreview.setState({ owner: null, items: [] });
  };
  usePlacementPreview.setState({ owner, items: result.preview });
  const unsub = useMenu.subscribe((s) => {
    if (s.menu?.owner !== owner) queueMicrotask(() => {
      if (useMenu.getState().menu?.owner !== owner) { unsub(); clear(); }
    });
  });
  const done = () => { unsub(); clear(); };
  openPlacementMenu(x, y, placementChoices(result.fit, (mode) => { done(); choose(mode); }, done, replace && (() => { done(); replace(); })), owner);
}

/** 貼上遇到重疊時才讓使用者決定如何處理；取消時不修改時間軸。 */
export function pasteTimeline(at?: { time: number; track: number; kind: TrackKind }, point?: { x: number; y: number }) {
  const s = useStore.getState();
  const target = at ?? (useSession.getState().activeTrack ? { time: useSession.getState().time, track: trackIndex(s.tracks, useSession.getState().activeTrack!.kind, useSession.getState().activeTrack!.id), kind: useSession.getState().activeTrack!.kind } : undefined);
  const result = s.paste(target);
  if (!result?.conflict) return;
  const head = document.querySelector('.timeline .playhead')?.getBoundingClientRect();
  const row = document.querySelector('.timeline .tl-row.active .lane')?.getBoundingClientRect();
  const x = point?.x ?? head?.left ?? innerWidth / 2;
  const y = point?.y ?? row?.top ?? innerHeight / 2;
  showPendingPlacement(result, x, y, (mode) => { useStore.getState().paste(target, mode); });
}

/** 再製固定接在選取範圍尾端，重疊時沿用貼上的選擇。 */
export function duplicateTimeline() {
  const result = useStore.getState().duplicate();
  if (!result?.conflict) return;
  const selected = document.querySelector('.timeline [data-key].sel')?.getBoundingClientRect();
  const x = selected?.right ?? innerWidth / 2;
  const y = selected?.top ?? innerHeight / 2;
  showPendingPlacement(result, x, y, (mode) => { useStore.getState().duplicate(mode); });
}

/** 軌道上的項目 key（依開始時間排序）；from = 只要在這個時間之後（含跨過它的）；連結在影片上的原音跟著影片，不另外算 */
function trackItemKeys(kind: TrackKind, idx: number, from?: number): string[] {
  const s = useStore.getState();
  const type: ItemType = kind === 'video' ? 'clip' : kind === 'fx' ? 'effect' : 'audio';
  return (s[LIST[type]] as AnyItem[])
    .filter((x) => x.trackId === trackAt(s.tracks, kind, idx) && (from === undefined || x.start + x.duration > from + 1e-6))
    .sort((a, b) => a.start - b.start)
    .map((x) => keyOf(type, x.id));
}

/** 選取軌道上的項目；主選取 = 第一個（之後 Ctrl+Shift+← / → 以它為起點） */
function selectTrackItems(kind: TrackKind, idx: number, from?: number) {
  const keys = trackItemKeys(kind, idx, from);
  if (!keys.length) return;
  const s = useStore.getState();
  s.selectKeys(keys);
  useSession.setState({ selection: parseKey(keys[0]) });
}

function nearest(v: number, pts: number[], _pps?: number) {
  if (!snapActive()) return { v, d: Infinity };
  let best = v, bd = SNAP_PX / livePps();
  for (const p of pts) {
    const d = Math.abs(p - v);
    if (d < bd) { bd = d; best = p; }
  }
  return { v: best, d: best === v ? Infinity : bd };
}

function snapPoints(exclude: Set<string>, includePlayhead = true) {
  const s = useStore.getState();
  const pts = [0, ...(includePlayhead ? [useSession.getState().time] : []), ...beatSnapPoints(), ...s.markers.filter((m) => !exclude.has(`marker:${m.id}`)).map((m) => m.t)];
  (['clip', 'effect', 'audio', 'anim'] as ItemType[]).forEach((type) => {
    for (const c of s[LIST[type]] as AnyItem[]) if (!exclude.has(keyOf(type, c.id))) pts.push(c.start, c.start + c.duration);
  });
  // 轉場的頭尾（跟著片段一起移動的、正在拖的那個轉場不算）
  const byTrack = new Map<string, Clip[]>();
  for (const c of s.clips) byTrack.set(c.trackId, [...(byTrack.get(c.trackId) ?? []), c]);
  for (const list of byTrack.values()) {
    const sorted = sortClips(list);
    sorted.forEach((c, i) => {
      if (exclude.has(keyOf('clip', c.id))) return;
      for (const side of ['in', 'out'] as const) {
        if (exclude.has(trSelId(c.id, side))) continue;
        const w = transitionWindow(sorted[i - 1], c, side, sorted[i + 1]);
        if (w && !(w.mode === 'cut' && exclude.has(keyOf('clip', sorted[i - 1].id)))) pts.push(w.t0, w.t0 + w.d);
      }
    });
  }
  return pts;
}

/** 滑鼠 x → 時間軸時間：用當下的縮放與捲動算（拖曳中縮放也對得上） */
function timeAtX(clientX: number): number {
  const lane = document.querySelector<HTMLElement>('.tl-scroll [data-lane-kind]');
  return lane ? (clientX - lane.getBoundingClientRect().left) / useSession.getState().pps : 0;
}
/** 修剪時預覽顯示邊緣那一格（結尾：剛好在結尾之前一點點 = 片段的最後一格）；播放頭不動 */
const trimView = (side: 'l' | 'r', start: number, duration: number) => useTrimView.setState({ t: side === 'r' ? start + duration - 1e-3 : start });

/** 時間軸最小單位是一格（設定的格線）：拖曳時取最近的一格 */
const qf = snapFrame;
const livePps = () => useSession.getState().pps;

function laneAt(ev: PointerEvent, kind: TrackKind): number | null {
  for (const el of document.elementsFromPoint(ev.clientX, ev.clientY)) {
    const d = (el as HTMLElement).dataset;
    if (d?.laneKind === kind) return Number(d.laneIdx);
  }
  return null;
}

function listen(onMove: (ev: PointerEvent) => void, onUp?: (ev: PointerEvent) => void) {
  // 拖曳中縮放 / 捲動時間軸：用最後一次的滑鼠位置重算（等縮放後的捲動位置套用完）
  let last: PointerEvent | null = null;
  const move = (ev: PointerEvent) => { last = ev; onMove(ev); };
  const rerun = () => { const ev = last; if (ev) requestAnimationFrame(() => last === ev && onMove(ev)); };
  const unsub = useSession.subscribe((st, prev) => { if (st.pps !== prev.pps) rerun(); });
  // 拖曳中捲動時間軸（滾輪 / 捲軸）：滑鼠沒動也要更新位置
  const onScroll = (e: Event) => { if ((e.target as Element)?.classList?.contains('tl-scroll')) rerun(); };
  window.addEventListener('scroll', onScroll, true);
  const up = (ev: PointerEvent) => {
    unsub();
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    onUp?.(ev);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

/** 拖曳中顯示在片段上的提示 */
const useOp = create<{ op: { key: string; kind: 'stretch' | 'slip'; text: string; keys?: string[] } | null }>(() => ({ op: null }));
const useMovePreview = create<{ moving: Set<string>; affected: Record<string, { left: number; width: number }> }>(() => ({ moving: new Set(), affected: {} }));
const clearMovePreview = () => useMovePreview.setState({ moving: new Set(), affected: {} });
function movePreview(key: string) {
  const moving = useMovePreview((s) => s.moving.has(key));
  const affected = useMovePreview((s) => s.affected[key]);
  return { moving, affected };
}
/** 動畫卡拖到這個方塊上（覆蓋）：被蓋到的範圍。只訂閱算好的字串，拖曳中其他片段不用重畫 */
function animDropAffected(item: { trackId: string; start: number; duration: number }, pps: number) {
  const span = useDrag((s) => {
    const d = s.drag, t = d?.target;
    if (d?.payload.kind !== 'anim' || t?.kind !== 'lane' || !t.overlap || trackAt(useStore.getState().tracks, 'video', t.idx) !== item.trackId) return '';
    const left = Math.max(item.start, t.time), right = Math.min(item.start + item.duration, t.time + t.duration);
    return right > left ? `${left - item.start}:${right - left}` : '';
  });
  if (!span) return null;
  const [l, w] = span.split(':').map(Number);
  return { left: l * pps, width: w * pps };
}

/** 按住 Ctrl / Alt / Shift 時讓把手和游標有不同樣子 */
function trackModifiers() {
  const upd = (e: KeyboardEvent | MouseEvent) => {
    document.body.classList.toggle('key-ctrl', e.ctrlKey || e.metaKey);
    document.body.classList.toggle('key-alt', e.altKey);
    document.body.classList.toggle('key-shift', e.shiftKey);
  };
  window.addEventListener('keydown', upd);
  window.addEventListener('keyup', upd);
  window.addEventListener('pointermove', upd as (e: MouseEvent) => void);
  window.addEventListener('blur', () => document.body.classList.remove('key-ctrl', 'key-alt', 'key-shift'));
}
trackModifiers();

/**
 * Alt + 拖曳片段：片段位置不動，滑動素材的起點（slip）
 */
function slipItem(e: React.PointerEvent, type: 'clip' | 'audio', it: AnyItem) {
  const S = useStore.getState();
  const m = S.media.find((x) => x.id === (it as Clip).mediaId);
  if (!m || m.missing || m.kind === 'image') return;
  S.select({ type, id: it.id });
  const pps = useSession.getState().pps;
  const in0 = (it as Clip).in ?? 0;
  const speed = itemSpeed(type, it) ?? 1;
  const span = it.duration * speed; // 用掉的素材長度
  const maxIn = Math.max(0, m.duration - span);
  const g0 = timeAtX(e.clientX);
  const key = keyOf(type, it.id);
  document.body.classList.add('slipping');
  listen(
    (ev) => {
      // 往右拖 = 畫面往右移 = 看到更早的內容（以一格為單位）
      const v = Math.min(maxIn, Math.max(0, in0 - qf(timeAtX(ev.clientX) - g0) * speed));
      useStore.getState().patchItems({ [key]: { in: v } });
      useOp.setState({ op: { key, kind: 'slip', text: $t('素材起點 {0}s / {1}s', v.toFixed(2), m.duration.toFixed(1)) } });
    },
    () => {
      document.body.classList.remove('slipping');
      useOp.setState({ op: null });
    },
  );
}

/**
 * Ctrl + 拖曳頭尾：變速（跟威力導演一樣）。多選時影片 / 特效 / 音訊一起縮放，關鍵影格跟著變。
 */
function stretchItems(e: React.PointerEvent, type: ItemType, it: AnyItem, side: 'l' | 'r') {
  const S = useStore.getState();
  const key = keyOf(type, it.id);
  if (!useSession.getState().selected.includes(key)) S.select({ type, id: it.id });
  const st = useStore.getState();
  const group = useSession.getState().selected
    .map(parseKey)
    .map(({ type: t, id }) => ({ type: t, it: (st[LIST[t]] as AnyItem[]).find((x) => x.id === id)! }))
    .filter((g) => g.it);
  const start = Math.min(...group.map((g) => g.it.start));
  const end = Math.max(...group.map((g) => g.it.start + g.it.duration));
  const anchor = side === 'r' ? start : end;
  const edge0 = side === 'r' ? it.start + it.duration : it.start;
  const pps = useSession.getState().pps;
  const pts = snapPoints(new Set(useSession.getState().selected));
  const sp0 = itemSpeed(type, it) ?? 1;
  const x0 = e.clientX;
  const g0 = timeAtX(e.clientX);
  const keys = group.map((g) => keyOf(g.type, g.it.id));
  const movingKeys = new Set(keys);
  let moved = false;
  document.body.classList.add('stretching');
  listen(
    (ev) => {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return;
      if (!moved) beginHistoryTransaction();
      moved = true;
      const sn = nearest(qf(edge0 + timeAtX(ev.clientX) - g0), pts);
      showSnap(sn.d !== Infinity ? sn.v : null);
      const edge = sn.v;
      // 速度限制 0.1× ~ 10×
      const sc = Math.min(10, Math.max(0.1, (edge - anchor) / (edge0 - anchor || 1e-6)));
      const patches: Record<string, Partial<AnyItem>> = {};
      const spans: Span[] = [];
      for (const g of group) {
        const p = stretchPatch(g.type, g.it, anchor, sc);
        patches[keyOf(g.type, g.it.id)] = p;
        spans.push({ lane: laneOf(g.type, g.it.trackId), start: p.start!, duration: p.duration! });
      }
      useStore.getState().patchItems(patches);
      const affected: Record<string, { left: number; width: number }> = {};
      const now = useStore.getState();
      for (const t of ['clip', 'effect', 'audio', 'anim'] as ItemType[]) for (const other of now[LIST[t]] as AnyItem[]) {
        const otherKey = keyOf(t, other.id);
        if (movingKeys.has(otherKey)) continue;
        const target = { lane: laneOf(t, other.trackId), start: other.start, duration: other.duration };
        for (const span of spans) {
          if (!spansOverlap(span, target)) continue;
          const left = Math.max(span.start, other.start);
          const right = Math.min(span.start + span.duration, other.start + other.duration);
          affected[otherKey] = { left: (left - other.start) * livePps(), width: (right - left) * livePps() };
        }
      }
      useMovePreview.setState({ moving: movingKeys, affected });
      useOp.setState({ op: { key, kind: 'stretch', text: `${(sp0 / sc).toFixed(2)}×`, keys } });
    },
    (ev) => {
      showSnap(null);
      document.body.classList.remove('stretching');
      useOp.setState({ op: null });
      if (!moved) return;
      if (!Object.keys(useMovePreview.getState().affected).length) {
        endHistoryTransaction(true);
        clearMovePreview();
        return;
      }
      const owner = `timeline-stretch-${Date.now()}`;
      let decided = false;
      const finish = (mode?: 'overwrite' | 'insert' | 'insertAll') => {
        if (decided) return;
        decided = true;
        unsub();
        if (mode) useStore.getState().resolveTimelineDrop(keys, mode);
        endHistoryTransaction(!!mode);
        clearMovePreview();
      };
      const unsub = useMenu.subscribe((s) => {
        if (s.menu?.owner !== owner) queueMicrotask(() => { if (useMenu.getState().menu?.owner !== owner) finish(); });
      });
      openPlacementMenu(ev.clientX, ev.clientY, [
        { label: $t('覆蓋'), action: () => finish('overwrite') },
        { label: $t('插入'), action: () => finish('insert') },
        { label: $t('插入並移動所有軌道'), action: () => finish('insertAll') },
        { label: $t('取消'), action: () => finish() },
      ], owner);
    },
  );
}

/** 片段最長可以拉到多長（一般變速：素材播完為止） */
function clipMaxDur(c: Clip): number {
  if (c.nest) return takeById(c.nest)?.duration ?? Infinity;
  const s = useStore.getState();
  const m = s.media.find((x) => x.id === c.mediaId);
  if (!m || m.kind !== 'video' || m.missing) return Infinity;
  const la = clipAudioInput(c);
  if (la) return c.in + audioLocalTime(la, m.duration);
  const sp = plainSpeed(c, makeCtx(s).modules);
  return sp ? c.in + (m.duration - c.in) / sp : Infinity;
}

/** 點擊 / 拖曳時間軸項目：處理 Ctrl / Shift 選取，以及整組移動（可跨軌） */
/** 雙擊片段 / 特效：選取並打開編輯視窗 */
function openItemEditor(type: 'clip' | 'effect' | 'anim' | 'audio', id: string) {
  const s = useStore.getState();
  if (useSession.getState().selection?.type !== type || useSession.getState().selection!.id !== id) s.select({ type, id });
  openEditorWindow();
}

/** 播放中拖曳方塊：真的開始拖才暫停，放開（有放置選單 = 選完之後）再繼續播 */
function dragPause() {
  let paused = false;
  return {
    pause() { if (!paused && useSession.getState().playing) { paused = true; useSession.getState().setPlaying(false); } },
    resume() { if (paused) { paused = false; useSession.getState().setPlaying(true); } },
  };
}

function itemPointerDown(e: React.PointerEvent, type: ItemType, it: AnyItem) {
  if (e.button !== 0) return;
  e.stopPropagation();
  e.preventDefault();
  if (trackLocked(useStore.getState(), type, it.trackId)) return;
  stopPreviewFx();
  if (e.altKey && (type === 'clip' || type === 'audio') && !it.locked) return slipItem(e, type, it);
  const S = useStore.getState();
  const key = keyOf(type, it.id);
  if (e.ctrlKey || e.metaKey) return S.select({ type, id: it.id }, 'toggle');
  if (e.shiftKey) return S.select({ type, id: it.id }, 'range');
  const already = useSession.getState().selected.includes(key);
  if (!already) S.select({ type, id: it.id });
  else { useSession.setState({ selection: { type, id: it.id }, activeTrack: { kind: KIND_OF[type], id: it.trackId } }); useSession.setState({ leftTab: 'editor' }); }

  const st = useStore.getState();
  const timeBeforeDrag = useSession.getState().time;
  const group = useSession.getState().selected
    .map(parseKey)
    .map(({ type: t, id }) => ({ type: t, it: (st[LIST[t]] as AnyItem[]).find((x) => x.id === id)! }))
    .filter((g) => g.it);
  // 鎖住的片段（或選取裡有鎖住的）：只選取、不拖
  if (group.some((g) => trackLocked(st, g.type, g.it.trackId) || g.it.locked)) return;
  const pps = useSession.getState().pps;
  // 吸附點不含播放頭（播放頭會跟著片段走）
  const pts = snapPoints(new Set(useSession.getState().selected)).slice(0);
  pts.splice(1, 1);
  const movingKeys = new Set(useSession.getState().selected);
  // 按下就移動播放頭（不等放開，沒有延遲）：點未選中的片段 → 移到片段開頭，但播放頭已經在片段裡就不動；
  // 點已選中的片段 → 回到片段開頭。接著拖曳的話，播放頭在片段裡就跟著片段一起移動（看到的還是同一格）
  let inside = useSession.getState().time >= it.start - 1e-6 && useSession.getState().time < it.start + it.duration;
  if (already || !inside) {
    useSession.getState().setTime(it.start);
    inside = true;
  }
  const head = useSession.getState().time;
  const minStart = Math.min(...group.map((g) => g.it.start));
  const kind = KIND_OF[type];
  const x0 = e.clientX, y0 = e.clientY;
  const g0 = timeAtX(e.clientX);
  let moved = false;
  const play = dragPause();

  listen(
    (ev) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
      moved = true;
      play.pause();
      let dt = qf(it.start + timeAtX(ev.clientX) - g0) - it.start;
      const a = nearest(it.start + dt, pts);
      const b = nearest(it.start + it.duration + dt, pts);
      if (a.d <= b.d && a.d !== Infinity) { dt = a.v - it.start; showSnap(a.v); }
      else if (b.d !== Infinity) { dt = b.v - it.start - it.duration; showSnap(b.v); }
      else showSnap(null);
      dt = Math.max(-minStart, dt);
      const lane = laneAt(ev, kind);
      const ti = (id: string) => trackIndex(st.tracks, kind, id);
      let dTrack = lane === null ? 0 : lane - ti(it.trackId);
      const n = useStore.getState().tracks[kind].length;
      for (const g of group) {
        if (KIND_OF[g.type] !== kind) continue;
        dTrack = Math.max(-ti(g.it.trackId), Math.min(n - 1 - ti(g.it.trackId), dTrack));
      }
      if (!useMovePreview.getState().moving.size) beginHistoryTransaction();
      const fdt = dt;
      const patches: Record<string, Partial<AnyItem>> = {};
      for (const g of group) {
        const p: Partial<AnyItem> = { start: g.it.start + fdt };
        if (KIND_OF[g.type] === kind) p.trackId = trackAt(st.tracks, kind, ti(g.it.trackId) + dTrack);
        patches[keyOf(g.type, g.it.id)] = p;
      }
      useStore.getState().patchItems(patches);
      if (inside) useSession.getState().setTime(head + fdt);
      const current = useStore.getState();
      const visualLane = (t: ItemType, x: AnyItem) => {
        return laneOf(t, x.trackId);
      };
      const movedSpans = (['clip', 'effect', 'audio', 'anim'] as ItemType[]).flatMap((t) =>
        (current[LIST[t]] as AnyItem[]).filter((x) => movingKeys.has(keyOf(t, x.id)))
          .map((x) => ({ lane: visualLane(t, x), start: x.start, duration: x.duration })));
      const affected: Record<string, { left: number; width: number }> = {};
      (['clip', 'effect', 'audio', 'anim'] as ItemType[]).forEach((t) => {
        for (const other of current[LIST[t]] as AnyItem[]) {
          const k = keyOf(t, other.id);
          if (movingKeys.has(k)) continue;
          const o = { lane: visualLane(t, other), start: other.start, duration: other.duration };
          const hits = movedSpans.filter((m) => spansOverlap(m, o));
          if (!hits.length) continue;
          const left = Math.max(other.start, Math.min(...hits.map((h) => h.start)));
          const right = Math.min(other.start + other.duration, Math.max(...hits.map((h) => h.start + h.duration)));
          affected[k] = { left: (left - other.start) * pps, width: (right - left) * pps };
        }
      });
      useMovePreview.setState({ moving: movingKeys, affected });
    },
    (ev) => {
      showSnap(null);
      const preview = useMovePreview.getState();
      const overlaps = Object.keys(preview.affected).length > 0;
      if (moved && overlaps) {
        const owner = `timeline-drop-${Date.now()}`;
        let decided = false;
        const fit = useStore.getState().dropFit([...movingKeys]);
        const finish = (mode?: TimelineDropMode) => {
          if (decided) return;
          decided = true;
          unsub();
          if (mode) useStore.getState().resolveTimelineDrop([...movingKeys], mode);
          endHistoryTransaction(!!mode);
          clearMovePreview();
          play.resume();
        };
        const unsub = useMenu.subscribe((s) => {
          if (s.menu?.owner !== owner) queueMicrotask(() => { if (useMenu.getState().menu?.owner !== owner) finish(); });
        });
        openPlacementMenu(ev.clientX, ev.clientY, placementChoices(fit, (mode) => finish(mode), () => finish()), owner);
      } else if (moved) {
        endHistoryTransaction(true);
        clearMovePreview();
        play.resume();
      }
      if (!moved && already && useSession.getState().selected.length > 1 && !it.link && !it.group) S.select({ type, id: it.id });
    },
  );
}

/** 音訊片段右邊緣的上限（跟 clipMaxDur 一樣是「in + 最長的時間軸長度」）：考慮速率和拉長的音符 */
const audioMaxEnd = (a: AudioClip, m: Media | undefined) => (m && !m.missing ? a.in + audioLocalTime(a, m.duration) : Infinity);

function resizeItem(e: React.PointerEvent, type: ItemType, it: AnyItem, side: 'l' | 'r', hasIn: boolean, maxEnd = Infinity) {
  if (e.button !== 0) return;
  e.stopPropagation();
  e.preventDefault();
  const before = useStore.getState();
  const key = keyOf(type, it.id);
  // 鎖住的片段：邊緣也不能拖，當作點片段本身
  if (it.locked) return void (useSession.getState().selected.includes(key) ? undefined : before.select({ type, id: it.id }));
  // Ctrl / Shift 多選中不小心點到邊緣：當作點片段本身（加選 / 範圍選取），不要打斷選取
  if ((e.ctrlKey || e.metaKey) && !useSession.getState().selected.includes(key)) return before.select({ type, id: it.id }, 'toggle');
  if (e.shiftKey && !e.ctrlKey && !e.metaKey) return before.select({ type, id: it.id }, 'range');
  if ((e.ctrlKey || e.metaKey) && (type !== 'clip' || useSession.getState().selected.length > 1)) return stretchItems(e, type, it, side);
  if (!useSession.getState().selected.includes(key)) before.select({ type, id: it.id });
  else { useSession.setState({ selection: { type, id: it.id }, activeTrack: { kind: KIND_OF[type], id: it.trackId } }); useSession.setState({ leftTab: 'editor' }); }
  const S = useStore.getState();
  const edge0 = side === 'r' ? it.start + it.duration : it.start;
  const showEffectiveSnap = (snap: { v: number; d: number }, edge: number) => {
    showSnap(snapTargetIfApplied(snap, edge));
  };
  const trimItems = (['clip', 'effect', 'audio', 'anim'] as ItemType[]).flatMap((itemType) => {
    const selectedIds = useSession.getState().selected.map(parseKey).filter((selected) => selected.type === itemType).map((selected) => selected.id);
    if (itemType === type) selectedIds.push(it.id);
    return selectedItemsAtTime(S[LIST[itemType]] as AnyItem[], selectedIds, edge0, side === 'r' ? 'end' : 'start')
      .map((item) => ({ type: itemType, item }));
  });
  const pps = useSession.getState().pps;
  const movingKeys = new Set<string>();
  const addLinkedItems = (itemType: ItemType, item: AnyItem) => {
    movingKeys.add(keyOf(itemType, item.id));
    if (item.link) {
      for (const t of ['clip', 'audio'] as ItemType[]) {
        for (const linked of S[LIST[t]] as AnyItem[]) if (linked.link === item.link) movingKeys.add(keyOf(t, linked.id));
      }
    }
  };
  trimItems.forEach(({ type: itemType, item }) => addLinkedItems(itemType, item));
  const pts = snapPoints(movingKeys);
  const end = it.start + it.duration;
  const inT = (it as Clip).in ?? 0;
  const x0 = e.clientX;
  const g0 = timeAtX(e.clientX);
  const others = spansOf(S, movingKeys);
  const lane = laneOf(type, it.trackId);
  const limitR = nextStart(others, lane, end);
  const limitL = prevEnd(others, lane, it.start);
  const itemHasIn = (itemType: ItemType, item: AnyItem) => itemType === 'clip'
    ? item.id === it.id && itemType === type ? hasIn : S.media.find((media) => media.id === (item as Clip).mediaId)?.kind === 'video'
    : itemType === 'audio';
  const itemStartBounds = (itemType: ItemType, item: AnyItem) => {
    const speed = itemSpeed(itemType, item) ?? 1;
    return {
      min: itemHasIn(itemType, item) ? Math.max(0, item.start - ((item as Clip | AudioClip).in ?? 0) / speed) : 0,
      max: item.start + item.duration - 0.05,
    };
  };
  const itemEndBounds = (itemType: ItemType, item: AnyItem) => {
    const sourceMax = itemType === 'clip'
      ? item.id === it.id && itemType === type ? maxEnd : clipMaxDur(item as Clip)
      : itemType === 'audio'
        ? item.id === it.id && itemType === type ? maxEnd : audioMaxEnd(item as AudioClip, S.media.find((media) => media.id === (item as AudioClip).mediaId))
        : Infinity;
    const inPoint = itemType === 'effect' ? 0 : (item as Clip | AudioClip).in ?? 0;
    return { min: item.start + 0.05, max: item.start + sourceMax - inPoint };
  };
  let moved = false;
  const play = dragPause();
  let speedMode = false;
  let lastClientX = x0;
  const move = (ev: { clientX: number; ctrlKey: boolean; metaKey: boolean }) => {
    lastClientX = ev.clientX;
    if (!moved && Math.abs(ev.clientX - x0) < 3) return;
    if (!moved) { beginHistoryTransaction(); play.pause(); }
    moved = true;
    const edgeBase = side === 'r' ? end : it.start;
    const d = qf(edgeBase + timeAtX(ev.clientX) - g0) - edgeBase;
    let patch: Partial<Clip> = {};
    const patches: Record<string, Partial<AnyItem>> = {};
    const resizedSpans: Span[] = [];
    const speeding = type === 'clip' && (ev.ctrlKey || ev.metaKey);
    if (speeding) {
      const anchor = side === 'r' ? it.start : end;
      const edge0 = side === 'r' ? end : it.start;
      const sn = nearest(edge0 + d, pts, pps);
      const edge = side === 'r' ? Math.max(anchor + 0.05, sn.v) : Math.max(0, Math.min(anchor - 0.05, sn.v));
      showEffectiveSnap(sn, edge);
      const sc = Math.min(10, Math.max(0.1, (edge - anchor) / (edge0 - anchor || 1e-6)));
      patch = stretchPatch(type, it, anchor, sc) as Partial<Clip>;
      if (trimItems.length > 1) {
        for (const { type: itemType, item } of trimItems) {
          const itemPatch = stretchPatch(itemType, item, anchor, sc);
          patches[keyOf(itemType, item.id)] = (speedMode !== speeding ? { ...item, ...itemPatch } : itemPatch) as Partial<AnyItem>;
          resizedSpans.push({ lane: laneOf(itemType, item.trackId), start: itemPatch.start!, duration: itemPatch.duration! });
        }
        patch = patches[key] as Partial<Clip>;
      } else {
        patches[key] = (speedMode !== speeding ? { ...it, ...patch } : patch) as Partial<AnyItem>;
        resizedSpans.push({ lane, start: patch.start!, duration: patch.duration! });
      }
      useOp.setState({ op: { key, kind: 'stretch', text: `${((itemSpeed(type, it) ?? 1) / sc).toFixed(2)}×`, keys: [key] } });
      document.body.classList.add('stretching');
      trimView(side, patch.start!, patch.duration!);
    } else if (trimItems.length > 1) {
      const sn = nearest(edge0 + d, pts, pps);
      const bounds = trimItems.map(({ type: itemType, item }) => side === 'r' ? itemEndBounds(itemType, item) : itemStartBounds(itemType, item));
      const minEdge = Math.max(...bounds.map((bound) => bound.min));
      const maxEdge = Math.min(...bounds.map((bound) => bound.max));
      const edge = Math.max(minEdge, Math.min(maxEdge, sn.v));
      showEffectiveSnap(sn, edge);
      for (const { type: itemType, item } of trimItems) {
        const itemEnd = item.start + item.duration;
        if (side === 'r') {
          const duration = Math.max(0.05, Math.min(itemEndBounds(itemType, item).max - item.start, edge - item.start));
          const itemPatch = { duration };
          patches[keyOf(itemType, item.id)] = (speedMode !== speeding ? { ...item, ...itemPatch } : itemPatch) as Partial<AnyItem>;
          resizedSpans.push({ lane: laneOf(itemType, item.trackId), start: item.start, duration });
        } else {
          const minStart = itemStartBounds(itemType, item).min;
          const start = Math.min(itemEnd - 0.05, Math.max(minStart, edge));
          const speed = itemSpeed(itemType, item) ?? 1;
          const itemPatch: Partial<AnyItem> = {
            start,
            duration: itemEnd - start,
            ...(itemHasIn(itemType, item) ? { in: itemType === 'audio' ? audioShiftIn(item as AudioClip, start - item.start) : Math.max(0, ((item as Clip | AudioClip).in ?? 0) + (start - item.start) * speed) } : {}),
          };
          patches[keyOf(itemType, item.id)] = (speedMode !== speeding ? { ...item, ...itemPatch } : itemPatch) as Partial<AnyItem>;
          resizedSpans.push({ lane: laneOf(itemType, item.trackId), start, duration: itemPatch.duration! });
        }
      }
      patch = patches[key] as Partial<Clip>;
      trimView(side, side === 'r' ? it.start : patch.start!, patch.duration!);
    } else if (side === 'r') {
      const sn = nearest(Math.max(it.start + 0.05, end + d), pts, pps);
      patch = { duration: Math.min(maxEnd - inT, Math.max(0.05, sn.v - it.start)) };
      showEffectiveSnap(sn, it.start + patch.duration!);
      trimView('r', it.start, patch.duration!);
      patches[key] = (speedMode !== speeding ? { ...it, ...patch } : patch) as Partial<AnyItem>;
      resizedSpans.push({ lane, start: it.start, duration: patch.duration! });
    } else {
      const sn = nearest(it.start + d, pts, pps);
      let s = sn.v;
      const minS = hasIn ? Math.max(0, it.start - inT / (itemSpeed(type, it) ?? 1)) : 0;
      s = Math.min(end - 0.05, Math.max(minS, s));
      showEffectiveSnap(sn, s);
      patch = { start: s, duration: end - s };
      // 素材起點跟著移動（考慮速度：2× 時拉 1 秒 = 素材 2 秒）
      if (hasIn) patch.in = type === 'audio' ? audioShiftIn(it as AudioClip, s - it.start) : Math.max(0, inT + (s - it.start) * (itemSpeed(type, it) ?? 1));
      trimView('l', s, 0);
      patches[key] = (speedMode !== speeding ? { ...it, ...patch } : patch) as Partial<AnyItem>;
      resizedSpans.push({ lane, start: patch.start!, duration: patch.duration! });
    }
    if (!speeding) {
      useOp.setState({ op: null });
      document.body.classList.remove('stretching');
    }
    useStore.getState().patchItems(patches);
    speedMode = speeding;
    const affected: Record<string, { left: number; width: number }> = {};
    for (const itemType of ['clip', 'effect', 'audio', 'anim'] as ItemType[]) {
      for (const other of useStore.getState()[LIST[itemType]] as AnyItem[]) {
        const otherKey = keyOf(itemType, other.id);
        if (movingKeys.has(otherKey)) continue;
        for (const span of resizedSpans) {
          if (!spansOverlap(span, { lane: laneOf(itemType, other.trackId), start: other.start, duration: other.duration })) continue;
          const left = Math.max(span.start, other.start);
          const right = Math.min(span.start + span.duration, other.start + other.duration);
          affected[otherKey] = { left: (left - other.start) * livePps(), width: (right - left) * livePps() };
        }
      }
    }
    useMovePreview.setState({ moving: movingKeys, affected });
  };
  const onModifier = (ev: KeyboardEvent) => {
    if (type !== 'clip' || !moved || (ev.key !== 'Control' && ev.key !== 'Meta')) return;
    move({ clientX: lastClientX, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey });
  };
  window.addEventListener('keydown', onModifier);
  window.addEventListener('keyup', onModifier);
  listen(move, (ev) => {
    window.removeEventListener('keydown', onModifier);
    window.removeEventListener('keyup', onModifier);
    useTrimView.setState({ t: null });
    showSnap(null);
    document.body.classList.remove('stretching');
    useOp.setState({ op: null });
    if (!moved) return;
    if (!Object.keys(useMovePreview.getState().affected).length) {
      endHistoryTransaction(true);
      clearMovePreview();
      play.resume();
      return;
    }
    const owner = `timeline-resize-${Date.now()}`;
    let decided = false;
    const finish = (mode?: 'overwrite' | 'insert' | 'insertAll' | 'trimFit') => {
      if (decided) return;
      decided = true;
      unsub();
      if (mode === 'trimFit') {
        if (trimItems.length > 1) {
          const patches: Record<string, Partial<AnyItem>> = {};
          const edge = side === 'r'
            ? Math.min(...trimItems.map(({ type: itemType, item }) => Math.min(itemEndBounds(itemType, item).max, nextStart(others, laneOf(itemType, item.trackId), item.start + item.duration))))
            : Math.max(...trimItems.map(({ type: itemType, item }) => Math.max(itemStartBounds(itemType, item).min, prevEnd(others, laneOf(itemType, item.trackId), item.start))));
          for (const { type: itemType, item } of trimItems) {
            const itemEnd = item.start + item.duration;
            if (side === 'r') {
              const duration = Math.max(0.05, Math.min(itemEndBounds(itemType, item).max - item.start, edge - item.start));
              patches[keyOf(itemType, item.id)] = { ...item, duration };
            } else {
              const speed = itemSpeed(itemType, item) ?? 1;
              const start = Math.max(edge, itemStartBounds(itemType, item).min);
              patches[keyOf(itemType, item.id)] = {
                ...item,
                start,
                duration: itemEnd - start,
                ...(itemHasIn(itemType, item) ? { in: itemType === 'audio' ? audioShiftIn(item as AudioClip, start - item.start) : Math.max(0, ((item as Clip | AudioClip).in ?? 0) + (start - item.start) * speed) } : {}),
              };
            }
          }
          useStore.getState().patchItems(patches);
          const primary = patches[key] as AnyItem;
        } else if (side === 'r') {
          const duration = Math.max(0.05, Math.min(maxEnd - inT, limitR - it.start));
          useStore.getState().patchItems({ [key]: { ...it, duration } });
        } else {
          const start = Math.max(limitL, hasIn ? Math.max(0, it.start - inT / (itemSpeed(type, it) ?? 1)) : 0);
          useStore.getState().patchItems({ [key]: { ...it, start, duration: end - start, ...(hasIn ? { in: type === 'audio' ? audioShiftIn(it as AudioClip, start - it.start) : Math.max(0, inT + (start - it.start) * (itemSpeed(type, it) ?? 1)) } : {}) } });
        }
      } else if (mode) {
        const current = (useStore.getState()[LIST[type]] as AnyItem[]).find((x) => x.id === it.id)!;
        const length = current.start + current.duration - end;
        useStore.getState().resolveTimelineDrop([...movingKeys], mode, side === 'r' && mode !== 'overwrite' ? { start: end, length } : undefined);
      }
      endHistoryTransaction(!!mode);
      clearMovePreview();
      play.resume();
    };
    const unsub = useMenu.subscribe((s) => {
      if (s.menu?.owner !== owner) queueMicrotask(() => { if (useMenu.getState().menu?.owner !== owner) finish(); });
    });
    const items: MenuItem[] = [
      { label: $t('覆蓋'), action: () => finish('overwrite') },
      ...(side === 'r' ? [
        { label: $t('插入'), action: () => finish('insert') },
        { label: $t('插入並移動所有軌道'), action: () => finish('insertAll') },
      ] : []),
      { label: $t('修剪以符合長度'), action: () => finish('trimFit') },
      { label: $t('取消'), action: () => finish() },
    ];
    openPlacementMenu(ev.clientX, ev.clientY, items, owner);
  });
}

/** 拖轉場的左右邊緣改長度（以剪接點為中心，兩邊對稱） */
/** 拖轉場邊緣改長度：剪接點的轉場兩邊對稱；開頭 / 結尾的轉場只拖內側那邊。邊緣會吸附 */
function resizeTransition(e: React.PointerEvent, c: Clip, side: TrSide, handle: 'l' | 'r', w: TrWindow) {
  e.stopPropagation();
  e.preventDefault();
  // Ctrl / Shift 多選中不小心點到邊緣：當作點轉場本身（加選 / 範圍選取）
  if (e.ctrlKey || e.metaKey || e.shiftKey) {
    stopPreviewFx();
    return clickTransition(trSelId(c.id, side), e);
  }
  const S = useStore.getState();
  S.select({ type: 'transition', id: trSelId(c.id, side) });
  const pps = useSession.getState().pps;
  const pts = snapPoints(new Set([trSelId(c.id, side)]));
  // 轉場的固定點：剪接點的中心 / 開頭轉場的片段開頭 / 結尾轉場的片段結尾
  const anchor = w.mode === 'cut' ? w.t0 + w.d / 2 : w.mode === 'head' ? c.start : c.start + c.duration;
  const edge0 = handle === 'r' ? w.t0 + w.d : w.t0;
  const x0 = e.clientX;
  const g0 = timeAtX(e.clientX);
  listen(
    (ev) => {
      const sn = nearest(qf(edge0 + timeAtX(ev.clientX) - g0), pts.filter((p) => Math.abs(p - anchor) > 1e-4));
      showSnap(sn.d !== Infinity ? sn.v : null);
      const half = Math.abs(sn.v - anchor);
      const d = w.mode === 'cut' ? half * 2 : half;
      useStore.getState().updateTransition(c.id, { duration: Math.round(Math.min(w.max, Math.max(0.05, d)) * 1000) / 1000 }, side);
    },
    () => showSnap(null),
  );
}

/** 雙擊轉場：選取並在編輯視窗打開（預覽範圍 = 轉場長度） */
function openTransitionEditor(c: Clip, side: TrSide) {
  stopPreviewFx();
  useStore.getState().select({ type: 'transition', id: trSelId(c.id, side) });
  openEditorWindow();
}

/** 轉場的右鍵選單：編輯 / 移除（批次套用在轉場卡片的右鍵選單、屬性面板） */
export function transitionMenu(x: number, y: number, c: Clip, side: TrSide) {
  const tr = side === 'out' ? c.transitionOut : c.transitionIn;
  if (!tr) return;
  const id = trSelId(c.id, side);
  if (!useTrSel.getState().ids.includes(id)) clickTransition(id, { ctrlKey: false, metaKey: false, shiftKey: false });
  const n = useTrSel.getState().ids.length;
  openMenu(x, y, [
    {
      label: $t('編輯轉場'),
      shortcut: $t('雙擊'),
      action: () => openTransitionEditor(c, side),
    },
    { separator: true },
    { label: $t('複製'), shortcut: 'Ctrl+C', action: () => copyTransition(id) },
    { label: n > 1 ? $t('貼上到 {0} 個轉場', n) : $t('貼上'), shortcut: 'Ctrl+V', action: hasTransitionClipboard() ? () => pasteTransition() : undefined },
    { separator: true },
    { label: n > 1 ? $t('移除 {0} 個轉場', n) : $t('移除轉場'), shortcut: 'Delete', action: () => removeTransitions(), danger: true },
  ]);
}

function itemMenu(e: React.MouseEvent, type: ItemType, it: AnyItem, media?: Media) {
  e.preventDefault();
  e.stopPropagation();
  const S = useStore.getState();
  if (!useSession.getState().selected.includes(keyOf(type, it.id))) S.select({ type, id: it.id });
  const n = useSession.getState().selected.length;
  const nest = type === 'clip' && (it as Clip).nest ? it as Clip : null;
  const items: MenuItem[] = nest ? [
    { label: $t('在自動剪輯中編輯'), shortcut: $t('雙擊'), action: () => editNest(nest) },
    { label: $t('展開'), action: () => void confirmDialog({ title: $t('展開這一塊？'), message: $t('變成一般的片段，之後不能再收回。'), ok: $t('展開') })
      .then((ok) => { if (ok) expandBlock(nest.id); }) },
    { separator: true } as MenuItem,
  ] : [
    // 編輯視窗：屬性 + 預覽的對話框（影片 / 文字片段、特效軌的特效）
    { label: $t('在編輯視窗中編輯…'), shortcut: $t('雙擊'), action: () => openItemEditor(type, it.id) }, { separator: true } as MenuItem,
    // 分割（S）、修剪（Q / W）不放選單：快捷鍵與工具列就夠了
    { label: $t('節拍'), submenu: beatMenuItems() },
    { separator: true },
    { label: n > 1 ? $t('複製 {0} 個項目', n) : $t('複製'), shortcut: 'Ctrl+C', action: S.copy },
    { label: $t('剪下'), shortcut: 'Ctrl+X', action: S.cut },
    { label: $t('貼上到播放頭'), shortcut: 'Ctrl+V', action: useSession.getState().clipboard ? () => pasteTimeline() : undefined },
    { label: $t('再製'), shortcut: 'Ctrl+D', action: duplicateTimeline },
    { separator: true },
    {
      label: $t('重新命名…'),
      action: async () => {
        const st = useStore.getState();
        const v = await promptDialog({ title: $t('重新命名'), value: itemName(type, it, st.media, st.modules) });
        if (v !== null) useStore.getState().renameItem(type, it.id, v);
      },
    },
    {
      label: n > 1 ? $t('循環播放選取範圍') : $t('循環預覽此段'),
      shortcut: '/',
      action: () => {
        useSession.getState().setLoop(selectedItemRange() ?? { a: it.start, b: it.start + it.duration });
      },
    },
    { separator: true },
  ];
  // 連結 / 群組 / 合併
  const st = useStore.getState();
  const sel = useSession.getState().selected.map(parseKey);
  const linked = sel.some(({ type: t, id }) => (st[LIST[t]] as AnyItem[]).find((x) => x.id === id)?.link);
  const grouped = sel.some(({ type: t, id }) => (st[LIST[t]] as AnyItem[]).find((x) => x.id === id)?.group);
  if (linked) items.push({ label: $t('取消影音連結'), action: () => S.unlinkSelected() });
  else if (sel.some((x) => x.type === 'clip') && sel.some((x) => x.type === 'audio')) items.push({ label: $t('連結影片與音訊'), action: () => S.linkSelected() });
  if (type === 'clip' && (it as Clip).audio) {
    items.push({ label: $t('分離音訊'), action: () => { if (!S.detachClipAudio(it.id)) toast($t('鎖定軌道無法分離音訊'), 'error'); } });
    items.push({
      label: $t('移除聲音'),
      action: () => {
        if (!useStore.getState().removeClipAudio(it.id)) toast($t('鎖定軌道無法移除聲音'), 'error');
      },
    });
  }
  if (n > 1) items.push({ label: $t('合併片段'), shortcut: 'Ctrl+J', action: () => mergeOrHint() });
  const allLocked = sel.every(({ type: t, id }) => (st[LIST[t]] as AnyItem[]).find((x) => x.id === id)?.locked);
  items.push({ label: allLocked ? $t('解鎖') : $t('鎖住'), shortcut: 'Ctrl+L', action: () => S.toggleLockSelected() });
  if (grouped) items.push({ label: $t('解除群組'), shortcut: 'Ctrl+Shift+G', action: () => S.ungroupSelected() });
  else if (n > 1) items.push({ label: $t('建立群組'), shortcut: 'Ctrl+G', action: () => S.groupSelected() });
  if ((type === 'clip' || type === 'audio') && media) {
    items.push({ label: $t('在素材分頁顯示'), action: () => revealMedia(media.id) });
    items.push({ label: mediaUsable(media) ? $t('替換素材…') : $t('重新連結素材…'), action: () => relinkWithPicker(media.id) });
  }
  const sound = sel.flatMap<{ type: 'audio' | 'clip'; id: string; muted?: true }>(({ type: t, id }) => {
    if (t === 'audio') { const a = st.audios.find((x) => x.id === id); return a ? [{ type: 'audio' as const, id, muted: a.muted }] : []; }
    if (t !== 'clip') return [];
    const c = st.clips.find((x) => x.id === id);
    const m = c && st.media.find((x) => x.id === c.mediaId);
    if (!c?.audio || !m?.hasAudio) return [];
    return [{ type: 'clip' as const, id, muted: c.audio.muted }];
  });
  if (sound.length) items.push({ label: $t(sound.every((x) => x.muted) ? '取消靜音' : '靜音'), action: () => {
    const muted = sound.every((x) => x.muted) ? undefined : true;
    for (const x of sound) x.type === 'clip' ? useStore.getState().updateClipAudio(x.id, { muted }) : useStore.getState().updateAudio(x.id, { muted });
  } });
  // 動畫：複製 / 貼上圖片列表（多選 = 貼到所有選取的動畫）
  if (type === 'anim') {
    const ids = useSession.getState().selected.filter((k) => k.startsWith('anim:')).map((k) => k.slice(5));
    items.push({ separator: true }, ...imageMenu(ids.length ? ids : [it.id]));
    if (triggerBeats(1).length && ids.some((id) => { const a = st.anims.find((x) => x.id === id); return a && !animBeatsAligned(a, triggerBeats(1)); }))
      items.push({ label: $t('對齊音樂節拍'), action: () => alignSelectedAnims(ids) });
  }
  items.push(
    { separator: true },
    { label: $t('刪除'), shortcut: 'Del', action: () => S.removeSelection() },
    { label: $t('波紋刪除'), shortcut: 'Shift+Del', action: () => S.removeSelection(true), danger: true },
    { label: $t('波紋刪除（所有軌道）'), shortcut: 'Alt+Del', action: () => S.removeSelection('all'), danger: true },
  );
  openMenu(e.clientX, e.clientY, items);
}

/** 節拍相關指令（片段右鍵選單、工具列的「節拍」選單共用） */
function beatMenuItems(): MenuItem[] {
  const has = getBeats().length > 0;
  const off = (f: () => void) => (has ? f : undefined);
  return [
    {
      label: $t('在節拍處分割'),
      submenu: [
        { label: $t('每拍'), action: off(() => splitAtBeats(1)) },
        { label: $t('每 2 拍'), action: off(() => splitAtBeats(2)) },
        { label: $t('每小節'), action: off(() => splitAtBeats(4)) },
      ],
    },
    {
      label: $t('依節拍排列'),
      submenu: [
        { label: $t('每段 1 拍'), action: off(() => fitToBeats(1)) },
        { label: $t('每段 2 拍'), action: off(() => fitToBeats(2)) },
        { label: $t('每段 1 小節'), action: off(() => fitToBeats(4)) },
        { label: $t('每段 2 小節'), action: off(() => fitToBeats(8)) },
      ],
    },
  ];
}

/** 合併選取的片段；接不起來（不是同一段素材的連續部分）就提示可以用群組 */
export function mergeOrHint() {
  const n = useStore.getState().mergeSelected();
  if (n) toast($t('已合併 {0} 處', n));
  else toast($t('只有首尾相接、而且是同一段素材連續部分的片段才能合併；不同片段可以用「建立群組」(Ctrl+G) 綁在一起'), 'error');
}

// ───────────────────────── 新增軌道面板 ─────────────────────────

interface AddTrackState { x: number; y: number; kind: TrackKind; above: number | null }

const KINDS: TrackKind[] = ['video', 'fx', 'audio'];

/** 畫面最下方的插入位置：音訊 = 最後；影片 / 特效依顯示設定（上層在下方 → 最上層；上層在上方 → 最底層） */
export function bottomSlot(kind: TrackKind): { at: number; level?: number } {
  const s = useStore.getState();
  const n = s.tracks[kind].length;
  if (kind === 'audio') return { at: n };
  const upperAtBottom = useLayout.getState().upperLayerAt === 'bottom';
  if (kind === 'video') return { at: upperAtBottom ? n : 0 };
  return upperAtBottom ? { at: n, level: s.tracks.video.length } : { at: 0, level: 0 };
}

/**
 * 新增軌道的位置：所有軌道（不分類型）照圖層順序由上到下排，p = 插在第 p 條之前（0 = 最上層、n = 最底層）。
 * 換算成畫面上的位置（上層在下方時順序相反）。
 */
function layerRows() {
  const S = useStore.getState();
  const screen = displayRows(S.tracks, useSession.getState().upperAt);
  return { screen, layer: useSession.getState().upperAt === 'top' ? screen : [...screen].reverse() };
}

/** 新軌道先加在清單最後（原本軌道的編號不變），再插到顯示順序的 screenPos */
function insertTracksAt(screenPos: number, count: Record<TrackKind, number>, layerOrder: boolean) {
  const S = useStore.getState();
  const before = displayRows(S.tracks, useSession.getState().upperAt);
  const added: { kind: TrackKind; idx: number }[] = [];
  for (const k of KINDS) {
    for (let i = 0; i < count[k]; i++) {
      added.push({ kind: k, idx: useStore.getState().tracks[k].length });
      useStore.getState().addTrack(k);
    }
  }
  // 依圖層順序指定時，畫面上的順序要跟圖層一致（上層在下方 → 反過來）
  if (layerOrder && useSession.getState().upperAt === 'bottom') added.reverse();
  const order = [...before];
  order.splice(Math.max(0, Math.min(order.length, screenPos)), 0, ...added);
  useStore.getState().reorderTracks(order);
}

/** 在某條軌道下方（畫面上）插入新軌道 */
function insertTracksBelow(kind: TrackKind, idx: number, count: Record<TrackKind, number>) {
  const S = useStore.getState();
  const before = displayRows(S.tracks, useSession.getState().upperAt);
  const pos = before.findIndex((r) => r.kind === kind && r.idx === idx);
  insertTracksAt(pos < 0 ? before.length : pos + 1, count, false);
}

/** 一次可以新增好幾種、好幾條軌道 */
function AddTrackPanel({ state, close }: { state: AddTrackState; close: () => void }) {
  const tracks = useStore((s) => s.tracks);
  const [count, setCount] = useState<Record<TrackKind, number>>({ video: 0, fx: 0, audio: 0, [state.kind]: 1 } as Record<TrackKind, number>);
  // 位置（圖層順序）：預設 = 畫面最下方
  const n = displayRows(tracks, useSession.getState().upperAt).length;
  const [layerPos, setLayerPos] = useState(() => (useSession.getState().upperAt === 'top' ? n : 0));
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: state.x, y: state.y });

  useEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({ x: Math.max(8, Math.min(state.x, innerWidth - r.width - 8)), y: Math.max(8, Math.min(state.y, innerHeight - r.height - 8)) });
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        addRef.current();
      }
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key);
    };
  }, [state, close]);

  const total = count.video + count.fx + count.audio;
  /** 從某條軌道開的（右鍵）：新軌道一律加在那條軌道下方，不用選位置 */
  const anchored = state.above !== null;
  const add = () => {
    const S = useStore.getState();
    if (anchored) {
      insertTracksBelow(state.kind, state.above!, count);
      if (total) toast($t('已新增 {0} 條軌道', total));
      return close();
    }
    insertTracksAt(useSession.getState().upperAt === 'top' ? layerPos : n - layerPos, count, true);
    if (total) toast($t('已新增 {0} 條軌道', total));
    close();
  };
  const addRef = useRef(add);
  addRef.current = () => total && add();
  const setN = (k: TrackKind, n: number) => setCount({ ...count, [k]: Math.max(0, Math.min(8, n)) });

  return (
    <div ref={ref} className={`popover add-track-pop ${anchored ? 'anchored' : ''}`} style={{ left: pos.x, top: pos.y }}>
      <div className="pop-title">{$t('新增軌道')}</div>
      {KINDS.map((k) => (
        <div key={k} className={`at-row ${count[k] ? 'on' : ''}`}>
          <span className={`at-kind ${k}`}>{ICONS[k]} {NAMES[k]}</span>
          <div className="stepper">
            <button onClick={() => setN(k, count[k] - 1)} disabled={!count[k]}><Minus size={13} /></button>
            <span>{count[k]}</span>
            <button onClick={() => setN(k, count[k] + 1)}><Plus size={13} /></button>
          </div>
        </div>
      ))}
      {!anchored && (
        <select className="select at-pos" disabled={!total} value={layerPos} onChange={(e) => setLayerPos(+e.target.value)}>
          <option value={0}>{$t('最上層')}</option>
          {layerRows().layer.map((r, i) => <option key={`${r.kind}${r.idx}`} value={i + 1}>{$t('在「{0} {1}」下層', NAMES[r.kind], r.idx + 1)}</option>)}
        </select>
      )}
      <div className="dialog-actions">
        <button className="btn" onClick={close}>{$t('取消')}</button>
        <button className="btn primary" disabled={!total} onClick={add}>{total ? $t('新增 {0} 條', total) : $t('新增')}</button>
      </div>
    </div>
  );
}

// ───────────────────────── 時間軸項目（memo：只有自己變了才重畫） ─────────────────────────

/** 拖曳中：顯示倍率 / 素材起點 */
function OpBadge({ k }: { k: string }) {
  const op = useOp((s) => (s.op?.key === k ? s.op : null));
  // 變速拖回原速（1.00×）時不顯示
  if (!op || (op.kind === 'stretch' && Math.abs(parseFloat(op.text) - 1) < 5e-3)) return null;
  return <span className={`op-badge ${op.kind}`}>{op.kind === 'stretch' ? <FastForward size={11} /> : <MoveHorizontal size={11} />} {op.text}</span>;
}

/** 目前拖曳 / 變速中的樣式 */
function useOpCls(k: string) {
  return useOp((s) => (s.op?.kind === 'stretch' && s.op.keys?.includes(k) ? 'op-stretch' : s.op?.kind === 'slip' && s.op.key === k ? 'op-slip' : ''));
}

interface ClipViewProps {
  c: Clip;
  /** 跟拍變速沒對齊節拍（在外面算，移動音樂時才會更新） */
  offBeat: boolean;
  m: Media | undefined;
  /** Sound carried by the video clip. */
  la?: AudioClip;
  name: string;
  pps: number;
  sel: boolean;
  remapName: string | null;
  drop: 'relink' | 'replace' | 'transition' | 'transitionOut' | 'remap' | 'effect' | 'mask' | null;
  /** 拖曳中的放置預覽：CSS background-image（素材縮圖 url(...)，色板是純色漸層） */
  dropThumb?: string;
}

/** 片段有追蹤：時間軸上的小標記（進度看底部的進度條） */
type BadgeQuick = { label: string; action: () => void };
const badgeTitle = (title: string, quick?: BadgeQuick) => quick ? `${title} · ${$t('Alt+點：{0}', quick.label)}` : title;

function JumpBadge({ type, item, section, title, children, className = '', quick }: {
  type: ItemType; item: AnyItem; section?: string; title: string; children: React.ReactNode; className?: string; quick?: BadgeQuick;
}) {
  return <button type="button" className={`badge click ${className}`} title={badgeTitle(title, quick)}
    onPointerDown={(e) => e.stopPropagation()}
    onDoubleClick={(e) => e.stopPropagation()}
    onClick={(e) => {
      e.stopPropagation();
      if (e.altKey && quick) { quick.action(); return; }
      useStore.getState().select({ type, id: item.id });
      if (section) focusSection(section);
    }}>{children}</button>;
}

function LockBadge({ type, item, quick }: { type: ItemType; item: AnyItem; quick?: BadgeQuick }) {
  const quickAction = quick ?? { label: $t('解鎖'), action: () => useStore.getState().toggleLockSelected([keyOf(type, item.id)], true) };
  return <button type="button" className="lock-ico" title={badgeTitle($t('解鎖'), quickAction)}
    onPointerDown={(e) => e.stopPropagation()}
    onDoubleClick={(e) => e.stopPropagation()}
    onClick={(e) => {
      e.stopPropagation();
      if (e.altKey) { quickAction.action(); return; }
      const s = useStore.getState();
      if (trackLocked(s, type, item.trackId)) return;
      // 選取它（連結、群組的一起）再解鎖：主體跳出那一組不會只解開一層
      s.select({ type, id: item.id });
      useStore.getState().toggleLockSelected();
    }}><Lock size={10} /></button>;
}

function SubjectBadge({ clip, media }: { clip: Clip; media: Media }) {
  const st = useSubjectStatus(clip, media);
  const face = clip.subject?.kind === 'face';
  return (
    <JumpBadge type="clip" item={clip} section="track" className={`face ${st.err ? 'error' : ''}`} title={st.err ?? (face ? $t('臉部追蹤') : $t('追蹤'))}>
      {face ? <ScanFace size={10} /> : <Crosshair size={10} />}
      {st.err ? ' !' : ''}
    </JumpBadge>
  );
}

/** 打開自動剪輯分頁、編輯這一塊的那一版 */
function editNest(c: Clip) {
  if (!c.nest || !takeById(c.nest)) return;
  openTake(c.nest);
  useDock.getState().activatePanel('auto');
}

/** 一整塊自動剪輯（像一支輸出好的影片）：拖邊緣 = 改播放範圍，不動那一版的內容 */
const NestView = React.memo(function NestView({ c, pps, sel }: { c: Clip; pps: number; sel: boolean }) {
  const key = keyOf('clip', c.id);
  const preview = movePreview(key);
  const opCls = useOpCls(key);
  const take = useAutoEdit((s) => s.takes.find((t) => t.id === c.nest));
  const name = c.name ?? take?.name ?? $t('自動剪輯');
  return (
    <div
      data-key={key}
      className={`clip nest ${c.locked ? 'locked' : ''} ${c.duration * pps < NARROW ? 'narrow' : ''} ${sel ? 'sel' : ''} ${take ? '' : 'missing'} ${opCls}`}
      style={{
        left: c.start * pps, width: Math.max(1, c.duration * pps),
        '--x': `${c.start * pps}px`, '--w': `${Math.max(1, c.duration * pps)}px`,
        '--overlap-left': `${preview.affected?.left ?? 0}px`, '--overlap-width': `${preview.affected?.width ?? 0}px`,
      } as React.CSSProperties}
      onPointerDown={(e) => itemPointerDown(e, 'clip', c)}
      onDoubleClick={() => editNest(c)}
      onContextMenu={(e) => itemMenu(e, 'clip', c)}
    >
      <div className="handle l" onPointerDown={(e) => resizeItem(e, 'clip', c, 'l', true)} />
      {!take && <JumpBadge type="clip" item={c} section="info" title={$t('素材遺失')} className="icon"><TriangleAlert size={12} /></JumpBadge>}
      <JumpBadge type="clip" item={c} section="info" title={$t('巢狀片段')} className="icon"><Wand2 size={11} /></JumpBadge>
      {c.locked && <LockBadge type="clip" item={c} />}
      <span className="clip-name" title={`${name} · ${c.duration.toFixed(2)}s`}>{name}</span>
      <div className="handle r" onPointerDown={(e) => resizeItem(e, 'clip', c, 'r', true, take ? take.duration : Infinity)} />
    </div>
  );
});

const ClipView = React.memo(function ClipView({ c, m, la, name: label, pps, sel, remapName, drop, dropThumb, offBeat }: ClipViewProps) {
  useMediaCache((s) => s.urls);
  const cacheLoaded = useMediaCache((s) => s.loaded);
  const key = keyOf('clip', c.id);
  const preview = movePreview(key);
  const dropAffected = animDropAffected(c, pps);
  const opCls = useOpCls(key);
  const isText = !!c.text;
  const ok = isText || mediaUsable(m);
  const relinkGhost = (drop === 'relink' || drop === 'replace') && dropThumb;
  const sp = itemSpeed('clip', c) ?? 1;
  const name = ok ? label : $t('遺失：{0}', label);
  return (
    <div
      data-key={key}
      className={`clip ${c.locked ? 'locked' : ''} ${c.duration * pps < NARROW ? 'narrow' : ''} ${la ? 'av' : ''} ${isText ? 'textclip' : ''} ${sel ? 'sel' : ''} ${ok && !(drop === 'relink' && dropThumb) ? '' : 'missing'} ${drop ? 'drop-hint' : ''} ${preview.moving ? 'move-ghost' : ''} ${preview.affected || dropAffected ? 'move-affected' : ''} ${opCls}`}
      style={{
        left: c.start * pps,
        width: Math.max(1, c.duration * pps),
        '--x': `${c.start * pps}px`, '--w': `${Math.max(1, c.duration * pps)}px`,
        '--overlap-left': `${(preview.affected ?? dropAffected)?.left ?? 0}px`, '--overlap-width': `${(preview.affected ?? dropAffected)?.width ?? 0}px`,
        backgroundImage: relinkGhost ? dropThumb : !isText && thumbOf(m) ? `url(${thumbOf(m)})` : undefined,
      } as React.CSSProperties}
      title={ok ? undefined : $t('素材遺失：把素材拖到這裡、或右鍵「重新連結素材…」')}
      onPointerDown={(e) => itemPointerDown(e, 'clip', c)}
      onDoubleClick={() => openItemEditor('clip', c.id)}
      onContextMenu={(e) => itemMenu(e, 'clip', c, m)}
    >
      <div className="handle l" onPointerDown={(e) => resizeItem(e, 'clip', c, 'l', m?.kind === 'video')} />
      {isText && <JumpBadge type="clip" item={c} section="text" title={$t('文字')} className="icon text-ico">T</JumpBadge>}
      {m?.kind === 'video' && !cacheLoaded[m.id] && <span className="cache-loading">{$t('讀取中…')}</span>}
      {!ok && <JumpBadge type="clip" item={c} section="info" title={$t('素材遺失')} className="icon"><TriangleAlert size={12} /></JumpBadge>}
      {ok && !isText && m && <ClipBars clip={c} media={m} width={c.duration * pps} />}
      {c.link && <JumpBadge type="clip" item={c} section="info" title={$t('連結')} className="icon" quick={{ label: $t('取消影音連結'), action: () => useStore.getState().unlinkSelected([key]) }}><Link2 size={11} /></JumpBadge>}
      {c.group && <JumpBadge type="clip" item={c} section="info" title={$t('群組')} className="icon" quick={{ label: $t('解除群組'), action: () => useStore.getState().ungroupSelected([key]) }}><Group size={11} /></JumpBadge>}
      {c.locked && <LockBadge type="clip" item={c} />}
      <span className="clip-name" title={`${name} · ${c.duration.toFixed(2)}s`}>{name}</span>
      {(remapName || +sp.toFixed(2) !== 1) && <JumpBadge type="clip" item={c} section="speed" title={`${remapName ?? $t('變速')} · ${+sp.toFixed(2)}×`}><Gauge size={10} /></JumpBadge>}
      {offBeat && <JumpBadge type="clip" item={c} section="speed" title={$t('未對齊節拍')} quick={{ label: $t('對齊節拍'), action: () => useStore.getState().updateClip(c.id, { remap: alignBeatRemap(c) }) }}><Music size={10} />!</JumpBadge>}
      {!!c.effects?.some((f) => !f.base) && <JumpBadge type="clip" item={c} section={`cfx.${c.effects!.find((f) => !f.base)!.id}`} title={$t('片段特效')}><Sparkles size={10} /> {c.effects!.filter((f) => !f.base).length}</JumpBadge>}
      {tracking(c) && ok && !isText && m && <SubjectBadge clip={c} media={m} />}
      {drop === 'replace' && <span className="badge replace-tag"><Replace size={10} /> {$t('取代')}</span>}
      {drop === 'effect' && <span className="badge replace-tag"><Plus size={10} /> {$t('片段特效')}</span>}
      {drop === 'mask' && <span className="badge replace-tag"><Plus size={10} /> {$t('片段遮罩')}</span>}
      <OpBadge k={key} />
      {ok && !!c.audio?.muted && (
        <JumpBadge type="clip" item={c} section="sound" title={$t('靜音')} quick={{ label: $t('取消靜音'), action: () => useStore.getState().updateClipAudio(c.id, { muted: undefined }) }}><VolumeX size={10} /></JumpBadge>
      )}
      {la && (
        <div className="av-strip" title={$t('原音')}>
          {ok && <Waveform media={m!} audio={la} width={Math.max(4, c.duration * pps)} />}
          {la.fadeIn > 0 && <div className="fade in" style={{ width: la.fadeIn * pps }} />}
          {la.fadeOut > 0 && <div className="fade out" style={{ width: la.fadeOut * pps }} />}
        </div>
      )}
      <div className="handle r" onPointerDown={(e) => resizeItem(e, 'clip', c, 'r', m?.kind === 'video', clipMaxDur(c))} />
    </div>
  );
});

const TransitionView = React.memo(function TransitionView({ c, prev, next, side, pps, sel, name }: { c: Clip; prev: Clip | undefined; next: Clip | undefined; side: TrSide; pps: number; sel: boolean; name: string }) {
  const w = transitionWindow(prev, c, side, next);
  if (!w) return null;
  const S = useStore.getState();
  const hint = w.mode === 'head' ? $t('從透明轉入') : w.mode === 'tail' ? $t('轉到透明') : '';
  return (
    <div
      className={`transition ${w.mode} ${w.d * pps < 16 ? 'narrow' : ''} ${sel ? 'sel' : ''}`}
      data-tr={`${c.id}:${side}`}
      title={$t('{0}（拖兩側調整長度）', name) + (hint ? ` · ${hint}` : '')}
      style={{ left: w.t0 * pps, width: Math.max(2, w.d * pps) }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.button === 0) { stopPreviewFx(); clickTransition(trSelId(c.id, side), e); }
      }}
      onDoubleClick={(e) => { e.stopPropagation(); openTransitionEditor(c, side); }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        transitionMenu(e.clientX, e.clientY, c, side);
      }}
    >
      {w.mode !== 'head' && <div className="handle l" onPointerDown={(e) => resizeTransition(e, c, side, 'l', w)} />}
      <span>{w.mode === 'head' ? <ArrowRightFromLine size={11} /> : w.mode === 'tail' ? <ArrowRightToLine size={11} /> : <ArrowRightLeft size={11} />} {w.d * pps > 60 ? name : ''}</span>
      {w.mode !== 'tail' && <div className="handle r" onPointerDown={(e) => resizeTransition(e, c, side, 'r', w)} />}
    </div>
  );
});

/** 特效方塊裡的觸發點（相對方塊開頭的秒數，逗號分隔：字串才不會讓 memo 每次都重畫） */
function fxTriggerMarks(f: FxItem, trBlock: boolean): string {
  if (!f.trigger) return '';
  const s = useStore.getState();
  let marks: number[];
  if (trBlock) {
    // 轉場方塊：範圍內（含兩端）會套上轉場的剪接點
    marks = cutPoints(s.clips, cutTracks(f, s.tracks), s.tracks, true).filter((p) => p >= f.start - 0.01 && p <= f.start + f.duration + 0.01);
  } else {
    const tr = f.trigger;
    if (tr.kind === 'hits') marks = tr.hits.filter((h) => h.t > 1e-4).map((h) => f.start + h.t);
    else marks = triggerMarks(tr.kind === 'cut' ? cutPoints(s.clips, cutTracks(f, s.tracks), s.tracks) : triggerBeats(tr.every), f.start, f.start + f.duration, tr);
  }
  return marks.slice(0, 400).map((p) => (p - f.start).toFixed(4)).join(',');
}

const FxView = React.memo(function FxView({ f, pps, sel, name, drop, masked, marks, tr, offBeat }: { f: FxItem; pps: number; sel: boolean; name: string; drop: boolean; masked: boolean; marks: string; tr: boolean; offBeat: boolean }) {
  const key = keyOf('effect', f.id);
  const preview = movePreview(key);
  const opCls = useOpCls(key);
  return (
    <div
      data-key={key}
      className={`fxitem ${f.locked ? 'locked' : ''} ${f.duration * pps < NARROW ? 'narrow' : ''} ${tr ? 'trblock' : ''} ${f.kind === 'remap' ? 'remapblock' : ''} ${sel ? 'sel' : ''} ${drop ? 'drop-hint replace' : ''} ${preview.moving ? 'move-ghost' : ''} ${preview.affected ? 'move-affected' : ''} ${opCls}`}
      style={{ left: f.start * pps, width: Math.max(1, f.duration * pps), '--x': `${f.start * pps}px`, '--w': `${Math.max(1, f.duration * pps)}px`, '--overlap-left': `${preview.affected?.left ?? 0}px`, '--overlap-width': `${preview.affected?.width ?? 0}px` } as React.CSSProperties}
      onPointerDown={(e) => itemPointerDown(e, 'effect', f)}
      onDoubleClick={() => openItemEditor('effect', f.id)}
      onContextMenu={(e) => itemMenu(e, 'effect', f)}
    >
      <div className="handle l" onPointerDown={(e) => resizeItem(e, 'effect', f, 'l', false)} />
      {marks && marks.split(',').map((m) => <i key={m} className="fx-trig" style={{ left: Number(m) * pps }} />)}
      {f.trigger && <JumpBadge type="effect" item={f} section="trigger" title={$t('觸發')} className="icon">{tr ? <ArrowRightLeft size={10} /> : <Repeat size={10} />}</JumpBadge>}
      {offBeat && <JumpBadge type="effect" item={f} section="speed" title={$t('未對齊節拍')} quick={{ label: $t('對齊節拍'), action: () => { const remap = alignBeatRemap({ start: f.start, duration: f.duration, remap: f.remap! }); useStore.getState().updateEffect(f.id, { moduleId: remap.moduleId === 'remap-beat' ? beatModuleId(remap.beat!.variant) : remap.moduleId, remap, params: remap.params }); } }}><Music size={10} />!</JumpBadge>}
      {f.group && <JumpBadge type="effect" item={f} section="info" title={$t('群組')} className="icon" quick={{ label: $t('解除群組'), action: () => useStore.getState().ungroupSelected([key]) }}><Group size={11} /></JumpBadge>}
      {f.locked && <LockBadge type="effect" item={f} />}
      <span className="clip-name" title={`${name} · ${f.duration.toFixed(2)}s`}>{name}</span>
      {!!f.stack?.length && <JumpBadge type="effect" item={f} section={`sfx.${f.stack![0].id}`} title={$t('另外疊加 {0} 個特效', f.stack.length)}><Layers size={10} /> {f.stack.length}</JumpBadge>}
      {masked && <JumpBadge type="effect" item={f} section="fx.mask" title={$t('有遮罩')}><CircleDashed size={10} /></JumpBadge>}
      {drop && <span className="badge replace-tag"><Replace size={10} /> {$t('取代')}</span>}
      <OpBadge k={key} />
      <div className="handle r" onPointerDown={(e) => resizeItem(e, 'effect', f, 'r', false)} />
    </div>
  );
});

/** 動畫方塊的名稱：自己取的 → 範本的名稱 → 「動畫」 */
const animLabel = (a: AnimItem) => a.name ?? templateName(a.presetId) ?? $t('動畫');

const AnimView = React.memo(function AnimView({ a, pps, sel, missing, offBeat }: { a: AnimItem; pps: number; sel: boolean; missing: boolean; offBeat: boolean }) {
  const key = keyOf('anim', a.id);
  const preview = movePreview(key);
  const dropAffected = animDropAffected(a, pps);
  const opCls = useOpCls(key);
  return <div data-key={key}
    className={`fxitem animblock ${a.locked ? 'locked' : ''} ${sel ? 'sel' : ''} ${missing ? 'missing' : ''} ${preview.moving ? 'move-ghost' : ''} ${preview.affected || dropAffected ? 'move-affected' : ''} ${opCls}`}
    style={{ left: a.start * pps, width: Math.max(1, a.duration * pps), '--x': `${a.start * pps}px`, '--w': `${Math.max(1, a.duration * pps)}px`, '--overlap-left': `${(preview.affected ?? dropAffected)?.left ?? 0}px`, '--overlap-width': `${(preview.affected ?? dropAffected)?.width ?? 0}px` } as React.CSSProperties}
    onPointerDown={(e) => itemPointerDown(e, 'anim', a)} onDoubleClick={() => openItemEditor('anim', a.id)} onContextMenu={(e) => itemMenu(e, 'anim', a)}>
    <div className="handle l" onPointerDown={(e) => resizeItem(e, 'anim', a, 'l', false)} />
    {a.locked && <LockBadge type="anim" item={a} />}
    <span className="clip-name" title={animLabel(a)}>{animLabel(a)}</span>
    {missing && <JumpBadge type="anim" item={a} section="slots" title={$t('缺少素材')}><TriangleAlert size={10} /></JumpBadge>}
    {offBeat && <JumpBadge type="anim" item={a} section="beat-align" title={$t('未對齊節拍')} quick={{ label: $t('對齊節拍'), action: () => alignSelectedAnims([a.id]) }}><Music size={10} />!</JumpBadge>}
    <OpBadge k={key} />
    <div className="handle r" onPointerDown={(e) => resizeItem(e, 'anim', a, 'r', false)} />
  </div>;
});

/**
 * 比左右內距（10px × 2 + 邊框）還窄的片段：border-box 的寬度撐不下內距、邊框，畫出來會比實際長度寬，
 * 縮小時看起來跟其他軌道對不齊 → 拿掉內距和邊框、不畫裡面的東西（寬度照實際長度，最少 1px）
 */
const NARROW = 24;

const AudioView = React.memo(function AudioView({ a, m, pps, sel }: { a: AudioClip; m: Media | undefined; pps: number; sel: boolean }) {
  const label = a.name ?? m?.name ?? $t('未知素材');
  const key = keyOf('audio', a.id);
  const preview = movePreview(key);
  const opCls = useOpCls(key);
  const ok = mediaUsable(m);
  const w = Math.max(1, a.duration * pps);
  return (
    <div
      data-key={key}
      className={`audioitem ${a.locked ? 'locked' : ''} ${w < NARROW ? 'narrow' : ''} ${sel ? 'sel' : ''} ${ok ? '' : 'missing'} ${preview.moving ? 'move-ghost' : ''} ${preview.affected ? 'move-affected' : ''} ${opCls}`}
      style={{ left: a.start * pps, width: w, '--x': `${a.start * pps}px`, '--w': `${w}px`, '--overlap-left': `${preview.affected?.left ?? 0}px`, '--overlap-width': `${preview.affected?.width ?? 0}px` } as React.CSSProperties}
      title={ok ? undefined : $t('素材遺失：右鍵「重新連結素材…」')}
      onPointerDown={(e) => itemPointerDown(e, 'audio', a)}
      onDoubleClick={() => openItemEditor('audio', a.id)}
      onContextMenu={(e) => itemMenu(e, 'audio', a, m)}
    >
      {ok && <Waveform media={m} audio={a} width={w} />}
      {a.muted && <JumpBadge type="audio" item={a} section="sound" title={$t('靜音')} quick={{ label: $t('取消靜音'), action: () => useStore.getState().updateAudio(a.id, { muted: undefined }) }}><VolumeX size={10} /></JumpBadge>}
      {ok && <AudioBeats a={a} pps={pps} />}
      {+(a.rate ?? 1).toFixed(2) !== 1 && <JumpBadge type="audio" item={a} section="sound" title={$t('速率')}>{+(a.rate ?? 1).toFixed(2)}×</JumpBadge>}
      <OpBadge k={key} />
      {a.fadeIn > 0 && <div className="fade in" style={{ width: a.fadeIn * pps }} />}
      {a.fadeOut > 0 && <div className="fade out" style={{ width: a.fadeOut * pps }} />}
      <div className="handle l" onPointerDown={(e) => resizeItem(e, 'audio', a, 'l', true)} />
      {!ok && <JumpBadge type="audio" item={a} section="info" title={$t('素材遺失')} className="icon"><TriangleAlert size={12} /></JumpBadge>}
      {a.link && <JumpBadge type="audio" item={a} section="info" title={$t('連結')} className="icon" quick={{ label: $t('取消影音連結'), action: () => useStore.getState().unlinkSelected([key]) }}><Link2 size={11} /></JumpBadge>}
      {a.group && <JumpBadge type="audio" item={a} section="info" title={$t('群組')} className="icon" quick={{ label: $t('解除群組'), action: () => useStore.getState().ungroupSelected([key]) }}><Group size={11} /></JumpBadge>}
      {a.locked && <LockBadge type="audio" item={a} />}
      <span className="clip-name" title={`${label} · ${a.duration.toFixed(2)}s`}>{ok ? label : $t('遺失：{0}', label)}</span>
      <div className="handle r" onPointerDown={(e) => resizeItem(e, 'audio', a, 'r', true, audioMaxEnd(a, ok ? m : undefined))} />
    </div>
  );
});

// ───────────────────────── 軌道層級（特效軌插在影片軌之間） ─────────────────────────

const rowH = (tracks: Tracks, kind: TrackKind, idx: number) => tracks[kind][idx]?.height ?? Math.round(TRACK_H[kind] * TRACK_SCALE[useLayout.getState().trackSize]);

/** 軌道在畫面上往上 / 下移一格（任何種類的軌道都可以互相交錯）；to = 'top' / 'bottom' 直接移到最上 / 最下 */
function moveRow(kind: TrackKind, idx: number, to: -1 | 1 | 'top' | 'bottom') {
  const S = useStore.getState();
  const rows = displayRows(S.tracks, useSession.getState().upperAt);
  const i = rows.findIndex((r) => r.kind === kind && r.idx === idx);
  if (i < 0) return;
  const rest = rows.filter((_, j) => j !== i);
  const at = to === 'top' ? 0 : to === 'bottom' ? rest.length : Math.max(0, Math.min(rest.length, i + to));
  if (at === i) return;
  rest.splice(at, 0, rows[i]);
  S.reorderTracks(rest);
}

function fxLevelLabel(tracks: Tracks, idx: number) {
  const lv = fxLevel(tracks, idx);
  if (lv >= tracks.video.length) return $t('作用於所有影片軌');
  if (lv === 0) return $t('在所有影片軌下方（不會作用到任何影片）');
  return $t('只作用於「影片 1 ~ {0}」', lv);
}

// ───────────────────────── 時間軸 ─────────────────────────

type TrackDrag = { moving: string[]; over: { kind: TrackKind; idx: number; edge: 'top' | 'bottom' } | null };

/** 畫面上的軌道位置 → 軌道 id */
const rowTrack = (r: Row): { kind: TrackKind; id: string } => ({ kind: r.kind, id: trackAt(useStore.getState().tracks, r.kind, r.idx) });

export function copySelectedTracks(rows = useTrackSel.getState().keys.map(parseRowKey)) {
  useStore.getState().copyTracks(rows);
}

function selectNewTracks(ids: string[]) {
  if (!ids.length) return;
  const s = useStore.getState();
  const rows = displayRows(s.tracks, useSession.getState().upperAt);
  const keys = rows.filter((r) => ids.includes(s.tracks[r.kind][r.idx].id)).map(rowKey);
  useTrackSel.setState({ keys, anchor: keys[keys.length - 1] ?? null, focus: true });
  const last = rows.find((r) => rowKey(r) === keys[keys.length - 1]);
  if (last) s.setActiveTrack(rowTrack(last));
}

export function pasteSelectedTracks(anchor?: Row) {
  const s = useStore.getState();
  const selected = anchor ? [anchor] : useTrackSel.getState().keys.map(parseRowKey);
  selectNewTracks(s.pasteTracks(selected.map(rowTrack)));
}

export function duplicateSelectedTracks(rows = useTrackSel.getState().keys.map(parseRowKey)) {
  selectNewTracks(useStore.getState().duplicateTracks(rows));
}

/** 點軌道選取；Ctrl 點已選的軌道 = 取消選取，作用中的軌道改成還選著的最後一條 */
function pickTrack(rows: Row[], r: Row, mode: 'single' | 'toggle' | 'range') {
  clickTrack(rows, r, mode);
  const keys = useTrackSel.getState().keys;
  const st = useStore.getState();
  if (keys.includes(rowKey(r))) st.setActiveTrack(rowTrack(r));
  else st.setActiveTrack(keys.length ? rowTrack(parseRowKey(keys[keys.length - 1])) : null);
}

/** 刪除多條軌道（鎖住的也可以）；上面有項目先確認，整批算一步復原 */
export async function deleteTracks(rows: Row[]) {
  const st = useStore.getState();
  const list = rows.filter((r) => st.tracks[r.kind][r.idx]);
  if (!list.length) return;
  if (list.filter((r) => r.kind === 'video').length >= st.tracks.video.length) return toast($t('至少要保留一條影片軌'), 'error');
  const n = list.reduce((a, r) => a + st.trackItemCount(r.kind, r.idx), 0);
  if (n > 0) {
    const ok = await confirmDialog({
      title: $t('刪除軌道？'),
      message:
        list.length > 1
          ? $t('選取的 {0} 條軌道上還有 {1} 個項目，會一起被刪除（可以用 Ctrl+Z 復原）。', list.length, n)
          : $t('「{0} {1}」上還有 {2} 個項目，會一起被刪除（可以用 Ctrl+Z 復原）。', NAMES[list[0].kind], list[0].idx + 1, n),
      ok: $t('刪除'),
      danger: true,
    });
    if (!ok) return;
  }
  // 從編號大的刪，前面的編號才不會跑掉（各類型的編號互不影響）
  beginHistoryTransaction();
  for (const r of [...list].sort((a, b) => b.idx - a.idx)) useStore.getState().deleteTrack(r.kind, r.idx);
  endHistoryTransaction(true);
  useTrackSel.setState({ keys: [], anchor: null, focus: false });
}

/** 沒有任何項目的軌道（鎖定的也算：空的就沒東西要保護）；影片軌全空時留第一條（至少要有一條影片軌） */
function emptyTracks(): Row[] {
  const st = useStore.getState();
  const rows = KINDS.flatMap((kind) => st.tracks[kind].map((_, idx) => ({ kind, idx })))
    .filter((r) => st.trackItemCount(r.kind, r.idx) === 0);
  const video = rows.filter((r) => r.kind === 'video');
  return video.length >= st.tracks.video.length ? rows.filter((r) => r !== video[0]) : rows;
}

export function Timeline() {
  useMediaCache((s) => s.urls);
  const clips = useStore((s) => s.clips);
  const anims = useStore((s) => s.anims);
  const effects = useStore((s) => s.effects);
  const audios = useStore((s) => s.audios);
  const markers = useStore((s) => s.markers);
  const tracks = useStore((s) => s.tracks);
  const labelPx = useLayout((s) => s.tlLabelPx);
  const labelFloor = 140 + Math.max(0, Math.max(...(['video', 'fx', 'audio'] as TrackKind[]).map((k) => String(tracks[k].length).length)) - 2) * 9;
  const labelW = Math.max(labelPx, labelFloor);
  const media = useStore((s) => s.media);
  const modules = useStore((s) => s.modules);
  const pps = useSession((s) => s.pps);
  const sel = useSession((s) => s.selection);
  /** 一起選取的轉場（多選） */
  const trIds = useTrSel((s) => s.ids);
  const selected = useSession((s) => s.selected);
  const drag = useDrag((s) => s.drag);
  const placement = usePlacementPreview((s) => s.items);
  const upperAt = useLayout((s) => s.upperLayerAt);
  // store 需要知道顯示方向（新增軌道 / 取消連結時判斷「下面」是哪裡）
  useEffect(() => {
    if (useSession.getState().upperAt !== upperAt) useSession.setState({ upperAt });
  }, [upperAt]);
  const activeTrack = useSession((s) => s.activeTrack);
  const S = useStore.getState();
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [addTrack, setAddTrack] = useState<AddTrackState | null>(null);
  const [trackDrag, setTrackDrag] = useState<TrackDrag | null>(null);
  useLayout((s) => s.trackSize); // 改設定時重畫
  const trackSel = useTrackSel((s) => s.keys);
  // 軌道增減 → 編號會變，清掉軌道多選
  const trackCount = tracks.video.length + tracks.fx.length + tracks.audio.length;
  useEffect(() => {
    const current = useTrackSel.getState();
    const valid = new Set(displayRows(useStore.getState().tracks, useSession.getState().upperAt).map(rowKey));
    const keys = current.keys.filter((key) => valid.has(key));
    if (keys.length !== current.keys.length) useTrackSel.setState({ keys, anchor: keys.includes(current.anchor ?? '') ? current.anchor : keys.at(-1) ?? null, focus: current.focus && !!keys.length });
  }, [trackCount]);
  // 最後點的是不是軌道標籤：決定 Delete 刪軌道還是刪片段
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const focus = !!(e.target as Element | null)?.closest?.('.tl-label');
      if (useTrackSel.getState().focus !== focus) useTrackSel.setState({ focus });
    };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, []);
  // 點選片段（或用鍵盤換片段）→ 軌道選取變成只有那個片段所在的軌道
  useEffect(
    () =>
      useSession.subscribe((s, p) => {
        if (s.selection === p.selection || !s.selection || !s.activeTrack) return;
        const k = rowKey({ kind: s.activeTrack.kind, idx: trackIndex(useStore.getState().tracks, s.activeTrack.kind, s.activeTrack.id) });
        useTrackSel.setState({ keys: [k], anchor: k, focus: false });
      }),
    [],
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  /** 看得到的時間軸寬度（px） */
  const [view, setView] = useState({ w: 800 });
  // 時間軸長度：預設 MIN_LEN 秒；專案更長就是專案長度再多 10%（不會無限往右延伸）；至少填滿看得到的寬度
  const dur = Math.max(projectDuration({ clips, effects, audios, anims }), ...markers.map((m) => m.t));
  const end = Math.max(MIN_LEN, dur * 1.1 + 2, view.w / pps);
  /** 縮放時要固定在畫面上同一個位置的時間點（滑鼠 / 播放頭 / 畫面中間） */
  const zoomAnchor = useRef<{ t: number; off: number } | null>(null);
  // 縮放後、畫面繪製前就把捲動位置對好：不會先閃一幀錯的位置
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const a = zoomAnchor.current;
    zoomAnchor.current = null;
    if (!el || !a) return;
    el.scrollLeft = Math.max(0, a.t * pps - a.off);
  }, [pps]);
  const selSet = new Set(selected);

  const timeAt = (clientX: number) => Math.max(0, (clientX - innerRef.current!.getBoundingClientRect().left - labelW) / pps);

  // 用按鈕 / 選單加入項目後：捲到它並閃一下
  const reveal = useReveal((s) => s.n);
  useEffect(() => {
    if (!reveal) return;
    const sel = useReveal.getState().target ?? useSession.getState().selection;
    if (!sel) return;
    const el = innerRef.current?.querySelector<HTMLElement>(`[data-key="${sel.type}:${sel.id}"]`);
    if (!el) return;
    // 時間軸自己管水平捲動（overflow-x: hidden），scrollIntoView 不可靠：自己算
    const box = scrollRef.current;
    const it = sel.type === 'clip' || sel.type === 'effect' || sel.type === 'audio' || sel.type === 'anim' ? (useStore.getState()[LIST[sel.type]] as AnyItem[]).find((x) => x.id === sel.id) : undefined;
    if (box && it) {
      const pps = useSession.getState().pps;
      const viewW = box.clientWidth - labelW;
      const a = it.start * pps, b = (it.start + it.duration) * pps;
      if (a < box.scrollLeft || a > box.scrollLeft + viewW - 40) box.scrollLeft = Math.max(0, a - Math.min(80, viewW / 4));
      else if (b > box.scrollLeft + viewW && b - a < viewW) box.scrollLeft = b - viewW + 20;
      const r = el.getBoundingClientRect(), v = box.getBoundingClientRect();
      if (r.top < v.top + 26) box.scrollTop -= v.top + 26 - r.top; // 尺規那一列（sticky）不要擋到
      else if (r.bottom > v.bottom) box.scrollTop += r.bottom - v.bottom;
    }
    if (!useReveal.getState().flash) return;
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
    const t = setTimeout(() => el.classList.remove('flash'), 1300);
    return () => clearTimeout(t);
  }, [reveal]);

  useEffect(() => {
    const el = scrollRef.current!;
    const onWheel = (e: WheelEvent) => {
      let action = wheelViewAction(e, useLayout.getState().wheelScroll);
      // 滑鼠在左邊軌道名稱欄：一律上下捲
      if (action.kind === 'scrollX' && (e.target as Element).closest?.('.tl-label')) action = { kind: 'scrollY', delta: e.deltaY || e.deltaX };
      if (action.kind !== 'zoom') {
        if (!action.delta) return;
        e.preventDefault();
        if (action.kind === 'scrollX') el.scrollLeft += action.delta;
        else el.scrollTop += action.delta;
        return;
      }
      e.preventDefault();
      const s = useStore.getState();
      const rect = el.getBoundingClientRect();
      const off = e.clientX - rect.left - labelW;
      const np = Math.min(PPS_MAX, Math.max(PPS_MIN, useSession.getState().pps * (action.delta < 0 ? 1.15 : 1 / 1.15)));
      if (np === useSession.getState().pps) return;
      zoomAnchor.current = { t: (el.scrollLeft + off) / useSession.getState().pps, off }; // 滑鼠底下的時間點不動
      useSession.getState().setPps(np);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    // 中鍵拖曳：上下左右平移時間軸（先擋掉瀏覽器的中鍵自動捲動）
    const noAutoScroll = (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); };
    const onPan = (e: PointerEvent) => { if (e.button === 1) panScroll(e, el); };
    el.addEventListener('mousedown', noAutoScroll);
    el.addEventListener('pointerdown', onPan, true);
    // 時間軸至少填滿看得到的寬度
    const updView = () => {
      const w = el.clientWidth - labelW;
      setView((v) => (v.w === w ? v : { w }));
    };
    updView();
    // 捲動位置：F5 / 面板重新打開時回到上次的地方（等專案載入、片段畫出來，捲軸才夠長）；回到之前不記，免得蓋掉
    let viewReady = false;
    const remember = () => viewReady && rememberScroll(el.scrollLeft, el.scrollTop);
    el.addEventListener('scroll', remember, { passive: true });
    // 片段名稱貼著畫面左邊（CSS 用 --tl-sl 算內縮）
    const stick = () => el.style.setProperty('--tl-sl', `${el.scrollLeft}px`);
    stick();
    el.addEventListener('scroll', stick, { passive: true });
    let gone = false;
    void projectRestored().then(() =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (gone) return;
          const v = savedScroll();
          if (v) {
            el.scrollLeft = v.sl;
            el.scrollTop = v.st;
          }
          viewReady = true;
        }),
      ),
    );
    const ro = new ResizeObserver(updView);
    ro.observe(el);
    // 其他方式縮放（滑桿、= / - 鍵、選單）：播放頭在畫面內就固定播放頭，否則固定畫面中間
    const unsub = useSession.subscribe((s, p) => {
      if (s.pps === p.pps || zoomAnchor.current) return;
      const viewW = el.clientWidth - labelW;
      const px = s.time * p.pps - el.scrollLeft;
      const off = px >= 0 && px <= viewW ? px : viewW / 2;
      zoomAnchor.current = { t: (el.scrollLeft + off) / p.pps, off };
    });
    const fit = () => {
      const dur = Math.max(1, projectDuration(useStore.getState()));
      const np = Math.min(PPS_MAX, Math.max(PPS_MIN, (el.clientWidth - labelW - 40) / dur));
      if (np !== useSession.getState().pps) zoomAnchor.current = { t: 0, off: 0 }; // 縮放沒變就不會重畫，不能留下錨點
      useSession.getState().setPps(np);
      el.scrollLeft = 0;
    };
    window.addEventListener('timeline-fit', fit);
    const reveal = () => {
      const x = useSession.getState().time * useSession.getState().pps;
      const viewW = el.clientWidth - labelW;
      if (x > el.scrollLeft + viewW - 40 || x < el.scrollLeft) el.scrollLeft = x - viewW / 2;
    };
    window.addEventListener('timeline-reveal-playhead', reveal);
    return () => {
      el.removeEventListener('scroll', remember);
      el.removeEventListener('scroll', stick);
      gone = true;
      ro.disconnect();
      unsub();
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('mousedown', noAutoScroll);
      el.removeEventListener('pointerdown', onPan, true);
      window.removeEventListener('timeline-fit', fit);
      window.removeEventListener('timeline-reveal-playhead', reveal);
    };
  }, []);

  /** 在尺規拖曳定位播放頭：即時預覽 */
  const scrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    stopPreviewFx();
    // 播放頭對齊到 1/60 秒一格
    useSession.getState().setTime(nearest(snapFrame(timeAt(e.clientX)), markerSnapPoints(S.markers)).v);
    document.body.classList.add('resizing-v');
    listen(
      (ev) => {
        setScrubbing(true); // 真的拖了才播聲音（單擊不出聲）
        useSession.getState().setTime(nearest(snapFrame(timeAt(ev.clientX)), markerSnapPoints(useStore.getState().markers)).v);
      },
      () => {
        setScrubbing(false);
        document.body.classList.remove('resizing-v');
      },
    );
  };

  /** 框選：在空白處按住拖曳 */
  /** onClick：沒拖曳（單純點一下）時呼叫 */
  const startMarquee = (e: React.PointerEvent, onClick?: () => void) => {
    if (e.button !== 0) return;
    e.preventDefault();
    stopPreviewFx();
    const additive = e.ctrlKey || e.metaKey || e.shiftKey;
    const st0 = useStore.getState();
    const base = additive ? useSession.getState().selected : [];
    const baseSel = (additive && base.find((k) => useSession.getState().selection && k === keyOf(useSession.getState().selection!.type as ItemType, useSession.getState().selection!.id))) || null;
    const x0 = e.clientX, y0 = e.clientY;
    const clamp = marqueeClamp(e.currentTarget);
    let moved = false;
    // 框到的先後順序；主要選取（屬性面板顯示的）固定用最早框到、還在框裡的那個，框框變大時面板才不會跳
    const seen: string[] = [];
    let lastSig: string | null = null;
    listen(
      (ev) => {
        if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        moved = true;
        const [x1, y1] = clamp(ev.clientX, ev.clientY);
        const r = { x0, y0, x1, y1 };
        setMarquee(r);
        const L = Math.min(r.x0, r.x1), R = Math.max(r.x0, r.x1), T = Math.min(r.y0, r.y1), B = Math.max(r.y0, r.y1);
        const hits: string[] = [];
        innerRef.current!.querySelectorAll<HTMLElement>('[data-key]').forEach((el) => {
          const b = el.getBoundingClientRect();
          if (b.right >= L && b.left <= R && b.bottom >= T && b.top <= B) hits.push(el.dataset.key!);
        });
        const sig = hits.join('|');
        if (sig === lastSig) return;
        lastSig = sig;
        for (const k of hits) if (!seen.includes(k)) seen.push(k);
        const keys = Array.from(new Set([...base, ...hits]));
        const primary = baseSel && keys.includes(baseSel) ? baseSel : seen.find((k) => hits.includes(k));
        const s = useStore.getState();
        // 主要選取放最後（store 用最後一個決定作用中軌道）
        s.selectKeys(primary ? [...keys.filter((k) => k !== primary), primary] : keys);
        const after = useStore.getState();
        if (primary && useSession.getState().selected.includes(primary)) useSession.setState({ selection: parseKey(primary) });
      },
      () => {
        setMarquee(null);
        if (!moved) onClick?.();
        if (!moved && !additive) useStore.getState().select(null);
      },
    );
  };

  /**
   * 拖曳軌道標籤改順序。影片 / 音訊：同類型之間；
   * 特效軌：可以拖到影片軌之間（決定它作用在哪些影片軌上）
   */
  const startTrackDrag = (e: React.PointerEvent, kind: TrackKind, idx: number) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, .tl-resize')) return;
    e.preventDefault();
    const y0 = e.clientY;
    let moved = false;
    let over: TrackDrag['over'] = null;
    const me = rowKey({ kind, idx });
    const mode = e.ctrlKey || e.metaKey ? 'toggle' : e.shiftKey ? 'range' : 'single';
    // 拖選取中的軌道 = 整組一起移動；拖沒選取的 = 只移動這條
    const sel0 = useTrackSel.getState().keys;
    const moving = mode === 'single' && sel0.includes(me) ? sel0 : [me];
    listen(
      (ev) => {
        if (!moved && Math.abs(ev.clientY - y0) < 4) return;
        moved = true;
        over = null;
        for (const el of document.elementsFromPoint(ev.clientX, ev.clientY)) {
          const d = (el as HTMLElement).dataset;
          if (!d?.rowKind) continue;
          // 任何軌道都可以拖到任何位置：滑鼠在目標軌道的上半 = 插在它上面、下半 = 下面
          const r = (el as HTMLElement).getBoundingClientRect();
          over = { kind: d.rowKind as TrackKind, idx: Number(d.rowIdx), edge: ev.clientY < r.top + r.height / 2 ? 'top' : 'bottom' };
          // 同一個縫隙只用一種表示：「下一條的上緣」一律換成「上一條的下緣」（上一條在拖曳的軌道裡就不換）
          if (over.edge === 'top') {
            const st = useStore.getState();
            const rows = displayRows(st.tracks, useSession.getState().upperAt);
            const prev = rows[rows.findIndex((x) => x.kind === over!.kind && x.idx === over!.idx) - 1];
            if (prev && !moving.includes(rowKey(prev))) over = { kind: prev.kind, idx: prev.idx, edge: 'bottom' };
          }
          break;
        }
        setTrackDrag({ moving, over });
      },
      () => {
        setTrackDrag(null);
        const st = useStore.getState();
        const rows = displayRows(st.tracks, useSession.getState().upperAt);
        if (!moved) {
          return pickTrack(rows, { kind, idx }, mode);
        }
        if (!over) return;
        const target = rows.find((r) => r.kind === over!.kind && r.idx === over!.idx);
        const next = target && moveRows(rows, moving, target, over.edge);
        if (!next) return;
        // 移動後編號會變：用新順序的位置找回移動的軌道，保持選取
        const pos = next.map((r, i) => (moving.includes(rowKey(r)) ? i : -1)).filter((i) => i >= 0);
        st.reorderTracks(next);
        const after = displayRows(useStore.getState().tracks, useSession.getState().upperAt);
        const keys = pos.map((i) => rowKey(after[i]));
        useTrackSel.setState({ keys: moving.length > 1 || sel0.includes(me) ? keys : [keys[0]], anchor: keys[0] });
        const a = after[next.findIndex((r) => rowKey(r) === me)];
        if (a) st.setActiveTrack(rowTrack(a));
      },
    );
  };

  /** 拖軌道標籤下緣：改軌道高度（雙擊恢復預設） */
  const startResize = (e: React.PointerEvent, kind: TrackKind, idx: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const h0 = rowH(useStore.getState().tracks, kind, idx);
    const y0 = e.clientY;
    document.body.classList.add('resizing-h');
    listen(
      (ev) => useStore.getState().setTrackHeight(kind, idx, h0 + ev.clientY - y0),
      () => document.body.classList.remove('resizing-h'),
    );
  };

  // 給 memo 的子元件一個固定的 callback
  const scrubRef = useRef(scrub);
  scrubRef.current = scrub;
  const stableScrub = useCallback((e: React.PointerEvent) => scrubRef.current(e), []);

  const openAddTrack = (x: number, y: number, kind: TrackKind, above: number | null) => setAddTrack({ x, y, kind, above });
  /** 右鍵軌道：新增軌道 → 影片 / 效果 / 音訊（加在這條軌道下方）；最後一項開完整的新增軌道面板 */
  const addTrackMenu = (e: React.MouseEvent, kind: TrackKind, idx: number): MenuItem => ({
    label: $t('新增軌道'),
    submenu: [
      ...KINDS.map((k) => ({
        label: NAMES[k],
        action: () => {
          insertTracksBelow(kind, idx, { video: 0, fx: 0, audio: 0, [k]: 1 } as Record<TrackKind, number>);
          toast($t('已新增{0}軌', NAMES[k]));
        },
      })),
      { separator: true },
      { label: $t('新增軌道…'), action: () => openAddTrack(e.clientX, e.clientY, kind, idx) },
    ],
  });

  const laneMenu = (e: React.MouseEvent, kind: TrackKind, idx: number) => {
    e.preventDefault();
    const t = timeAt(e.clientX);
    const locked = !!tracks[kind][idx]?.locked;
    openMenu(e.clientX, e.clientY, [
      { label: $t('貼上到這裡'), shortcut: 'Ctrl+V', action: useSession.getState().clipboard ? () => pasteTimeline({ time: t, track: idx, kind }, { x: e.clientX, y: e.clientY }) : undefined },
      { label: $t('選取軌道上所有片段'), action: !locked && trackItemKeys(kind, idx).length ? () => selectTrackItems(kind, idx) : undefined },
      { label: $t('選取這裡之後的片段'), action: !locked && trackItemKeys(kind, idx, t).length ? () => selectTrackItems(kind, idx, t) : undefined },
      ...(useSession.getState().loop ? [{ label: $t('停止循環'), action: () => useSession.getState().setLoop(null) }] : []),
      ...(kind === 'video' ? [{ label: $t('在這裡加入文字'), action: () => S.addText('title', t, idx) }] : []),
      { separator: true },
      addTrackMenu(e, kind, idx),
    ]);
  };

  // 軌道改名：清空 = 改回預設名稱
  const renameTrack = async (kind: TrackKind, idx: number) => {
    const t = tracks[kind][idx];
    if (!t) return;
    const v = await promptDialog({ title: $t('重新命名'), value: t.name ?? `${NAMES[kind]} ${idx + 1}` });
    if (v === null || v === undefined) return;
    const name = v.trim();
    S.renameTrack(kind, t.id, name && name !== `${NAMES[kind]} ${idx + 1}` ? name : undefined);
  };
  const labelMenu = (e: React.MouseEvent, kind: TrackKind, idx: number) => {
    e.preventDefault();
    const st = tracks[kind][idx];
    const selectedRows = useTrackSel.getState().keys.includes(rowKey({ kind, idx }))
      ? useTrackSel.getState().keys.map(parseRowKey) : [{ kind, idx }];
    const items: MenuItem[] = [
      { label: $t('複製'), shortcut: 'Ctrl+C', action: () => copySelectedTracks(selectedRows) },
      { label: $t('貼上'), shortcut: 'Ctrl+V', action: () => pasteSelectedTracks({ kind, idx }) },
      { label: $t('再製'), shortcut: 'Ctrl+D', action: () => duplicateSelectedTracks(selectedRows) },
      { separator: true },
      { label: $t('選取軌道上所有片段'), action: !st.locked && trackItemKeys(kind, idx).length ? () => selectTrackItems(kind, idx) : undefined },
      { label: $t('重新命名…'), action: () => void renameTrack(kind, idx) },
      { separator: true },
      addTrackMenu(e, kind, idx),
      { separator: true },
      { label: st.hidden ? $t('顯示軌道') : $t('隱藏軌道'), action: kind !== 'audio' ? () => S.toggleTrack(kind, idx, 'hidden') : undefined },
      { label: st.muted ? $t('取消靜音') : $t('靜音'), action: kind !== 'fx' ? () => S.toggleTrack(kind, idx, 'muted') : undefined },
      { label: st.locked ? $t('解鎖軌道') : $t('鎖定軌道'), action: () => S.toggleTrack(kind, idx, 'locked') },
      { label: $t('恢復預設高度'), action: st.height ? () => S.setTrackHeight(kind, idx, undefined) : undefined },
    ];
    {
      const rows = displayRows(tracks, useSession.getState().upperAt);
      const i = rows.findIndex((r) => r.kind === kind && r.idx === idx);
      items.push({ separator: true });
      // 右鍵的軌道在多選裡：整組一起移
      const sel = useTrackSel.getState().keys;
      const group = sel.length > 1 && sel.includes(rowKey({ kind, idx })) ? sel : null;
      const toEnd = (to: 'top' | 'bottom') => {
        if (!group) return (to === 'top' ? i > 0 : i < rows.length - 1) ? () => moveRow(kind, idx, to) : undefined;
        const next = moveRowsToEnd(rows, group, to);
        if (!next) return undefined;
        return () => {
          const pos = next.map((r, j) => (group.includes(rowKey(r)) ? j : -1)).filter((j) => j >= 0);
          useStore.getState().reorderTracks(next);
          const after = displayRows(useStore.getState().tracks, useSession.getState().upperAt);
          useTrackSel.setState({ keys: pos.map((j) => rowKey(after[j])) });
        };
      };
      items.push(
        { label: $t('移到最上方'), action: toEnd('top') },
        { label: $t('移到最下方'), action: toEnd('bottom') },
      );
    }
    // 右鍵的軌道在多選裡：整組一起刪
    const selKeys = useTrackSel.getState().keys;
    const delGroup = selKeys.length > 1 && selKeys.includes(rowKey({ kind, idx })) ? selKeys.map(parseRowKey) : [{ kind, idx }];
    items.push(
      { separator: true },
      {
        label: delGroup.length > 1 ? $t('刪除 {0} 條軌道', delGroup.length) : $t('刪除軌道'),
        shortcut: 'Delete',
        danger: true,
        action: () => void deleteTracks(delGroup),
      },
    );
    const empty = emptyTracks();
    items.push({
      label: empty.length ? $t('移除空軌道（{0}）', empty.length) : $t('移除空軌道'),
      action: empty.length ? () => { void deleteTracks(empty); toast($t('已移除 {0} 條空軌道', empty.length)); } : undefined,
    });
    openMenu(e.clientX, e.clientY, items);
  };

  const modName = (id: string) => { const m = modules.find((x) => x.id === id); return m ? displayName(m.name) : $t('（遺失模組）'); };
  const isTrBlock = (f: FxItem) => modules.find((x) => x.id === f.moduleId)?.kind === 'transition';
  const isSel = (type: ItemType, id: string) => selSet.has(keyOf(type, id));
  const mediaOf = (id: string) => media.find((m) => m.id === id);
  const dropClip = drag?.target?.kind === 'clip' ? drag.target : null;
  const dropFx = drag?.target?.kind === 'effect' ? drag.target.fxId : null;
  const dropThumb = (() => {
    if (drag?.payload.kind === 'color') return `linear-gradient(${drag.payload.color}, ${drag.payload.color})`;
    const t = drag?.payload.kind === 'media' ? thumbOf(mediaOf(drag.payload.id)) : undefined;
    return t ? `url(${t})` : undefined;
  })();

  // 影片 / 特效軌的上下順序：預設上層顯示在下方（可在設定切換）
  // 所有軌道的顯示順序：音訊軌可以排在任何位置（新增的軌道放在最下面）
  const rows = displayRows(tracks, upperAt);

  // 節拍對齊標記在這裡算：方塊是 memo 的，移動音樂時它們自己不會重畫
  const beatGrid = triggerBeats(1);
  const renderLane = (kind: TrackKind, idx: number) => {
    const tid = tracks[kind][idx]?.id;
    if (kind === 'video') {
      const sorted = sortClips(clips.filter((c) => c.trackId === tid));
      return [...sorted.map((c, i) => {
        const isDrop = dropClip?.clipId === c.id ? dropClip.action : null;
        return (
          <React.Fragment key={c.id}>
            {c.nest ? <NestView c={c} pps={pps} sel={isSel('clip', c.id)} /> : <ClipView
              c={c}
              m={c.text ? undefined : mediaOf(c.mediaId)}
              la={clipAudioInput(c)}
              name={itemName('clip', c, media, modules)}
              pps={pps}
              sel={isSel('clip', c.id)}
              remapName={c.remap.moduleId === 'remap-none' || (c.remap.moduleId === 'remap-speed' && Number(c.remap.params.speed ?? 1) === 1) ? null : modName(c.remap.moduleId)}
              drop={isDrop}
              dropThumb={isDrop === 'relink' || isDrop === 'replace' ? dropThumb : undefined}
              offBeat={c.remap.moduleId === 'remap-beat' && !beatRemapAligned(c, beatGrid)}
            />}
            {c.transitionIn && (
              <TransitionView c={c} prev={sorted[i - 1]} next={sorted[i + 1]} side="in" pps={pps} sel={trIds.includes(c.id)} name={modName(c.transitionIn.moduleId)} />
            )}
            {c.transitionOut && (
              <TransitionView c={c} prev={sorted[i - 1]} next={sorted[i + 1]} side="out" pps={pps} sel={trIds.includes(trSelId(c.id, 'out'))} name={modName(c.transitionOut.moduleId)} />
            )}
            {isDrop === 'transition' && <div className="transition ghost" style={{ left: (c.start - 0.2) * pps, width: 0.4 * pps }}><ArrowRightLeft size={11} /></div>}
            {isDrop === 'transitionOut' && <div className="transition ghost" style={{ left: (c.start + c.duration - 0.4) * pps, width: 0.4 * pps }}><ArrowRightToLine size={11} /></div>}
          </React.Fragment>
        );
      }), ...anims.filter((a) => a.trackId === tid).map((a) => <AnimView key={a.id} a={a} pps={pps} sel={isSel('anim', a.id)} missing={a.slots.some((slot) => a.layers.some((l) => l.slotId === slot.id && !l.text) && (!slot.mediaId || !mediaUsable(mediaOf(slot.mediaId))))} offBeat={!!beatGrid.length && !animBeatsAligned(a, beatGrid)} />)];
    }
    if (kind === 'fx') {
      return effects
        .filter((f) => f.trackId === tid)
        .map((f) => (
          <FxView key={f.id} f={f} pps={pps} sel={isSel('effect', f.id)} name={(f.name ?? modName(f.moduleId)) + (f.stack?.length ? ` +${f.stack.length}` : '')} drop={dropFx === f.id} masked={!!f.mask && f.mask.shape !== 'none'} marks={fxTriggerMarks(f, isTrBlock(f))} tr={isTrBlock(f)} offBeat={f.kind === 'remap' && f.remap?.moduleId === 'remap-beat' && !beatRemapAligned({ start: f.start, duration: f.duration, remap: f.remap }, beatGrid)} />
        ));
    }
    return audios.filter((a) => a.trackId === tid).map((a) => <AudioView key={a.id} a={a} m={mediaOf(a.mediaId)} pps={pps} sel={isSel('audio', a.id)} />);
  };

  /** 拖曳中：在目標位置顯示淡淡的「放開後的樣子」 */
  const ghostFor = (kind: TrackKind, idx: number) => {
    const batch = drag?.target?.kind === 'lane' ? drag.target.items?.filter((g) => g.kind === kind && g.track === idx) : undefined;
    if (batch) return batch.map((g, i) => <div
      key={`${g.id}:${i}`}
      className={`${kind === 'video' ? 'clip' : 'audioitem'} drop-ghost`}
      style={{ left: g.start * pps, width: Math.max(8, g.duration * pps), backgroundImage: g.thumb ? `url(${g.thumb})` : undefined }}
    ><span className="clip-name">{g.label}</span></div>);
    const g = drag?.target?.kind === 'lane' && drag.target.lane === kind && drag.target.idx === idx ? drag.target : null;
    if (!g) return null;
    const cls = kind === 'video' ? 'clip' : kind === 'fx' ? 'fxitem' : 'audioitem';
    const color = drag?.payload.kind === 'color' ? drag.payload.color : undefined;
    return (
      <div
        className={`${cls} drop-ghost`}
        style={{
          left: g.time * pps,
          width: Math.max(8, g.duration * pps),
          backgroundImage: kind === 'video' && dropThumb ? dropThumb : undefined,
          background: color,
        }}
      >
        <span className="clip-name">{g.label}</span>
      </div>
    );
  };

  const pendingFor = (kind: TrackKind, idx: number) => placement
    .filter((g) => KIND_OF[g.type] === kind && g.track === idx)
    .map((g, i) => (
      <div
        key={`${g.type}:${g.track}:${g.start}:${i}`}
        className={`${kind === 'video' ? 'clip' : kind === 'fx' ? 'fxitem' : 'audioitem'} drop-ghost placement-ghost`}
        style={{ left: g.start * pps, width: Math.max(8, g.duration * pps), backgroundImage: g.thumb ? `url(${g.thumb})` : undefined }}
      >
        <span className="clip-name">{g.label}</span>
      </div>
    ));

  /** 特效軌的層級分隔：上一列是特效、這一列是影片時畫一條線，提示特效只作用到線以下 */
  const fxBoundary = (i: number) => !!rows[i - 1] && rows[i].kind !== 'audio' && rows[i - 1].kind !== 'audio' && rows[i].kind !== rows[i - 1].kind;
  const newAnimRow = drag?.payload.kind === 'anim' && drag.target?.kind === 'lane' && drag.target.idx === tracks.video.length
    ? <div className="tl-row tlf-flow-row video" style={{ height: TRACK_H.video }}>
      <div className="tl-label tlf-flow-label">{$t('影片 {0}', tracks.video.length + 1)}</div>
      <div className="lane tlf-flow-cell">{ghostFor('video', tracks.video.length)}</div>
    </div> : null;

  return (
    <div
      className="timeline"
      style={{ '--tl-label-w': `${labelW}px`, '--tlf-label-width': `${labelW}px` } as React.CSSProperties}
      onPointerDownCapture={(e) => {
        // 跟時間軸互動 → 其他輸入框（例如素材庫的搜尋）失去焦點，Ctrl+Z 等快捷鍵才會作用在時間軸
        const ae = document.activeElement as HTMLElement | null;
        if (ae && ae !== document.body && !(e.currentTarget as HTMLElement).contains(ae)) ae.blur();
        // 跟時間軸互動 → 預覽面板回到時間軸畫面
        stopPreviewFx();
        closeSource();
      }}
    >
      <TimelineToolbar />
      <div className="tl-scroll" ref={scrollRef} style={{ '--osb-left': `${labelW}px` } as React.CSSProperties}>
        <div className={`tl-inner ${trackDrag ? 'track-dragging' : ''}`} ref={innerRef} style={{ width: labelW + end * pps }} onPointerDown={(e) => {
          if (e.target === e.currentTarget && e.clientX >= scrollRef.current!.getBoundingClientRect().left + labelW) startMarquee(e);
        }}>
          <div className="tl-row tlf-flow-row ruler-row">
            <div className="tl-label tlf-flow-label corner">
              <LabelSplit className="tlf-split-inline" width={labelW} min={140} max={360}
                onChange={(px) => {
                  // 拖曳中只改畫面（CSS 變數 + 內容寬度），放開才存：每一格都存會整條時間軸重畫
                  const w = Math.max(px, labelFloor), scroll = scrollRef.current, root = scroll?.closest<HTMLElement>('.timeline');
                  root?.style.setProperty('--tl-label-w', `${w}px`); root?.style.setProperty('--tlf-label-width', `${w}px`);
                  scroll?.style.setProperty('--osb-left', `${w}px`);
                  if (innerRef.current) innerRef.current.style.width = `${w + end * pps}px`;
                }}
                onCommit={(tlLabelPx) => useLayout.getState().set({ tlLabelPx })} left={() => scrollRef.current!.getBoundingClientRect().left} />
            </div>
            <Ruler end={end} pps={pps} onPointerDown={stableScrub} />
          </div>

          {useSession.getState().upperAt === 'top' && newAnimRow}
          {rows.map(({ kind, idx }, i) => {
            const st = tracks[kind][idx];
            const h = rowH(tracks, kind, idx);
            const dragging = !!trackDrag?.moving.includes(rowKey({ kind, idx }));
            const ov = trackDrag?.over && trackDrag.over.kind === kind && trackDrag.over.idx === idx && !dragging ? trackDrag.over.edge : null;
            const compact = h < 34;
            return (
              <div
                key={kind + idx}
                className={`tl-row tlf-flow-row ${kind} ${st.locked ? 'locked' : ''} ${(activeTrack?.kind === kind && activeTrack.id === st.id) || trackSel.includes(rowKey({ kind, idx })) ? 'active' : ''} ${dragging ? 'row-dragging' : ''} ${ov ? `row-drop drop-${ov}` : ''} ${fxBoundary(i) ? 'fx-boundary' : ''} ${compact ? 'compact' : ''}`}
                style={{ height: h }}
                data-row-kind={kind}
                data-row-idx={idx}
              >
                <div
                  className="tl-label tlf-flow-label"
                  onPointerDown={(e) => startTrackDrag(e, kind, idx)}
                  onContextMenu={(e) => labelMenu(e, kind, idx)}
                  title={kind === 'fx' ? $t('{0}\n拖曳到影片軌之間改變作用範圍，右鍵更多選項', fxLevelLabel(tracks, idx)) : $t('拖曳到任何位置調整順序（影片 / 特效 / 音訊軌可以交錯），下緣拖曳調整高度，右鍵更多選項')}
                >
                  <span className="tl-name" title={st.name} onDoubleClick={(e) => { e.stopPropagation(); void renameTrack(kind, idx); }}>{ICONS[kind]} {st.name ?? `${NAMES[kind]} ${idx + 1}`}</span>
                  <span className="track-btns">
                    <button className={st.locked ? 'off' : ''} title={st.locked ? $t('解鎖軌道') : $t('鎖定軌道')} onPointerDown={(e) => e.stopPropagation()} onClick={() => S.toggleTrack(kind, idx, 'locked')}>{st.locked ? <Lock size={13} /> : <Unlock size={13} />}</button>
                    {kind !== 'audio' && (
                      <button className={st.hidden ? 'off' : ''} title={$t('顯示 / 隱藏')} onClick={() => S.toggleTrack(kind, idx, 'hidden')}>{st.hidden ? <EyeOff size={13} /> : <Eye size={13} />}</button>
                    )}
                    {kind !== 'fx' && (
                      <button className={st.muted ? 'off' : ''} title={$t('靜音')} onClick={() => S.toggleTrack(kind, idx, 'muted')}>{st.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}</button>
                    )}
                  </span>
                  <div
                    className="tl-resize"
                    title={$t('拖曳調整軌道高度（雙擊恢復預設）')}
                    onPointerDown={(e) => startResize(e, kind, idx)}
                    onDoubleClick={() => S.setTrackHeight(kind, idx, undefined)}
                  />
                </div>
                <div
                  className={`lane tlf-flow-cell ${st.hidden ? 'hidden' : ''} ${st.locked ? 'locked' : ''}`}
                  data-lane-kind={kind}
                  data-lane-idx={idx}
                  onPointerDown={(e) => {
                    if (e.target !== e.currentTarget || e.button !== 0) return;
                    // 點軌道空白處 = 跟點左側標籤一樣選軌道（Ctrl 加選、Shift 連選）；拖曳 = 框選片段
                    const mode = e.ctrlKey || e.metaKey ? 'toggle' : e.shiftKey ? 'range' : 'single';
                    const pick = () => {
                      const S2 = useStore.getState();
                      pickTrack(displayRows(S2.tracks, useSession.getState().upperAt), { kind, idx }, mode);
                    };
                    if (st.locked) return pick();
                    startMarquee(e, pick);
                  }}
                  onContextMenu={(e) => laneMenu(e, kind, idx)}
                >
                  {renderLane(kind, idx)}
                  {ghostFor(kind, idx)}
                  {pendingFor(kind, idx)}
                  {!drag && kind === 'video' && idx === 0 && clips.length === 0 && <div className="track-hint">{$t('把素材拖到這裡')}</div>}
                  {!drag && kind === 'fx' && idx === 0 && effects.length === 0 && <div className="track-hint">{$t('把特效拖到這裡')}</div>}
                  {!drag && kind === 'audio' && idx === 0 && audios.length === 0 && <div className="track-hint">{$t('把音樂拖到這裡')}</div>}
                </div>
              </div>
            );
          })}

          {useSession.getState().upperAt === 'bottom' && newAnimRow}
          <div className="tl-row tlf-flow-row add-row">
            <div className="tl-label tlf-flow-label add">
              <button className="add-main" title={$t('新增軌道（可一次新增多條）')} onClick={(e) => openAddTrack(e.clientX, e.clientY - 200, 'video', null)}><Plus size={14} /> {$t('新增軌道')}</button>
            </div>
            <div className="lane tlf-flow-cell add-lane" onPointerDown={(e) => e.target === e.currentTarget && startMarquee(e)}>
              <div className="quick-wrap">
              {KINDS.map((k) => (
                <button
                  key={k}
                  className={`quick-add ${k}`}
                  title={$t('新增一條{0}軌（{1}）', NAMES[k], $t('最下方'))}
                  onClick={() => {
                    const b = bottomSlot(k);
                    S.addTrack(k, b.at, b.level);
                    toast($t('已新增{0}軌', NAMES[k]));
                  }}
                >
                  <Plus size={12} /> {ICONS[k]} {NAMES[k]}
                </button>
              ))}
              </div>
            </div>
          </div>

          <div className="tl-overlay" style={{ left: labelW }}>
            <BeatLines pps={pps} />
            <MarkerLines pps={pps} />
            <Playhead pps={pps} labelW={labelW} scrollRef={scrollRef} />
            <SnapLine pps={pps} />
          </div>
        </div>
      </div>
      <div className="tl-column-cover" aria-hidden="true" />
      {marquee && (
        <div
          className="marquee"
          style={{
            left: Math.min(marquee.x0, marquee.x1),
            top: Math.min(marquee.y0, marquee.y1),
            width: Math.abs(marquee.x1 - marquee.x0),
            height: Math.abs(marquee.y1 - marquee.y0),
          }}
        />
      )}
      {addTrack && <AddTrackPanel state={addTrack} close={() => setAddTrack(null)} />}
    </div>
  );
}

// 縮放滑桿用對數刻度：5 ~ 1200 px/s（放到最大一格 1/60 秒 = 20px）
const ZMIN = PPS_MIN, ZMAX = PPS_MAX;
const toSlider = (pps: number) => (Math.log(pps / ZMIN) / Math.log(ZMAX / ZMIN)) * 1000;
const fromSlider = (v: number) => ZMIN * Math.pow(ZMAX / ZMIN, v / 1000);

function TimelineToolbar() {
  const { canUndo, canRedo } = useHistory();
  const snap = useSession((s) => s.snap);
  const pps = useSession((s) => s.pps);
  const beatsOn = useLayout((s) => s.beats);
  const S = useStore.getState();
  return (
    <div className="tl-toolbar">
      <button className="tbtn" disabled={!canUndo} onClick={undo} title={$t('復原 (Ctrl+Z)')}><Undo2 size={15} /></button>
      <button className="tbtn" disabled={!canRedo} onClick={redo} title={$t('重做 (Ctrl+Shift+Z)')}><Redo2 size={15} /></button>
      <span className="sep" />
      <button className="tbtn" onClick={S.split} title={$t('在播放頭分割 (S)')}><Scissors size={14} /> <span className="tb-lbl">{$t('分割')}</span></button>
      <button className={`tbtn ${snap ? 'on' : ''}`} onClick={() => useSession.getState().setSnap(!snap)} title={$t('磁吸對齊 (N)')}><Magnet size={14} /> <span className="tb-lbl">{$t('磁吸')}</span></button>
      <button
        className={`tbtn ${beatsOn ? 'on' : ''}`}
        title={$t('節拍格線與節拍指令')}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          openMenu(r.left, r.bottom + 2, [
            { label: $t('顯示節拍格線'), checked: beatsOn, action: () => useLayout.getState().set({ beats: !beatsOn }) },
            {
              label: $t('節拍間隔'),
              submenu: [
                { label: $t('每拍'), checked: useLayout.getState().beatDivision === 1, action: () => useLayout.getState().set({ beatDivision: 1 }) },
                { label: $t('半拍'), checked: useLayout.getState().beatDivision === 2, action: () => useLayout.getState().set({ beatDivision: 2 }) },
                { label: $t('四分之一拍'), checked: useLayout.getState().beatDivision === 4, action: () => useLayout.getState().set({ beatDivision: 4 }) },
              ],
            },
            { separator: true },
            ...beatMenuItems(),
          ]);
        }}
      >
        <Drum size={14} /> <span className="tb-lbl">{$t('節拍')}</span> <ChevronDown size={11} />
      </button>
      <span className="spacer" />
      <input className="zoom" type="range" min={0} max={1000} value={toSlider(pps)} onChange={(e) => useSession.getState().setPps(fromSlider(+e.target.value))} title={$t('時間軸縮放（Ctrl+滾輪）')} />
      <button className="tbtn" onClick={() => window.dispatchEvent(new Event('timeline-fit'))} title={$t('整個專案符合視窗 (\\)')}><ArrowLeftRight size={14} /> <span className="tb-lbl">{$t('符合')}</span></button>
    </div>
  );
}

/** Timeline waveform uses the editor's output envelope and source timing. */
function Waveform({ media, audio, width }: { media: Media; audio: AudioClip; width: number }) {
  const entries = useMediaCache((s) => s.entries);
  const ref = useRef<HTMLCanvasElement>(null);
  const theme = useResolvedTheme((s) => s.theme);
  const { in: inT, duration, rate, regions, keys, volume, volL, volR, fadeIn, fadeOut, channels, muted } = audio;
  useEffect(() => {
    const c = ref.current;
    const peaks = peaksOf(media);
    if (!c) return;
    const W = Math.max(1, Math.min(8192, Math.round(width)));
    const H = 40;
    c.width = W;
    c.height = H;
    const g = c.getContext('2d')!;
    const sourceTimes = audioWaveformSourceTimes(audio, 0, duration, W);
    const gains = Array.from({ length: W }, (_, x) => audioWaveformGain(audio, ((x + 0.5) / W) * duration));
    const draw = (left: ArrayLike<number>, right?: ArrayLike<number>) => {
      g.clearRect(0, 0, W, H);
      g.fillStyle = getComputedStyle(c).getPropertyValue('--wave').trim() || 'rgba(110, 231, 200, 0.75)';
      for (let x = 0; x < W; x++) {
        const gain = gains[x];
        const level = !right || channels === 'left' ? left[x] ?? 0
          : channels === 'right' ? right[x] ?? 0
          : channels === 'mono' ? Math.max(left[x] ?? 0, right[x] ?? 0)
          : channels === 'swap' ? Math.max((right[x] ?? 0) * gain.left, (left[x] ?? 0) * gain.right)
          : Math.max((left[x] ?? 0) * gain.left, (right[x] ?? 0) * gain.right);
        const h = Math.max(1, Math.min(1, level * gain.volume) * H);
        g.fillRect(x, (H - h) / 2, 1, h);
      }
    };
    if (peaks) {
      const ps = peaksPerSecOf(media);
      const levels = new Array<number>(W);
      for (let x = 0; x < W; x++) {
        const i0 = Math.floor(sourceTimes[x] * ps);
        const i1 = Math.max(i0, Math.floor(sourceTimes[x + 1] * ps));
        let m = 0;
        for (let i = i0; i <= i1 && i < peaks.length; i++) m = Math.max(m, peaks[i]);
        levels[x] = m;
      }
      // Cached peaks combine channels; the decoded buffer below refines channel-specific levels.
      draw(levels.map((level, x) => level * (channels === 'left' || channels === 'right' || channels === 'mono' ? 1 : Math.max(gains[x].left, gains[x].right))));
    }
    let alive = true;
    void getAudioBuffer(media.url).then((buf) => {
      if (!alive || !buf) return;
      const data = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
      const peak = audioBufferPeak(buf);
      const stretched = regions?.some((r) => r.stretch && Math.abs(r.stretch - 1) > 1e-6);
      const levels = (channel: number) => {
        const samples = [data[Math.min(channel, data.length - 1)]];
        return stretched
          ? Array.from({ length: W }, (_, x) => waveformLevels(samples, buf.sampleRate,
            sourceTimes[x], sourceTimes[x + 1] - sourceTimes[x], 1, peak)[0])
          : waveformLevels(samples, buf.sampleRate, sourceTimes[0], sourceTimes[W] - sourceTimes[0], W, peak);
      };
      const left = levels(channels === 'right' ? 1 : 0);
      draw(left, data.length > 1 && channels !== 'left' && channels !== 'right' ? levels(1) : undefined);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media, inT, duration, rate, regions, keys, volume, volL, volR, fadeIn, fadeOut, channels, muted, width, theme, entries]);
  return <canvas ref={ref} className={`wave ${muted ? 'off' : ''}`} />;
}

const Ruler = React.memo(function Ruler({ end, pps, onPointerDown }: { end: number; pps: number; onPointerDown: (e: React.PointerEvent) => void }) {
  // 放大到最後，最小的刻度是一格（時間軸格線）；有數字的刻度用整數格數算，不會累積誤差
  useLayout((l) => l.timeGrid);
  const { major, minor } = rulerSteps(pps);
  const n = Math.round(major * fps());
  const ticks: number[] = [];
  for (let f = 0; f / fps() <= end; f += n) ticks.push(f / fps());
  const loop = useSession((s) => s.loop);
  const markers = useStore((s) => s.markers);
  const w = minor * pps;
  const clear = async () => {
    if (!useStore.getState().markers.length) return;
    if (await confirmDialog({ title: $t('清除所有標記'), message: $t('清除所有標記？'), ok: $t('清除'), danger: true })) useStore.getState().clearMarkers();
  };
  const rename = async (id: string) => {
    const marker = useStore.getState().markers.find((m) => m.id === id);
    if (!marker) return;
    const name = await promptDialog({ title: $t('重新命名標記'), value: marker.name });
    if (name?.trim()) useStore.getState().updateMarker(id, { name: name.trim() });
  };
  const menu = (e: React.MouseEvent, id?: string) => {
    e.preventDefault(); e.stopPropagation();
    const items: MenuItem[] = id ? [
      { label: $t('重新命名…'), action: () => { void rename(id); } },
      { label: $t('刪除標記'), danger: true, action: () => useStore.getState().removeMarker(id) },
    ] : [
      { label: $t('在這裡加標記'), action: () => useStore.getState().addMarker(qf(timeAtX(e.clientX))) },
      { label: $t('在播放頭加標記'), action: () => useStore.getState().addMarker(useSession.getState().time) },
    ];
    items.push({ separator: true }, { label: $t('清除所有標記'), disabled: !markers.length, danger: true, action: () => { void clear(); } });
    openMenu(e.clientX, e.clientY, items);
  };
  return (
    <div className="ruler" onPointerDown={onPointerDown} onContextMenu={(e) => menu(e)} style={{ backgroundImage: `repeating-linear-gradient(90deg, color-mix(in srgb, var(--text) 7%, transparent) 0 1px, transparent 1px ${w}px)` }}>
      {ticks.map((s) => (
        <div key={s} className="tick" style={{ left: s * pps }}>
          {rulerLabel(s, major)}
        </div>
      ))}
      {loop && <div className="loop-region" style={{ left: loop.a * pps, width: (loop.b - loop.a) * pps }} />}
      {markers.map((marker) => <div key={marker.id} className="ruler-marker" style={{ left: marker.t * pps, '--marker-color': marker.color || 'var(--marker)' } as React.CSSProperties}
        title={marker.name}
        onContextMenu={(e) => menu(e, marker.id)}
        onDoubleClick={(e) => { e.stopPropagation(); void rename(marker.id); }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation(); e.preventDefault();
          const x0 = e.clientX, t0 = marker.t;
          let moved = false;
          useSession.getState().setTime(t0);
          listen((ev) => {
            if (!moved && Math.abs(ev.clientX - x0) < 3) return;
            moved = true;
            const raw = Math.max(0, t0 + timeAtX(ev.clientX) - timeAtX(x0));
            const grid = qf(raw);
            const snapped = nearest(raw, snapPoints(new Set([`marker:${marker.id}`]), false)).v;
            useStore.getState().updateMarker(marker.id, { t: snapped === raw ? grid : snapped });
          });
        }}
      ><span className="marker-flag">◆</span><span className="marker-name">{marker.name}</span></div>)}
      <RulerHead pps={pps} />
    </div>
  );
});

/** 播放頭在尺規上的頭；獨立訂閱時間，播放時不用重畫整排刻度 */
/** 太密的節拍不畫（每拍至少要隔這麼多 px） */
const BEAT_MIN_PX = 6;

/** 音訊片段上的節拍刻度（只畫提供節拍的片段、片段範圍內的拍；重拍比較長）。跟吸附用的是同一份節拍 */
function AudioBeats({ a, pps }: { a: AudioClip; pps: number }) {
  const beats = useBeats();
  if (!beats.length || !beatSource(a)) return null;
  const lead = beatLead();
  const a0 = a.start - lead - 1e-6, a1 = a.start + a.duration - lead;
  const mine = beats.filter((b) => b.t >= a0 && b.t < a1);
  const dense = mine.length > 1 && ((mine[mine.length - 1].t - mine[0].t) / (mine.length - 1)) * pps < BEAT_MIN_PX;
  return (
    <>
      {mine.map((b) => (dense && !b.down ? null : <i key={b.t} className={`audio-beat ${b.down ? 'down' : ''}`} style={{ left: (b.t - a.start) * pps }} />))}
    </>
  );
}

/** 跨過所有軌道的節拍線（重拍；放大到夠寬時每一拍都畫） */
function BeatLines({ pps }: { pps: number }) {
  const beats = useBeats();
  if (!beats.length) return null;
  const spacing = beats.length > 1 ? ((beats[beats.length - 1].t - beats[0].t) / (beats.length - 1)) * pps : Infinity;
  return (
    <>
      {beats.map((b) => (b.down || spacing >= 24 ? <div key={b.t} className={`beat-line ${b.down ? 'down' : ''}`} style={{ transform: `translateX(${b.t * pps}px)` }} /> : null))}
    </>
  );
}

function MarkerLines({ pps }: { pps: number }) {
  const markers = useStore((s) => s.markers);
  return <>{markers.map((m) => <div key={m.id} className="marker-line" style={{ transform: `translateX(${m.t * pps}px)`, '--marker-color': m.color || 'var(--marker)' } as React.CSSProperties} />)}</>;
}

function RulerHead({ pps }: { pps: number }) {
  const t = useSession((s) => s.time);
  return <div className="ruler-playhead" style={{ transform: `translateX(${t * pps}px)` }} />;
}

/** 滑鼠按著（拖曳片段 / 播放頭）時，播放頭跑出畫面不要自動捲動 */
let pointerHeld = false;
window.addEventListener('pointerdown', () => (pointerHeld = true), true);
window.addEventListener('pointerup', () => (pointerHeld = false), true);
window.addEventListener('blur', () => (pointerHeld = false));

function Playhead({ pps, labelW, scrollRef }: { pps: number; labelW: number; scrollRef: React.RefObject<HTMLDivElement> }) {
  const t = useSession((s) => s.time);
  const playing = useSession((s) => s.playing);
  const x = t * pps;
  const ppsRef = useRef(pps);
  useEffect(() => {
    const el = scrollRef.current;
    // 縮放造成的位移不算（Ctrl+滾輪會自己對準滑鼠位置）
    const zoomed = ppsRef.current !== pps;
    ppsRef.current = pps;
    if (!el || zoomed) return;
    const viewW = el.clientWidth - labelW;
    const out = x > el.scrollLeft + viewW - 40 || x < el.scrollLeft;
    if (!out) return;
    // 播放中 = 翻頁：播放頭到左邊（Premiere 等的預設；自動剪輯的編排也一樣）
    if (playing) el.scrollLeft = x;
    // 暫停時（Home / End、方向鍵、跳剪接點…）：播放頭跑出畫面就捲到置中；滑鼠拖曳中不動，避免畫面亂跳
    else if (!pointerHeld) el.scrollLeft = x - viewW / 2;
  }, [x, pps, labelW, playing, scrollRef]);
  return <div className="playhead" style={{ transform: `translateX(${x}px)` }} />;
}

/** 吸附時的垂直參考線（跨所有軌道） */
function SnapLine({ pps }: { pps: number }) {
  const t = useSnapLine((s) => s.t);
  if (t === null) return null;
  return <div className="snap-line" style={{ transform: `translateX(${t * pps}px)` }} />;
}
