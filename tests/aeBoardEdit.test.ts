import { setTrackFixture, trackNumber } from './trackFixtures';
(globalThis as any).window = globalThis;
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

import { makeClip, useStore, type Media } from '../src/store';
import { usePrefs } from '../src/prefs';
import { DEFAULT_OPTIONS, RECIPES } from '../src/engine/autoEdit';
import { planBoard, songSource, type MusicSource, type Prep } from '../src/engine/autoEditApply';
import { buildTake, putTake, takeById } from '../src/engine/takes';
import { songClip, TAKE_STYLE, useAutoEdit } from '../src/engine/autoEditSettings';
import { editBoard, moveBoardCut, refreshBoardView, stablePlan, useAeBoardEdit } from '../src/engine/aeBoardEdit';
import { resetHistory, undo } from '../src/engine/history';
import { beatSeconds, secondsBeat, beatTimelineTime, timelineTimeBeat, beatRulerSteps } from '../src/ui/aeboard/beatView';
import { overlaysForLane, pinBoardShot, readRowHeights, replaceBoardShot } from '../src/ui/aeboard/trackLayout';
import { preserveOverlayLanes, preserveTransitions, splitTrSpan, splitZone } from '../src/engine/aeBoardSplit';
import { packProject } from '../src/engine/project';
import { validateProject } from '../src/engine/projectValidate';
import { seedPeaks } from './mediaCacheFixture';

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
    duration: 16, hasAudio: true };
  seedPeaks('music', peaks);
  const image = (id: string): Media => ({ id, name: id, kind: 'image', url: '', width: 1920, height: 1080,
    duration: 0, hasAudio: false });
  const song = { mediaId: 'music', a: 0, b: 16 };
  setTrackFixture({ media: [songMedia, image('a'), image('b')], clips: [], audios: [], effects: [],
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
  const moved = moveBoardCut({ ...initial.board, cuts: [{ b: 4, pin: true }], tr: [{ b: 4, moduleId: 'tr-crashzoom', beats: 2 }],
    speeds: [{ b0: 4, variant: 'rewindToCut' }] }, 4, 5);
  const cutRemoved = planBoard(prep, { ...moved!, cuts: [], tr: moved!.tr }).board;
  assert(!cutRemoved.tr?.length, 'planning a deleted cut drops its transition pin');
  assert(moved?.tr?.[0].b === 5 && moved.speeds?.[0].b0 === 5, '切點移動帶著轉場與變速指定');
  const speedPinned = { ...initial.board, speeds: [{ b0: initial.plan.shots[0].b0, variant: null as null }] };
  assert(planBoard(prep, speedPinned, { shots: true }).board.speeds?.[0].variant === null &&
    !planBoard(prep, speedPinned, { all: true }).board.speeds, '一般重抽保留變速指定，全部重抽清掉');
  const replaced = replaceBoardShot(initial.board, initial.plan.shots[0].b0, image('b'), 2);
  const focusedBoard = { ...initial.board, shots: [{ b0: 0, mediaId: 'a', in: 0,
    focus: { t: 0, x: .5, y: .5, w: .2, h: .2 } }] };
  assert(!pinBoardShot(focusedBoard, 0, 'b', 0).shots[0].focus &&
    !pinBoardShot(focusedBoard, 0, 'a', 1).shots[0].focus &&
    !replaceBoardShot(focusedBoard, 0, image('b'), 2)?.shots[0].focus,
    '換素材、影片起點或拖入新素材會清除對焦');
  assert(replaced?.shots.some((shot) => shot.b0 === initial.plan.shots[0].b0 && shot.mediaId === 'b' && shot.in === 0) &&
    initial.board.shots !== replaced.shots && !replaceBoardShot(initial.board, 0, songMedia, 2),
    '拖素材替換只寫入有效的影像鏡頭 pin');
  const video = { ...image('video'), kind: 'video' as const, duration: 3 };
  assert(!!replaceBoardShot(initial.board, 0, video, 2) && !replaceBoardShot(initial.board, 0, video, 4),
    '影片必須足夠覆蓋鏡頭且從零開始');
  // 一版 = 自己的小時間軸；主時間軸上一塊指向它
  useAutoEdit.setState({ takes: [] });
  putTake(buildTake('old', 'v', { clips: [makeClip({ mediaId: 'a', start: 0, duration: 1, trackId: 'video-0' })], effects: [],
    audios: [songClip(song, 0, 'old-audio')], anims: [] }, 0));
  setTrackFixture({ clips: [makeClip({ mediaId: '', nest: 'old', start: 10, duration: 1, track: 0 })], audios: [] });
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

  const locked = { ...initial.board, locks: ['cuts', 'shots', 'tr', 'fx-locked'] };
  const oldPlan = useAeBoardEdit.getState().plan!;
  const oldBoard = useAeBoardEdit.getState().board!;
  for (const flags of [{ cuts: true, shots: true, tr: true, fx: true }, { all: true }]) {
    assert(await editBoard(locked, flags), '鎖定後可重抽');
    const result = useAeBoardEdit.getState();
    assert(JSON.stringify(result.board?.cuts) === JSON.stringify(oldBoard.cuts) &&
      JSON.stringify(result.plan?.shots) === JSON.stringify(oldPlan.shots), '重抽保留鎖定切點與鏡頭');
    assert(JSON.stringify(result.plan?.shots.map((s) => s.transition)) === JSON.stringify(oldPlan.shots.map((s) => s.transition)) &&
      result.board?.locks?.includes('fx-locked'), '重抽保留轉場與鎖定狀態');
  }

  const speedLock = { ...initial.board, locks: ['speed'], speeds: [{ b0: initial.plan.shots[0].b0, variant: null as null }] };
  useAutoEdit.setState({ song: { ...song, board: speedLock, plan: initial.plan } });
  useAeBoardEdit.setState({ board: speedLock, plan: initial.plan, prep });
  assert(await editBoard(speedLock, { all: true }) && useAeBoardEdit.getState().board?.speeds?.[0].variant === null,
    '全部重抽保留鎖住的變速列指定');

  for (const row of ['tr', 'speed', 'pops'] as const) {
    const board = { ...initial.board, locks: [row], tr: [{ b: 4, moduleId: 'tr-crashzoom', beats: 1 }],
      speeds: [{ b0: 4, variant: null as null }], pops: [] };
    useAutoEdit.setState({ song: { ...song, board, plan: initial.plan } });
    useAeBoardEdit.setState({ board, plan: initial.plan, prep });
    const change = row === 'tr' ? { tr: [{ b: 4, moduleId: 'tr-push', beats: 1 }] } :
      row === 'speed' ? { speeds: [{ b0: 4, variant: 'rewindToCut' as const }] } :
        { pops: [{ b0: 0, b1: 4, variant: 'step' as const, mediaId: 'a', cx: .5, cy: .5 }] };
    assert(!await editBoard({ ...board, ...change }) && useAeBoardEdit.getState().board === board,
      `locked ${row} row rejects direct edits`);
  }

  const rule = (id: string) => ({ id, moduleId: 'fx-shake', on: true, when: 'beat' as const,
    every: 1 as const, levels: [0 as const, 1 as const, 2 as const], chance: 1 });
  const fxRules = [rule('fx-a'), { ...rule('fx-b'), moduleId: 'fx-vignette' }];
  useAutoEdit.setState({ song: { ...song, zones: [] }, rules: fxRules });
  // Legacy per-item board behavior is exercised without generated zone blocks.
  prep.song = { ...song, zones: [] };
  const fxInitial = planBoard(prep);
  assert(fxInitial.plan.overlays.some((o) => o.lane === 0) && fxInitial.plan.overlays.some((o) => o.lane === 1),
    `測試版產生兩層特效 ${JSON.stringify(fxInitial.plan.overlays.map((o) => o.lane))}`);
  const fxBoard = { ...fxInitial.board, locks: ['fx-a'] };
  useAutoEdit.setState({ song: { ...song, board: fxBoard, plan: fxInitial.plan }, rules: [fxRules[0], { ...fxRules[1], chance: 0 }] });
  useAeBoardEdit.setState({ board: fxBoard, plan: fxInitial.plan, prep });
  for (const flags of [{ cuts: true, shots: true, tr: true, fx: true }, { all: true }]) {
    assert(await editBoard(fxBoard, flags), '特效鎖定後可重抽');
    const overlays = useAeBoardEdit.getState().plan!.overlays;
    assert(JSON.stringify(overlays.filter((o) => o.lane === 0)) === JSON.stringify(fxInitial.plan.overlays.filter((o) => o.lane === 0)) &&
      overlays.every((o) => o.lane !== 1), '兩種重抽都保留鎖定特效層並更新未鎖定層');
  }
  const saved = packProject(useStore.getState());
  const newBoard = { ...useAutoEdit.getState().song!.board!, shots: focusedBoard.shots,
    tr: [{ b: 4, moduleId: 'tr-crashzoom', beats: 1 }],
    speeds: [{ b0: 0, variant: null as null }, { b0: 4, variant: 'rewindToCut' as const, intensity: 0.6 }],
    locks: ['tr', 'speed', 'pops'] };
  useAutoEdit.setState({ song: { ...useAutoEdit.getState().song!, board: newBoard } });
  const beatClip = makeClip({ id: 'saved-beat', mediaId: 'a', start: 0, duration: 2,
    remap: { moduleId: 'remap-beat', params: {}, beat: { variant: 'rewindToCut', intensity: .7, beatTimes: [0, .5, 1, 1.5, 2] } } });
  setTrackFixture({ clips: [...useStore.getState().clips, beatClip] });
  const withPins = packProject(useStore.getState());
  const loadedPins = validateProject(JSON.parse(JSON.stringify({ ...withPins, clips: [useStore.getState().clips.find((c) => c.id === beatClip.id)!],
    autoEdit: { ...withPins.autoEdit, takes: [], lastTake: null } })));
  assert(JSON.stringify(loadedPins.autoEdit?.song?.board?.locks) === JSON.stringify(newBoard.locks) &&
    JSON.stringify(loadedPins.clips.find((c) => c.id === beatClip.id)?.remap.beat) === JSON.stringify(beatClip.remap.beat),
    'project round-trip keeps board locks and clip beat remap');
  // 高潮設定跟其他風格設定一樣跟著每一版存（AeTake.style）
  assert((TAKE_STYLE as readonly string[]).includes('peak'), '高潮設定跟著每一版存');
  assert(JSON.stringify(loadedPins.autoEdit?.song?.board?.tr) === JSON.stringify(newBoard.tr) &&
    JSON.stringify(loadedPins.autoEdit?.song?.board?.speeds) === JSON.stringify(newBoard.speeds), '單切點轉場與變速指定專案存讀');
  assert(JSON.stringify(loadedPins.autoEdit?.song?.board?.shots[0].focus) === JSON.stringify(focusedBoard.shots[0].focus),
    '專案存讀保留鏡頭對焦');
  const loaded = validateProject(JSON.parse(JSON.stringify({ ...saved, clips: [],
    autoEdit: { ...saved.autoEdit, takes: [], lastTake: null } })));
  assert(loaded.autoEdit?.song?.board?.locks?.[0] === 'fx-a', '專案存讀保留編排列鎖');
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

{
  const zone = { id: 'zone-a', t0: 0, t1: 8, tr: ['fade'], trRate: .5, fxRate: .75,
    rules: [{ id: 'fx-a', moduleId: 'fx-shake', on: true, when: 'beat' as const, every: 1 as const,
      levels: [1 as const], chance: .5 }] };
  const [left, right] = splitZone(zone, 4, 'zone-b', () => 'fx-b');
  assert(left.t1 === right.t0 && right.id === 'zone-b' && right.tr === zone.tr && right.trRate === zone.trRate &&
    right.rules?.[0].id === 'fx-b' && left.rules?.[0].id === 'fx-a', '分段分割保留設定並更新第二段 id');
  const span = { b0: 0, b1: 8, ids: ['fade'], rate: .5, beats: 2, w: { fade: 3 }, seed: 11 };
  const [a, b] = splitTrSpan(span, 4);
  assert(a.b1 === b.b0 && b.b1 === 8 && b.ids === span.ids && b.rate === span.rate && b.beats === span.beats &&
    b.w === span.w && b.seed === span.seed, '轉場分割保留全部設定');
  const old = { shots: [{ b0: 0, transition: undefined }, { b0: 4, transition: { moduleId: 'fade' } }], overlays: [{ lane: 0, b0: 0, b1: 8 }] } as any;
  const replanned = { shots: [{ b0: 0, transition: { moduleId: 'wipe' } }, { b0: 4, transition: undefined }], overlays: [] } as any;
  const kept = preserveTransitions(old, replanned, [0, 8]);
  assert(JSON.stringify(kept.shots.map((s) => s.transition)) === JSON.stringify(old.shots.map((s: any) => s.transition)) &&
    kept.overlays === old.overlays, '分割區間保留已畫出的轉場與特效');
  const oldFx = { overlays: [{ lane: 0, b0: 0, b1: 4, moduleId: 'a' }, { lane: 1, b0: 0, b1: 4, moduleId: 'b' }] } as any;
  const newFx = { overlays: [{ lane: 0, b0: 4, b1: 8, moduleId: 'a' }, { lane: 1, b0: 4, b1: 8, moduleId: 'b' }] } as any;
  const mixed = preserveOverlayLanes(oldFx, newFx, [{ id: 'locked-fx' }, { id: 'open-fx' }], ['locked-fx']);
  assert(mixed.overlays[0] === oldFx.overlays[0] && mixed.overlays[1] === newFx.overlays[1],
    '鎖定特效層保留方塊，未鎖定層仍可重抽');
}
