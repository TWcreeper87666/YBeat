(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
import { strict as assert } from 'node:assert';
import { useStore } from '../src/store';
import { useAutoEdit } from '../src/engine/autoEditSettings';
import { AE_DOC_KEYS, DOC_KEYS, aeDocOf, docOf, sameAeDoc, sameDoc, type ProjectDoc } from '../src/engine/projectDoc';
import { packProject } from '../src/engine/project';
import { resetHistory, settleHistory, undo } from '../src/engine/history';

const original = docOf(useStore.getState());
const changedValue = (key: keyof ProjectDoc, doc: ProjectDoc): ProjectDoc[typeof key] =>
  key === 'format' ? { ...doc.format, w: doc.format.w + 1 } :
  key === 'tracks' ? { ...doc.tracks } : [...(doc[key] as unknown[])] as ProjectDoc[typeof key];

assert.deepEqual(Object.keys(docOf(useStore.getState())).sort(), [...DOC_KEYS].sort());
for (const key of DOC_KEYS) {
  const before = docOf(useStore.getState());
  const value = changedValue(key, before);
  const after = { ...before, [key]: value };
  assert.equal(sameDoc(before, after), false, `sameDoc: ${key}`);
  resetHistory();
  useStore.setState({ [key]: value });
  settleHistory();
  undo();
  assert.equal(useStore.getState()[key], before[key], `undo: ${key}`);
}
assert.equal(sameDoc(original, docOf(useStore.getState())), true);
assert.equal(sameDoc(original, { ...original, format: { ...original.format } }), true);

const ae = aeDocOf(useAutoEdit.getState());
assert.deepEqual(Object.keys(ae).sort(), [...AE_DOC_KEYS].sort());
for (const key of AE_DOC_KEYS) {
  const value = key === 'pick' ? (ae.pick === 'all' ? 'list' : 'all') :
    key === 'lastTake' ? { id: 'test', sig: 'test' } :
    key === 'lead' || key === 'song' ? {} : [];
  assert.equal(sameAeDoc(ae, { ...ae, [key]: value }), false, `sameAeDoc: ${key}`);
}

const packed = packProject(useStore.getState());
for (const key of DOC_KEYS) assert.ok(Object.hasOwn(packed, key), `packProject: ${key}`);
console.log('PASS project document keys, pack, and undo');
