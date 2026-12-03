import { setTrackFixture } from './trackFixtures';
(globalThis as any).window = globalThis;
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

import { useStore, type Media } from '../src/store';
import { usePrefs } from '../src/prefs';
import { DEFAULT_OPTIONS, RECIPES } from '../src/engine/autoEdit';
import { planBoard, songSource, zoneOptions, type MusicSource, type Prep } from '../src/engine/autoEditApply';
import { useAutoEdit } from '../src/engine/autoEditSettings';
import { applyTemplate, blockLocked, deleteZone, mergeZone, rerollZone, splitZone, zoneTemplate } from '../src/engine/aeBlocks';
import { beatSeconds, secondsBeat } from '../src/ui/aeboard/beatView';
import { pinBoardShot } from '../src/ui/aeboard/trackLayout';
import { seedPeaks } from './mediaCacheFixture';

const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); console.log(`PASS ${message}`); };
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
const prep = { key: 'test', signature: 'test', song, music, raw: music, pops: false, media: [image('a'), image('b')], frames: [], extra: new Map(),
  opts: { ...DEFAULT_OPTIONS, transitions: [], accents: [], dropHit: null, kenBurns: false, rules: [], pops: undefined, speed: undefined },
  popWhy: {}, recipe: RECIPES.rhythm, n } as Prep;
const first = planBoard(prep);
assert(Object.keys(first.board).sort().join(',') === 'n,shots', 'new board stores only count and shot pins');
const pinned = pinBoardShot(first.board, first.plan.shots[0].b0, 'b', 0);
const second = planBoard(prep, pinned);
assert(second.board.shots[0].mediaId === 'b' && second.plan.shots[0].mediaId === 'b', 'shot pin picks dropped media');

const base = zoneTemplate(useAutoEdit.getState());
const zone = { id: 'z', t0: 0, t1: 8, ...base, locks: ['tr'] };
assert(blockLocked(zone, 'tr') && !blockLocked(zone, 'cuts'), 'field lock is local');
const styled = applyTemplate(zone, { ...base, cuts: { mode: 'drum' as const, jitter: 0 }, tr: { w: {}, rate: 0 } });
assert(styled.cuts.mode === 'drum' && styled.tr === zone.tr, 'style respects field lock');
const rolled = rerollZone(zone, 'all');
assert(rolled.seeds.tr === zone.seeds.tr && rolled.seeds.cuts !== zone.seeds.cuts, 'reroll changes only unlocked seeds');
const opts = zoneOptions([zone], source.beats, useAutoEdit.getState(), useStore.getState(), 0, song.b);
assert(opts.zones[0].cuts?.mode === zone.cuts.mode && opts.zones[0].transitionRate === zone.tr.rate, 'planner reads zone blocks');
const split = splitZone([{ ...zone, t1: 8 }, { ...zone, id: 'next', t0: 8, t1: 12 }], 'z', 4, 'part');
assert(split.length === 3 && split[0].t1 === 4 && split[1].t0 === 4 && split[1].t1 === 8 && split[1].seeds.cuts !== zone.seeds.cuts,
  'split makes an independent zone at the playhead');
const merged = mergeZone(split, 'part');
assert(merged.length === 2 && merged[1].t1 === 12, 'merge joins the next zone');
const deleted = deleteZone(split, 'part');
assert(deleted.length === 2 && deleted[0].t1 === 8 && deleted[1].id === 'next', 'delete joins the prior zone');
assert(deleteZone(split, 'z') === split, 'first zone cannot be deleted');
