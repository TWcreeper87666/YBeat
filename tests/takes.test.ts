import { setTrackFixture, trackNumber } from './trackFixtures';
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
console.warn = () => {};
import { strict as assert } from 'node:assert';
import { makeAudio, makeClip, useStore, type FxItem } from '../src/store';
import { openTake, useAutoEdit } from '../src/engine/autoEditSettings';
import { buildTake, nestedAudios, putTake, takeById, withNestedAudios } from '../src/engine/takes';
import { expandBlock } from '../src/engine/takeExpand';
import { resetHistory, undo } from '../src/engine/history';
import { useSession } from '../src/sessionStore';
import { setTakeScope, useTakeScope } from '../src/ui/takeScope';

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const fx = (id: string, start: number, duration: number, track: number) => ({ id, moduleId: 'fx-flash', params: {}, start, duration, trackId: `fx-${track}` } as FxItem);

// 一版：時間從 at 起算、軌道依層排好（特效軌在影片軌上方）、長度 = 最後一個東西的結尾
const take = buildTake('t', 'v', {
  clips: [makeClip({ id: 'c1', mediaId: 'm', start: 10, duration: 2, trackId: 'v0' }), makeClip({ id: 'c2', mediaId: 'm', start: 12, duration: 2, trackId: 'v0' })],
  effects: [fx('e1', 11, 1, 3)],
  audios: [makeAudio({ id: 'a1', mediaId: 'song', trackId: 'a0', start: 10, duration: 4, in: 5 })],
  anims: [],
}, 10);
assert.equal(take.duration, 4);
assert.equal(take.clips[0].start, 0);
assert.equal(take.effects[0].trackId, take.tracks.fx[0].id);
assert.equal(take.tracks.video.length, 1);
assert.equal(take.tracks.fx[0].level, 1);
console.log('PASS 產生的東西變成一版（從 0 開始）');

// 播放範圍：一塊只播 1~3 秒，放在主時間軸 20 秒
const block = makeClip({ id: 'b', mediaId: '', nest: 't', start: 20, duration: 2, in: 1, trackId: 'video-0' });
const [a] = nestedAudios(block, take);
assert.ok(near(a.start, 20) && near(a.duration, 2) && near(a.in, 6), `聲音照播放範圍切：${a.start} ${a.duration} ${a.in}`);
assert.equal(nestedAudios(block, take, true).length, 0);
console.log('PASS 一塊的聲音照播放範圍切、換成主時間軸時間');

useAutoEdit.setState({ takes: [] });
putTake(take);
assert.ok(takeById('t'));
setTrackFixture({ clips: [block], audios: [], effects: [], anims: [], tracks: { video: [{}], fx: [], audio: [{}] } });
assert.equal(withNestedAudios(useStore.getState()).length, 1);
console.log('PASS 混音 / 節拍看得到一塊裡的聲音');

// 分頁播放頭：主播放頭落在巢狀片段時對應到該版；離開後各版保留自己的位置。
{
  setTrackFixture({ tracks: { video: [{}, {}, {}], fx: [], audio: [{}] } });
  const lower = makeClip({ id: 'lower', mediaId: '', nest: 't', start: 20, duration: 3, in: 1, trackId: 'video-0' });
  const upper = makeClip({ id: 'upper', mediaId: '', nest: 't', start: 20, duration: 3, in: 5, trackId: 'video-2' });
  useSession.setState({ time: 21 });
  setTakeScope('t', [lower, upper]);
  assert.equal(useTakeScope.getState().time, 6, '重疊時選最上層，使用 renderer 的 in + local 換算');
  useTakeScope.getState().setTime(8);
  setTakeScope(null, [lower, upper]);
  assert.equal(useSession.getState().time, 21, '離開不更動主播放頭');
  setTakeScope('other', []);
  useTakeScope.getState().setTime(3);
  setTakeScope('t', []);
  assert.equal(useTakeScope.getState().time, 8, '回到原版恢復記住的時間');
  setTakeScope('other', []);
  assert.equal(useTakeScope.getState().time, 3, '另一版也保留自己的時間');
  setTakeScope(null, []);
  setTrackFixture({ tracks: { video: [{}], fx: [], audio: [{}] } });
  console.log('PASS 分頁播放頭對應最上層巢狀片段、各版記憶、主播放頭不變');
}

// 展開：從那一塊的軌道往下新增軌道，範圍外的切掉，那一版不動，一步復原
resetHistory();
assert.ok(expandBlock('b'));
let s = useStore.getState();
assert.ok(!s.clips.some((c) => c.id === 'b'), '那一塊拿掉');
assert.equal(s.tracks.video.length, 2);
assert.equal(s.tracks.fx.length, 1);
const shots = s.clips.filter((c) => !c.nest).sort((x, y) => x.start - y.start);
assert.equal(shots.length, 2);
assert.ok(near(shots[0].start, 20) && near(shots[0].duration, 1), `第一個鏡頭只留範圍內：${shots[0].start} ${shots[0].duration}`);
assert.ok(near(shots[1].start, 21) && near(shots[1].duration, 1), `第二個鏡頭只留範圍內：${shots[1].start} ${shots[1].duration}`);
assert.ok(shots.every((c) => c.trackId === s.tracks.video[0].id), '那一版第 1 軌 = 新增的第 1 軌');
assert.equal(s.effects.length, 1);
assert.ok(near(s.audios[0].start, 20) && near(s.audios[0].duration, 2));
assert.ok(takeById('t'), '那一版還在');
undo();
s = useStore.getState();
assert.ok(s.clips.some((c) => c.id === 'b') && s.tracks.video.length === 1, '一步復原');
console.log('PASS 展開：往下新增軌道、範圍外切掉、一步復原');

// 每一版各自記住歌 / 編排 / 風格：切回去時載回來
{
  const song = (mediaId: string) => ({ mediaId, a: 0, b: 10 });
  useAutoEdit.setState({ takes: [], lastTake: null, song: null });
  putTake(buildTake('A', 'A', { clips: [], effects: [], audios: [], anims: [] }, 0));
  putTake(buildTake('B', 'B', { clips: [], effects: [], audios: [], anims: [] }, 0));
  openTake('A');
  useAutoEdit.setState({ song: song('songA'), popOn: false });
  openTake('B');
  useAutoEdit.setState({ song: song('songB'), popOn: true });
  assert.equal(takeById('A')?.song?.mediaId, 'songA');
  assert.equal(takeById('A')?.style?.popOn, false);
  openTake('A');
  assert.equal(useAutoEdit.getState().song?.mediaId, 'songA');
  assert.equal(useAutoEdit.getState().popOn, false);
  assert.equal(takeById('B')?.song?.mediaId, 'songB', '切走不會蓋掉另一版');
  console.log('PASS 每一版各自記住歌 / 風格，切回去載回來');
}

// 時間壞掉的東西不放進一版：長度照樣算得出來
{
  const t = buildTake('nan', 'v', { clips: [makeClip({ mediaId: 'm', start: 0, duration: 2 }), makeClip({ mediaId: 'm', start: NaN, duration: 1 })],
    effects: [fx('f', 1, NaN, 0)], audios: [], anims: [] }, 0);
  assert.equal(t.clips.length, 1);
  assert.equal(t.effects.length, 0);
  assert.ok(near(t.duration, 2));
  console.log('PASS 時間壞掉的東西不放進一版');
}
