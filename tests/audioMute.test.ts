import { setTrackFixture, trackNumber } from './trackFixtures';
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
import { strict as assert } from 'node:assert';
import { audioPlan } from '../src/engine/audio';
import { audioSignal } from '../src/engine/audioReact';
import { nestedAudios } from '../src/engine/takes';
import { validateProject } from '../src/engine/projectValidate';
import { packProject } from '../src/engine/project';
import { writePack, readPack } from '../src/engine/ybeatPack';
import { makeAudio, makeClip, useStore, type Media } from '../src/store';
import { seedPeaks } from './mediaCacheFixture';

const media: Media = { id: 'm', name: 'm', kind: 'video', url: 'test', width: 16, height: 9, duration: 2, hasAudio: true };
seedPeaks('m', new Float32Array(200).fill(.8));
const audio = makeAudio({ id: 'a', mediaId: 'm', trackId: 'a0', duration: 2, volume: .7, muted: true,
  keys: { volume: [{ t: 0, v: 1 }, { t: 1, v: .5 }] } });
const clip = makeClip({ id: 'c', mediaId: 'm', trackId: 'v0', duration: 2, audio: { volume: .9, fadeIn: 0, fadeOut: 0, muted: true } });
const tracks = { video: [{ id: 'v0' }], fx: [{ id: 'f0' }], audio: [{ id: 'a0' }] };
const state = { clips: [clip], audios: [audio], media: [media], tracks };
assert.equal(audioPlan(state, new Map()).length, 0);
assert.equal(audioSignal({ ...state, media: new Map([['m', media]]), linked: new Set() }, .5).level, 0);
assert.equal(audioPlan({ ...state, clips: [], audios: [{ ...audio, muted: undefined }] }, new Map()).length, 1);
assert.equal(nestedAudios(clip, { id: 'take', name: 'take', duration: 2, clips: [], effects: [], audios: [audio], anims: [], tracks }).length, 1);

const saved = packProject({ ...useStore.getState(), ...state });
assert.equal(saved.clips[0].audio?.muted, true);
assert.equal(saved.audios[0].muted, true);
assert.equal(validateProject(saved).audios[0].muted, true);

void (async () => {
  const blob = await writePack(saved, []);
  const { manifest } = await readPack(blob);
  const imported = validateProject(manifest.project);
assert.equal(imported.clips[0].audio?.muted, true);
  assert.equal(imported.audios[0].muted, true);
  console.log('PASS audio mute and project package');
})().catch((e) => { console.error(e); process.exitCode = 1; });
