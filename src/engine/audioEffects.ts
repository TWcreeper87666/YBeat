import { evalKeys, newKey, splitKeys, type Keyframe } from './keyframes';
import { fxWindow, splitTiming, type FxTiming } from './trigger';

export type AudioFxType = 'lowpass' | 'highpass' | 'eq' | 'echo' | 'reverb' | 'tapeStop' | 'stutter' | 'duck';
export interface AudioFx { id: string; type: AudioFxType; params: Record<string, number>; keys?: Record<string, Keyframe[]>; timing?: FxTiming; enabled?: boolean }
export interface AudioFxParam { label: string; min: number; max: number; def: number; step: number; unit?: string }
export const AUDIO_EFFECTS: Record<Exclude<AudioFxType, 'duck'>, { label: string; params: Record<string, AudioFxParam> }> = {
  lowpass: { label: '低通', params: { frequency: { label: '頻率', min: 80, max: 20000, def: 1200, step: 10, unit: 'Hz' }, resonance: { label: '共振', min: 0.1, max: 20, def: 0.7, step: 0.1 } } },
  highpass: { label: '高通', params: { frequency: { label: '頻率', min: 20, max: 16000, def: 200, step: 10, unit: 'Hz' }, resonance: { label: '共振', min: 0.1, max: 20, def: 0.7, step: 0.1 } } },
  eq: { label: 'EQ', params: { low: { label: '低頻', min: -24, max: 24, def: 0, step: 0.5, unit: 'dB' }, mid: { label: '中頻', min: -24, max: 24, def: 0, step: 0.5, unit: 'dB' }, high: { label: '高頻', min: -24, max: 24, def: 0, step: 0.5, unit: 'dB' } } },
  echo: { label: '回聲', params: { time: { label: '延遲', min: 0.05, max: 2, def: 0.5, step: 0.01, unit: 's' }, feedback: { label: '回授', min: 0, max: 0.85, def: 0.4, step: 0.01 }, mix: { label: '混合', min: 0, max: 1, def: 0.35, step: 0.01 } } },
  reverb: { label: '殘響', params: { length: { label: '長度', min: 0.1, max: 5, def: 1.5, step: 0.1, unit: 's' }, mix: { label: '混合', min: 0, max: 1, def: 0.3, step: 0.01 } } },
  tapeStop: { label: '磁帶急停', params: { length: { label: '長度', min: 0.1, max: 4, def: 0.5, step: 0.01, unit: 's' } } },
  stutter: { label: '快速重複', params: { slice: { label: '切片', min: 0.0625, max: 1, def: 0.25, step: 0.0625, unit: '拍' }, count: { label: '次數', min: 2, max: 16, def: 4, step: 1 } } },
};
export const AUDIO_FX_TYPES = Object.keys(AUDIO_EFFECTS) as Exclude<AudioFxType, 'duck'>[];
export function newAudioFx(id: string, type: Exclude<AudioFxType, 'duck'>): AudioFx {
  const params = Object.fromEntries(Object.entries(AUDIO_EFFECTS[type].params).map(([key, def]) => [key, def.def]));
  return { id, type, params, ...(type === 'lowpass' ? { keys: { frequency: [newKey(0, 300), newKey(1, 16000)] } } : {}) };
}
export function mapAudioFx(fx: AudioFx[] | undefined, map: (t: number) => number, timing: (value: FxTiming | undefined) => FxTiming | undefined): AudioFx[] | undefined {
  return fx?.map((f) => ({ ...f, keys: f.keys && Object.fromEntries(Object.entries(f.keys).map(([k, list]) => [k, list.map((key) => ({ ...key, t: map(key.t) }))])), timing: timing(f.timing) }));
}
export function scaleAudioFx(fx: AudioFx[] | undefined, factor: number): AudioFx[] | undefined {
  return mapAudioFx(fx, (t) => t * factor, (v) => v?.kind === 'hits' ? { kind: 'hits', hits: v.hits.map((h) => ({ t: h.t * factor, d: h.d * factor })) } : v);
}
export function retimeAudioFx(fx: AudioFx[] | undefined, from: number, to: number, delta: number): AudioFx[] | undefined {
  const at = (t: number) => t <= from ? t : t >= to ? t + delta : from + (t - from) * (to - from + delta) / (to - from);
  return mapAudioFx(fx, at, (v) => v?.kind === 'hits' ? { kind: 'hits', hits: v.hits.map((h) => ({ t: at(h.t), d: at(h.t + h.d) - at(h.t) })) } : v);
}
export function splitAudioFx(fx: AudioFx[] | undefined, local: number, id: () => string): [AudioFx[] | undefined, AudioFx[] | undefined] {
  if (!fx) return [undefined, undefined];
  const halves = fx.map((f) => {
    const keys: [Record<string, Keyframe[]>, Record<string, Keyframe[]>] = [{}, {}];
    for (const [name, list] of Object.entries(f.keys ?? {})) {
      const [a, b] = splitKeys({ value: list }, local);
      if (a.value) keys[0][name] = a.value;
      if (b.value) keys[1][name] = b.value;
    }
    const [a, b] = splitTiming(f.timing, local);
    return [{ ...f, keys: keys[0], timing: a }, { ...f, id: id(), keys: keys[1], timing: b }];
  });
  return [halves.map((x) => x[0]), halves.map((x) => x[1])];
}
export function audioFxSourceTime(local: number, fx: AudioFx[] | undefined, duration: number, start: number, bpm = 120): number {
  let source = local;
  for (const f of fx ?? []) {
    if (f.enabled === false || (f.type !== 'tapeStop' && f.type !== 'stutter')) continue;
    const block = fxWindow(f.timing, local, duration, start);
    if (!block) continue;
    const elapsed = local - block.t0;
    const param = (name: string, fallback: number) => { const list = f.keys?.[name]; return list?.length ? evalKeys(list, local) : f.params[name] ?? fallback; };
    if (f.type === 'tapeStop') {
      // 在作用範圍的最後「長度」秒內，速度從 1 掉到 0
      const length = Math.min(block.d, Math.max(0.01, param('length', 0.5)));
      const ramp = elapsed - (block.d - length);
      if (ramp > 0) source -= ramp * ramp / (2 * length);
    } else {
      const beat = 60 / Math.max(1, bpm);
      const slice = Math.max(0.01, param('slice', 0.25) * beat);
      const count = Math.max(2, Math.round(param('count', 4)));
      if (elapsed < slice * count) source -= elapsed - elapsed % slice;
    }
  }
  return Math.max(0, source);
}
