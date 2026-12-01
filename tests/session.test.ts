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
settleHistory();
assert.equal(docChanged(doc), false);
assert.equal(stepsFrom(path), 0);
assert.equal(useSaveState.getState().state, saveState);
assert.equal(useStore.getState().clips, doc.clips);

useSession.setState({ time: 7, playing: true, loop: { a: 2, b: 5 } });
const creating = newProject().catch(() => {});
assert.equal(useSession.getState().time, 0);
assert.equal(useSession.getState().playing, false);
assert.equal(useSession.getState().loop, null);

useSession.setState({ time: 9, playing: true, loop: { a: 3, b: 6 } });
applyImportedProjectState({ ...emptyDoc(), selection: null, selected: [] });
assert.equal(useSession.getState().time, 0);
assert.equal(useSession.getState().playing, false);
assert.equal(useSession.getState().loop, null);
void creating;

console.log('PASS  session edits stay out of project history and project reset clears playback');
