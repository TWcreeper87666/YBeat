(globalThis as any).window = globalThis;
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

import { makeClip, useStore, type Media } from '../src/store';
import { usePrefs } from '../src/prefs';
import { DEFAULT_OPTIONS, RECIPES } from '../src/engine/autoEdit';
import { planBoard, songSource, type MusicSource, type Prep } from '../src/engine/autoEditApply';
import { buildTake, putTake, takeById } from '../src/engine/takes';
import { songClip, useAutoEdit } from '../src/engine/autoEditSettings';
import { editBoard, refreshBoardView, stablePlan, useAeBoardEdit } from '../src/engine/aeBoardEdit';
import { resetHistory, undo } from '../src/engine/history';
import { beatSeconds, secondsBeat, beatTimelineTime, timelineTimeBeat, beatRulerSteps } from '../src/ui/aeboard/beatView';
import { overlaysForLane, readRowHeights, replaceBoardShot } from '../src/ui/aeboard/trackLayout';

const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); console.log(`PASS ${message}`); };
const fake = { beats: Array.from({ length: 16 }, () => ({})), time: (i: number) => i * .5 } as MusicSource;
assert(beatSeconds(fake, 2.25) === 1.125 && secondsBeat(fake, 1.125) === 2.25, '小數拍號與秒數雙向換算');
assert(beatTimelineTime(fake, 2.25, 13) === 14.125 && timelineTimeBeat(fake, 14.125, 13) === 2.25,
  '歌片段不從零開始時的時間軸換算');
assert(readRowHeights('{"music":8,"fx-a":57,"bad":"x"}').music === 20 &&
  readRowHeights('{"music":8,"fx-a":57,"bad":"x"}')['fx-a'] === 57 &&
  !('bad' in readRowHeights('{"music":8,"fx-a":57,"bad":"x"}')), '軌道高度最低 20 並略過無效值');
assert(overlaysForLane({ overlays: [{ b0: 0, b1: 1, moduleId: 'a', lane: 0 },
  { b0: 1, b1: 2, moduleId: 'b', lane: 1 }, { b0: 2, b1: 3, moduleId: 'c' }] }, 1).length === 1,
  '特效方塊只對應規則的 lane');
assert(beatRulerSteps(100).major === 1 && beatRulerSteps(100).minor === .125 &&
  beatRulerSteps(4).major === 16 && beatRulerSteps(4).minor === 2 &&
  beatRulerSteps(.1).major * .1 >= 64,
  '尺規縮放時主刻度保留標籤間距且次刻度至少 6px');

async function main() {
  usePrefs.setState({ aiBeats: false });
  const peaks = Array.from({ length: 1600 }, (_, i) => i % 50 === 0 ? 1 : 0);
  const songMedia: Media = { id: 'music', name: 'music', kind: 'audio', url: '', width: 0, height: 0,
    duration: 16, thumb: '', hasAudio: true, peaks, peaksPerSec: 100 };
  const image = (id: string): Media => ({ id, name: id, kind: 'image', url: '', width: 1920, height: 1080,
    duration: 0, thumb: '', hasAudio: false });
  const song = { mediaId: 'music', a: 0, b: 16 };
  useStore.setState({ media: [songMedia, image('a'), image('b')], clips: [], audios: [], effects: [],
    tracks: { video: [{}], fx: [{}], audio: [{}] } });
  useAutoEdit.setState({ song, pick: 'all', popOn: false, speedOn: false });
  const source = songSource(useStore.getState(), song);
  assert(!!source && source.beats.length >= 8, '測試音樂可提供節拍');
  const n = source!.beats.length;
  const music = { energy: Array(n).fill(.4), level: Array(n).fill(1),
    sections: [{ b0: 0, b1: n, energy: .4, kind: 'body' as const }], drops: [], accents: [] };
  const prep = { key: 'test', signature: 'test', song, music, raw: music, pops: false, media: [image('a'), image('b')],
    frames: [], extra: new Map(), opts: { ...DEFAULT_OPTIONS, transitions: [], accents: [], dropHit: null,
      kenBurns: false, rules: [], pops: undefined, speed: undefined }, popWhy: {}, recipe: RECIPES.rhythm, n } as Prep;
  const initial = planBoard(prep);
  const replaced = replaceBoardShot(initial.board, initial.plan.shots[0].b0, image('b'), 2);
  assert(replaced?.shots.some((shot) => shot.b0 === initial.plan.shots[0].b0 && shot.mediaId === 'b' && shot.in === 0) &&
    initial.board.shots !== replaced.shots && !replaceBoardShot(initial.board, 0, songMedia, 2),
    '拖素材替換只寫入有效的影像鏡頭 pin');
  const video = { ...image('video'), kind: 'video' as const, duration: 3 };
  assert(!!replaceBoardShot(initial.board, 0, video, 2) && !replaceBoardShot(initial.board, 0, video, 4),
    '影片必須足夠覆蓋鏡頭且從零開始');
  // 一版 = 自己的小時間軸；主時間軸上一塊指向它
  useAutoEdit.setState({ takes: [] });
  putTake(buildTake('old', 'v', { clips: [makeClip({ mediaId: 'a', start: 0, duration: 1, track: 0 })], effects: [],
    audios: [songClip(song, 0, 'old-audio')], anims: [] }, 0));
  useStore.setState({ clips: [makeClip({ mediaId: '', nest: 'old', start: 10, duration: 1, track: 0 })], audios: [] });
  useAutoEdit.setState({ song: { ...song, board: initial.board, plan: initial.plan }, lastTake: { id: 'old', sig: '' } });
  useAeBoardEdit.setState({ prep: null, view: null, board: null, plan: null });
  refreshBoardView();
  assert(useAeBoardEdit.getState().prep === null && useAeBoardEdit.getState().view?.n === n &&
    useAeBoardEdit.getState().board === initial.board && useAeBoardEdit.getState().plan === initial.plan,
    'saved plan supplies board view without preparation');
  useAeBoardEdit.setState({ prep, board: initial.board, plan: initial.plan });
  resetHistory();
  const beforeTakes = useAutoEdit.getState().takes;
  const beforeClips = JSON.stringify(takeById('old')?.clips.map((c) => c.mediaId));
  const beforeBoard = useAutoEdit.getState().song?.board;
  const beforePlan = useAutoEdit.getState().song?.plan;
  const first = initial.plan.shots[0];
  const nextMedia = first.mediaId === 'a' ? 'b' : 'a';
  const changed = await editBoard({ ...initial.board, shots: [{ b0: first.b0, mediaId: nextMedia }] });
  assert(changed && useAutoEdit.getState().song?.board !== beforeBoard &&
    useAutoEdit.getState().song?.plan !== beforePlan, '編排寫入 board 和 plan');
  assert(useAutoEdit.getState().takes !== beforeTakes && !!takeById('old')?.clips.some((c) => c.mediaId === nextMedia),
    '編排套用到那一版');
  undo();
  assert(useAutoEdit.getState().song?.board === beforeBoard && useAutoEdit.getState().song?.plan === beforePlan &&
    useAeBoardEdit.getState().plan === beforePlan && JSON.stringify(takeById('old')?.clips.map((c) => c.mediaId)) === beforeClips,
    '一次復原同時還原 board、plan 與那一版');
}
main().catch((e) => { console.error(e); process.exitCode = 1; });

// 只改動到的：換一個鏡頭的素材，其他鏡頭照舊（抽素材是照順序的，重排會連後面一起換掉）
{
  const shot = (b0: number, b1: number, mediaId: string) => ({ b0, b1, mediaId, in: 0 });
  const plan = (ids: string[]) => ({ seed: 1, seeds: { cuts: 1, shots: 1, tr: 1, fx: 1 }, recipe: 'x', shots: ids.map((id, i) => shot(i * 4, i * 4 + 4, id)), overlays: [], pops: [] });
  const ob = { n: 12, seeds: { cuts: 1, shots: 1, tr: 1, fx: 1 }, cuts: [{ b: 4 }, { b: 8 }], shots: [] };
  const nb = { ...ob, shots: [{ b0: 4, mediaId: 'X' }] };
  const merged = stablePlan(plan(['a', 'b', 'c']) as any, plan(['p', 'X', 'q']) as any, ob as any, nb as any, {});
  if (merged.shots.map((s) => s.mediaId).join() !== 'a,X,c') throw new Error(`只換指定的那一個：${merged.shots.map((s) => s.mediaId)}`);
  const rerolled = stablePlan(plan(['a', 'b', 'c']) as any, plan(['p', 'X', 'q']) as any, ob as any, nb as any, { shots: true });
  if (rerolled.shots.map((s) => s.mediaId).join() !== 'p,X,q') throw new Error('重抽鏡頭照新的');
  console.log('PASS 只改動到的鏡頭，其他照舊');
}
