import { strict as assert } from 'node:assert';
import { useSession } from '../src/sessionStore';
import { audioPlan } from '../src/engine/audio';
import { audioSourceTime } from '../src/engine/audioFx';
import { evalKeys } from '../src/engine/keyframes';
import { makeAudio, makeClip, clipAudioInput, useStore } from '../src/store';
import { setTrackFixture } from './trackFixtures';

(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
console.warn = () => {};

const media = { id: 'movie', name: 'movie', kind: 'video' as const, url: 'blob:movie', width: 16, height: 9, duration: 8, hasAudio: true };
setTrackFixture({ media: [media], clips: [], audios: [], effects: [], anims: [], tracks: { video: [{}], fx: [], audio: [] } });
useStore.getState().addClip(media.id, 0);
let s = useStore.getState();
assert.equal(s.clips.length, 1);
assert.equal(s.clips[0].audio?.volume, 1);
assert.equal(s.audios.length, 0);
assert.equal(s.tracks.audio.length, 0);

const id = s.clips[0].id;
const keys = { volume: [{ id: 'k0', t: 0, v: 0.8, ease: 'hold' as const }, { id: 'k1', t: 1, v: 0.4, ease: 'hold' as const }] };
s.updateClipAudio(id, { volume: .6, fadeIn: .3, fadeOut: .4, pitch: 2, keys });
s = useStore.getState();
const c = s.clips[0];
const old = makeAudio({ mediaId: media.id, trackId: 'a0', start: c.start, duration: c.duration, in: c.in, rate: c.rate, ...c.audio });
const oldPlan = audioPlan({ clips: [{ ...c, audio: undefined }], audios: [old], media: [media], tracks: { ...s.tracks, audio: [{ id: 'a0' }] } }, new Map());
const ownPlan = audioPlan({ clips: [c], audios: [], media: [media], tracks: s.tracks }, new Map());
assert.deepEqual(ownPlan, oldPlan);

useSession.setState({ time: 2, selection: { type: 'clip', id }, selected: [`clip:${id}`] });
s.split();
s = useStore.getState();
assert.equal(s.clips.length, 2);
assert.equal(s.audios.length, 0);
assert.ok(s.clips.every((clip) => clip.audio?.pitch === 2));
assert.equal(s.clips[0].audio?.fadeOut, 0);
assert.equal(s.clips[1].audio?.fadeIn, 0);

useSession.setState({ selection: { type: 'clip', id: s.clips[0].id }, selected: [`clip:${s.clips[0].id}`] });
s.copy();
s.paste({ time: 8, track: 0, kind: 'video' });
s = useStore.getState();
assert.equal(s.clips.length, 3);
assert.equal(s.clips.find((clip) => clip.start === 8)?.audio?.pitch, 2);

const [copiedTrack] = s.duplicateTracks([{ kind: 'video', idx: 0 }]);
s = useStore.getState();
assert.equal(s.clips.filter((clip) => clip.trackId === copiedTrack).length, 3);
assert.ok(s.clips.filter((clip) => clip.trackId === copiedTrack).every((clip) => clip.audio?.pitch === 2));
assert.equal(s.audios.length, 0);

setTrackFixture({ media: [media], clips: [makeClip({ id: 'stretch', mediaId: media.id, start: 0, duration: 3, audio: { volume: 1, fadeIn: 0, fadeOut: 0 } })], audios: [], anims: [], effects: [], tracks: { video: [{}], fx: [], audio: [] } });
useStore.getState().stretchAudioNote('stretch', 1, 2, 2);
s = useStore.getState();
const stretched = s.clips[0];
assert.equal(stretched.duration, 4);
assert.equal(stretched.remap.moduleId, 'remap-curve');
assert.ok(Math.abs(evalKeys(stretched.remap.keys!, 1.5) - 1.25) < 1e-3);
assert.ok(Math.abs(audioSourceTime(clipAudioInput(stretched)!, 3) - 2) < 1e-3);
assert.equal(audioPlan({ clips: s.clips, audios: [], media: [media], tracks: s.tracks }, new Map()).length, 1);

assert.equal(s.detachClipAudio('stretch'), true);
s = useStore.getState();
assert.equal(s.clips[0].audio, undefined);
assert.equal(s.audios.length, 1);
assert.equal(s.audios[0].link, undefined);
assert.equal(s.audios[0].regions?.[0].stretch, 2);
console.log('PASS clip audio placement, mix, split, duplicate, stretch, detach');
