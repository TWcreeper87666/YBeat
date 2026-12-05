import { $t } from '../../i18n';
import React, { useEffect, useRef, useState } from 'react';
import { ViewScrollbar } from '../wheelView';
import { TimeRuler } from './TimeRuler';
import type { TimelineView } from './geometry';
import { useTimelineView } from './useTimelineView';
import { flushSync } from 'react-dom';
import { dragPan } from '../middlePan';
import { wheelViewAction } from '../wheelView';

export interface TimelineRow {
  id: string; label: React.ReactNode; height: number; content: React.ReactNode;
  className?: string; labelClassName?: string; resizable?: boolean; marquee?: boolean;
}
export interface TimelineFrameProps {
  id: string; rows: TimelineRow[]; view: TimelineView; total: number; units: 'seconds' | 'beats';
  unitToPixel: (unit: number, view: TimelineView, width: number) => number;
  pixelToUnit: (pixel: number, view: TimelineView, width: number) => number;
  label: (unit: number, major: number) => React.ReactNode;
  labelWidth: number; onLabelWidthChange: (px: number) => void; labelMin?: number; labelMax?: number;
  onViewChange: (view: TimelineView) => void; onRowHeightChange?: (id: string, px: number | undefined) => void;
  playhead?: number; onPlayheadChange?: (unit: number) => void;
  onMarquee?: (range: { a: number; b: number; rowId: string; additive: boolean }) => void;
  toolbar?: React.ReactNode; wheelScroll: 'horizontal' | 'vertical'; minSpan?: number;
  className?: string; contentClassName?: string; onWidthChange?: (width: number) => void;
  /** 點在列的空白處（不是列上的東西）：通常 = 取消選取 */
  onBackgroundClick?: (rowId: string) => void;
  /** 拖尺規（真的拖了才 true，放開 false）：給拖曳時播聲音用 */
  onScrub?: (on: boolean) => void;
}

export function TimelineFrame(p: TimelineFrameProps) {
  const scrollRef = useRef<HTMLDivElement>(null), timeRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1);
  // 框選：起點記成時間（畫面捲動時跟著內容走），終點是指標的位置
  const [marquee, setMarquee] = useState<{ rowId: string; u0: number; x: number } | null>(null);
  // 拖曳中（播放頭、框選）畫面被捲動 / 縮放：用最新的畫面換算
  const latest = useRef({ view: p.view, width: 1 });
  latest.current = { view: p.view, width: 1 };
  useEffect(() => {
    const el = timeRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => { const w = Math.max(1, el.clientWidth); setWidth(w); p.onWidthChange?.(w); });
    observer.observe(el);
    const w = Math.max(1, el.clientWidth); setWidth(w); p.onWidthChange?.(w);
    return () => observer.disconnect();
  }, [p.onWidthChange]);
  const pan = useTimelineView({ view: p.view, total: p.total, width, onChange: p.onViewChange,
    wheelScroll: p.wheelScroll, minSpan: p.minSpan, scrollRef, timeRef, pixelToUnit: p.pixelToUnit });
  const resize = (e: React.PointerEvent, row: TimelineRow) => {
    if (e.button !== 0 || !p.onRowHeightChange) return;
    e.preventDefault(); e.stopPropagation();
    const start = e.clientY;
    const move = (ev: PointerEvent) => p.onRowHeightChange!(row.id, row.height + ev.clientY - start);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  latest.current.width = width;
  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !p.onPlayheadChange) return;
    e.preventDefault();
    const target = e.currentTarget;
    const update = (x: number) => p.onPlayheadChange!(Math.max(0, Math.min(p.total,
      p.pixelToUnit(x - target.getBoundingClientRect().left, latest.current.view, latest.current.width))));
    update(e.clientX);
    let dragged = false;
    const move = (ev: PointerEvent) => { if (!dragged) { dragged = true; p.onScrub?.(true); } update(ev.clientX); };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      if (dragged) p.onScrub?.(false);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const startMarquee = (e: React.PointerEvent<HTMLDivElement>, row: TimelineRow) => {
    if (!p.onMarquee || !row.marquee || e.button !== 0 ||
      (e.target !== e.currentTarget && e.target !== e.currentTarget.firstElementChild)) return;
    const target = e.currentTarget;
    const at = (x: number) => p.pixelToUnit(x - target.getBoundingClientRect().left, latest.current.view, latest.current.width);
    const u0 = at(e.clientX);
    const move = (ev: PointerEvent) => setMarquee({ rowId: row.id, u0, x: ev.clientX - target.getBoundingClientRect().left });
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      setMarquee(null);
      const u1 = at(ev.clientX);
      p.onMarquee?.({ a: Math.min(u0, u1), b: Math.max(u0, u1), rowId: row.id, additive: e.ctrlKey || e.metaKey });
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  return <div className={`tlf ${p.className ?? ''}`} data-timeline-id={p.id}
    style={{ '--tlf-label-width': `${p.labelWidth}px` } as React.CSSProperties}>
    {p.toolbar && <div className="tl-toolbar tlf-toolbar">{p.toolbar}</div>}
    <div ref={scrollRef} className="tlf-scroll">
      <div ref={timeRef} className={`tlf-time ${p.contentClassName ?? ''}`} onPointerDown={pan}>
        {p.rows.map((row, i) => <div className={`tlf-row ${i === 0 ? 'tlf-ruler-row' : ''} ${row.className ?? ''}`} key={row.id} style={{ height: row.height }}>
          <div className={`tlf-label ${row.labelClassName ?? ''}`}>
            {row.label}
            {i === 0 && <LabelSplit className="tlf-split-inline" width={p.labelWidth} min={p.labelMin ?? 120} max={p.labelMax ?? 400}
              onChange={(px) => scrollRef.current?.closest<HTMLElement>('.tlf')?.style.setProperty('--tlf-label-width', `${px}px`)}
              onCommit={p.onLabelWidthChange} left={() => scrollRef.current!.getBoundingClientRect().left} />}
            {row.resizable && p.onRowHeightChange && <i className="tlf-row-resize" title={$t('拖曳調整軌道高度（雙擊恢復預設）')} onPointerDown={(e) => resize(e, row)}
              onDoubleClick={() => p.onRowHeightChange!(row.id, undefined)} />}
          </div>
          <div className="tlf-cell" onPointerDownCapture={(e) => startMarquee(e, row)}
            onClick={(e) => { if (i > 0 && (e.target === e.currentTarget || e.target === e.currentTarget.firstElementChild)) p.onBackgroundClick?.(row.id); }}>
            {i === 0 ? <TimeRuler view={p.view} width={width} total={p.total} units={p.units} label={p.label}
              unitToPixel={p.unitToPixel} onPointerDown={scrub} /> : row.content}
            {marquee?.rowId === row.id && (() => {
              const x0 = p.unitToPixel(marquee.u0, p.view, width);
              return <div className="marquee tlf-marquee" style={{ left: Math.min(x0, marquee.x), width: Math.abs(marquee.x - x0), top: 0, bottom: 0 }} />;
            })()}
          </div>
        </div>)}
        {p.playhead !== undefined && (() => {
          // 捲出畫面就不畫（不然會蓋到左邊的列名欄）
          const x = p.unitToPixel(p.playhead, p.view, width);
          return x >= 0 && x <= width ? <div className="tlf-playhead" style={{ left: x }} /> : null;
        })()}
      </div>
    </div>
    <ViewScrollbar a={p.view[0]} b={p.view[1]} dur={p.total} onChange={p.onViewChange} className="tlf-view-scrollbar" />
  </div>;
}

/** A timeline embedded in an existing vertically scrolling panel. Rows still use
 * the shared label/cell geometry, while the panel keeps ownership of vertical scroll. */
export const TimelineFlowRow = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className = '', ...props }, ref) => <div {...props} ref={ref} className={`tlf-flow-row ${className}`} />);
export const TimelineFlowLabel = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className = '', ...props }, ref) => <div {...props} ref={ref} className={`tlf-flow-label ${className}`} />);
export const TimelineFlowCell = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className = '', ...props }, ref) => <div {...props} ref={ref} className={`tlf-flow-cell ${className}`} />);

export interface TimelineFlowFrameProps {
  children: React.ReactNode;
  rootRef: React.RefObject<HTMLDivElement>;
  rulerRef: React.RefObject<HTMLDivElement>;
  onRulerWidth: (width: number) => void;
  view: TimelineView;
  total: number;
  onViewChange: (view: TimelineView) => void;
  wheelScroll: 'horizontal' | 'vertical';
  labelWidth: number;
  labelMin: number;
  labelMax: number;
  onLabelWidthChange: (width: number) => void;
  playhead?: number;
  marquee?: { x0: number; y0: number; x1: number; y1: number } | null;
  className?: string;
  /** 最多放大到可視範圍多短（時間單位） */
  minSpan?: number;
}

function flowScrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  }
  return null;
}

export function TimelineFlowFrame(p: TimelineFlowFrameProps) {
  const latest = useRef(p);
  latest.current = p;
  useEffect(() => {
    const ruler = p.rulerRef.current;
    if (!ruler) return;
    // ResizeObserver fires before paint. Keep ruler ticks and panel width in one frame.
    const ro = new ResizeObserver(() => flushSync(() => latest.current.onRulerWidth(ruler.clientWidth)));
    ro.observe(ruler);
    p.onRulerWidth(ruler.clientWidth);
    return () => ro.disconnect();
  }, [p.rulerRef]);
  useEffect(() => {
    const el = p.rootRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const q = latest.current;
      if (!(e.target as Element).closest?.('.tlf-flow-cell') || !q.rulerRef.current) return;
      const ruler = q.rulerRef.current.getBoundingClientRect();
      const span = q.view[1] - q.view[0];
      const action = wheelViewAction(e, q.wheelScroll, true);
      if (action.kind === 'zoom') {
        e.preventDefault();
        const anchor = q.view[0] + Math.min(1, Math.max(0, (e.clientX - ruler.left) / ruler.width)) * span;
        const factor = Math.exp(action.delta * .0025);
        const next = Math.max(Math.min(q.total, q.minSpan ?? 1 / 8), Math.min(q.total, span * factor));
        const a = Math.max(0, Math.min(q.total - next, anchor - (anchor - q.view[0]) / span * next));
        q.onViewChange([a, a + next]);
      } else if (action.delta) {
        e.preventDefault();
        if (action.kind === 'scrollX') {
          if (span < q.total - 1e-6) {
            const a = Math.max(0, Math.min(q.total - span, q.view[0] + action.delta / ruler.width * span));
            q.onViewChange([a, a + span]);
          }
        } else flowScrollParent(el)?.scrollBy({ top: action.delta });
      }
    };
    const pan = (e: PointerEvent) => {
      const q = latest.current;
      if (e.button !== 1 || !(e.target as Element).closest?.('.tlf-flow-cell') || !q.rulerRef.current) return;
      const width = q.rulerRef.current.getBoundingClientRect().width;
      const span = q.view[1] - q.view[0];
      const sc = flowScrollParent(el), top = sc?.scrollTop ?? 0;
      dragPan(e, (dx, dy) => {
        if (span < q.total - 1e-6) {
          const a = Math.max(0, Math.min(q.total - span, q.view[0] - dx / width * span));
          q.onViewChange([a, a + span]);
        }
        if (sc) sc.scrollTop = top - dy;
      });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('pointerdown', pan, true);
    return () => { el.removeEventListener('wheel', wheel); el.removeEventListener('pointerdown', pan, true); };
  }, [p.rootRef]);
  return <div ref={p.rootRef} className={`tlf-flow ${p.className ?? ''}`}
    style={{ '--tlf-label-width': `${Math.max(p.labelMin, p.labelWidth)}px` } as React.CSSProperties}>
    <div className="tlf-flow-splitrow">
      <LabelSplit className="tlf-flow-split" width={p.labelWidth} min={p.labelMin} max={p.labelMax}
        onChange={(px) => p.rootRef.current?.style.setProperty('--tlf-label-width', `${px}px`)} onCommit={p.onLabelWidthChange}
        left={() => p.rootRef.current!.getBoundingClientRect().left} />
    </div>
    {p.children}
    {p.playhead !== undefined && <div className="ec-playhead tlf-flow-playhead" style={{ left: `calc(var(--tlf-label-width) + (100% - var(--tlf-label-width)) * ${(p.playhead - p.view[0]) / (p.view[1] - p.view[0] || 1)})` }} />}
    {p.marquee && <div className="marquee" style={{ position: 'fixed', left: Math.min(p.marquee.x0, p.marquee.x1), top: Math.min(p.marquee.y0, p.marquee.y1), width: Math.abs(p.marquee.x1 - p.marquee.x0), height: Math.abs(p.marquee.y1 - p.marquee.y0) }} />}
    <div className="tlf-flow-viewrow"><ViewScrollbar a={p.view[0]} b={p.view[1]} dur={p.total} onChange={p.onViewChange} /></div>
  </div>;
}

/** 列名欄右緣的拖曳把手（三種時間軸共用）：left = 列名欄左緣的螢幕座標 */
/** onCommit：放開時才存（拖曳中 onChange 只改畫面，不用每一格都重畫 React / 寫 localStorage） */
export function LabelSplit({ width, min, max, onChange, onCommit, left, right, className = '', style }: {
  width: number; min: number; max: number; onChange: (px: number) => void; onCommit?: (px: number) => void; left?: () => number; right?: () => number;
  className?: string; style?: React.CSSProperties;
}) {
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const edge = right ? right() : left!();
    let last = width;
    const move = (ev: PointerEvent) => { last = Math.round(Math.max(min, Math.min(max, right ? edge - ev.clientX : ev.clientX - edge))); onChange(last); };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); if (last !== width) onCommit?.(last); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  return <div className={`tlf-split ${className}`} style={style} data-width={width} title={$t('拖曳調整左右寬度')} onPointerDown={down} />;
}
