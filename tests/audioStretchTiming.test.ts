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
  const base = timelineBeats({ audios: [plain], clips: [], media: [media] }, new Set());
  const warped = timelineBeats({ audios: [{ ...plain, duration: 7, regions: note }], clips: [], media: [media] }, new Set());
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
const setup = () => {
  const audio = makeAudio({ id: 'la', mediaId: 'movie', link: 'pair', track: 0, start: 0, in: 0, duration: 5, rate: 1 });
  const video = makeClip({ id: 'lv', mediaId: 'movie', link: 'pair', track: 0, start: 0, in: 0, duration: 5 });
  useStore.setState({ audios: [audio], clips: [video], anims: [], effects: [], media: [{ id: 'movie', kind: 'video', duration: 10 } as any],
    tracks: { video: [{}], fx: [], audio: [{}] }, linked: new Set(['pair']) } as any);
  useStore.getState().stretchAudioNote('la', 1, 2, 2);
};
const pair = () => {
  const s = useStore.getState();
  return { v: s.clips.find((c) => c.link === 'pair')!, a: s.audios.find((c) => c.link === 'pair')! };
};
/** 每個時間點：影片的素材時間 = 聲音的素材時間 */
const assertSync = (v: Clip, a: AudioClip, msg: string) => {
  assert.ok(near(v.start, a.start) && near(v.duration, a.duration) && near(v.in, a.in), `${msg}：位置不同步 ${JSON.stringify([v.start, v.duration, v.in, a.start, a.duration, a.in])}`);
  for (let i = 0; i <= 20; i++) {
    const local = (v.duration * i) / 20;
    const vs = v.in + evalKeys(v.remap.keys!, local), as = audioSourceTime(a, local);
    assert.ok(near(vs, as, 2e-3), `${msg}：${local.toFixed(2)} 秒畫面 ${vs.toFixed(3)}、聲音 ${as.toFixed(3)}`);
  }
};
{
  setup();
  let { v, a } = pair();
  assert.equal(v.remap.moduleId, 'remap-curve');
  assertSync(v, a, '拉長後');

  // 時間軸拖影片左邊緣：只改影片（in 照線性算），連結的聲音要自己跟上
  const trim = (to: number) => {
    const c = pair().v;
    useStore.getState().patchItems({ 'clip:lv': { start: to, duration: c.start + c.duration - to, in: Math.max(0, c.in + (to - c.start)) } });
  };
  trim(1.5);
  ({ v, a } = pair());
  assert.ok(near(a.in, 1.25), `往內修剪到音符中間：聲音從素材 ${a.in} 開始`);
  assertSync(v, a, '左邊緣往內');
  trim(0.5);
  ({ v, a } = pair());
  assert.ok(near(a.in, 0.5), `往外拉：聲音從素材 ${a.in} 開始`);
  assertSync(v, a, '左邊緣往外');
  trim(0);
  ({ v, a } = pair());
  assertSync(v, a, '拉回原位');

  // 右邊緣往外拉
  useStore.getState().patchItems({ 'clip:lv': { duration: 7 } });
  ({ v, a } = pair());
  assertSync(v, a, '右邊緣往外');
  assert.ok(near(audioSourceEnd(a), 6));

  // Ctrl 拖邊緣整段變速
  useStore.getState().patchItems({ 'clip:lv': stretchPatch('clip', v, v.start, 2) });
  ({ v, a } = pair());
  assert.ok(near(a.rate, 0.5), `變速後聲音速率 ${a.rate}`);
  assertSync(v, a, 'Ctrl 變速');
  console.log('PASS 連結影片修剪 / 延長 / 變速後畫面和聲音同步');
}
{
  setup();
  const before = pair();
  const srcAt = (t: number) => audioSourceTime(before.a, t - before.a.start);
  useSession.setState({ time: 2.5, selection: { type: 'clip', id: 'lv' }, selected: ['clip:lv', 'audio:la'] });
  useStore.getState().split();
  const s = useStore.getState();
  assert.equal(s.clips.length, 2);
  assert.equal(s.audios.length, 2);
  const byStart = <T extends { start: number }>(l: T[]) => [...l].sort((x, y) => x.start - y.start);
  const [v1, v2] = byStart(s.clips), [a1, a2] = byStart(s.audios);
  assertSync(v1, a1, '分割前半');
  assertSync(v2, a2, '分割後半');
  for (const t of [0.5, 1.5, 2.4, 2.6, 3.5, 5.5]) {
    const a = t < a2.start ? a1 : a2;
    assert.ok(near(audioSourceTime(a, t - a.start), srcAt(t)), `分割後 ${t} 秒的聲音位置變了`);
  }
  console.log('PASS 在拉長的音符後面分割：兩半接起來跟分割前一樣');
}
import { seedPeaks } from './mediaCacheFixture';
