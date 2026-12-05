import { strict as assert } from 'node:assert';
import { DEFAULT_TRACKS, makeAudio, makeClip, useStore } from '../src/store';
import { loadUpgradedLocalProject, upgradeLocalProject } from '../src/engine/localUpgrade';
import { validateProject } from '../src/engine/projectValidate';
import { historyPath, resetHistory, settleHistory, undo } from '../src/engine/history';
import { putTake } from '../src/engine/takes';
import { useAutoEdit } from '../src/engine/autoEditSettings';
import { expandBlock } from '../src/engine/takeExpand';

(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
console.warn = () => {};

const legacy = {
  tracks: { video: [{ name: 'A' }, {}], fx: [{}], audio: [{}] },
  clips: [{ id: 'c', track: 1, effects: [{ id: 'cf', audio: { volume: { from: { video: [0], audio: [0] } } } }] }],
  effects: [{ id: 'e', track: 0, audio: { amount: { from: { audio: [0] } } } }],
  audios: [{ id: 'a', track: 0 }], anims: [{ id: 'n', track: 1 }],
  autoEdit: { takes: [{ tracks: { video: [{}], fx: [{}], audio: [{}] }, clips: [{ id: 'tc', track: 0 }], effects: [], audios: [{ id: 'ta', track: 0 }], anims: [] }] },
};
const upgraded = upgradeLocalProject(legacy);
assert.equal(upgraded.changed, true);
assert.equal((legacy.clips[0] as any).track, 1);
const doc = upgraded.project;
assert.equal(doc.clips[0].trackId, doc.tracks.video[1].id);
assert.equal(doc.anims[0].trackId, doc.tracks.video[1].id);
assert.deepEqual(doc.clips[0].effects[0].audio.volume.from.video, [doc.tracks.video[0].id]);
assert.deepEqual(doc.clips[0].effects[0].audio.volume.from.audio, [doc.tracks.audio[0].id]);
assert.equal(doc.autoEdit.takes[0].clips[0].trackId, doc.autoEdit.takes[0].tracks.video[0].id);
assert.equal(upgradeLocalProject(doc).changed, false);

void (async () => {
  let stored: typeof legacy | typeof doc = legacy;
  let writes = 0;
  await loadUpgradedLocalProject(async () => stored, async (p) => { stored = p; writes++; });
  await loadUpgradedLocalProject(async () => stored, async (p) => { stored = p; writes++; });
  assert.equal(writes, 1);
  assert.equal((stored as typeof doc).clips[0].trackId, (stored as typeof doc).tracks.video[1].id);
  console.log('PASS local upgrade converts and writes once');
})().catch((e) => { console.error(e); process.exitCode = 1; });

const media = { id: 'm', name: 'm', kind: 'image' as const, url: '', width: 1, height: 1, duration: 2, hasAudio: false };
const tracks = DEFAULT_TRACKS();
const clip = makeClip({ id: 'main', mediaId: 'm', trackId: tracks.video[0].id });
const pack = { media: [media], clips: [clip], effects: [], audios: [], anims: [], markers: [], tracks };
assert.equal(validateProject(pack), pack);
assert.throws(() => validateProject({ ...pack, clips: [{ ...clip, track: 0, trackId: undefined }] }), /clips\[0\]\.track/);
assert.throws(() => validateProject({ ...pack, tracks: { ...tracks, video: [{}] } }), /tracks\.video\[0\]\.id/);
console.log('PASS old pack lanes and tracks are rejected');

useStore.setState({ media: [media], clips: [clip], effects: [], audios: [], anims: [], tracks });
resetHistory();
useStore.getState().renameTrack('video', clip.trackId, 'Scene');
settleHistory();
assert.equal(useStore.getState().tracks.video[0].name, 'Scene');
undo();
assert.equal(useStore.getState().tracks.video[0].name, undefined);
useStore.getState().renameTrack('video', clip.trackId, 'Scene');
settleHistory();
useStore.getState().renameTrack('video', clip.trackId, undefined);
settleHistory();
assert.equal(useStore.getState().tracks.video[0].name, undefined);
undo();
assert.equal(useStore.getState().tracks.video[0].name, 'Scene');

useStore.getState().addTrack('video');
const second = useStore.getState().tracks.video[1].id;
useStore.setState({ clips: [clip, makeClip({ id: 'second', mediaId: 'm', trackId: second })] });
useStore.getState().moveTrack('video', 1, 0);
assert.equal(useStore.getState().clips[1].trackId, second);
useStore.getState().addTrack('video', 1);
assert.equal(useStore.getState().clips[0].trackId, clip.trackId);
assert.equal(useStore.getState().clips[1].trackId, second);
useStore.getState().deleteTrack('video', 1);
assert.equal(useStore.getState().clips.length, 2);
useStore.getState().deleteTrack('video', 0);
assert.deepEqual(useStore.getState().clips.map((c) => c.id), ['main']);
console.log('PASS rename, clear, move, insert, and delete preserve identities');

const takeTracks = DEFAULT_TRACKS();
useAutoEdit.setState({ takes: [] });
putTake({ id: 'take', name: 'take', duration: 2, clips: [makeClip({ id: 'inner', mediaId: 'm', trackId: takeTracks.video[0].id, start: 0, duration: 2 })],
  effects: [], audios: [], anims: [], tracks: takeTracks });
const block = makeClip({ id: 'block', mediaId: '', nest: 'take', trackId: useStore.getState().tracks.video[0].id, start: 0, duration: 2 });
useStore.setState({ clips: [block], effects: [], audios: [], anims: [] });
assert.equal(expandBlock('block'), true);
const expanded = useStore.getState().clips.find((c) => c.mediaId === 'm')!;
assert.ok(useStore.getState().tracks.video.some((t) => t.id === expanded.trackId));
assert.notEqual(expanded.trackId, takeTracks.video[0].id);
console.log('PASS take expansion assigns new main track ids');

const pairTracks = DEFAULT_TRACKS();
pairTracks.video[0].name = 'Scene';
pairTracks.video[0].height = 80;
const linkedClip = { ...makeClip({ id: 'linked-video', mediaId: 'm', trackId: pairTracks.video[0].id, start: 3 }), link: 'pair',
  transitionIn: { moduleId: 'transition-crossfade', params: {}, duration: 0.4 }, effects: [{ id: 'inner-effect', moduleId: 'fx-blur', params: {} }] };
const linkedAudio = { ...makeAudio({ id: 'linked-audio', mediaId: 'm', trackId: pairTracks.audio[0].id, start: 3 }), link: 'pair' };
useStore.setState({ tracks: pairTracks, clips: [linkedClip], audios: [linkedAudio], effects: [], anims: [] });
resetHistory();
const beforeDuplicate = historyPath().length;
const [videoId] = useStore.getState().duplicateTracks([{ kind: 'video', idx: 0 }]);
settleHistory();
const solo = useStore.getState().clips.find((c) => c.trackId === videoId)!;
assert.ok(solo);
assert.notEqual(solo.id, linkedClip.id);
assert.equal(solo.start, 3);
assert.equal(useStore.getState().tracks.video.find((t) => t.id === videoId)?.name, 'Scene');
assert.equal(useStore.getState().tracks.video.find((t) => t.id === videoId)?.height, 80);
assert.deepEqual(solo.transitionIn, linkedClip.transitionIn);
assert.notEqual(solo.effects?.[0].id, linkedClip.effects[0].id);
assert.equal(useStore.getState().audios.length, 1);
assert.equal(historyPath().length, beforeDuplicate + 1);
undo();
assert.equal(useStore.getState().tracks.video.length, 1);
assert.equal(useStore.getState().clips.length, 1);
assert.equal(useStore.getState().audios.length, 1);
console.log('PASS video track duplicate keeps linked audio on its original track and undoes in one step');

resetHistory();
const [pairedVideoId, pairedAudioId] = useStore.getState().duplicateTracks([{ kind: 'video', idx: 0 }, { kind: 'audio', idx: 0 }]);
const copiedClip = useStore.getState().clips.find((c) => c.trackId === pairedVideoId)!;
const copiedAudio = useStore.getState().audios.find((a) => a.trackId === pairedAudioId)!;
assert.ok(copiedClip && copiedAudio);
assert.notEqual(copiedClip.id, linkedClip.id);
assert.notEqual(copiedAudio.id, linkedAudio.id);
assert.ok(copiedClip.link && copiedClip.link === copiedAudio.link && copiedClip.link !== 'pair');
assert.equal(useStore.getState().audios.length, 2);
console.log('PASS linked tracks duplicate with remapped link and item ids');

useStore.setState({ tracks: pairTracks, clips: [linkedClip], audios: [linkedAudio], effects: [], anims: [] });
useStore.getState().copyTracks([{ kind: 'video', idx: 0 }]);
const [pastedVideoId] = useStore.getState().pasteTracks();
const pastedClip = useStore.getState().clips.find((c) => c.trackId === pastedVideoId)!;
assert.ok(pastedClip);
assert.equal(useStore.getState().audios.length, 1);
console.log('PASS video track paste keeps linked audio');
