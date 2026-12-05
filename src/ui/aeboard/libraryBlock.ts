import { beatVariantOf } from '../../engine/beatRemap';
import { isAutoAnim } from '../PopPicker';
import type { DragPayload } from '../uiStore';
import { pieceLabel, type BlockToken } from './canvasShared';

/** 素材庫卡片變成積木：名稱一律用 pieceLabel，跟畫布 / 背包上顯示的同一個 */
export function libraryBlock(payload: DragPayload): BlockToken | null {
  if (payload.kind === 'anim') return isAutoAnim(payload.id)
    ? { kind: 'pop', value: payload.id, label: pieceLabel('pop', payload.id), percent: 25, weight: 1 } : null;
  if (payload.kind !== 'module') return null;
  if (payload.moduleKind === 'remap') {
    if (payload.id === 'remap-none' || payload.id === 'remap-beat') return null;
    const value = beatVariantOf(payload.id) ?? payload.id;
    return { kind: 'speed', value, label: pieceLabel('speed', value), percent: 25, weight: 1 };
  }
  const kind = payload.moduleKind === 'transition' ? 'tr' : 'fx';
  return { kind, value: payload.id, label: pieceLabel(kind, payload.id), percent: 25, weight: 1 };
}
