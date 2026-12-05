import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { Media } from '../../store';
import { useStore } from '../../store';
import { audioBufferPeak, getAudioBuffer, waveformLevels } from '../../engine/audio';
import type { MusicSource } from '../../engine/autoEditApply';
import type { Footage } from '../../engine/autoEditSettings';
import type { MusicInfo } from '../../engine/musicAnalysis';
import { peaksOf, peaksPerSecOf, thumbOf, useMediaCache } from '../../engine/mediaCache';
import { sampleMedia, sampledNow } from '../../engine/mediaSampler';
import { beatRulerSteps, beatSeconds } from './beatView';
import { $t } from '../../i18n';
import { shapeMusic, shapeValue, type EnergyShape } from '../../engine/energyShape';

/** Draw the selected song range from cached peaks, falling back to decoded samples. */
export function MusicWave({ media, a, b }: { media: Media; a: number; b: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const entry = useMediaCache((s) => s.entries[media.id]);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let alive = true, generation = 0;
    const render = async () => {
      const ticket = ++generation;
      const w = Math.max(1, Math.min(8192, Math.round(el.clientWidth * devicePixelRatio)));
      const h = Math.max(1, Math.round(el.clientHeight * devicePixelRatio));
      if (!w || !h) return;
      el.width = w; el.height = h;
      const ctx = el.getContext('2d');
      if (!ctx) return;
      const peaks = peaksOf(media);
      let levels: number[];
      if (peaks?.length) {
        const rate = peaksPerSecOf(media);
        let peak = 1e-6;
        for (const value of peaks) peak = Math.max(peak, value);
        levels = Array.from({ length: w }, (_, x) => {
          const i0 = Math.max(0, Math.floor((a + x / w * (b - a)) * rate));
          const i1 = Math.min(peaks.length, Math.max(i0 + 1, Math.ceil((a + (x + 1) / w * (b - a)) * rate)));
          let value = 0;
          for (let i = i0; i < i1; i++) value = Math.max(value, peaks[i] ?? 0);
          return value / peak;
        });
      } else {
        const buffer = await getAudioBuffer(media.url);
        if (!alive || ticket !== generation || !buffer) return;
        const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
        levels = waveformLevels(channels, buffer.sampleRate, a, b - a, w, audioBufferPeak(buffer));
      }
      if (!alive || ticket !== generation) return;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = getComputedStyle(el).color;
      for (let x = 0; x < w; x++) {
        const bar = Math.max(1, Math.min(1, levels[x] ?? 0) * h * .88);
        ctx.fillRect(x, (h - bar) / 2, 1, bar);
      }
    };
    let resizeTimer = 0;
    const observer = new ResizeObserver(() => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => { resizeTimer = 0; void render(); }, 80);
    });
    observer.observe(el);
    void render();
    return () => { alive = false; generation++; if (resizeTimer) clearTimeout(resizeTimer); observer.disconnect(); };
  }, [media, a, b, entry]);
  return <canvas ref={canvas} className="aeb-real-wave" aria-hidden="true" />;
}

/** Use the analyzed frame nearest the actual shot in point. */
export function ShotFrame({ media, time }: { media: Footage | undefined; time: number }) {
  const base = useStore((s) => s.media.find((m) => m.id === (media?.srcId ?? media?.id)));
  useMediaCache((s) => s.urls);
  const fallback = thumbOf(media) ?? thumbOf(base);
  const [frame, setFrame] = useState<string | undefined>();
  useEffect(() => {
    let alive = true;
    setFrame(undefined);
    if (!media) return;
    const pick = (sampled: Awaited<ReturnType<typeof sampleMedia>>) => {
      if (!alive || !sampled.shots.length) return;
      const nearest = sampled.shots.reduce((best, shot) => Math.abs(shot.t - time) < Math.abs(best.t - time) ? shot : best, sampled.shots[0]);
      setFrame(nearest.shot.url);
    };
    const cached = sampledNow.get(media.id);
    if (cached?.shots.length) pick(cached);
    else void sampleMedia(media).then(pick);
    return () => { alive = false; };
  }, [media?.id, time]);
  return frame || fallback ? <img src={frame ?? fallback} alt="" draggable={false} /> : <div className="aeb-shot-placeholder" />;
}

/** Beat ruler and analyzed energy live above the waveform in a unified lane. */
export function EnergyRuler({ source, music, a, b, width, zoom = 1, shape, onShape, onScrub }: { source: MusicSource; music: MusicInfo | null;
  a: number; b: number; width: number; zoom?: number; shape: EnergyShape; onShape: (next: EnergyShape) => void;
  onScrub?: (e: ReactPointerEvent<HTMLDivElement>) => void }) {
  const [draft, setDraft] = useState(shape);
  const draftRef = useRef(shape);
  useEffect(() => { setDraft(shape); draftRef.current = shape; }, [shape]);
  const curveRef = useRef<HTMLDivElement>(null);
  const suppressContextRef = useRef(false);
  const duration = Math.max(.25, b - a);
  // 畫布放大時刻度跟著變細（螢幕上的像素 = 寬度 × 縮放），放大夠多會出現半拍、四分之一拍
  const step = beatRulerSteps(width * zoom / Math.max(1, source.beats.length));
  const majorStep = Math.max(1, Math.round(step.major));
  const ticks: { key: number; i: number; beat?: (typeof source.beats)[number]; left: number; major: boolean; sub: boolean }[] = [];
  for (let k = 0; k * step.minor < source.beats.length; k++) {
    const pos = k * step.minor, i = Math.floor(pos), sub = pos !== i;
    const editedTime = source.audio.in + beatSeconds(source, pos);
    if (editedTime < a || editedTime > b) continue;
    const beat = source.beats[i];
    ticks.push({ key: k, i, beat, left: (editedTime - a) / duration * 100, sub, major: !sub && (!!beat?.down || i % majorStep === 0) });
  }
  const energy = music?.energy ?? [];
  const adjusted = music ? shapeMusic(music, draft).energy : [];
  const pointString = (values: number[]) => values.map((value, i) => {
    const t = source.beats[i] ? source.audio.in + source.time(i) : a + i / Math.max(1, energy.length - 1) * duration;
    return `${(t - a) / duration * 100},${92 - Math.max(0, Math.min(1, value)) * 78}`;
  }).join(' ');
  const at = (x: number) => {
    const i = x * Math.max(0, energy.length - 1), k = Math.floor(i);
    return (energy[k] ?? 0.5) + ((energy[Math.min(energy.length - 1, k + 1)] ?? energy[k] ?? 0.5) - (energy[k] ?? 0.5)) * (i - k);
  };
  const commit = (next: EnergyShape) => { draftRef.current = next; setDraft(next); onShape(next); };
  const pointFromEvent = (e: ReactMouseEvent | PointerEvent) => {
    const r = curveRef.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      value: Math.max(0, Math.min(1, (92 - (e.clientY - r.top) / r.height * 100) / 78)) };
  };
  const startDrag = (index: number, baseShape: EnergyShape) => {
    let latest = baseShape;
    const move = (ev: PointerEvent) => {
      const { x, value } = pointFromEvent(ev);
      const points = baseShape.points.map((point, i) => i === index ? {
        x: index === 0 || index === baseShape.points.length - 1 ? point.x : Math.max(baseShape.points[index - 1].x + .005,
          Math.min(baseShape.points[index + 1].x - .005, x)),
        y: Math.max(-1, Math.min(1, (value - (0.6 + (at(x) - 0.6) * baseShape.contrast + baseShape.gain)) / .6)),
      } : point);
      latest = { ...baseShape, points }; draftRef.current = latest; setDraft(latest);
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up); onShape(latest);
      window.setTimeout(() => { suppressContextRef.current = false; }, 50); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };
  const dragPoint = (index: number, e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    startDrag(index, draftRef.current);
  };
  const addAndDragPoint = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.aeb-energy-point')) return;
    if (e.button === 0) { onScrub?.(e); return; }
    if (e.button !== 2 || !energy.length) return;
    e.preventDefault(); e.stopPropagation();
    suppressContextRef.current = true;
    const { x, value } = pointFromEvent(e);
    if (x < .005 || x > .995) return;
    const cur = draftRef.current;
    const y = Math.max(-1, Math.min(1, (value - (0.6 + (at(x) - 0.6) * cur.contrast + cur.gain)) / .6));
    const added = { x, y };
    const points = [...cur.points, added].sort((p, q) => p.x - q.x);
    const next = { ...cur, points };
    const index = points.indexOf(added);
    draftRef.current = next; setDraft(next);
    startDrag(index, next);
  };
  return <>
    <div ref={curveRef} className="aeb-energy-curve" onPointerDown={addAndDragPoint} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      <span className="aeb-energy-label">{$t('能量')}</span>
      {energy.length > 0 && <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-label={$t('能量曲線')}>
        <polyline className="raw" points={pointString(energy)} />
        <polyline className="shaped" points={pointString(adjusted)} />
      </svg>}
      {draft.points.map((point, i) => <button key={i} className="aeb-energy-point"
        style={{ left: `${point.x * 100}%`, top: `${92 - shapeValue(at(point.x), point.x, draft) * 78}%` }}
        title={`${$t('能量控制點')} ${i + 1}`} onPointerDown={(e) => dragPoint(i, e)}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation();
          if (suppressContextRef.current) { suppressContextRef.current = false; return; }
          if (i > 0 && i < draft.points.length - 1) commit({ ...draft, points: draft.points.filter((_, n) => n !== i) }); }}
        onDoubleClick={(e) => { e.stopPropagation(); if (i > 0 && i < draft.points.length - 1)
          commit({ ...draft, points: draft.points.filter((_, n) => n !== i) }); }} />)}
    </div>
    <div className="aeb-beat-ruler" aria-label={$t('節拍標尺')} onPointerDown={onScrub}>{ticks.map(({ key, beat, i, left, major, sub }) =>
      <i key={key} className={major ? 'major' : sub ? 'sub' : ''} style={{ left: `${left}%` }} title={sub || !beat ? undefined : `Beat ${i + 1} · ${beat.t.toFixed(2)}s`}>
        {major && <span>{i + 1}</span>}
      </i>)}</div>
  </>;
}
