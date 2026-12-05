import { useSyncExternalStore } from 'react';

// 積木畫布目前的縮放：畫布外的拖曳畫面（素材庫卡片、背包項目）跟著縮放，滾輪縮放時立刻更新
let zoom = 1;
const subs = new Set<() => void>();

export const canvasZoom = () => zoom;
export function setCanvasZoom(next: number) {
  if (next === zoom) return;
  zoom = next;
  subs.forEach((fn) => fn());
}
export function onCanvasZoom(fn: () => void) {
  subs.add(fn);
  return () => { subs.delete(fn); };
}
export const useCanvasZoom = () => useSyncExternalStore(onCanvasZoom, canvasZoom);
