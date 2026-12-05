(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
console.warn = () => {};
import { strict as assert } from 'node:assert';
import { audioPlan, remapAudioSamples } from '../src/engine/audio';
import { timeStretch, timeStretchMapped } from '../src/engine/stretch';
import { clipSource } from '../src/engine/remap';
import { BUILTIN_MODULES } from '../src/modules/builtin';
import { makeClip, type Media } from '../src/store';
import { DEFAULT_TRACKS } from '../src/engine/tracks';

const modules = new Map(BUILTIN_MODULES.map((m) => [m.id, m]));
const media = { id: 'm', name: 'm', kind: 'video', url: 'blob:m', duration: 10, width: 16, height: 9, hasAudio: true } as Media;
const tracks = DEFAULT_TRACKS();
const sound = { volume: 1, fadeIn: 0, fadeOut: 0 };
const clip = (remap: Parameters<typeof makeClip>[0]['remap'], patch = {}) =>
  makeClip({ mediaId: 'm', trackId: tracks.video[0].id, start: 1, duration: 2, in: 3, remap, audio: sound, ...patch });
const plan = (c: ReturnType<typeof clip>) => audioPlan({ audios: [], clips: [c], media: [media], tracks }, modules);

// 倒放：取樣點照 clipSource 的時間對應（素材每個取樣的值 = 它的秒數，方便對照）
{
  const c = clip({ moduleId: 'remap-reverse', params: {} });
  const [p] = plan(c);
  assert.ok(p?.remap, '倒放的片段：聲音照畫面的時間對應');
  assert.equal(p.rate, 1);
  const sr = 100;
  const src = Float32Array.from({ length: 10 * sr }, (_, i) => i / sr);
  const [out] = remapAudioSamples([src], sr, c.duration, (t) => clipSource(c, t, media, modules).src);
  for (const t of [0, 0.5, 1.5]) {
    const want = clipSource(c, t, media, modules).src;
    assert.ok(Math.abs(out[Math.round(t * sr)] - want) < 0.02, `倒放：片段內 ${t}s 取自素材 ${want}s`);
  }
  assert.ok(out[0] > out[150], '倒放：聲音往回走');
}

// 一般變速、沒變速：照原本的路徑（不重新取樣）
{
  assert.equal(plan(clip({ moduleId: 'remap-speed', params: { speed: 2 } }))[0]?.remap, undefined, '一般變速不走時間對應');
  assert.equal(plan(clip({ moduleId: 'remap-none', params: {} }))[0]?.remap, undefined, '沒變速不走時間對應');
}

// 音 MAD 拉長音符（曲線 + regions 拉長）：維持原本的音符處理
{
  const c = clip({ moduleId: 'remap-curve', params: {}, keys: [{ id: 'a', t: 0, v: 0, ease: [0, 0, 1, 1] }, { id: 'b', t: 2, v: 1, ease: [0, 0, 1, 1] }] },
    { audio: { ...sound, regions: [{ id: 'r', a: 3.2, b: 3.6, stretch: 2 }] } });
  const [p] = plan(c);
  assert.equal(p?.remap, undefined, '拉長音符的片段不走時間對應');
  assert.ok(p?.regions?.length, '拉長音符的 regions 保留');
}

// 保持音調：跟著時間對應變速（含倒播），頻率不變
{
  const sr = 8000, hz = 220;
  const sine = Float32Array.from({ length: sr * 2 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / sr));
  const freq = (x: Float32Array) => {
    const mid = x.subarray(Math.floor(x.length * 0.2), Math.floor(x.length * 0.8));
    let n = 0;
    for (let i = 1; i < mid.length; i++) if (mid[i - 1] < 0 && mid[i] >= 0) n++;
    return (n * sr) / mid.length;
  };
  const [fast] = timeStretchMapped([sine], sr / 2, (i) => i * 2);
  assert.ok(Math.abs(freq(fast) - hz) < hz * 0.05, `2× 速度曲線：頻率維持 ${freq(fast).toFixed(1)}Hz`);
  const [back] = timeStretchMapped([sine], sr, (i) => sine.length - 1 - i * 2);
  assert.ok(Math.abs(freq(back) - hz) < hz * 0.05, `倒播 + 保持音調：頻率維持 ${freq(back).toFixed(1)}Hz`);
  const [tape] = remapAudioSamples([sine], sr, 0.5, (t) => t * 2);
  assert.ok(Math.abs(freq(tape) - hz * 2) < hz * 0.1, '不保持音調：2× 音調變高一倍');
  const [plain] = timeStretch([sine], 2);
  assert.equal(plain.length, sr, '固定速度的 timeStretch 長度不變');
}

console.log('PASS remap audio follows the picture time mapping');
