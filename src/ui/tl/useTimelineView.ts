import { useEffect, useRef } from 'react';
import { dragPan } from '../middlePan';
import { wheelViewAction } from '../wheelView';
import type { TimelineView } from './geometry';

export function useTimelineView({ view, total, width, onChange, wheelScroll, minSpan = 0.125, scrollRef, timeRef, pixelToUnit }: {
  view: TimelineView; total: number; width: number; onChange: (view: TimelineView) => void;
  wheelScroll: 'horizontal' | 'vertical'; minSpan?: number;
  scrollRef: React.RefObject<HTMLElement | null>; timeRef: React.RefObject<HTMLElement | null>;
  pixelToUnit: (pixel: number, view: TimelineView, width: number) => number;
}) {
  const latest = useRef({ view, total, width, onChange, wheelScroll, minSpan, pixelToUnit });
  latest.current = { view, total, width, onChange, wheelScroll, minSpan, pixelToUnit };
  useEffect(() => {
    const el = timeRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const { view, total, width, onChange, wheelScroll, minSpan, pixelToUnit } = latest.current;
      const span = view[1] - view[0];
      let action = wheelViewAction(e, wheelScroll, true);
      // 滑鼠在左邊列名欄：一律上下捲
      if (action.kind === 'scrollX' && (e.target as Element).closest?.('.tlf-label')) action = { kind: 'scrollY', delta: e.deltaY || e.deltaX };
      if (action.kind === 'scrollY') { if (scrollRef.current) scrollRef.current.scrollTop += action.delta; return; }
      if (action.kind === 'zoom') {
        const next = Math.max(minSpan, Math.min(total, span * Math.exp(action.delta * .0015)));
        const anchor = pixelToUnit(e.clientX - el.getBoundingClientRect().left, view, width);
        const left = Math.max(0, Math.min(total - next, anchor - (anchor - view[0]) / span * next));
        onChange([left, left + next]);
      } else {
        const left = Math.max(0, Math.min(total - span, view[0] + action.delta * span / width));
        onChange([left, left + span]);
      }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [timeRef, scrollRef]);
  return (e: React.PointerEvent) => {
    if (e.button !== 1) return;
    const { view, total, width, onChange } = latest.current;
    const span = view[1] - view[0], top = scrollRef.current?.scrollTop ?? 0;
    dragPan(e, (dx, dy) => {
      const left = Math.max(0, Math.min(total - span, view[0] - dx * span / width));
      onChange([left, left + span]);
      if (scrollRef.current) scrollRef.current.scrollTop = top - dy;
    });
  };
}
