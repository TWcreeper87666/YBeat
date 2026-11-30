import React from 'react';
import { timelineTicks, type TimelineView } from './geometry';

export function TimeRuler({ view, width, total, units, label, unitToPixel, onPointerDown, customTicks }: {
  view: TimelineView; width: number; total: number; units: 'seconds' | 'beats';
  label: (unit: number, major: number) => React.ReactNode;
  unitToPixel: (unit: number, view: TimelineView, width: number) => number;
  onPointerDown?: React.PointerEventHandler<HTMLDivElement>;
  customTicks?: { unit: number; text: React.ReactNode }[];
}) {
  if (customTicks) return <div className="tlf-ruler tlf-custom-ruler" onPointerDown={onPointerDown}>
    {customTicks.map(({ unit, text }) => <div key={unit} className="tick" style={{ left: unitToPixel(unit, view, width) }}>{text}</div>)}
  </div>;
  const { major, ticks } = timelineTicks(view, width, total, units);
  // 跟主時間軸的尺規一樣：大刻度 = 整條線 + 上方的數字（.tick），小刻度 = 淡淡的整條線
  return <div className="tlf-ruler" onPointerDown={onPointerDown}>{ticks.map(({ unit, major: main }) => main
    ? <div key={unit} className="tick" style={{ left: unitToPixel(unit, view, width) }}>{label(unit, major)}</div>
    : <i key={unit} className="tlf-minor" style={{ left: unitToPixel(unit, view, width) }} />)}</div>;
}
