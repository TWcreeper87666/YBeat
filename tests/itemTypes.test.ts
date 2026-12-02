import { setTrackFixture, trackNumber } from './trackFixtures';
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
import { strict as assert } from 'node:assert';
import { ITEM_TYPES, forEachItem, mediaUseCount } from '../src/engine/itemTypes';
import { validateProject } from '../src/engine/projectValidate';
import { makeAudio, makeClip, projectModuleIds, usedMediaIds, type AnimItem, type FxItem } from '../src/store';
import type { AeTake } from '../src/engine/autoEditSettings';

const media = (id: string) => ({ id, name: id, kind: 'image' as const, url: '', thumb: '', width: 1, height: 1, duration: 1, hasAudio: false });
const module = (id: string) => ({ id, name: id, kind: 'effect' as const, code: '' });
const tracks = { video: [{ id: 'v0' }], fx: [{ id: 'f0' }], audio: [{ id: 'a0' }] };
const clip = makeClip({ id: 'c', mediaId: 'm1', trackId: 'v0', remap: { moduleId: 'r', params: {} },
  transitionIn: { moduleId: 'ti', params: {}, duration: 1 }, transitionOut: { moduleId: 'to', params: {}, duration: 1 },
  effects: [{ id: 'cf', moduleId: 'cfm', params: {} }] });
const effect: FxItem = { id: 'e', moduleId: 'em', params: {}, trackId: 'f0', start: 0, duration: 1,
  stack: [{ id: 'sf', moduleId: 'sm', params: {} }] };
const audio = makeAudio({ id: 'a', mediaId: 'm2', trackId: 'a0' });
const anim: AnimItem = { id: 'n', trackId: 'v0', start: 0, duration: 1,
  slots: [{ id: 's', role: 'subject', label: '', mediaId: 'm3', sourceTime: 0 }],
  layers: [{ id: 'l', slotId: 's', fromBeat: 0, toBeat: 1, keys: {}, effects: [{ id: 'lf', moduleId: 'lm', params: {} }] }] };
const take: AeTake = { id: 'take', name: 'take', duration: 1, tracks,
  clips: [makeClip({ id: 'tc', mediaId: 'm4', trackId: 'v0' })], effects: [], audios: [], anims: [],
} as AeTake;
const timeline = { clips: [clip], effects: [effect], audios: [audio], anims: [anim], tracks };

assert.deepEqual(ITEM_TYPES.clip.mediaRefs(clip), ['m1']);
assert.deepEqual(ITEM_TYPES.clip.mediaRefs({ ...clip, text: {} as typeof clip.text }), []);
assert.deepEqual(ITEM_TYPES.effect.mediaRefs(effect), []);
assert.deepEqual(ITEM_TYPES.audio.mediaRefs(audio), ['m2']);
assert.deepEqual(ITEM_TYPES.anim.mediaRefs(anim), ['m3']);
assert.deepEqual(ITEM_TYPES.clip.moduleRefs(clip), ['r', 'ti', 'to', 'cfm']);
assert.deepEqual(ITEM_TYPES.effect.moduleRefs(effect), ['em', 'sm']);
assert.deepEqual(ITEM_TYPES.audio.moduleRefs(audio), []);
assert.deepEqual(ITEM_TYPES.anim.moduleRefs(anim), ['lm']);
for (const [type, item] of [['clip', clip], ['effect', effect], ['audio', audio], ['anim', anim]] as const) {
  assert.equal((ITEM_TYPES[type].relinkMedia as (item: typeof item, from: string, to: string) => typeof item)(item, 'absent', 'new'), item);
}
assert.equal(ITEM_TYPES.effect.relinkMedia(effect, 'm1', 'new'), effect);
assert.equal(ITEM_TYPES.clip.relinkMedia(clip, 'm1', 'new').mediaId, 'new');
assert.equal(ITEM_TYPES.audio.relinkMedia(audio, 'm2', 'new').mediaId, 'new');
assert.equal(ITEM_TYPES.anim.relinkMedia(anim, 'm3', 'new').slots[0].mediaId, 'new');
assert.equal(ITEM_TYPES.anim.relinkMedia(anim, 'm3', 'new').slots[0] === anim.slots[0], false);
assert.deepEqual([...usedMediaIds(timeline, [take])].sort(), ['m1', 'm2', 'm3', 'm4']);
assert.equal(mediaUseCount(timeline, 'm3'), 1);
assert.equal(mediaUseCount(timeline, 'absent'), 0);
assert.deepEqual([...projectModuleIds(timeline, [take])].sort(), ['cfm', 'em', 'lm', 'r', 'remap-none', 'sm', 'ti', 'to']);
const visited: string[] = [];
forEachItem(timeline, (type, item) => visited.push(`${type}:${item.id}`));
assert.deepEqual(visited, ['clip:c', 'effect:e', 'audio:a', 'anim:n']);

const valid = { ...timeline, media: ['m1', 'm2', 'm3', 'm4'].map(media), markers: [],
  modules: ['r', 'ti', 'to', 'cfm', 'em', 'sm', 'lm'].map(module),
  autoEdit: { pick: 'all', segs: [], takes: [take] } };
assert.equal(validateProject(valid), valid);
const bad = (path: string, edit: (p: any) => void) => {
  const p = structuredClone(valid); edit(p);
  assert.throws(() => validateProject(p), (e: Error) => e.message === path, path);
};
bad('clips[0].mediaId', (p) => { p.clips[0].mediaId = 'missing'; });
bad('clips[0].effects[0].moduleId', (p) => { p.clips[0].effects[0].moduleId = 'missing'; });
bad('effects[0].stack[0].moduleId', (p) => { p.effects[0].stack[0].moduleId = 'missing'; });
bad('audios[0].mediaId', (p) => { p.audios[0].mediaId = 'missing'; });
bad('anims[0].slots[0].mediaId', (p) => { p.anims[0].slots[0].mediaId = 'missing'; });
bad('anims[0].layers[0].effects[0].moduleId', (p) => { p.anims[0].layers[0].effects[0].moduleId = 'missing'; });
bad('autoEdit.takes[0].clips[0].mediaId', (p) => { p.autoEdit.takes[0].clips[0].mediaId = 'missing'; });
console.log('PASS item type registry');
