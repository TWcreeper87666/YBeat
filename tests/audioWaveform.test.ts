import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { audioWaveformGain } from '../src/engine/audio';
import { audioWaveformSourceTimes } from '../src/engine/audioFx';
import type { AudioClip } from '../src/store';

const clip = {
  in: 2, duration: 4, rate: 2, volume: 0.8, volL: 0.5, volR: 1.5,
  fadeIn: 1, fadeOut: 1,
  regions: [{ id: 'n', a: 3, b: 4, stretch: 2 }],
  keys: { volume: [{ id: 'v', t: 0, v: 0.4, ease: 'hold' as const }],
    volL: [{ id: 'l', t: 0, v: 0.25, ease: 'hold' as const }] },
} as AudioClip;

test('waveform envelope combines automation, fades, channel gains, and mute', () => {
  assert.deepEqual(audioWaveformGain(clip, 0.5), { volume: 0.2, left: 0.25, right: 1.5 });
  assert.deepEqual(audioWaveformGain(clip, 3.5), { volume: 0.2, left: 0.25, right: 1.5 });
  assert.equal(audioWaveformGain({ ...clip, muted: true }, 2).volume, 0);
});

test('waveform columns follow stretched source timing and playback rate', () => {
  const times = audioWaveformSourceTimes(clip, 0, 4, 8);
  assert.ok(Math.abs(times[1] - 3) < 1e-8);
  assert.ok(Math.abs(times[3] - 4) < 1e-8);
  assert.ok(Math.abs(times[8] - 9) < 1e-8);
});
