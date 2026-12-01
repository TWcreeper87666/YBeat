import React, { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { Pause, Play } from 'lucide-react';
import { $t } from '../i18n';
import { mediaUsable, useStore, type Media } from '../store';
import { leadFromBox } from '../engine/leadPick';
import { useAutoEdit } from '../engine/autoEditSettings';
import { tc, fps } from '../engine/rulerTicks';
import { toast } from './uiStore';
import { CropBox } from './RangePicker';
import type { Crop } from '../engine/transform';

export const useLeadDialog = create<{ mediaId: string | null }>(() => ({ mediaId: null }));
export const openLeadDialog = (mediaId: string) => useLeadDialog.setState({ mediaId });

export function LeadDialog() {
  const id = useLeadDialog((s) => s.mediaId);
  const m = useStore((s) => s.media.find((x) => x.id === id));
  if (!id || !mediaUsable(m) || m.kind === 'audio') return null;
  return <LeadDialogView key={id} m={m} />;
}

function LeadDialogView({ m }: { m: Media }) {
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = useRef(true);
  const [box, setBox] = useState<Crop>({ x: .3, y: .2, w: .4, h: .5 });
  const [drawing, setDrawing] = useState(false);
  const close = () => { active.current = false; video.current?.pause(); useLeadDialog.setState({ mediaId: null }); };
  const seek = (t: number) => {
    const v = video.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(m.duration - .001, t));
    setTime(v.currentTime);
  };
  const toggle = () => { const v = video.current; if (v) { if (v.paused) void v.play(); else v.pause(); } };
  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const t = m.kind === 'image' ? 0 : video.current?.currentTime ?? time;
      const lead = await leadFromBox(m, t, [box.x + box.w / 2, box.y + box.h / 2, box.w, box.h]);
      if (!active.current) return;
      if (!lead) { toast($t('這裡找不到臉'), 'error'); return; }
      useAutoEdit.getState().set({ lead });
      toast($t('已指定主角'));
      close();
    } catch { toast($t('這裡找不到臉'), 'error'); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if (m.kind === 'video' && e.key === 'ArrowLeft') seek((video.current?.currentTime ?? 0) - 1 / fps());
      else if (m.kind === 'video' && e.key === 'ArrowRight') seek((video.current?.currentTime ?? 0) + 1 / fps());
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
  return <div className="overlay dialog-overlay" onPointerDown={(e) => e.target === e.currentTarget && close()}>
    <div className="dialog wide ae-range">
      <h3 title={m.name}>{m.name}</h3>
      <div ref={frame} className="ae-range-video cropping ae-lead-frame" style={{ aspectRatio: `${m.width || 1} / ${m.height || 1}`, width: `min(100%, ${50 * (m.width || 1) / (m.height || 1)}vh)` }}>
        {m.kind === 'video' ? <video ref={video} src={m.url} playsInline preload="auto" onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} /> : <img src={m.url} alt="" draggable={false} />}
        <div className="ae-lead-draw" onPointerDown={draw} />
        <CropBox crop={box} set={setBox} k={null} onStart={() => {}} onClick={() => {}} />
        {drawing && <div className="box-pick-rect" style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} />}
      </div>
      {m.kind === 'video' && <>
        <div className="ae-range-bar" ref={bar} onPointerDown={scrub}><i className="head" style={{ left: `${time / Math.max(.001, m.duration) * 100}%` }} /></div>
        <div className="ae-line"><button className="ec-icon" title={playing ? $t('暫停') : $t('播放')} onClick={toggle}>{playing ? <Pause size={14} /> : <Play size={14} />}</button><span className="ae-stat">{tc(time)} / {tc(m.duration)}</span></div>
      </>}
      <div className="dialog-actions"><button className="btn" onClick={close}>{$t('取消')}</button><button className="btn primary" disabled={busy} onClick={() => void confirm()}>{busy ? $t('分析素材中…') : $t('確定')}</button></div>
    </div>
  </div>;
}
