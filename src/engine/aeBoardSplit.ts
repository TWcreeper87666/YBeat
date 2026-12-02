import type { EditPlan, TrSpan } from './autoEdit';
import type { AeZone } from './autoEditSettings';
import { zoneSeeds } from './aeBlocks';

export function splitZone(zone: AeZone, time: number, id: string, ruleId: () => string): [AeZone, AeZone] {
  return [{ ...zone, t1: time }, { ...zone, id, t0: time, seeds: zone.seeds ? zoneSeeds() : undefined,
    rules: zone.rules?.map((rule) => ({ ...rule, id: ruleId() })) }];
}

export function splitTrSpan(span: TrSpan, beat: number): [TrSpan, TrSpan] {
  return [{ ...span, b1: beat }, { ...span, b0: beat }];
}

export function preserveTransitions(old: EditPlan, plan: EditPlan, [b0, b1]: [number, number]): EditPlan {
  const prior = new Map(old.shots.map((shot) => [shot.b0, shot.transition]));
  return { ...plan, overlays: old.overlays, shots: plan.shots.map((shot) => shot.b0 >= b0 && shot.b0 < b1 && prior.has(shot.b0)
    ? { ...shot, transition: prior.get(shot.b0) } : shot) };
}

export function preserveOverlayLanes(old: EditPlan, plan: EditPlan, rules: { id: string }[], locks: readonly string[]): EditPlan {
  const kept = new Set(locks);
  return { ...plan, overlays: [
    ...plan.overlays.filter((o) => !kept.has(rules[o.lane ?? -1]?.id ?? '')),
    ...old.overlays.filter((o) => kept.has(rules[o.lane ?? -1]?.id ?? '')),
  ].sort((a, b) => (a.lane ?? -1) - (b.lane ?? -1) || a.b0 - b.b0) };
}
