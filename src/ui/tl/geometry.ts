import { rulerSteps } from '../../engine/rulerTicks';

export type TimelineView = [number, number];
export const unitPixel = (unit: number, view: TimelineView, width: number) =>
  (unit - view[0]) * width / Math.max(1e-9, view[1] - view[0]);
export const pixelUnit = (pixel: number, view: TimelineView, width: number) =>
  view[0] + pixel * (view[1] - view[0]) / Math.max(1, width);
export const rowPositions = (rows: readonly { height: number }[]) => {
  let y = 0;
  return rows.map(({ height }) => { const top = y; y += height; return { top, height }; });
};

/** Uses the same 64 px label and 6 px minor spacing as the main ruler. */
export function timelineTicks(view: TimelineView, width: number, total: number, units: 'seconds' | 'beats') {
  const ppu = width / Math.max(1e-9, view[1] - view[0]);
  const { major, minor } = units === 'seconds' ? rulerSteps(ppu) : beatSteps(ppu);
  const ticks: { unit: number; major: boolean }[] = [];
  for (let i = Math.ceil((view[0] - 1e-8) / minor); i * minor <= Math.min(total, view[1]) + 1e-8; i++) {
    const unit = i * minor;
    if (unit >= 0) ticks.push({ unit, major: Math.abs(unit / major - Math.round(unit / major)) < 1e-6 });
  }
  return { major, minor, ticks };
}

export function beatSteps(ppu: number) {
  let major = 1, minor = 1 / 8;
  while (major * ppu < 64) major *= 2;
  while (minor < major && minor * ppu < 6) minor *= 2;
  return { major, minor };
}
