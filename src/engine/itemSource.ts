/**
 * 動畫 / 特效在哪裡：主時間軸（useStore），或某一版自動剪輯裡（takes）。
 * 屬性面板的動畫、特效編輯一律透過這裡讀寫，選到自動剪輯分頁的方塊也能用同一套。
 */
import { useStore, type AnimItem, type FxItem } from '../store';
import { allTakes, blocksOf, patchTake } from './takes';
import type { AeTake } from './autoEditSettings';

/** 一版裡的東西改了之後要做的事（自動剪輯分頁註冊：寫進那一塊的編排，重排才不會不見） */
let onTakeAnim: ((take: AeTake, anim: AnimItem) => void) | null = null;
let onTakeFx: ((take: AeTake, fx: FxItem) => void) | null = null;
export function onTakeAnimEdit(fn: (take: AeTake, anim: AnimItem) => void) { onTakeAnim = fn; }
export function onTakeFxEdit(fn: (take: AeTake, fx: FxItem) => void) { onTakeFx = fn; }

function inTakes<K extends 'anims' | 'effects'>(key: K, id: string): { take: AeTake; item: AeTake[K][number] } | null {
  for (const take of allTakes()) {
    const item = (take[key] as { id: string }[]).find((x) => x.id === id);
    if (item) return { take, item: item as AeTake[K][number] };
  }
  return null;
}

/** 那一版在主時間軸上的 0 秒（指向它的第一塊；沒有 = 0） */
function takeOffset(take: AeTake | undefined): number {
  const block = take && blocksOf(useStore.getState().clips, take.id)[0];
  return block ? block.start - block.in : 0;
}

export function findTakeAnim(id: string): { take: AeTake; anim: AnimItem } | null {
  const hit = inTakes('anims', id);
  return hit && { take: hit.take, anim: hit.item };
}
export const animById = (id: string): AnimItem | undefined =>
  useStore.getState().anims.find((a) => a.id === id) ?? inTakes('anims', id)?.item;
/** 動畫的時間換到主時間軸要加多少（主時間軸上的 = 0） */
export const animOffset = (id: string): number =>
  useStore.getState().anims.some((a) => a.id === id) ? 0 : takeOffset(inTakes('anims', id)?.take);

export function updateAnimById(id: string, patch: Partial<AnimItem>) {
  if (useStore.getState().anims.some((a) => a.id === id)) return useStore.getState().updateAnim(id, patch);
  const hit = inTakes('anims', id);
  if (!hit) return;
  const next = { ...hit.item, ...patch };
  // 跟主時間軸一樣：復原紀錄自己合併連續的修改（拖數值 = 一步）
  patchTake(hit.take.id, (t) => ({ ...t, anims: t.anims.map((a) => (a.id === id ? next : a)) }));
  onTakeAnim?.(hit.take, next);
}

export const effectById = (id: string): FxItem | undefined =>
  useStore.getState().effects.find((f) => f.id === id) ?? inTakes('effects', id)?.item;
/** 在某一版自動剪輯裡（不是主時間軸上的） */
export const effectInTake = (id: string): boolean =>
  !useStore.getState().effects.some((f) => f.id === id) && !!inTakes('effects', id);
export const effectOffset = (id: string): number =>
  useStore.getState().effects.some((f) => f.id === id) ? 0 : takeOffset(inTakes('effects', id)?.take);

export function updateEffectById(id: string, patch: Partial<FxItem>) {
  if (useStore.getState().effects.some((f) => f.id === id)) return useStore.getState().updateEffect(id, patch);
  const hit = inTakes('effects', id);
  if (!hit) return;
  const next = { ...hit.item, ...patch };
  patchTake(hit.take.id, (t) => ({ ...t, effects: t.effects.map((f) => (f.id === id ? next : f)) }));
  onTakeFx?.(hit.take, next);
}
