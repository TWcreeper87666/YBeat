import { useSession } from '../src/sessionStore';
import { setTrackFixture, trackNumber } from './trackFixtures';
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
console.warn = () => {};
import { strict as assert } from 'node:assert';
import { makeClip, useStore } from '../src/store';
import { removeMediaEverywhere } from '../src/engine/media';
import { resetHistory, undo } from '../src/engine/history';
import { buildTake } from '../src/engine/takes';
import { useAutoEdit } from '../src/engine/autoEditSettings';

const a = { id: 'a', name: 'a', kind: 'image' as const, url: 'blob:a', width: 10, height: 10, duration: 3600, hasAudio: false };
const b = { ...a, id: 'b', name: 'b', url: 'blob:b' };
const ca = makeClip({ id: 'ca', mediaId: 'a', start: 0, duration: 2 });
const cb = makeClip({ id: 'cb', mediaId: 'b', start: 3, duration: 2 });
setTrackFixture({ media: [a, b], clips: [ca, cb], audios: [], effects: [], tracks: { video: [{}], fx: [], audio: [{}] } });
setTrackFixture({ clips: [cb] });
assert.deepEqual(useStore.getState().media.map((m) => m.id), ['a', 'b']);
setTrackFixture({ clips: [ca, cb] });
assert.deepEqual(useStore.getState().media.map((m) => m.id), ['a', 'b']);
resetHistory();
assert.equal(removeMediaEverywhere(['a']), true);
assert.deepEqual(useStore.getState().clips.map((c) => c.id), ['cb']);
assert.deepEqual(useStore.getState().media.map((m) => m.id), ['b']);
undo();
assert.deepEqual(useStore.getState().media.map((m) => m.id), ['a', 'b']);
setTrackFixture({ tracks: { video: [{ locked: true }], fx: [], audio: [{}] } });
assert.equal(removeMediaEverywhere(['a']), false);
assert.equal(useStore.getState().clips.length, 2);
const missing = { ...a, id: 'missing', missing: true, url: '' };
const cm = makeClip({ id: 'cm', mediaId: missing.id, start: 5, duration: 2 });
setTrackFixture({ media: [missing, b], clips: [cm], audios: [], effects: [], tracks: { video: [{}], fx: [], audio: [{}] } });
resetHistory();
setTrackFixture({ clips: [] });
assert.deepEqual(useStore.getState().media.map((m) => m.id), ['b']);
undo();
assert.deepEqual(useStore.getState().media.map((m) => m.id), ['missing', 'b']);
{
  const video = { id: 'video', name: 'video', kind: 'video' as const, url: 'blob:video', width: 10, height: 10, duration: 10, hasAudio: true };
  setTrackFixture({ media: [video], clips: [], audios: [], effects: [], tracks: { video: [{}], fx: [], audio: [] } });
  useStore.getState().addClip(video.id, 0);
  let state = useStore.getState();
  assert.equal(state.clips.length, 1);
  assert.equal(state.clips[0].audio?.volume, 1);
  assert.equal(state.audios.length, 0);
  assert.equal(state.tracks.audio.length, 0);
  state.updateClipAudio(state.clips[0].id, { volume: .6, fadeIn: .2, pitch: 3 });
  resetHistory();
  assert.equal(state.detachClipAudio(state.clips[0].id), true);
  state = useStore.getState();
  assert.equal(state.clips[0].audio, undefined);
  assert.equal(state.audios.length, 1);
  assert.equal(state.audios[0].link, undefined);
  assert.equal(state.audios[0].volume, .6);
  assert.equal(state.audios[0].fadeIn, .2);
  assert.equal(state.audios[0].pitch, 3);
  assert.equal(state.tracks.audio.length, 1);
  undo();
  assert.equal(useStore.getState().clips[0].audio?.volume, .6);
  assert.equal(useStore.getState().audios.length, 0);
  assert.equal(useStore.getState().removeClipAudio(useStore.getState().clips[0].id), true);
  assert.equal(useStore.getState().clips[0].audio, undefined);
}console.log('PASS media follows timeline references and restores on undo');

{
  const take = buildTake('media-take', '版本', { clips: [makeClip({ id: 'take-a', mediaId: 'a', start: 0, duration: 2 })], effects: [], audios: [], anims: [] }, 0);
  setTrackFixture({ media: [a, b], clips: [], audios: [], anims: [], effects: [], tracks: { video: [{}], fx: [], audio: [{}] } });
  useAutoEdit.setState({ takes: [take], lastTake: null });
  resetHistory();
  assert.equal(removeMediaEverywhere(['a']), true);
  assert.deepEqual(useStore.getState().media.map((m) => m.id), ['b']);
  assert.equal(useAutoEdit.getState().takes[0].clips.some((c) => c.mediaId === 'a'), false);
  undo();
  assert.deepEqual(useStore.getState().media.map((m) => m.id), ['a', 'b']);
  assert.equal(useAutoEdit.getState().takes[0].clips[0].mediaId, 'a');
  useAutoEdit.setState({ takes: [] });
  console.log('PASS 版本素材刪除與復原');
}

// 色板：最後一個片段刪掉時跟著移除、復原時回來
{

  const col = { id: 'col', name: '色板 #ff3d6e', kind: 'image' as const, url: 'blob:col', width: 108, height: 192, duration: 0, hasAudio: false, color: '#ff3d6e' };
  const cc = makeClip({ id: 'cc', mediaId: col.id, start: 0, duration: 2 });
  setTrackFixture({ media: [col, b], clips: [cc], audios: [], effects: [], tracks: { video: [{}], fx: [], audio: [{}] } });
  resetHistory();
  setTrackFixture({ clips: [] });
  assert.deepEqual(useStore.getState().media.map((m) => m.id), ['b']);
  undo();
  assert.deepEqual(useStore.getState().media.map((m) => m.id), ['col', 'b']);
  console.log('PASS 色板跟著時間軸移除 / 復原');
}

// 色板 / 素材還有動畫的圖片位置在用：刪掉最後一個片段也不能移除；動畫也拿掉才移除
{
  const col = { id: 'col2', name: '色板 #29d3c2', kind: 'image' as const, url: 'blob:col2', width: 108, height: 192, duration: 0, hasAudio: false, color: '#29d3c2' };
  const cc = makeClip({ id: 'cc2', mediaId: col.id, start: 0, duration: 2 });
  const anim = { id: 'an', track: 1, start: 0, duration: 2, layers: [{ id: 'l', slotId: 's', fromBeat: 0, toBeat: 4, keys: {} }],
    slots: [{ id: 's', role: 'subject' as const, label: 'S', mediaId: col.id, sourceTime: 0 }] };
  setTrackFixture({ media: [col, b], clips: [cc], anims: [anim], audios: [], effects: [], tracks: { video: [{}, {}], fx: [], audio: [{}] } });
  setTrackFixture({ clips: [] });
  assert.deepEqual(useStore.getState().media.map((m) => m.id), ['col2', 'b'], 'used by an animation slot');
  setTrackFixture({ anims: [] });
  assert.deepEqual(useStore.getState().media.map((m) => m.id), ['b']);
  console.log('PASS 動畫用到的色板不會被自動移除');
}
