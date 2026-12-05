import { setTrackFixture, trackNumber } from './trackFixtures';
import { useSession } from '../src/sessionStore';
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
console.warn = () => {};
import { strict as assert } from 'node:assert';
import { makeAudio, makeClip, useStore } from '../src/store';
import { audioSourceEnd } from '../src/engine/audioFx';
import { evalKeys } from '../src/engine/keyframes';
import { hasNoteEdit, resetAudioNotes, resetNoteEdits } from '../src/engine/audioPitch';
import { resetHistory, undo, useHistory } from '../src/engine/history';

assert.deepEqual(resetNoteEdits([
  { id: 'stretch', a: 0, b: 1, pitch: 2, stretch: 1.5 },
  { id: 'gain', a: 1, b: 2, pitch: -1, gain: 0.8 },
  { id: 'pitch', a: 2, b: 3, pitch: 3 },
], 'pitch'), [
  { id: 'stretch', a: 0, b: 1, pitch: undefined, stretch: 1.5 },
  { id: 'gain', a: 1, b: 2, pitch: undefined, gain: 0.8 },
]);
assert.equal(hasNoteEdit({ id: 'length', a: 0, b: 1, stretch: 1.5 }), true);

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
resetAudioNotes('first', 'stretch');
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

const video = makeClip({ id: 'movie-clip', mediaId: 'movie', start: 0, in: 0, duration: 3,
  audio: { volume: 1, fadeIn: 0, fadeOut: 0 } });
const nextVideo = makeClip({ id: 'next-video', mediaId: 'movie2', start: 3, duration: 2 });
setTrackFixture({ audios: [], clips: [video, nextVideo], anims: [], tracks: { video: [{}], fx: [], audio: [] } });
useStore.getState().stretchAudioNote(video.id, 1, 2, 2);
let state = useStore.getState();
let v = state.clips[0];
assert.equal(v.duration, 4);
assert.equal(state.clips[1].start, 4);
assert.equal(v.remap.moduleId, 'remap-curve');
assert.equal(v.audio?.regions?.[0].stretch, 2);
assert.ok(Math.abs(evalKeys(v.remap.keys!, 1.5) - 1.25) < 1e-3);
assert.ok(Math.abs(evalKeys(v.remap.keys!, 3) - 2) < 1e-3);
assert.equal(state.audios.length, 0);
resetAudioNotes(video.id, 'stretch');
state = useStore.getState();
assert.equal(state.clips[0].duration, 3);
assert.equal(state.clips[1].start, 3);
assert.equal(state.clips[0].remap.moduleId, 'remap-none');
console.log('PASS video audio note stretch updates its own video curve');

const edited = makeAudio({ id: 'edited', mediaId: 'm', track: 0, start: 0, in: 0, duration: 3.75, rate: 1,
  regions: [{ id: 'one', a: 0.5, b: 1, pitch: 2, stretch: 2 }, { id: 'two', a: 1.2, b: 1.7, stretch: 1.5, gain: 0.8 }],
  keys: { volume: [{ id: 'key', t: 3.25, v: 0.6, ease: 'hold' }] } });
const after = makeAudio({ id: 'after', mediaId: 'm', track: 0, start: 3.75, duration: 1 });
setTrackFixture({ audios: [edited, after], clips: [], tracks: { video: [{}], fx: [], audio: [{}] } });
resetHistory();
resetAudioNotes('edited', 'all');
state = useStore.getState();
assert.equal(state.audios[0].duration, 3);
assert.equal(state.audios[1].start, 3);
assert.equal(state.audios[0].keys?.volume?.[0].t, 2.5);
assert.deepEqual(state.audios[0].regions, [{ id: 'two', a: 1.2, b: 1.7, pitch: undefined, stretch: undefined, gain: 0.8 }]);
undo();
state = useStore.getState();
assert.equal(state.audios[0].duration, 3.75);
assert.equal(state.audios[1].start, 3.75);
assert.equal(state.audios[0].regions?.[0].pitch, 2);
assert.equal(state.audios[0].regions?.[0].stretch, 2);
assert.equal(useHistory.getState().canUndo, false);
console.log('PASS full note reset restores timing and undoes in one step');
