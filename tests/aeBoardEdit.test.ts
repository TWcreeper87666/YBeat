import { setTrackFixture } from './trackFixtures';
(globalThis as any).window = globalThis;
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

import { useStore, type Media } from '../src/store';
import { usePrefs } from '../src/prefs';
import { DEFAULT_OPTIONS, RECIPES } from '../src/engine/autoEdit';
import { footageSignature, planBoard, songSource, songZones, zoneOptions, type MusicSource, type Prep } from '../src/engine/autoEditApply';
import { STYLES } from '../src/engine/autoEditStyles';
import { allAeFootage, linkTemplateEntrances, saveMyStyle, songFromTemplate, styleSettings, useAutoEdit, type MyStyle } from '../src/engine/autoEditSettings';
import { applyTemplate, blockLocked, deleteZone, mergeZone, moveZoneBoundary, evenCuts, clearFixedRange, rerollJointCard, rerollZone, splitZone, zoneBoundaryBeat, zoneTemplate } from '../src/engine/aeBlocks';
import { beatSeconds, secondsBeat } from '../src/ui/aeboard/beatView';
import { pinBoardShot } from '../src/ui/aeboard/trackLayout';
import { keepPlanMedia, replaceJointMaskPlan, rerollSongJoints, setBoardShotPinned, splicePlanSegments, useAeBoardEdit } from '../src/engine/aeBoardEdit';
import { buildTake } from '../src/engine/takes';
import { seedPeaks } from './mediaCacheFixture';
import { beginHistoryTransaction, endHistoryTransaction, undo } from '../src/engine/history';

const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); console.log(`PASS ${message}`); };
const originalWeights = { fade: 1, wipe: 1 };
useAutoEdit.getState().set({ pools: [{ id: 'undo-pool', kind: 'tr', name: 'Undo', w: originalWeights }] });
beginHistoryTransaction();
useAutoEdit.getState().set({ pools: [{ id: 'undo-pool', kind: 'tr', name: 'Undo', w: { fade: 3, wipe: 1 } }] });
endHistoryTransaction(true);
undo();
assert(useAutoEdit.getState().pools?.[0].w === originalWeights, 'pool weight undo restores original object and values');
useAutoEdit.setState({ pools: undefined });
const fake = { beats: Array.from({ length: 16 }, () => ({})), time: (i: number) => i * .5 } as MusicSource;
assert(beatSeconds(fake, 2.25) === 1.125 && secondsBeat(fake, 1.125) === 2.25, 'fractional beat conversion');

usePrefs.setState({ aiBeats: false });
const songMedia: Media = { id: 'music', name: 'music', kind: 'audio', url: '', width: 0, height: 0, duration: 16, hasAudio: true };
const image = (id: string): Media => ({ id, name: id, kind: 'image', url: '', width: 1920, height: 1080, duration: 0, hasAudio: false });
seedPeaks('music', Array.from({ length: 1600 }, (_, i) => i % 50 === 0 ? 1 : 0));
const song = { mediaId: 'music', a: 0, b: 16 };
setTrackFixture({ media: [songMedia, image('a'), image('b')], clips: [], audios: [], effects: [], tracks: { video: [{}], fx: [{}], audio: [{}] } });
useAutoEdit.setState({ song, pick: 'all', popOn: false, speedOn: false });
const source = songSource(useStore.getState(), song)!;
const n = source.beats.length;
const music = { energy: Array(n).fill(.4), level: Array(n).fill(1), sections: [{ b0: 0, b1: n, energy: .4, kind: 'body' as const }], drops: [], accents: [] };
const priorStyle = useAutoEdit.getState();
assert(styleSettings('calm').speedOn === false && styleSettings('rhythm').speedOn === true &&
  styleSettings('rhythm').speedVariants?.[0] === 'beatPulse' && styleSettings('velocity').speedsPer32 === 4,
  'switching built-in styles resets speed type and speed controls');
useAutoEdit.setState({ recipe: 'burst', params: RECIPES.burst, peak: STYLES.burst.peak, speedVariants: ['beatPulse'] });
const half = Math.floor(n / 2);
const rising = { ...music, sections: [
  { b0: 0, b1: half, energy: .4, kind: 'body' as const },
  { b0: half, b1: n, energy: .9, kind: 'body' as const },
] };
const inferredBurst = songZones(song, source.beats, rising, RECIPES.burst).list;
assert(inferredBurst[0].speed.w.beatPulse === 1 && inferredBurst[1].speed.w.rewindToCut === 1,
  'burst style uses rewind to cut in an energy rise even without a drop label');
useAutoEdit.setState({ recipe: priorStyle.recipe, params: priorStyle.params, peak: priorStyle.peak, speedVariants: priorStyle.speedVariants });
const prep = { key: 'test', signature: 'test', song, music, raw: music, pops: false, media: [image('a'), image('b')], frames: [], extra: new Map(),
  opts: { ...DEFAULT_OPTIONS, transitions: [], accents: [], dropHit: null, kenBurns: false, rules: [], pops: undefined, speed: undefined },
  popWhy: {}, recipe: RECIPES.rhythm, n } as Prep;
const first = planBoard(prep);
assert(Object.keys(first.board).sort().join(',') === 'n,shots', 'new board stores only count and shot pins');
const pinned = pinBoardShot(first.board, first.plan.shots[0].b0, 'b', 0);
const second = planBoard(prep, pinned);
assert(second.board.shots[0].mediaId === 'b' && second.plan.shots[0].mediaId === 'b', 'shot pin picks dropped media');
const oldMasks = { ...first.plan, pops: [
  { b0: 2, b1: 4, variant: 'step' as const, mediaId: 'a', extraMediaIds: ['b'], cx: 0, cy: 0 },
  { b0: 8, b1: 10, variant: 'step' as const, mediaId: 'b', cx: 0, cy: 0 },
] };
const replannedMasks = { ...first.plan, pops: [
  { b0: 2, b1: 4, variant: 'step' as const, mediaId: 'c', extraMediaIds: ['d'], cx: 0, cy: 0 },
  { b0: 8, b1: 10, variant: 'step' as const, mediaId: 'c', cx: 0, cy: 0 },
] };
const maskPrep = { ...prep, media: [image('a'), image('b'), image('c'), image('d')] };
const changedFirst = replaceJointMaskPlan(oldMasks, replannedMasks, maskPrep, 4, 0);
assert(changedFirst.pops[0].mediaId === 'c' && changedFirst.pops[0].extraMediaIds?.[0] === 'b' &&
  changedFirst.pops[1] === oldMasks.pops[1] && changedFirst.shots === oldMasks.shots,
  'changing the first joint mask preserves other masks, entrances and shots');
const changedSecond = replaceJointMaskPlan(oldMasks, replannedMasks, maskPrep, 4, 1);
assert(changedSecond.pops[0].mediaId === 'a' && changedSecond.pops[0].extraMediaIds?.[0] === 'd',
  'changing a later joint mask preserves the first mask');
const jointCard = { id: 'joint', zoneId: 'z', pop: { step: 1 }, speed: {}, seed: 1,
  cutouts: [{ mediaId: 'a' }, { mediaId: 'b' }] };
const signatureWith = (card: typeof jointCard) => footageSignature(useStore.getState(),
  { ...useAutoEdit.getState(), song: { ...song, jointCards: [card] } });
assert(signatureWith(jointCard) !== signatureWith({ ...jointCard, cutouts: [{ mediaId: 'a' }, { mediaId: 'd' }] }),
  'changing a later joint mask invalidates prepared media');
const frame = { ...image('video@frame'), srcId: 'video', from: 1 };
const oldFramePrep = { ...prep, media: [...prep.media, frame], frames: [frame], extra: new Map([['video@frame', { popOnly: true }]]) } as Prep;
const framePlan = { ...oldMasks, pops: [{ ...oldMasks.pops[0], extraMediaIds: ['video@frame'] }] };
const carried = keepPlanMedia(maskPrep, oldFramePrep, framePlan);
assert(carried.media.some((m) => m.id === frame.id) && carried.frames.some((m) => m.id === frame.id) &&
  carried.extra.get(frame.id)?.popOnly === true,
  'changing a mask keeps other entrances video frames available for playback');
const jointsBefore = { ...song, zones: [{ id: 'free', t0: 0, t1: 4 }, { id: 'held', t0: 4, t1: 8, locks: ['joints'] }],
  jointCards: [
    { id: 'free-card', zoneId: 'free', pop: { step: 1 }, speed: { beatPulse: 1 }, seed: 1 },
    { id: 'held-card', zoneId: 'held', pop: { step: 1 }, speed: {}, seed: 2 },
    { id: 'locked-card', pop: { step: 1 }, speed: {}, seed: 3, locked: true as const },
  ] };
const jointsAfter = rerollSongJoints(jointsBefore, [], ['step', 'shake'], ['beatPulse', 'hitRamp'], () => .25);
assert(rerollJointCard({ id: 'empty-speed', pop: { step: 1 }, speed: {}, seed: 1 }, ['step', 'shake'], ['beatPulse', 'hitRamp'], () => .25).speed.beatPulse === 1,
  'entrance die fills an empty speed slot');
assert(jointsAfter.jointCards?.[0].pop.shake === 1 && jointsAfter.jointCards[0].speed.hitRamp === 1 && jointsAfter.jointCards[0].seed !== 1,
  'reroll all changes the entrance animation, speed and seed');
assert(jointsAfter.jointCards?.[1] === jointsBefore.jointCards[1] && jointsAfter.jointCards?.[2] === jointsBefore.jointCards[2],
  'reroll all respects section and card locks');
assert(rerollSongJoints(jointsBefore, ['joints'], ['step', 'shake'], [], () => .25) === jointsBefore,
  'reroll all respects the entrance row lock');

const take = buildTake('pin-test', 'pin-test', { clips: [], effects: [], audios: [], anims: [] }, 0);
useAutoEdit.setState({ song: { ...song, board: first.board, plan: first.plan }, takes: [take], lastTake: { id: take.id, sig: '' } });
useAeBoardEdit.setState({ board: first.board, plan: first.plan });
const beforeShots = JSON.stringify(first.plan.shots);
const takeBeforePin = useAutoEdit.getState().takes[0];
assert(setBoardShotPinned(first.plan.shots[0].b0, true), 'pin current shot');
assert(useAutoEdit.getState().song?.plan === first.plan, 'pin preserves the existing plan');
assert(JSON.stringify(useAutoEdit.getState().song?.plan?.shots) === beforeShots, 'pin preserves all other shots');
assert(useAutoEdit.getState().takes[0].clips === takeBeforePin.clips, 'pin does not replace any clip');
assert(setBoardShotPinned(first.plan.shots[0].b0, false) && useAutoEdit.getState().song?.board?.shots.length === 0 &&
  useAutoEdit.getState().song?.plan === first.plan, 'unpin keeps the current plan');

const base = zoneTemplate(useAutoEdit.getState());
assert(base.cuts.mode === 'energy', 'new zones use energy cut density');
const boundaryBeats = Array.from({ length: 16 }, (_, i) => ({ down: i % 4 === 0 }));
assert(zoneBoundaryBeat(6.8, 5, 11, boundaryBeats) === 8, 'boundary snaps to a downbeat within neighbors');
assert(zoneBoundaryBeat(10.9, 5, 11, boundaryBeats) === 8, 'boundary cannot snap beyond adjacent boundary');
assert(zoneBoundaryBeat(6.8, 5, 11, boundaryBeats, true) === 6.8125, 'Alt uses fine unsnapped movement');
const movedBoundary = moveZoneBoundary([{ ...base, id: 'a', t0: 0, t1: 8 }, { ...base, id: 'b', t0: 8, t1: 12, groupId: 'a' }, { ...base, id: 'c', t0: 12, t1: 16 }], 'b', 6);
assert(movedBoundary[0].t1 === 6 && movedBoundary[1].t0 === 6 && movedBoundary[1].groupId === 'a' && movedBoundary[2].t0 === 12, 'boundary moves both edges without changing group links');
const zone = { id: 'z', t0: 0, t1: 8, ...base, locks: ['tr'] };
assert(blockLocked(zone, 'tr') && !blockLocked(zone, 'cuts'), 'field lock is local');
const styled = applyTemplate(zone, { ...base, cuts: { mode: 'drum' as const, jitter: 0 }, tr: { w: {}, rate: 0 } });
assert(styled.cuts.mode === 'drum' && styled.tr === zone.tr, 'style respects field lock');
const rolled = rerollZone(zone, 'all');
assert(rolled.seeds.tr === zone.seeds.tr && rolled.seeds.cuts !== zone.seeds.cuts, 'reroll changes only unlocked seeds');
const opts = zoneOptions([zone], source.beats, useAutoEdit.getState(), useStore.getState(), 0, song.b);
assert(opts.zones[0].cuts?.mode === zone.cuts.mode && opts.zones[0].transitionRate === zone.tr.rate, 'planner reads zone blocks');
const randomZone = { ...zone, tr: { ...zone.tr, w: { '*': 1 } }, speed: { ...zone.speed, w: { '*': 1 } },
  fx: [{ moduleId: '*', when: 'cut' as const, chance: 1 }] };
const randomOpts = zoneOptions([randomZone], source.beats, useAutoEdit.getState(), useStore.getState(), 0, song.b);
assert(randomOpts.zones[0].transitions?.length > 1 && randomOpts.zones[0].speedBlock?.w.beatPulse === 1 &&
  randomOpts.zones[0].speedBlock?.w.rewindToCut === 1 && randomOpts.rules.length === 1 &&
  randomOpts.rules[0].moduleId !== '*', 'random block resolves to usable transitions, speeds and effects');
const split = splitZone([{ ...zone, t1: 8 }, { ...zone, id: 'next', t0: 8, t1: 12 }], 'z', 4, 'part');
assert(split.length === 3 && split[0].t1 === 4 && split[1].t0 === 4 && split[1].t1 === 8 && split[1].seeds.cuts !== zone.seeds.cuts,
  'split makes an independent zone at the playhead');
const merged = mergeZone(split, 'part');
assert(merged.length === 3 && merged[2].groupId === 'part' && merged[1].tr === split[1].tr,
  'merge links the next music segment to the selected block without losing its range');
const distant = mergeZone(split, 'z', 'next');
assert(distant.length === 3 && distant[2].groupId === 'z' && !distant[1].groupId,
  'a block can connect nonadjacent music segments');
const groupedOptions = zoneOptions(distant, source.beats, useAutoEdit.getState(), useStore.getState(), 0, song.b).zones;
assert(groupedOptions[2].cuts?.mode === groupedOptions[0].cuts?.mode &&
  groupedOptions[2].seed?.shots === distant[2].seeds.shots,
  'grouped segments share block settings but retain separate shot seeds');
const distinct = split.map((item) => item.id === 'next' ? { ...item, cuts: { mode: 'beats' as const, beats: 8, jitter: 0 } } : item);
useAutoEdit.setState({ song: { ...song, zones: distinct, board: first.board, plan: first.plan } });
const beforeLink = planBoard(prep, first.board).plan;
useAutoEdit.setState({ song: { ...song, zones: mergeZone(distinct, 'z', 'next'), board: first.board, plan: beforeLink } });
const afterLink = planBoard(prep, first.board).plan;
const linkedPlan = splicePlanSegments(beforeLink, afterLink, [[16, 24]]);
const outsideLinkedSegment = (shot: { b0: number }) => shot.b0 < 16 || shot.b0 >= 24;
assert(JSON.stringify(linkedPlan.shots.filter(outsideLinkedSegment)) === JSON.stringify(beforeLink.shots.filter(outsideLinkedSegment)) &&
  JSON.stringify(linkedPlan.shots.filter((shot) => !outsideLinkedSegment(shot))) ===
    JSON.stringify(afterLink.shots.filter((shot) => !outsideLinkedSegment(shot))),
  'linking another segment preserves shots outside that segment');
assert(linkedPlan.shots.every((shot, i) => i === 0 || Math.abs(linkedPlan.shots[i - 1].b1 - shot.b0) < 1e-6),
  'linked segment keeps continuous shot coverage');
const template = { id: 'template', name: 'template', params: RECIPES.rhythm, rules: [], trWeights: {}, density: 1, intensity: .5,
  arrangement: { a: 0, b: 12, zones: distant } } as MyStyle;
const fitted = songFromTemplate(template, { ...song, a: 2, b: 14 });
assert(fitted.zones?.length === 3 && fitted.zones[0].t0 === 2 && fitted.zones[2].t1 === 14 &&
  fitted.zones[2].groupId === fitted.zones[0].id && fitted.zones[2].id !== distant[2].id,
  'saved arrangement fits another song and retains grouped segments');
assert(fitted.jointCards?.length === 2 && fitted.jointCards.every((card, index) => card.zoneId === fitted.zones?.[index + 1].id),
  'template without saved entrance links connects its segment entrances');
const linkedTemplate = { ...template, arrangement: { ...template.arrangement!, jointCards: [
  { id: 'entrance', zoneId: distant[1].id, pop: { step: 1 }, speed: {}, seed: 7 },
] } } as MyStyle;
const linkedFit = songFromTemplate(linkedTemplate, { ...song, a: 2, b: 14 });
assert(linkedFit.jointCards?.length === 2 && linkedFit.jointCards[0].zoneId === linkedFit.zones?.[1].id &&
  linkedFit.jointCards[1].zoneId === linkedFit.zones?.[2].id,
  'saved entrance link follows the remapped segment and missing entrances are filled');
const disconnected = linkTemplateEntrances({ ...song, jointCards: [] }, distant, ['step']);
assert(disconnected.jointCards?.length === 0, 'explicitly disconnected entrances stay disconnected');
const builtinApplied = linkTemplateEntrances({ ...song, jointCards: [] }, distant, ['step'], true);
assert(builtinApplied.jointCards?.length === 2 && builtinApplied.jointCards.every((card, index) => card.zoneId === distant[index + 1].id),
  'built-in template connects entrances even after an empty card arrangement');
const looseEntrance = { id: 'existing-entrance', pop: { step: 1 }, speed: {}, seed: 7 };
const reusedEntrance = linkTemplateEntrances({ ...song, jointCards: [looseEntrance] }, distant, ['step'], true);
assert(reusedEntrance.jointCards?.length === 3 && reusedEntrance.jointCards[0].id === looseEntrance.id &&
  reusedEntrance.jointCards[0].zoneId === undefined && reusedEntrance.jointCards.slice(1).every((card) => card.id !== looseEntrance.id && !!card.zoneId),
  'built-in template preserves a loose entrance and creates new cards for empty positions');
const switchedEntrance = songFromTemplate(linkedTemplate, { ...song, jointCards: [looseEntrance] });
assert(switchedEntrance.jointCards?.length === 3 && switchedEntrance.jointCards[0].id === looseEntrance.id &&
  switchedEntrance.jointCards[0].zoneId === undefined && switchedEntrance.jointCards.slice(1).every((card) => !!card.zoneId),
  'saved template preserves the loose entrance and fills both positions');
const lockedSong = { ...song, jointCards: [looseEntrance], lockedEntrances: [1] };
const lockedBuiltin = linkTemplateEntrances(lockedSong, distant, ['step'], true);
assert(lockedBuiltin.jointCards?.length === 2 && lockedBuiltin.jointCards[0].zoneId === undefined &&
  lockedBuiltin.jointCards[1].zoneId === distant[2].id, 'locked node prevents built-in template entrance');
const lockedSaved = songFromTemplate(linkedTemplate, lockedSong);
assert(lockedSaved.lockedEntrances?.includes(1) && lockedSaved.jointCards?.filter((card) => !!card.zoneId).length === 1 &&
  lockedSaved.jointCards.find((card) => !!card.zoneId)?.zoneId === lockedSaved.zones?.[2].id,
  'locked node survives remapped zone IDs and prevents saved template entrance');
useAutoEdit.setState({ song: { ...song, zones: distant } });
saveMyStyle('full arrangement');
assert(useAutoEdit.getState().myStyles.find((style) => style.name === 'full arrangement')?.arrangement?.zones.length === 3,
  'saving a template includes the full block arrangement');
const deleted = deleteZone(split, 'part');
assert(deleted.length === 2 && deleted[0].t1 === 8 && deleted[1].id === 'next', 'delete joins the prior zone');
assert(deleteZone(split, 'z') === split, 'first zone cannot be deleted');

const video: Media = { id: 'focus-video', name: 'focus-video', kind: 'video', url: '', width: 1920, height: 1080, duration: 8, hasAudio: false };
const savedFocuses = [{ t: 1, x: .35, y: .5, w: .2, h: .3 }, { t: 5, x: .65, y: .5, w: .2, h: .3 }];
useStore.setState({ media: [songMedia, video] });
useAutoEdit.setState({ song, pick: 'list', segs: [{ id: 'focused', mediaId: video.id, a: 0, b: 8, focuses: savedFocuses }] });
const focusedFootage = allAeFootage(useStore.getState(), useAutoEdit.getState()).find((item) => item.id === `${video.id}@focused`);
assert(focusedFootage?.focuses?.length === 2, 'media segment retains multiple reusable focus points');
const focusedPlan = planBoard({ ...prep, media: [focusedFootage!], extra: new Map() }).plan;
assert(focusedPlan.shots.length > 0 && focusedPlan.shots.every((shot) => shot.focus && savedFocuses.some((point) => point.x === shot.focus?.x)),
  'reused media segment applies a saved focus point to each shot');

const even = evenCuts({ cuts: [1, 5, 9], fixedRanges: [[12, 14]] }, 4, 8, 4, 16);
assert(JSON.stringify(even.cuts) === JSON.stringify([1, 4, 5, 6, 7, 8, 9]), 'even split replaces cuts inside the range with equal parts');
assert(JSON.stringify(even.fixedRanges) === JSON.stringify([[4, 8], [12, 14]]), 'even split records a fixed range');
const evenMerged = evenCuts(even, 7, 13, 2, 16);
assert(JSON.stringify(evenMerged.fixedRanges) === JSON.stringify([[4, 14]]), 'overlapping fixed ranges merge');
const cleared = clearFixedRange(even, 5);
assert(JSON.stringify(cleared.cuts) === JSON.stringify([1, 4, 8, 9]) && cleared.fixedRanges.length === 1, 'restore auto cuts keeps range ends only');
