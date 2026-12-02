import { setTrackFixture, trackNumber } from './trackFixtures';
import { useSession } from '../src/sessionStore';
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
console.warn = () => {};
import { strict as assert } from 'node:assert';
import { makeAudio, makeClip, useStore } from '../src/store';
import { audioSourceEnd } from '../src/engine/audioFx';
import { evalKeys } from '../src/engine/keyframes';

const first = makeAudio({ id: 'first', mediaId: 'm', track: 0, start: 1, in: 0, duration: 2, rate: 1,
  regions: [{ id: 'note', a: 0.5, b: 1, pitch: 2 }],
  keys: { volume: [{ id: 'k', t: 1.5, v: 0.7, ease: 'hold' }] } });
const following = makeAudio({ id: 'following', mediaId: 'm', track: 0, start: 3, duration: 1 });
const otherTrack = makeAudio({ id: 'other', mediaId: 'm', track: 1, start: 3, duration: 1 });
setTrackFixture({ audios: [first, following, otherTrack], tracks: { video: [{}], fx: [], audio: [{}, {}] } });
useStore.getState().stretchAudioNote('first', 0.5, 1, 2);
let [a, b, c] = useStore.getState().audios;
assert.equal(a.duration, 2.5);
assert.equal(a.regions?.[0].pitch, 2);
assert.equal(a.regions?.[0].stretch, 2);
assert.equal(a.keys?.volume?.[0].t, 2);
assert.equal(b.start, 3.5);
assert.equal(c.start, 3);
useStore.getState().stretchAudioNote('first', 0.5, 1, 1);
[a, b] = useStore.getState().audios;
assert.equal(a.duration, 2);
assert.equal(b.start, 3);
assert.equal(a.keys?.volume?.[0].t, 1.5);
useStore.getState().stretchAudioNote('first', 0.5, 1, 2);
useSession.setState({ time: 2, selection: { type: 'audio', id: 'first' }, selected: ['audio:first'] });
useStore.getState().split();
const halves = useStore.getState().audios.filter((clip) => clip.mediaId === 'm' && trackNumber('audio', clip.trackId) === 0 && clip.id !== 'following');
assert.equal(halves.length, 2);
assert.ok(Math.abs(halves[1].in - 0.75) < 1e-5);
assert.ok(Math.abs(audioSourceEnd(halves[1]) - 2) < 1e-5);
console.log('PASS note stretch retimes automation and ripples later audio');

const linked = makeAudio({ id: 'linked-audio', mediaId: 'movie', link: 'pair', track: 0, start: 0, in: 0, duration: 3, rate: 1 });
const video = makeClip({ id: 'linked-video', mediaId: 'movie', link: 'pair', track: 0, start: 0, in: 0, duration: 3 });
const nextVideo = makeClip({ id: 'next-video', mediaId: 'movie2', track: 0, start: 3, duration: 2 });
setTrackFixture({ audios: [linked], clips: [video, nextVideo], anims: [], tracks: { video: [{}], fx: [], audio: [{}] } });
useStore.getState().stretchAudioNote(linked.id, 1, 2, 2);
const state = useStore.getState();
const v = state.clips[0];
assert.equal(v.duration, 4);
assert.equal(state.clips[1].start, 4);
assert.equal(v.remap.moduleId, 'remap-curve');
assert.ok(Math.abs(evalKeys(v.remap.keys!, 1.5) - 1.25) < 1e-3);
assert.ok(Math.abs(evalKeys(v.remap.keys!, 3) - 2) < 1e-3);
assert.equal(state.audios[0].duration, v.duration);
useStore.getState().stretchAudioNote(linked.id, 1, 2, 1);
assert.equal(useStore.getState().clips[0].duration, 3);
assert.equal(useStore.getState().clips[1].start, 3);
assert.equal(useStore.getState().clips[0].remap.moduleId, 'remap-none');
console.log('PASS linked video slows only during the stretched note');

// Stretching from the left keeps the note's right edge and the clip's end fixed.
{
  const audio = makeAudio({ id: 'left-a', mediaId: 'left-m', link: 'left-pair', start: 4, duration: 3 });
  const visual = makeClip({ id: 'left-v', mediaId: 'left-m', link: 'left-pair', start: 4, duration: 3 });
  setTrackFixture({ audios: [audio], clips: [visual], anims: [], tracks: { video: [{}], fx: [], audio: [{}] } });
  useStore.getState().stretchAudioNote(audio.id, 1, 2, 2, 'left');
  const s = useStore.getState();
  assert.equal(s.audios[0].start, 3);
  assert.equal(s.audios[0].duration, 4);
  assert.equal(s.clips[0].start, 3);
  assert.equal(s.clips[0].duration, 4);
  assert.equal(s.audios[0].start + 3, 6); // note right edge was at 4 + 2
  useStore.getState().stretchAudioNote(audio.id, 1, 2, 1, 'left');
  assert.equal(useStore.getState().audios[0].start, 4);
  assert.equal(useStore.getState().clips[0].start, 4);
}

// Visual automation follows the changed local timing, and a rippled video moves its own audio.
{
  const key = (id: string, t: number, v: number) => ({ id, t, v, ease: 'hold' as const });
  const audio = makeAudio({ id: 'moving-a', mediaId: 'moving-m', link: 'moving-pair', start: 0, duration: 3 });
  const visual = makeClip({ id: 'moving-v', mediaId: 'moving-m', link: 'moving-pair', start: 0, duration: 3,
    keys: { x: [key('x0', 0.5, 0), key('x1', 1.5, 1), key('x2', 2.5, 2)], scaleX: [key('s', 2.5, 2)] } });
  const pushed = makeClip({ id: 'pushed-v', mediaId: 'other-m', link: 'pushed-pair', start: 3, duration: 2 });
  const pushedAudio = makeAudio({ id: 'pushed-a', mediaId: 'other-m', link: 'pushed-pair', start: 3, duration: 2, track: 1 });
  setTrackFixture({ audios: [audio, pushedAudio], clips: [visual, pushed], anims: [], tracks: { video: [{}], fx: [], audio: [{}, {}] } });
  useStore.getState().stretchAudioNote(audio.id, 1, 2, 2);
  const s = useStore.getState();
  assert.deepEqual(s.clips[0].keys.x?.map((k) => k.t), [0.5, 2, 3.5]);
  assert.deepEqual(s.clips[0].keys.scaleX?.map((k) => k.t), [3.5]);
  assert.equal(s.clips[1].start, 4);
  assert.equal(s.audios[1].start, 4);
}

// A speed setting can be reconstructed from the audio rate and the video's rate.
{
  const audio = makeAudio({ id: 'speed-a', mediaId: 'speed-m', link: 'speed-pair', start: 0, duration: 3, rate: 1.5 });
  const visual = makeClip({ id: 'speed-v', mediaId: 'speed-m', link: 'speed-pair', start: 0, duration: 3,
    remap: { moduleId: 'remap-speed', params: { speed: 1.5 } } });
  setTrackFixture({ audios: [audio], clips: [visual], anims: [], tracks: { video: [{}], fx: [], audio: [{}] } });
  useStore.getState().stretchAudioNote(audio.id, 1, 2, 2);
  assert.equal(useStore.getState().clips[0].remap.moduleId, 'remap-curve');
  useStore.getState().stretchAudioNote(audio.id, 1, 2, 1);
  assert.equal(useStore.getState().clips[0].remap.moduleId, 'remap-speed');
  assert.equal(useStore.getState().clips[0].remap.params.speed, 1.5);
  assert.equal(useStore.getState().clips[0].audioWarp, undefined);
}
