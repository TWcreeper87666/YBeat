(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { audioLocalTime, audioShiftIn, audioSourceEnd, audioSourceTime, audioStretchDelta, retimeAudioKeys } from '../src/engine/audioFx';
import { AUDIO_EFFECTS, AUDIO_FX_TYPES, audioFxSourceTime, newAudioFx, retimeAudioFx, scaleAudioFx, splitAudioFx } from '../src/engine/audioEffects';
import { newKey } from '../src/engine/keyframes';
import { makeAudio, useStore } from '../src/store';
import { docOf } from '../src/engine/projectDoc';
import { validateProject } from '../src/engine/projectValidate';

assert.deepEqual(AUDIO_FX_TYPES, ['lowpass', 'highpass', 'eq', 'echo', 'reverb', 'tapeStop', 'stutter']);
for (const type of AUDIO_FX_TYPES) {
  const fx = newAudioFx(type, type);
  for (const [name, def] of Object.entries(AUDIO_EFFECTS[type].params)) assert.equal(fx.params[name], def.def);
}
assert.equal(newAudioFx('lp', 'lowpass').keys?.frequency?.[0].v, 300);
const fx = [{ ...newAudioFx('echo', 'echo'), keys: { mix: [newKey(0, 0), newKey(2, 1)] }, timing: { kind: 'hits' as const, hits: [{ t: 1, d: 0.5 }, { t: 3, d: 0.5 }] } }];
const [left, right] = splitAudioFx(fx, 2, () => 'new');
assert.equal(left?.[0].keys?.mix?.at(-1)?.v, 1);
assert.equal(right?.[0].keys?.mix?.[0].t, 0);
assert.equal(right?.[0].timing?.kind, 'hits');
if (right?.[0].timing?.kind === 'hits') assert.equal(right[0].timing.hits[0].t, 1);
const scaled = scaleAudioFx(fx, 2);
assert.equal(scaled?.[0].keys?.mix?.[1].t, 4);
if (scaled?.[0].timing?.kind === 'hits') assert.equal(scaled[0].timing.hits[0].d, 1);
const retimed = retimeAudioFx(fx, 1, 2, 0.5);
assert.equal(retimed?.[0].keys?.mix?.[1].t, 2.5);
if (retimed?.[0].timing?.kind === 'hits') assert.equal(retimed[0].timing.hits[0].d, 0.75);
const tape = [{ ...newAudioFx('tape', 'tapeStop'), timing: { kind: 'hits' as const, hits: [{ t: 1, d: 1 }] } }];
assert.equal(audioFxSourceTime(0.5, tape, 4, 0), 0.5);
assert.equal(audioFxSourceTime(1.25, tape, 4, 0), 1.25);
assert.ok(Math.abs(audioFxSourceTime(1.999, tape, 4, 0) - 1.75) < 1e-3);
const stutter = [newAudioFx('stut', 'stutter')];
assert.ok(Math.abs(audioFxSourceTime(0.3, stutter, 2, 0, 120) - 0.05) < 1e-8);
const audio = makeAudio({ mediaId: 'media', trackId: useStore.getState().tracks.audio[0].id, fx });
const doc = docOf({ ...useStore.getState(), audios: [audio] });
assert.deepEqual(JSON.parse(JSON.stringify(doc)).audios[0].fx, fx);
assert.deepEqual(validateProject({ ...doc, media: [{ id: 'media', kind: 'audio', name: 'test', url: 'test', width: 0, height: 0, duration: 5 }] }).audios[0].fx, fx);
console.log('PASS audio FX registry, retiming, mapping, and project round trip');

test('stretched note changes timeline timing but preserves its source range', () => {
  const base = { in: 2, duration: 4, rate: 2, regions: [{ id: 'n', a: 3, b: 4, stretch: 2 }] };
  assert.ok(Math.abs(audioSourceEnd(base) - 9) < 1e-8);
  assert.equal(audioLocalTime(base, 3), 0.5);
  assert.equal(audioLocalTime(base, 4), 1.5);
  assert.equal(audioLocalTime(base, 9), 4);
  assert.ok(Math.abs(audioSourceTime(base, 1.5) - 4) < 1e-6);
  assert.equal(audioStretchDelta(base, base.regions[0], 3), 0.5);
});

test('a trimmed clip ignores regions outside its source window', () => {
  const clip = { in: 5, duration: 2, rate: 1, regions: [{ id: 'old', a: 1, b: 2, stretch: 3 }] };
  assert.ok(Math.abs(audioSourceEnd(clip) - 7) < 1e-8);
});

test('automation inside and after the note follows its new length', () => {
  const ease = 'hold' as const;
  const keys = { volume: [0.5, 1, 1.5, 2].map((t, i) => ({ id: String(i), t, v: 1, ease })) };
  assert.deepEqual(retimeAudioKeys(keys, 1, 1.5, 0.5)?.volume?.map((k) => k.t), [0.5, 1, 2, 2.5]);
});

test('trimming the left edge maps through stretched notes, extending left stays linear', () => {
  const clip = { in: 2, duration: 4, rate: 2, regions: [{ id: 'n', a: 3, b: 4, stretch: 2 }] };
  assert.ok(Math.abs(audioShiftIn(clip, 1.5) - 4) < 1e-6);
  assert.equal(audioShiftIn(clip, -0.5), 1);
  assert.equal(audioShiftIn(clip, -5), 0);
});
