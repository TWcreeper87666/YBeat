(globalThis as any).window = globalThis;
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

import { makeClip, useStore, type Media } from '../src/store';
import { usePrefs } from '../src/prefs';
import { DEFAULT_OPTIONS, RECIPES } from '../src/engine/autoEdit';
import { planBoard, songSource, takeSig, type MusicSource, type Prep } from '../src/engine/autoEditApply';
import { songClip, useAutoEdit } from '../src/engine/autoEditSettings';
import { editBoard, useAeBoardEdit } from '../src/engine/aeBoardEdit';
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
  const prep = { key: 'test', signature: 'test', song, music, media: [image('a'), image('b')],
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
  const oldClip = makeClip({ mediaId: 'a', start: 10, duration: 1, take: 'old' });
  const oldAudio = songClip(song, 10, 'old-audio', 'old');
  useStore.setState({ clips: [oldClip], audios: [oldAudio] });
  useAutoEdit.setState({ song: { ...song, board: initial.board },
    lastTake: { id: 'old', sig: takeSig(useStore.getState(), 'old') } });
  useAeBoardEdit.setState({ prep, board: initial.board, plan: initial.plan });
  resetHistory();
  const beforeClips = useStore.getState().clips;
  const beforeBoard = useAutoEdit.getState().song?.board;
  const first = initial.plan.shots[0];
  const nextMedia = first.mediaId === 'a' ? 'b' : 'a';
  const changed = await editBoard({ ...initial.board, shots: [{ b0: first.b0, mediaId: nextMedia }] });
  assert(changed && useAutoEdit.getState().song?.board !== beforeBoard, '編排寫入 board');
  assert(useStore.getState().clips !== beforeClips && useStore.getState().clips.some((c) => c.mediaId === nextMedia),
    '編排套用到時間軸');
  undo();
  assert(useAutoEdit.getState().song?.board === beforeBoard && useStore.getState().clips === beforeClips,
    '一次復原同時還原 board 與 clips');
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
