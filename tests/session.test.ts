(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = globalThis;
import { strict as assert } from 'node:assert';
import { useStore } from '../src/store';
import { useSession } from '../src/sessionStore';
import { docChanged, historyPath, resetHistory, settleHistory, snapshotDoc, stepsFrom } from '../src/engine/history';
import { applyImportedProjectState, newProject, useSaveState } from '../src/engine/project';
import { emptyDoc } from '../src/engine/projectDoc';

resetHistory();
const doc = snapshotDoc();
const path = historyPath();
const saveState = useSaveState.getState().state;

useSession.getState().setTime(12);
useSession.getState().setPlaying(true);
useSession.getState().setPps(200);
useSession.setState({ selection: { type: 'clip', id: 'session-only' }, selected: ['clip:session-only'], clipboard: { items: [] }, activeTrack: { kind: 'video', id: 'session-track' } });
settleHistory();
assert.equal(docChanged(doc), false);
assert.equal(stepsFrom(path), 0);
assert.equal(useSaveState.getState().state, saveState);
assert.equal(useStore.getState().clips, doc.clips);
for (const key of ['selection', 'selected', 'clipboard', 'activeTrack']) {
  assert.equal(Object.hasOwn(useStore.getState(), key), false, key);
  assert.equal(Object.hasOwn(doc, key), false, key);
}

useSession.setState({ time: 7, playing: true, loop: { a: 2, b: 5 } });
const creating = newProject().catch(() => {});
assert.equal(useSession.getState().time, 0);
assert.equal(useSession.getState().playing, false);
assert.equal(useSession.getState().loop, null);

useSession.setState({ time: 9, playing: true, loop: { a: 3, b: 6 } });
applyImportedProjectState(emptyDoc());
assert.equal(useSession.getState().time, 0);
assert.equal(useSession.getState().playing, false);
assert.equal(useSession.getState().loop, null);
assert.equal(useSession.getState().selection, null);
assert.deepEqual(useSession.getState().selected, []);
void creating;

console.log('PASS  session edits stay out of project history and project reset clears playback');
