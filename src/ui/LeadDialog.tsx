import React, { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { Pause, Play } from 'lucide-react';
import { $t } from '../i18n';
import { mediaUsable, useStore, type Media } from '../store';
import { leadFromBox } from '../engine/leadPick';
import { allAeFootage, useAutoEdit, type AeFocusPoint, type AeSeg, type Footage } from '../engine/autoEditSettings';
import { editBoard, rowLocked, useAeBoardEdit } from '../engine/aeBoardEdit';
import { tc, fps } from '../engine/rulerTicks';
import { toast } from './uiStore';
import { CropBox } from './RangePicker';
import type { Crop } from '../engine/transform';

type FocusTarget = { mediaId: string; start: number; focus?: AeFocusPoint } & ({ b0: number; segmentOnly?: false } | { segmentOnly: true; b0?: never });
export const useLeadDialog = create<{ mediaId: string | null; setId?: string; focus: FocusTarget | null }>(() => ({ mediaId: null, focus: null }));
export const openLeadDialog = (mediaId: string, setId = 'default') => useLeadDialog.setState({ mediaId, setId, focus: null });
export const openShotFocus = (target: FocusTarget) => useLeadDialog.setState({ mediaId: null, focus: target });
export const openSegmentFocus = (mediaId: string) => useLeadDialog.setState({ mediaId: null, focus: { mediaId, start: 0, segmentOnly: true } });

export function LeadDialog() {
  const id = useLeadDialog((s) => s.mediaId);
  const focus = useLeadDialog((s) => s.focus);
  const footage = focus && allAeFootage(useStore.getState(), useAutoEdit.getState()).find((x) => x.id === focus.mediaId);
  const m = useStore((s) => s.media.find((x) => x.id === (focus ? footage?.srcId ?? footage?.id ?? focus.mediaId : id)));
  if ((!id && !focus) || !mediaUsable(m) || m.kind === 'audio') return null;
  return <LeadDialogView key={focus ? `${focus.mediaId}:${focus.segmentOnly ? 'segment' : focus.b0}` : id!} m={m} footage={footage ?? undefined} focus={focus} />;
}

function LeadDialogView({ m, footage, focus }: { m: Media; footage?: Footage; focus: FocusTarget | null }) {
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const offset = footage?.from ?? 0;
  const initialFocus = focus?.focus ?? footage?.focuses?.reduce<AeFocusPoint | undefined>((best, point) =>
    !best || Math.abs(point.t - (focus?.start ?? 0)) < Math.abs(best.t - (focus?.start ?? 0)) ? point : best, undefined);
  const initial = focus ? offset + (initialFocus?.t ?? focus.start) : 0;
  const [time, setTime] = useState(initial);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = useRef(true);
  const [box, setBox] = useState<Crop>(initialFocus ? { x: initialFocus.x - initialFocus.w / 2, y: initialFocus.y - initialFocus.h / 2, w: initialFocus.w, h: initialFocus.h } : { x: .3, y: .2, w: .4, h: .5 });
  const [points, setPoints] = useState<AeFocusPoint[]>(footage?.focuses ?? []);
  const [skipCurrent, setSkipCurrent] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const close = () => { active.current = false; video.current?.pause(); useLeadDialog.setState({ mediaId: null, focus: null }); };
  const seek = (t: number) => {
    const v = video.current;
    if (!v) return;
    v.currentTime = Math.max(offset, Math.min(focus ? offset + (footage?.duration ?? m.duration) - .001 : m.duration - .001, t));
    setTime(v.currentTime);
    setSkipCurrent(false);
  };
  const toggle = () => { const v = video.current; if (v) { if (v.paused) void v.play(); else v.pause(); } };
  const currentPoint = (): AeFocusPoint => ({ t: Math.max(0, Math.min(footage?.duration ?? m.duration, (video.current?.currentTime ?? time) - offset)),
    x: box.x + box.w / 2, y: box.y + box.h / 2, w: box.w, h: box.h });
  const upsertPoint = (list: AeFocusPoint[], point: AeFocusPoint) =>
    [...list.filter((saved) => Math.abs(saved.t - point.t) > .08), point].sort((a, b) => a.t - b.t);
  const saveSegmentPoints = (list: AeFocusPoint[]) => {
    if (!footage?.srcId) return;
    const st = useAutoEdit.getState();
    const matches = (seg: AeSeg) => `${seg.mediaId}@${seg.id}` === footage.id;
    const update = (segs: AeSeg[]) => segs.map((seg) => matches(seg) ? { ...seg, focuses: list } : seg);
    if (st.segs.some(matches)) st.set({ segs: update(st.segs) });
    else if (st.mediaSets?.some((set) => set.segs.some(matches)))
      st.set({ mediaSets: st.mediaSets.map((set) => set.segs.some(matches) ? { ...set, segs: update(set.segs) } : set) });
  };
  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const t = m.kind === 'image' ? 0 : video.current?.currentTime ?? time;
      if (focus) {
        const value = currentPoint();
        if (focus.segmentOnly) { saveSegmentPoints(skipCurrent ? points : upsertPoint(points, value)); close(); return; }
        const current = useAeBoardEdit.getState().board;
        if (!current || rowLocked(current, 'shots') || !useAeBoardEdit.getState().plan?.shots.some((s) => s.b0 === focus.b0 && s.mediaId === focus.mediaId)) { close(); return; }
        const pin = current.shots.find((s) => s.b0 === focus.b0);
        const next = { ...current, shots: [...current.shots.filter((s) => s.b0 !== focus.b0),
          { b0: focus.b0, mediaId: focus.mediaId, in: pin?.in ?? focus.start, focus: value }] };
        if (await editBoard(next) && active.current) {
          saveSegmentPoints(skipCurrent ? points : upsertPoint(points, value));
          close();
        }
        return;
      }
      const lead = await leadFromBox(m, t, [box.x + box.w / 2, box.y + box.h / 2, box.w, box.h]);
      if (!active.current) return;
      if (!lead) { toast($t('這裡找不到臉'), 'error'); return; }
      const targetSet = useLeadDialog.getState().setId ?? 'default';
      if (targetSet === 'default') useAutoEdit.getState().set({ lead });
      else useAutoEdit.getState().set({ mediaSets: (useAutoEdit.getState().mediaSets ?? []).map((s) => (s.id === targetSet ? { ...s, lead } : s)) });
      toast($t('已指定主角'));
      close();
    } catch (error) { toast(focus ? $t('編排失敗：{0}', error instanceof Error ? error.message : error) : $t('這裡找不到臉'), 'error'); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if (m.kind === 'video' && e.key === 'ArrowLeft') seek((video.current?.currentTime ?? time) - 1 / fps());
      else if (m.kind === 'video' && e.key === 'ArrowRight') seek((video.current?.currentTime ?? time) + 1 / fps());
      else if (m.kind === 'video' && e.key === ' ') toggle();
      else return;
      e.preventDefault(); e.stopPropagation();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });
  const point = (e: PointerEvent | React.PointerEvent) => {
    const r = frame.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
  };
  const draw = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    video.current?.pause();
    setSkipCurrent(false);
    const p = point(e);
    setDrawing(true);
    const move = (ev: PointerEvent) => {
      const q = point(ev);
      setBox({ x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.max(.01, Math.abs(q.x - p.x)), h: Math.max(.01, Math.abs(q.y - p.y)) });
    };
    const up = () => { setDrawing(false); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const scrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    video.current?.pause();
    const move = (ev: PointerEvent) => { const r = bar.current!.getBoundingClientRect(); seek(((ev.clientX - r.left) / r.width) * m.duration); };
    move(e.nativeEvent);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const crop = focus ? footage?.crop : undefined;
  const aspect = (m.width || 1) * (crop?.w ?? 1) / ((m.height || 1) * (crop?.h ?? 1));
  const mediaStyle = crop ? { position: 'absolute' as const, width: `${100 / crop.w}%`, height: `${100 / crop.h}%`, left: `${-100 * crop.x / crop.w}%`, top: `${-100 * crop.y / crop.h}%` } : undefined;
  return <div className="overlay dialog-overlay" onPointerDown={(e) => e.target === e.currentTarget && close()}>
    <div className="dialog wide ae-range">
      <h3 title={m.name}>{m.name}</h3>
      <div ref={frame} className="ae-range-video cropping ae-lead-frame" style={{ aspectRatio: `${aspect}`, width: `min(100%, ${50 * aspect}vh)`, overflow: 'hidden' }}>
        {m.kind === 'video' ? <video ref={video} src={m.url} style={mediaStyle} playsInline preload="auto" onLoadedMetadata={() => focus && seek(initial)} onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} /> : <img src={m.url} style={mediaStyle} alt="" draggable={false} />}
        <div className="ae-lead-draw" onPointerDown={draw} />
        <CropBox crop={box} set={(next) => { setBox(next); setSkipCurrent(false); }} k={null} onStart={() => {}} onClick={() => {}} />
        {drawing && <div className="box-pick-rect" style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} />}
      </div>
      {m.kind === 'video' && <>
        <div className="ae-range-bar" ref={bar} onPointerDown={scrub}><i className="head" style={{ left: `${time / Math.max(.001, m.duration) * 100}%` }} /></div>
        <div className="ae-line"><button className="ec-icon" title={playing ? $t('暫停') : $t('播放')} onClick={toggle}>{playing ? <Pause size={14} /> : <Play size={14} />}</button><span className="ae-stat">{tc(time)} / {tc(m.duration)}</span></div>
      </>}
      {focus && footage?.srcId && <div className="ae-focus-points">
        <button type="button" className="btn" onClick={() => { setPoints(upsertPoint(points, currentPoint())); setSkipCurrent(false); }}>＋ {$t('儲存對焦點')}</button>
        {points.map((point, index) => <span className="ae-focus-point" key={`${point.t}:${index}`}>
          <button type="button" title={$t('跳到對焦點')} onClick={() => {
            seek(offset + point.t);
            setBox({ x: point.x - point.w / 2, y: point.y - point.h / 2, w: point.w, h: point.h });
          }}>{tc(offset + point.t)}</button>
          <button type="button" aria-label={$t('刪除對焦點')} onClick={() => { setPoints(points.filter((_, i) => i !== index)); setSkipCurrent(true); }}>×</button>
        </span>)}
      </div>}
      <div className="dialog-actions"><button className="btn" onClick={close}>{$t('取消')}</button><button className="btn primary" disabled={busy} onClick={() => void confirm()}>{busy ? $t('分析素材中…') : $t('確定')}</button></div>
    </div>
  </div>;
}
