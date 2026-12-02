(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
import { strict as assert } from 'node:assert';
import { makeClip, projectModuleIds, useStore } from '../src/store';
import { useAutoEdit } from '../src/engine/autoEditSettings';
import { removeMedia, removeMediaEverywhere } from '../src/engine/media';
import { validateProject } from '../src/engine/projectValidate';
import { refsOf, sameRefs } from '../src/engine/project';
import { mixToMono } from '../src/engine/audioSamples';
import { extrapolateBeatTime } from '../src/engine/beats';

const media = { id: 'm', name: 'm', kind: 'image' as const, url: '', thumb: '', width: 20, height: 20, duration: 5, hasAudio: false };
const tracks = { video: [{ id: 'v' }], fx: [{ id: 'f' }], audio: [{ id: 'a' }] };
const clip = makeClip({ id: 'c', mediaId: 'm', trackId: 'v', start: 0, duration: 2 });
const valid = { media: [media], clips: [clip], effects: [], audios: [], anims: [], markers: [], tracks, autoEdit: { pick: 'all', segs: [], lead: null, song: null, takes: [] } };
const beforeLead = refsOf(useStore.getState());
useAutoEdit.setState({ lead: { emb: [0.1], thumb: 'data:image/png;base64,a' } });
assert.equal(sameRefs(beforeLead, refsOf(useStore.getState())), false);
useAutoEdit.setState({ lead: null });
assert.equal(validateProject(valid), valid);
const bad = (path: string, edit: (p: any) => void) => {
  const p = structuredClone(valid); edit(p);
  assert.throws(() => validateProject(p), (e: Error) => e.message === path, path);
};
bad('media', (p) => { p.media = {}; });
bad('media[1].id', (p) => { p.media.push({ ...media }); });
bad('clips[0].trackId', (p) => { p.clips[0].trackId = 'missing'; });
bad('clips[0].track', (p) => { p.clips[0].track = 0; });
bad('clips[0].mediaId', (p) => { p.clips[0].mediaId = 'missing'; });
assert.equal(validateProject({ ...valid, clips: [{ ...clip, remap: { moduleId: 'missing', params: {} } }] }).clips.length, 1);
bad('clips[0].remap.moduleId', (p) => { p.clips[0].remap.moduleId = ''; });
bad('clips[0].start', (p) => { p.clips[0].start = -1; });
bad('clips[0].duration', (p) => { p.clips[0].duration = Infinity; });
bad('anims[0].slots', (p) => { p.anims = [{ id: 'a', trackId: 'v', start: 0, duration: 1, layers: [] }]; });
bad('autoEdit.song.mediaId', (p) => { p.autoEdit.song = { mediaId: 'missing', a: 0, b: 1 }; });

const animation = { id: 'a', trackId: 'v', start: 0, duration: 1,
  slots: [{ id: 's1', role: 'subject' as const, label: '', mediaId: 'm', sourceTime: 0 }, { id: 's2', role: 'background' as const, label: '', mediaId: null, sourceTime: 0 }],
  layers: [{ id: 'l', slotId: 's2', fromBeat: 0, toBeat: 1, keys: {}, effects: [{ id: 'f', moduleId: 'nested', params: {} }] }] };
useStore.setState({ media: [media], clips: [], effects: [{ id: 'e', moduleId: 'main', params: {}, start: 0, duration: 1, trackId: 'f', stack: [{ id: 'f2', moduleId: 'stack', params: {} }] }], audios: [], anims: [animation], tracks,
  modules: [...useStore.getState().modules, { id: 'nested', name: 'Nested', kind: 'effect', code: '' }] });
assert.deepEqual([...projectModuleIds(useStore.getState())].sort(), ['main', 'nested', 'stack']);
assert.equal(useStore.getState().removeModule('nested'), false);
// 動畫用到的素材：動畫和位置保留，素材標成遺失
useStore.setState({ tracks: { ...tracks, video: [{ id: 'v', locked: true }] } });
assert.equal(removeMediaEverywhere(['m']), true);
assert.equal(useStore.getState().anims[0].slots.length, 2);
assert.equal(useStore.getState().anims[0].slots[0].mediaId, 'm');
assert.equal(useStore.getState().media.find((x) => x.id === 'm')?.missing, true);
useStore.setState({ tracks });

useStore.setState({ media: [media, { ...media, id: 'new' }], clips: [clip], anims: [] });
useAutoEdit.setState({ segs: [{ id: 's', mediaId: 'm', a: 0, b: 1 }], song: { mediaId: 'm', a: 0, b: 1 }, takes: [] });
useStore.getState().relinkMedia('m', 'new');
assert.equal(useAutoEdit.getState().segs[0].mediaId, 'new');
assert.equal(useAutoEdit.getState().song?.mediaId, 'new');
assert.equal(useStore.getState().clips[0].mediaId, 'new');
assert.equal(removeMediaEverywhere(['new']), true);
assert.equal(useAutoEdit.getState().song, null);
useStore.setState({ media: [media], clips: [clip] });
useAutoEdit.setState({ song: { mediaId: 'm', a: 0, b: 1 } });
removeMedia('m', true);
assert.equal(useAutoEdit.getState().song, null);

const stereo = { length: 3, numberOfChannels: 2, getChannelData: (c: number) => c ? new Float32Array([3, 5, 7]) : new Float32Array([1, 3, 5]) } as AudioBuffer;
assert.deepEqual([...mixToMono(stereo, 1, 3)], [4, 6]);
assert.equal(extrapolateBeatTime([{ t: 1 }, { t: 1.5 }], 3), 2.5);
console.log('PASS project integrity and shared audio/beat helpers');
