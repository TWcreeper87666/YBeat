import type { EditPlan, PlanOverlay } from '../../engine/autoEdit';
import type { AeBoard, Footage } from '../../engine/autoEditSettings';

export const ROW_KEY = 'ybeat-ae-rows';
export const rowDefaults: Record<string, number> = {
  ruler: 30, music: 72, energy: 80, sections: 30, zones: 44,
  cuts: 64, shots: 104, pops: 56, speed: 48, add: 28,
};

export function readRowHeights(raw: string | null): Record<string, number> {
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, v]) =>
      typeof v === 'number' && Number.isFinite(v)).map(([k, v]) => [k, Math.max(20, v as number)]));
  } catch { return {}; }
}

export function overlaysForLane(plan: Pick<EditPlan, 'overlays'>, lane: number): PlanOverlay[] {
  return plan.overlays.filter((overlay) => overlay.lane === lane);
}

export function replaceBoardShot(board: AeBoard, b0: number, media: Footage, seconds: number): AeBoard | null {
  if (media.kind !== 'video' && media.kind !== 'image') return null;
  if (media.kind === 'video' && media.duration + 1e-6 < seconds) return null;
  const pin = { b0, mediaId: media.id, in: 0 };
  return { ...board, shots: [...board.shots.filter((shot) => shot.b0 !== b0), pin].sort((a, b) => a.b0 - b.b0) };
}
