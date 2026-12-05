import { useSession } from '../src/sessionStore';
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
console.warn = () => {};
import { strict as assert } from 'node:assert';
import { makeAudio, makeClip, stretchPatch, useStore, type AudioClip, type Clip } from '../src/store';
import { audioLocalTime, audioShiftIn, audioSourceEnd, audioSourceTime } from '../src/engine/audioFx';
import { timelineBeats } from '../src/engine/beats';
import { audioSignal } from '../src/engine/audioReact';
import { evalKeys } from '../src/engine/keyframes';
import { DEFAULT_TRACKS } from '../src/engine/tracks';
import { seedPeaks } from './mediaCacheFixture';

const near = (x: number, y: number, eps = 1e-3) => Math.abs(x - y) < eps;
/** 素材 1~2 秒的音符拉成 2×：時間軸上 1~3 秒，之後全部晚 1 秒 */
const note = [{ id: 'n', a: 1, b: 2, stretch: 2 }];
const expected = (src: number) => (src < 1 ? src : src < 2 ? 1 + (src - 1) * 2 : src + 1);

// ── 節拍點 ──
{
  const peaks = Float32Array.from({ length: 1000 }, (_, i) => (i % 50 === 0 ? 1 : i % 50 < 4 ? 0.5 : 0.05));
  const media: any = { id: 'm', kind: 'audio', duration: 10 };
  seedPeaks('m', peaks);
  const plain: any = { id: 'a', mediaId: 'm', start: 0, duration: 6, in: 0, rate: 1, volume: 1, fadeIn: 0, fadeOut: 0, track: 0 };
  const base = timelineBeats({ audios: [plain], clips: [], media: [media] });
  const warped = timelineBeats({ audios: [{ ...plain, duration: 7, regions: note }], clips: [], media: [media] });
  assert.ok(base.length > 4, '測試素材要偵測得到節拍');
  assert.equal(warped.length, base.length);
  warped.forEach((b, i) => assert.ok(near(b.t, expected(base[i].t)), `第 ${i} 拍：${b.t} ≠ ${expected(base[i].t)}`));
  console.log('PASS 節拍點跟著拉長的音符往後移');

  // ── 音訊反應 ──
  const tracks = { ...DEFAULT_TRACKS, video: [{}], audio: [{}] };
  const sig = (a: any, t: number) => audioSignal({ audios: [a], clips: [], media: new Map([['m', media]]), tracks, linked: new Set() } as any, t);
  const w = { ...plain, duration: 7, regions: note };
  // 時間軸 2.5 秒 = 素材 1.75 秒（兩拍中間，安靜）；不拉長的話會讀到素材 2.5 秒的鼓聲
  assert.ok(near(sig(w, 2.5).level, 0.05), `音量讀錯位置：${sig(w, 2.5).level}`);
  // 時間軸 5 秒 = 素材 4 秒（鼓聲）
  assert.ok(sig(w, 5).level > 0.9);
  // 節拍衰減看經過的時間軸秒數：拉長後 1.5 秒那拍在時間軸 2 秒，2.2 秒時已經過 0.2 秒，跟沒拉長的 1.7 秒一樣
  assert.ok(near(sig(w, 2.2).beat, sig(plain, 1.7).beat, 0.02), `${sig(w, 2.2).beat} vs ${sig(plain, 1.7).beat}`);
  console.log('PASS 音訊反應對得上拉長後的聲音');
}

// ── 右邊緣上限：剛好停在素材結尾 ──
{
  const a = { in: 0.5, duration: 3, rate: 1, regions: note };
  const mediaDur = 5;
  const maxDur = audioLocalTime(a, mediaDur); // Timeline 的 audioMaxEnd - in
  assert.ok(near(maxDur, 5.5));
  assert.ok(near(audioSourceEnd({ ...a, duration: maxDur }), mediaDur));
  const fast = { ...a, rate: 2 };
  assert.ok(near(audioSourceEnd({ ...fast, duration: audioLocalTime(fast, mediaDur) }), mediaDur));
  console.log('PASS 右邊緣最多拉到素材結尾（含速率）');
}

// ── 左邊緣往內修剪 / 往外拉 ──
{
  const a = { in: 0, duration: 6, rate: 1, regions: note };
  const at = (c: typeof a, local: number) => audioSourceTime(c, local);
  for (const cut of [0.5, 1.5, 2.5, 3.5]) {
    const trimmed = { ...a, in: audioShiftIn(a, cut), duration: a.duration - cut };
    assert.ok(near(audioSourceEnd(trimmed), audioSourceEnd(a)), `修剪 ${cut}：結尾不變`);
    for (const t of [0, 0.3, 1, 2]) {
      if (t > trimmed.duration) continue;
      assert.ok(near(at(trimmed, t), at(a, cut + t)), `修剪 ${cut} 後 ${t} 秒：${at(trimmed, t)} ≠ ${at(a, cut + t)}`);
    }
    // 再往外拉回原位：起點回到 0
    assert.ok(near(audioShiftIn(trimmed, -cut), 0), `修剪 ${cut} 再拉回：${audioShiftIn(trimmed, -cut)}`);
  }
  console.log('PASS 左邊緣修剪後從正確的位置開始，拉回去也對');
}

// ── 連結影片：左邊緣、右邊緣、Ctrl 變速、分割 ──
const clip = makeClip({ id: 'video', mediaId: 'movie', start: 0, in: 0, duration: 5,
  audio: { volume: 1, fadeIn: 0, fadeOut: 0 } });
useStore.setState({ clips: [clip], audios: [], anims: [], effects: [], media: [{ id: 'movie', kind: 'video', duration: 10, hasAudio: true } as any],
  tracks: { video: [{ id: 'video-0' }], fx: [], audio: [] } });
useStore.getState().stretchAudioNote(clip.id, 1, 2, 2);
const stretched = useStore.getState().clips[0];
assert.equal(stretched.remap.moduleId, 'remap-curve');
assert.equal(stretched.duration, 6);
for (const t of [0.5, 1.5, 2.5, 4.5]) {
  const source = audioSourceTime({ in: stretched.in, duration: stretched.duration, rate: 1, regions: stretched.audio?.regions }, t);
  assert.ok(near(stretched.in + evalKeys(stretched.remap.keys!, t), source, 2e-3));
}
useSession.setState({ time: 3, selection: { type: 'clip', id: clip.id }, selected: [`clip:${clip.id}`] });
useStore.getState().split();
const halves = [...useStore.getState().clips].sort((a, b) => a.start - b.start);
assert.equal(halves.length, 2);
assert.ok(halves.every((c) => c.audio?.regions?.length === 1));
assert.equal(useStore.getState().audios.length, 0);
console.log('PASS clip audio stretch and split timing');