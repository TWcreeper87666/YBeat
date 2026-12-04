import type { AeJoint, AeZone, AeZoneBlocks, AutoEditSettings } from './autoEditSettings';
import type { Recipe } from './autoEdit';
import type { PopVariant } from './subjectPop';
import type { SpeedVariant } from './speedRamp';

const randomSeed = () => (Math.random() * 0x100000000) >>> 0;
export const zoneSeeds = (base?: string): AeZoneBlocks['seeds'] => {
  if (base === undefined) return { cuts: randomSeed(), tr: randomSeed(), speed: randomSeed(), fx: randomSeed(), shots: randomSeed() };
  const hash = (key: string) => { let h = 2166136261; for (const c of `${base}:${key}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
  return { cuts: hash('cuts'), tr: hash('tr'), speed: hash('speed'), fx: hash('fx'), shots: hash('shots') };
};

/** A style is copied into each zone so editing one block does not alter its neighbors. */
export function zoneTemplate(st: Pick<AutoEditSettings, 'params' | 'rules' | 'trWeights' | 'peak' | 'speedVariants' | 'speedIntensity' | 'speedEvery' | 'speedsPer32' | 'recipe' | 'myStyles'>, level: 0 | 1 | 2 = 1): AeZoneBlocks {
  const saved = st.myStyles.find((s) => `my:${s.id}` === st.recipe);
  const block = level === 2 ? saved?.peakZone ?? saved?.zone : saved?.zone;
  if (block) return { ...structuredClone(block), seeds: zoneSeeds() };
  const p: Recipe = st.params;
  const peak = level === 2 ? st.peak : undefined;
  const tr = peak?.trWeights ?? st.trWeights;
  const variants = peak?.speed?.variants ?? st.speedVariants;
  const rate = peak?.speed?.every ?? st.speedEvery ? 1 : Math.min(1, st.speedsPer32 / Math.max(1, 32 / p.beatsPerShot[level]));
  return {
    cuts: { mode: 'beats', beats: p.beatsPerShot[level], jitter: p.jitter },
    tr: { w: { ...tr }, rate: peak?.trRate ?? (level === 2 ? p.sectionTransitionRate : p.transitionRate), beats: p.transitionBeats },
    speed: { w: Object.fromEntries(variants.map((v) => [v, 1])) as Partial<Record<SpeedVariant, number>>, rate, intensity: peak?.speed?.intensity ?? st.speedIntensity },
    fx: st.rules.filter((r) => r.on && r.levels.includes(level)).map((r) => ({ moduleId: r.moduleId, when: r.when, every: r.every, chance: r.chance })),
    seeds: zoneSeeds(),
  };
}

export function filledZone(zone: AeZone, template: AeZoneBlocks): AeZone & AeZoneBlocks {
  const tr = zone.tr && !Array.isArray(zone.tr) && typeof zone.tr === 'object' ? zone.tr as AeZoneBlocks['tr'] : template.tr;
  return { ...zone, cuts: zone.cuts ?? structuredClone(template.cuts), tr: structuredClone(tr),
    speed: zone.speed ?? structuredClone(template.speed), fx: zone.fx ?? structuredClone(template.fx), seeds: zone.seeds ?? zoneSeeds() };
}

export function defaultJoint(pop: PopVariant[] = ['step'], rising = false): AeJoint {
  return { on: rising, pop: Object.fromEntries(pop.map((v) => [v, 1])) as AeJoint['pop'], speed: {}, seed: randomSeed() };
}

export type BlockRow = 'cuts' | 'tr' | 'speed' | 'shots' | 'joints' | 'fx' | `fx:${string}`;
export function blockLocked(zone: AeZone, row: BlockRow, columnLocks: readonly string[] = [], rowLocks: readonly string[] = []): boolean {
  return !!zone.locks?.includes('all') || !!zone.locks?.includes(row) || columnLocks.includes('all') || rowLocks.includes(row);
}

export function rerollZone(zone: AeZone, row: Exclude<BlockRow, 'joints'> | 'all', rowLocks: readonly string[] = []): AeZone {
  if (row === 'all') {
    let next = zone;
    for (const key of ['cuts', 'tr', 'speed', 'fx', 'shots'] as const) next = rerollZone(next, key, rowLocks);
    return next;
  }
  if (blockLocked(zone, row, [], rowLocks)) return zone;
  const key = row.startsWith('fx:') ? 'fx' : row;
  return { ...zone, seeds: { ...(zone.seeds ?? zoneSeeds()), [key]: randomSeed() } };
}

export function applyTemplate(zone: AeZone, template: AeZoneBlocks, rowLocks: readonly string[] = []): AeZone {
  if (zone.locks?.includes('all')) return zone;
  const next = { ...zone };
  for (const row of ['cuts', 'tr', 'speed', 'fx'] as const) if (!blockLocked(zone, row, [], rowLocks)) {
    if (row === 'fx') {
      const old = zone.fx ?? [];
      next.fx = template.fx.filter((r) => !blockLocked(zone, `fx:${r.moduleId}`, [], rowLocks)).map((r) => ({ ...r }));
      next.fx.push(...old.filter((r) => blockLocked(zone, `fx:${r.moduleId}`, [], rowLocks)));
    } else Object.assign(next, { [row]: structuredClone(template[row]) });
  }
  return next;
}

export function splitZone(list: AeZone[], id: string, at: number, nextId: string): AeZone[] {
  return list.flatMap((zone) => zone.id === id && at > zone.t0 && at < zone.t1
    ? [{ ...zone, t1: at }, { ...zone, id: nextId, t0: at, seeds: zoneSeeds() }] : [zone]);
}

export function mergeZone(list: AeZone[], id: string, targetId?: string): AeZone[] {
  const selected = list.find((zone) => zone.id === id);
  if (!selected) return list;
  const rootId = selected.groupId ?? selected.id;
  const index = list.findIndex((zone) => zone.id === id);
  const target = targetId ? list.find((zone) => zone.id === targetId) : list.slice(index + 1).find((zone) => (zone.groupId ?? zone.id) !== rootId);
  if (!target) return list;
  if ((target.groupId ?? target.id) === rootId) return list.map((zone) => zone.id === target.id || zone.id === rootId
    ? { ...zone, unlinked: undefined } : zone);
  const targetRoot = target.groupId ?? target.id;
  return list.map((zone) => zone.id === targetRoot || zone.groupId === targetRoot ? { ...zone, groupId: rootId, unlinked: undefined }
    : zone.id === rootId ? { ...zone, unlinked: undefined } : zone);
}

export function deleteZone(list: AeZone[], id: string): AeZone[] {
  const index = list.findIndex((zone) => zone.id === id), prior = list[index - 1], removed = list[index];
  if (!prior || !removed) return list;
  const successor = list.find((zone) => zone.groupId === removed.id);
  return list.filter((zone) => zone.id !== id).map((zone) => zone.id === prior.id ? { ...zone, t1: removed.t1 }
    : zone.id === successor?.id ? { ...zone, groupId: undefined }
    : zone.groupId === removed.id ? { ...zone, groupId: successor?.id } : zone);
}
