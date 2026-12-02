import { TRACK_H, TRACK_SCALE } from '../../engine/tracks';
import type { EditPlan, PlanOverlay } from '../../engine/autoEdit';
import type { AeBoard, Footage } from '../../engine/autoEditSettings';

// 只存使用者拖過的列（其他照預設，預設改了才看得到）
export const ROW_KEY = 'ybeat-ae-row-heights';
/** 預設列高：鏡頭 = 影片軌、音樂 = 音訊軌、方塊列 = 特效軌（主時間軸的高度），跟著設定的「軌道高度」大 / 中 / 小 */
export function rowDefaults(size: keyof typeof TRACK_SCALE = 'm'): Record<string, number> {
  const k = TRACK_SCALE[size], r = (v: number) => Math.round(v * k);
  return {
    ruler: 26, add: 30, music: r(TRACK_H.audio), energy: r(56), zones: r(TRACK_H.fx),
    cuts: r(32), tr: r(TRACK_H.fx), shots: r(TRACK_H.video), pops: r(TRACK_H.fx), speed: r(TRACK_H.fx), fx: r(TRACK_H.fx),
  };
}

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

/** 換素材或起點後，原先框的位置不再對應新畫面。 */
export function pinBoardShot(board: AeBoard, b0: number, mediaId: string, start?: number): AeBoard {
  return { ...board, shots: [...board.shots.filter((shot) => shot.b0 !== b0),
    { b0, mediaId, ...(start === undefined ? {} : { in: start }) }] };
}
