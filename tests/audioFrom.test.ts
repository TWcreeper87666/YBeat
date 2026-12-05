import { strict as assert } from 'node:assert';
import { audioSignal } from '../src/engine/audioReact';
import { DEFAULT_TRACKS, newTrack } from '../src/engine/tracks';
import { useStore } from '../src/store';
import { seedPeaks } from './mediaCacheFixture';

(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const tracks = { ...DEFAULT_TRACKS(), video: [newTrack(), newTrack()], audio: [newTrack(), newTrack()] };
const media = new Map<string, any>([
  ['loud', { id: 'loud', kind: 'audio' }],
  ['soft', { id: 'soft', kind: 'video' }],
]);
seedPeaks('loud', Array(1000).fill(0.9));
seedPeaks('soft', Array(1000).fill(0.3));
const audio = (i: number, link?: string) => ({ id: `a${i}`, mediaId: 'loud', trackId: tracks.audio[i].id, start: 0, duration: 5, in: 0, volume: 1, ...(link ? { link } : {}) });
const clip = (i: number, link?: string) => ({ id: `c${i}`, mediaId: 'soft', trackId: tracks.video[i].id, start: 0, duration: 5, in: 0, rate: 1, remap: { moduleId: 'remap-none', params: {} }, audio: { volume: 1, fadeIn: 0, fadeOut: 0 }, ...(link ? { link } : {}) });

const s: any = { audios: [audio(0)], clips: [clip(1)], media, tracks, linked: new Set() };
assert.ok(Math.abs(audioSignal(s, 1).level - 0.9) < 1e-6);
assert.ok(Math.abs(audioSignal(s, 1, { video: [tracks.video[1].id] }).level - 0.3) < 1e-6);
assert.ok(Math.abs(audioSignal(s, 1, { audio: [tracks.audio[0].id] }).level - 0.9) < 1e-6);
assert.equal(audioSignal(s, 1, { audio: [tracks.audio[1].id] }).level, 0);
assert.ok(Math.abs(audioSignal(s, 1, { audio: [], video: [] }).level - 0.9) < 1e-6);

const linked: any = { audios: [audio(1, 'L')], clips: [clip(0, 'L')], media, tracks, linked: new Set(['L']) };
assert.ok(Math.abs(audioSignal(linked, 1, { video: [tracks.video[0].id] }).level - 0.3) < 1e-6);
assert.ok(Math.abs(audioSignal(linked, 1, { audio: [tracks.audio[1].id] }).level - 0.9) < 1e-6);

const from = { audio: [tracks.audio[0].id] };
useStore.setState({ tracks, clips: [], audios: [], effects: [{ id: 'fx', moduleId: 'fx-flash', params: {}, start: 0, duration: 1, trackId: tracks.fx[0].id,
  audio: { gain: { source: 'level', min: 0, max: 1, from } } }] });
useStore.getState().moveTrack('audio', 0, 1);
assert.deepEqual(useStore.getState().effects[0].audio?.gain.from, from);
useStore.getState().deleteTrack('audio', 1);
assert.equal(useStore.getState().effects[0].audio?.gain.from, undefined);
console.log('PASS audio sources follow stable track ids');
