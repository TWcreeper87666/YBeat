(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
import { strict as assert } from 'node:assert';
import { libraryModules } from '../src/modules/builtin';
import { useStore, makeClip, type Module, type FxItem, type AnimItem } from '../src/store';
import { useAutoEdit, type AeTake } from '../src/engine/autoEditSettings';
import { ITEM_TYPES } from '../src/engine/itemTypes';
import { packProject, projectModulesForLoad, projectModulesForSave, refsOf, resolveImportedModules, sameRefs } from '../src/engine/project';

const library: Module = { id: 'fx-local', kind: 'effect', name: 'Local', code: 'local' };
const embedded: Module = { id: 'fx-pack', kind: 'effect', name: 'Pack', code: 'pack', embedded: true };
const unused: Module = { id: 'fx-unused', kind: 'effect', name: 'Unused', code: 'unused', embedded: true };
const clip = makeClip({ mediaId: 'media', remap: { moduleId: 'fx-pack', params: {} },
  transitionIn: { moduleId: 'fx-pack', params: {} }, transitionOut: { moduleId: 'fx-pack', params: {} },
  effects: [{ id: 'clip-fx', moduleId: 'fx-pack', params: {} }] });
const effect: FxItem = { id: 'fx', moduleId: 'fx-pack', params: {}, stack: [{ id: 'stack', moduleId: 'fx-pack', params: {} }], track: 0, start: 0, duration: 1 };
const anim: AnimItem = { id: 'anim', track: 0, start: 0, duration: 1, slots: [],
  layers: [{ id: 'layer', slotId: 'slot', fromBeat: 0, toBeat: 1, keys: {}, effects: [{ id: 'anim-fx', moduleId: 'fx-pack', params: {} }] }] };
const take: AeTake = { id: 'take', name: 'Take', duration: 1, clips: [clip], effects: [effect], audios: [], anims: [anim], tracks: useStore.getState().tracks };
const state = useStore.getState();
useStore.setState({ modules: [...state.modules, library, embedded, unused], clips: [clip], effects: [effect], anims: [anim] });
useAutoEdit.setState({ takes: [take] });

const partial = libraryModules(useStore.getState().modules);
assert.ok(partial.some((m) => m.id === library.id));
assert.ok(!partial.some((m) => m.embedded));
assert.deepEqual(projectModulesForSave(useStore.getState()).map((m) => m.id), [embedded.id]);
assert.deepEqual(packProject(useStore.getState()).modules?.filter((m) => m.embedded).map((m) => m.id), [embedded.id]);

const loaded = projectModulesForLoad(useStore.getState().modules, [embedded]);
assert.ok(loaded.some((m) => m.id === library.id));
assert.equal(loaded.filter((m) => m.embedded).length, 1);
assert.equal(projectModulesForLoad(loaded).some((m) => m.embedded), false);
assert.ok(projectModulesForLoad(loaded).some((m) => m.id === library.id));

const before = refsOf(useStore.getState());
useStore.getState().updateModuleCode(embedded.id, 'changed');
assert.equal(sameRefs(before, refsOf(useStore.getState())), false);
const afterEmbedded = refsOf(useStore.getState());
useStore.getState().updateModuleCode(library.id, 'changed');
assert.equal(sameRefs(afterEmbedded, refsOf(useStore.getState())), true);
useStore.getState().addModuleToLibrary(embedded.id);
assert.equal(useStore.getState().modules.find((m) => m.id === embedded.id)?.embedded, undefined);
assert.equal(sameRefs(afterEmbedded, refsOf(useStore.getState())), false);

const packed = packProject({ ...useStore.getState(), modules: [embedded], clips: [clip], effects: [effect], anims: [anim] });
const missing = resolveImportedModules(packed, [library]);
assert.equal(missing.modules.find((m) => m.id === embedded.id)?.embedded, true);
const identical = resolveImportedModules(packed, [library, { ...embedded, embedded: undefined }]);
assert.equal(identical.modules.filter((m) => m.id === embedded.id).length, 1);
assert.equal(identical.modules.find((m) => m.id === embedded.id)?.embedded, undefined);
const collision = resolveImportedModules(packed, [library, { ...embedded, code: 'different', embedded: undefined }], () => 'new');
const newId = 'effect-new';
assert.equal(collision.modules.find((m) => m.id === newId)?.embedded, true);
for (const timeline of [collision.project, ...(collision.project.autoEdit?.takes ?? [])]) {
  assert.ok(ITEM_TYPES.clip.moduleRefs(timeline.clips[0]).includes(newId));
  assert.ok(ITEM_TYPES.effect.moduleRefs(timeline.effects[0]).includes(newId));
  assert.ok(ITEM_TYPES.anim.moduleRefs(timeline.anims![0]).includes(newId));
  assert.ok(!ITEM_TYPES.clip.moduleRefs(timeline.clips[0]).includes(embedded.id));
}

for (const [type, item] of [['clip', clip], ['effect', effect], ['audio', { id: 'audio' }], ['anim', anim]] as const) {
  const def = ITEM_TYPES[type] as { relinkModule(item: any, from: string, to: string): any };
  assert.equal(def.relinkModule(item, 'no-match', 'new'), item, `${type}: no match keeps reference`);
  const changed = def.relinkModule(item, embedded.id, newId);
  if (type === 'audio') assert.equal(changed, item);
  else {
    assert.notEqual(changed, item);
    assert.ok(!ITEM_TYPES[type].moduleRefs(changed as never).includes(embedded.id));
    assert.ok(ITEM_TYPES[type].moduleRefs(changed as never).includes(newId));
  }
}

console.log('PASS project modules');
