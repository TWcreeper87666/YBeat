import type { MusicSource } from '../../engine/autoEditApply';
import { beatSteps } from '../tl/geometry';

/** Beat positions may be fractional; source.time only accepts whole beats. */
export function beatSeconds(source: Pick<MusicSource, 'time' | 'beats'>, beat: number): number {
  const b = Math.max(0, Math.min(source.beats.length, beat));
  const i = Math.floor(b);
  return source.time(i) + (source.time(i + 1) - source.time(i)) * (b - i);
}

export function secondsBeat(source: Pick<MusicSource, 'time' | 'beats'>, seconds: number): number {
  const n = source.beats.length;
  if (seconds <= source.time(0)) return 0;
  if (seconds >= source.time(n)) return n;
  let lo = 0, hi = n;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (source.time(mid) <= seconds) lo = mid;
    else hi = mid;
  }
  const a = source.time(lo), b = source.time(lo + 1);
  return lo + (b > a ? (seconds - a) / (b - a) : 0);
}

export const beatTimelineTime = (source: Pick<MusicSource, 'time' | 'beats'>, beat: number, takeStart: number) =>
  takeStart + beatSeconds(source, beat);
export const timelineTimeBeat = (source: Pick<MusicSource, 'time' | 'beats'>, seconds: number, takeStart: number) =>
  secondsBeat(source, seconds - takeStart);
export const beatPixel = (beat: number, view: [number, number], width: number) => (beat - view[0]) * width / (view[1] - view[0]);
export const pixelBeat = (pixel: number, view: [number, number], width: number) => view[0] + pixel * (view[1] - view[0]) / width;

/** Beat ruler uses the main ruler's 64 px label / 6 px minor spacing. */
export function beatRulerSteps(pxPerBeat: number): { major: number; minor: number } {
  return beatSteps(Math.max(0.001, pxPerBeat));
}
