/**
 * 一版自動剪輯 = 自己的一條小時間軸（`useAutoEdit.takes`），主時間軸上的一塊片段（`Clip.nest`）指向它：
 * 片段的 in / duration = 播放那一版的哪一段，就像把那一版輸出成影片再拖進來。
 * 時間換算：那一版的時間 u 在主時間軸上 = block.start + (u - block.in)。
 */
import { clipAudioInput, type AnimItem, type AudioClip, type Clip, type FxItem } from '../store';
import type { AeTake } from './autoEditSettings';
import { audioShiftIn } from './audioFx';
import { newTrack, type Tracks } from './tracks';
import type { Timeline } from './projectDoc';

/** A nested clip keeps its source timeline mapping after being trimmed into a block. */
export type NestedAudio = AudioClip & { remapOrigin?: { clip: Clip; localOffset: number } };

// 這個檔案被混音 / 渲染這些底層模組用到：不直接 import useAutoEdit（會造成循環載入），由 autoEditSettings 註冊
// 放在 globalThis：開發時熱更新會產生新的模組實體，註冊要讓新舊兩邊都看得到同一份
type Reg = { get: () => AeTake[]; set: (takes: AeTake[]) => void };
const g = globalThis as unknown as { __ybeatTakes?: Reg };
const reg: Reg = g.__ybeatTakes ??= { get: () => [], set: () => {} };
export function registerTakes(get: () => AeTake[], set: (takes: AeTake[]) => void) { reg.get = get; reg.set = set; }
export const allTakes = () => reg.get();

export const takeById = (id: string | undefined): AeTake | undefined =>
  id ? reg.get().find((t) => t.id === id) : undefined;

/** 主時間軸上指向這一版的片段（開始時間排序） */
export const blocksOf = (clips: Clip[], take: string): Clip[] =>
  clips.filter((c) => c.nest === take).sort((a, b) => a.start - b.start);

type Items = Omit<Timeline, 'tracks'>;

/** 產生的東西（片段的 track = 第幾層、特效的 track = 第幾層特效、時間軸絕對時間）→ 一版（時間從 at 起算 = 0） */
export function buildTake(id: string, name: string, items: Items, at: number): AeTake {
  // 時間壞掉（NaN / 無限）的東西不放進來：一個壞掉整版的長度就跟著壞
  const ok = <T extends { start: number; duration: number }>(l: T[]) => l.filter((x) => Number.isFinite(x.start) && Number.isFinite(x.duration));
  items = { clips: ok(items.clips), effects: ok(items.effects), audios: ok(items.audios), anims: ok(items.anims) };
  const shift = <T extends { start: number }>(l: T[]) => l.map((x) => ({ ...x, start: x.start - at }));
  const videoIds = [...new Set([...items.clips, ...items.anims].map((c) => c.trackId))];
  // 特效層號可能跳號：照順序對到連續的特效軌，全部放在影片軌上方
  const fxIds = [...new Set(items.effects.map((e) => e.trackId))];
  const audioIds = [...new Set(items.audios.map((a) => a.trackId))];
  const video = videoIds.length ? videoIds.map((id) => ({ id })) : [newTrack()];
  const tracks: Tracks = { video, fx: fxIds.length ? fxIds.map((id) => ({ id, level: video.length })) : [newTrack()], audio: audioIds.length ? audioIds.map((id) => ({ id })) : [newTrack()] };
  const all = [...items.clips, ...items.effects, ...items.audios, ...items.anims];
  const duration = Math.max(0, ...all.map((x) => x.start + x.duration)) - at;
  return { id, name, duration, clips: shift(items.clips), effects: shift(items.effects), audios: shift(items.audios),
    anims: shift(items.anims), tracks };
}

/** 寫回一版（復原紀錄照 useAutoEdit 的） */
export function putTake(take: AeTake) {
  const list = reg.get();
  reg.set(list.some((t) => t.id === take.id) ? list.map((t) => (t.id === take.id ? take : t)) : [...list, take]);
}

export function patchTake(id: string, fn: (t: AeTake) => AeTake) {
  const t = takeById(id);
  if (t) putTake(fn(t));
}

/** 這一塊播放範圍裡的聲音（換成主時間軸時間，範圍外的切掉，套上片段的音量 / 軌道靜音） */
export function nestedAudios(block: Clip, take: AeTake, mutedTrack = false): NestedAudio[] {
  if (mutedTrack) return [];
  const w0 = block.in, w1 = block.in + block.duration, off = block.start - block.in;
  const out: NestedAudio[] = [];
  const inputs: NestedAudio[] = [...take.audios, ...take.clips.flatMap((c) => { const input = clipAudioInput(c); return input ? [{ ...input, remapOrigin: { clip: c, localOffset: 0 } }] : []; })];
  for (const a of inputs) {
    const a0 = Math.max(a.start, w0), a1 = Math.min(a.start + a.duration, w1);
    if (a1 - a0 < 1e-4) continue;
    const cut = a0 - a.start;
    out.push({ ...a, id: `${block.id}:${a.id}`, start: a0 + off, duration: a1 - a0, in: cut > 0 ? audioShiftIn(a, cut) : a.in,
      remapOrigin: a.remapOrigin && { ...a.remapOrigin, localOffset: cut },
      volume: a.volume, fadeIn: cut > 0 ? 0 : a.fadeIn, fadeOut: a.start + a.duration > w1 + 1e-4 ? 0 : a.fadeOut,
      keys: undefined, link: undefined, take: undefined });
  }
  return out;
}

/** 主時間軸的音訊 + 每一塊自動剪輯裡的聲音（混音、節拍、音訊反應用） */
export function withNestedAudios(s: { clips: Clip[]; audios: AudioClip[]; tracks?: Tracks }): NestedAudio[] {
  const blocks = s.clips.filter((c) => c.nest);
  if (!blocks.length) return s.audios;
  const out = [...s.audios];
  for (const b of blocks) {
    const take = takeById(b.nest);
    if (take) out.push(...nestedAudios(b, take, !!s.tracks?.video.find((t) => t.id === b.trackId)?.muted));
  }
  return out;
}

/** 這一版在 t 秒（那一版自己的時間）開始的片段 */
export const takeClipAt = (id: string | undefined, t: number): Clip | undefined =>
  takeById(id)?.clips.find((c) => Math.abs(c.start - t) < 1 / 30);

/** 鎖住 / 解鎖這一版裡的片段、特效（全部都鎖了 = 解鎖；「再一版」保留鎖住的） */
export function toggleTakeLock(id: string, ids: string[]) {
  const take = takeById(id);
  if (!take || !ids.length) return;
  const set = new Set(ids);
  const items = [...take.clips, ...take.effects].filter((x) => set.has(x.id));
  const lock = !items.every((x) => x.locked);
  const apply = <T extends { id: string; locked?: true }>(l: T[]) =>
    l.map((x) => (set.has(x.id) ? (lock ? { ...x, locked: true as const } : (({ locked: _l, ...rest }) => rest as T)(x)) : x));
  putTake({ ...take, clips: apply(take.clips), effects: apply(take.effects) });
}
