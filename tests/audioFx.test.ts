import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { audioLocalTime, audioShiftIn, audioSourceEnd, audioSourceTime, audioStretchDelta, retimeAudioKeys } from '../src/engine/audioFx';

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
