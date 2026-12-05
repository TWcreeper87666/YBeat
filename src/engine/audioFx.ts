import type { AudioClip } from '../store';
import { newKey, type Keyframe } from './keyframes';

type Timing = Pick<AudioClip, 'in' | 'duration' | 'rate' | 'regions'>;
type Region = NonNullable<AudioClip['regions']>[number];
const speed = (a: Timing) => Math.max(0.001, a.rate || 1);
const stretch = (r: Region) => Math.max(0.1, Math.min(8, r.stretch ?? 1));

/** Source duration stays fixed when a note is stretched; timeline duration includes the added time. */
export function audioSourceEnd(a: Timing): number {
  if (!a.regions?.some((r) => Math.abs(stretch(r) - 1) > 1e-6)) return a.in + Math.max(0, a.duration) * speed(a);
  let lo = a.in, hi = a.in + Math.max(0, a.duration) * speed(a) * 10;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (audioLocalTime(a, mid) < a.duration) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Map a material timestamp to seconds inside the rendered clip. */
export function audioLocalTime(a: Timing, source: number): number {
  let length = source - a.in;
  for (const r of a.regions ?? []) {
    length += Math.max(0, Math.min(source, r.b) - Math.max(a.in, r.a)) * (stretch(r) - 1);
  }
  return length / speed(a);
}

export function audioSourceTime(a: Timing, local: number, sourceEnd = audioSourceEnd(a)): number {
  if (!a.regions?.some((r) => Math.abs(stretch(r) - 1) > 1e-6)) return Math.max(a.in, Math.min(sourceEnd, a.in + local * speed(a)));
  let lo = a.in, hi = sourceEnd;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (audioLocalTime(a, mid) < local) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Source time at each displayed column edge, walking stretched regions once. */
export function audioWaveformSourceTimes(a: Timing, localStart: number, localSpan: number, width: number): Float64Array {
  const end = audioSourceEnd(a);
  const times = new Float64Array(width + 1);
  if (!a.regions?.some((r) => Math.abs(stretch(r) - 1) > 1e-6)) {
    for (let x = 0; x <= width; x++)
      times[x] = Math.max(a.in, Math.min(end, a.in + (localStart + (x / width) * localSpan) * speed(a)));
    return times;
  }
  const sources = [a.in, end, ...(a.regions ?? []).flatMap((r) => [r.a, r.b])]
    .filter((t) => t >= a.in && t <= end).sort((x, y) => x - y)
    .filter((t, i, list) => i === 0 || t > list[i - 1]);
  const locals = sources.map((t) => audioLocalTime(a, t));
  if (sources.length < 2) { times.fill(a.in); return times; }
  let segment = 0;
  for (let x = 0; x <= width; x++) {
    const local = localStart + (x / width) * localSpan;
    while (segment < locals.length - 2 && local > locals[segment + 1]) segment++;
    const length = locals[segment + 1] - locals[segment];
    times[x] = local <= 0 ? a.in : local >= a.duration ? end
      : length > 0 ? sources[segment] + (local - locals[segment]) * (sources[segment + 1] - sources[segment]) / length : sources[segment];
  }
  return times;
}

/** 片段開頭往後移 shift 秒（時間軸秒；負的 = 往前拉長）之後的素材起點 */
export function audioShiftIn(a: Timing, shift: number): number {
  if (shift >= 0) return Math.max(0, audioSourceTime(a, shift));
  if (!a.regions?.some((r) => r.a < a.in && Math.abs(stretch(r) - 1) > 1e-6)) return Math.max(0, a.in + shift * speed(a));
  // 往外拉：開頭前面可能還有拉長的音符（修剪掉的部分），一樣照拉長後的速度換算
  let lo = Math.max(0, a.in + shift * speed(a) * 10), hi = a.in;
  if (audioLocalTime({ ...a, in: lo }, a.in) < -shift) return lo;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (audioLocalTime({ ...a, in: mid }, a.in) > -shift) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function audioStretchDelta(a: Timing, region: Region, nextStretch: number): number {
  return (region.b - region.a) * (Math.max(0.1, Math.min(8, nextStretch)) - stretch(region)) / speed(a);
}

/** Retiming applies to all audio automation lanes, including keys inside the resized note. */
export function retimeAudioKeys(keys: AudioClip['keys'], from: number, to: number, delta: number): AudioClip['keys'] {
  if (!keys || !delta) return keys;
  const out: NonNullable<AudioClip['keys']> = {};
  for (const channel of ['volume', 'pan', 'volL', 'volR'] as const) {
    const list = keys[channel];
    if (list) out[channel] = list.map((k) => ({ ...k, t: k.t <= from ? k.t : k.t >= to ? k.t + delta : from + (k.t - from) * (to - from + delta) / (to - from) }));
  }
  return out;
}

/** A linked video uses a source-time curve so only the stretched syllable slows down. */
export function linkedVideoKeys(a: Timing, videoIn: number): Keyframe[] {
  const end = audioSourceEnd(a);
  const points = [a.in, end, ...(a.regions ?? []).flatMap((r) => [r.a, r.b])]
    .filter((t) => t >= a.in && t <= end)
    .sort((x, y) => x - y)
    .filter((t, i, list) => i === 0 || t - list[i - 1] > 1e-5);
  return points.map((source) => newKey(audioLocalTime(a, source), source - videoIn, [0, 0, 1, 1]));
}
