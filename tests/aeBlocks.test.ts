import { applyTemplate, blockLocked, filledZone, rerollZone, zoneSeeds, zoneTemplate } from '../src/engine/aeBlocks';
import { upgradeLocalProject } from '../src/engine/localUpgrade';
import { RECIPES } from '../src/engine/autoEdit';

const ok = (value: unknown, message: string) => { if (!value) throw new Error(message); console.log(`PASS ${message}`); };
const settings = { params: RECIPES.rhythm, rules: [], trWeights: { 'tr-crossfade': 1 }, peak: undefined,
  speedVariants: ['beatPulse' as const], speedIntensity: .5, speedEvery: false, speedsPer32: 2,
  recipe: 'rhythm' as const, myStyles: [] };
const base = zoneTemplate(settings);
const zone = { id: 'a', t0: 0, t1: 8, ...base, locks: ['tr', 'fx:fx-shake'] };
ok(JSON.stringify(zoneSeeds('song:a')) === JSON.stringify(zoneSeeds('song:a')) &&
  JSON.stringify(zoneSeeds('song:a')) !== JSON.stringify(zoneSeeds('song:b')), 'auto zone seeds are stable and independent');
ok(blockLocked(zone, 'tr') && !blockLocked(zone, 'cuts'), 'cell lock applies to its row');
const changed = applyTemplate(zone, { ...base, cuts: { mode: 'drum', jitter: 0 }, tr: { w: {}, rate: 0 },
  fx: [{ moduleId: 'fx-shake', when: 'beat', chance: .2 }, { moduleId: 'fx-flash', when: 'cut', chance: 1 }] });
ok(changed.cuts?.mode === 'drum' && JSON.stringify(changed.tr) === JSON.stringify(zone.tr), 'style updates unlocked rows only');
const rolled = rerollZone(zone, 'all');
ok(rolled.seeds?.tr === zone.seeds.tr && rolled.seeds?.cuts !== zone.seeds.cuts, 'reroll preserves locked row seed');
ok(filledZone({ id: 'b', t0: 0, t1: 4 }, base).speed.rate === base.speed.rate, 'missing block fills from style');

const saved = { autoEdit: { song: { mediaId: 'song', a: 0, b: 8, zones: [{ id: 'old' }], board: { cuts: [] }, plan: { shots: [] } },
  takes: [{ clips: [{ id: 'rendered', trackId: 'v' }], song: { mediaId: 'song', a: 0, b: 8, board: { cuts: [] } } }] } };
const upgraded = upgradeLocalProject(saved);
ok(upgraded.changed && upgraded.project.autoEdit.song.blockVersion === 1 && !('board' in upgraded.project.autoEdit.song) &&
  upgraded.project.autoEdit.takes[0].clips[0].id === 'rendered', 'local upgrade drops legacy plans but preserves rendered take');
ok(!upgradeLocalProject(upgraded.project).changed, 'local upgrade runs only once');
const blockSaved = { autoEdit: { song: { blockVersion: 1, mediaId: 'song', a: 0, b: 8,
  zones: [{ ...zone, trRate: .5, fxRate: .7, rules: [], beatsPerShot: 4, noPop: true, noSpeed: true }],
  board: { n: 8, shots: [], seeds: {}, cuts: [], pops: [], overlays: [], trSpans: [], tr: [], speeds: [] } } } };
const cleaned = upgradeLocalProject(blockSaved);
ok(cleaned.changed && Object.keys(cleaned.project.autoEdit.song.board).sort().join(',') === 'n,shots' &&
  !('trRate' in cleaned.project.autoEdit.song.zones[0]) && !!cleaned.project.autoEdit.song.zones[0].cuts,
  'local upgrade removes obsolete board and zone fields');
