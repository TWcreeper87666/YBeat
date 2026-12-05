import { newKey, type Keyframe } from './keyframes';
import { beatTimeF, boostSpeed, speedCurve, SPEED_VARIANTS, type SpeedVariant } from './speedRamp';
import { triggerBeats } from './trigger';
import type { Clip } from '../store';
import type { Module } from '../modules/builtin';

export interface BeatRemap {
  variant: SpeedVariant;
  intensity: number;
  beatTimes: number[];
  hitBeat?: number;
  boost?: number;
  spanBeats?: number;
  beatOrigin?: number;
}

/** 素材庫裡每一種跟拍變速是一個模組（id = remap-beat-<種類>）；套到片段上一律存成 remap-beat + beat.variant */
export const beatModuleId = (v: SpeedVariant) => `remap-beat-${v}`;
export function beatVariantOf(id: string): SpeedVariant | null {
  const v = id.startsWith('remap-beat-') ? id.slice('remap-beat-'.length) as SpeedVariant : null;
  return v && SPEED_VARIANTS.includes(v) ? v : null;
}

export const speedRemapModules = (modules: Module[]) => modules.filter((m) =>
  m.kind === 'remap' && m.id !== 'remap-none' && m.id !== 'remap-beat' && !beatVariantOf(m.id));
export const speedOptionIds = (modules: Module[]) => [...SPEED_VARIANTS, ...speedRemapModules(modules).map((m) => m.id)];

const cache = new WeakMap<object, { duration: number; keys: Keyframe[] }>();

/** Build the same source-time keys that auto edit previously stored. */
export function beatRemapKeys(remap: Clip['remap'], duration: number): Keyframe[] {
  const beat = remap.beat;
  if (!beat || !SPEED_VARIANTS.includes(beat.variant)) return [];
  const cached = cache.get(remap);
  if (cached?.duration === duration) return cached.keys;
  const times = beat.beatTimes;
  if (times.length < 2 || times.some((t, i) => !Number.isFinite(t) || (i > 0 && t <= times[i - 1]))) return [];
  const n = beat.spanBeats ?? times.length - 1;
  const origin = beat.beatOrigin ?? 0;
  const positions = times.map((_, i) => i === 0 ? 0 : i === times.length - 1 ? n : i - origin);
  const T = (b: number) => {
    let i = 0;
    while (i < positions.length - 2 && b > positions[i + 1]) i++;
    const a = i, z = i + 1;
    return times[a] + (times[z] - times[a]) * (b - positions[a]) / (positions[z] - positions[a]);
  };
  const hitBeat = beat.hitBeat ?? Math.max(1, Math.min(n - 1, Math.floor(n / 2)));
  let curve = speedCurve(beat.variant, 0, n, T, beat.intensity, { hitBeat });
  if (curve && beat.boost && beat.boost > 1) curve = boostSpeed(curve, beat.boost);
  const keys = curve?.knots.map((k) => newKey(Math.min(duration, Math.max(0, beatTimeF(T, k.beat))), k.source, k.ease)) ?? [];
  cache.set(remap, { duration, keys });
  return keys;
}

/** Beat boundaries are saved relative to the clip; the endpoints cover its full duration. */
export function clipBeatTimes(clip: Pick<Clip, 'start' | 'duration'>, grid = triggerBeats(1), fallbackBeat = 0.5): number[] {
  const { start, duration } = clip;
  const interior = grid.length
    ? grid.filter((t) => t > start + 1e-6 && t < start + duration - 1e-6)
    : Array.from({ length: Math.max(0, Math.ceil((start + duration) / fallbackBeat) - Math.floor(start / fallbackBeat) - 1) },
      (_, i) => (Math.floor(start / fallbackBeat) + i + 1) * fallbackBeat).filter((t) => t > start + 1e-6 && t < start + duration - 1e-6);
  return [0, ...interior.map((t) => t - start), duration];
}

export function beatRemapAligned(clip: Pick<Clip, 'start' | 'duration' | 'remap'>, grid = triggerBeats(1)): boolean {
  if (clip.remap.moduleId !== 'remap-beat' || !clip.remap.beat) return true;
  const saved = clip.remap.beat.beatTimes;
  const current = clipBeatTimes(clip, grid);
  return saved.length === current.length && saved.every((t, i) => Math.abs(t - current[i]) <= 1 / 60 + 1e-6);
}

export function alignBeatRemap(clip: Pick<Clip, 'start' | 'duration' | 'remap'>, grid = triggerBeats(1)): Clip['remap'] {
  if (beatRemapAligned(clip, grid)) return clip.remap;
  const { spanBeats: _span, beatOrigin: _origin, hitBeat: _hit, ...beat } = clip.remap.beat!;
  return { ...clip.remap, beat: { ...beat, beatTimes: clipBeatTimes(clip, grid) } };
}

export function bakeBeatRemap(clip: Pick<Clip, 'duration' | 'remap'>): Clip['remap'] {
  return { moduleId: 'remap-curve', params: {}, keys: beatRemapKeys(clip.remap, clip.duration) };
}
