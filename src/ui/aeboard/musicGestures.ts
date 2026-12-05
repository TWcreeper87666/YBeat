import { $t } from '../../i18n';
import { beatRulerSteps } from './beatView';
import React from 'react';
import { type Media } from '../../store';
import { useAeBoardEdit, editBoard } from '../../engine/aeBoardEdit';
import { canReplaceLast, planBoard, songSource } from '../../engine/autoEditApply';
import { applySong } from '../../engine/aeBoardEdit';
import { setScrubbing } from '../../engine/audio';
import type { AeBoard, AeZone } from '../../engine/autoEditSettings';
import { clearFixedRange, evenCuts } from '../../engine/aeBlocks';
import { PX_PER_SEC, multiKey } from './canvasShared';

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
export { editBeatAtTime };

export function createMusicGestures({ view, source, prep, board, media, zones, cameraRef, setTrim, selectNode, focusCanvas, seek }: {
  view: ReturnType<typeof useAeBoardEdit.getState>['view'];
  source: ReturnType<typeof songSource>;
  prep: ReturnType<typeof useAeBoardEdit.getState>['prep'];
  board: ReturnType<typeof useAeBoardEdit.getState>['board'];
  media: Media | undefined; zones: AeZone[];
  cameraRef: { current: { zoom: number } };
  setTrim: React.Dispatch<React.SetStateAction<{ edge: 'a' | 'b'; time: number } | null>>;
  selectNode: (nodeId: string | null, additive?: boolean) => void;
  focusCanvas: () => void; seek: (beat: number) => void;
}) {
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
    await commitBoard({ ...current, cuts, shots });
  };
  const commitBoard = async (next: AeBoard) => {
    if (!view || !prep) return;
    if (canReplaceLast() && board) { await editBoard(next, {}, { fresh: true }); return; }
    const result = planBoard(prep, next, {}, false);
    await applySong({ ...view.song, board: result.board, plan: result.plan });
  };
  /** 平均切開 b0..b1；或 parts = 0 時把 b0 所在的固定範圍改回自動 */
  const evenSplit = async (b0: number, b1: number, parts: number) => {
    if (!view || !source || !prep || board?.locks?.includes('cuts')) return;
    const n = source.beats.length;
    const current = board ?? { n, shots: [] };
    await commitBoard({ ...current, ...(parts > 0 ? evenCuts(current, b0, b1, parts, n) : clearFixedRange(current, b0)) });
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
    selectNode('track', multiKey(e));
    focusCanvas();
    const r = e.currentTarget.getBoundingClientRect();
    let moved = false;
    const x0 = e.clientX;
    // 按住 Shift 吸附到尺標上看得到的最細刻度（放大後有半拍、四分之一拍；縮小時至少吸附到整拍）
    const snapStep = Math.min(1, beatRulerSteps(r.width / Math.max(1, source.beats.length)).minor);
    const seekAt = (clientX: number, snap: boolean) => {
      const fraction = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
      const beat = editBeatAtTime(source, fraction * (view.song.b - view.song.a));
      seek(snap ? Math.min(source.beats.length, Math.round(beat / snapStep) * snapStep) : beat);
    };
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) >= 2) { moved = true; setScrubbing(true); }
      seekAt(ev.clientX, ev.shiftKey);
    };
    seekAt(e.clientX, e.shiftKey);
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
  return { snapBeat, changeCut, evenSplit, startDragCut, scrubMusic, startTrim };
}

/** 「平均切開」子選單：2 / 3 / 4 / 6 / 8 / 其他… */
export function evenSplitItems(b0: number, b1: number, split: (b0: number, b1: number, parts: number) => void) {
  return [
    ...[2, 3, 4, 6, 8].map((parts) => ({ label: String(parts), action: () => split(b0, b1, parts) })),
    { label: $t('其他…'), action: () => {
      const parts = Math.round(Number(window.prompt($t('平均切成幾段'), '4')));
      if (parts >= 2 && parts <= 64) split(b0, b1, parts);
    } },
  ];
}

/** 吸附到尺標上看得到的最細刻度（放大後有半拍、四分之一拍；縮小時至少整拍）；noSnap（Alt）= 1/16 拍 */
export function snapToTicks(raw: number, n: number, widthPx: number, noSnap = false) {
  const clamped = Math.max(.125, Math.min(n - .125, raw));
  if (noSnap) return Math.round(clamped * 16) / 16;
  const step = Math.min(1, beatRulerSteps(widthPx / Math.max(1, n)).minor);
  return Math.max(step, Math.min(n - step, Math.round(clamped / step) * step));
}
