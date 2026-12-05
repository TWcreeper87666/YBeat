import { create } from 'zustand';
import { mixToMono } from './audioSamples';

import { withNestedAudios, type NestedAudio } from './takes';
import { clipAudioInput, type AudioClip, type Clip, type Media, type Tracks } from '../store';
import type { Module } from '../modules/builtin';
import { clipSource, plainSpeed } from './remap';
import { timeStretch, timeStretchMapped } from './stretch';
import { evalKeys, type Keyframe } from './keyframes';
import { psola, psolaPatch, type PitchMark } from './psola';
import type { PitchResponse } from './pitchWorker';
import type { Note } from './pitchNotes';
import { audioSourceEnd } from './audioFx';
import { audioFxSourceTime, type AudioFx } from './audioEffects';
import { fxWindow } from './trigger';
import { mediaBeats } from './beats';

export const SAMPLE_RATE = 48000;

// ───────────── 解碼 / 波形 ─────────────

const buffers = new Map<string, Promise<AudioBuffer | null>>();

/** 解碼素材音訊（快取，重新取樣到 48kHz） */
export function getAudioBuffer(url: string): Promise<AudioBuffer | null> {
  let p = buffers.get(url);
  if (!p) {
    p = (async () => {
      try {
        const ab = await (await fetch(url)).arrayBuffer();
        return await new OfflineAudioContext(2, 1, SAMPLE_RATE).decodeAudioData(ab);
      } catch {
        return null;
      }
    })();
    buffers.set(url, p);
  }
  return p;
}

export const PEAKS_PER_SEC = 100;
const audioPeak = new WeakMap<AudioBuffer, number>();

export function audioBufferPeak(buf: AudioBuffer) {
  const cached = audioPeak.get(buf);
  if (cached !== undefined) return cached;
  let peak = 1e-6;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < data.length; i += 4) peak = Math.max(peak, Math.abs(data[i]));
  }
  audioPeak.set(buf, peak);
  return peak;
}

/** Per-pixel waveform maxima sampled from decoded audio, for zoom levels beyond stored timeline peaks. */
export function waveformLevels(
  channels: ArrayLike<ArrayLike<number>>,
  sampleRate: number,
  inT: number,
  duration: number,
  width: number,
  peak: number,
): number[] {
  const n = Math.max(1, Math.floor(width));
  const length = channels[0]?.length ?? 0;
  const out = new Array<number>(n);
  for (let x = 0; x < n; x++) {
    const a = Math.max(0, Math.min(length, Math.floor((inT + (x / n) * duration) * sampleRate)));
    const b = Math.max(a, Math.min(length, Math.ceil((inT + ((x + 1) / n) * duration) * sampleRate)));
    const stride = Math.max(1, Math.ceil((b - a) / 512));
    let value = 0;
    for (let i = a; i < b; i += stride) {
      for (let ch = 0; ch < channels.length; ch++) value = Math.max(value, Math.abs(channels[ch][i] ?? 0));
    }
    out[x] = Math.min(1, value / peak);
  }
  return out;
}

export function computePeaks(buf: AudioBuffer): number[] {
  const n = Math.ceil(buf.duration * PEAKS_PER_SEC);
  const step = buf.sampleRate / PEAKS_PER_SEC;
  const chans = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  const out = new Array<number>(n);
  let max = 1e-6;
  for (let i = 0; i < n; i++) {
    let m = 0;
    const a = Math.floor(i * step), b = Math.min(buf.length, Math.floor((i + 1) * step));
    for (const ch of chans) for (let j = a; j < b; j += 4) m = Math.max(m, Math.abs(ch[j]));
    out[i] = m;
    max = Math.max(max, m);
  }
  return out.map((v) => Math.round((v / max) * 1000) / 1000);
}

export function fadeGain(a: AudioClip, local: number) {
  let g = 1;
  if (a.fadeIn > 0) g = Math.min(g, local / a.fadeIn);
  if (a.fadeOut > 0) g = Math.min(g, (a.duration - local) / a.fadeOut);
  return Math.min(1, Math.max(0, g));
}

/** Output envelope at a clip-local time. Channel gains apply to stereo output lanes. */
export function audioWaveformGain(a: AudioClip, local: number): { volume: number; left: number; right: number } {
  const value = (ch: 'volume' | 'volL' | 'volR', base: number) =>
    Math.max(0, a.keys?.[ch]?.length ? evalKeys(a.keys[ch]!, local) : base);
  return {
    volume: a.muted ? 0 : value('volume', a.volume) * fadeGain(a, local),
    left: value('volL', a.volL ?? 1),
    right: value('volR', a.volR ?? 1),
  };
}

// ───────────── 要播放的聲音（預覽與匯出共用）─────────────

/** 一段要播放的聲音：時間軸 start 起播放素材 in 秒處，長 duration（時間軸秒），速率 rate */
export interface AudioPlanItem {
  url: string;
  start: number;
  duration: number;
  in: number;
  rate: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  /** 變速時保持音調 */
  keepPitch: boolean;
  pan?: number;
  volL?: number;
  volR?: number;
  channels?: AudioClip['channels'];
  pitch?: number;
  regions?: AudioClip['regions'];
  keys?: AudioClip['keys'];
  fx?: AudioFx[];
  bpm?: number;
  remap?: { clip: Clip; media: Media; modules: Map<string, Module>; localOffset: number };
}

type PlanInput = { audios: AudioClip[]; clips: Clip[]; media: Media[]; tracks: Tracks };

/** 影片片段的聲音照畫面的時間對應播放（倒播、速度曲線、跟拍變速）：音調、音符編輯不作用（音 MAD 拉長音符的曲線不算） */
export function followsPictureTiming(c: Clip, modules: Map<string, Module>): boolean {
  if (!c.audio) return false;
  if (c.remap.moduleId === 'remap-curve' && c.audio.regions?.some((r) => r.stretch && Math.abs(r.stretch - 1) > 1e-6)) return false;
  return plainSpeed(c, modules) === null;
}

export function audioPlan(s: PlanInput, modules: Map<string, Module>): AudioPlanItem[] {
  const media = new Map(s.media.map((m) => [m.id, m]));
  const out: AudioPlanItem[] = [];
  // 自動剪輯那一塊裡的聲音：換成主時間軸時間一起混
  const embedded = s.clips.flatMap((c): NestedAudio[] => {
    const a = clipAudioInput(c);
    if (!a) return [];
    if (followsPictureTiming(c, modules)) return [{ ...a, rate: 1, remapOrigin: { clip: c, localOffset: 0 } }];
    const speed = c.remap.moduleId === 'remap-curve' ? a.rate : plainSpeed(c, modules);
    return [{ ...a, rate: speed ?? 1 }];
  });
  for (const a of [...withNestedAudios(s), ...embedded]) {
    const m = media.get(a.mediaId);
    if (!m || m.missing || audioMuted(s, a) || (a.volume <= 0 && !a.keys?.volume?.length)) continue;
    const origin = a.remapOrigin;
    const remap = origin && followsPictureTiming(origin.clip, modules) ? { ...origin, media: m, modules } : undefined;
    out.push({ url: m.url, start: a.start, duration: a.duration, in: a.in, rate: remap ? 1 : a.rate ?? 1, volume: a.volume,
      fadeIn: a.fadeIn, fadeOut: a.fadeOut, keepPitch: a.keepPitch !== false, pan: a.pan, volL: a.volL, volR: a.volR,
      channels: a.channels, pitch: a.pitch, regions: remap ? undefined : a.regions, keys: a.keys, fx: a.fx, bpm: mediaBeats(m)?.bpm, remap });
  }
  return out;
}

// ───────────── 保持音調的變速：只處理片段用到的那段，結果快取 ─────────────

const stretched = new Map<string, Promise<AudioBuffer | null>>();
const remapKey = (p: AudioPlanItem) => {
  const r = p.remap!;
  return JSON.stringify([p.url, r.media.duration, p.duration, r.localOffset, r.clip.in, r.clip.duration,
    r.clip.rate, r.clip.remap, r.modules.get(r.clip.remap.moduleId)?.code]);
};

/** Tape-style resampling at the same clip-local times used to render the picture. */
export function remapAudioSamples(channels: readonly Float32Array[], sampleRate: number, duration: number, sourceAt: (local: number) => number): Float32Array<ArrayBuffer>[] {
  const length = Math.max(1, Math.ceil(duration * sampleRate));
  return channels.map((input) => {
    const output = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const at = sourceAt(i / sampleRate) * sampleRate;
      const lo = Math.floor(at), fraction = at - lo;
      if (lo >= 0 && lo < input.length) output[i] = input[lo] * (1 - fraction) + (input[lo + 1] ?? 0) * fraction;
    }
    return output;
  });
}

/**
 * 倒放 / 速度曲線 / 跟拍變速：照畫面的時間對應（clipSource）做出片段內時間的一段聲音（從片段開頭算）。
 * 保持音調 = WSOLA 跟著對應走；不保持 = 像錄音帶一樣直接重新取樣。
 */
function mappedBuffer(p: AudioPlanItem): Promise<AudioBuffer | null> {
  return getAudioBuffer(p.url).then((src) => {
    if (!src) return null;
    const r = p.remap!, sr = src.sampleRate;
    const sourceAt = (local: number) => clipSource(r.clip, r.localOffset + local, r.media, r.modules).src;
    // 只拿片段用到的那段素材（長影片整段做 WSOLA 太慢）
    const probe = Array.from({ length: 257 }, (_, i) => sourceAt((i / 256) * p.duration));
    const a = Math.max(0, Math.floor((Math.min(...probe) - 0.1) * sr));
    const b = Math.min(src.length, Math.ceil((Math.max(...probe) + 0.1) * sr));
    if (b <= a) return null;
    const chans = Array.from({ length: src.numberOfChannels }, (_, i) => src.getChannelData(i).subarray(a, b));
    const local = (t: number) => sourceAt(t) - a / sr;
    const out = p.keepPitch
      ? timeStretchMapped(chans, Math.max(1, Math.ceil(p.duration * sr)), (i) => local(i / sr) * sr)
      : remapAudioSamples(chans, sr, p.duration, local);
    const buf = new AudioBuffer({ length: out[0].length, numberOfChannels: out.length, sampleRate: src.sampleRate });
    out.forEach((data, i) => buf.copyToChannel(data, i));
    return buf;
  });
}
const needsStretch = (p: AudioPlanItem) => !p.remap && p.keepPitch && Math.abs(p.rate - 1) > 1e-3;
const needsPitch = (p: AudioPlanItem) => !!p.pitch || !!p.regions?.some((r) => !!r.pitch);
const needsRegionStretch = (p: AudioPlanItem) => !!p.regions?.some((r) => Math.abs((r.stretch ?? 1) - 1) > 1e-3);
const timeFx = (p: AudioPlanItem) => p.fx?.filter((f) => f.enabled !== false && (f.type === 'tapeStop' || f.type === 'stutter')) ?? [];
const needsProcess = (p: AudioPlanItem) => !!p.remap || needsStretch(p) || needsPitch(p) || needsRegionStretch(p) || !!timeFx(p).length;
const stretchKey = (p: AudioPlanItem) => `${p.remap ? remapKey(p) : `${p.url}|${p.in.toFixed(4)}|${audioSourceEnd(p).toFixed(4)}`}|${p.rate.toFixed(5)}|${p.keepPitch}|${p.pitch ?? 0}|${JSON.stringify(p.regions ?? [])}|${JSON.stringify(timeFx(p))}|${p.bpm ?? 120}`;
export type PitchAnalysis = { f0: Float32Array; hop: number; marks: PitchMark[]; notes: Note[]; sr: number };
const markCache = new Map<string, Promise<PitchAnalysis | null>>();
export const usePitchAnalysis = create<{ version: number }>(() => ({ version: 0 }));
let pitchWorker: Worker | null = null;
let nextPitchId = 1;
const pitchPending = new Map<number, (value: PitchResponse | null) => void>();
function analyze(mono: Float32Array, sr: number): Promise<PitchResponse | null> {
  pitchWorker ??= new Worker(new URL('./pitchWorker.ts', import.meta.url), { type: 'module' });
  pitchWorker.onmessage = (event: MessageEvent<PitchResponse>) => {
    const done = pitchPending.get(event.data.id);
    pitchPending.delete(event.data.id);
    done?.(event.data);
  };
  pitchWorker.onerror = () => {
    for (const done of pitchPending.values()) done(null);
    pitchPending.clear();
    pitchWorker?.terminate();
    pitchWorker = null;
  };
  const id = nextPitchId++;
  return new Promise((resolve) => {
    pitchPending.set(id, resolve);
    pitchWorker!.postMessage({ id, mono, sr }, [mono.buffer]);
  });
}

/** 分析指定素材範圍；相同的毫秒範圍由波形與播放共用。 */
export function pitchAnalysis(url: string, a: number, b: number): Promise<PitchAnalysis | null> {
  const key = `${url}|${Math.round(a * 1000)}|${Math.round(b * 1000)}`;
  let job = markCache.get(key);
  if (!job) {
    job = getAudioBuffer(url).then(async (src) => {
      if (!src) return null;
      const first = Math.max(0, Math.floor(a * src.sampleRate));
      const last = Math.min(src.length, Math.ceil(b * src.sampleRate));
      if (last <= first) return null;
      const mono = mixToMono(src, first, last);
      const result = await analyze(mono, src.sampleRate);
      return result ? { f0: result.f0, hop: result.hop, marks: result.marks, notes: result.notes, sr: src.sampleRate } : null;
    }).catch(() => null).then((result) => {
      usePitchAnalysis.setState((s) => ({ version: s.version + 1 }));
      return result;
    });
    markCache.set(key, job);
    if (markCache.size > 32) markCache.delete(markCache.keys().next().value!);
  }
  return job;
}

/** 有音符拉長時：按音符邊界切段，各段分別變調 / 拉長，接縫用交叉淡化接起來 */
function renderAudioRegions(chans: Float32Array[], sr: number, marks: PitchMark[], p: AudioPlanItem): Float32Array[] {
  const sourceLength = chans[0].length;
  const cuts = new Set([0, sourceLength]);
  for (const r of p.regions ?? []) {
    cuts.add(Math.max(0, Math.min(sourceLength, Math.round((r.a - p.in) * sr))));
    cuts.add(Math.max(0, Math.min(sourceLength, Math.round((r.b - p.in) * sr))));
  }
  const edges = [...cuts].sort((a, b) => a - b);
  const segs: { a: number; b: number; factor: number; semitones: number; length: number }[] = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const a = edges[i], b = edges[i + 1];
    if (b <= a) continue;
    const center = p.in + (a + b) / (2 * sr);
    const region = p.regions?.find((r) => center >= r.a && center < r.b);
    const factor = Math.max(0.1, Math.min(8, region?.stretch ?? 1)) / (p.keepPitch ? p.rate : 1);
    segs.push({ a, b, factor, semitones: (p.pitch ?? 0) + (region?.pitch ?? 0), length: Math.max(1, Math.round((b - a) * factor)) });
  }
  // 每個接縫前後各 half 個取樣做交叉淡化（太短的段落縮短淡化長度）
  const half = Math.round(sr * 0.005);
  const fadeAt = segs.map((s, i) => (i ? Math.min(half, Math.floor(segs[i - 1].length / 2), Math.floor(s.length / 2)) : 0));
  const take = (data: Float32Array, from: number, to: number) => {
    const piece = new Float32Array(Math.max(0, to - from));
    const lo = Math.max(0, from), hi = Math.min(data.length, to);
    if (hi > lo) piece.set(data.subarray(lo, hi), lo - from);
    return piece;
  };
  const target = Math.max(1, Math.round(p.duration * (p.keepPitch ? 1 : p.rate) * sr));
  const out = chans.map(() => new Float32Array(target));
  let pos = 0;
  segs.forEach((s, i) => {
    const head = fadeAt[i], tail = fadeAt[i + 1] ?? 0;
    let piece: Float32Array[];
    if (Math.abs(s.factor - 1) < 1e-3 && Math.abs(s.semitones) < 1e-3) {
      piece = chans.map((ch) => take(ch, s.a - head, s.b + tail));
    } else {
      // 前後多算一段，讓 PSOLA / WSOLA 的開頭結尾不落在接縫上，也留出淡化用的部分
      const pad = Math.round(sr * 0.03 + (half + 2) / s.factor);
      const extA = Math.max(0, s.a - pad), extB = Math.min(sourceLength, s.b + pad);
      const part = chans.map((ch) => ch.subarray(extA, extB));
      const localMarks = marks.filter((m) => m.at >= extA && m.at < extB).map((m) => ({ ...m, at: m.at - extA }));
      const rendered = Math.abs(s.semitones) < 1e-3 || !localMarks.length
        ? timeStretch(part, 1 / s.factor)
        : psola(part, sr, localMarks, { stretch: s.factor, beta: () => 2 ** (s.semitones / 12), preserveUnvoiced: !p.pitch });
      const skip = Math.round((s.a - extA) * s.factor);
      piece = rendered.map((ch) => take(ch, skip - head, skip + s.length + tail));
    }
    // 開頭 2×head 淡入、結尾 2×tail 淡出（sin² + cos² = 1，跟前一段疊起來音量不變）
    const n = piece[0].length, start = pos - head;
    for (let ch = 0; ch < out.length; ch++) {
      const src = piece[ch], dst = out[ch];
      for (let k = 0; k < n; k++) {
        const at = start + k;
        if (at < 0 || at >= target) continue;
        let g = 1;
        if (k < 2 * head) g = Math.sin((Math.PI / 2) * (k + 0.5) / (2 * head)) ** 2;
        else if (k >= n - 2 * tail) g = Math.cos((Math.PI / 2) * (k - (n - 2 * tail) + 0.5) / (2 * tail)) ** 2;
        dst[at] += src[k] * g;
      }
    }
    pos += s.length;
  });
  return out;
}
/** 已經處理好的聲音（拖播放頭時不能等，處理好的才用） */
const processedReady = new Map<string, AudioBuffer>();

/**
 * 取得要播放的音訊：一般情況直接用解碼好的素材；保持音調的變速片段 → 先做成「已經變速、音調不變」的那一段，
 * 之後以 1× 播放（回傳改寫過的 in / rate）。
 */
function sourceFor(p: AudioPlanItem): Promise<{ buf: AudioBuffer; p: AudioPlanItem } | null> {
  if (!needsProcess(p)) return getAudioBuffer(p.url).then((buf) => (buf ? { buf, p } : null));
  const key = stretchKey(p);
  let job = stretched.get(key);
  if (!job) {
    job = timeFx(p).length ? sourceFor({ ...p, fx: p.fx?.filter((f) => f.type !== 'tapeStop' && f.type !== 'stutter') }).then((result) => {
      if (!result) return null;
      const { buf, p: base } = result, sr = buf.sampleRate;
      const out = new AudioBuffer({ length: Math.max(1, Math.ceil(p.duration * sr)), numberOfChannels: buf.numberOfChannels, sampleRate: sr });
      const fx = timeFx(p), pos = new Float64Array(out.length);
      for (let i = 0; i < pos.length; i++) pos[i] = (base.in + audioFxSourceTime(i / sr, fx, p.duration, p.start, p.bpm) * base.rate) * sr;
      for (let ch = 0; ch < out.numberOfChannels; ch++) {
        const src = buf.getChannelData(ch), dst = out.getChannelData(ch);
        for (let i = 0; i < dst.length; i++) {
          const at = pos[i], lo = Math.floor(at), frac = at - lo;
          dst[i] = (src[lo] ?? 0) * (1 - frac) + (src[lo + 1] ?? 0) * frac;
        }
      }
      processedReady.set(key, out);
      return out;
    }) : p.remap ? mappedBuffer(p).then((buf) => { if (buf && stretched.has(key)) processedReady.set(key, buf); return buf; }) : getAudioBuffer(p.url).then(async (src) => {
      if (!src) return null;
      const a = Math.max(0, Math.floor(p.in * src.sampleRate));
      const b = Math.min(src.length, Math.ceil(audioSourceEnd(p) * src.sampleRate));
      if (b <= a) return null;
      const chans = Array.from({ length: src.numberOfChannels }, (_, i) => src.getChannelData(i).subarray(a, b));
      let out: Float32Array[];
      if (needsPitch(p) || needsRegionStretch(p)) {
        const analysis = await pitchAnalysis(p.url, p.in, audioSourceEnd(p));
        // 分析失敗（Worker 出錯）：不變調，至少還有聲音
        if (!analysis) out = needsRegionStretch(p) ? renderAudioRegions(chans, src.sampleRate, [], { ...p, pitch: 0, regions: p.regions?.map((r) => ({ ...r, pitch: 0 })) })
          : needsStretch(p) ? timeStretch(chans, p.rate) : chans.map((c) => c.slice());
        else {
        if (needsRegionStretch(p)) {
          out = renderAudioRegions(chans, src.sampleRate, analysis.marks, p);
        } else {
        // 保持音調：輸出長度 = 片段長度（素材長 / 速率）；不保持：輸出照素材時間，播放時再用 rate 變速
        const stretch = p.keepPitch ? 1 / p.rate : 1;
        const betaAt = (sourceTime: number) => {
          const region = p.regions?.find((r) => sourceTime >= r.a && sourceTime < r.b);
          const edge = region ? Math.min(1, (sourceTime - region.a) / 0.015, (region.b - sourceTime) / 0.015) : 0;
          const semitones = (p.pitch ?? 0) + (region?.pitch ?? 0) * Math.max(0, edge);
          return 2 ** (semitones / 12);
        };
        const sr = src.sampleRate;
        if (stretch === 1 && !p.pitch) {
          // 只有部分音符變調、長度不變：只處理那些音符，其他地方保持原音
          const spans = (p.regions ?? []).filter((r) => r.pitch).map((r) => ({ a: (r.a - p.in) * sr, b: (r.b - p.in) * sr }));
          out = psolaPatch(chans, sr, analysis.marks, spans, (t) => betaAt(p.in + t), undefined, true);
        } else {
          // 子音、氣音：只改音符時保留原音；整段變調（可能是音樂）時跟著變
          out = psola(chans, sr, analysis.marks, { stretch, beta: (tOut) => betaAt(p.in + (p.keepPitch ? tOut * p.rate : tOut)), preserveUnvoiced: !p.pitch });
        }
        }
        }
      } else out = timeStretch(chans, p.rate);
      const buf = new AudioBuffer({ length: out[0].length, numberOfChannels: out.length, sampleRate: src.sampleRate });
      out.forEach((d, i) => buf.copyToChannel(new Float32Array(d), i));
      if (stretched.has(key)) processedReady.set(key, buf);
      return buf;
    });
    stretched.set(key, job);
    // 快取別無限長大（拖速度滑桿時會產生很多版本）
    if (stretched.size > 48) {
      const old = stretched.keys().next().value!;
      stretched.delete(old);
      processedReady.delete(old);
    }
  }
  return job.then((buf) => (buf ? { buf, p: { ...p, in: 0, rate: timeFx(p).length || p.keepPitch ? 1 : p.rate } } : null));
}

function connectChannels(ctx: BaseAudioContext, src: AudioBufferSourceNode, buf: AudioBuffer, mode: AudioPlanItem['channels']): AudioNode {
  if (!mode || buf.numberOfChannels < 2) return src;
  const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
  src.connect(split);
  if (mode === 'left' || mode === 'right') {
    const ch = mode === 'left' ? 0 : 1;
    split.connect(merge, ch, 0);
    split.connect(merge, ch, 1);
  } else if (mode === 'swap') {
    split.connect(merge, 1, 0);
    split.connect(merge, 0, 1);
  } else {
    const left = ctx.createGain(), right = ctx.createGain();
    left.gain.value = right.gain.value = 0.5;
    split.connect(left, 0); split.connect(right, 1);
    left.connect(merge, 0, 0); right.connect(merge, 0, 0);
    left.connect(merge, 0, 1); right.connect(merge, 0, 1);
  }
  return merge;
}

/**
 * 輸出是不是兩個聲道：立體聲 / 對調（素材本身是立體聲）→ 左右各自的音量；
 * 其他（只用左 / 右、單聲道、單聲道素材）→ 只有一個聲道的內容，用平衡
 */
export const twoChannelOut = (channels: AudioClip['channels'], srcChannels: number) => srcChannels > 1 && (!channels || channels === 'swap');

/** 參數怎麼排：播放 = 從 local0 起一整段曲線；拖播放頭的小片段 = 那一個時間點的值 */
type Sched = { local0: number; when: number; dur: number } | { local: number };
function setParam(param: AudioParam, keys: Keyframe[] | undefined, base: number, lim: (v: number) => number, s: Sched) {
  if (!keys?.length) return void (param.value = lim(base));
  if ('local' in s) return void (param.value = lim(evalKeys(keys, s.local)));
  param.setValueCurveAtTime(curve(s.local0, s.dur, (local) => lim(evalKeys(keys, local))), s.when, s.dur);
}

/** 聲道之後、輸出之前：兩個聲道 → 左右音量；一個聲道 → 平衡 */
function sideStage(ctx: BaseAudioContext, input: AudioNode, buf: AudioBuffer, p: AudioPlanItem, s: Sched): AudioNode {
  if (!twoChannelOut(p.channels, buf.numberOfChannels)) {
    const pan = ctx.createStereoPanner();
    setParam(pan.pan, p.keys?.pan, p.pan ?? 0, (v) => Math.max(-1, Math.min(1, v)), s);
    input.connect(pan);
    return pan;
  }
  if ((p.volL ?? 1) === 1 && (p.volR ?? 1) === 1 && !p.keys?.volL?.length && !p.keys?.volR?.length) return input;
  const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
  const gl = ctx.createGain(), gr = ctx.createGain();
  const lim = (v: number) => Math.max(0, Math.min(2, v));
  setParam(gl.gain, p.keys?.volL, p.volL ?? 1, lim, s);
  setParam(gr.gain, p.keys?.volR, p.volR ?? 1, lim, s);
  input.connect(split);
  split.connect(gl, 0).connect(merge, 0, 0);
  split.connect(gr, 1).connect(merge, 0, 1);
  return merge;
}

function effectStage(ctx: BaseAudioContext, input: AudioNode, p: AudioPlanItem, s: Sched): AudioNode {
  let stage = input;
  const active = (fx: AudioFx, local: number) => fxWindow(fx.timing, local, p.duration, p.start) ? 1 : 0;
  const value = (fx: AudioFx, name: string) => fx.params[name] ?? 0;
  const automate = (param: AudioParam, fx: AudioFx, name: string, range: [number, number], fallback: number) =>
    setParam(param, fx.keys?.[name], fx.params[name] ?? fallback, (v) => Math.max(range[0], Math.min(range[1], v)), s);
  /** 依時間設定 AudioParam：拖播放頭時是定值，播放時是曲線 */
  const drive = (param: AudioParam, fn: (local: number) => number) => {
    if ('local' in s) param.value = fn(s.local);
    else param.setValueCurveAtTime(curve(s.local0, s.dur, fn), s.when, s.dur);
  };
  for (const fx of p.fx ?? []) {
    if (fx.enabled === false || fx.type === 'duck' || fx.type === 'tapeStop' || fx.type === 'stutter') continue;
    // 回聲 / 殘響：作用範圍控制「送進去的聲音」，範圍結束後尾音照樣響完；濾波類直接切換乾 / 濕
    const tail = fx.type === 'echo' || fx.type === 'reverb';
    const send = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain(), sum = ctx.createGain();
    stage.connect(dry).connect(sum);
    stage.connect(send);
    let processed: AudioNode = send;
    if (fx.type === 'lowpass' || fx.type === 'highpass') {
      const filter = ctx.createBiquadFilter();
      filter.type = fx.type;
      automate(filter.frequency, fx, 'frequency', [20, 20000], fx.type === 'lowpass' ? 1200 : 200);
      automate(filter.Q, fx, 'resonance', [0.1, 20], 0.7);
      processed.connect(filter); processed = filter;
    } else if (fx.type === 'eq') {
      const bands: [BiquadFilterType, number, string][] = [['lowshelf', 200, 'low'], ['peaking', 1000, 'mid'], ['highshelf', 5000, 'high']];
      for (const [type, freq, name] of bands) {
        const band = ctx.createBiquadFilter(); band.type = type; band.frequency.value = freq;
        automate(band.gain, fx, name, [-24, 24], 0);
        processed.connect(band); processed = band;
      }
    } else if (fx.type === 'echo') {
      const delay = ctx.createDelay(2.1), feedback = ctx.createGain();
      automate(delay.delayTime, fx, 'time', [0.05, 2], 0.5);
      automate(feedback.gain, fx, 'feedback', [0, 0.85], 0.4);
      processed.connect(delay); delay.connect(feedback).connect(delay); processed = delay;
    } else if (fx.type === 'reverb') {
      const convolver = ctx.createConvolver();
      convolver.buffer = reverbImpulse(ctx, Math.max(0.1, Math.min(5, value(fx, 'length') || 1.5)));
      processed.connect(convolver); processed = convolver;
    }
    processed.connect(wet).connect(sum);
    const mix = (local: number) => tail ? Math.max(0, Math.min(1, fx.keys?.mix?.length ? evalKeys(fx.keys.mix, local) : value(fx, 'mix'))) : 1;
    if (!fx.timing && !fx.keys?.mix?.length) {
      dry.gain.value = 1 - mix(0); wet.gain.value = mix(0);
    } else if (tail) {
      drive(send.gain, (local) => active(fx, local));
      drive(wet.gain, mix);
      drive(dry.gain, (local) => 1 - mix(local) * active(fx, local));
    } else {
      drive(wet.gain, (local) => active(fx, local));
      drive(dry.gain, (local) => 1 - active(fx, local));
    }
    stage = sum;
  }
  return stage;
}

/** 殘響用的合成脈衝響應（固定種子的雜訊 × 衰減），同一個長度只算一次 */
const impulses = new WeakMap<BaseAudioContext, Map<number, AudioBuffer>>();
function reverbImpulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  let byLen = impulses.get(ctx);
  if (!byLen) impulses.set(ctx, byLen = new Map());
  const key = Math.round(seconds * 100);
  let buf = byLen.get(key);
  if (buf) return buf;
  buf = ctx.createBuffer(2, Math.ceil(seconds * ctx.sampleRate), ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const noise = Math.sin(i * 12.9898 + ch * 78.233) * 43758.5453;
      data[i] = ((noise - Math.floor(noise)) * 2 - 1) * (1 - i / data.length) ** 2;
    }
  }
  byLen.set(key, buf);
  return buf;
}

function curve(from: number, duration: number, fn: (local: number) => number): Float32Array {
  const n = Math.max(2, Math.ceil(duration / 0.01) + 1);
  const values = new Float32Array(n);
  for (let i = 0; i < n; i++) values[i] = fn(from + duration * i / (n - 1));
  return values;
}

/**
 * 把一段聲音排進 AudioContext。
 * c0 = 時間軸 t0 對應的 context 時間；已經過去的部分會從中間開始播。
 */
function schedule(ctx: BaseAudioContext, dest: AudioNode, buf: AudioBuffer, p: AudioPlanItem, t0: number, c0: number) {
  const now = 'currentTime' in ctx ? ctx.currentTime : 0;
  const end = p.start + p.duration;
  if (end <= t0) return null;
  let when = c0 + (p.start - t0);
  let offset = p.in;
  let dur = p.duration;
  const skip = Math.max(0, Math.max(now, c0) - when); // 已經錯過的時間軸秒數
  if (skip >= dur) return null;
  when += skip;
  offset += skip * p.rate;
  dur -= skip;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = p.rate;
  const g = ctx.createGain();
  // 音量 / 淡入淡出：時間軸時間 T → context 時間 c0 + (T - t0)
  const at = (T: number) => c0 + (T - t0);
  const gain = (local: number) => {
    let k = 1;
    if (p.fadeIn > 0) k = Math.min(k, local / p.fadeIn);
    if (p.fadeOut > 0) k = Math.min(k, (p.duration - local) / p.fadeOut);
    return p.volume * Math.min(1, Math.max(0, k));
  };
  const local0 = when - c0 + t0 - p.start;
  if (p.keys?.volume?.length) {
    const fade = (local: number) => {
      let k = 1;
      if (p.fadeIn > 0) k = Math.min(k, local / p.fadeIn);
      if (p.fadeOut > 0) k = Math.min(k, (p.duration - local) / p.fadeOut);
      return Math.max(0, Math.min(1, k));
    };
    g.gain.setValueCurveAtTime(curve(local0, dur, (local) => Math.max(0, evalKeys(p.keys!.volume!, local)) * fade(local)), when, dur);
  } else {
    g.gain.setValueAtTime(gain(local0), when);
    if (p.fadeIn > 0 && local0 < p.fadeIn) g.gain.linearRampToValueAtTime(p.volume, at(p.start + p.fadeIn));
    if (p.fadeOut > 0) {
      const fs = Math.max(local0, p.duration - p.fadeOut);
      g.gain.setValueAtTime(gain(fs), at(p.start + fs));
      g.gain.linearRampToValueAtTime(0, at(end));
    }
  }
  connectChannels(ctx, src, buf, p.channels).connect(g);
  const out = effectStage(ctx, sideStage(ctx, g, buf, p, { local0, when, dur }), p, { local0, when, dur });
  out.connect(dest);
  src.start(when, offset, dur * p.rate);
  return { src, out };
}

// ───────────── 預覽播放（Web Audio：用 AudioContext 的時鐘排程，不會因為 <audio> 元素對時而卡頓）─────────────

let actx: AudioContext | null = null;
/** 正在播放 / 排程中的聲音：key = 這段聲音的所有參數；內容改了只換掉變動的那幾段，其他繼續播（不會卡頓） */
/** out = 特效鏈的出口（回聲 / 殘響尾音在片段結束後還會響，停止時要一起斷開） */
type LiveItem = { node: AudioBufferSourceNode | null; out?: AudioNode; dead: boolean };
let live = new Map<string, LiveItem>();
/** 目前排程對應的時間軸起點與 context 時間 */
let anchor: { t0: number; c0: number } | null = null;
let lastInput: unknown[] = [];
/** 上一次看到的時間軸時間與畫面時鐘（偵測跳動用） */
let tick: { t: number; perf: number } | null = null;
let modMap: { src: Module[] | null; map: Map<string, Module> } = { src: null, map: new Map() };
let prepTimer: ReturnType<typeof setTimeout> | undefined;

const planKey = (p: AudioPlanItem) =>
  `${p.url}|${p.start}|${p.duration}|${p.in}|${p.rate}|${p.volume}|${p.fadeIn}|${p.fadeOut}|${p.keepPitch}|${p.pan ?? 0}|${p.volL ?? 1}|${p.volR ?? 1}|${p.channels ?? ''}|${p.pitch ?? 0}|${JSON.stringify(p.regions ?? [])}|${JSON.stringify(p.keys ?? {})}|${JSON.stringify(p.fx ?? [])}|${p.bpm ?? 120}`;

/** 拖曳編輯中（例如拉音符長度）：不重算聲音，先繼續播上一個結果，放開再更新 */
let holding = false;
const held = new Set<LiveItem>();
export function holdAudioProcessing(on: boolean) {
  holding = on;
  if (on) return;
  for (const [k, it] of live) if (held.has(it)) { killItem(it); live.delete(k); }
  held.clear();
  lastInput = []; // 下一格當作內容有變，重新排程 / 預先處理
}

function killItem(it: LiveItem) {
  it.dead = true;
  if (!it.node) return;
  try { it.node.stop(); } catch { /* 還沒開始 */ }
  it.node.disconnect();
  it.out?.disconnect();
}

// ───────────── 預覽音量：只影響播放 / 拖播放頭時聽到的聲音，匯出不受影響 ─────────────

export const useMonitor = create<{ volume: number; muted: boolean }>(() => ({ volume: 1, muted: false }));
/** 實際的預覽音量（0~1） */
export const monitorLevel = () => {
  const m = useMonitor.getState();
  return m.muted ? 0 : m.volume;
};
let monitor: { ctx: AudioContext; gain: GainNode } | null = null;
function monitorOut(ctx: AudioContext): AudioNode {
  if (monitor?.ctx !== ctx) {
    const gain = ctx.createGain();
    gain.gain.value = monitorLevel();
    gain.connect(ctx.destination);
    monitor = { ctx, gain };
  }
  return monitor.gain;
}
useMonitor.subscribe(() => {
  if (monitor) monitor.gain.gain.setTargetAtTime(monitorLevel(), monitor.ctx.currentTime, 0.015);
});

function stopLive() {
  for (const it of live.values()) killItem(it);
  live = new Map();
  anchor = null;
  tick = null;
}

/** 把計畫裡還沒在播的聲音排進去、已經不在計畫裡的停掉（相同的不動） */
function reconcile(ctx: AudioContext, plan: AudioPlanItem[]) {
  const { t0, c0 } = anchor!;
  const next = new Map<string, LiveItem>();
  const tNow = t0 + (ctx.currentTime - c0); // 現在的時間軸時間
  for (const p of plan) {
    const key = planKey(p);
    if (next.has(key)) continue;
    const old = live.get(key);
    if (old) {
      next.set(key, old);
      continue;
    }
    if (p.start + p.duration <= tNow) continue;
    if (holding && needsProcess(p) && !stretched.has(stretchKey(p))) {
      const prefix = `${p.url}|${p.start}|`;
      const prev = [...live].find(([k]) => k.startsWith(prefix))?.[1];
      if (prev) { next.set(key, prev); held.add(prev); }
      continue;
    }
    const it: LiveItem = { node: null, dead: false };
    next.set(key, it);
    void sourceFor(p).then((r) => {
      if (!r || it.dead) return;
      const s = schedule(ctx, monitorOut(ctx), r.buf, r.p, t0, c0);
      if (s) { it.node = s.src; it.out = s.out; }
    });
  }
  const kept = new Set(next.values());
  for (const it of live.values()) if (!kept.has(it)) killItem(it);
  live = next;
}

// ───────────── 拖播放頭時的聲音（scrub）：每次播放頭移動，播一小段（約 80ms）那個位置的聲音 ─────────────

const GRAIN = 0.08;
/** 已經解碼好的素材（scrub 不能等解碼，還沒好就先跳過） */
const ready = new Map<string, AudioBuffer>();
let grains: AudioBufferSourceNode[] = [];
let lastScrub: number | null = null;
let lastGrainAt = 0;
let lastPlan: AudioPlanItem[] = [];
/** 正在拖曳播放頭（按下後真的移動了才算）：只有拖曳時才出聲，單擊跳過去不會爆一聲 */
let scrubbing = false;
export function setScrubbing(on: boolean) {
  scrubbing = on;
}

function scrubGrain(ctx: AudioContext, plan: AudioPlanItem[], t: number) {
  for (const g of grains) {
    try { g.stop(); } catch { /* 已經停了 */ }
  }
  grains = [];
  const now = ctx.currentTime + 0.005;
  for (const p of plan) {
    if (t < p.start || t >= p.start + p.duration) continue;
    const local = t - p.start;
    let buf = ready.get(p.url);
    let offset = p.in + local * p.rate;
    let rate = p.rate;
    // 變調 / 保持音調的變速：用處理好的聲音（還沒好就先處理，這一格先用原本的）
    if (needsProcess(p)) {
      const done = processedReady.get(stretchKey(p));
      if (done) {
        buf = done;
        rate = p.keepPitch ? 1 : p.rate;
        offset = local * rate;
      } else void sourceFor(p);
    }
    if (!buf) {
      void getAudioBuffer(p.url).then((b) => b && ready.set(p.url, b));
      continue;
    }
    if (offset >= buf.duration) continue;
    let k = 1;
    if (p.fadeIn > 0) k = Math.min(k, local / p.fadeIn);
    if (p.fadeOut > 0) k = Math.min(k, (p.duration - local) / p.fadeOut);
    const vol = (p.keys?.volume?.length ? evalKeys(p.keys.volume, local) : p.volume) * Math.min(1, Math.max(0, k));
    if (vol <= 0) continue;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = Math.min(4, Math.max(0.25, rate));
    // 很短的淡入淡出，避免喀喀聲
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.008);
    g.gain.setValueAtTime(vol, now + GRAIN - 0.015);
    g.gain.linearRampToValueAtTime(0, now + GRAIN);
    connectChannels(ctx, src, buf, p.channels).connect(g);
    effectStage(ctx, sideStage(ctx, g, buf, p, { local }), p, { local }).connect(monitorOut(ctx));
    src.start(now, offset);
    src.stop(now + GRAIN + 0.01);
    src.onended = () => g.disconnect();
    grains.push(src);
  }
}

/** scrub：沒在播放時，播放頭移動就播一小段聲音 */
export function syncAudioPreview(s: PlanInput & { modules: Module[] }, t: number, playing: boolean, scrub = false) {
  if (modMap.src !== s.modules) modMap = { src: s.modules, map: new Map(s.modules.map((m) => [m.id, m])) };
  const input = [s.audios, s.clips, s.media, s.tracks, s.modules];
  const changed = input.some((x, i) => x !== lastInput[i]);
  lastInput = input;
  const plan = changed || !anchor ? audioPlan(s, modMap.map) : null;
  if (plan) lastPlan = plan;
  if (changed) {
    for (const p of plan!) void getAudioBuffer(p.url).then((b) => b && ready.set(p.url, b)); // 先解碼，按下播放 / 拖播放頭時就有聲音
    // 保持音調的變速片段：停止編輯一下子之後才預先處理（拖速度滑桿時不要每一格都算）
    clearTimeout(prepTimer);
    if (!holding) prepTimer = setTimeout(() => {
      for (const p of audioPlan(s, modMap.map)) if (needsProcess(p)) void sourceFor(p);
    }, 400);
  }
  if (!playing) {
    if (anchor) {
      stopLive();
      lastScrub = t; // 剛停下來：不要播一小段
      return;
    }
    if (!scrub || !scrubbing) {
      lastScrub = t;
      return;
    }
    if (t === lastScrub) return;
    // 每 45ms 最多一段；來不及的這一格先不記，下一格用最新的位置補
    const nowMs = performance.now();
    if (lastScrub !== null && nowMs - lastGrainAt < 45) return;
    const first = lastScrub === null;
    lastScrub = t;
    if (first) return; // 剛開啟頁面時的第一個位置不出聲
    lastGrainAt = nowMs;
    actx ??= new AudioContext({ latencyHint: 'interactive' });
    if (actx.state !== 'running') {
      void actx.resume();
      return;
    }
    scrubGrain(actx, lastPlan, t);
    return;
  }
  lastScrub = t;
  actx ??= new AudioContext({ latencyHint: 'interactive' });
  // 還沒開始跑（瀏覽器的自動播放限制、剛建立）：時鐘不會動，等它跑起來再排程，不然會一直重排
  if (actx.state !== 'running') {
    void actx.resume();
    if (anchor) stopLive();
    return;
  }
  // 時間軸跳動（拖播放頭、循環、Home/End）→ 全部重新排程。
  // 用畫面時鐘判斷「跳動」：AudioContext 剛啟動時 currentTime 會停一下，拿它比會誤判
  const now = performance.now();
  const jumped = !tick || Math.abs(t - (tick.t + (now - tick.perf) / 1000)) > 0.25;
  tick = { t, perf: now };
  if (jumped || !anchor) {
    stopLive();
    tick = { t, perf: now };
    anchor = { t0: t, c0: actx.currentTime + 0.02 };
    reconcile(actx, plan ?? audioPlan(s, modMap.map));
    return;
  }
  // 內容改了（拖片段、改音量…）：只換掉有變動的聲音，跟這次編輯無關的繼續播
  if (changed) reconcile(actx, plan!);
}

export function stopAudioPreview() {
  stopLive();
}

// ───────────── 匯出混音 ─────────────

/** 混音：時間軸 start 秒起、長 duration 秒（只輸出循環範圍時 start > 0） */
export async function mixdown(s: PlanInput, modules: Map<string, Module>, duration: number, start = 0): Promise<AudioBuffer | null> {
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(duration * SAMPLE_RATE)), SAMPLE_RATE);
  let any = false;
  for (const p of audioPlan(s, modules)) {
    if (p.start + p.duration <= start || p.start >= start + duration) continue;
    const r = await sourceFor(p);
    if (!r) continue;
    if (schedule(ctx, ctx.destination, r.buf, r.p, start, 0)) any = true;
  }
  return any ? ctx.startRendering() : null;
}

/** Resolve mute from the track carrying this audio input. */
export function audioMuted(s: { tracks: Tracks; clips?: Clip[] }, a: AudioClip) {
  if (a.muted) return true;
  if (s.clips?.some((c) => c.id === a.id && c.audio)) return !!s.tracks.video.find((t) => t.id === a.trackId)?.muted;
  return !!s.tracks.audio.find((t) => t.id === a.trackId)?.muted;
}
