import React, { useState } from 'react';
import { Lock, Pin } from 'lucide-react';
import { $t } from '../../i18n';
import { keyOf, parseKey, useStore } from '../../store';
import { currentZones, editZones, songSource, zoneBeat, type Prep } from '../../engine/autoEditApply';
import type { EditPlan } from '../../engine/autoEdit';
import { useAutoEdit, type AeBoard } from '../../engine/autoEditSettings';
import { shapeMusic } from '../../engine/energyShape';
import { pickBoardShot } from '../../engine/aeSwap';
import { addZone, lockZone, zoneItems, zoneSummary } from '../AeZones';
import { dropSong } from '../AeSegments';
import { overlaysForLane, rowDefaults } from './trackLayout';
import { beatRulerSteps } from './beatView';
import { editBoard, moveBoardCut, snapBeat, type BoardSelection } from '../../engine/aeBoardEdit';
import { openMenu, useDrag } from '../uiStore';
import { beatSeconds, beatTimelineTime, pixelBeat } from './beatView';

export interface RowProps {
  prep: Prep; board: AeBoard; plan: EditPlan; view: [number, number]; width: number; snap: number;
  selection: BoardSelection; select: (selection: BoardSelection) => void; takeStart: number;
  heights: Record<string, number>;
}
const colors: Record<string, string> = {
  intro: 'var(--sec-intro)', build: 'var(--sec-build)', drop: 'var(--sec-drop)', outro: 'var(--sec-intro)', body: 'var(--sec-body)',
};

export function BoardRows(p: RowProps) {
  const { prep, board, plan, view, width, selection } = p;
  const dropShot = useDrag((s) => s.drag?.target?.kind === 'aeShot' ? s.drag.target.b0 : null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const [marquee, setMarquee] = useState<[number, number] | null>(null);
  const source = songSource(useStore.getState(), prep.song);
  const media = useStore((s) => s.media);
  const peaks = media.find((m) => m.id === prep.song.mediaId);
  const shape = useAutoEdit((s) => s.shape), rules = useAutoEdit((s) => s.rules);
  const zones = useAutoEdit((s) => s.song?.zones);
  const take = useAutoEdit((s) => s.lastTake);
  const shaped = shapeMusic(prep.music, shape).energy;
  const zoneList = zones ?? currentZones().list;
  const n = prep.n, span = view[1] - view[0];
  const { major, minor } = beatRulerSteps(width / span);
  const firstTick = Math.ceil((view[0] - 1e-8) / minor);
  const lastTick = Math.floor((view[1] + 1e-8) / minor);
  const x = (b: number) => (b - view[0]) * width / span;
  const at = (clientX: number, target: HTMLElement) => pixelBeat(clientX - target.getBoundingClientRect().left, view, width);
  const visible = (a: number, b = a) => a <= view[1] && b >= view[0];
  const height = (id: string) => ({ height: p.heights[id] ?? rowDefaults[id] ?? 48 });
  const box = (a: number, b: number) => ({ left: x(a), width: Math.max(2, x(b) - x(a)) });
  const nameOf = (id: string) => useStore.getState().modules.find((m) => m.id === id)?.name ?? id;
  const swap = (index: number) => {
    const shot = plan.shots[index], st = useAutoEdit.getState();
    const seconds = source ? beatSeconds(source, shot.b1) - beatSeconds(source, shot.b0) : 0;
    const picked = pickBoardShot(plan.shots, index, prep.media, seconds, st.direction);
    if (picked) void editBoard({ ...board, shots: [...board.shots.filter((s) => s.b0 !== shot.b0), { b0: shot.b0, ...picked }] });
  };
  const lockShot = (b0: number) => {
    if (!source || !take) return;
    const time = p.takeStart + beatSeconds(source, b0);
    const clip = useStore.getState().clips.find((c) => c.take === take.id && Math.abs(c.start - time) < 1 / 30);
    if (!clip) return;
    useStore.getState().selectKeys([keyOf('clip', clip.id)]);
    useStore.getState().toggleLockSelected();
    p.select({ kind: 'shot', beats: [b0] });
  };
  const pick = (kind: 'cut' | 'shot', b: number, e: React.MouseEvent | React.PointerEvent) => {
    if (kind === 'cut' && selection?.kind === 'cut' && e.shiftKey) {
      const from = selection.beats.at(-1) ?? b;
      p.select({ kind, beats: board.cuts.filter((c) => c.b >= Math.min(from, b) && c.b <= Math.max(from, b)).map((c) => c.b) });
    } else if (kind === 'cut' && selection?.kind === 'cut' && (e.ctrlKey || e.metaKey)) {
      p.select({ kind, beats: selection.beats.includes(b) ? selection.beats.filter((v) => v !== b) : [...selection.beats, b] });
    } else p.select({ kind, beats: [b] });
  };
  const cutDown = (e: React.PointerEvent, from: number) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation(); pick('cut', from, e);
    const startX = e.clientX, initial = view;
    const to = (ev: PointerEvent) => snapBeat(from + (ev.clientX - startX) * (initial[1] - initial[0]) / width, n, p.snap, ev.altKey);
    const move = (ev: PointerEvent) => { if (Math.abs(ev.clientX - startX) > 3) setDrag({ from, to: to(ev) }); };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      setDrag(null);
      if (Math.abs(ev.clientX - startX) > 3) {
        const next = moveBoardCut(board, from, to(ev));
        if (next) void editBoard(next).then((ok) => { if (ok) p.select({ kind: 'cut', beats: [to(ev)] }); });
      }
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!source || e.button !== 0) return;
    e.preventDefault();
    useStore.getState().setPlaying(false);
    const target = e.currentTarget;
    const update = (clientX: number) => useStore.getState().setTime(beatTimelineTime(source, Math.max(0, Math.min(n, at(clientX, target))), p.takeStart));
    update(e.clientX);
    const move = (ev: PointerEvent) => update(ev.clientX);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  return <div className="aeb-rows" style={{ width }}>
    <div className="aeb-row aeb-ruler" style={height('ruler')} onPointerDown={scrub}>
      {Array.from({ length: Math.max(0, lastTick - firstTick + 1) }, (_, i) => (firstTick + i) * minor)
        .filter((b) => b >= 0 && b <= n).map((b) => {
          const main = Math.abs(b / major - Math.round(b / major)) < 1e-6;
          return <span key={b} className={main ? 'major' : 'minor'} style={{ left: x(b) }}>
            {main ? b + 1 : null}</span>;
        })}
    </div>
    <div className="aeb-row aeb-music ae-song-drop" style={height('music')} onDoubleClick={() => dropSong(prep.song.mediaId, false)}>
      {source && peaks?.peaks && peaks.peaksPerSec && Array.from({ length: Math.ceil(span * 4) }, (_, i) => {
        const b = view[0] + i / 4, t = prep.song.a + beatSeconds(source, b);
        const v = peaks.peaks![Math.floor(t * peaks.peaksPerSec!)] ?? 0;
        return <i key={i} style={{ left: x(b), height: `${Math.max(2, Math.min(100, v * 100))}%` }} />;
      })}
    </div>
    <div className="aeb-row aeb-energy ae-curve" style={height('energy')}
      onPointerDown={(e) => {
        if (e.button !== 2 || (e.target as Element).closest('.ae-handle')) return;
        e.preventDefault();
        const fraction = Math.max(.01, Math.min(.99, at(e.clientX, e.currentTarget) / n));
        useAutoEdit.getState().set({ shape: { ...shape, points: [...shape.points,
          { x: fraction, y: 0 }].sort((a, b) => a.x - b.x) } });
      }} onContextMenu={(e) => e.preventDefault()}>
      <svg viewBox={`0 0 ${width} 100`} preserveAspectRatio="none">
        <path className="base" d={prep.music.energy.map((v, i) => `${i ? 'L' : 'M'}${x(i + .5)},${(1 - v) * 100}`).join('')} />
        <path className="shaped" d={shaped.map((v, i) => `${i ? 'L' : 'M'}${x(i + .5)},${(1 - v) * 100}`).join('')} />
      </svg>
      {shape.points.map((point, i) => {
        const b = point.x * n;
        if (!visible(b)) return null;
        return <i key={i} className="ae-handle" style={{ left: x(b), top: `${(1 - (shaped[Math.min(n - 1, Math.floor(b))] ?? .5)) * 100}%` }}
          onPointerDown={(e) => {
            if (e.button === 2 && i > 0 && i < shape.points.length - 1) {
              e.preventDefault(); e.stopPropagation();
              useAutoEdit.getState().set({ shape: { ...shape, points: shape.points.filter((_, j) => j !== i) } });
              return;
            }
            if (e.button !== 0) return;
            e.preventDefault(); e.stopPropagation();
            const startY = e.clientY, original = shape.points.map((v) => ({ ...v }));
            const left = e.currentTarget.parentElement!.getBoundingClientRect().left;
            const move = (ev: PointerEvent) => {
              const points = original.map((v) => ({ ...v }));
              points[i].y = Math.max(-1, Math.min(1, original[i].y - (ev.clientY - startY) / (p.heights.energy || 80) / .6));
              if (i && i < points.length - 1) points[i].x = Math.max(points[i - 1].x + .01,
                Math.min(points[i + 1].x - .01, pixelBeat(ev.clientX - left, view, width) / n));
              useAutoEdit.getState().set({ shape: { ...shape, points } });
            };
            const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
            window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
          }} />;
      })}
    </div>
    <div className="aeb-row aeb-sections" style={height('sections')}>
      {prep.music.sections.filter((s) => visible(s.b0, s.b1)).map((s) => <div key={s.b0}
        style={{ left: x(s.b0), width: x(s.b1) - x(s.b0), background: colors[s.kind], opacity: .45 + s.energy * .55 }}
        title={`${s.kind} · ${s.b0 + 1}–${s.b1}`} />)}
    </div>
    <div className="aeb-row aeb-zones" style={height('zones')} onPointerDown={(e) => {
      if (e.button !== 0 || e.target !== e.currentTarget || !source) return;
      const target = e.currentTarget, first = Math.max(0, Math.min(n, Math.round(at(e.clientX, target))));
      let last = first;
      const move = (ev: PointerEvent) => { last = Math.max(0, Math.min(n, Math.round(at(ev.clientX, target))));
        setMarquee([x(first), x(last)]); };
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
        setMarquee(null); if (first !== last) {
          const t0 = prep.song.a + beatSeconds(source, Math.min(first, last));
          const t1 = prep.song.a + beatSeconds(source, Math.max(first, last));
          addZone(t0, t1);
          const created = currentZones().list.find((z) => Math.abs(z.t0 - t0) < .001 && Math.abs(z.t1 - t1) < .001);
          if (created) p.select({ kind: 'zone', id: created.id });
        } else p.select(null); };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    }}>
      {zoneList.map((z) => {
        const b0 = zoneBeat(z.t0, source?.beats ?? []), b1 = zoneBeat(z.t1, source?.beats ?? []);
        if (!visible(b0, b1)) return null;
        return <div key={z.id} className={`aeb-block ${selection?.kind === 'zone' && selection.id === z.id ? 'on' : ''}`}
          style={box(b0, b1)} onClick={() => p.select({ kind: 'zone', id: z.id })}
          onContextMenu={(e) => { e.preventDefault(); p.select({ kind: 'zone', id: z.id });
            openMenu(e.clientX, e.clientY, [
              { label: $t(zoneItems(z).length > 0 && zoneItems(z).every((key) => {
                const { type, id } = parseKey(key), state = useStore.getState();
                return (type === 'clip' ? state.clips : state.effects).find((v) => v.id === id)?.locked;
              }) ? '解鎖這段' : '鎖住這段'), action: () => { lockZone(z); p.select({ kind: 'zone', id: z.id }); } },
              { label: $t('刪除'), action: () => { editZones((list) => list.filter((v) => v.id !== z.id)); p.select(null); } },
            ]); }}><span>{zoneSummary(z, nameOf)}</span></div>;
      })}
      {marquee && <div className="marquee" style={{ left: Math.min(...marquee), width: Math.abs(marquee[1] - marquee[0]), top: 0, bottom: 0 }} />}
    </div>
    <div className="aeb-row aeb-cuts" style={height('cuts')} onDoubleClick={(e) => {
      if ((e.target as HTMLElement).closest('.aeb-cut')) return;
      const b = snapBeat(at(e.clientX, e.currentTarget), n, p.snap, e.altKey);
      if (board.cuts.every((c) => Math.abs(c.b - b) >= .125)) {
        void editBoard({ ...board, cuts: [...board.cuts, { b, pin: true as const }].sort((a, z) => a.b - z.b) });
      }
    }} onPointerDown={(e) => {
      if (e.button !== 0 || e.target !== e.currentTarget) return;
      const target = e.currentTarget, x0 = e.clientX, origin = target.getBoundingClientRect().left;
      const move = (ev: PointerEvent) => setMarquee([x0 - origin, ev.clientX - origin]);
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
        if (Math.abs(ev.clientX - x0) > 3) {
          const a = at(Math.min(x0, ev.clientX), target), b = at(Math.max(x0, ev.clientX), target);
          const beats = board.cuts.filter((c) => c.b >= a && c.b <= b).map((c) => c.b);
          const prior = selection?.kind === 'cut' ? selection.beats : [];
          p.select({ kind: 'cut', beats: e.ctrlKey || e.metaKey ? [...new Set([...prior, ...beats])] : beats });
        } else p.select(null);
        setMarquee(null);
      };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    }}>
      {board.cuts.filter((c) => visible(c.b)).map((c) => <div key={c.b}
        className={`aeb-cut ${c.pin ? 'pin' : ''} ${selection?.kind === 'cut' && selection.beats.includes(c.b) ? 'on' : ''}`}
        style={{ left: x(drag?.from === c.b ? drag.to : c.b) }} onPointerDown={(e) => cutDown(e, c.b)}
        onContextMenu={(e) => {
          e.preventDefault(); p.select({ kind: 'cut', beats: [c.b] });
          openMenu(e.clientX, e.clientY, [
            { label: $t('指定'), action: () => void editBoard({ ...board, cuts: board.cuts.map((v) => v.b === c.b ? { ...v, pin: true } : v) }) },
            { label: $t('改回自動'), action: () => void editBoard({ ...board, cuts: board.cuts.map((v) => v.b === c.b ? { b: v.b } : v) }) },
            { label: $t('刪除'), action: () => void editBoard({ ...board, cuts: board.cuts.filter((v) => v.b !== c.b) }) },
          ]);
        }}>{c.pin && <Pin size={9} />}</div>)}
      {marquee && <div className="marquee" style={{ left: Math.min(...marquee), width: Math.abs(marquee[1] - marquee[0]), top: 0, bottom: 0 }} />}
    </div>
    <div className="aeb-row aeb-shots" style={height('shots')}>
      {plan.shots.map((shot, index) => {
        if (!visible(shot.b0, shot.b1)) return null;
        const item = prep.media.find((m) => m.id === shot.mediaId);
        const pinned = board.shots.some((v) => v.b0 === shot.b0);
        const clip = source && useStore.getState().clips.find((c) => c.take === take?.id &&
          Math.abs(c.start - (p.takeStart + beatSeconds(source, shot.b0))) < 1 / 30);
        return <div key={shot.b0} data-b0={shot.b0} className={`aeb-shot ${pinned ? 'pin' : ''} ${dropShot === shot.b0 ? 'drop-target' : ''} ${selection?.kind === 'shot' && selection.beats.includes(shot.b0) ? 'on' : ''}`}
          style={{ left: x(shot.b0), width: x(shot.b1) - x(shot.b0) }}
          onClick={(e) => { if (!(e.target as HTMLElement).closest('.aeb-edge')) pick('shot', shot.b0, e); }}
          onContextMenu={(e) => {
            e.preventDefault(); p.select({ kind: 'shot', beats: [shot.b0] });
            openMenu(e.clientX, e.clientY, [
              { label: $t('換一個'), action: () => swap(index) },
              { label: $t(clip?.locked ? '解鎖' : '鎖住'), action: () => lockShot(shot.b0) },
              { label: $t('改回自動'), action: () => void editBoard({
              ...board, shots: board.shots.filter((v) => v.b0 !== shot.b0),
            }) }]);
          }}>
          {shot.b0 > 0 && <span className="aeb-edge" onPointerDown={(e) => cutDown(e, shot.b0)} />}
          {item?.thumb && <img src={item.thumb} alt="" />}
          <span className="aeb-shot-name">{item?.name ?? shot.mediaId}</span>
          {(pinned || clip?.locked) && <span className="aeb-shot-badges">{pinned && <Pin size={10} />}{clip?.locked && <Lock size={10} />}</span>}
          {shot.b1 < n && <span className="aeb-edge end" onPointerDown={(e) => cutDown(e, shot.b1)} />}
        </div>;
      })}
    </div>
    <div className="aeb-row aeb-pops" style={height('pops')}>
      {plan.pops.filter((v) => visible(v.b0, v.b1)).map((pop) =>
        <div key={pop.b0} className={`aeb-block ${selection?.kind === 'pop' && selection.beats[0] === pop.b0 ? 'on' : ''}`}
          style={box(pop.b0, pop.b1)} onClick={() => p.select({ kind: 'pop', beats: [pop.b0] })}>
          {media.find((m) => m.id === pop.mediaId)?.thumb &&
            <img src={media.find((m) => m.id === pop.mediaId)!.thumb} alt="" />}
          {pop.revealMediaId && media.find((m) => m.id === pop.revealMediaId)?.thumb &&
            <img src={media.find((m) => m.id === pop.revealMediaId)!.thumb} alt="" />}
          <span>{pop.variant}</span></div>)}
    </div>
    <div className="aeb-row aeb-speed" style={height('speed')}>
      {plan.shots.filter((v) => v.speed && visible(v.b0, v.b1)).map((shot) =>
        <div key={shot.b0} className={`aeb-block ${selection?.kind === 'speed' && selection.beats[0] === shot.b0 ? 'on' : ''}`}
          style={box(shot.b0, shot.b1)} onClick={() => p.select({ kind: 'speed', beats: [shot.b0] })}>
          <span>{shot.speed?.variant}</span></div>)}
    </div>
    {rules.map((rule, lane) => <div key={rule.id} className="aeb-row aeb-overlay" style={height(rule.id)}>
      {overlaysForLane(plan, lane).filter((v) => visible(v.b0, v.b1)).map((overlay) =>
        <div key={`${overlay.b0}:${overlay.moduleId}`} className={`aeb-block ${selection?.kind === 'overlay' &&
          selection.lane === lane && selection.beats[0] === overlay.b0 ? 'on' : ''}`}
          style={box(overlay.b0, overlay.b1)} onClick={() => p.select({ kind: 'overlay', beats: [overlay.b0], lane })}>
          <span>{nameOf(overlay.moduleId)}</span></div>)}
    </div>)}
    <div className="aeb-row aeb-add" style={height('add')} />
  </div>;
}
