(globalThis as any).window = globalThis;
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

import { strict as assert } from 'node:assert';
import { upgradeLocalMediaCache, loadUpgradedLocalProject } from '../src/engine/localUpgrade';
import { loadMediaCache, packPeaks, peaksOf, saveMediaCache, thumbOf, unpackPeaks } from '../src/engine/mediaCache';
import { readPack, writePack } from '../src/engine/ybeatPack';
import { validateProject } from '../src/engine/projectValidate';
import { packProject } from '../src/engine/project';
import { useStore } from '../src/store';
import { removeMediaEverywhere } from '../src/engine/media';

async function main() {
  const thumb = 'data:image/jpeg;base64,YWJj';
  const legacy = { media: [{ id: 'old', kind: 'video', thumb, peaks: [0.1, 0.5], peaksPerSec: 50 }] };
  let saved: typeof legacy | any = legacy, writes = 0;
  await loadUpgradedLocalProject(async () => saved, async (project) => { saved = project; writes++; }, saveMediaCache);
  const cached = await loadMediaCache('old');
  assert.equal(writes, 1);
  assert.equal(cached?.thumb?.size, 3);
  assert.deepEqual(Array.from(cached?.peaks ?? []), Array.from(Float32Array.from([0.1, 0.5])));
  assert.equal(cached?.peaksPerSec, 50);
  assert.equal('thumb' in saved.media[0], false);
  assert.equal('peaks' in saved.media[0], false);
  await loadUpgradedLocalProject(async () => saved, async (project) => { saved = project; writes++; }, saveMediaCache);
  assert.equal(writes, 1, 'autosave upgrade runs once');

  const entry = { thumb: new Blob(['preview'], { type: 'image/jpeg' }), peaks: Float32Array.from([0.25, 0.75]), peaksPerSec: 80 };
  await saveMediaCache('m', entry);
  assert.equal((await loadMediaCache('m'))?.thumb?.size, 7);
  assert.equal(peaksOf({ id: 'm' })?.[1], 0.75);
  assert.ok(thumbOf({ id: 'm', kind: 'video', url: '' }));
  const packedPeaks = packPeaks(entry)!;
  assert.deepEqual(Array.from((await unpackPeaks(packedPeaks)).peaks ?? []), [0.25, 0.75]);

  useStore.setState({ media: [{ id: 'm', name: 'clip', kind: 'video', url: '', width: 1, height: 1, duration: 1, hasAudio: false }] });
  const project = packProject(useStore.getState());
  assert.equal(project.media.length, 1);
  assert.ok(project.media.every((m) => !('peaks' in m) && !('thumb' in m)));
  const file = await writePack(project, [], undefined, [
    { path: 'cache/m.thumb', blob: entry.thumb }, { path: 'cache/m.peaks', blob: packedPeaks },
  ]);
  const roundtrip = await readPack(file);
  assert.equal(roundtrip.cache.get('cache/m.thumb')?.size, 7);
  assert.equal((await unpackPeaks(roundtrip.cache.get('cache/m.peaks')!)).peaks?.[1], 0.75);
  assert.throws(() => validateProject({ ...project, media: [{ id: 'm', name: 'm', kind: 'video', width: 1, height: 1, duration: 1, thumb }] }), /media\[0\]\.thumb/);
  const converted = await upgradeLocalMediaCache({ media: [{ id: 'i', kind: 'image', thumb: 'blob:temporary' }] }, saveMediaCache);
  assert.equal(converted.changed, true);
  assert.equal((await loadMediaCache('i'))?.thumb, undefined);

  assert.equal(removeMediaEverywhere(['m']), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(await loadMediaCache('m'), undefined);
  assert.equal(peaksOf({ id: 'm' }), undefined);
  assert.equal(thumbOf({ id: 'm', kind: 'video', url: '' }), undefined);
  console.log('PASS media cache upgrade, storage, document, pack, deletion');
}
void main().catch((e) => { console.error(e); process.exitCode = 1; });
