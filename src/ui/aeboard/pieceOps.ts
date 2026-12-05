import type { AeBlockPool, AeJointCard, AeZone, AeZoneBlocks } from '../../engine/autoEditSettings';
import { blockLocked, filledZone } from '../../engine/aeBlocks';
import type { BlockKind, BlockToken } from './canvasShared';
import { weightsAtPercent, withWildcardAuto } from './WeightRows';

export function sourceLocked(item: BlockToken, zones: AeZone[], cards: AeJointCard[], locks?: string[]): boolean {
  if (item.fromZone) {
    const zone = zones.find((z) => z.id === item.fromZone);
    if (zone && blockLocked(zone, item.kind === 'pop' ? 'joints' : item.kind, locks)) return true;
  }
  if (item.fromJoint) {
    const card = cards.find((c) => c.id === item.fromJoint);
    if (card?.locked) return true;
    const linked = card?.zoneId ? zones.find((z) => z.id === card.zoneId) : undefined;
    if (linked && blockLocked(linked, 'joints', locks)) return true;
  }
  return false;
}

export function removeFromSource(item: BlockToken, zones: AeZone[], jointCards: AeJointCard[], pools: AeBlockPool[],
  template: AeZoneBlocks): { zones: AeZone[]; jointCards: AeJointCard[]; pools: AeBlockPool[] } {
  return {
    zones: zones.map((zone) => {
      if (zone.id !== item.fromZone || item.kind === 'pop') return zone;
      const block = filledZone(zone, template);
      if (item.kind === 'fx') return { ...zone, fx: block.fx.filter((fx) => fx.moduleId !== item.value) };
      const w = { ...block[item.kind].w };
      delete w[item.value];
      return { ...zone, [item.kind]: { ...block[item.kind], w: withWildcardAuto(w, item.kind === 'tr') } };
    }),
    jointCards: jointCards.map((card) => card.id !== item.fromJoint ? card
      : item.kind === 'pop' ? { ...card, pop: {} }
        : item.kind === 'speed' ? { ...card, speed: {} } : card),
    pools: pools.map((pool) => {
      if (pool.id !== item.fromPool) return pool;
      const w = { ...pool.w };
      delete w[item.value];
      return { ...pool, w };
    }),
  };
}

export function insertIntoPool(pools: AeBlockPool[], item: BlockToken, poolId: string, insertIndex?: number): AeBlockPool[] {
  return pools.map((pool) => {
    if (pool.id !== poolId) return pool;
    const nextW = item.percent === undefined
      ? { ...pool.w, [item.value]: item.weight ?? 1 }
      : weightsAtPercent({ ...pool.w, [item.value]: 0 }, item.value, item.percent, false);
    const entries = Object.entries(nextW).filter(([id]) => id !== item.value);
    const index = insertIndex === undefined ? entries.length : Math.max(0, Math.min(entries.length, insertIndex));
    entries.splice(index, 0, [item.value, nextW[item.value]]);
    return { ...pool, w: Object.fromEntries(entries) };
  });
}

export function insertIntoJoint(cards: AeJointCard[], item: BlockToken, cardId: string, row: 'pop' | 'speed'): AeJointCard[] {
  return cards.map((card) => card.id !== cardId ? card
    : row === 'pop' ? { ...card, pop: { [item.value]: 1 } } : { ...card, speed: { [item.value]: 1 } });
}

export function insertIntoZone(sourceRemoved: AeZone, block: AeZone & AeZoneBlocks,
  item: BlockToken, row: Exclude<BlockKind, 'pop'>, insertIndex?: number): AeZone {
  if (row === 'fx') {
    const filtered = block.fx.filter((fx) => fx.moduleId !== item.value);
    const index = insertIndex === undefined ? filtered.length : Math.max(0, Math.min(filtered.length, insertIndex));
    filtered.splice(index, 0, item.fx ?? { moduleId: item.value, when: 'cut', chance: 1 });
    return { ...sourceRemoved, fx: filtered };
  }
  const nextW = item.percent === undefined
    ? withWildcardAuto({ ...block[row].w, [item.value]: item.weight ?? 1 }, row === 'tr')
    : weightsAtPercent({ ...block[row].w, [item.value]: 0 }, item.value, item.percent, row === 'tr');
  const rawWithout = Object.entries(nextW).filter(([id]) => id !== item.value);
  const without: [string, number][] = rawWithout[0]?.[0] === '*' || !('*' in nextW)
    ? rawWithout : [['*', nextW['*']], ...rawWithout.filter(([id]) => id !== '*')];
  const minIndex = without[0]?.[0] === '*' ? 1 : 0;
  const index = insertIndex === undefined ? without.length : Math.max(minIndex, Math.min(without.length, insertIndex));
  without.splice(index, 0, [item.value, nextW[item.value]]);
  const nextPoolIds = sourceRemoved.poolIds ? { ...sourceRemoved.poolIds } : undefined;
  if (nextPoolIds) delete nextPoolIds[row];
  return { ...sourceRemoved, poolIds: nextPoolIds && Object.keys(nextPoolIds).length ? nextPoolIds : undefined,
    [row]: { ...block[row], w: Object.fromEntries(without), rate: Math.max(block[row].rate, .25) } };
}
