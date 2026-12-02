import { setTrackFixture, trackNumber } from './trackFixtures';
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
import { strict as assert } from 'node:assert';
import { makeClip, stretchPatch, useStore } from '../src/store';
import { beatRemapKeys, clipBeatTimes, beatRemapAligned, alignBeatRemap, bakeBeatRemap, beatModuleId, beatVariantOf } from '../src/engine/beatRemap';
import { beatTimeF, speedCurve, boostSpeed, SPEED_VARIANTS } from '../src/engine/speedRamp';
import { newKey, evalKeys } from '../src/engine/keyframes';
import { validateProject } from '../src/engine/projectValidate';
import { clipSource } from '../src/engine/remap';
import { BUILTIN_MODULES } from '../src/modules/builtin';
import { categoryOf } from '../src/modules/categories';

const grid = [0, .5, 1, 1.5, 2, 2.5, 3];
const media = { id: 'v', name: 'v', kind: 'video' as const, url: '', thumb: '', width: 20, height: 20, duration: 10, hasAudio: false };
const modules = new Map(BUILTIN_MODULES.map((m) => [m.id, m]));
const thumbnails = new Set<string>();
for (const variant of SPEED_VARIANTS) {
  const moduleId = beatModuleId(variant);
  const module = modules.get(moduleId);
  assert.ok(module, `library module ${moduleId}`);
  assert.equal(categoryOf(module!), 'beat', `library category ${moduleId}`);
  assert.equal(beatVariantOf(moduleId), variant, `module round-trip ${moduleId}`);
  const T = (i: number) => grid[i];
  const old = speedCurve(variant, 0, 4, T, 0.5, { hitBeat: 2 })!;
  assert.ok(old, variant);
  const clip = makeClip({ mediaId: 'v', duration: 2, in: 2, remap: { moduleId: 'remap-beat', params: {}, beat: { variant, intensity: .5, beatTimes: grid.slice(0, 5), hitBeat: 2 } } });
  const keys = beatRemapKeys(clip.remap, clip.duration);
  assert.ok(keys.length > 0, `curve ${variant}`);
  thumbnails.add(JSON.stringify(keys.map(({ t, v, ease }) => [t, v, ease])));
  const baked = old.knots.map((k) => newKey(beatTimeF(T, k.beat), k.source, k.ease));
  for (let i = 0; i <= 40; i++) {
    const t = i / 20;
    assert.ok(Math.abs(evalKeys(keys, t) - evalKeys(baked, t)) < 1e-7, `${variant} @ ${t}`);
    assert.ok(Math.abs(clipSource(clip, t, media, modules).src - (clip.in + evalKeys(baked, t))) < .021, `${variant} source @ ${t}`);
  }
  assert.equal(beatRemapKeys(clip.remap, clip.duration), keys, 'memoized keys');
  assert.deepEqual(bakeBeatRemap(clip).keys, keys);
}
assert.equal(thumbnails.size, SPEED_VARIANTS.length, 'each library beat variant has a distinct four-beat curve');
assert.equal(beatVariantOf('remap-beat-unknown'), null);
const storeClip = makeClip({ id: 'beat-library', mediaId: 'v', start: 0, duration: 2 });
setTrackFixture({ clips: [storeClip], media: [media], modules: BUILTIN_MODULES });
useStore.getState().setRemap(storeClip.id, beatModuleId('rewindToCut'));
const selectedRemap = useStore.getState().clips[0].remap;
assert.equal(selectedRemap.moduleId, 'remap-beat', 'library selection stores the beat remap engine ID');
assert.equal(selectedRemap.beat?.variant, 'rewindToCut', 'library selection stores its variant');
assert.deepEqual(selectedRemap.beat?.beatTimes, clipBeatTimes(storeClip), 'library selection aligns beat boundaries to the clip');
const boosted = boostSpeed(speedCurve('hitRamp', 0, 4, (i) => i * .5, .7)!, 1.4);
const bc = makeClip({ mediaId: 'v', duration: 2, remap: { moduleId: 'remap-beat', params: {}, beat: { variant: 'hitRamp', intensity: .7, beatTimes: grid.slice(0, 5), boost: 1.4 } } });
assert.ok(Math.abs(evalKeys(beatRemapKeys(bc.remap, 2), 2) - boosted.knots.at(-1)!.source) < 1e-7);
const fractionalT = (b: number) => b * .5;
const fractional = speedCurve('rewindToCut', .5, 4.75, fractionalT, .6)!;
const fractionalDuration = fractionalT(4.75) - fractionalT(.5);
const fc = makeClip({ mediaId: 'v', duration: fractionalDuration, remap: { moduleId: 'remap-beat', params: {}, beat: {
  variant: 'rewindToCut', intensity: .6, spanBeats: 4.25, beatOrigin: .5,
  beatTimes: [0, 1, 2, 3, 4, 4.75].map((b) => fractionalT(b || .5) - fractionalT(.5)),
} } });
const oldFractional = fractional.knots.map((k) => newKey(fractionalT(k.beat) - fractionalT(.5), k.source, k.ease));
for (let i = 0; i <= 40; i++) {
  const t = fractionalDuration * i / 40;
  assert.ok(Math.abs(evalKeys(beatRemapKeys(fc.remap, fractionalDuration), t) - evalKeys(oldFractional, t)) < 1e-7, `fractional @ ${t}`);
}

const clip = makeClip({ id: 'c', mediaId: 'v', trackId: 'v0', duration: 2, remap: { moduleId: 'remap-beat', params: {}, beat: { variant: 'beatPulse', intensity: .5, beatTimes: clipBeatTimes({ start: 0, duration: 2 }, grid) } } });
assert.equal(beatRemapAligned(clip, grid), true);
const moved = { ...clip, start: .2 };
assert.equal(beatRemapAligned(moved, grid), false);
const aligned = { ...moved, remap: alignBeatRemap(moved, grid) };
assert.equal(beatRemapAligned(aligned, grid), true);
const stretched = { ...clip, ...(stretchPatch('clip', clip, 0, 1.5) as any) };
assert.equal(beatRemapAligned(stretched, grid), false);
assert.equal(stretched.remap.beat.beatTimes.at(-1), 3);
const doc = { media: [media], clips: [clip], effects: [], audios: [], anims: [], markers: [], tracks: { video: [{ id: 'v0' }], fx: [{ id: 'f0' }], audio: [{ id: 'a0' }] } };
const loaded = validateProject(JSON.parse(JSON.stringify(doc)));
assert.deepEqual(loaded.clips[0].remap.beat, clip.remap.beat);
assert.equal(validateProject({ ...doc, clips: [{ ...clip, remap: { moduleId: 'remap-pingpong', params: {} } }] }).clips.length, 1);
console.log('PASS beat remap');
