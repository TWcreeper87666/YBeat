import { setTrackFixture } from './trackFixtures';
(globalThis as any).window = globalThis;
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
console.warn = () => {};

import { strict as assert } from 'node:assert';
import { useStore, type Media, type Module } from '../src/store';
import { usePrefs, type AnimPreset, type FxCombo } from '../src/prefs';
import { BUILTIN_MODULES } from '../src/modules/builtin';
import { BUILTIN_COMBOS } from '../src/modules/combos';
import { COMBO_IDS, comboBeats, comboItem } from '../src/engine/animCombos';
import { POP_VARIANTS, jointSubjectSlots, subjectSlots } from '../src/engine/subjectPop';
import { SPEED_VARIANTS } from '../src/engine/speedRamp';
import { animLayers, animTemplate } from '../src/engine/animation';
import { clipSource } from '../src/engine/remap';
import { DEFAULT_OPTIONS, planEdit, RECIPES, type PlanInput, type PlanMedia } from '../src/engine/autoEdit';
import { planItems, planOptions, zoneOptions, type MusicSource } from '../src/engine/autoEditApply';
import { jointCutout, setJointCutout, useAutoEdit, type AeZone } from '../src/engine/autoEditSettings';
import { jointLinkStatus, zoneSeeds, zoneTemplate } from '../src/engine/aeBlocks';
import { validateProject } from '../src/engine/projectValidate';

const beats = Array.from({ length: 64 }, (_, i) => ({ t: i * 0.5, down: i % 4 === 0 }));
const src = {
  beats,
  time: (i: number) => Math.min(32, Math.max(0, i) * 0.5),
} as unknown as MusicSource;
const music = {
  energy: Array(64).fill(0.8),
  level: [...Array(16).fill(0), ...Array(16).fill(1), ...Array(32).fill(2)],
  sections: [
    { b0: 0, b1: 16, energy: 0.3, kind: 'intro' as const },
    { b0: 16, b1: 32, energy: 0.6, kind: 'body' as const },
    { b0: 32, b1: 48, energy: 0.9, kind: 'drop' as const },
    { b0: 48, b1: 64, energy: 0.9, kind: 'drop' as const },
  ],
  drops: [32, 48],
  accents: [8, 24, 34, 40, 50, 56],
};

const customFx: Module = {
  id: 'fx-custom-test', kind: 'effect', name: 'Custom FX',
  code: '// @param amt: float = 0.5 (0..1)\nvec4 effect(vec2 uv) { return tex(uv); }',
};
const customTr: Module = {
  id: 'tr-custom-test', kind: 'transition', name: 'Custom TR',
  code: 'vec4 transition(vec2 uv) { return mix(getFrom(uv), getTo(uv), progress); }',
};
const customRemapJs: Module = {
  id: 'remap-custom-js', kind: 'remap', name: 'Custom JS Remap',
  code: '// @param speed: float = 1.5 (0.5..4)\nfunction remap(t, p, info) { return ease.outCubic(t / info.dur) * info.dur * p.speed; }',
};
const customRemapCurve: Module = {
  id: 'remap-custom-curve', kind: 'remap', name: 'Custom Curve Remap',
  code: '// @curve [[0,0,[0.42,0,1,1]],[1,1.4,[0,0,1,1]]]\nfunction remap(t, p, info) { return t; }',
};
const userCombo: FxCombo = {
  id: 'combo:user-test', name: 'User Combo',
  fx: { moduleId: 'fx-flash', params: { intensity: 0.8 }, duration: 0.4, stack: [{ id: 's1', moduleId: 'fx-shake', params: { strength: 0.03 } }] },
};

const storeMedia: Media[] = [
  { id: 'v1', name: 'v1.mp4', kind: 'video', url: '', width: 1080, height: 1920, duration: 20, hasAudio: false },
  { id: 'v2', name: 'v2.mp4', kind: 'video', url: '', width: 1080, height: 1920, duration: 20, hasAudio: false },
  { id: 'img1', name: 'img1.png', kind: 'image', url: '', width: 1080, height: 1920, duration: 0, hasAudio: false },
  { id: 'img2', name: 'img2.png', kind: 'image', url: '', width: 1080, height: 1920, duration: 0, hasAudio: false },
  { id: 'img3', name: 'img3.png', kind: 'image', url: '', width: 1080, height: 1920, duration: 0, hasAudio: false },
  { id: 'rev1', name: 'rev1.jpg', kind: 'image', url: '', width: 1080, height: 1920, duration: 0, hasAudio: false },
];

const planMedia: PlanMedia[] = [
  { id: 'v1', kind: 'video', duration: 20 },
  { id: 'v2', kind: 'video', duration: 20 },
  { id: 'img1', kind: 'image', duration: 0, pop: { ok: true, centered: true, cx: 0.05, cy: -0.05, path: 'M10 10L190 10L190 190Z' } },
  { id: 'img2', kind: 'image', duration: 0, pop: { ok: true, centered: true, cx: 0, cy: 0, path: 'M20 20L180 20L180 180Z' } },
  { id: 'img3', kind: 'image', duration: 0, pop: { ok: true, centered: true, cx: -0.05, cy: 0, path: 'M20 20L180 20L180 180Z' } },
  { id: 'rev1', kind: 'image', duration: 0, pop: { ok: false, centered: false, cx: 0, cy: 0 } },
];

setTrackFixture({
  media: storeMedia,
  clips: [], audios: [], effects: [],
  tracks: { video: [{}], fx: [{}], audio: [{}] },
  modules: [...BUILTIN_MODULES, customFx, customTr, customRemapJs, customRemapCurve],
});
usePrefs.setState({ fxCombos: [userCombo], animPresets: [] });

// 1. All 14 POP_VARIANTS + 11 COMBO_IDS work in Auto Edit (planEdit -> planItems -> animLayers)
for (const v of [...POP_VARIANTS, ...COMBO_IDS]) {
  const plan = planEdit({
    beats, music, media: planMedia, recipe: RECIPES.rhythm, seed: 7,
    options: {
      ...DEFAULT_OPTIONS, transitions: [], accents: [], dropHit: null,
      pops: { variants: [v], per32: 4, text: 'HELLO' },
      joints: [{ b: 16, on: true, pop: { [v]: 1 }, speed: {}, seed: 11 }],
    },
  });
  const pop = plan.pops.find((p) => p.b1 === 16 && p.variant === v);
  assert.ok(pop, `Animation ${v} planned at joint`);
  const items = planItems(plan, src, useStore.getState(), storeMedia);
  assert.equal(items.anims.length, 1, `Animation ${v} produced AnimItem`);
  const anim = items.anims[0];
  const drawn = animLayers(anim, anim.start + anim.duration * 0.5, 0.5, 9 / 16);
  assert.ok(drawn.length > 0, `Animation ${v} renders layers at midpoint`);
  if (v === 'tripleSlide' || v === 'relay' || v === 'vFormation') {
    assert.equal(pop.extraMediaIds?.length, 2, `${v} assigns distinct extraMediaIds for 3 subjects`);
    const subMedia = new Set(anim.slots.filter((sl) => sl.role === 'subject').map((sl) => sl.mediaId));
    assert.equal(subMedia.size, 3, `${v} populates 3 distinct subject slots`);
  }
  if (v === 'duoClash') {
    assert.equal(pop.extraMediaIds?.length, 1, `${v} assigns extraMediaId for 2 subjects`);
  }
  if (v === 'whipSwap' || v === 'bodyPortal') {
    assert.ok(pop.revealMediaId, `${v} sets revealMediaId`);
    assert.ok(plan.shots.some((s) => s.b0 === 16 && s.mediaId === pop.revealMediaId), `${v} reveals at boundary`);
  }
  const expectedBeats = v === 'fly' ? 2 : COMBO_IDS.includes(v as any) ? comboBeats(v as any) : 4;
  assert.equal(pop.b1 - pop.b0, expectedBeats, `${v} uses ${expectedBeats} beats`);
  const link = jointLinkStatus({
    card: { pop: { [v]: 1 }, speed: {}, zoneId: 'z2' },
    beat: 16, plan, popOn: true, popsPer32: 4, popVariants: ['step'], speedOn: true,
  });
  assert.equal(link.status, 'ok', `jointLinkStatus ok for ${v}`);
}

// 1a. Each subject slot keeps its own footage frame and matte correction.
{
  const cuts = [
    { mediaId: 'img1', fix: [{ op: 'add' as const, pts: [[0.1, 0.1] as [number, number]] }] },
    { mediaId: 'img2', fix: [{ op: 'erase' as const, pts: [[0.2, 0.2] as [number, number]] }] },
    { mediaId: 'img3', fix: [{ op: 'add' as const, pts: [[0.3, 0.3] as [number, number]] }] },
  ];
  const card = { id: 'multi', pop: { tripleSlide: 1 }, speed: {}, seed: 1, cutouts: [null, cuts[1]] };
  assert.equal(jointCutout(card, 0), null);
  assert.equal(jointCutout(card, 1)?.mediaId, 'img2');
  assert.equal(jointCutout(setJointCutout(card, 2, cuts[2]), 1)?.mediaId, 'img2');
  assert.equal(subjectSlots('whipSwap').length, 0);
  assert.equal(jointSubjectSlots({ duoClash: 1, tripleSlide: 1 }).length, 3);
  const myMulti: AnimPreset = { id: 'multi', name: 'Multi', item: comboItem('tripleSlide', {
    id: 'multi', start: 0, duration: 2, trackId: 'v', under: { mediaId: 'img1', sourceTime: 0 },
  }) };
  usePrefs.setState({ animPresets: [myMulti] });
  assert.equal(subjectSlots('my:multi', [myMulti]).length, 3);
  const frames: PlanMedia[] = cuts.map((cut, i) => ({
    id: `${cut.mediaId}@joint:multi:${i}`, srcId: cut.mediaId, kind: 'image', duration: 0,
    pop: { ok: true, centered: true, cx: 0, cy: 0, path: 'M0 0L1 0L1 1Z' },
  }));
  for (const variant of ['duoClash', 'tripleSlide', 'my:multi'] as const) {
    const count = subjectSlots(variant, [myMulti]).length;
    const edits = cuts.slice(0, count).map((cut) => ({ mediaId: cut.mediaId, fix: cut.fix }));
    const plan = planEdit({ beats, music, media: [...planMedia, ...frames], recipe: RECIPES.rhythm, seed: 7,
      options: { ...DEFAULT_OPTIONS, transitions: [], accents: [], dropHit: null,
        pops: { variants: [variant], per32: 4, presets: variant === 'my:multi' ? { 'my:multi': {
          beats: 4, needSubject: true, needReveal: false, subjectCount: 3, selfContained: false,
        } } : undefined },
        joints: [{ b: 16, on: true, pop: { [variant]: 1 }, speed: {}, seed: 11,
          cutoutMediaIds: frames.slice(0, count).map((m) => m.id), cutoutEdits: edits }] } });
    const pop = plan.pops.find((p) => p.b1 === 16);
    assert.ok(pop, `${variant} planned`);
    assert.deepEqual([pop.mediaId, ...(pop.extraMediaIds ?? [])], frames.slice(0, count).map((m) => m.id));
    assert.deepEqual(pop.cutoutEdits, edits);
    const footage = frames.map((m) => ({ ...storeMedia.find((x) => x.id === m.srcId)!, id: m.id, srcId: m.srcId, from: 0 }));
    const subjects = planItems(plan, src, useStore.getState(), [...storeMedia, ...footage]).anims[0].slots.filter((sl) => sl.role === 'subject');
    assert.deepEqual(subjects.map((sl) => sl.mediaId), cuts.slice(0, count).map((cut) => cut.mediaId));
    assert.deepEqual(subjects.map((sl) => sl.cutout?.edit?.fix), cuts.slice(0, count).map((cut) => cut.fix));
  }
  const partial = planEdit({ beats, music, media: planMedia, recipe: RECIPES.rhythm, seed: 7,
    options: { ...DEFAULT_OPTIONS, transitions: [], accents: [], dropHit: null,
      pops: { variants: ['tripleSlide'], per32: 4 }, joints: [{ b: 16, on: true, pop: { tripleSlide: 1 }, speed: {}, seed: 11,
        cutoutMediaIds: [null, 'img2'] }] } });
  assert.equal(partial.pops.find((p) => p.b1 === 16)?.extraMediaIds?.[0], 'img2');
  const videoFrames = [3, 7].map((from, i) => ({ ...storeMedia[0], id: `v1@joint:multi:${i}`, srcId: 'v1', from }));
  const timed = planItems({ ...partial, pops: [{ b0: 14, b1: 16, variant: 'duoClash',
    mediaId: videoFrames[0].id, extraMediaIds: [videoFrames[1].id], cx: 0, cy: 0,
    cutoutEdits: [null, { mediaId: 'v1', fix: cuts[1].fix }] }] }, src, useStore.getState(), videoFrames)
    .anims[0].slots.filter((sl) => sl.role === 'subject');
  assert.deepEqual(timed.map((sl) => sl.sourceTime), [3, 7]);
  assert.equal(timed[0].cutout?.edit, undefined);
  assert.deepEqual(timed[1].cutout?.edit?.fix, cuts[1].fix);
  usePrefs.setState({ animPresets: [] });
}

// 1b. whipSwap works even with video-only footage (no cutout images)
{
  const videoOnlyMedia: PlanMedia[] = [
    { id: 'v1', kind: 'video', duration: 20 },
    { id: 'v2', kind: 'video', duration: 20 },
  ];
  const plan = planEdit({
    beats, music, media: videoOnlyMedia, recipe: RECIPES.rhythm, seed: 3,
    options: {
      ...DEFAULT_OPTIONS, transitions: [], accents: [], dropHit: null,
      pops: { variants: ['whipSwap'], per32: 4 },
      joints: [{ b: 16, on: true, pop: { whipSwap: 1 }, speed: {}, seed: 5 }],
    },
  });
  const pop = plan.pops.find((p) => p.b1 === 16 && p.variant === 'whipSwap');
  assert.ok(pop && pop.revealMediaId && pop.mediaId !== pop.revealMediaId, 'whipSwap works on video-only footage');
  const items = planItems(plan, src, useStore.getState(), storeMedia);
  assert.equal(items.anims.length, 1, 'whipSwap produces AnimItem on video-only footage');
}

// 2. "我的動畫" (my:<id> AnimPreset): self-contained AND missing-slot auto-fill
{
  const ownTemplate = comboItem('floorLaunch', { id: 'p-own', start: 0, duration: 1.5, trackId: 'v', under: { mediaId: 'img1', sourceTime: 0 } });
  ownTemplate.layers.forEach((l) => { l.toBeat = 3; });
  const myOwn: AnimPreset = { id: 'own1', name: 'My Own 3-beat', item: ownTemplate };

  const missingTemplate = animTemplate('crossShot', { id: 'p-miss', start: 0, duration: 2, subject: 'missing-from-other-project', reveal: null });
  const myMissing: AnimPreset = { id: 'miss1', name: 'My Missing Slots', item: missingTemplate };

  usePrefs.setState({ animPresets: [myOwn, myMissing] });
  useAutoEdit.setState({ popOn: true, popVariants: ['my:own1', 'my:miss1'], popsPer32: 4 });
  const opts = planOptions(useAutoEdit.getState(), useStore.getState());

  // Self-contained works even with 1 video and no cutout subjects
  const ownPlan = planEdit({
    beats, music, media: [{ id: 'v1', kind: 'video', duration: 20 }], recipe: RECIPES.rhythm, seed: 9,
    options: { ...opts, transitions: [], accents: [], dropHit: null,
      joints: [{ b: 16, on: true, pop: { 'my:own1': 1 }, speed: {}, seed: 1 }] },
  });
  const ownPop = ownPlan.pops.find((p) => p.b1 === 16 && p.variant === 'my:own1');
  assert.ok(ownPop && ownPop.b1 - ownPop.b0 === 3, 'my:own1 keeps 3-beat duration and works with 1 video');
  const ownItems = planItems(ownPlan, src, useStore.getState(), storeMedia);
  assert.equal(ownItems.anims[0]?.slots.find((sl) => sl.role === 'subject')?.mediaId, 'img1', 'my:own1 keeps saved mediaId');

  // Missing slots auto-fill from Auto Edit footage
  const missPlan = planEdit({
    beats, music, media: planMedia, recipe: RECIPES.rhythm, seed: 9,
    options: { ...opts, transitions: [], accents: [], dropHit: null,
      joints: [{ b: 16, on: true, pop: { 'my:miss1': 1 }, speed: {}, seed: 2 }] },
  });
  const missPop = missPlan.pops.find((p) => p.b1 === 16 && p.variant === 'my:miss1');
  assert.ok(missPop && missPop.revealMediaId, 'my:miss1 plans revealMediaId');
  const missItems = planItems(missPlan, src, useStore.getState(), storeMedia);
  const missAnim = missItems.anims[0];
  assert.ok(missAnim.slots.find((sl) => sl.role === 'subject')?.mediaId && missAnim.slots.find((sl) => sl.role === 'subject')?.mediaId !== 'missing-from-other-project',
    'my:miss1 auto-fills missing subject slot');
  assert.equal(missAnim.slots.find((sl) => sl.role === 'reveal')?.mediaId, missPop.revealMediaId,
    'my:miss1 auto-fills empty reveal slot');
}

// 3. All 12 SPEED_VARIANTS + all other remap modules (builtin + custom JS + custom @curve)
{
  const otherRemaps = useStore.getState().modules
    .filter((m) => m.kind === 'remap' && m.id !== 'remap-none' && m.id !== 'remap-beat' && !m.id.startsWith('remap-beat-'))
    .map((m) => m.id);
  assert.ok(otherRemaps.includes('remap-reverse') && otherRemaps.includes('remap-ramp') &&
    otherRemaps.includes('remap-custom-js') && otherRemaps.includes('remap-custom-curve'),
    'includes builtin and custom remaps');

  const opts = planOptions(useAutoEdit.getState(), useStore.getState());
  const modulesMap = new Map(useStore.getState().modules.map((m) => [m.id, m]));
  const videoItem = storeMedia[0];

  for (const id of [...SPEED_VARIANTS, ...otherRemaps]) {
    const plan = planEdit({
      beats, music, media: [{ id: 'v1', kind: 'video', duration: 20 }],
      recipe: { ...RECIPES.rhythm, transitionRate: id === 'hitRamp' || id === 'rewindToCut' ? 0 : 1, sectionTransitionRate: id === 'hitRamp' || id === 'rewindToCut' ? 0 : 1 },
      seed: 12,
      options: {
        ...opts, transitions: id === 'hitRamp' || id === 'rewindToCut' ? [] : [{ id: 'tr-whip', strength: 0.8 }], accents: [], dropHit: null,
        speed: { variants: [id], per32: 16, intensity: 0.7, every: true, boost: 1 },
        zones: [{ b0: 0, b1: 64, cuts: { mode: 'beats', beats: 4, jitter: 0 }, speedBlock: { w: { [id]: 1 }, rate: 1, intensity: 0.7 } }],
      },
    });
    const hasSpeed = plan.shots.some((s) => s.speed && (s.speed.variant === id || s.speed.moduleId === id));
    assert.ok(hasSpeed, `Remap ${id} is planned on shots`);
    const items = planItems(plan, src, useStore.getState(), storeMedia);
    const remappedClips = items.clips.filter((c) => c.remap.moduleId !== 'remap-none');
    assert.ok(remappedClips.length > 0, `Remap ${id} produces remapped clip`);
    for (const c of remappedClips) {
      const sample = clipSource(c, c.duration * 0.5, videoItem, modulesMap);
      assert.ok(Number.isFinite(sample.src) && sample.src >= 0 && sample.src <= videoItem.duration,
        `Remap ${id} evaluates valid source time (${sample.src})`);
    }
  }

  // Also test module remap on a JointCard
  const jointPlan = planEdit({
    beats, music, media: [{ id: 'v1', kind: 'video', duration: 20 }], recipe: RECIPES.rhythm, seed: 12,
    options: {
      ...opts, transitions: [], accents: [], dropHit: null,
      speed: { variants: ['beatPulse'], per32: 4, intensity: 0.5 },
      joints: [{ b: 16, on: true, pop: {}, speed: { 'remap-custom-js': 1 }, seed: 5 }],
    },
  });
  const jointShot = jointPlan.shots.find((s) => s.b1 === 16);
  assert.equal(jointShot?.speed?.moduleId, 'remap-custom-js', 'custom remap works on joint card');
  assert.equal(jointLinkStatus({
    card: { pop: {}, speed: { 'remap-custom-js': 1 }, zoneId: 'z2' },
    beat: 16, plan: jointPlan, popOn: true, popsPer32: 4, popVariants: ['step'], speedOn: true,
  }).status, 'ok', 'jointLinkStatus ok for custom remap');
}

// 4. All effects + custom effect + all BUILTIN_COMBOS + user combo
{
  const allEffectIds = [
    ...useStore.getState().modules.filter((m) => m.kind === 'effect').map((m) => m.id),
    ...BUILTIN_COMBOS.map((c) => c.id),
    userCombo.id,
  ];
  for (const fxId of allEffectIds) {
    useAutoEdit.setState({ rules: [{ id: 'r1', moduleId: fxId, on: true, when: 'section', levels: [0, 1, 2], chance: 1 }] });
    const opts = planOptions(useAutoEdit.getState(), useStore.getState());
    const plan = planEdit({
      beats: beats.slice(0, 16), music: { ...music, sections: [{ b0: 0, b1: 16, energy: 0.6, kind: 'body' }], drops: [], accents: [] },
      media: [{ id: 'v1', kind: 'video', duration: 20 }], recipe: RECIPES.rhythm, seed: 1,
      options: { ...opts, transitions: [], accents: [], dropHit: null },
    });
    assert.ok(plan.overlays.some((o) => o.moduleId === fxId), `Effect/combo ${fxId} planned`);
    const items = planItems(plan, src, useStore.getState(), storeMedia);
    assert.ok(items.effects.length > 0, `Effect/combo ${fxId} applied to FxItem`);
  }
}

// 5. All transitions + custom transition + wildcard '*' in zoneOptions
{
  const allTrIds = useStore.getState().modules.filter((m) => m.kind === 'transition').map((m) => m.id);
  for (const trId of allTrIds) {
    useAutoEdit.setState({ trWeights: { '*': 0, [trId]: 1 }, rules: [] });
    const opts = planOptions(useAutoEdit.getState(), useStore.getState());
    const plan = planEdit({
      beats: beats.slice(0, 16), music: { ...music, sections: [{ b0: 0, b1: 16, energy: 0.6, kind: 'body' }], drops: [], accents: [] },
      media: [{ id: 'v1', kind: 'video', duration: 20 }, { id: 'v2', kind: 'video', duration: 20 }],
      recipe: { ...RECIPES.rhythm, transitionRate: 1, sectionTransitionRate: 1 }, seed: 2,
      options: { ...opts, accents: [], dropHit: null },
    });
    assert.ok(plan.shots.some((s) => s.transition?.moduleId === trId), `Transition ${trId} planned`);
    const items = planItems(plan, src, useStore.getState(), storeMedia);
    assert.ok(items.clips.some((c) => c.transitionIn?.moduleId === trId), `Transition ${trId} applied to clip`);
  }

  // Wildcard '*' in zone.tr.w must allow transitions instead of producing []
  const baseZone: AeZone = {
    id: 'z-star', t0: 0, t1: 8,
    ...zoneTemplate(useAutoEdit.getState()),
    tr: { w: { '*': 1 }, rate: 1, beats: 0.5 },
    fx: [{ moduleId: BUILTIN_COMBOS[0].id, when: 'cut', chance: 1 }],
    seeds: zoneSeeds('star'),
  };
  const zo = zoneOptions([baseZone], beats, useAutoEdit.getState(), useStore.getState(), 0, 32);
  assert.ok((zo.zones[0].transitions?.length ?? 0) > 0, "zoneOptions wildcard '*' resolves available transitions");

  // Project validation accepts combo in zone.fx and extraMediaIds in plan.pops
  const validated = validateProject({
    version: 1,
    media: storeMedia,
    clips: [], effects: [], audios: [], anims: [],
    tracks: useStore.getState().tracks,
    modules: [customFx, customTr, customRemapJs, customRemapCurve],
    autoEdit: {
      pick: 'all',
      segs: [],
      song: {
        mediaId: 'v1', a: 0, b: 8,
        zones: [baseZone],
        jointCards: [{ id: 'multi-card', pop: { tripleSlide: 1 }, speed: {}, seed: 1,
          cutout: { mediaId: 'img1' }, cutouts: [null, { mediaId: 'img2', fix: [{ op: 'erase', pts: [[0.2, 0.2]] }] }] }],
        plan: {
          seed: 1, seeds: { cuts: 1, shots: 1, tr: 1, fx: 1 }, recipe: 'rhythm',
          shots: [{ b0: 0, b1: 4, mediaId: 'v1', in: 0 }],
          overlays: [],
          pops: [{ b0: 0, b1: 4, variant: 'tripleSlide', mediaId: 'img1', extraMediaIds: ['img2', 'img3'], cx: 0, cy: 0,
            cutoutEdits: [null, { mediaId: 'img2', fix: [{ op: 'erase', pts: [[0.2, 0.2]] }] }] }],
        },
      },
    },
  });
  assert.ok(validated, 'validateProject accepts combo in zone.fx and extraMediaIds in plan.pops');
}

console.log('PASS all animations, combos, presets, remaps, effects, and transitions work in Auto Edit');
