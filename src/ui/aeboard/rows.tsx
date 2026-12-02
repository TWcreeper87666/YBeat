import { thumbOf, peaksOf, peaksPerSecOf, useMediaCache } from '../../engine/mediaCache';
import { useSession } from '../../sessionStore';
import React, { useEffect, useRef, useState } from 'react';
import { listenPointerDrag } from '../pointerDrag';
import { takeById, takeClipAt, toggleTakeLock } from '../../engine/takes';
import { Crosshair, Lock, Pin } from 'lucide-react';
import { $t, displayName } from '../../i18n';
import { keyOf, parseKey, uid, useStore } from '../../store';
import { currentZones, editZones, songSource, zoneBeat, zoneTime } from '../../engine/autoEditApply';
import type { EditPlan, PlanOverlay } from '../../engine/autoEdit';
import { triggerMarks, type FxTrigger } from '../../engine/trigger';
import { snapFrame } from '../../engine/rulerTicks';
import { snapActive } from '../snapKey';
import { useAutoEdit, type AeBoard } from '../../engine/autoEditSettings';
import { shapeMusic } from '../../engine/energyShape';
import { pickBoardShot } from '../../engine/aeSwap';
import { lockZone, zoneLocked, zoneSummary } from '../AeZones';
import { dropSong, openSongRange, revealInAutoEdit } from '../AeSegments';
import { revealMedia, useDock } from '../Dock';
import { animName } from '../PopPicker';
import { SPEED_NAMES, SPEED_VARIANTS } from '../../engine/speedRamp';
import { overlaysForLane } from './trackLayout';
import { applySettings, applyZones, cutsLocked, editBoard, moveBoardCut, rowLocked, snapBeat, useAeBoardEdit, type BoardSelection, type BoardView } from '../../engine/aeBoardEdit';
import { beginHistoryTransaction, endHistoryTransaction } from '../../engine/history';
import { openMenu, toast, useDrag, useLayout } from '../uiStore';
import { beatSeconds, beatTimelineTime, pixelBeat, secondsBeat, timelineTimeBeat } from './beatView';
import { ClipBars } from '../clipBars';
import { carve, clearOverlayEdit, newTrSpan, placeTrBlock, rerollTrBlock, setBoardPops, setLaneSpans, setTrSpans, trBlocks } from './focus';
import { useTakeScope } from '../takeScope';

const boardTime = () => useTakeScope.getState().id ? useTakeScope.getState().time : useSession.getState().time;
const setBoardTime = (time: number) => useTakeScope.getState().id ? useTakeScope.getState().setTime(time) : useSession.getState().setTime(time);

export interface RowProps {
  data: BoardView; board: AeBoard; plan: EditPlan; view: [number, number]; width: number; snap: number;
  selection: BoardSelection; select: (selection: BoardSelection) => void; takeStart: number;
  heights: Record<string, number>; render: (contents: React.ReactNode[]) => React.ReactNode;
}
const colors: Record<string, string> = {
  intro: 'var(--sec-intro)', build: 'var(--sec-build)', drop: 'var(--sec-drop)', outro: 'var(--sec-intro)', body: 'var(--sec-body)',
};

/** 拖曳時記下的指標位置 */
type Pt = { clientX: number; clientY: number; altKey: boolean };

export function BoardRows(p: RowProps) {
  useMediaCache((s) => s.entries);
  useMediaCache((s) => s.urls);
  const { data, board, plan, view, width, selection } = p;
  const locked = (id: string) => rowLocked(board, id);
  const dropShot = useDrag((s) => s.drag?.target?.kind === 'aeShot' ? s.drag.target.b0 : null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const [zoneDrag, setZoneDrag] = useState<{ id: string; edge: 0 | 1; b: number } | null>(null);
  const [blockDrag, setBlockDrag] = useState<{ key: string; b0: number; b1: number } | null>(null);
  // 吸到切點 / 播放頭 / 方塊的邊時畫一條參考線（跟主時間軸一樣；吸格子不畫）
  const [snapAt, setSnapAt] = useState<number | null>(null);
  const snapHit = useRef<number | null>(null);
  // 拖曳中：目前的畫面（滾動 / 縮放時用最新的）、正在拖的那個、最後一次指標位置
  const live = useRef({ view, width });
  live.current = { view, width };
  const dragging = useRef<((ev: Pt) => void) | null>(null);
  const last = useRef<Pt | null>(null);
  // 拖曳中畫面動了（滾輪捲動 / 縮放）但滑鼠沒動：照新的畫面重算拖的位置
  useEffect(() => { if (dragging.current && last.current) dragging.current(last.current); }, [view[0], view[1], width]);
  const source = songSource(useStore.getState(), data.song);
  const media = useStore((s) => s.media);
  const peaks = media.find((m) => m.id === data.song.mediaId);
  const shape = useAutoEdit((s) => s.shape), rules = useAutoEdit((s) => s.rules);
  const zones = useAutoEdit((s) => s.song?.zones);
  const take = useAutoEdit((s) => s.lastTake);
  useAutoEdit((s) => s.takes); // 鎖住 / 解鎖只改 takes：要跟著重畫
  // 鎖住的鏡頭不在 plan 裡（重排時原封不動放回去）：照那一版的片段畫在鏡頭列
  const lockedShots = source ? (takeById(take?.id)?.clips ?? []).filter((c) => c.locked && c.trackId === takeById(take?.id)?.tracks.video[0]?.id).map((c) => ({
    clip: c, b0: secondsBeat(source, c.start), b1: secondsBeat(source, c.start + c.duration) }))
    .filter((l) => !plan.shots.some((shot) => Math.abs(shot.b0 - l.b0) < 1e-3)) : [];
  const shaped = data.music ? shapeMusic(data.music, shape).energy : [];
  const zoneList = zones ?? currentZones().list;
  const n = data.n, span = view[1] - view[0];
  const x = (b: number) => (b - view[0]) * width / span;
  const at = (clientX: number, target: HTMLElement) => pixelBeat(clientX - target.getBoundingClientRect().left, view, width);
  const visible = (a: number, b = a) => a <= view[1] && b >= view[0];
  // --x / --w：跟主時間軸的片段一樣，捲到左邊外面時名稱留在看得到的地方（styles.css）
  // 太窄（跟主時間軸一樣 24px 以下）：只留顏色
  const narrow = (a: number, b: number) => x(b) - x(a) < 24;
  const box = (a: number, b: number): React.CSSProperties => {
    const left = x(a), width = Math.max(2, x(b) - x(a));
    return { left, width, '--x': `${left}px`, '--w': `${width}px` } as React.CSSProperties;
  };
  /**
   * 拖曳中的樣子（跟主時間軸一樣）：拖的那塊 = move-ghost；同一列被蓋到的方塊 = move-affected，標出會被切掉的那段。
   * row = 方塊 key 的列前綴（tr: / pop: / ov:0: / zone:）；live = 拖曳中那塊現在的範圍（拖分段邊緣也算）
   */
  const dragLook = (key: string, row: string, a: number, b: number, live: { key: string; b0: number; b1: number } | null = blockDrag) => {
    if (!live || !live.key.startsWith(row)) return { cls: '', style: {} };
    if (live.key === key) return { cls: 'move-ghost', style: {} };
    const lo = Math.max(a, live.b0), hi = Math.min(b, live.b1);
    if (hi - lo <= 1e-6) return { cls: '', style: {} };
    return { cls: 'move-affected', style: { '--overlap-left': `${x(lo) - x(a)}px`, '--overlap-width': `${x(hi) - x(lo)}px` } as React.CSSProperties };
  };
  const nameOf = (id: string) => useStore.getState().modules.find((m) => m.id === id)?.name ?? id;
  const swap = (index: number) => {
    if (locked('shots')) return;
    const shot = plan.shots[index], st = useAutoEdit.getState();
    const seconds = source ? beatSeconds(source, shot.b1) - beatSeconds(source, shot.b0) : 0;
    const picked = pickBoardShot(plan.shots, index, data.media, seconds, st.direction);
    if (picked) void editBoard({ ...board, shots: [...board.shots.filter((s) => s.b0 !== shot.b0), { b0: shot.b0, ...picked }] });
  };
  const lockShot = (b0: number) => {
    if (!source || !take) return;
    const clip = takeClipAt(take.id, beatSeconds(source, b0));
    if (!clip) return;
    toggleTakeLock(take.id, [clip.id]);
    p.select({ kind: 'shot', beats: [b0] });
  };
  /** 跟主時間軸一樣：選到的東西不含播放頭、或點的是已經選取的 → 播放頭移到它的開頭 */
  const seek = (b0: number, b1: number, already: boolean) => {
    if (!source) return;
    const head = timelineTimeBeat(source, boardTime(), p.takeStart);
    if (already || head < b0 - 1e-6 || head >= b1) setBoardTime(snapFrame(beatTimelineTime(source, b0, p.takeStart)));
  };
  const isSel = (kind: string, b0: number, lane?: number) => selection?.kind === kind && 'beats' in selection &&
    selection.beats[0] === b0 && (lane === undefined || selection.lane === lane);
  /** 按下方塊：選取 + 播放頭 */
  const grab = (e: React.PointerEvent, sel: NonNullable<BoardSelection>, b0: number, b1: number) => {
    if (e.button !== 0) return;
    const already = 'beats' in sel ? isSel(sel.kind, b0, sel.lane)
      : selection?.kind === sel.kind && 'id' in selection && selection.id === sel.id;
    p.select(sel);
    seek(b0, b1, already);
  };
  /** 特效方塊裡的觸發點（拍號；跟主時間軸的特效方塊一樣畫細線） */
  const overlayMarks = (o: PlanOverlay): number[] => {
    const trigger = (o.trigger ?? (o.everyBeat ? { kind: 'beat', every: 1 } : undefined)) as FxTrigger | undefined;
    if (!source || !trigger || trigger.kind === 'hits') return [];
    let pts: number[];
    if (trigger.kind === 'cut') pts = [...new Set([...plan.shots.map((v) => v.b0), ...lockedShots.map((v) => v.b0)])].sort((a, z) => a - z);
    else {
      const step = trigger.every;
      // 每幾拍：以第一個重拍對齊
      const d0 = step > 1 ? Math.max(0, source.beats.findIndex((v) => v.down)) % step : 0;
      pts = [];
      for (let b = d0; b < n; b += step) pts.push(b);
    }
    const sec = pts.map((b) => beatSeconds(source, b));
    const at = new Map(sec.map((t, i) => [t, pts[i]]));
    return triggerMarks(sec, beatSeconds(source, o.b0), beatSeconds(source, o.b1), trigger).map((t) => at.get(t)!);
  };
  const pick = (kind: 'cut' | 'shot', b: number, e: React.MouseEvent | React.PointerEvent) => {
    if (kind === 'cut' && selection?.kind === 'cut' && e.shiftKey) {
      const from = selection.beats.at(-1) ?? b;
      p.select({ kind, beats: board.cuts.filter((c) => c.b >= Math.min(from, b) && c.b <= Math.max(from, b)).map((c) => c.b) });
    } else if (kind === 'cut' && selection?.kind === 'cut' && (e.ctrlKey || e.metaKey)) {
      p.select({ kind, beats: selection.beats.includes(b) ? selection.beats.filter((v) => v !== b) : [...selection.beats, b] });
    } else {
      const already = isSel(kind, b);
      p.select({ kind, beats: [b] });
      // 切點（含拖鏡頭邊緣）不動播放頭
      const shot = kind === 'shot' ? plan.shots.find((v) => v.b0 === b) : undefined;
      if (shot) seek(b, shot.b1, already);
    }
  };
  /**
   * 拖曳跟主時間軸一樣：位置一律用「指標現在在目前畫面的哪一拍」算（不是按下後移動了幾個像素），
   * 拖曳中滾動 / 縮放畫面，拖的東西照樣跟著指標；畫面動了但滑鼠沒動也會重算一次。
   */
  const follow = (e: React.PointerEvent, onMove: (ev: Pt, beat: number) => void, onUp: (ev: Pt, beat: number, moved: boolean) => void) => {
    const left = (e.currentTarget as Element).closest('.tlf-cell')!.getBoundingClientRect().left;
    const beatAt = (clientX: number) => pixelBeat(clientX - left, live.current.view, live.current.width);
    const x0 = e.clientX;
    let moved = false;
    const run = (ev: Pt) => {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return;
      moved = true;
      snapHit.current = null;
      onMove(ev, beatAt(ev.clientX));
      setSnapAt(snapHit.current);
    };
    const move = (ev: PointerEvent) => { last.current = { clientX: ev.clientX, clientY: ev.clientY, altKey: ev.altKey }; run(last.current); };
    const up = (ev: PointerEvent) => {
      dragging.current = null; last.current = null;
      setSnapAt(null);
      onUp(ev, beatAt(ev.clientX), moved);
    };
    dragging.current = run;
    listenPointerDrag({ onMove: move, onEnd: up });
    return beatAt(e.clientX);
  };
  /**
   * 磁吸開著：切點、播放頭、歌的頭尾、同一列其他方塊的邊 8px 以內先吸過去，不然就吸尺規上的格子（p.snap = 每拍幾格）；
   * vals = 這次拖的邊（整塊移動 = 頭尾兩個，哪個近吸哪個；吸格子看開頭），回傳要加的位移
   */
  const snapShift = (vals: number[], edges: number[] = [], self?: number, useHead = true): number => {
    if (!snapActive()) return 0;
    const g = p.snap || 1, { view: v, width: w } = live.current;
    const tol = 8 * (v[1] - v[0]) / Math.max(1, w);
    const head = source ? timelineTimeBeat(source, boardTime(), p.takeStart) : null;
    const pts = [0, n, ...board.cuts.map((c) => c.b).filter((b) => b !== self), ...edges, ...(head === null || !useHead ? [] : [head])];
    let best: number | null = null, dist = tol, hit: number | null = null;
    for (const b of vals) for (const q of pts) {
      const d = Math.abs(q - b);
      if (d < dist) { dist = d; best = q - b; hit = q; }
    }
    snapHit.current = hit;
    return best ?? Math.round(vals[0] * g) / g - vals[0];
  };
  const cutDown = (e: React.PointerEvent, from: number) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation(); pick('cut', from, e);
    if (cutsLocked(board)) return;
    let grab = 0;
    // 切點不能貼在歌的頭尾（最少 1/8 拍）
    const to = (_ev: Pt, beat: number) => {
      const b = beat - grab;
      return Math.max(0.125, Math.min(n - 0.125, b + snapShift([b], [], from)));
    };
    grab = follow(e, (ev, beat) => setDrag({ from, to: to(ev, beat) }), (ev, beat, moved) => {
      setDrag(null);
      if (!moved) return;
      const b = to(ev, beat), next = moveBoardCut(board, from, b);
      if (next) void editBoard(next).then((ok) => { if (ok) p.select({ kind: 'cut', beats: [b] }); });
    }) - from;
  };
  const zoneEdges = (id: string) => source ? zoneList.filter((z) => z.id !== id).flatMap((z) => [zoneBeat(z.t0, source.beats, data.song.b), zoneBeat(z.t1, source.beats, data.song.b)]) : [];
  /** 分段放到 [b0, b1)：蓋到的其他分段切掉 / 拿掉 */
  const placeZone = (id: string, b0: number, b1: number) => {
    if (!source) return;
    const t0 = zoneTime(b0, source.beats, data.song.b), t1 = zoneTime(b1, source.beats, data.song.b);
    void applyZones(() => editZones((list) => list.flatMap((z) => {
      if (z.id === id) return [{ ...z, t0, t1 }];
      return carve([[z.t0, z.t1]], t0, t1).map(([a, b], k) => ({ ...z, id: k ? uid() : z.id, t0: a, t1: b }));
    })));
  };
  // 拖分段的邊緣改長度：跟其他方塊一樣吸附（磁吸關著就不吸）、可以蓋過旁邊的分段
  const zoneEdge = (e: React.PointerEvent, id: string, edge: 0 | 1) => {
    if (e.button !== 0 || !source) return;
    e.preventDefault(); e.stopPropagation(); p.select({ kind: 'zone', id });
    const z = zoneList.find((v) => v.id === id);
    if (!z) return;
    const me = { b0: zoneBeat(z.t0, source.beats, data.song.b), b1: zoneBeat(z.t1, source.beats, data.song.b) };
    const lo = edge ? me.b0 + .25 : 0, hi = edge ? n : me.b1 - .25;
    const from = edge ? me.b1 : me.b0;
    let grab = 0;
    const to = (beat: number) => { const b = beat - grab; return Math.max(lo, Math.min(hi, b + snapShift([b], zoneEdges(id)))); };
    grab = follow(e, (_ev, beat) => setZoneDrag({ id, edge, b: to(beat) }), (_ev, beat, moved) => {
      setZoneDrag(null);
      const b = to(beat);
      if (!moved || Math.abs(b - from) < 1e-6) return;
      placeZone(id, edge ? me.b0 : b, edge ? b : me.b1);
    }) - from;
  };
  // 跳出、特效層的方塊：拖中間移動（跳出長度固定）、拖兩端改長度；吸附拍點、不蓋到同一列旁邊的方塊；放開才重排這一版
  const dragBlock = (e: React.PointerEvent, key: string, b0: number, b1: number, mode: 'move' | 'l' | 'r', lo: number, hi: number,
    commit: (b0: number, b1: number) => void, edges: number[] = []) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const row = key.startsWith('tr:') ? 'tr' : key.startsWith('pop:') ? 'pops' : key.startsWith('ov:') ? rules[Number(key.split(':')[1])]?.id : '';
    if (locked(row ?? '')) return;
    const len = b1 - b0;
    let grab = 0;
    const calc = (_ev: Pt, beat: number): [number, number] => {
      const at = beat - grab;
      if (mode === 'move') { const a = Math.max(lo, Math.min(hi - len, at + snapShift([at, at + len], edges, undefined, false))); return [a, a + len]; }
      if (mode === 'l') return [Math.max(lo, Math.min(b1 - .25, at + snapShift([at], edges))), b1];
      return [b0, Math.min(hi, Math.max(b0 + .25, at + snapShift([at], edges)))];
    };
    grab = follow(e, (ev, beat) => { const [a, z] = calc(ev, beat); setBlockDrag({ key, b0: a, b1: z }); }, (ev, beat, moved) => {
      setBlockDrag(null);
      if (!moved) return;
      const [a, z] = calc(ev, beat);
      if (Math.abs(a - b0) <= 1e-6 && Math.abs(z - b1) <= 1e-6) return;
      // 跟主時間軸一樣：播放頭在拖的方塊裡面 → 跟著一起移
      const head = source ? timelineTimeBeat(source, boardTime(), p.takeStart) : null;
      commit(a, z);
      if (mode === 'move' && source && head !== null && head >= b0 && head < b1) {
        setBoardTime(snapFrame(beatTimelineTime(source, head + a - b0, p.takeStart)));
      }
    }) - (mode === 'r' ? b1 : b0);
  };
  const setSpans = setLaneSpans, setPops = setBoardPops;
  // 轉場列：自己設的區塊 + 其他地方照分段 / 風格的自動區塊
  const trList = trBlocks();
  /** 拖能量曲線的點：上下 = 強弱，左右 = 位置（頭尾兩個點只能上下） */
  const dragPoint = (i: number, start: typeof shape.points, startY: number, left: number) => {
    beginHistoryTransaction();
    const original = start.map((v) => ({ ...v }));
    const run = (ev: Pt) => {
      const points = original.map((v) => ({ ...v }));
      points[i].y = Math.max(-1, Math.min(1, original[i].y - (ev.clientY - startY) / Math.max(20, (p.heights.energy || 56) - 12) / .6));
      if (i && i < points.length - 1) points[i].x = Math.max(points[i - 1].x + .01,
        Math.min(points[i + 1].x - .01, pixelBeat(ev.clientX - left, live.current.view, live.current.width) / n));
      useAutoEdit.getState().set({ shape: { ...useAutoEdit.getState().shape, points } });
    };
    const move = (ev: PointerEvent) => { last.current = { clientX: ev.clientX, clientY: ev.clientY, altKey: ev.altKey }; run(last.current); };
    const up = () => {
      dragging.current = null; last.current = null;
      void applySettings({}, 'fresh').then(() => endHistoryTransaction(true));
    };
    dragging.current = run;
    listenPointerDrag({ onMove: move, onEnd: up });
  };
  const contents = <>
    <div />
    <div className="aeb-row aeb-music ae-song-drop" onDoubleClick={() => dropSong(data.song.mediaId, false)}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e.clientX, e.clientY, [
          { label: $t('選範圍'), action: () => openSongRange(data.song.mediaId) },
          // 換歌：打開素材分頁、只看音訊，拖進音樂這一軌
          { label: $t('換歌'), action: () => { useLayout.getState().set({ mediaFilter: 'audio' }); useDock.getState().activatePanel('media'); } },
          { label: $t('在素材分頁顯示'), action: () => revealMedia(data.song.mediaId) },
        ]);
      }}>
      {source && peaksOf(peaks) && Array.from({ length: Math.ceil(span * 4) }, (_, i) => {
        const b = view[0] + i / 4, t = data.song.a + beatSeconds(source, b);
        const v = peaksOf(peaks)![Math.floor(t * peaksPerSecOf(peaks))] ?? 0;
        return <i key={i} style={{ left: x(b), height: `${Math.max(2, Math.min(100, v * 100))}%` }} />;
      })}
      <div className="aeb-sections">
        {(data.music?.sections ?? []).filter((s) => visible(s.b0, s.b1)).map((s) => <div key={s.b0}
          style={{ left: x(s.b0), width: x(s.b1) - x(s.b0), background: colors[s.kind], opacity: .45 + s.energy * .55 }}
          title={`${s.kind} · ${s.b0 + 1}–${s.b1}`} />)}
      </div>
    </div>
    <div className="aeb-row aeb-energy ae-curve"
      onPointerDown={(e) => {
        // 右鍵按下 = 在這裡加一個點，按著直接拖它
        if (e.button !== 2 || (e.target as Element).closest('.ae-handle')) return;
        e.preventDefault();
        const fraction = Math.max(.01, Math.min(.99, at(e.clientX, e.currentTarget) / n));
        const points = [...shape.points, { x: fraction, y: 0 }].sort((a, b) => a.x - b.x);
        dragPoint(points.findIndex((v) => v.x === fraction), points, e.clientY, e.currentTarget.getBoundingClientRect().left);
        useAutoEdit.getState().set({ shape: { ...shape, points } });
      }} onContextMenu={(e) => e.preventDefault()}>
      <svg viewBox={`0 0 ${width} 100`} preserveAspectRatio="none">
        <path className="base" d={(data.music?.energy ?? []).map((v, i) => `${i ? 'L' : 'M'}${x(i + .5)},${(1 - v) * 100}`).join('')} />
        <path className="shaped" d={shaped.map((v, i) => `${i ? 'L' : 'M'}${x(i + .5)},${(1 - v) * 100}`).join('')} />
      </svg>
      {shape.points.map((point, i) => {
        const b = point.x * n;
        if (!visible(b)) return null;
        return <i key={i} className="ae-handle" style={{ left: x(b), top: `calc(var(--pad) + (100% - 2 * var(--pad)) * ${1 - (shaped[Math.min(n - 1, Math.floor(b))] ?? .5)})` }}
          onPointerDown={(e) => {
            if (e.button === 2 && i > 0 && i < shape.points.length - 1) {
              e.preventDefault(); e.stopPropagation();
              applySettings({ shape: { ...shape, points: shape.points.filter((_, j) => j !== i) } }, 'fresh');
              return;
            }
            if (e.button !== 0) return;
            e.preventDefault(); e.stopPropagation();
            dragPoint(i, shape.points, e.clientY, e.currentTarget.parentElement!.getBoundingClientRect().left);
          }} />;
      })}
    </div>
    <div className="aeb-row aeb-zones">
      {zoneList.map((z) => {
        // 拖邊緣也會蓋到旁邊的分段：跟整塊移動一樣標出來
        const dz = zoneDrag ? zoneList.find((v) => v.id === zoneDrag.id) : undefined;
        const zLive = blockDrag ?? (dz && zoneDrag && source ? { key: `zone:${dz.id}`,
          b0: zoneDrag.edge === 0 ? zoneDrag.b : zoneBeat(dz.t0, source.beats, data.song.b),
          b1: zoneDrag.edge === 1 ? zoneDrag.b : zoneBeat(dz.t1, source.beats, data.song.b) } : null);
        const d = zoneDrag?.id === z.id ? zoneDrag : null, moving = blockDrag?.key === `zone:${z.id}` ? blockDrag : null;
        const z0 = zoneBeat(z.t0, source?.beats ?? [], data.song.b), z1 = zoneBeat(z.t1, source?.beats ?? [], data.song.b);
        const b0 = moving ? moving.b0 : d?.edge === 0 ? d.b : z0, b1 = moving ? moving.b1 : d?.edge === 1 ? d.b : z1;
        if (!visible(b0, b1)) return null;
        const locked = zoneLocked(z);
        const look = dragLook(`zone:${z.id}`, 'zone:', b0, b1, zLive);
        return <div key={z.id} className={`aeb-block zone ${look.cls} ${selection?.kind === 'zone' && selection.id === z.id ? 'on' : ''}`}
          style={{ ...box(b0, b1), ...look.style }} data-narrow={narrow(b0, b1) || undefined} onPointerDown={(e) => { grab(e, { kind: 'zone', id: z.id }, z0, z1);
            dragBlock(e, `zone:${z.id}`, z0, z1, 'move', 0, n, (a, b) => placeZone(z.id, a, b), zoneEdges(z.id)); }}
          onContextMenu={(e) => { e.preventDefault(); p.select({ kind: 'zone', id: z.id });
            openMenu(e.clientX, e.clientY, [
              { label: $t(zoneLocked(z) ? '解鎖這段' : '鎖住這段'), action: () => { lockZone(z); p.select({ kind: 'zone', id: z.id }); } },
              { label: $t('刪除'), action: () => { void applyZones(() => editZones((list) => list.filter((v) => v.id !== z.id))); p.select(null); } },
            ]); }}><span className="aeb-edge" onPointerDown={(e) => zoneEdge(e, z.id, 0)} />
          {locked && <LockIco onUnlock={() => lockZone(z)} />}<span>{zoneSummary(z, nameOf)}</span>
          <span className="aeb-edge end" onPointerDown={(e) => zoneEdge(e, z.id, 1)} /></div>;
      })}
    </div>
    <div className="aeb-row aeb-tr"
      onDoubleClick={(e) => {
        if (locked('tr')) return;
        if (e.target !== e.currentTarget) return;
        // 雙擊空白 = 新增一段轉場區塊（到下一個區塊前，最長 8 拍）
        const b = Math.floor(snapBeat(at(e.clientX, e.currentTarget), n, p.snap || 1, !snapActive()));
        const list = board.trSpans ?? [];
        if (list.some((t) => b >= t.b0 && b < t.b1)) return;
        const end = Math.min(n, b + 8, ...list.filter((t) => t.b0 > b).map((t) => t.b0));
        if (end - b < 0.25) return;
        setTrSpans([...list, newTrSpan(b, end)]);
        p.select({ kind: 'tr', beats: [b] });
      }}>
      {trList.filter((t) => visible(t.b0, t.b1)).map((t, k) => {
        const key = `tr:${t.b0}`, d = blockDrag?.key === key ? blockDrag : null;
        // 拖到哪就蓋到哪（蓋到的其他區塊切掉）；自動的那塊拖了就變成自己的
        const lo = 0, hi = n;
        const commit = (b0: number, b1: number) => { placeTrBlock(t, b0, b1); p.select({ kind: 'tr', beats: [b0] }); };
        const edges = trList.filter((o) => o !== t).flatMap((o) => [o.b0, o.b1]);
        const label = !t.ids.length ? $t('硬切') : t.ids.length === 1 ? displayName(nameOf(t.ids[0])) : $t('{0} 種', t.ids.length);
        // 細線 = 這塊裡這一版有用轉場的切點（跟主時間軸的轉場方塊一樣）
        // 拖曳中線不跟著動（切點在歌上的位置不變）：照現在拖到的範圍挑
        const s0 = d?.b0 ?? t.b0, s1 = d?.b1 ?? t.b1;
        const cuts = plan.shots.filter((v) => v.transition && v.b0 > 0 && v.b0 >= s0 && v.b0 < s1);
        const look = dragLook(key, 'tr:', s0, s1);
        return <div key={key} className={`aeb-block tr ${t.auto ? '' : 'pin'} ${look.cls} ${selection?.kind === 'tr' && selection.beats[0] === t.b0 ? 'on' : ''}`}
          style={{ ...box(s0, s1), ...look.style }} data-narrow={narrow(d?.b0 ?? t.b0, d?.b1 ?? t.b1) || undefined}
          onPointerDown={(e) => { grab(e, { kind: 'tr', beats: [t.b0] }, t.b0, t.b1); dragBlock(e, key, t.b0, t.b1, 'move', lo, hi, commit, edges); }}
          onContextMenu={(e) => { e.preventDefault(); p.select({ kind: 'tr', beats: [t.b0] }); openMenu(e.clientX, e.clientY, [
            { label: $t('重抽'), disabled: locked('tr') || !t.ids.length, action: () => rerollTrBlock(t) },
            { label: $t('改回自動'), disabled: locked('tr') || !!t.auto, action: () => { setTrSpans((board.trSpans ?? []).filter((x) => x.b0 !== t.b0 || x.b1 !== t.b1)); p.select(null); } },
          ]); }}>
          {cuts.map((v) => <i key={v.b0} className="fx-trig" style={{ left: x(v.b0) - x(s0) }} />)}
          <span className="aeb-edge" onPointerDown={(e) => dragBlock(e, key, t.b0, t.b1, 'l', lo, hi, commit, edges)} />
          {!t.auto && <Pin size={10} className="link-ico" />}
          <span>{label}{t.ids.length && (t.rate ?? 1) < 1 ? ` · ${Math.round((t.rate ?? 1) * 100)}%` : ''}</span>
          <span className="aeb-edge end" onPointerDown={(e) => dragBlock(e, key, t.b0, t.b1, 'r', lo, hi, commit, edges)} /></div>;
      })}
    </div>
    <div className="aeb-row aeb-cuts" onDoubleClick={(e) => {
      if (cutsLocked(board)) return;
      if ((e.target as HTMLElement).closest('.aeb-cut')) return;
      const b = snapBeat(at(e.clientX, e.currentTarget), n, p.snap, !snapActive());
      if (board.cuts.every((c) => Math.abs(c.b - b) >= .125)) {
        void editBoard({ ...board, cuts: [...board.cuts, { b, pin: true as const }].sort((a, z) => a.b - z.b) });
      }
    }}>
      {board.cuts.filter((c) => visible(c.b)).map((c) => <div key={c.b}
        className={`aeb-cut ${c.pin || board.tr?.some((v) => Math.abs(v.b - c.b) < 1e-6) ? 'pin' : ''} ${plan.shots.find((s) => s.b0 === c.b)?.transition ? 'has-tr' : ''} ${selection?.kind === 'cut' && selection.beats.includes(c.b) ? 'on' : ''}`}
        style={{ left: x(drag?.from === c.b ? drag.to : c.b) } as React.CSSProperties} onPointerDown={(e) => cutDown(e, c.b)}
        onContextMenu={(e) => {
          e.preventDefault(); p.select({ kind: 'cut', beats: [c.b] });
          openMenu(e.clientX, e.clientY, [
            { label: $t('指定'), disabled: cutsLocked(board), action: () => void editBoard({ ...board, cuts: board.cuts.map((v) => v.b === c.b ? { ...v, pin: true } : v) }) },
            { label: $t('改回自動'), disabled: cutsLocked(board), action: () => void editBoard({ ...board, cuts: board.cuts.map((v) => v.b === c.b ? { b: v.b } : v) }) },
            { label: $t('刪除'), disabled: cutsLocked(board), action: () => void editBoard({ ...board, cuts: board.cuts.filter((v) => v.b !== c.b), tr: board.tr?.filter((v) => v.b !== c.b), speeds: board.speeds?.filter((v) => v.b0 !== c.b) }) },
          ]);
        }} />)}
    </div>
    <div className="aeb-row aeb-shots">
      {plan.shots.map((shot, index) => {
        if (!visible(shot.b0, shot.b1)) return null;
        const item = data.media.find((m) => m.id === shot.mediaId);
        const pinned = board.shots.some((v) => v.b0 === shot.b0);
        const focused = board.shots.some((v) => v.b0 === shot.b0 && v.focus);
        const clip = source && takeClipAt(take?.id, beatSeconds(source, shot.b0));
        return <div key={shot.b0} data-b0={shot.b0} className={`aeb-shot ${pinned ? 'pin' : ''} ${dropShot === shot.b0 ? 'drop-target' : ''} ${selection?.kind === 'shot' && selection.beats.includes(shot.b0) ? 'on' : ''}`}
          style={box(shot.b0, shot.b1)} data-narrow={narrow(shot.b0, shot.b1) || undefined} title={item?.name ?? shot.mediaId}
          onPointerDown={(e) => { if (e.button === 0 && !(e.target as HTMLElement).closest('.aeb-edge')) pick('shot', shot.b0, e); }}
          onContextMenu={(e) => {
            e.preventDefault(); p.select({ kind: 'shot', beats: [shot.b0] });
            openMenu(e.clientX, e.clientY, [
              { label: $t('在自動剪輯清單顯示'), action: clip ? () => revealInAutoEdit(clip) : undefined },
              { label: $t('換一個'), disabled: locked('shots'), action: () => swap(index) },
              { label: $t(clip?.locked ? '解鎖' : '鎖住'), action: () => lockShot(shot.b0) },
              { label: $t('改回自動'), disabled: locked('shots'), action: () => void editBoard({
              ...board, shots: board.shots.filter((v) => v.b0 !== shot.b0),
            }) }]);
          }}>
          {shot.b0 > 0 && <span className="aeb-edge" onPointerDown={(e) => cutDown(e, shot.b0)} />}
          {/* 主體跳出用的影片那一格不在素材清單裡：用這一版裡那個片段的素材縮圖 */}
          {thumbOf(item ?? media.find((m) => m.id === clip?.mediaId)) && <img src={thumbOf(item ?? media.find((m) => m.id === clip?.mediaId))} alt="" />}
          {clip && (() => { const m = media.find((v) => v.id === clip.mediaId);
            return m ? <ClipBars clip={clip} media={m} width={x(shot.b1) - x(shot.b0)} /> : null; })()}
          <span className="aeb-shot-title">{item?.name ?? media.find((m) => m.id === clip?.mediaId)?.name}</span>
          {(clip?.locked || pinned) && <span className="aeb-shot-name">{clip?.locked && <LockIco onUnlock={() => lockShot(shot.b0)} />}
            {pinned && <Pin size={10} className="link-ico" />}{focused && <button className="ec-icon" title={$t('對焦')} onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); p.select({ kind: 'shot', beats: [shot.b0] }); requestAnimationFrame(() => document.querySelector('[data-ae-focus="true"]')?.scrollIntoView({ block: 'nearest' })); }}><Crosshair size={11} /></button>}</span>}
          {shot.b1 < n && <span className="aeb-edge end" onPointerDown={(e) => cutDown(e, shot.b1)} />}
        </div>;
      })}
      {lockedShots.filter((l) => visible(l.b0, l.b1)).map(({ clip, b0, b1 }) => {
        const m = media.find((v) => v.id === clip.mediaId);
        return <div key={clip.id} className="aeb-shot pin" style={box(b0, b1)} data-narrow={narrow(b0, b1) || undefined}
          onContextMenu={(e) => { e.preventDefault(); openMenu(e.clientX, e.clientY, [
            { label: $t('在自動剪輯清單顯示'), action: () => revealInAutoEdit(clip) },
            { label: $t('解鎖'), action: () => take && toggleTakeLock(take.id, [clip.id]) }]); }}>
          {thumbOf(m) && <img src={thumbOf(m)} alt="" />}
          {m && <ClipBars clip={clip} media={m} width={x(b1) - x(b0)} />}
          <span className="aeb-shot-name"><LockIco onUnlock={() => take && toggleTakeLock(take.id, [clip.id])} /></span>
        </div>;
      })}
    </div>
    <div className="aeb-row aeb-pops" onDoubleClick={(e) => {
      if (locked('pops') || e.target !== e.currentTarget) return;
      const b0 = Math.floor(snapBeat(at(e.clientX, e.currentTarget), n, p.snap || 1, !snapActive()));
      const b1 = Math.min(n, b0 + 4);
      if (plan.pops.some((pop) => b0 < pop.b1 && pop.b0 < b1)) return;
      // 主體候選跟編排器一樣：圖片和影片抽出的畫面，分析過可以去背的（ok 優先、loose 也可以），沒用過的優先
      const prep = useAeBoardEdit.getState().prep;
      const pool = prep ? [...prep.media, ...prep.frames].filter((m) => m.kind === 'image') : [];
      const used = new Set(plan.pops.map((x) => x.mediaId));
      const ok = (m: { id: string }) => prep?.extra.get(m.id)?.pop;
      const subject = [...pool.filter((m) => ok(m)?.ok), ...pool.filter((m) => !ok(m)?.ok && ok(m)?.loose)]
        .sort((x, y) => Number(used.has(x.id)) - Number(used.has(y.id)))[0];
      const pop = subject && ok(subject);
      if (!subject || !pop) { toast($t('沒有可以跳出的主體'), 'error'); return; }
      setPops([...plan.pops, { b0, b1, variant: 'step', mediaId: subject.id, cx: pop.cx, cy: pop.cy,
        ...(pop.path ? { path: pop.path } : {}) }], [b0, b1]);
      p.select({ kind: 'pop', beats: [b0] });
    }}>
      {plan.pops.filter((v) => visible(v.b0, v.b1)).map((pop, i) => {
        const d = blockDrag?.key === `pop:${pop.b0}` ? blockDrag : null;
        const thumb = (id?: string) => id ? thumbOf(media.find((m) => m.id === id)) : undefined;
        const look = dragLook(`pop:${pop.b0}`, 'pop:', d?.b0 ?? pop.b0, d?.b1 ?? pop.b1);
        return <div key={pop.b0} className={`aeb-block pop ${board.pops ? 'pin' : ''} ${look.cls} ${selection?.kind === 'pop' && selection.beats[0] === pop.b0 ? 'on' : ''}`}
          style={{ ...box(d?.b0 ?? pop.b0, d?.b1 ?? pop.b1), ...look.style }} data-narrow={narrow(d?.b0 ?? pop.b0, d?.b1 ?? pop.b1) || undefined}
          onPointerDown={(e) => { grab(e, { kind: 'pop', beats: [pop.b0] }, pop.b0, pop.b1);
            // 長度固定；蓋到的其他跳出拿掉
            dragBlock(e, `pop:${pop.b0}`, pop.b0, pop.b1, 'move', 0, n, (b0, b1) => {
              setPops(plan.pops.filter((x) => x === pop || x.b1 <= b0 || x.b0 >= b1).map((x) => x === pop ? { ...x, b0, b1 } : x), [b0, b1]);
              p.select({ kind: 'pop', beats: [b0] });
            }, plan.pops.filter((x) => x !== pop).flatMap((x) => [x.b0, x.b1])); }}
          onContextMenu={(e) => { e.preventDefault(); p.select({ kind: 'pop', beats: [pop.b0] }); openMenu(e.clientX, e.clientY, [
            { label: $t('換一個'), disabled: locked('pops'), action: () => {
              // 換成設定裡勾的另一種（要揭露素材的種類：這個跳出本來就有才換得過去）
              const needReveal = ['crossShot', 'silhouetteWindow', 'subjectHole'];
              const pool = useAutoEdit.getState().popVariants.filter((v) => v !== pop.variant && (pop.revealMediaId || !needReveal.includes(v)) && v !== 'textBehind');
              if (!pool.length) return;
              const variant = pool[Math.floor(Math.random() * pool.length)];
              // 長度照種類（飛入 2 拍、其他 4 拍），揭露點（結尾）不動
              const b0 = Math.max(0, pop.b1 - (variant === 'fly' ? 2 : 4));
              setPops(plan.pops.map((x) => x === pop ? { ...x, variant, b0, edit: undefined, ...(variant === 'fly' ? { side: x.side ?? 1 } : {}) } : x), [b0]);
            } },
            // 屬性面板改過的內容拿掉，照範本重新產生
            { label: $t('重設'), disabled: locked('pops') || !pop.edit, action: () => setPops(plan.pops.map((x) => x === pop ? { ...x, edit: undefined } : x)) },
            { label: $t('刪除'), disabled: locked('pops'), action: () => setPops(plan.pops.filter((x) => x !== pop)) },
            { label: $t('改回自動'), disabled: locked('pops') || !board.pops, action: () => setPops(undefined) },
          ]); }}>
          {thumb(pop.mediaId) && <img src={thumb(pop.mediaId)} alt="" />}
          {thumb(pop.revealMediaId) && <img src={thumb(pop.revealMediaId)} alt="" />}
          {board.pops && <Pin size={10} className="link-ico" />}<span>{animName(pop.variant)}</span></div>;
      })}
    </div>
    <div className="aeb-row aeb-speed" onContextMenu={(e) => {
      if (e.target !== e.currentTarget) return;
      const b = at(e.clientX, e.currentTarget);
      const shot = plan.shots.find((s) => s.b0 <= b && b < s.b1);
      const pin = shot && board.speeds?.find((x) => x.b0 === shot.b0);
      if (!pin) return;
      e.preventDefault();
      openMenu(e.clientX, e.clientY, [{ label: $t('改回自動'), disabled: locked('speed'), action: () =>
        void editBoard({ ...board, speeds: board.speeds?.filter((x) => x.b0 !== shot!.b0) }) }]);
    }} onDoubleClick={(e) => {
      if (locked('speed') || e.target !== e.currentTarget) return;
      const b = at(e.clientX, e.currentTarget);
      const shot = plan.shots.find((s) => s.b0 <= b && b < s.b1 && !s.speed && data.media.some((m) => m.id === s.mediaId && m.kind === 'video'));
      if (!shot) return;
      void editBoard({ ...board, speeds: [...(board.speeds ?? []).filter((x) => x.b0 !== shot.b0),
        { b0: shot.b0, variant: useAutoEdit.getState().speedVariants[0] ?? 'beatPulse', intensity: useAutoEdit.getState().speedIntensity }] });
      p.select({ kind: 'speed', beats: [shot.b0] });
    }}>
      {plan.shots.filter((v) => v.speed && visible(v.b0, v.b1)).map((shot) =>
        <div key={shot.b0} className={`aeb-block speed ${board.speeds?.some((v) => v.b0 === shot.b0) ? 'pin' : ''} ${selection?.kind === 'speed' && selection.beats[0] === shot.b0 ? 'on' : ''}`}
          style={box(shot.b0, shot.b1)} data-narrow={narrow(shot.b0, shot.b1) || undefined} onPointerDown={(e) => grab(e, { kind: 'speed', beats: [shot.b0] }, shot.b0, shot.b1)}
          onContextMenu={(e) => { e.preventDefault(); p.select({ kind: 'speed', beats: [shot.b0] });
            const pin = board.speeds?.find((x) => x.b0 === shot.b0);
            const set = (variant: typeof SPEED_VARIANTS[number] | null, intensity = pin?.intensity ?? useAutoEdit.getState().speedIntensity) => void editBoard({ ...board, speeds: [...(board.speeds ?? []).filter((x) => x.b0 !== shot.b0), { b0: shot.b0, variant, intensity }] });
            openMenu(e.clientX, e.clientY, [
              ...SPEED_VARIANTS.map((v) => ({ label: $t(SPEED_NAMES[v]), disabled: locked('speed'), action: () => set(v) })),
              ...[.25, .5, .75, 1].map((v) => ({ label: `${$t('強度')} ${Math.round(v * 100)}%`, disabled: locked('speed'), action: () => set(pin?.variant ?? shot.speed!.variant, v) })),
              { label: $t('換一個'), disabled: locked('speed'), action: () => { const pool = SPEED_VARIANTS.filter((v) => v !== shot.speed?.variant); if (pool.length) set(pool[Math.floor(Math.random() * pool.length)]); } },
              { label: $t('移除'), disabled: locked('speed'), action: () => set(null) },
              { label: $t('改回自動'), disabled: locked('speed') || !pin, action: () => void editBoard({ ...board, speeds: board.speeds?.filter((x) => x.b0 !== shot.b0) }) },
            ]);
          }}>
          {/* 變速就是那個鏡頭：拖邊緣 = 移動切點 */}
          {shot.b0 > 0 && <span className="aeb-edge" onPointerDown={(e) => cutDown(e, shot.b0)} />}
          {board.speeds?.some((v) => v.b0 === shot.b0) && <Pin size={10} className="link-ico" />}<span>{shot.speed && $t(SPEED_NAMES[shot.speed.variant])}</span>
          {shot.b1 < n && <span className="aeb-edge end" onPointerDown={(e) => cutDown(e, shot.b1)} />}</div>)}
    </div>
    {rules.map((rule, lane) => {
      const list = overlaysForLane(plan, lane);
      const edited = board.overlays?.some((o) => o.rule === rule.id);
      return <div key={rule.id} className="aeb-row aeb-overlay"
        onDoubleClick={(e) => {
          if (locked(rule.id)) return;
          if (e.target !== e.currentTarget) return;
          const b = Math.floor(snapBeat(at(e.clientX, e.currentTarget), n, p.snap || 1, !snapActive()));
          if (list.some((o) => b < o.b1 && o.b0 < b + 1)) return;
          setSpans(rule.id, [...list.map((o): [number, number] => [o.b0, o.b1]), [b, Math.min(n, b + 1)]]);
        }}
        onContextMenu={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault();
          openMenu(e.clientX, e.clientY, [{ label: $t('改回自動'), disabled: locked(rule.id) || !edited, action: () => setSpans(rule.id, undefined) }]); }}>
        {list.filter((v) => visible(v.b0, v.b1)).map((overlay, i) => {
          const key = `ov:${lane}:${overlay.b0}`, d = blockDrag?.key === key ? blockDrag : null;
          const lo = 0, hi = n, edges = list.filter((o) => o !== overlay).flatMap((o) => [o.b0, o.b1]);
          // 蓋到同一層的其他方塊：切掉 / 拿掉（跟主時間軸的覆蓋一樣）
          const commit = (b0: number, b1: number) => {
            setSpans(rule.id, [...carve(list.filter((o) => o !== overlay).map((o): [number, number] => [o.b0, o.b1]), b0, b1), [b0, b1]], { from: overlay.b0, to: b0 });
            p.select({ kind: 'overlay', beats: [b0], lane });
          };
          const look = dragLook(key, `ov:${lane}:`, d?.b0 ?? overlay.b0, d?.b1 ?? overlay.b1);
          return <div key={`${overlay.b0}:${overlay.moduleId}`} className={`aeb-block ${edited ? 'pin' : ''} ${look.cls} ${selection?.kind === 'overlay' &&
            selection.lane === lane && selection.beats[0] === overlay.b0 ? 'on' : ''}`}
            style={{ ...box(d?.b0 ?? overlay.b0, d?.b1 ?? overlay.b1), ...look.style }} data-narrow={narrow(d?.b0 ?? overlay.b0, d?.b1 ?? overlay.b1) || undefined}
            onPointerDown={(e) => { grab(e, { kind: 'overlay', beats: [overlay.b0], lane }, overlay.b0, overlay.b1); dragBlock(e, key, overlay.b0, overlay.b1, 'move', lo, hi, commit, edges); }}
            onContextMenu={(e) => { e.preventDefault(); p.select({ kind: 'overlay', beats: [overlay.b0], lane }); openMenu(e.clientX, e.clientY, [
              { label: $t('重設'), disabled: locked(rule.id) || !overlay.edit, action: () => clearOverlayEdit(rule.id, overlay.b0) },
              { label: $t('刪除'), disabled: locked(rule.id), action: () => setSpans(rule.id, list.filter((o) => o !== overlay).map((o): [number, number] => [o.b0, o.b1])) },
              { label: $t('改回自動'), disabled: locked(rule.id) || !edited, action: () => setSpans(rule.id, undefined) },
            ]); }}>
            {/* 拖曳中線不跟著動：照拖到的範圍重算觸發點 */}
            {overlayMarks({ ...overlay, ...(overlay.edit ? { trigger: overlay.edit.trigger as PlanOverlay['trigger'], everyBeat: undefined } : {}),
              b0: d?.b0 ?? overlay.b0, b1: d?.b1 ?? overlay.b1 }).map((b) => <i key={b} className="fx-trig" style={{ left: x(b) - x(d?.b0 ?? overlay.b0) }} />)}
            <span className="aeb-edge" onPointerDown={(e) => dragBlock(e, key, overlay.b0, overlay.b1, 'l', lo, hi, commit, edges)} />
            {edited && <Pin size={10} className="link-ico" />}<span>{displayName(overlay.edit?.name ?? nameOf(overlay.edit?.moduleId ?? overlay.moduleId))}</span>
            <span className="aeb-edge end" onPointerDown={(e) => dragBlock(e, key, overlay.b0, overlay.b1, 'r', lo, hi, commit, edges)} /></div>;
        })}
      </div>;
    })}
    <div className="aeb-row aeb-add" />
  </>;
  // 吸附參考線畫在每一列（尺規那列除外）
  const line = snapAt !== null && visible(snapAt) ? <div key="snap-line" className="snap-line" style={{ transform: `translateX(${x(snapAt)}px)` }} /> : null;
  return p.render(React.Children.toArray(contents.props.children).map((row, i) =>
    line && i && React.isValidElement<{ children?: React.ReactNode }>(row) ? React.cloneElement(row, undefined, row.props.children, line) : row));
}

/** 鎖住的鏡頭 / 分段：跟主時間軸片段一樣的鎖頭（點一下解鎖） */
function LockIco({ onUnlock }: { onUnlock: () => void }) {
  return <button type="button" className="lock-ico" title={$t('解鎖')}
    onPointerDown={(e) => e.stopPropagation()}
    onClick={(e) => { e.stopPropagation(); onUnlock(); }}><Lock size={10} /></button>;
}
